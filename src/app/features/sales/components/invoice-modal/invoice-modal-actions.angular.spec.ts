import '@angular/compiler';
import { signal } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { Invoice } from '../../../../core/models/invoice.models';
import { InvoiceService } from '../../../../core/services/invoice.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { InvoiceModalComponent } from './invoice-modal.component';

let restore: () => void;
beforeAll(async () => {
  registerLocaleData(localeDe);
  restore = await prepareMarketplaceRendering([
    {
      type: InvoiceModalComponent,
      path: 'src/app/features/sales/components/invoice-modal/invoice-modal.component.ts',
    },
  ]);
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
afterAll(() => restore?.());

const rechnung: Invoice = {
  id: 'invoice-1',
  invoiceNumber: 'RE-2026-0001',
  orderNumber: 'order-1',
  invoiceDate: '2026-08-24',
  deliveryDate: '2026-08-24',
  seller: {
    name: 'Flipbase',
    street: 'Musterstraße 1',
    postalCode: '10115',
    city: 'Berlin',
    country: 'DE',
  },
  buyer: {
    name: 'Max Mustermann',
    street: 'Testweg 2',
    postalCode: '10117',
    city: 'Berlin',
    country: 'DE',
    email: 'max@example.test',
  },
  items: [{ title: 'Jacke', condition: 'used', quantity: 1, unitPrice: 50, totalPrice: 50 }],
  subtotal: 50,
  shippingCost: 0,
  total: 50,
  taxMode: 'diff_25a',
  taxClause: '§ 25a UStG',
  paymentMethod: 'Überweisung',
  paymentStatus: 'paid',
};

function erstelleKomponente() {
  const toast = new ToastService();
  const syncStatus = new SyncStatusService();
  const invoiceService = {
    getDocumentLogoUrl: vi.fn(async () => 'https://signed.test/old-logo'),
    prepareConfirmationEmail: vi.fn(
      async (): Promise<{
        success: boolean;
        message: string;
        error: Error | null;
        reportedBySyncStatus: boolean;
      }> => ({
        success: true,
        message: 'Bestätigung wurde für den Versand vorbereitet.',
        error: null,
        reportedBySyncStatus: false,
      }),
    ),
  };
  const komponente = Object.create(InvoiceModalComponent.prototype) as InvoiceModalComponent;
  Object.assign(komponente, {
    invoiceService,
    toast,
    syncStatus,
    invoice: signal(rechnung),
    isSendingEmail: signal(false),
    documentLogoUrl: signal<string | null>(null),
    logoUnavailable: signal(false),
    logoVersion: 0,
  });
  return { komponente, invoiceService, syncStatus, toast };
}

describe('InvoiceModalComponent – Aktionsmeldungen', () => {
  it('lädt ausschließlich das gespeicherte Logo und lässt alte Belege ohne Logo unverändert', async () => {
    const { komponente, invoiceService } = erstelleKomponente();
    Object.assign(komponente, {
      invoice: signal({
        ...rechnung,
        seller: { ...rechnung.seller, logoPath: 'ws/logos/old.png' },
      }),
    });
    await komponente.loadDocumentLogo();
    expect(invoiceService.getDocumentLogoUrl).toHaveBeenCalledWith('ws/logos/old.png');
    expect(komponente.documentLogoUrl()).toBe('https://signed.test/old-logo');
    Object.assign(komponente, { invoice: signal(rechnung) });
    await komponente.loadDocumentLogo();
    expect(komponente.documentLogoUrl()).toBeNull();
  });

  it('zeigt einen Hinweis, wenn die historische Logo-Datei fehlt', async () => {
    const { komponente, invoiceService } = erstelleKomponente();
    Object.assign(komponente, {
      invoice: signal({
        ...rechnung,
        seller: { ...rechnung.seller, logoPath: 'ws/logos/missing.png' },
      }),
    });
    invoiceService.getDocumentLogoUrl.mockRejectedValue(new Error('nicht gefunden'));
    await komponente.loadDocumentLogo();
    expect(komponente.logoUnavailable()).toBe(true);
    expect(komponente.documentLogoUrl()).toBeNull();
  });
  it('meldet eine nur gespeicherte E-Mail-Bestätigung wahrheitsgemäß als vorbereitet', async () => {
    const { komponente, toast } = erstelleKomponente();

    await komponente.sendEmail();

    expect(komponente.isSendingEmail()).toBe(false);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'info',
      title: 'Bestätigung wurde für den E-Mail-Versand vorbereitet.',
    });
  });

  it('behält den Versandzustand bei einem lokalen Fehler zurück und meldet ihn persistent', async () => {
    const { komponente, invoiceService, toast } = erstelleKomponente();
    invoiceService.prepareConfirmationEmail.mockResolvedValue({
      success: false,
      message: '',
      error: new Error('Postfach nicht erreichbar'),
      reportedBySyncStatus: false,
    });

    await komponente.sendEmail();

    expect(komponente.isSendingEmail()).toBe(false);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Bestätigung konnte nicht vorbereitet werden.',
      persistent: true,
    });
  });

  it('erzeugt für einen zentral gemeldeten E-Mail-Fehler keinen zweiten Toast', async () => {
    const { komponente, invoiceService, syncStatus, toast } = erstelleKomponente();
    const fehler = syncStatus.melde('Speichern der E-Mail-Bestätigung', new Error('offline'));
    invoiceService.prepareConfirmationEmail.mockResolvedValue({
      success: false,
      message: '',
      error: fehler,
      reportedBySyncStatus: true,
    });

    await komponente.sendEmail();

    expect(toast.toasts()).toEqual([]);
  });

  it('zeigt den Versanderfolg ausschließlich als Toast und nicht zusätzlich im Dialog', async () => {
    const invoiceService = {
      prepareConfirmationEmail: vi.fn(async () => ({
        success: true,
        message: 'Bestätigung wurde für den Versand vorbereitet.',
        error: null,
        reportedBySyncStatus: false,
      })),
    };
    await TestBed.configureTestingModule({
      imports: [InvoiceModalComponent],
      providers: [
        { provide: InvoiceService, useValue: invoiceService },
        ToastService,
        SyncStatusService,
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(InvoiceModalComponent);
    fixture.componentRef.setInput('invoice', rechnung);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('tbody')?.textContent).toContain(
      'Gebraucht',
    );
    const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      'footer button',
    );
    expect(buttons[0].textContent).toContain('E-Mail vorbereiten');
    buttons[0].click();
    fixture.detectChanges();
    expect(buttons[0].disabled).toBe(true);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(buttons[0].disabled).toBe(false);
    expect(invoiceService.prepareConfirmationEmail).toHaveBeenCalledWith(rechnung);
    expect(TestBed.inject(ToastService).toasts()[0]?.type).toBe('info');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
      'Bestätigung wurde versendet.',
    );
  });

  it('druckt auch Gutschriften und bietet dort keine E-Mail-Aktion an', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      imports: [InvoiceModalComponent],
      providers: [{ provide: InvoiceService, useValue: {} }, ToastService, SyncStatusService],
    });
    const fixture = TestBed.createComponent(InvoiceModalComponent);
    fixture.componentRef.setInput('invoice', { ...rechnung, total: -50 });
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(
      host.querySelector('app-modal-shell[data-printable] .din-a4-sheet')?.textContent,
    ).toContain('Gutschrift');
    const actions = host.querySelectorAll<HTMLButtonElement>('footer button');
    expect(actions).toHaveLength(1);
    actions[0].click();
    expect(print).toHaveBeenCalledOnce();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    host.querySelector<HTMLButtonElement>('button[aria-label="Beleg schließen"]')?.click();
    expect(closed).toHaveBeenCalledOnce();
  });
});
