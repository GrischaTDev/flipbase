import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  BankFormatType,
  BankBatchBookingResult,
  BankMutationResult,
  BankReconciliationMatch,
  BankReconciliationSummary,
  BankStatementImportResult,
  BankTransaction,
  BankTransactionStatus,
} from '../../../core/models/bank-reconciliation.models';
import { Json, Tables } from '../../../core/models/supabase.types';
import { AuthService } from '../../../core/services/auth.service';
import { LoggerService } from '../../../core/services/logger.service';
import { PurchaseService } from '../../../core/services/purchase.service';
import { SalesService } from '../../../core/services/sales.service';
import { StoreService } from '../../../core/services/store.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncFehlerAktion, SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import {
  MAX_BANK_FILE_BYTES,
  assertBankTextSize,
  parseCsv,
  parseMt940,
  parseCamt053Xml,
} from '../models/bank-statement-parser';
import { matchBankTransaction } from '../models/bank-transaction-matching';

export { MAX_BANK_FILE_BYTES, MAX_BANK_TRANSACTIONS } from '../models/bank-statement-parser';

interface BankContext {
  workspaceId: string | null;
  userId: string | null;
  revision: number;
}

@Injectable({
  providedIn: 'root',
})
export class BankReconciliationService {
  private readonly supabase = inject(SupabaseService, { optional: true });
  // Faellt auf eine eigene Instanz zurueck, damit Dienste auch ausserhalb
  // eines Injektionskontexts nutzbar bleiben - so erzeugen die Tests sie.
  private readonly logger = inject(LoggerService, { optional: true }) ?? new LoggerService();
  private readonly workspaceService = inject(WorkspaceService, { optional: true });
  private readonly auth = inject(AuthService, { optional: true });
  private contextKey = '';
  private contextRevision = 0;
  private loadRequestId = 0;
  private requestedContextRevision = -1;
  private readonly syncStatus = inject(SyncStatusService, { optional: true });
  private readonly storeService = inject(StoreService);
  private readonly salesService = inject(SalesService);
  private readonly purchaseService = inject(PurchaseService);
  readonly transactions = signal<BankTransaction[]>([]);
  readonly isProcessing = signal<boolean>(false);
  readonly selectedTransaction = signal<BankTransaction | null>(null);

  constructor() {
    this.captureContext();
    try {
      effect(() => {
        const context = this.captureContext();
        if (context.workspaceId && context.revision !== this.requestedContextRevision) {
          this.requestedContextRevision = context.revision;
          void this.loadFromSupabase(context.workspaceId);
        }
      });
    } catch {
      // Ignored in unit testing environments without ChangeDetectionScheduler
    }
  }

  async loadFromSupabase(workspaceId: string): Promise<void> {
    if (!this.supabase) return;
    const context = this.captureContext();
    if (context.workspaceId !== workspaceId) return;
    const requestId = ++this.loadRequestId;

    try {
      const { data, error } = await this.supabase.client
        .from('bank_transactions')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('booking_date', { ascending: false });

      if (!this.isCurrentContext(context) || requestId !== this.loadRequestId) return;
      if (error) throw error;
      if (data) {
        const mapped: BankTransaction[] = (data as Tables<'bank_transactions'>[]).map((t) => ({
          id: t.id,
          bookingDate: t.booking_date,
          valueDate: t.value_date || undefined,
          counterpartyName: t.counterparty_name,
          counterpartyIban: t.counterparty_iban || undefined,

          purpose: t.purpose,
          amount: Number(t.amount),
          currency: t.currency,
          sourceFormat: t.source_format as BankFormatType,
          status: t.status as BankTransactionStatus,
          match: (t.match_json as unknown as BankReconciliationMatch) || undefined,
          bookedAt: t.booked_at || undefined,
        }));
        this.transactions.set(mapped);
      }
    } catch (err) {
      this.logger.error('Verbindungsfehler beim Laden der Banktransaktionen:', err);
    }
  }

  readonly summary = computed<BankReconciliationSummary>(() => {
    const list = this.transactions();
    let totalIncome = 0;
    let totalExpense = 0;
    let matchedCount = 0;
    let bookedCount = 0;
    let openCount = 0;

    for (const tx of list) {
      if (tx.amount > 0) {
        totalIncome += tx.amount;
      } else {
        totalExpense += Math.abs(tx.amount);
      }

      if (tx.status === 'booked') {
        bookedCount++;
      } else if (tx.status === 'matched') {
        matchedCount++;
      } else if (tx.status === 'pending') {
        openCount++;
      }
    }

    const totalActive = list.filter((t) => t.status !== 'ignored').length;
    const matchableCount = matchedCount + bookedCount;
    const autoMatchRate = totalActive > 0 ? Math.round((matchableCount / totalActive) * 100) : 0;

    return {
      totalCount: list.length,
      totalIncome,
      totalExpense,
      matchedCount,
      bookedCount,
      openCount,
      autoMatchRate,
    };
  });

  private access?: ReturnType<WorkspaceService['readContext']>;
  private captureContext(): BankContext {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id ?? null;
    const userId = this.auth?.currentUser()?.id ?? null;
    const key = JSON.stringify([workspaceId, userId]);
    const access = this.workspaceService?.readContext?.();
    if (this.supabase && (key !== this.contextKey || this.access !== access)) {
      this.access = access;
      this.contextKey = key;
      this.contextRevision++;
      this.loadRequestId++;
      this.transactions.set([]);
      this.selectedTransaction.set(null);
    }
    return { workspaceId, userId, revision: this.contextRevision };
  }

  private isCurrentContext(context: BankContext): boolean {
    return (
      this.access === this.workspaceService?.readContext?.() &&
      context.revision === this.contextRevision &&
      context.workspaceId === (this.workspaceService?.currentWorkspace()?.id ?? null) &&
      context.userId === (this.auth?.currentUser()?.id ?? null)
    );
  }

  /**
   * Schreibt den aktuellen Stand in die Datenbank.
   *
   * Erst schreiben, dann entfernen, was es nicht mehr gibt: So entsteht kein
   * Moment, in dem der Bestand leer ist, falls das Schreiben scheitert.
   */
  private async persistTransactions(
    liste: BankTransaction[],
    vorgang: string,
    context = this.captureContext(),
  ): Promise<BankMutationResult> {
    if (!this.isCurrentContext(context))
      return this.fehlgeschlageneMutation(
        vorgang,
        new Error('Das Konto wurde inzwischen gewechselt.'),
      );
    const ws = this.workspaceService?.currentWorkspace();
    this.loadRequestId++;
    if (!this.supabase) {
      if (!this.isCurrentContext(context))
        return this.fehlgeschlageneMutation(
          vorgang,
          new Error('Das Konto wurde inzwischen gewechselt.'),
        );
      this.transactions.set(liste);
      return { status: 'success', success: true, message: `${vorgang} erfolgreich.` };
    }
    if (!ws) {
      return this.fehlgeschlageneMutation(vorgang, new Error('Kein aktives Konto.'));
    }

    try {
      const { data, error } = await this.supabase.client.rpc('replace_bank_transactions', {
        p_workspace_id: ws.id,
        p_transactions: liste.map((t) => ({
          id: t.id,
          booking_date: t.bookingDate,
          value_date: t.valueDate || null,
          counterparty_name: t.counterpartyName,
          counterparty_iban: t.counterpartyIban || null,
          purpose: t.purpose,
          amount: t.amount,
          currency: t.currency,
          source_format: t.sourceFormat,
          status: t.status,
          // Der Treffer ist ein eigener Typ; die Spalte nimmt beliebiges JSON.
          match_json: (t.match ?? null) as unknown as Json,
          booked_at: t.bookedAt || null,
        })) as unknown as Json,
      });
      if (error || data === null || data !== liste.length) {
        return this.fehlgeschlageneMutation(vorgang, error ?? new Error('Kein Datenbanktreffer.'));
      }

      if (!this.isCurrentContext(context))
        return this.fehlgeschlageneMutation(
          vorgang,
          new Error('Das Konto wurde inzwischen gewechselt.'),
        );
      this.transactions.set(liste);
      return { status: 'success', success: true, message: `${vorgang} erfolgreich.` };
    } catch (e: unknown) {
      return this.fehlgeschlageneMutation(vorgang, e);
    }
  }

  private fehlgeschlageneMutation(
    vorgang: string,
    error: unknown,
    aktion?: SyncFehlerAktion,
  ): BankMutationResult {
    const gemeldeterFehler = this.syncStatus?.melde(vorgang, error, aktion) ?? error;
    return {
      status: 'failed',
      success: false,
      message:
        gemeldeterFehler instanceof Error ? gemeldeterFehler.message : String(gemeldeterFehler),
      problem: { error: gemeldeterFehler, reportedBySyncStatus: Boolean(this.syncStatus) },
    };
  }

  /**
   * Primary File Import Dispatcher. Auto-detects whether file is CSV, MT940 or CAMT.053 XML.
   */
  async importBankStatementFile(file: File): Promise<BankStatementImportResult> {
    const context = this.captureContext();
    this.isProcessing.set(true);
    try {
      if (file.size > MAX_BANK_FILE_BYTES)
        throw new Error('Kontoauszüge dürfen höchstens 10 MiB groß sein.');
      const text = await file.text();
      assertBankTextSize(text);
      if (!this.isCurrentContext(context))
        throw new Error('Das Konto wurde inzwischen gewechselt.');
      const fileName = file.name.toLowerCase();

      let parsed: BankTransaction[] = [];
      let format: BankFormatType = 'csv_auto';

      if (fileName.endsWith('.xml') || text.includes('<?xml') || text.includes('<Document')) {
        format = 'camt053';
        parsed = this.parseCamt053Xml(text);
      } else if (
        fileName.endsWith('.sta') ||
        fileName.endsWith('.940') ||
        text.includes(':20:') ||
        text.includes(':61:')
      ) {
        format = 'mt940';
        parsed = this.parseMt940(text);
      } else {
        format = 'csv_auto';
        parsed = this.parseCsv(text);
      }

      if (parsed.length === 0) {
        return {
          success: false,
          formatDetected: format,
          fileName: file.name,
          transactionCount: 0,
          totalIncome: 0,
          totalExpense: 0,
          matchedCount: 0,
          message: 'Keine gültigen Banktransaktionen in der Datei gefunden.',
        };
      }

      if (context.workspaceId)
        await Promise.all([
          this.salesService.requireAllSales(context.workspaceId),
          this.purchaseService.requireAllPurchases(context.workspaceId),
        ]);
      if (!this.isCurrentContext(context))
        throw new Error('Das Konto wurde inzwischen gewechselt.');

      // Run automatic matching for all imported transactions
      const matched = parsed.map((tx) => this.runMatchingEngine(tx));

      const persistenz = await this.persistTransactions(
        matched,
        'Importieren der Banktransaktionen',
        context,
      );
      if (persistenz.status === 'failed') {
        return {
          success: false,
          formatDetected: format,
          fileName: file.name,
          transactionCount: 0,
          totalIncome: 0,
          totalExpense: 0,
          matchedCount: 0,
          message: persistenz.message,
          problem: persistenz.problem,
        };
      }

      const matchedCount = matched.filter((t) => t.match && t.match.confidence >= 80).length;
      let totalIncome = 0;
      let totalExpense = 0;
      for (const t of matched) {
        if (t.amount > 0) totalIncome += t.amount;
        else totalExpense += Math.abs(t.amount);
      }

      return {
        success: true,
        formatDetected: format,
        fileName: file.name,
        transactionCount: matched.length,
        totalIncome,
        totalExpense,
        matchedCount,
        message: `${matched.length} Transaktionen (${format.toUpperCase()}) erfolgreich importiert und abgeglichen.`,
      };
    } catch (err: unknown) {
      return {
        success: false,
        formatDetected: 'csv_auto',
        fileName: file.name,
        transactionCount: 0,
        totalIncome: 0,
        totalExpense: 0,
        matchedCount: 0,
        message:
          'Fehler beim Lesen der Bankdatei: ' +
          (err instanceof Error ? err.message : 'Unbekanntes Format'),
      };
    } finally {
      this.isProcessing.set(false);
    }
  }

  /**
   * Parses German bank CSV formats (Sparkasse, DKB, Volksbank, N26, Commerzbank, PayPal).
   */
  public parseCsv(content: string): BankTransaction[] {
    return parseCsv(content);
  }

  /**
   * Parses standard MT940 SWIFT bank statement text files.
   */
  public parseMt940(content: string): BankTransaction[] {
    return parseMt940(content);
  }

  /**
   * Parses CAMT.053 XML standard ISO 20022 bank statements.
   */
  public parseCamt053Xml(xmlString: string): BankTransaction[] {
    return parseCamt053Xml(xmlString);
  }

  /**
   * Intelligent Matching Engine: Correlates a Bank Transaction with Webshop Orders, Sales, and Purchases.
   */
  public runMatchingEngine(tx: BankTransaction): BankTransaction {
    return matchBankTransaction(tx, this.storeService, this.salesService, this.purchaseService);
  }

  /**
   * Books a single matched transaction. Updates StoreOrder or generates invoice if applicable.
   */
  async bookTransaction(txId: string): Promise<BankMutationResult> {
    return this.bookTransactionWithinAction(txId);
  }

  private async bookTransactionWithinAction(
    txId: string,
    aktion?: SyncFehlerAktion,
  ): Promise<BankMutationResult> {
    const context = this.captureContext();
    this.loadRequestId++;
    const list = this.transactions();
    const tx = list.find((t) => t.id === txId);
    if (!tx || !tx.match) {
      return {
        status: 'failed',
        success: false,
        message: 'Transaktion oder Zuordnung nicht gefunden.',
        problem: {
          error: new Error('Transaktion oder Zuordnung nicht gefunden.'),
          reportedBySyncStatus: false,
        },
      };
    }

    const now = new Date().toISOString();
    const ws = this.workspaceService?.currentWorkspace();
    if (this.supabase && !ws) {
      return this.fehlgeschlageneMutation(
        'Buchen der Banktransaktion',
        new Error('Kein aktives Konto.'),
        aktion,
      );
    }
    if (this.supabase && ws) {
      try {
        const { data, error } = await this.supabase.client.rpc('book_bank_transaction', {
          p_workspace_id: ws.id,
          p_transaction_id: tx.id,
          p_booked_at: now,
          p_store_order_id: tx.match.targetType === 'store_order' ? tx.match.targetId : undefined,
        });
        if (error || data === null) {
          return this.fehlgeschlageneMutation(
            'Buchen der Banktransaktion',
            error ?? new Error('Kein Datenbanktreffer.'),
            aktion,
          );
        }
      } catch (error: unknown) {
        return this.fehlgeschlageneMutation('Buchen der Banktransaktion', error, aktion);
      }
    }

    if (!this.isCurrentContext(context))
      return this.fehlgeschlageneMutation(
        'Buchen der Banktransaktion',
        new Error('Das Konto wurde inzwischen gewechselt.'),
        aktion,
      );
    const aktualisiert = list.map((t) =>
      t.id === txId ? { ...t, status: 'booked' as const, bookedAt: now } : t,
    );
    if (!this.supabase || !ws) {
      const persistenz = await this.persistTransactions(aktualisiert, 'Buchen der Banktransaktion');
      if (persistenz.status === 'failed') return persistenz;
    } else {
      this.transactions.set(aktualisiert);
    }

    if (tx.match.targetType === 'store_order') {
      this.storeService.orders.update((orders) =>
        orders.map((order) =>
          order.id === tx.match?.targetId
            ? { ...order, paymentStatus: 'paid' as const, status: 'confirmed' as const }
            : order,
        ),
      );
    }

    return {
      status: 'success',
      success: true,
      message: `Transaktion "${tx.purpose}" erfolgreich gebucht und mit ${tx.match.targetReference} abgeglichen.`,
    };
  }

  /**
   * Batch books all transactions with high confidence (>= 90%).
   */
  async bookAllExactMatches(): Promise<BankBatchBookingResult> {
    const context = this.captureContext();
    const list = this.transactions();
    const toBook = list.filter(
      (t) => t.status === 'matched' && t.match && t.match.confidence >= 90,
    );

    if (toBook.length === 0) {
      return {
        status: 'empty',
        bookedCount: 0,
        failedCount: 0,
        message: 'Keine passenden Transaktionen gefunden.',
        problems: [],
      };
    }

    const aktion = this.syncStatus?.neueFehlerAktion();
    try {
      const results = [];
      for (const tx of toBook) {
        if (!this.isCurrentContext(context)) {
          results.push(
            this.fehlgeschlageneMutation(
              'Buchen der Banktransaktion',
              new Error('Das Konto wurde inzwischen gewechselt.'),
              aktion,
            ),
          );
          break;
        }
        results.push(await this.bookTransactionWithinAction(tx.id, aktion));
      }
      const bookedCount = results.filter(({ status }) => status === 'success').length;
      const failed = results.filter((result) => result.status === 'failed');
      const failedCount = failed.length;

      return {
        status: bookedCount === 0 ? 'failed' : failedCount > 0 ? 'partial' : 'success',
        bookedCount,
        failedCount,
        message:
          failedCount > 0
            ? `${bookedCount} Transaktionen gebucht, ${failedCount} fehlgeschlagen.`
            : `${bookedCount} exakte Treffer erfolgreich automatisch gebucht.`,
        problems: failed.map(({ problem }) => problem),
      };
    } finally {
      if (aktion) this.syncStatus?.beendeFehlerAktion(aktion);
    }
  }

  /**
   * Manually assigns an unmatched transaction.
   */
  async manualAssign(txId: string, match: BankReconciliationMatch): Promise<BankMutationResult> {
    const context = this.captureContext();
    const tx = this.transactions().find((t) => t.id === txId);
    const incomeTarget = match.targetType === 'sale' || match.targetType === 'store_order';
    const expenseTarget =
      match.targetType === 'purchase' || match.targetType === 'operating_expense';
    const duplicate = this.transactions().some(
      (t) =>
        t.id !== txId &&
        (t.status === 'matched' || t.status === 'booked') &&
        t.match?.targetType === match.targetType &&
        t.match.targetId === match.targetId,
    );
    if (
      !tx ||
      !['pending', 'matched'].includes(tx.status) ||
      tx.currency !== 'EUR' ||
      !Number.isFinite(tx.amount) ||
      !(tx.amount > 0 ? incomeTarget : tx.amount < 0 && expenseTarget) ||
      !match.targetId.trim() ||
      !Number.isFinite(match.targetAmount) ||
      match.targetAmount <= 0 ||
      duplicate
    ) {
      const message =
        'Diese Bankbewegung oder dieser Eintrag kann nicht zugeordnet werden. Bitte aktualisiere die Auswahl.';
      return {
        status: 'failed',
        success: false,
        message,
        problem: { error: new Error(message), reportedBySyncStatus: false },
      };
    }
    const aktualisiert = this.transactions().map((t) =>
      t.id === txId
        ? {
            ...t,
            status: 'matched' as const,
            match: { ...match, confidence: 100, confidenceLabel: 'manual' as const },
          }
        : t,
    );
    if (!this.supabase)
      return this.persistTransactions(aktualisiert, 'Zuordnen der Banktransaktion', context);
    if (!context.workspaceId || !this.isCurrentContext(context))
      return this.fehlgeschlageneMutation(
        'Zuordnen der Banktransaktion',
        new Error('Das Konto wurde inzwischen gewechselt.'),
      );
    this.loadRequestId++;
    try {
      const { data, error } = await this.supabase.client
        .from('bank_transactions')
        .update({
          status: 'matched',
          match_json: { ...match, confidence: 100, confidenceLabel: 'manual' } as unknown as Json,
        })
        .eq('workspace_id', context.workspaceId)
        .eq('id', txId)
        .eq('amount', tx.amount)
        .eq('currency', tx.currency)
        .in('status', ['pending', 'matched'])
        .select('id');
      if (error || data?.length !== 1 || data[0].id !== txId)
        return this.fehlgeschlageneMutation(
          'Zuordnen der Banktransaktion',
          error ??
            new Error(
              'Die Bankbewegung wurde inzwischen verändert. Bitte aktualisiere die Auswahl.',
            ),
        );
      if (!this.isCurrentContext(context))
        return this.fehlgeschlageneMutation(
          'Zuordnen der Banktransaktion',
          new Error('Das Konto wurde inzwischen gewechselt.'),
        );
      this.transactions.update((list) =>
        list.map((current) =>
          current.id === txId
            ? {
                ...current,
                status: 'matched',
                match: { ...match, confidence: 100, confidenceLabel: 'manual' },
              }
            : current,
        ),
      );
      return { status: 'success', success: true, message: 'Bankbewegung wurde zugeordnet.' };
    } catch (error: unknown) {
      return this.fehlgeschlageneMutation('Zuordnen der Banktransaktion', error);
    }
  }

  /**
   * Ignores a transaction from reconciliation.
   */
  async ignoreTransaction(txId: string): Promise<BankMutationResult> {
    const context = this.captureContext();
    if (this.supabase && !context.workspaceId)
      return this.fehlgeschlageneMutation(
        'Ignorieren der Banktransaktion',
        new Error('Kein aktives Konto.'),
      );
    const vorhanden = this.transactions().some((tx) => tx.id === txId);
    if (!vorhanden) {
      return {
        status: 'failed',
        success: false,
        message: 'Transaktion nicht gefunden.',
        problem: { error: new Error('Transaktion nicht gefunden.'), reportedBySyncStatus: false },
      };
    }
    const aktualisiert = this.transactions().map((tx) =>
      tx.id === txId ? { ...tx, status: 'ignored' as const } : tx,
    );
    return this.persistTransactions(aktualisiert, 'Ignorieren der Banktransaktion');
  }

  /**
   * Resets all loaded transactions.
   */
  async resetStatement(): Promise<BankMutationResult> {
    return this.persistTransactions([], 'Zurücksetzen des Kontoauszugs');
  }
}
