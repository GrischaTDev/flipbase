import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { AccountingComponent } from './accounting.component';
import {
  BankBatchBookingResult,
  BankMutationResult,
} from '../../core/models/bank-reconciliation.models';

function createComponent() {
  const toast = new ToastService();
  const syncStatus = new SyncStatusService();
  const bookTransaction = vi.fn<(id: string) => Promise<BankMutationResult>>(async () => ({
    status: 'success',
    success: true,
    message: 'Gebucht.',
  }));
  const bookAllExactMatches = vi.fn<() => Promise<BankBatchBookingResult>>(async () => ({
    status: 'success',
    bookedCount: 2,
    failedCount: 0,
    message: 'Gebucht.',
    problems: [],
  }));
  const ignoreTransaction = vi.fn<(id: string) => Promise<BankMutationResult>>(async () => ({
    status: 'success',
    success: true,
    message: 'Ignoriert.',
  }));
  const resetStatement = vi.fn<() => Promise<BankMutationResult>>(async () => ({
    status: 'success',
    success: true,
    message: 'Zurückgesetzt.',
  }));
  const bankService = {
    importBankStatementFile: vi.fn(async () => ({
      success: true,
      message: 'Eine Transaktion importiert.',
    })),
    bookTransaction,
    bookAllExactMatches,
    ignoreTransaction,
    resetStatement,
  };
  const taxAdvisorService = {
    isPreparingReport: signal(false),
    updateAdvisorConfig: vi.fn(),
    advisorConfig: () => ({}),
    generateDatevExtfCsv: vi.fn(() => 'datev'),
    generateDiffTaxJournalCsv: vi.fn(() => 'journal'),
    prepareReportPackageForAdvisor: vi.fn(async () => ({
      status: 'prepared',
      message: 'Vorbereitet. Ein echter E-Mail-Versand ist noch nicht eingerichtet.',
    })),
  };
  const taxEngine = { generateEurCsv: vi.fn(() => 'eür') };
  const component = Object.create(AccountingComponent.prototype) as AccountingComponent;
  Object.assign(component, {
    toast,
    syncStatus,
    bankService,
    taxAdvisorService,
    taxEngine,
    emailSentStatus: signal<{ success: boolean; text: string } | null>(null),
    selectedYear: signal(2026),
    selectedPeriod: signal('08'),
    reviewCount: signal(0),
    savingAdvisor: signal(false),
    isTaxAdvisorModalOpen: signal(true),
    filteredTaxResults: () => [],
    advisorReport: () => ({ periodKey: '2026-08' }),
    advisorForm: {
      getRawValue: () => ({
        firmName: 'Kanzlei Test',
        advisorEmail: 'test@example.com',
        clientNumber: '1',
        consultantNumber: '2',
        skrStandard: 'SKR03',
      }),
    },
    downloadFile: vi.fn(),
  });

  return { bankService, component, syncStatus, taxAdvisorService, toast };
}

describe('AccountingComponent – Aktionsmeldungen', () => {
  it('bestätigt einen erfolgreichen Kontoauszug-Import', async () => {
    const { component, toast } = createComponent();
    const input = { files: [new File(['Buchung'], 'konto.csv')], value: 'konto.csv' };

    await component.onFileUpload({ target: input } as unknown as Event);

    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Kontoauszug wurde importiert.',
    });
  });

  it('meldet einen abgelehnten Kontoauszug-Import persistent mit der Ursache', async () => {
    const { bankService, component, toast } = createComponent();
    bankService.importBankStatementFile.mockResolvedValue({
      success: false,
      message: 'Keine Buchungen erkannt.',
    });

    await component.onFileUpload({
      target: { files: [new File(['leer'], 'konto.csv')], value: 'konto.csv' },
    } as unknown as Event);

    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Kontoauszug konnte nicht importiert werden.',
      description: 'Keine Buchungen erkannt.',
      persistent: true,
    });
  });

  it.each([
    [
      'Transaktion wurde ignoriert.',
      (component: AccountingComponent) => component.onIgnoreTransaction('tx-1'),
    ],
    [
      'Kontoauszug wurde zurückgesetzt.',
      (component: AccountingComponent) => component.onResetBankStatement(),
    ],
    [
      '§-25a-Journal wurde exportiert.',
      (component: AccountingComponent) => component.onDownloadDiffTaxJournal(),
    ],
  ])('bestätigt die Aktion „%s“', async (title, action) => {
    const { component, toast } = createComponent();

    await action(component);

    expect(toast.toasts()[0]).toMatchObject({ type: 'success', title });
  });

  it('bestätigt eine erfolgreich gebuchte Transaktion statt eines Seitenbanners', async () => {
    const { component, toast } = createComponent();

    await component.onBookTransaction('tx-1');

    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Transaktion wurde gebucht.',
    });
  });

  it('meldet eine abgelehnte Buchung persistent mit der Ursache', async () => {
    const { bankService, component, toast } = createComponent();
    bankService.bookTransaction.mockResolvedValue({
      status: 'failed',
      success: false,
      message: 'Transaktion oder Zuordnung nicht gefunden.',
      problem: {
        error: new Error('Transaktion oder Zuordnung nicht gefunden.'),
        reportedBySyncStatus: false,
      },
    });

    await component.onBookTransaction('tx-fehlt');

    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Transaktion konnte nicht gebucht werden.',
      description: 'Transaktion oder Zuordnung nicht gefunden.',
      persistent: true,
    });
  });

  it('bestätigt das Buchen aller exakten Treffer', async () => {
    const { component, toast } = createComponent();

    await component.onBookAllExactMatches();

    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Passende Transaktionen wurden gebucht.',
    });
  });

  it('meldet einen Batch ohne Treffer neutral statt als Erfolg', async () => {
    const { bankService, component, toast } = createComponent();
    bankService.bookAllExactMatches.mockResolvedValue({
      status: 'empty',
      bookedCount: 0,
      failedCount: 0,
      message: 'Keine passenden Transaktionen gefunden.',
      problems: [],
    });

    await component.onBookAllExactMatches();

    expect(toast.toasts()[0]).toMatchObject({
      type: 'info',
      title: 'Keine passenden Transaktionen gefunden.',
    });
  });

  it('meldet Batch-Teilerfolg als Warnung mit echten Zählern', async () => {
    const { bankService, component, toast } = createComponent();
    bankService.bookAllExactMatches.mockResolvedValue({
      status: 'partial',
      bookedCount: 1,
      failedCount: 1,
      message: '1 Transaktion gebucht, 1 fehlgeschlagen.',
      problems: [{ error: new Error('offline'), reportedBySyncStatus: true }],
    });

    await component.onBookAllExactMatches();

    expect(toast.toasts()[0]).toMatchObject({
      type: 'warning',
      title: 'Einige Transaktionen konnten nicht gebucht werden.',
      description: '1 Transaktion gebucht, 1 fehlgeschlagen.',
    });
  });

  it('meldet bei fehlgeschlagener Speicherung kein vorbereitetes Paket', async () => {
    const { component, taxAdvisorService, toast } = createComponent();
    taxAdvisorService.updateAdvisorConfig.mockRejectedValue(new Error('offline'));
    await component.onPrepareReportForAdvisor();
    expect(taxAdvisorService.prepareReportPackageForAdvisor).not.toHaveBeenCalled();
    expect(component.savingAdvisor()).toBe(false);
    expect(toast.toasts()[0].type).toBe('error');
  });
  it('schließt nach dem Speichern nur den Dialog für Kanzleidaten', async () => {
    const { component, toast } = createComponent();

    await component.onPrepareReportForAdvisor();

    expect(component.isTaxAdvisorModalOpen()).toBe(false);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'info',
      title: 'Kanzleidaten gespeichert.',
    });
  });

  it('erzeugt bei einem bereits zentral gemeldeten Buchungsfehler keinen zweiten Toast', async () => {
    const { bankService, component, syncStatus, toast } = createComponent();
    bankService.bookTransaction.mockRejectedValue(
      syncStatus.report('Buchen der Transaktion', new Error('offline')),
    );

    await component.onBookTransaction('tx-1');

    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toEqual([]);
  });

  it('meldet eine lokale Buchungsausnahme persistent', async () => {
    const { bankService, component, toast } = createComponent();
    bankService.bookTransaction.mockRejectedValue(new Error('Bankdienst nicht erreichbar'));

    await component.onBookTransaction('tx-1');

    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Transaktion konnte nicht gebucht werden.',
      description: 'Bankdienst nicht erreichbar',
      persistent: true,
    });
  });

  it('erzeugt für einen zentral gemeldeten Ergebnisfehler keinen zweiten Toast', async () => {
    const { bankService, component, syncStatus, toast } = createComponent();
    const error = syncStatus.report('Ignorieren der Banktransaktion', new Error('offline'));
    bankService.ignoreTransaction.mockResolvedValue({
      status: 'failed',
      success: false,
      message: error.message,
      problem: { error, reportedBySyncStatus: true },
    });

    await component.onIgnoreTransaction('tx-1');

    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toEqual([]);
  });
});
