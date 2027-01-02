import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import {
  RetryableCheckoutOpenError,
  VintedCheckoutService,
  type CheckoutState,
} from '../../services/vinted-checkout.service';
import { VintedBuyerDialogComponent } from './vinted-buyer-dialog.component';

const account = { connectionId: 'first', displayName: 'Käufer 1' };
const listing = {
  title: 'Freizeitjacke',
  sellerName: 'Profil',
  itemId: '42',
  images: ['https://images1.vinted.net/42.jpg'],
  priceCents: 5500,
};
const review: CheckoutState = {
  phase: 'review',
  quote: 'edbb581d-4c40-456e-a90b-1c06329035de',
  itemCents: 5500,
  shippingCents: 519,
  feeCents: 345,
  balanceCents: 2400,
  totalCents: 3964,
  delivery: 'home',
  homeLabel: 'Lieferung nach Hause ab 4,65 €',
  pickupLabel: 'Versand an Abholstelle ab 2,99 €',
  address: 'Beispielstraße 12',
  shipping: 'DHL Päckchen',
  payment: 'PayPal',
  choices: [],
  canPay: true,
};

describe('VintedBuyerDialogComponent', () => {
  let restore: () => void;
  const service = { open: vi.fn(), step: vi.fn() };
  beforeAll(async () => {
    restore = await prepareMarketplaceRendering([
      {
        type: VintedBuyerDialogComponent,
        path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-buyer-dialog/vinted-buyer-dialog.component.ts',
      },
    ]);
  });
  afterAll(() => restore?.());

  beforeEach(() => {
    vi.resetAllMocks();
    service.open.mockResolvedValue(review);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [VintedBuyerDialogComponent],
      providers: [provideRouter([])],
    });
    TestBed.overrideProvider(VintedCheckoutService, { useValue: service });
  });

  function render() {
    const fixture = TestBed.createComponent(VintedBuyerDialogComponent);
    fixture.componentRef.setInput('account', account);
    fixture.componentRef.setInput('item', listing);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const button = (label: string) => {
      const match = [...root.querySelectorAll('button')].find(
        (candidate) =>
          (candidate.getAttribute('aria-label') || candidate.textContent?.trim()) === label,
      );
      if (!match) throw new Error('Nicht gefunden: ' + label);
      return match;
    };
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, root, button, settle, dialog: TestBed.inject(ConfirmDialogService) };
  }

  it('zeigt beim Öffnen die Ladeanzeige und erst danach Artikel und Versand', async () => {
    service.open.mockResolvedValue({ ...review, shipping: null, canPay: false });
    const { button, root, settle } = render();
    expect(service.open).toHaveBeenCalledExactlyOnceWith(account, listing);
    expect(root.querySelector('[role=status] app-loading-indicator')).not.toBeNull();
    expect(root.textContent).not.toContain('Zahlungsart');
    expect(button('Zahlen').disabled).toBe(true);
    await settle();
    expect(root.querySelector('app-loading-indicator')).toBeNull();
    expect(root.textContent).toContain(listing.title);
    expect(root.textContent).toContain(account.displayName);
    expect(root.querySelector('img')?.src).toBe(listing.images[0]);
    expect(root.querySelector('app-vinted-cloud-browser, iframe')).toBeNull();
    expect(button('Zahlen').disabled).toBe(true);
    expect(root.textContent).toContain('Wähle eine Versandoption');
    expect(service.step).not.toHaveBeenCalled();
  });

  it('wiederholt nur den Kassenstart nach einem ausdrücklichen Klick und sperrt Doppelklicks', async () => {
    service.open.mockRejectedValueOnce(
      new RetryableCheckoutOpenError('Vinted hat die Kasse nicht geöffnet.'),
    );
    const { button, root, settle } = render();
    await settle();
    expect(root.querySelector('[role=alert]')?.textContent).toContain(
      'Vinted hat die Kasse nicht geöffnet',
    );
    expect(service.open).toHaveBeenCalledOnce();
    const retry = button('Wiederholen');
    retry.click();
    retry.click();
    await settle();
    expect(service.open).toHaveBeenCalledTimes(2);
    expect(service.open).toHaveBeenLastCalledWith(account, listing);
    expect(service.step).not.toHaveBeenCalled();
    expect(button('Zahlen').disabled).toBe(false);
    expect(root.textContent).not.toContain('Wiederholen');
  });

  it('übernimmt nur Vinteds Auswahl und aktualisiert nach dem Wechsel die Zahlung', async () => {
    const { fixture, button, root, settle } = render();
    await settle();
    const choice = 'DPD Paketshop am Markt';
    service.step
      .mockResolvedValueOnce({ ...review, delivery: 'pickup', shipping: null, canPay: false })
      .mockResolvedValueOnce({
        ...review,
        phase: 'shipping',
        delivery: 'pickup',
        choices: [choice],
        canPay: false,
      })
      .mockResolvedValueOnce({
        ...review,
        delivery: 'pickup',
        shipping: choice,
        shippingCents: 299,
        totalCents: 3744,
      })
      .mockResolvedValueOnce({ ...review, phase: 'payment', choices: ['Karte'], canPay: false })
      .mockResolvedValueOnce({
        ...review,
        payment: 'Karte',
        shipping: choice,
        delivery: 'pickup',
        shippingCents: 299,
        totalCents: 3744,
      });
    fixture.componentInstance.chooseDelivery('pickup');
    await settle();
    button('Versanddetails auswählen').click();
    await settle();
    button(choice).click();
    await settle();
    expect(root.textContent).toContain(choice);
    button('Zahlungsart auswählen').click();
    await settle();
    button('Karte').click();
    await settle();
    expect(root.textContent).toContain('Karte');
    expect(root.textContent).toMatch(/37[,.]44/);
    expect(service.step.mock.calls).toEqual([
      [{ kind: 'delivery', delivery: 'pickup' }],
      [{ kind: 'shipping' }],
      [{ kind: 'choose', choice }],
      [{ kind: 'payment' }],
      [{ kind: 'choose', choice: 'Karte' }],
    ]);
  });

  it('zeigt den vollen Preis mit Guthaben, bricht ab und übermittelt erst nach Bestätigung einmalig', async () => {
    const { button, settle, dialog, fixture } = render();
    await settle();
    service.step.mockResolvedValue({ ...review, phase: 'submitted', canPay: false });
    button('Zahlen').click();
    expect(dialog.request()?.text).toContain('63,64');
    expect(dialog.request()?.text).toContain('24,00');
    expect(dialog.request()?.text).toContain('39,64');
    expect(dialog.request()?.confirmLabel).toBe('Zahlungspflichtig bestellen');
    dialog.answer(false);
    await settle();
    expect(service.step).not.toHaveBeenCalled();
    button('Zahlen').click();
    button('Zahlen').click();
    dialog.answer(true);
    await settle();
    const done = vi.fn();
    fixture.componentInstance.finished.subscribe(done);
    button('Fertig').click();
    expect(done).toHaveBeenCalledOnce();
    expect(service.step).toHaveBeenCalledExactlyOnceWith({ kind: 'pay', quote: review.quote });
  });

  it('bestätigt bei vollständiger Deckung den Kaufpreis und das Guthaben trotz 0 € Restbetrag', async () => {
    service.open.mockResolvedValue({ ...review, totalCents: 0, balanceCents: 6364, payment: null });
    const { button, dialog, root, settle } = render();
    await settle();
    expect(root.textContent).toMatch(/Noch zu zahlen\s*[^\d]*0[,.]00/);
    expect(button('Zahlungsart auswählen').disabled).toBe(true);
    button('Zahlen').click();
    expect(dialog.request()?.text).toContain('insgesamt 63,64');
    expect(dialog.request()?.text).toMatch(/63,64\s*€ aus deinem Vinted-Guthaben/);
    expect(dialog.request()?.text).not.toContain('null');
    dialog.answer(false);
    await settle();
    expect(service.step).not.toHaveBeenCalled();
  });

  it('zahlt bei einem Wechsel der Kontoauswahl während der Rückfrage nicht', async () => {
    const { fixture, button, dialog, settle } = render();
    await settle();
    button('Zahlen').click();
    fixture.componentRef.setInput('account', { ...account, connectionId: 'second' });
    fixture.detectChanges();
    dialog.answer(true);
    await settle();
    expect(service.step).not.toHaveBeenCalled();
    expect(button('Zahlen').disabled).toBe(true);
  });

  it('verwirft eine offene Kaufbestätigung beim Verlassen der Kasse', async () => {
    const { fixture, button, dialog, settle } = render();
    await settle();
    button('Zahlen').click();
    expect(dialog.request()).not.toBeNull();
    fixture.destroy();
    expect(dialog.request()).toBeNull();
    expect(service.step).not.toHaveBeenCalled();
  });

  it('lässt nach einem Fehler beim Versandwechsel nur die Rückkehr zur vorherigen Ansicht zu', async () => {
    const { fixture, button, root, settle } = render();
    service.step.mockRejectedValue(new Error('Versand nicht verfügbar'));
    await settle();
    button('Versanddetails auswählen').click();
    await settle();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Versand nicht verfügbar');
    expect(root.textContent).not.toContain('Wiederholen');
    expect(button('Zahlen').disabled).toBe(true);
    expect(button('Zahlungsart auswählen').disabled).toBe(true);
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    button('Zurück').click();
    expect(closed).toHaveBeenCalledOnce();
    expect(service.step).toHaveBeenCalledTimes(1);
  });

  it('sperrt bei einer unbestätigten Zahlung jeden weiteren Versuch im Dialog', async () => {
    service.step.mockRejectedValue(new Error('Netzwerkfehler'));
    const { fixture, button, dialog, root, settle } = render();
    await settle();
    button('Zahlen').click();
    dialog.answer(true);
    await settle();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Zahlung unklar');
    expect(root.textContent).not.toContain('Wiederholen');
    await fixture.componentInstance.confirmPayment();
    expect(dialog.request()).toBeNull();
    expect(service.step).toHaveBeenCalledTimes(1);
    expect(button('Fertig').disabled).toBe(false);
  });
});
