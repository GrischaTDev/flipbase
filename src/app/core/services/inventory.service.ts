import { CompleteListDemand, LIST_BLOCK_SIZE, readCompleteLists } from './complete-list';
import { PendingRead, readContext, workspaceValue } from './pending-read';
import { Injectable, untracked, computed, effect, inject, signal } from '@angular/core';
import { InventoryItem, ItemCost, ItemStatus, ActivityLog } from '../models/flipbase.models';
import {
  inventoryItemInsert,
  inventoryItemUpdate,
  CreateItemPayload,
  UpdateItemPayload,
  touchesCategoryOrBrand,
  mapItemUpdates,
  CreateItemResult,
  enrichItemTotals,
} from '../models/inventory-mutation';
import { INVENTORY_RECONCILIATION_AUDIT_REASONS } from '../models/inventory-reconciliation';
import {
  InventoryIntegrityClient,
  InventorySaleStateRow,
  mergeSaleState,
} from '../models/inventory-sale-state';
import { isInventoryItemMutationLocked } from '../models/inventory-sellability';
import { isWorkspaceShopActive } from '../models/workspace-shop.models';
import { ProfitEngineService } from './profit-engine.service';
import { SupabaseService } from './supabase.service';
import { SyncFehlerAktion, SyncStatusService } from './sync-status.service';
import { WorkspaceService } from './workspace.service';

export type {
  CreateItemPayload,
  UpdateItemPayload,
  CreateItemProblem,
  CreateItemResult,
} from '../models/inventory-mutation';

const ITEM_COLUMNS = `
  *,
  purchase:purchases(*, source:sources(*), supplier:suppliers(*)),
  costs:item_costs(*),
  media:item_media(*)
`;
const SALE_STATE_COLUMNS =
  'inventory_item_id, workspace_id, sale_state, active_sale_count, active_sale_id';

interface ActivityLogResult {
  readonly error: Error | null;
  readonly reportedBySyncStatus: boolean;
}

/** Was die Artikelansicht beim Öffnen zeigt. */
export interface ItemDetailRead {
  readonly item: InventoryItem;
  readonly activityLogs: readonly ActivityLog[];
}

@Injectable({
  providedIn: 'root',
})
export class InventoryService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly profitEngine = inject(ProfitEngineService);

  private get integrityClient(): InventoryIntegrityClient {
    return this.supabase.client as unknown as InventoryIntegrityClient;
  }

  /** Alle Artikel des Kontos. Nur nach `keepAllLoaded` oder `loadInventory` gefüllt. */
  readonly items = workspaceValue<InventoryItem[]>(this.workspaceService, []);
  readonly selectedItem = signal<InventoryItem | null>(null);

  applyArchiveMetadata(
    workspaceId: string,
    itemId: string,
    metadata: Pick<InventoryItem, 'archived_at' | 'archived_by'>,
  ): void {
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    const apply = (item: InventoryItem): InventoryItem =>
      item.id === itemId && item.workspace_id === workspaceId
        ? { ...item, archived_at: metadata.archived_at, archived_by: metadata.archived_by }
        : item;
    this.items.update((items) => items.map(apply));
    this.selectedItem.update((item) => (item ? apply(item) : null));
  }
  readonly itemCosts = signal<ItemCost[]>([]);
  readonly activityLogs = signal<ActivityLog[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly loadError = workspaceValue<Error | null>(this.workspaceService, null);
  readonly loadedWorkspaceId = workspaceValue<string | null>(this.workspaceService, null);
  private readonly demand = new CompleteListDemand();
  private loadRequestId = 0;
  private detailLoadRequestId = 0;

  private isMutationLocked(itemId: string): boolean {
    const selected = this.selectedItem();
    const item =
      this.items().find((candidate) => candidate.id === itemId) ??
      (selected?.id === itemId ? selected : null);
    return !!item && isInventoryItemMutationLocked(item);
  }

  private lockedMutationResult(): { error: Error } {
    return {
      error: new Error(
        'Verkaufte oder widersprüchliche Inventardaten dürfen nur über einen dokumentierten Korrekturvorgang geändert werden.',
      ),
    };
  }

  /**
   * Ob die Artikelliste dieses Kontos vollstaendig geladen ist.
   *
   * Andere Dienste leiten daraus ab, ob sie sich auf `items()` verlassen
   * duerfen - etwa fuer die Artikelanzahl eines Einkaufs. Ohne diese
   * Unterscheidung wuerde waehrend des Ladens ueberall kurz "0" stehen.
   */
  readonly istGeladen = computed(() => {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    return (
      workspaceId !== undefined &&
      this.loadedWorkspaceId() === workspaceId &&
      this.loadError() === null
    );
  });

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
        this.resetItemDetail();
        if (!ws) {
          this.discardLoadedInventory();
        }
      });
      effect(() => {
        readContext(this.workspaceService);
        const ws = this.workspaceService.currentWorkspace();
        if (!ws || !this.demand.needed()) return;
        untracked(() => {
          if (this.loadedWorkspaceId() !== ws.id) void this.loadInventory(ws.id);
        });
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  /**
   * Hält alle Artikel geladen, solange der Aufrufer lebt. Nur für Ansichten, die mit dem
   * gesamten Bestand rechnen oder daraus auswählen; Listen und Einzelansichten lesen gezielt.
   */
  keepAllLoaded(isActive?: () => boolean): void {
    this.demand.keepWhileAlive(isActive);
  }

  private pendingList?: PendingRead<void>;

  /** Lädt alle Artikel vollständig. Bei einem Fehler bleibt kein Teilergebnis stehen. */
  loadInventory(workspaceId: string, afterMutation = false): Promise<void> {
    const context = readContext(this.workspaceService);
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return Promise.resolve();
    this.pendingList ??= new PendingRead<void>();
    if (afterMutation) this.pendingList.invalidate();
    return this.pendingList.run(context, () => this.fetchInventory(workspaceId, context));
  }

  /** Liefert alle Artikel für eine einzelne Aktion oder bricht ab, statt mit einem Teil zu rechnen. */
  async requireAllItems(workspaceId: string): Promise<readonly InventoryItem[]> {
    await this.loadInventory(workspaceId);
    const error = this.loadError();
    if (error) throw error;
    if (this.loadedWorkspaceId() !== workspaceId)
      throw new Error('Die Artikel konnten nicht vollständig geladen werden.');
    return this.items();
  }

  /** Nach einer Buchung: alle Artikel nur neu laden, wenn eine Ansicht sie braucht. */
  async refreshInventory(workspaceId: string): Promise<void> {
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    if (this.demand.needed()) await this.loadInventory(workspaceId, true);
    else this.discardLoadedInventory();
  }

  private discardLoadedInventory(): void {
    this.loadRequestId += 1;
    this.pendingList?.invalidate();
    this.isLoading.set(false);
    this.loadError.set(null);
    this.loadedWorkspaceId.set(null);
    this.items.set([]);
  }

  private async fetchInventory(
    workspaceId: string,
    context: ReturnType<typeof readContext>,
  ): Promise<void> {
    const requestId = ++this.loadRequestId;
    if (!isWorkspaceShopActive(this.workspaceService.currentWorkspace())) {
      this.items.set([]);
      this.loadedWorkspaceId.set(null);
      this.isLoading.set(false);
      this.loadError.set(null);
      return;
    }
    this.isLoading.set(true);
    this.loadError.set(null);
    if (this.loadedWorkspaceId() !== workspaceId) {
      this.loadedWorkspaceId.set(null);
      this.items.set([]);
    }
    try {
      const lists = await this.readAllItems(
        workspaceId,
        () =>
          context === readContext(this.workspaceService) &&
          this.isCurrentLoad(requestId, workspaceId),
      );
      if (!lists) return;
      const [items, saleStates] = lists;
      const statesByItemId = new Map(
        saleStates.map((saleState) => [saleState.inventory_item_id, saleState]),
      );
      this.items.set(
        items
          .map((item) => {
            const saleState = statesByItemId.get(item.id);
            return this.enrichItemTotals(saleState ? mergeSaleState(item, saleState) : item);
          })
          .sort((first, second) => (second.created_at ?? '').localeCompare(first.created_at ?? '')),
      );
      this.loadedWorkspaceId.set(workspaceId);
    } catch (err: unknown) {
      if (
        context !== readContext(this.workspaceService) ||
        !this.isCurrentLoad(requestId, workspaceId)
      )
        return;
      this.loadError.set(this.syncStatus.melde('Laden des Inventars', err));
    } finally {
      if (requestId === this.loadRequestId) this.isLoading.set(false);
    }
  }

  private readAllItems(workspaceId: string, isCurrent: () => boolean) {
    return readCompleteLists<[InventoryItem, InventorySaleStateRow]>({
      lists: [
        (last) => {
          let query = this.supabase.client
            .from('inventory_items')
            .select(ITEM_COLUMNS, { count: 'exact' })
            .eq('workspace_id', workspaceId);
          if (last) query = query.gt('id', last.id);
          return query.order('id').limit(LIST_BLOCK_SIZE);
        },
        (last) => {
          let query = this.supabase.client
            .from('inventory_item_sale_states')
            .select(SALE_STATE_COLUMNS, { count: 'exact' })
            .eq('workspace_id', workspaceId);
          if (last) query = query.gt('inventory_item_id', last.inventory_item_id);
          return query.order('inventory_item_id').limit(LIST_BLOCK_SIZE);
        },
      ],
      readRevision: () =>
        this.supabase.client.rpc('read_list_revision', {
          p_workspace_id: workspaceId,
          p_list: 'inventory_items',
        }),
      isCurrent,
    });
  }

  private isCurrentLoad(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.loadRequestId &&
      isWorkspaceShopActive(this.workspaceService.currentWorkspace()) &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }

  private resetItemDetail(): void {
    this.detailLoadRequestId += 1;
    this.selectedItem.set(null);
    this.itemCosts.set([]);
    this.activityLogs.set([]);
  }

  private isCurrentDetailLoad(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.detailLoadRequestId &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }

  /** `prepared` ist ein vor dem Öffnen begonnener Abruf; ohne Ergebnis liest der Dienst selbst. */
  async getItemById(
    itemId: string,
    prepared?: Promise<ItemDetailRead | null>,
  ): Promise<InventoryItem | null> {
    const requestId = ++this.detailLoadRequestId;
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    this.selectedItem.set(null);
    this.itemCosts.set([]);
    this.activityLogs.set([]);
    if (!workspaceId) return null;
    this.isLoading.set(true);
    const isCurrent = (): boolean => this.isCurrentDetailLoad(requestId, workspaceId);
    try {
      const detail =
        (prepared && (await prepared.catch(() => null))) ||
        (await this.readItemDetail(itemId, workspaceId, isCurrent));
      if (!detail || !isCurrent()) return null;
      this.selectedItem.set(detail.item);
      this.itemCosts.set([...(detail.item.costs ?? [])]);
      this.activityLogs.set([...detail.activityLogs]);
      return detail.item;
    } finally {
      if (requestId === this.detailLoadRequestId) this.isLoading.set(false);
    }
  }

  /** Zeigt einen vor dem Öffnen gelesenen Artikel. */
  showItemDetail({ item, activityLogs }: ItemDetailRead): void {
    if (item.workspace_id !== this.workspaceService.currentWorkspace()?.id) return;
    this.detailLoadRequestId += 1;
    this.selectedItem.set(item);
    this.itemCosts.set([...(item.costs ?? [])]);
    this.activityLogs.set([...activityLogs]);
    this.isLoading.set(false);
  }

  /** Liest einen Artikel samt Verkaufszustand und Protokoll, ohne die Anzeige zu verändern. */
  async readItemDetail(
    itemId: string,
    workspaceId: string,
    isCurrent: () => boolean,
  ): Promise<ItemDetailRead | null> {
    const known = this.items().find(
      (item) =>
        item.id === itemId && item.workspace_id === workspaceId && item.sale_state !== undefined,
    );
    const item = known
      ? this.enrichItemTotals(known)
      : await this.readItem(itemId, workspaceId, isCurrent);
    if (!item || !isCurrent()) return null;
    return { item, activityLogs: await this.readActivityLogs(itemId, workspaceId, isCurrent) };
  }

  private async readItem(
    itemId: string,
    workspaceId: string,
    isCurrent: () => boolean,
  ): Promise<InventoryItem | null> {
    try {
      const { data, error } = await this.supabase.client
        .from('inventory_items')
        .select(ITEM_COLUMNS)
        .eq('workspace_id', workspaceId)
        .eq('id', itemId)
        .single();

      if (!isCurrent()) return null;
      if (error || !data) {
        if (error) this.syncStatus.melde('Abrufen des Artikels', error);
        return null;
      }

      const rawItem = data as unknown as InventoryItem;
      if (rawItem.workspace_id !== workspaceId) return null;

      const { data: saleStates, error: saleStateError } = await this.integrityClient
        .from('inventory_item_sale_states')
        .select(SALE_STATE_COLUMNS)
        .eq('workspace_id', workspaceId)
        .eq('inventory_item_id', itemId);

      if (!isCurrent()) return null;
      if (saleStateError) {
        this.syncStatus.melde('Laden des Inventar-Verkaufszustands', saleStateError);
        return null;
      }

      const saleState = (saleStates ?? []).find(
        (state) =>
          state.inventory_item_id === itemId && state.workspace_id === rawItem.workspace_id,
      );
      if (!saleState) {
        this.syncStatus.melde(
          'Laden des Inventar-Verkaufszustands',
          new Error('Für den Artikel wurde kein sicherer Verkaufszustand zurückgegeben.'),
        );
        return null;
      }
      return this.enrichItemTotals(mergeSaleState(rawItem, saleState));
    } catch (err) {
      if (isCurrent()) this.syncStatus.melde('GetItemById', err);
      return null;
    }
  }

  private async readActivityLogs(
    itemId: string,
    workspaceId: string,
    isCurrent: () => boolean,
  ): Promise<readonly ActivityLog[]> {
    try {
      const { data, error } = await this.supabase.client
        .from('activity_logs')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('inventory_item_id', itemId)
        .order('created_at', { ascending: false });
      if (error && isCurrent()) this.syncStatus.melde('Laden der Aktivitätsprotokolle', error);
      return (data ?? []) as ActivityLog[];
    } catch (err) {
      if (isCurrent()) this.syncStatus.melde('Laden der Aktivitätsprotokolle', err);
      return [];
    }
  }

  public enrichItemTotals(raw: InventoryItem): InventoryItem {
    return enrichItemTotals(raw);
  }

  async resolveLegacySoldItem(itemId: string): Promise<{ error: Error | null }> {
    const workspace = this.workspaceService.currentWorkspace();
    if (!workspace) return { error: new Error('Kein aktives Konto') };

    try {
      const { data, error } = await this.integrityClient.rpc('resolve_legacy_sold_item', {
        p_workspace_id: workspace.id,
        p_inventory_item_id: itemId,
        p_action: 'restore_stock',
        p_reason: INVENTORY_RECONCILIATION_AUDIT_REASONS.restoreStock,
      });

      if (error || !data?.inventory_item) {
        return {
          error: this.syncStatus.melde(
            'Klärung des historischen Inventarstatus',
            error ?? new Error('Die Datenbank hat keinen geklärten Artikel zurückgegeben.'),
          ),
        };
      }

      const mergeResolvedItem = (current: InventoryItem): InventoryItem =>
        this.enrichItemTotals({
          ...current,
          ...data.inventory_item,
          sale_state: 'no_active_sale',
          active_sale_count: 0,
          active_sale_id: null,
        });

      this.items.update((items) =>
        items.map((item) => (item.id === itemId ? mergeResolvedItem(item) : item)),
      );
      const selected = this.selectedItem();
      if (selected?.id === itemId) this.selectedItem.set(mergeResolvedItem(selected));
      return { error: null };
    } catch (error: unknown) {
      return {
        error: this.syncStatus.melde('Klärung des historischen Inventarstatus', error),
      };
    }
  }

  async createItem(
    payload: CreateItemPayload,
    fehlerAktion?: SyncFehlerAktion,
  ): Promise<CreateItemResult> {
    const ws = this.workspaceService.currentWorkspace();
    if (!ws) {
      return {
        data: null,
        error: new Error('Kein aktives Konto'),
        reportedBySyncStatus: false,
        problems: [],
      };
    }

    try {
      const insertPayload = inventoryItemInsert(ws.id, payload);

      const { data: dbData, error: dbError } = await this.supabase.client
        .from('inventory_items')
        .insert(insertPayload)
        .select()
        .single();

      if (dbError) {
        return {
          data: null,
          error: this.syncStatus.melde('Speichern des Artikels', dbError, fehlerAktion),
          reportedBySyncStatus: true,
          problems: [],
        };
      } else if (dbData) {
        const finalEnriched = this.enrichItemTotals(dbData as unknown as InventoryItem);
        // Eine nicht geladene Gesamtliste bleibt leer, damit niemand mit einem Teil rechnet.
        if (this.loadedWorkspaceId() === finalEnriched.workspace_id)
          this.items.update((list) => [finalEnriched, ...list]);
        const logErgebnis = await this.logActivity(
          finalEnriched.id,
          'received',
          `Artikel angelegt (${finalEnriched.title})`,
        );
        if (logErgebnis.error) {
          return {
            data: finalEnriched,
            error: null,
            reportedBySyncStatus: logErgebnis.reportedBySyncStatus,
            problems: [
              {
                kind: 'activity_log',
                error: logErgebnis.error,
                reportedBySyncStatus: logErgebnis.reportedBySyncStatus,
              },
            ],
          };
        }
        return { data: finalEnriched, error: null, reportedBySyncStatus: false, problems: [] };
      }
    } catch (err: unknown) {
      return {
        data: null,
        error: this.syncStatus.melde('Erstellen des Artikels', err, fehlerAktion),
        reportedBySyncStatus: true,
        problems: [],
      };
    }

    return {
      data: null,
      error: new Error('Der Artikel wurde nicht zurückgegeben'),
      reportedBySyncStatus: false,
      problems: [],
    };
  }

  async updateItem(itemId: string, updates: UpdateItemPayload): Promise<{ error: Error | null }> {
    if (this.isMutationLocked(itemId)) return this.lockedMutationResult();
    const existing =
      this.items().find((item) => item.id === itemId) ??
      (this.selectedItem()?.id === itemId ? this.selectedItem() : undefined);
    if (
      (updates.source_package_line_id !== undefined &&
        updates.source_package_line_id !== existing?.source_package_line_id) ||
      (existing?.source_package_line_id &&
        ((updates.purchase_id !== undefined && updates.purchase_id !== existing.purchase_id) ||
          (updates.purchase_line_id !== undefined &&
            updates.purchase_line_id !== existing.purchase_line_id)))
    )
      return { error: new Error('Die Herkunft eines Paketinhalts kann nicht geändert werden.') };
    const mappedUpdates = mapItemUpdates(updates);
    const aenderungenLokalUebernehmen = (aenderungen: Partial<InventoryItem>): void => {
      this.items.update((list) =>
        list.map((item) =>
          item.id === itemId ? this.enrichItemTotals({ ...item, ...aenderungen }) : item,
        ),
      );

      const currentSel = this.selectedItem();
      if (currentSel && currentSel.id === itemId) {
        this.selectedItem.set(this.enrichItemTotals({ ...currentSel, ...aenderungen }));
      }
    };

    try {
      const payload = inventoryItemUpdate(updates);

      const { error, count } = await this.supabase.client
        .from('inventory_items')
        .update(payload, { count: 'exact' })
        .eq('id', itemId);

      if (error) {
        return { error: this.syncStatus.melde('Aktualisieren des Artikels', error) };
      }
      if (count === 0) {
        return {
          error: this.syncStatus.melde('Aktualisieren des Artikels', {
            code: 'PGRST116',
            message: 'Der Artikel wurde nicht gefunden.',
          }),
        };
      }
      if (touchesCategoryOrBrand(updates)) {
        // Der Trigger setzt die abgeleiteten Texte. Ohne Nachlesen bliebe der
        // lokale Artikel bis zum nächsten Laden veraltet.
        const { data: derived, error: readError } = await this.supabase.client
          .from('inventory_items')
          .select('category_id, category, brand_id, brand')
          .eq('id', itemId)
          .maybeSingle();
        if (readError)
          return { error: this.syncStatus.melde('Aktualisieren des Artikels', readError) };
        if (derived) {
          aenderungenLokalUebernehmen({ ...mappedUpdates, ...derived });
          return { error: null };
        }
      }
    } catch (e: unknown) {
      return { error: this.syncStatus.melde('Aktualisieren des Artikels', e) };
    }

    aenderungenLokalUebernehmen(mappedUpdates);
    return { error: null };
  }

  async updateItemStatus(
    itemId: string,
    newStatus: ItemStatus,
    notes?: string,
  ): Promise<{ error: Error | null }> {
    if (this.isMutationLocked(itemId)) return this.lockedMutationResult();
    const statusLokalUebernehmen = (): void => {
      this.items.update((list) =>
        list.map((item) => (item.id === itemId ? { ...item, status: newStatus } : item)),
      );

      const currentSel = this.selectedItem();
      if (currentSel && currentSel.id === itemId) {
        this.selectedItem.set({ ...currentSel, status: newStatus });
      }
    };

    try {
      const { error, count } = await this.supabase.client
        .from('inventory_items')
        .update({ status: newStatus, updated_at: new Date().toISOString() }, { count: 'exact' })
        .eq('id', itemId);

      if (error) {
        return { error: this.syncStatus.melde('Aktualisieren des Artikelstatus', error) };
      }
      if (count === 0) {
        return {
          error: this.syncStatus.melde('Aktualisieren des Artikelstatus', {
            code: 'PGRST116',
            message: 'Der Artikel wurde nicht gefunden.',
          }),
        };
      }
    } catch (e: unknown) {
      return { error: this.syncStatus.melde('Aktualisieren des Artikelstatus', e) };
    }

    statusLokalUebernehmen();
    await this.logActivity(itemId, newStatus, notes || `Status geändert auf: ${newStatus}`);

    return { error: null };
  }

  async addItemCost(
    itemId: string,
    type: string,
    amount: number,
    description?: string,
  ): Promise<{ error: Error | null }> {
    if (this.isMutationLocked(itemId)) return this.lockedMutationResult();
    const kostenLokalUebernehmen = (kosten: ItemCost): void => {
      this.itemCosts.update((costs) => [...costs, kosten]);
      this.items.update((list) =>
        list.map((i) => {
          if (i.id === itemId) {
            const updatedCosts = [...(i.costs || []), kosten];
            return this.enrichItemTotals({ ...i, costs: updatedCosts });
          }
          return i;
        }),
      );
    };

    try {
      const { data, error } = await this.supabase.client
        .from('item_costs')
        .insert({
          inventory_item_id: itemId,
          type,
          amount,
          description: description?.trim() || null,
        })
        .select()
        .single();

      if (error || !data) {
        return {
          error: this.syncStatus.melde(
            'Hinzufügen der Artikelkosten',
            error ?? new Error('Die Datenbank hat keine Artikelkosten zurückgegeben.'),
          ),
        };
      }
      kostenLokalUebernehmen(data as ItemCost);
    } catch (e: unknown) {
      return { error: this.syncStatus.melde('Hinzufügen der Artikelkosten', e) };
    }

    await this.logActivity(
      itemId,
      'cost_added',
      `Kosten hinzugefügt: ${amount.toFixed(2)} € (${type})`,
    );

    return { error: null };
  }

  async deleteItemCost(itemId: string, costId: string): Promise<{ error: Error | null }> {
    if (this.isMutationLocked(itemId)) return this.lockedMutationResult();
    const kostenLokalEntfernen = (): void => {
      this.itemCosts.update((costs) => costs.filter((c) => c.id !== costId));
      this.items.update((list) =>
        list.map((i) => {
          if (i.id === itemId) {
            const updatedCosts = (i.costs || []).filter((c) => c.id !== costId);
            return this.enrichItemTotals({ ...i, costs: updatedCosts });
          }
          return i;
        }),
      );
    };

    try {
      const { error, count } = await this.supabase.client
        .from('item_costs')
        .delete({ count: 'exact' })
        .eq('id', costId);
      if (error) {
        return { error: this.syncStatus.melde('Löschen der Artikelkosten', error) };
      }
      if (count === 0) {
        return {
          error: this.syncStatus.melde('Löschen der Artikelkosten', {
            code: 'PGRST116',
            message: 'Die Artikelkosten wurden nicht gefunden.',
          }),
        };
      }
    } catch (e: unknown) {
      return { error: this.syncStatus.melde('Löschen der Artikelkosten', e) };
    }

    kostenLokalEntfernen();
    return { error: null };
  }

  async logActivity(itemId: string, action: string, notes?: string): Promise<ActivityLogResult> {
    const wsId = this.workspaceService.currentWorkspace()?.id;
    if (!wsId) {
      return { error: new Error('Kein aktives Konto.'), reportedBySyncStatus: false };
    }
    const newLog: ActivityLog = {
      id: `log-${Date.now()}`,
      workspace_id: wsId,
      inventory_item_id: itemId,
      action,
      notes: notes || null,
      created_at: new Date().toISOString(),
    };

    try {
      const { error } = await this.supabase.client.from('activity_logs').insert({
        workspace_id: wsId,
        inventory_item_id: itemId,
        action,
        notes: notes || null,
      });

      if (error) {
        return {
          error: this.syncStatus.melde('Speichern des Aktivitätsprotokolls', error),
          reportedBySyncStatus: true,
        };
      }
    } catch (e: unknown) {
      return {
        error: this.syncStatus.melde('Speichern des Aktivitätsprotokolls', e),
        reportedBySyncStatus: true,
      };
    }

    this.activityLogs.update((logs) => [newLog, ...logs]);
    return { error: null, reportedBySyncStatus: false };
  }

  /**
   * Uebernimmt bereits berechnete Artikelaenderungen in die Live-Liste.
   *
   * Gedacht fuer Vorgaenge, die mehrere Artikel auf einmal anfassen (z. B. die
   * Kostenverteilung eines Konvoluts) und die Datenbank selbst schreiben.
   */
  uebernehmeArtikelAenderungen(geaenderte: InventoryItem[]): void {
    if (geaenderte.length === 0) return;
    const nachId = new Map(geaenderte.map((i) => [i.id, i]));

    this.items.update((list) =>
      list.map((item) => {
        const treffer = nachId.get(item.id);
        return treffer ? this.enrichItemTotals({ ...item, ...treffer }) : item;
      }),
    );

    const aktuell = this.selectedItem();
    if (aktuell && nachId.has(aktuell.id)) {
      this.selectedItem.set(this.enrichItemTotals({ ...aktuell, ...nachId.get(aktuell.id)! }));
    }
  }

  /**
   * Entfernt alle Artikel eines geloeschten Einkaufs aus der Live-Liste.
   *
   * In der Datenbank erledigt das der Fremdschluessel (ON DELETE CASCADE);
   * die Anzeige muss aber im selben Moment nachziehen.
   */
  entferneArtikelZuEinkauf(purchaseId: string): void {
    this.items.update((list) => list.filter((i) => i.purchase_id !== purchaseId));
    if (this.selectedItem()?.purchase_id === purchaseId) {
      this.selectedItem.set(null);
    }
  }

  async deleteItem(itemId: string): Promise<{ error: Error | null }> {
    if (this.isMutationLocked(itemId)) return this.lockedMutationResult();
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) return { error: new Error('Kein aktives Konto.') };
    try {
      const { data, error } = await this.supabase.client.rpc('delete_unused_article', {
        p_workspace_id: workspaceId,
        p_article_kind: 'item',
        p_article_id: itemId,
      });
      if (error) {
        return { error: this.syncStatus.melde('Löschen des Artikels', error) };
      }
      if (
        typeof data !== 'object' ||
        data === null ||
        Array.isArray(data) ||
        data['deleted'] !== true
      ) {
        return {
          error: this.syncStatus.melde('Löschen des Artikels', {
            code: 'PGRST116',
            message: 'Die Löschaktion wurde nicht bestätigt.',
          }),
        };
      }
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId)
        return { error: new Error('Das Konto hat sich geändert. Bitte neu laden.') };
    } catch (e: unknown) {
      return { error: this.syncStatus.melde('Löschen des Artikels', e) };
    }

    this.items.update((list) =>
      list.filter((i) => i.workspace_id !== workspaceId || i.id !== itemId),
    );
    if (this.selectedItem()?.id === itemId) {
      this.selectedItem.set(null);
    }

    return { error: null };
  }
}
