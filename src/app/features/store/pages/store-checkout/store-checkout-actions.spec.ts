import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../../core/services/logger.service';
import { StoreService } from '../../../../core/services/store.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { StoreCheckoutComponent } from './store-checkout.component';

function fillRequiredFields(component: StoreCheckoutComponent): void {
  component.form.patchValue({
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    street: 'Testweg',
    houseNumber: '1',
    zip: '12345',
    city: 'Berlin',
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => (resolve = resolver));
  return { promise, resolve };
}

describe('StoreCheckoutComponent – Bestellmeldung', () => {
  const placeOrder = vi.fn();
  const navigate = vi.fn();
  let component: StoreCheckoutComponent;
  let syncStatus: SyncStatusService;
  let toast: ToastService;

  beforeEach(() => {
    placeOrder.mockReset();
    navigate.mockReset();
    toast = new ToastService();
    syncStatus = new SyncStatusService();
    const injector = Injector.create({
      providers: [
        { provide: StoreService, useValue: { cart: signal([{}]), placeOrder } },
        { provide: Router, useValue: { navigate } },
        { provide: LoggerService, useValue: { error: vi.fn() } },
        { provide: ToastService, useValue: toast },
        { provide: SyncStatusService, useValue: syncStatus },
      ],
    });
    component = runInInjectionContext(injector, () => new StoreCheckoutComponent());
    fillRequiredFields(component);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('bestätigt die Bestellung vor der Navigation zur Erfolgsseite', async () => {
    placeOrder.mockResolvedValue({
      status: 'success',
      order: { id: 'order-1' },
      error: null,
      problems: [],
    });
    const toastShownBeforeNavigation: boolean[] = [];
    navigate.mockImplementation(() => {
      toastShownBeforeNavigation.push(toast.toasts()[0]?.title === 'Bestellung wurde aufgegeben.');
      return Promise.resolve(true);
    });

    await component.onSubmitOrder();

    expect(toastShownBeforeNavigation).toEqual([true]);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Bestellung wurde aufgegeben.',
    });
    expect(navigate).toHaveBeenCalledWith(['/shop/order-success', 'order-1']);
  });

  it('meldet eine fehlgeschlagene Bestellung persistent und bleibt im Checkout', async () => {
    placeOrder.mockResolvedValue({
      status: 'failed',
      order: null,
      error: new Error('Artikel nicht mehr verfügbar'),
      problems: [],
    });

    await component.onSubmitOrder();

    expect(navigate).not.toHaveBeenCalled();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Bestellung konnte nicht aufgegeben werden.',
      description: 'Artikel nicht mehr verfügbar',
      persistent: true,
    });
    expect(component.form.controls.firstName.value).toBe('Ada');
    expect(component.isSubmitting()).toBe(false);
  });

  it('erzeugt bei einem bereits zentral gemeldeten Bestellfehler keinen zweiten Toast', async () => {
    placeOrder.mockResolvedValue({
      status: 'failed',
      order: null,
      error: syncStatus.report('Speichern der Bestellung', new Error('offline')),
      problems: [],
    });

    await component.onSubmitOrder();

    expect(navigate).not.toHaveBeenCalled();
    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toEqual([]);
  });

  it('meldet eine bestätigte Bestellung mit Nachschrittproblem als Warnung', async () => {
    placeOrder.mockResolvedValue({
      status: 'partial',
      order: { id: 'order-1' },
      error: null,
      problems: [{ message: 'Interne Benachrichtigung fehlgeschlagen.' }],
    });

    await component.onSubmitOrder();

    expect(toast.toasts()[0]).toMatchObject({
      type: 'warning',
      title: 'Bestellung wurde aufgegeben, aber nicht vollständig nachbearbeitet.',
      description: 'Interne Benachrichtigung fehlgeschlagen.',
    });
    expect(navigate).toHaveBeenCalledWith(['/shop/order-success', 'order-1']);
  });

  it('zeigt bei einem ungültigen Formular keinen Toast und bestellt nicht', async () => {
    component.form.controls.email.setValue('ungültig');

    await component.onSubmitOrder();

    expect(placeOrder).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('startet bei einem Doppelclick nur einen Bestellvorgang', async () => {
    const response = deferred<{
      status: 'success';
      order: { id: string };
      error: null;
      problems: [];
    }>();
    placeOrder.mockReturnValueOnce(response.promise);

    const firstCall = component.onSubmitOrder();
    const secondCall = component.onSubmitOrder();

    expect(placeOrder).toHaveBeenCalledTimes(1);
    response.resolve({ status: 'success', order: { id: 'order-1' }, error: null, problems: [] });
    await Promise.all([firstCall, secondCall]);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('hält den Checkout bei fehlender sicherer Browser-UUID offen', async () => {
    vi.stubGlobal('crypto', {});

    await component.onSubmitOrder();

    expect(placeOrder).not.toHaveBeenCalled();
    expect(component.isSubmitting()).toBe(false);
    expect(component.form.controls.firstName.value).toBe('Ada');
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Bestellung konnte nicht aufgegeben werden.',
      persistent: true,
    });
  });

  it('verwendet bei einem fachlichen Retry dieselbe Bestell-ID', async () => {
    placeOrder
      .mockResolvedValueOnce({
        status: 'failed',
        order: null,
        error: new Error('offline'),
        problems: [],
      })
      .mockResolvedValueOnce({
        status: 'success',
        order: { id: 'order-1' },
        error: null,
        problems: [],
      });

    await component.onSubmitOrder();
    await component.onSubmitOrder();

    const firstAttempt = placeOrder.mock.calls[0][1];
    const secondAttempt = placeOrder.mock.calls[1][1];
    expect(firstAttempt).toMatchObject({
      orderId: expect.any(String),
      orderNumber: expect.any(String),
    });
    expect(firstAttempt).toEqual(secondAttempt);
  });

  it('deutet eine abgelehnte Navigation nicht als Bestellfehler um', async () => {
    placeOrder.mockResolvedValue({
      status: 'success',
      order: { id: 'order-1' },
      error: null,
      problems: [],
    });
    navigate.mockResolvedValue(false);

    await component.onSubmitOrder();

    expect(toast.toasts()).toEqual([
      expect.objectContaining({ type: 'success', title: 'Bestellung wurde aufgegeben.' }),
      expect.objectContaining({
        type: 'info',
        title: 'Bestellung gespeichert, Seite konnte nicht gewechselt werden.',
      }),
    ]);
  });

  it('meldet eine geworfene Navigation nur als Warnung nach bestätigter Bestellung', async () => {
    placeOrder.mockResolvedValue({
      status: 'success',
      order: { id: 'order-1' },
      error: null,
      problems: [],
    });
    navigate.mockRejectedValue(new Error('Router blockiert'));

    await component.onSubmitOrder();

    expect(toast.toasts().map(({ type }) => type)).toEqual(['success', 'warning']);
    expect(toast.toasts()[1]).toMatchObject({
      title: 'Bestellung gespeichert, Seite konnte nicht gewechselt werden.',
      description: 'Router blockiert',
    });
    expect(toast.toasts().some(({ type }) => type === 'error')).toBe(false);
  });
});
