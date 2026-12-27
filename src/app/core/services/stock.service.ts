import { LIST_BLOCK_SIZE, readCompleteLists } from './complete-list';
import { PendingRead, readContext, workspaceValue } from './pending-read';
import { isWorkspaceShopActive } from '../models/workspace-shop.models';
import { Injectable, inject, signal } from '@angular/core';
import { PurchaseLine, StockLot, StockMovement, StockPosition } from '../models/flipbase.models';
import { MutationResult } from '../models/mutation-result.model';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceService } from './workspace.service';
import { hasSellableLotCost } from '../utils/stock-availability';
import { createLocalClientId } from '../utils/client-identity';

export interface ReceivePurchaseLineInput {
  readonly purchaseLineId: string;
  readonly receivedQuantity: number;
  readonly receivedAt?: string;
}

export interface ReceivePurchaseResult {
  readonly purchaseLines: readonly PurchaseLine[];
  readonly stockLots: readonly StockLot[];
}

@Injectable({ providedIn: 'root' })
export class StockService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly workspaceService = inject(WorkspaceService);

  readonly positions = workspaceValue<StockPosition[]>(this.workspaceService, []);
  /**
   * Lose bleiben bewusst Provenienzdaten. Die Bestandsansicht zeigt sie nur
   * auf Nachfrage unter der einen aggregierten Artikelposition.
   */
  readonly lots = workspaceValue<StockLot[]>(this.workspaceService, []);
  readonly movements = workspaceValue<StockMovement[]>(this.workspaceService, []);
  readonly isLoading = signal(false);
  readonly loadError = workspaceValue<Error | null>(this.workspaceService, null);
  readonly loadedWorkspaceId = workspaceValue<string | null>(this.workspaceService, null);
  /** Steigt mit jeder gebuchten Bestandsänderung; seitenweise Ansichten lesen danach neu. */
  readonly changeCount = signal(0);
  private loadRequestId = 0;
  private readonly pendingReceipts = new Map<
    string,
    { requestId: string; lines: readonly ReceivePurchaseLineInput[] }
  >();

  private pendingList?: PendingRead<void>;

  /** Lädt Lose und Bewegungen vollständig. Bei einem Fehler bleibt kein Teilergebnis stehen. */
  loadPositions(workspaceId: string, afterMutation = false): Promise<void> {
    const context = readContext(this.workspaceService);
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return Promise.resolve();
    this.pendingList ??= new PendingRead<void>();
    if (afterMutation) this.pendingList.invalidate();
    return this.pendingList.run(context, () => this.fetchPositions(workspaceId, context));
  }

  /** Liest den Bestand vor dem Öffnen einer Seite, die danach `loadPositions` aufruft. */
  async preparePositions(workspaceId: string): Promise<void> {
    const context = readContext(this.workspaceService);
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    this.pendingList ??= new PendingRead<void>();
    await this.pendingList.prepare(context, () => this.fetchPositions(workspaceId, context));
    // Nach einem Fehler liest die geöffnete Seite selbst noch einmal.
    if (this.loadError()) this.pendingList.invalidate();
  }

  private async fetchPositions(
    workspaceId: string,
    context: ReturnType<typeof readContext>,
  ): Promise<void> {
    const requestId = ++this.loadRequestId;
    if (!isWorkspaceShopActive(this.workspaceService.currentWorkspace())) {
      this.positions.set([]);
      this.lots.set([]);
      this.movements.set([]);
      this.loadedWorkspaceId.set(null);
      this.isLoading.set(false);
      this.loadError.set(null);
      return;
    }
    this.isLoading.set(true);
    this.loadError.set(null);
    try {
      const lists = await this.readAllStock(
        workspaceId,
        () =>
          context === readContext(this.workspaceService) &&
          this.isCurrentLoad(requestId, workspaceId),
      );
      if (!lists) return;
      const [lots, movements] = lists;
      // Der älteste Wareneingang bestimmt den nächsten Einstandspreis.
      lots.sort(
        (first, second) =>
          Date.parse(first.received_at) - Date.parse(second.received_at) ||
          first.id.localeCompare(second.id),
      );
      this.lots.set(lots);
      this.movements.set(
        movements.sort((first, second) =>
          (second.created_at ?? '').localeCompare(first.created_at ?? ''),
        ),
      );
      this.positions.set(this.aggregateLots(lots));
      this.loadedWorkspaceId.set(workspaceId);
    } catch (error: unknown) {
      if (
        context !== readContext(this.workspaceService) ||
        !this.isCurrentLoad(requestId, workspaceId)
      )
        return;
      this.loadError.set(this.syncStatus.report('Laden der Bestandspositionen', error));
    } finally {
      if (requestId === this.loadRequestId) this.isLoading.set(false);
    }
  }

  /** Nach einer Buchung: den Bestand nur neu laden, wenn er bereits geladen ist. */
  async refreshPositions(workspaceId: string): Promise<void> {
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    this.changeCount.update((count) => count + 1);
    if (this.loadedWorkspaceId() === workspaceId || this.isLoading())
      await this.loadPositions(workspaceId, true);
  }

  private readAllStock(workspaceId: string, isCurrent: () => boolean) {
    return readCompleteLists<[StockLot, StockMovement]>({
      lists: [
        (last) => {
          let query = this.supabase.client
            .from('stock_lots')
            .select(
              '*, purchase:purchases!stock_lots_purchase_id_fkey(*), catalog_product:catalog_products!stock_lots_catalog_product_id_fkey(id, title, is_public_store, archived_at)',
              { count: 'exact' },
            )
            .eq('workspace_id', workspaceId);
          if (last) query = query.gt('id', last.id);
          return query.order('id').limit(LIST_BLOCK_SIZE);
        },
        (last) => {
          let query = this.supabase.client
            .from('stock_movements')
            .select('*', { count: 'exact' })
            .eq('workspace_id', workspaceId);
          if (last) query = query.gt('id', last.id);
          return query.order('id').limit(LIST_BLOCK_SIZE);
        },
      ],
      readRevision: () =>
        this.supabase.client.rpc('read_list_revision', {
          p_workspace_id: workspaceId,
          p_list: 'stock',
        }),
      isCurrent,
    });
  }

  async receivePurchaseLines(
    purchaseId: string,
    lines: readonly ReceivePurchaseLineInput[],
    requestId?: string,
  ): Promise<MutationResult<ReceivePurchaseResult>> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) return this.failure('Wareneingang buchen', new Error('Kein aktives Konto'));
    const key = JSON.stringify([workspaceId, purchaseId, requestId ?? null, lines]);
    const pending = this.pendingReceipts.get(key) ?? {
      requestId: requestId ?? createLocalClientId('receipt'),
      lines: lines.map((line) => ({
        ...line,
        receivedAt: line.receivedAt ?? new Date().toISOString(),
      })),
    };
    this.pendingReceipts.set(key, pending);

    try {
      const { data, error } = await this.supabase.client.rpc('receive_purchase_lines_idempotent', {
        p_workspace_id: workspaceId,
        p_purchase_id: purchaseId,
        p_request_id: pending.requestId,
        p_lines: pending.lines.map((line) => ({
          purchase_line_id: line.purchaseLineId,
          received_quantity: line.receivedQuantity,
          received_at: line.receivedAt ?? new Date().toISOString(),
        })),
      });
      if (error || !data || typeof data !== 'object') {
        return this.failure(
          'Wareneingang buchen',
          error ?? new Error('Der Wareneingang wurde nicht zurückgegeben.'),
        );
      }
      const result = this.mapReceiveResult(data as Record<string, unknown>);
      this.pendingReceipts.delete(key);
      await this.refreshPositions(workspaceId);
      return { data: result, error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return this.failure('Wareneingang buchen', error);
    }
  }

  private mapReceiveResult(value: Record<string, unknown>): ReceivePurchaseResult {
    return {
      purchaseLines: this.asArray<PurchaseLine>(value['purchase_lines']),
      stockLots: this.asArray<StockLot>(value['stock_lots']),
    };
  }

  private aggregateLots(
    lots: readonly unknown[],
    products: readonly {
      id: string;
      title: string;
      is_public_store: boolean;
      archived_at?: string | null;
    }[] = [],
  ): StockPosition[] {
    const reservations = new Map<string, Map<string | null, number>>();
    for (const movement of this.movements()) {
      if (movement.reason !== 'reservation' && movement.reason !== 'reservation_release') continue;
      const owners = reservations.get(movement.stock_lot_id) ?? new Map<string | null, number>();
      const owner = movement.ebay_sale_draft_id ?? null;
      owners.set(
        owner,
        (owners.get(owner) ?? 0) +
          (movement.reason === 'reservation' ? movement.quantity : -movement.quantity),
      );
      reservations.set(movement.stock_lot_id, owners);
    }
    const positions = new Map<string, StockPosition>();
    for (const rawLot of lots) {
      const lot = rawLot as StockLot & {
        catalog_product?: {
          id: string;
          title: string;
          is_public_store: boolean;
          archived_at?: string | null;
        } | null;
      };
      if (lot.remaining_quantity <= 0) continue;
      const product =
        lot.catalog_product ?? products.find((entry) => entry.id === lot.catalog_product_id);
      const existing = positions.get(lot.catalog_product_id);
      const reserved = Math.min(
        lot.remaining_quantity,
        [...(reservations.get(lot.id)?.values() ?? [])].reduce(
          (sum, quantity) => sum + Math.max(0, quantity),
          0,
        ),
      );
      const available = lot.remaining_quantity - reserved;
      const sellable = hasSellableLotCost(lot);
      positions.set(lot.catalog_product_id, {
        catalog_product_id: lot.catalog_product_id,
        title: product?.title ?? existing?.title ?? 'Unbekannter Artikel',
        available_quantity: (existing?.available_quantity ?? 0) + (sellable ? available : 0),
        reserved_quantity: (existing?.reserved_quantity ?? 0) + reserved,
        on_hand_quantity: (existing?.on_hand_quantity ?? 0) + lot.remaining_quantity,
        oldest_available_unit_cost:
          existing?.oldest_available_unit_cost ??
          (sellable && available > 0 ? lot.unit_cost : null),
        is_public_store: product?.is_public_store ?? existing?.is_public_store ?? false,
        archived_at: product?.archived_at ?? existing?.archived_at ?? null,
      });
    }
    return [...positions.values()];
  }

  private asArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private isCurrentLoad(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.loadRequestId &&
      isWorkspaceShopActive(this.workspaceService.currentWorkspace()) &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }

  private failure<T>(operation: string, cause: unknown): MutationResult<T> {
    const error = this.syncStatus.report(operation, cause);
    return { data: null, error, reportedBySyncStatus: this.syncStatus.isCentrallyReported(error) };
  }
}
