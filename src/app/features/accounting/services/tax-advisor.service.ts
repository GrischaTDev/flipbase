import { Injectable, effect, inject, signal } from '@angular/core';
import {
  DatevAccountBalance,
  MonthlyTaxReport,
  TaxAdvisorConfig,
} from '../../../core/models/accounting.models';
import { Purchase, Sale, TaxCalculationResult } from '../../../core/models/flipbase.models';
import { WebhookService } from '../../../core/services/webhook.service';
import { WebPushService } from '../../../core/services/web-push.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { TaxEngineService } from './tax-engine.service';

interface AdvisorContext {
  workspaceId: string | null;
  userId: string | null;
  revision: number;
}

@Injectable({
  providedIn: 'root',
})
export class TaxAdvisorService {
  private readonly supabase = inject(SupabaseService, { optional: true });
  private readonly taxEngine = inject(TaxEngineService);
  private readonly syncStatus = inject(SyncStatusService, { optional: true });
  private readonly workspaceService = inject(WorkspaceService, { optional: true });
  private readonly auth = inject(AuthService, { optional: true });
  private contextKey = '';
  private contextRevision = 0;
  private loadRequestId = 0;
  private requestedContextRevision = -1;
  private readonly webhookService = inject(WebhookService, { optional: true });
  private readonly webPushService = inject(WebPushService, { optional: true });

  readonly advisorConfig = signal<TaxAdvisorConfig>(this.defaultAdvisorConfig());
  readonly isPreparingReport = signal<boolean>(false);
  readonly lastPreparationResult = signal<{
    status: 'prepared';
    message: string;
    timestamp: string;
  } | null>(null);

  constructor() {
    this.captureContext();
    // Hinweis: effect() benoetigt einen ChangeDetectionScheduler. Die
    // Service-Tests erzeugen die Dienste noch mit einem blanken Injector, in
    // dem dieser fehlt. Bis die Testumgebung auf TestBed mit jsdom
    // umgestellt ist, bleibt dieser Schutz noetig - ohne ihn schlagen 39 Tests
    // fehl. Danach ersatzlos entfernen.
    try {
      effect(() => {
        const context = this.captureContext();
        if (context.workspaceId && context.revision !== this.requestedContextRevision) {
          this.requestedContextRevision = context.revision;
          void this.loadFromSupabase(context.workspaceId);
        }
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  private defaultAdvisorConfig(): TaxAdvisorConfig {
    return {
      firmName: this.supabase ? '' : 'Kanzlei Dr. Müller & Partner Steuerberater',
      advisorEmail: this.supabase ? '' : 'mandanten@steuerberatung-mueller.de',
      clientNumber: this.supabase ? '' : '10854',
      consultantNumber: this.supabase ? '' : '20941',
      skrStandard: 'SKR03',
      autoSendOnFirstOfMonth: false,
      includeDiffTaxJournal: true,
      includeDatevBookingStack: true,
      includePdfReport: true,
    };
  }

  private access?: ReturnType<WorkspaceService['readContext']>;
  private captureContext(): AdvisorContext {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id ?? null;
    const userId = this.auth?.currentUser()?.id ?? null;
    const key = JSON.stringify([workspaceId, userId]);
    const access = this.workspaceService?.readContext?.();
    if (this.supabase && (key !== this.contextKey || this.access !== access)) {
      this.access = access;
      this.contextKey = key;
      this.contextRevision++;
      this.loadRequestId++;
      this.advisorConfig.set(this.defaultAdvisorConfig());
      this.lastPreparationResult.set(null);
    }
    return { workspaceId, userId, revision: this.contextRevision };
  }

  private isCurrentContext(context: AdvisorContext): boolean {
    return (
      this.access === this.workspaceService?.readContext?.() &&
      context.revision === this.contextRevision &&
      context.workspaceId === (this.workspaceService?.currentWorkspace()?.id ?? null) &&
      context.userId === (this.auth?.currentUser()?.id ?? null)
    );
  }

  async loadFromSupabase(workspaceId: string): Promise<void> {
    if (!this.supabase) return;
    const context = this.captureContext();
    if (context.workspaceId !== workspaceId) return;
    const requestId = ++this.loadRequestId;

    try {
      const { data, error } = await this.supabase.client
        .from('tax_advisor_configs')
        .select('*')
        .eq('workspace_id', workspaceId)
        .maybeSingle();

      if (!this.isCurrentContext(context) || requestId !== this.loadRequestId) return;
      if (error) throw error;
      if (!data) {
        this.advisorConfig.set(this.defaultAdvisorConfig());
        return;
      }
      if (data) {
        const cfg: TaxAdvisorConfig = {
          firmName: data.firm_name || '',
          advisorEmail: data.advisor_email || '',
          clientNumber: data.client_number || '',
          consultantNumber: data.consultant_number || '',
          skrStandard: (data.skr_standard as 'SKR03' | 'SKR04') || 'SKR03',
          autoSendOnFirstOfMonth: data.auto_send_on_first_of_month,
          includeDiffTaxJournal: data.include_diff_tax_journal,
          includeDatevBookingStack: data.include_datev_booking_stack,
          includePdfReport: data.include_pdf_report,
        };
        this.advisorConfig.set(cfg);
      }
    } catch (err) {
      this.syncStatus?.report('Laden der Steuerberaterkonfiguration', err);
    }
  }

  async updateAdvisorConfig(updates: Partial<TaxAdvisorConfig>): Promise<void> {
    const context = this.captureContext();
    this.loadRequestId++;
    const updated = { ...this.advisorConfig(), ...updates };
    if (this.supabase) {
      if (!context.workspaceId) throw new Error('Arbeitsbereich fehlt.');
      const { error } = await this.supabase.client.from('tax_advisor_configs').upsert(
        {
          workspace_id: context.workspaceId,
          firm_name: updated.firmName,
          advisor_email: updated.advisorEmail,
          client_number: updated.clientNumber,
          consultant_number: updated.consultantNumber,
          skr_standard: updated.skrStandard,
          auto_send_on_first_of_month: updated.autoSendOnFirstOfMonth,
          include_diff_tax_journal: updated.includeDiffTaxJournal,
          include_datev_booking_stack: updated.includeDatevBookingStack,
          include_pdf_report: updated.includePdfReport,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'workspace_id' },
      );
      if (!this.isCurrentContext(context)) throw new Error('Arbeitsbereich wurde gewechselt.');
      if (error)
        throw this.syncStatus?.report('Speichern der Steuerberaterkonfiguration', error) ?? error;
      this.loadRequestId++;
    }
    this.advisorConfig.set(updated);
  }

  /**
   * Builds an aggregated Monthly Tax Report for the tax advisor with SKR account balances.
   */
  buildMonthlyReport(
    year: number,
    period: string,
    taxResults: TaxCalculationResult[],
    purchases: Purchase[],
    sales: Sale[],
    workspaceName = 'Flipbase Reselling HQ',
  ): MonthlyTaxReport {
    const cfg = this.advisorConfig();
    const periodLabel = period === 'all' ? `Gesamtjahr ${year}` : `${period} ${year}`;
    const periodKey = `${year}-${period}`;
    const reviewCount = taxResults.filter(
      (result) => result.calculation_status !== 'complete',
    ).length;
    const saleIds = new Set(taxResults.map((result) => result.sale_id));
    const periodSales = sales.filter((sale) => saleIds.has(sale.id));
    const periodPurchases = purchases.filter((purchase) => {
      if (purchase.entry_status && purchase.entry_status !== 'finalized') return false;
      const date = new Date(purchase.purchase_date.slice(0, 10) + 'T00:00:00');
      if (date.getFullYear() !== year) return false;
      const month = date.getMonth() + 1;
      if (period === 'all') return true;
      if (/^Q[1-4]$/.test(period)) return Math.ceil(month / 3) === Number(period.slice(1));
      return month === Number(period);
    });

    const grossRevenue = taxResults.reduce((sum, r) => sum + r.gross_revenue, 0);
    const diff25aResults = taxResults.filter((r) => r.tax_mode === 'diff_25a');
    const regular19Results = taxResults.filter((r) => r.tax_mode === 'regular_19');

    const diff25aRevenue = diff25aResults.reduce((sum, r) => sum + r.gross_revenue, 0);
    const regular19Revenue = regular19Results.reduce((sum, r) => sum + r.gross_revenue, 0);

    const totalCostOfGoodsSold = taxResults.reduce((sum, r) => sum + r.total_purchase_cost, 0);
    const operatingExpenses = periodSales.reduce(
      (sum, s) =>
        sum +
        (s.platform_fee || 0) +
        (s.shipping_cost || 0) +
        (s.packaging_cost || 0) +
        (s.other_costs || 0),
      0,
    );

    const grossProfitMargin = grossRevenue - totalCostOfGoodsSold;
    const diffTaxBase = diff25aResults.reduce((sum, r) => sum + r.tax_base, 0);
    const vatPayable = taxResults.reduce((sum, r) => sum + r.vat_amount, 0);
    const inputTaxDeductible = taxResults.reduce((sum, r) => sum + r.input_tax_deductible, 0);
    const estimatedTaxDue = vatPayable - inputTaxDeductible;
    const netIncomeAfterTax = taxResults.reduce(
      (sum, result) => sum + result.net_profit_after_tax,
      0,
    );

    // Compute SKR03 or SKR04 Account Balances
    const isSkr04 = cfg.skrStandard === 'SKR04';
    const accBank = isSkr04 ? '1800' : '1200';
    const accRevDiff = isSkr04 ? '4200' : '8200';
    const accRev19 = isSkr04 ? '4400' : '8400';
    const costOfGoodsAccount = isSkr04 ? '5200' : '3200';
    const accPorto = isSkr04 ? '6800' : '4910';
    const feesAccount = isSkr04 ? '6855' : '4970';
    const accUstDiff = isSkr04 ? '3800' : '1776';
    const inputTaxAccount = isSkr04 ? '1406' : '1576';

    const accountBalances: DatevAccountBalance[] = [
      {
        accountNumber: accBank,
        accountName: 'Bank / Kasse (Gegenkonto)',
        debit: grossRevenue,
        credit: operatingExpenses + totalCostOfGoodsSold,
        balance: grossRevenue - operatingExpenses - totalCostOfGoodsSold,
      },
      {
        accountNumber: accRevDiff,
        accountName: 'Erlöse § 25a Differenzbesteuerung',
        debit: 0,
        credit: diff25aRevenue,
        balance: -diff25aRevenue,
      },
      {
        accountNumber: accRev19,
        accountName: 'Erlöse 19% Regelbesteuerung',
        debit: 0,
        credit: regular19Revenue,
        balance: -regular19Revenue,
      },
      {
        accountNumber: costOfGoodsAccount,
        accountName: 'Wareneingang § 25a (Wareneinsatz)',
        debit: totalCostOfGoodsSold,
        credit: 0,
        balance: totalCostOfGoodsSold,
      },
      {
        accountNumber: accPorto,
        accountName: 'Ausgehende Frachten & Porto',
        debit: periodSales.reduce(
          (sum, s) => sum + (s.shipping_cost || 0) + (s.packaging_cost || 0),
          0,
        ),
        credit: 0,
        balance: periodSales.reduce(
          (sum, s) => sum + (s.shipping_cost || 0) + (s.packaging_cost || 0),
          0,
        ),
      },
      {
        accountNumber: feesAccount,
        accountName: 'Verkaufsgebühren Marktplätze (eBay/Vinted)',
        debit: periodSales.reduce((sum, s) => sum + (s.platform_fee || 0), 0),
        credit: 0,
        balance: periodSales.reduce((sum, s) => sum + (s.platform_fee || 0), 0),
      },
      {
        accountNumber: accUstDiff,
        accountName: 'Umsatzsteuer Zahllast (UStVA)',
        debit: 0,
        credit: vatPayable,
        balance: -vatPayable,
      },
      {
        accountNumber: inputTaxAccount,
        accountName: 'Abziehbare Vorsteuer',
        debit: inputTaxDeductible,
        credit: 0,
        balance: inputTaxDeductible,
      },
    ];

    return {
      periodKey,
      periodLabel,
      generatedAt: new Date().toISOString(),
      workspaceName,
      taxAdvisor: cfg,
      calculationStatus: reviewCount > 0 ? 'needs_review' : 'complete',
      reviewCount,
      salesCount: saleIds.size,
      purchasesCount: periodPurchases.length,
      grossRevenue: Number(grossRevenue.toFixed(2)),
      diff25aRevenue: Number(diff25aRevenue.toFixed(2)),
      regular19Revenue: Number(regular19Revenue.toFixed(2)),
      totalCostOfGoodsSold: reviewCount > 0 ? null : Number(totalCostOfGoodsSold.toFixed(2)),
      operatingExpenses: Number(operatingExpenses.toFixed(2)),
      grossProfitMargin: reviewCount > 0 ? null : Number(grossProfitMargin.toFixed(2)),
      diffTaxBase: reviewCount > 0 ? null : Number(diffTaxBase.toFixed(2)),
      vatPayable: reviewCount > 0 ? null : Number(vatPayable.toFixed(2)),
      inputTaxDeductible: Number(inputTaxDeductible.toFixed(2)),
      estimatedTaxDue: reviewCount > 0 ? null : Number(estimatedTaxDue.toFixed(2)),
      netIncomeAfterTax: reviewCount > 0 ? null : Number(netIncomeAfterTax.toFixed(2)),
      accountBalances: reviewCount > 0 ? [] : accountBalances,
    };
  }

  private assertResultsComplete(results: TaxCalculationResult[]): void {
    if (
      results.some(
        (result) =>
          result.calculation_status !== 'complete' ||
          (result.tax_mode === 'diff_25a' &&
            (result.tax_purchase_cost == null || result.tax_margin == null)),
      )
    ) {
      throw new Error(
        'Bitte zuerst die markierten Einkaufspreise und Kosten prüfen. Der Steuerexport ist noch unvollständig.',
      );
    }
  }

  private assertReportComplete(report: MonthlyTaxReport): void {
    if (report.calculationStatus !== 'complete' || report.reviewCount > 0) {
      throw new Error(
        'Bitte zuerst die markierten Einkaufspreise und Kosten prüfen. Das Berichtspaket ist noch unvollständig.',
      );
    }
  }

  /** Entschärft Werte, die ein Tabellenprogramm sonst als Formel ausführen würde. */
  private escapeFormula(value: string): string {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  }

  /**
   * Erzeugt den DATEV-Buchungsstapel für die Steuerkanzlei.
   *
   * Delegiert an den TaxEngineService. Zuvor gab es hier eine zweite, eigene
   * Umsetzung mit gravierenden Fehlern: Die Felder der Buchungszeilen waren
   * gegenüber den Spaltenüberschriften um eine Position verschoben – das
   * Bankkonto landete in der Spalte „BU-Schlüssel", das Belegdatum blieb leer
   * und stand stattdessen in „Belegfeld 1". Zusätzlich hatte die Kopfzeile 26
   * statt 31 Felder, das Datum stand als MMTT statt TTMM, und die Zeilen waren
   * mit LF statt CRLF getrennt.
   */
  generateDatevExtfCsv(report: MonthlyTaxReport, results: TaxCalculationResult[]): string {
    this.assertReportComplete(report);
    this.assertResultsComplete(results);
    return this.taxEngine.generateDatevCsv(results, this.exportOptions(report.periodLabel));
  }
  exportOptions(label: string) {
    const cfg = this.advisorConfig();
    if (
      !/^\d{4,7}$/.test(cfg.consultantNumber) ||
      Number(cfg.consultantNumber) < 1001 ||
      !/^\d{1,5}$/.test(cfg.clientNumber) ||
      Number(cfg.clientNumber) < 1
    ) {
      throw new Error('Bitte Berater- und Mandantennummer im Berichtspaket prüfen.');
    }
    return {
      skrStandard: cfg.skrStandard,
      advisorNumber: cfg.consultantNumber,
      clientNumber: cfg.clientNumber,
      description: label,
    };
  }

  /**
   * Generates a detailed Differential Taxation Journal (§ 25a UStG).
   */
  generateDiffTaxJournalCsv(results: TaxCalculationResult[]): string {
    this.assertResultsComplete(results);
    const headers = [
      'Verkauf-ID',
      'Artikelbezeichnung',
      'Einkaufspreis gemäß § 25a (EUR)',
      'Verkaufsdatum',
      'Verkaufspreis (EUR)',
      'Differenz gemäß § 25a (brutto)',
      'Bemessungsgrundlage USt (EUR)',
      'Umsatzsteuersatz',
      'Enthaltene USt (EUR)',
      'Ergebnis nach Kosten und Steuer (EUR)',
      'Steuerregelung',
    ];

    const diffResults = results.filter((r) => r.tax_mode === 'diff_25a');
    const rows = diffResults.map((r) => {
      return [
        `"${r.sale_id}"`,
        `"${this.escapeFormula(r.item_title).replace(/"/g, '""')}"`,
        (r.tax_purchase_cost ?? 0).toFixed(2).replace('.', ','),
        `"${r.sale_date}"`,
        r.gross_revenue.toFixed(2).replace('.', ','),
        (r.tax_margin ?? 0).toFixed(2).replace('.', ','),
        r.tax_base.toFixed(2).replace('.', ','),
        '"19% (§ 25a)"',
        r.vat_amount.toFixed(2).replace('.', ','),
        r.net_profit_after_tax.toFixed(2).replace('.', ','),
        '"Differenzbesteuerung § 25a UStG"',
      ].join(';');
    });

    // CRLF als Zeilenende: Buchhaltungsprogramme und DATEV erwarten es so.
    return [headers.join(';'), ...rows].join('\r\n');
  }

  /**
   * Bereitet das Monatspaket lokal vor. Ein externer E-Mail-Versand ist noch
   * nicht angebunden und wird deshalb weder behauptet noch simuliert.
   */
  async prepareReportPackageForAdvisor(
    report: MonthlyTaxReport,
    email?: string,
  ): Promise<{ status: 'prepared'; message: string; timestamp: string }> {
    this.lastPreparationResult.set(null);
    this.assertReportComplete(report);
    this.isPreparingReport.set(true);
    try {
      const cfg = this.advisorConfig();
      const targetEmail = email || cfg.advisorEmail;
      const result = {
        status: 'prepared' as const,
        message: `Monatspaket für ${report.periodLabel} wurde für ${cfg.firmName} (${targetEmail}) vorbereitet. Ein echter E-Mail-Versand ist noch nicht eingerichtet.`,
        timestamp: new Date().toISOString(),
      };

      this.lastPreparationResult.set(result);

      if (this.webPushService) {
        this.webPushService.sendNotification('DATEV-Monatspaket vorbereitet', {
          body: result.message,
          tag: `tax-preparation-${report.periodKey}`,
        });
      }

      if (this.webhookService) {
        this.webhookService.addNotification({
          title: 'Kanzlei-Monatspaket vorbereitet',
          message: `${report.periodLabel} (${report.salesCount} Verkäufe) für ${targetEmail} vorbereitet.`,
          type: 'system',
        });
      }

      return result;
    } finally {
      this.isPreparingReport.set(false);
    }
  }
}
