import { PendingRead, readContext, workspaceValue } from './pending-read';
import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';
import { ProfitEngineService } from './profit-engine.service';
import { InventoryService } from './inventory.service';
import { WebhookService } from './webhook.service';
import { SyncStatusService } from './sync-status.service';
import {
  Sale,
  SaleCostCategory,
  SaleCostEntry,
  SaleLine,
  SaleLineLotAllocation,
  ShippingMode,
  StockMovement,
} from '../models/flipbase.models';
import { MutationResult } from '../models/mutation-result.model';
import { SaleMetrics } from '../models/sale-metrics.models';
import { StockService } from './stock.service';
import { ReturnRecord } from '../models/return.models';
import { readCreditNoteCompanySnapshot } from '../models/company-document.models';
import { INVENTORY_RECONCILIATION_AUDIT_REASONS } from '../models/inventory-reconciliation';
import { calculateStoredSaleMetrics } from '../utils/sale-metrics';
import { saleCostBasisStatus } from '../utils/cost-basis';

/** PostgREST liefert höchstens 1000 Zeilen je Antwort; kleinere Blöcke halten jede Antwort kurz. */
const SALES_BLOCK_SIZE = 500;
const MAX_LOAD_ATTEMPTS = 3;

const SALE_COLUMNS = `
  *,
  inventory_item:inventory_items(
    *,
    purchase:purchases(*, source:sources(*), supplier:suppliers(*)),
    costs:item_costs(*),
    media:item_media(*),
    purchase_line:purchase_lines!inventory_items_purchase_line_id_fkey(
      purchase_id,
      catalog_product:catalog_products!purchase_lines_catalog_product_id_fkey(
        catalog_product_media(storage_path, is_primary, sort_order, created_at, id)
      )
    )
  ),
  sale_lines:sale_lines!sale_lines_sale_id_fkey(
    *,
    inventory_item:inventory_items!sale_lines_inventory_item_id_fkey(
      *, purchase:purchases(*), costs:item_costs(*), media:item_media(*),
      purchase_line:purchase_lines!inventory_items_purchase_line_id_fkey(
        purchase_id,
        catalog_product:catalog_products!purchase_lines_catalog_product_id_fkey(
          catalog_product_media(storage_path, is_primary, sort_order, created_at, id)
        )
      )
    ),
    catalog_product:catalog_products!sale_lines_catalog_product_id_fkey(
      catalog_product_media(storage_path, is_primary, sort_order, created_at, id)
    ),
    lot_allocations:sale_line_lot_allocations!sale_line_lot_allocations_sale_line_id_fkey(*, stock_lot:stock_lots!sale_line_lot_allocations_stock_lot_id_fkey(*, purchase:purchases!stock_lots_purchase_id_fkey(*))),
    stock_movements:stock_movements!stock_movements_sale_line_id_fkey(*)
  ),
  correction:sale_corrections!sale_corrections_original_sale_id_fkey(*),
  refunds:returns!returns_sale_id_fkey(id, return_date, refund_amount, is_full_refund),
  cost_entries:sale_cost_entries!sale_cost_entries_sale_id_fkey(*)
`;

export interface CreateSalePayload {
  inventory_item_id: string;
  platform: string;
  sale_price: number;
  sale_date: string;
  platform_fee?: number;
  shipping_cost?: number;
  packaging_cost?: number;
  other_costs?: number;
  external_order_id?: string | null;
  external_listing_id?: string | null;
  buyer_notes?: string | null;
}

export interface RecordSaleLineInput {
  readonly purchaseId?: string | null;
  readonly positionKind?: 'stock' | 'free';
  readonly catalogProductId?: string;
  readonly inventoryItemId?: string;
  readonly titleSnapshot?: string;
  readonly quantity: number;
  readonly unitSalePrice: number;
}

export interface RecordSaleCostInput {
  readonly category: SaleCostCategory;
  readonly description?: string | null;
  readonly amount: number;
}

export interface RecordSaleInput {
  readonly bookingKey?: string;
  readonly vintedDraftId?: string;
  readonly correctionSaleId?: string;
  readonly correctionReason?: string;
  readonly platform: string;
  readonly saleDate: string;
  readonly platformFee?: number;
  readonly shippingCost?: number;
  readonly shippingRevenue?: number;
  readonly shippingMode?: ShippingMode | null;
  readonly additionalCosts?: readonly RecordSaleCostInput[];
  readonly packagingCost?: number;
  readonly otherCosts?: number;
  readonly externalOrderId?: string | null;
  readonly externalListingId?: string | null;
  readonly buyerNotes?: string | null;
  readonly lines: readonly RecordSaleLineInput[];
}

export interface RecordSaleResult {
  readonly sale: Sale;
  readonly saleLines: readonly SaleLine[];
  readonly lotAllocations: readonly SaleLineLotAllocation[];
  readonly stockMovements: readonly StockMovement[];
}

interface LegacySaleRpcClient {
  rpc(
    name: 'record_legacy_inventory_sale',
    parameters: {
      p_workspace_id: string;
      p_inventory_item_id: string;
      p_sale: Record<string, unknown>;
      p_reason: string;
    },
  ): PromiseLike<{ data: Record<string, unknown> | null; error: Error | null }>;
}

export interface RecordReturnInput {
  readonly bookingKey?: string;
  readonly sale: Pick<Sale, 'id' | 'refunds' | 'cost_entries'>;
  readonly refundAmount: number;
  readonly restock: boolean;
  readonly restockAction?: 'restock_ready' | 'restock_repair' | 'write_off' | 'keep_with_buyer';
  readonly reason: string;
  readonly notes?: string | null;
  readonly buyerName?: string | null;
}

export interface RecordReturnResult {
  readonly sale: Sale;
  readonly returnRecord?: ReturnRecord;
  readonly restockedQuantity: number;
  readonly saleReturnedAt: string | null;
}

export interface SaleMutationResult {
  readonly data: Sale | null;
  readonly error: Error | null;
  readonly status: 'success' | 'partial' | 'error';
  readonly problems: readonly [];
}

interface SalesControlTotals {
  readonly count: number;
  readonly voidedCount: number;
  readonly refundAmount: number;
  readonly newestCreatedAt: string | null;
}

/** Erkennt Buchungen, Korrekturen und Erstattungen, die zwischen zwei Blöcken passiert sind. */
function matchesControlTotals(sales: readonly Sale[], totals: SalesControlTotals): boolean {
  const cents = (amount: number): number => Math.round(amount * 100);
  const newest = sales.reduce(
    (latest, sale) => Math.max(latest, Date.parse(sale.created_at ?? '') || 0),
    0,
  );
  return (
    sales.length === totals.count &&
    sales.filter((sale) => sale.voided_at).length === totals.voidedCount &&
    sales.reduce((sum, sale) => sum + cents(Number(sale.refund_amount ?? 0)), 0) ===
      cents(totals.refundAmount) &&
    newest === (Date.parse(totals.newestCreatedAt ?? '') || 0)
  );
}

function newestSaleFirst(first: Sale, second: Sale): number {
  return (
    second.sale_date.localeCompare(first.sale_date) ||
    (second.created_at ?? '').localeCompare(first.created_at ?? '') ||
    second.id.localeCompare(first.id)
  );
}

@Injectable({
  providedIn: 'root',
})
export class SalesService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly profitEngine = inject(ProfitEngineService);
  private readonly inventoryService = inject(InventoryService);
  private readonly webhookService = inject(WebhookService);

  private get legacySaleClient(): LegacySaleRpcClient {
    return this.supabase.client as unknown as LegacySaleRpcClient;
  }
  private readonly stockService = inject(StockService);

  /** Alle Verkäufe des Kontos. Nur nach `keepAllLoaded` oder `loadSales` gefüllt. */
  readonly sales = workspaceValue<Sale[]>(this.workspaceService, []);
  readonly isLoading = signal<boolean>(false);
  readonly loadError = workspaceValue<Error | null>(this.workspaceService, null);
  /** Erst gesetzt, wenn jeder Verkauf dieses Kontos vorliegt. */
  readonly loadedWorkspaceId = workspaceValue<string | null>(this.workspaceService, null);
  /** Steigt mit jeder gebuchten Änderung; seitenweise Ansichten lesen danach neu. */
  readonly changeCount = signal(0);
  private readonly allSalesUsers = signal(0);
  private readonly allSalesNeeded = computed(() => this.allSalesUsers() > 0);
  private loadRequestId = 0;

  constructor() {
    // Hinweis: effect() benoetigt einen ChangeDetectionScheduler. Die
    // Service-Tests erzeugen die Dienste noch mit einem blanken Injector, in
    // dem dieser fehlt. Bis die Testumgebung auf TestBed mit jsdom
    // umgestellt ist, bleibt dieser Schutz noetig - ohne ihn schlagen 39 Tests
    // fehl. Danach ersatzlos entfernen.
    try {
      effect(() => {
        readContext(this.workspaceService);
        const ws = this.workspaceService.currentWorkspace();
        const needed = this.allSalesNeeded();
        untracked(() => {
          if (!ws) {
            this.discardLoadedSales();
            this.loadError.set(null);
          } else if (needed && this.loadedWorkspaceId() !== ws.id) {
            void this.loadSales(ws.id);
          }
        });
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  /**
   * Hält alle Verkäufe geladen, solange der Aufrufer lebt. Nur für Ansichten, die mit
   * sämtlichen Verkäufen rechnen; Listen und Einzelansichten lesen gezielt.
   */
  keepAllLoaded(): void {
    this.allSalesUsers.update((count) => count + 1);
    inject(DestroyRef).onDestroy(() => this.allSalesUsers.update((count) => count - 1));
  }

  private pendingList?: PendingRead<void>;

  /** Lädt alle Verkäufe vollständig. Bei einem Fehler bleibt kein Teilergebnis stehen. */
  loadSales(workspaceId: string, afterMutation = false): Promise<void> {
    const context = readContext(this.workspaceService);
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return Promise.resolve();
    this.pendingList ??= new PendingRead<void>();
    if (afterMutation) this.pendingList.invalidate();
    return this.pendingList.run(context, () => this.fetchSales(workspaceId, context));
  }

  /** Liefert alle Verkäufe für eine einzelne Aktion oder bricht ab, statt mit einem Teil zu rechnen. */
  async requireAllSales(workspaceId: string): Promise<readonly Sale[]> {
    await this.loadSales(workspaceId);
    const error = this.loadError();
    if (error) throw error;
    if (this.loadedWorkspaceId() !== workspaceId)
      throw new Error('Die Verkäufe konnten nicht vollständig geladen werden.');
    return this.sales();
  }

  /** Nach einer Buchung außerhalb dieses Dienstes: alle Verkäufe nur neu laden, wenn sie gebraucht werden. */
  async refreshSales(workspaceId: string): Promise<void> {
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    this.changeCount.update((count) => count + 1);
    if (this.allSalesNeeded()) await this.loadSales(workspaceId, true);
    else this.discardLoadedSales();
  }

  private discardLoadedSales(): void {
    this.loadRequestId += 1;
    this.pendingList?.invalidate();
    this.isLoading.set(false);
    this.loadedWorkspaceId.set(null);
    this.sales.set([]);
  }

  /** Liest einen Verkauf mit allen Einzelheiten für Detailansicht, Belege und Retoure. */
  async loadSale(saleId: string): Promise<Sale> {
    const context = readContext(this.workspaceService);
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) throw new Error('Kein aktives Konto');
    const { data, error } = await this.supabase.client
      .from('sales')
      .select(SALE_COLUMNS)
      .eq('workspace_id', workspaceId)
      .eq('id', saleId)
      .maybeSingle();
    if (context !== readContext(this.workspaceService))
      throw new Error('Das aktive Konto hat sich geändert.');
    if (error || !data)
      throw this.syncStatus.melde(
        'Laden des Verkaufs',
        error ?? new Error('Der Verkauf wurde nicht gefunden.'),
      );
    return this.mapLoadedSale(data);
  }

  private async fetchSales(
    workspaceId: string,
    context: ReturnType<typeof readContext>,
  ): Promise<void> {
    const requestId = ++this.loadRequestId;
    const isCurrent = (): boolean =>
      context === readContext(this.workspaceService) && this.isCurrentLoad(requestId, workspaceId);
    this.isLoading.set(true);
    this.loadError.set(null);
    if (this.loadedWorkspaceId() !== workspaceId) {
      this.loadedWorkspaceId.set(null);
      this.sales.set([]);
    }
    try {
      const sales = await this.readAllSales(workspaceId, isCurrent);
      if (!sales || !isCurrent()) return;
      this.sales.set(sales.map((sale) => this.mapLoadedSale(sale)).sort(newestSaleFirst));
      this.loadedWorkspaceId.set(workspaceId);
    } catch (err: unknown) {
      if (isCurrent()) this.loadError.set(this.syncStatus.melde('Laden der Verkäufe', err));
    } finally {
      if (requestId === this.loadRequestId) this.isLoading.set(false);
    }
  }

  /** `null`, wenn Konto oder Rechte während des Ladens gewechselt haben. */
  private async readAllSales(
    workspaceId: string,
    isCurrent: () => boolean,
  ): Promise<Sale[] | null> {
    for (let attempt = 1; attempt <= MAX_LOAD_ATTEMPTS; attempt++) {
      const sales: Sale[] = [];
      let blocks = 0;
      let remaining: number;
      do {
        let query = this.supabase.client
          .from('sales')
          .select(SALE_COLUMNS, { count: 'exact' })
          .eq('workspace_id', workspaceId);
        const lastSale = sales.at(-1);
        if (lastSale) query = query.gt('id', lastSale.id);
        const { data, error, count } = await query.order('id').limit(SALES_BLOCK_SIZE);
        if (!isCurrent()) return null;
        if (error) throw error;
        if (!data || count === null || (data.length === 0 && count > 0))
          throw new Error('Die Verkäufe konnten nicht vollständig geladen werden.');
        sales.push(...(data as unknown as Sale[]));
        remaining = count - data.length;
        blocks++;
      } while (remaining > 0);
      // Eine einzelne Antwort zeigt immer einen einheitlichen Stand.
      if (blocks === 1) return sales;
      const { data, error } = await this.supabase.client.rpc('read_sales_control_totals', {
        p_workspace_id: workspaceId,
      });
      if (!isCurrent()) return null;
      if (error) throw error;
      if (matchesControlTotals(sales, data as unknown as SalesControlTotals)) return sales;
    }
    throw new Error('Die Verkäufe haben sich beim Laden mehrfach geändert. Bitte neu laden.');
  }

  private isCurrentLoad(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.loadRequestId &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }

  public metricsForSale(raw: Sale): SaleMetrics {
    return calculateStoredSaleMetrics(raw, {
      inventoryItems: this.inventoryService?.items?.(),
      stockLots: this.stockService?.lots?.(),
    });
  }

  public enrichSaleMetrics(raw: Sale): Sale {
    const item = raw.inventory_item;
    const records = {
      inventoryItems: this.inventoryService?.items?.(),
      stockLots: this.stockService?.lots?.(),
    };
    const metrics = this.metricsForSale(raw);
    const grossRevenue = Number((metrics.revenue + Number(raw.refund_amount ?? 0)).toFixed(2));

    let holdingDays: number | undefined;
    const purchaseDate = item?.purchase?.purchase_date || item?.created_at;
    if (
      purchaseDate &&
      raw.sale_date &&
      Number.isFinite(Date.parse(purchaseDate)) &&
      Number.isFinite(Date.parse(raw.sale_date))
    ) {
      holdingDays = this.profitEngine.calculateHoldingDurationDays(purchaseDate, raw.sale_date);
    }

    return {
      ...raw,
      cost_basis_status: saleCostBasisStatus(raw, records),
      sale_price: raw.voided_at ? raw.sale_price : grossRevenue,
      sale_price_total: raw.voided_at ? raw.sale_price_total : grossRevenue,
      net_profit: metrics.resultAfterDirectCosts,
      selling_costs: metrics.sellingCosts,
      margin_percent: metrics.marginPercent,
      roi: metrics.roiPercent,
      holding_duration_days: holdingDays,
    } as Sale;
  }

  private mapLoadedSale(raw: unknown): Sale {
    const sale = raw as Sale & { sale_lines?: SaleLine[] };
    const persistedLines = sale.sale_lines ?? [];
    const lines =
      persistedLines.length > 0
        ? persistedLines
        : sale.inventory_item_id
          ? [
              {
                id: `legacy-${sale.id}`,
                sale_id: sale.id,
                inventory_item_id: sale.inventory_item_id,
                title_snapshot: sale.inventory_item?.title ?? 'Artikel',
                quantity: 1,
                unit_sale_price: sale.sale_price,
                line_total: sale.sale_price,
                cost_of_goods_sold: sale.inventory_item?.allocated_purchase_cost ?? null,
                tax_mode: 'diff_25a' as const,
              },
            ]
          : [];
    const allocations = lines.flatMap(
      (line) =>
        (
          line as SaleLine & {
            lot_allocations?: SaleLineLotAllocation[];
          }
        ).lot_allocations ?? [],
    );
    const movements = lines.flatMap(
      (line) =>
        (
          line as SaleLine & {
            stock_movements?: StockMovement[];
          }
        ).stock_movements ?? [],
    );
    return this.enrichSaleMetrics({
      ...sale,
      lines,
      has_persisted_lines: persistedLines.length > 0,
      lot_allocations: allocations,
      stock_movements: movements,
    });
  }

  /**
   * Bucht einen Mengen- oder Einzelartikelverkauf vollständig in einer
   * Datenbanktransaktion. Erst die RPC-Antwort darf den lokalen Zustand ändern.
   */
  async recordSale(input: RecordSaleInput): Promise<MutationResult<RecordSaleResult>> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId)
      return this.mutationFailure('Verkauf buchen', new Error('Kein aktives Konto'));

    try {
      const sale = {
        booking_key: input.bookingKey ?? null,
        correction_sale_id: input.correctionSaleId ?? null,
        correction_reason: input.correctionReason ?? null,
        platform: input.platform,
        sale_date: input.saleDate,
        platform_fee: input.platformFee ?? 0,
        shipping_cost: input.shippingCost ?? 0,
        shipping_revenue: input.shippingRevenue ?? 0,
        shipping_mode: input.shippingMode ?? null,
        cost_entries: this.saleCostInputs(input).map((cost) => ({
          category: cost.category,
          description: cost.description ?? null,
          amount: cost.amount,
        })),
        external_order_id: input.externalOrderId ?? null,
        external_listing_id: input.externalListingId ?? null,
        buyer_notes: input.buyerNotes ?? null,
      };
      const lines = input.lines.map((line) => ({
        purchase_id: line.purchaseId ?? null,
        position_kind: line.positionKind ?? 'stock',
        catalog_product_id: line.catalogProductId ?? null,
        inventory_item_id: line.inventoryItemId ?? null,
        title_snapshot: line.titleSnapshot ?? null,
        quantity: line.quantity,
        unit_sale_price: line.unitSalePrice,
      }));
      const parameters = {
        p_workspace_id: workspaceId,
        p_sale: sale,
        p_lines: lines,
      };
      const { data, error } = input.vintedDraftId
        ? await this.supabase.client.rpc('record_vinted_sale_draft', {
            ...parameters,
            p_draft_id: input.vintedDraftId,
          })
        : await this.supabase.client.rpc('record_sale', parameters);
      if (error || !data || typeof data !== 'object') {
        return this.mutationFailure(
          'Verkauf buchen',
          error ?? new Error('Der Verkauf wurde nicht zurückgegeben.'),
        );
      }
      const result = this.mapRecordSaleResult(data as Record<string, unknown>);
      this.showBookedSale(result.sale);
      if (input.lines.some((line) => line.positionKind !== 'free'))
        await this.refreshAffectedState(workspaceId);
      if (input.correctionSaleId) await this.refreshSales(workspaceId);
      const refreshedResult = this.refreshRecordedSale(result);
      return { data: refreshedResult, error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return this.mutationFailure('Verkauf buchen', error);
    }
  }

  async recordLegacySale(
    inventoryItemId: string,
    input: RecordSaleInput,
  ): Promise<MutationResult<RecordSaleResult>> {
    const operation = 'Historischen Verkauf nachtragen';
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    const line = input.lines[0];
    if (
      !workspaceId ||
      input.lines.length !== 1 ||
      line?.inventoryItemId !== inventoryItemId ||
      line.quantity !== 1
    ) {
      return this.mutationFailure(
        operation,
        new Error('Der historische Verkaufsnachtrag ist ungültig.'),
      );
    }

    try {
      const { data, error } = await this.legacySaleClient.rpc('record_legacy_inventory_sale', {
        p_workspace_id: workspaceId,
        p_inventory_item_id: inventoryItemId,
        p_sale: {
          platform: input.platform,
          sale_date: input.saleDate,
          unit_sale_price: line.unitSalePrice,
          platform_fee: input.platformFee ?? 0,
          shipping_cost: input.shippingCost ?? 0,
          shipping_revenue: input.shippingRevenue ?? 0,
          shipping_mode: input.shippingMode ?? null,
          cost_entries: this.saleCostInputs(input).map((cost) => ({
            category: cost.category,
            description: cost.description ?? null,
            amount: cost.amount,
          })),
          external_order_id: input.externalOrderId ?? null,
          external_listing_id: input.externalListingId ?? null,
          buyer_notes: input.buyerNotes ?? null,
          title_snapshot: line.titleSnapshot ?? null,
        },
        p_reason: INVENTORY_RECONCILIATION_AUDIT_REASONS.recordSale,
      });
      if (error || !data) {
        const visibleError = error?.message.includes('Legacy')
          ? new Error('Der historische Verkauf konnte nicht nachgetragen werden.', { cause: error })
          : (error ?? new Error('Der Verkauf wurde nicht zurückgegeben.'));
        return this.mutationFailure(operation, visibleError);
      }
      const result = this.mapRecordSaleResult(data);
      this.showBookedSale(result.sale);
      await this.refreshAffectedState(workspaceId);
      const refreshedResult = this.refreshRecordedSale(result);
      return { data: refreshedResult, error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return this.mutationFailure(operation, error);
    }
  }

  /** Bucht eine Retoure mit optionaler Wiedereinlagerung atomar. */
  async recordReturn(input: RecordReturnInput): Promise<MutationResult<RecordReturnResult>> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId)
      return this.mutationFailure('Retoure buchen', new Error('Kein aktives Konto'));

    try {
      const parameters = {
        p_workspace_id: workspaceId,
        p_sale_id: input.sale.id,
        p_refund_amount: input.refundAmount,
        p_restock: input.restock,
        p_reason: input.reason,
        p_notes: input.notes ?? '',
        p_restock_action:
          input.restockAction ?? (input.restock ? 'restock_ready' : 'keep_with_buyer'),
        p_buyer_name: input.buyerName ?? '',
      };
      const { data, error } = input.bookingKey
        ? await this.supabase.client.rpc('record_sale_refund', {
            p_workspace_id: workspaceId,
            p_refund: {
              booking_key: input.bookingKey,
              sale_id: input.sale.id,
              amount: input.refundAmount,
              restock: input.restock,
              reason: input.reason,
              notes: input.notes ?? '',
              restock_action: parameters.p_restock_action,
              buyer_name: input.buyerName ?? '',
            },
          })
        : await this.supabase.client.rpc('record_sale_return', parameters);
      if (error || !data || typeof data !== 'object') {
        return this.mutationFailure(
          'Retoure buchen',
          error ?? new Error('Die Retoure wurde nicht zurückgegeben.'),
        );
      }
      const response = data as Record<string, unknown>;
      const returnRecord = this.returnRecordValue(response['return']);
      const refunds = [...(input.sale.refunds ?? [])];
      if (returnRecord && !refunds.some((refund) => refund.id === returnRecord.id)) {
        const { id, return_date, refund_amount, is_full_refund } = returnRecord;
        refunds.push({ id, return_date, refund_amount, is_full_refund });
      }
      const sale = this.enrichSaleMetrics({
        ...(response['sale'] as Sale),
        refunds,
        cost_entries: input.sale.cost_entries,
        lines: this.arrayValue<SaleLine>(response['sale_lines']),
        has_persisted_lines: true,
        lot_allocations: this.arrayValue<SaleLineLotAllocation>(response['lot_allocations']),
        stock_movements: this.arrayValue<StockMovement>(response['stock_movements']),
      });
      this.showBookedSale(sale);
      if (!sale.lines?.length || sale.lines.some((line) => line.position_kind !== 'free'))
        await this.refreshAffectedState(workspaceId);
      return {
        data: {
          sale,
          returnRecord,
          restockedQuantity: Number(response['restocked_quantity'] ?? 0),
          saleReturnedAt: sale.returned_at ?? null,
        },
        error: null,
        reportedBySyncStatus: false,
      };
    } catch (error: unknown) {
      return this.mutationFailure('Retoure buchen', error);
    }
  }

  private mapRecordSaleResult(value: Record<string, unknown>): RecordSaleResult {
    const lines = this.arrayValue<SaleLine>(value['sale_lines']);
    const allocations = this.arrayValue<SaleLineLotAllocation>(value['lot_allocations']);
    const movements = this.arrayValue<StockMovement>(value['stock_movements']);
    const sale = this.enrichSaleMetrics({
      ...(value['sale'] as Sale),
      cost_entries: this.arrayValue<SaleCostEntry>(value['cost_entries']),
      lines,
      has_persisted_lines: true,
      lot_allocations: allocations,
      stock_movements: movements,
    });
    return { sale, saleLines: lines, lotAllocations: allocations, stockMovements: movements };
  }

  /** Übernimmt eine bestätigte Buchung in die vollständige Liste und meldet sie den Seitenansichten. */
  private showBookedSale(sale: Sale): void {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    this.changeCount.update((count) => count + 1);
    // Ein laufendes Laden kann den Stand vor der Buchung enthalten.
    if (this.isLoading() && workspaceId) void this.loadSales(workspaceId, true);
    if (this.loadedWorkspaceId() !== sale.workspace_id) return;
    this.sales.update((sales) =>
      [sale, ...sales.filter((entry) => entry.id !== sale.id)].sort(newestSaleFirst),
    );
  }

  private refreshRecordedSale(result: RecordSaleResult): RecordSaleResult {
    const refreshedSale = this.enrichSaleMetrics(result.sale);
    this.sales.update((sales) =>
      sales.map((sale) => (sale.id === refreshedSale.id ? refreshedSale : sale)),
    );
    return { ...result, sale: refreshedSale };
  }

  private arrayValue<T>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private saleCostInputs(input: RecordSaleInput): readonly RecordSaleCostInput[] {
    if (input.additionalCosts) return input.additionalCosts;

    const costs: RecordSaleCostInput[] = [];
    if ((input.packagingCost ?? 0) > 0) {
      costs.push({ category: 'packaging', amount: input.packagingCost! });
    }
    if ((input.otherCosts ?? 0) > 0) {
      costs.push({ category: 'other', amount: input.otherCosts! });
    }
    return costs;
  }

  private returnRecordValue(value: unknown): ReturnRecord | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const record = value as Record<string, unknown>;
    if (typeof record['id'] !== 'string' || typeof record['credit_note_number'] !== 'string') {
      return undefined;
    }
    return {
      id: record['id'],
      workspace_id: String(record['workspace_id'] ?? ''),
      sale_id: String(record['sale_id'] ?? ''),
      inventory_item_id:
        typeof record['inventory_item_id'] === 'string' ? record['inventory_item_id'] : null,
      credit_note_number: record['credit_note_number'],
      credit_note_snapshot: readCreditNoteCompanySnapshot(record['credit_note_snapshot']),
      return_date: String(record['return_date'] ?? ''),
      reason: String(record['reason'] ?? 'other') as ReturnRecord['reason'],
      refund_amount: Number(record['refund_amount'] ?? 0),
      is_full_refund: Boolean(record['is_full_refund']),
      restock_action: String(
        record['restock_action'] ?? 'keep_with_buyer',
      ) as ReturnRecord['restock_action'],
      buyer_name: typeof record['buyer_name'] === 'string' ? record['buyer_name'] : undefined,
      notes: typeof record['notes'] === 'string' ? record['notes'] : undefined,
      created_at: String(record['created_at'] ?? ''),
    };
  }

  /** Aktualisiert erst nach erfolgreicher RPC-Antwort die betroffenen Ansichten. */
  async refreshAfterExternalSale(workspaceId: string): Promise<void> {
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) {
      throw new Error('Das aktive Konto hat sich geändert.');
    }
    await Promise.all([
      this.refreshSales(workspaceId),
      this.stockService.loadPositions(workspaceId, true),
      this.inventoryService.loadInventory(workspaceId, true),
    ]);
    const refreshed = [
      ...(this.allSalesNeeded() ? [this] : []),
      this.stockService,
      this.inventoryService,
    ];
    for (const service of refreshed) {
      const error = service.loadError();
      if (error) throw error;
      if (service.loadedWorkspaceId() !== workspaceId) {
        throw new Error('Die Ansicht gehört nicht mehr zum aktiven Konto.');
      }
    }
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) {
      throw new Error('Das aktive Konto hat sich geändert.');
    }
  }

  /** Aktualisiert erst nach erfolgreicher RPC-Antwort die betroffenen Ansichten. */
  private async refreshAffectedState(workspaceId: string): Promise<void> {
    await this.stockService.loadPositions(workspaceId, true);
    await this.inventoryService?.loadInventory(workspaceId, true);
  }

  private mutationFailure<T>(operation: string, cause: unknown): MutationResult<T> {
    const error = this.syncStatus.melde(operation, cause);
    return { data: null, error, reportedBySyncStatus: this.syncStatus.istZentralGemeldet(error) };
  }

  async createSale(payload: CreateSalePayload): Promise<SaleMutationResult> {
    // Kompatibilitätsadapter für den bestehenden Einzelartikel-Dialog. Die
    // Statusänderung erfolgt nun innerhalb von record_sale, nicht als
    // nachgelagerte lokale Warteschlange.
    const result = await this.recordSale({
      platform: payload.platform,
      saleDate: payload.sale_date,
      platformFee: payload.platform_fee,
      shippingCost: payload.shipping_cost,
      shippingRevenue: 0,
      packagingCost: payload.packaging_cost,
      otherCosts: payload.other_costs,
      externalOrderId: payload.external_order_id,
      externalListingId: payload.external_listing_id,
      buyerNotes: payload.buyer_notes,
      lines: [
        {
          inventoryItemId: payload.inventory_item_id,
          quantity: 1,
          unitSalePrice: payload.sale_price,
        },
      ],
    });
    return {
      data: result.data?.sale ?? null,
      error: result.error,
      status: result.error ? 'error' : 'success',
      problems: [],
    };
  }

  /** Gebuchte Verkäufe bleiben bis zu einem dokumentierten Korrekturvorgang unverändert. */
  async updateSale(
    saleId: string,
    updates: Partial<CreateSalePayload>,
  ): Promise<SaleMutationResult> {
    void saleId;
    void updates;
    return {
      data: null,
      error: new Error(
        'Gebuchte Verkäufe können nicht frei geändert werden. Erfassungsfehler benötigen einen dokumentierten Korrekturvorgang.',
      ),
      status: 'error',
      problems: [],
    };
  }

  /** @deprecated Retouren werden ausschließlich mit recordReturn atomar gebucht. */
  async markiereAlsRetourniert(
    saleId: string,
    erstattet: number,
  ): Promise<{ error: Error | null }> {
    void saleId;
    void erstattet;
    return {
      error: new Error(
        'Direkte Retourenvermerke sind gesperrt. Verwende den atomaren Retourenpfad „Retoure erfassen“.',
      ),
    };
  }
}
