import { CompleteListDemand, LIST_BLOCK_SIZE, readCompleteLists } from './complete-list';
import { PendingRead, readContext, workspaceValue } from './pending-read';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  Purchase,
  PurchaseCost,
  PurchaseCostTaxTreatment,
  PurchaseLine,
  CostAllocationMode,
  InventoryItem,
  ItemCondition,
  TrackingCarrier,
  InboundTrackingStatus,
} from '../models/flipbase.models';
import { MutationResult } from '../models/mutation-result.model';
import { PurchaseCostingResult } from '../models/purchase-costing.models';
import {
  CreatePurchaseLineInput,
  ReceiveIndividualPurchaseLineInput,
  ReceiveIndividualPurchaseResult,
  CreatePurchasePayload,
  CreatePurchaseResult,
} from '../models/purchase-entry';
import {
  countPurchaseItems,
  mergePurchaseMutation,
  newestPurchaseFirst,
  purchaseForWorkspace,
  purchaseWithTotals,
} from '../models/purchase-record';
import {
  PurchaseSaleHistoryOutcome,
  PurchaseSaleHistoryState,
  PurchaseSaleHistoryRpcClient,
  parsePurchaseSaleHistoryOutcome,
} from '../models/purchase-sale-history';
import { PurchaseSellerDetails } from '../models/purchase-seller.models';
import { InventoryService } from './inventory.service';
import {
  saveCostAllocationMode,
  removePurchaseCost,
  AdditionalPurchaseCosts,
  insertPurchaseCosts,
  replacePurchaseCosts,
  addPurchaseCost,
} from './purchase-cost-writes';
import { PurchaseChanges, savePurchaseChanges, saveSellerDetails } from './purchase-detail-writes';
import {
  createPurchaseDraft,
  updatePurchaseDraft,
  createPurchaseLines,
} from './purchase-draft-writes';
import { PURCHASE_LIST_COLUMNS, fetchPurchaseDetail } from './purchase-queries';
import {
  savePurchaseStatus,
  savePurchaseTracking,
  receivePurchaseItem,
} from './purchase-receiving';
import {
  findLoadedPurchase,
  type PurchaseWriteTarget,
  type PurchaseEntrySources,
  type PurchaseRecords,
} from './purchase-write-target';
import { SourcesService } from './sources.service';
import { ReceivePurchaseLineInput, ReceivePurchaseResult, StockService } from './stock.service';
import { SupabaseService } from './supabase.service';
import { SuppliersService } from './suppliers.service';
import { SyncStatusService } from './sync-status.service';
import { WebhookService } from './webhook.service';
import { WorkspaceService } from './workspace.service';

export { toExactCents } from '../models/purchase-line-input';
export type {
  CreatePurchaseLineInput,
  CreatePurchaseCostInput,
  ReceiveIndividualPurchaseLineInput,
  ReceiveIndividualPurchaseResult,
  CreatePurchasePayload,
  PurchaseCreateProblemKind,
  PurchaseCreateProblem,
  CreatePurchaseResult,
} from '../models/purchase-entry';
export {
  beschreibePurchaseProblem,
  PURCHASE_SELLER_DETAILS_CONFLICT_MESSAGE,
} from '../models/purchase-entry';
export type { PurchaseSaleHistoryState } from '../models/purchase-sale-history';

/** Was eine Einkaufsseite beim Öffnen zeigt. */
export interface PurchaseDetailRead {
  readonly purchase: Purchase;
  readonly saleHistory: PurchaseSaleHistoryOutcome;
}

@Injectable({
  providedIn: 'root',
})
export class PurchaseService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly webhookService = inject(WebhookService);
  private readonly stockService = inject(StockService);
  // Der Inventardienst ist die einzige Quelle fuer Artikel. Diese Richtung der
  // Abhaengigkeit ist bewusst: Der Inventardienst kennt Einkaeufe nicht, sonst
  // haetten beide Dienste einen eigenen - und damit frueher oder spaeter
  // abweichenden - Bestand.
  private readonly inventory = inject(InventoryService);
  private readonly sourcesService = inject(SourcesService);
  private readonly suppliersService = inject(SuppliersService);

  /** Die Einkaeufe, wie sie aus Datenbank oder lokalem Spiegel kommen. */
  private readonly purchasesRaw = workspaceValue<Purchase[]>(this.workspaceService, []);
  private readonly selectedPurchaseRaw = signal<Purchase | null>(null);
  /** Artikel aus der Detailabfrage - nur Rueckfallebene, solange das Inventar laedt. */
  private readonly purchaseItemsFallback = signal<InventoryItem[]>([]);
  private readonly purchaseLinesRaw = signal<PurchaseLine[]>([]);
  private detailWorkspaceId: string | null = null;
  private detailLoadRequestId = 0;
  private saleHistoryLoadRequestId = 0;
  private loadRequestId = 0;
  /** Gilt für das vollständige Laden, nicht für einen einzelnen Einkauf. */
  readonly isLoading = signal<boolean>(false);
  readonly loadError = workspaceValue<Error | null>(this.workspaceService, null);
  /** Erst gesetzt, wenn jeder Einkauf dieses Kontos vorliegt. */
  readonly loadedWorkspaceId = workspaceValue<string | null>(this.workspaceService, null);
  /** Steigt mit jeder gebuchten Änderung; seitenweise Ansichten lesen danach neu. */
  readonly changeCount = signal(0);
  private readonly demand = new CompleteListDemand();
  readonly purchaseSaleHistoryState = signal<PurchaseSaleHistoryState>('idle');
  readonly purchaseSaleReviewInventoryItemId = signal<string | null>(null);

  /**
   * Alle Einkäufe des Kontos mit abgeleiteter Artikelanzahl. Nur nach `keepAllLoaded`
   * oder `loadPurchases` gefüllt.
   *
   * Die Anzahl wird bewusst nicht mitgefuehrt, sondern bei jeder Anzeige aus
   * der Inventarliste berechnet. Nur so stimmt jede Kachel sofort, egal wo ein
   * Artikel angelegt oder geloescht wurde. Solange das Inventar noch laedt,
   * gilt der Wert aus der Datenbankabfrage.
   */
  readonly purchases = computed<Purchase[]>(() => {
    const liste = this.purchasesRaw();
    if (!this.inventory.istGeladen()) return liste;
    const itemsByPurchase = new Map<string, InventoryItem[]>();
    for (const item of this.inventory.items()) {
      if (!item.purchase_id) continue;
      const items = itemsByPurchase.get(item.purchase_id);
      if (items) items.push(item);
      else itemsByPurchase.set(item.purchase_id, [item]);
    }
    return liste.map((p) => ({
      ...p,
      items_count: countPurchaseItems(p, itemsByPurchase.get(p.id) ?? [], p.purchase_lines ?? []),
    }));
  });
  readonly selectedPurchase = computed<Purchase | null>(() => {
    const p = this.selectedPurchaseRaw();
    if (!p) return null;
    if (!this.inventory.istGeladen()) return p;
    return {
      ...p,
      items_count: countPurchaseItems(p, this.inventory.items(), this.purchaseLinesRaw()),
    };
  });

  /** Die Artikel des geoeffneten Einkaufs - direkt aus der Inventarliste. */
  readonly purchaseItems = computed<InventoryItem[]>(() => {
    const p = this.selectedPurchaseRaw();
    if (!p) return [];
    if (!this.inventory.istGeladen()) return this.purchaseItemsFallback();
    return this.inventory.items().filter((i) => i.purchase_id === p.id);
  });

  /** Die Einkaufspositionen des geöffneten Einkaufs, inklusive Eingangsmengen. */
  readonly purchaseLines = computed<PurchaseLine[]>(() => this.purchaseLinesRaw());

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
        // Beim Direkteinstieg kann die Druckansicht schon vor diesem Effekt laden.
        if (!ws || this.detailWorkspaceId !== ws.id) this.resetPurchaseDetail();
        if (!ws) this.discardLoadedPurchases();
      });
      effect(() => {
        readContext(this.workspaceService);
        const ws = this.workspaceService.currentWorkspace();
        if (!ws || !this.demand.needed()) return;
        untracked(() => {
          if (this.loadedWorkspaceId() !== ws.id) void this.loadPurchases(ws.id);
        });
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  /**
   * Hält alle Einkäufe geladen, solange der Aufrufer lebt. Nur für Ansichten, die mit
   * sämtlichen Einkäufen rechnen oder daraus auswählen; Listen und Einzelansichten lesen gezielt.
   */
  keepAllLoaded(isActive?: () => boolean): void {
    this.demand.keepWhileAlive(isActive);
  }

  private pendingList?: PendingRead<void>;

  /** Lädt alle Einkäufe vollständig. Bei einem Fehler bleibt kein Teilergebnis stehen. */
  loadPurchases(workspaceId: string, afterMutation = false): Promise<void> {
    const context = readContext(this.workspaceService);
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return Promise.resolve();
    this.pendingList ??= new PendingRead<void>();
    if (afterMutation) this.pendingList.invalidate();
    return this.pendingList.run(context, () => this.fetchPurchases(workspaceId, context));
  }

  /** Liefert alle Einkäufe für eine einzelne Aktion oder bricht ab, statt mit einem Teil zu rechnen. */
  async requireAllPurchases(workspaceId: string): Promise<readonly Purchase[]> {
    await this.loadPurchases(workspaceId);
    const error = this.loadError();
    if (error) throw error;
    if (this.loadedWorkspaceId() !== workspaceId)
      throw new Error('Die Einkäufe konnten nicht vollständig geladen werden.');
    return this.purchases();
  }

  private discardLoadedPurchases(): void {
    this.loadRequestId += 1;
    this.pendingList?.invalidate();
    this.isLoading.set(false);
    this.loadError.set(null);
    this.loadedWorkspaceId.set(null);
    this.purchasesRaw.set([]);
  }

  private readAllPurchases(workspaceId: string, isCurrent: () => boolean) {
    return readCompleteLists<[Purchase]>({
      lists: [
        (last) => {
          let query = this.supabase.client
            .from('purchases')
            .select(PURCHASE_LIST_COLUMNS, { count: 'exact' })
            .eq('workspace_id', workspaceId);
          if (last) query = query.gt('id', last.id);
          return query.order('id').limit(LIST_BLOCK_SIZE);
        },
      ],
      readRevision: () =>
        this.supabase.client.rpc('read_list_revision', {
          p_workspace_id: workspaceId,
          p_list: 'purchases',
        }),
      isCurrent,
    });
  }

  private async fetchPurchases(
    workspaceId: string,
    context: ReturnType<typeof readContext>,
  ): Promise<void> {
    const requestId = ++this.loadRequestId;
    const keepConfirmedList = this.loadedWorkspaceId() === workspaceId;
    this.isLoading.set(true);
    this.loadError.set(null);
    if (!keepConfirmedList) {
      this.loadedWorkspaceId.set(null);
      this.purchasesRaw.set([]);
    }
    try {
      const lists = await this.readAllPurchases(
        workspaceId,
        () =>
          context === readContext(this.workspaceService) &&
          this.isCurrentListLoad(requestId, workspaceId),
      );
      if (!lists) return;
      this.purchasesRaw.set(lists[0].map(purchaseWithTotals).sort(newestPurchaseFirst));
      this.loadedWorkspaceId.set(workspaceId);
    } catch (err: unknown) {
      if (
        context !== readContext(this.workspaceService) ||
        !this.isCurrentListLoad(requestId, workspaceId)
      )
        return;
      this.loadError.set(this.syncStatus.melde('Laden der Einkäufe', err));
    } finally {
      if (requestId === this.loadRequestId) this.isLoading.set(false);
    }
  }

  private isCurrentListLoad(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.loadRequestId &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }

  private resetPurchaseDetail(): void {
    this.detailWorkspaceId = null;
    this.detailLoadRequestId += 1;
    this.saleHistoryLoadRequestId += 1;
    this.selectedPurchaseRaw.set(null);
    this.purchaseItemsFallback.set([]);
    this.purchaseLinesRaw.set([]);
    this.purchaseSaleHistoryState.set('idle');
    this.purchaseSaleReviewInventoryItemId.set(null);
  }

  private isCurrentDetailLoad(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.detailLoadRequestId &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }

  /** `prepared` ist ein vor dem Öffnen begonnener Abruf; ohne Ergebnis liest der Dienst selbst. */
  async getPurchaseById(
    id: string,
    prepared?: Promise<PurchaseDetailRead | null>,
  ): Promise<Purchase | null> {
    const requestId = Number.isFinite(this.detailLoadRequestId) ? this.detailLoadRequestId + 1 : 1;
    this.detailLoadRequestId = requestId;
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    this.detailWorkspaceId = workspaceId ?? null;
    this.selectedPurchaseRaw.set(null);
    this.purchaseItemsFallback.set([]);
    this.purchaseLinesRaw.set([]);
    if (!workspaceId) return null;
    if (prepared) {
      const detail = await prepared.catch(() => null);
      if (!this.isCurrentDetailLoad(requestId, workspaceId)) return null;
      if (detail) return this.showPurchaseDetail(detail);
    }
    const saleHistoryLoad = this.loadPurchaseSaleHistory(workspaceId, id);
    try {
      const { data, error } = await fetchPurchaseDetail(this.supabase, workspaceId, id);

      if (!this.isCurrentDetailLoad(requestId, workspaceId)) return null;

      if (error || !data) {
        if (error) this.syncStatus.melde('Abrufen des Einkaufs', error);
        await saleHistoryLoad;
        if (!this.isCurrentDetailLoad(requestId, workspaceId)) return null;
        return null;
      }

      const purchase = data as unknown as Purchase;
      if (purchase.workspace_id !== workspaceId) {
        await saleHistoryLoad;
        return null;
      }
      const enriched = purchaseForWorkspace(purchase, workspaceId);
      await Promise.all([this.loadPurchaseLines(id, requestId), saleHistoryLoad]);
      if (!this.isCurrentDetailLoad(requestId, workspaceId)) return null;
      this.replaceLoadedPurchase(enriched);
      this.selectedPurchaseRaw.set(enriched);
      this.purchaseItemsFallback.set(enriched.items ?? []);
      return enriched;
    } catch (err) {
      if (this.isCurrentDetailLoad(requestId, workspaceId)) {
        this.syncStatus.melde('GetPurchaseById', err);
      }
      return null;
    }
  }

  /**
   * Liest einen Einkauf für eine Seite, die gleich erscheint, ohne die Anzeige zu verändern. Bei
   * jedem Fehler `null`: Die Seite liest dann selbst und meldet, was bleibt.
   */
  async readPurchaseDetail(id: string, workspaceId: string): Promise<PurchaseDetailRead | null> {
    const [detail, history] = await Promise.all([
      fetchPurchaseDetail(this.supabase, workspaceId, id),
      this.requestPurchaseSaleHistory(workspaceId, id),
    ]);
    const saleHistory = history.error ? null : parsePurchaseSaleHistoryOutcome(history.data);
    const purchase = detail.data as unknown as Purchase | null;
    if (detail.error || !purchase || purchase.workspace_id !== workspaceId || !saleHistory)
      return null;
    return { purchase: purchaseForWorkspace(purchase, workspaceId), saleHistory };
  }

  /** Zeigt einen vor dem Öffnen gelesenen Einkauf. */
  showPurchaseDetail({ purchase, saleHistory }: PurchaseDetailRead): Purchase | null {
    if (this.workspaceService.currentWorkspace()?.id !== purchase.workspace_id) return null;
    this.resetPurchaseDetail();
    this.detailWorkspaceId = purchase.workspace_id;
    this.purchaseSaleHistoryState.set(saleHistory.state);
    this.purchaseSaleReviewInventoryItemId.set(saleHistory.reviewInventoryItemId);
    this.purchaseLinesRaw.set(
      [...(purchase.purchase_lines ?? [])].sort((first, second) =>
        (first.created_at ?? '').localeCompare(second.created_at ?? ''),
      ),
    );
    this.replaceLoadedPurchase(purchase);
    this.selectedPurchaseRaw.set(purchase);
    this.purchaseItemsFallback.set(purchase.items ?? []);
    return purchase;
  }

  private requestPurchaseSaleHistory(workspaceId: string, purchaseId: string) {
    return (this.supabase.client as unknown as PurchaseSaleHistoryRpcClient).rpc(
      'get_purchase_sale_history',
      { p_workspace_id: workspaceId, p_purchase_id: purchaseId },
    );
  }

  /**
   * Prüft unveränderliche Verkaufsbelege des Einkaufs. Der Zustand `none`
   * wird ausschließlich nach einer erfolgreichen Serverantwort gesetzt;
   * Ladefehler können deshalb niemals versehentlich das Wiederöffnen erlauben.
   */
  async loadPurchaseSaleHistory(
    workspaceId: string,
    purchaseId: string,
  ): Promise<PurchaseSaleHistoryState> {
    const requestId = Number.isFinite(this.saleHistoryLoadRequestId)
      ? this.saleHistoryLoadRequestId + 1
      : 1;
    this.saleHistoryLoadRequestId = requestId;
    this.purchaseSaleHistoryState.set('loading');
    this.purchaseSaleReviewInventoryItemId.set(null);

    let nextState: PurchaseSaleHistoryState;
    let nextReviewInventoryItemId: string | null = null;
    try {
      const { data, error } = await this.requestPurchaseSaleHistory(workspaceId, purchaseId);
      if (
        requestId !== this.saleHistoryLoadRequestId ||
        this.workspaceService.currentWorkspace()?.id !== workspaceId
      ) {
        return this.purchaseSaleHistoryState();
      }
      const outcome = error ? null : parsePurchaseSaleHistoryOutcome(data);
      if (!outcome) {
        this.syncStatus.melde(
          'Prüfen des Einkaufs-Verkaufsverlaufs',
          error ?? new Error('Die Antwort zum Verkaufsverlauf ist ungültig.'),
        );
        nextState = 'error';
      } else {
        nextState = outcome.state;
        nextReviewInventoryItemId = outcome.reviewInventoryItemId;
      }
    } catch (error: unknown) {
      if (
        requestId !== this.saleHistoryLoadRequestId ||
        this.workspaceService.currentWorkspace()?.id !== workspaceId
      ) {
        return this.purchaseSaleHistoryState();
      }
      this.syncStatus.melde('Prüfen des Einkaufs-Verkaufsverlaufs', error);
      nextState = 'error';
    }

    if (
      requestId !== this.saleHistoryLoadRequestId ||
      this.workspaceService.currentWorkspace()?.id !== workspaceId
    ) {
      return this.purchaseSaleHistoryState();
    }
    this.purchaseSaleHistoryState.set(nextState);
    this.purchaseSaleReviewInventoryItemId.set(nextReviewInventoryItemId);
    return nextState;
  }

  async loadPurchaseLines(purchaseId: string, detailRequestId?: number): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) {
      if (detailRequestId === undefined) {
        this.purchaseLinesRaw.set([]);
      }
      return;
    }
    const mayPublish = (): boolean =>
      detailRequestId === undefined
        ? this.workspaceService.currentWorkspace()?.id === workspaceId
        : this.isCurrentDetailLoad(detailRequestId, workspaceId);

    try {
      const { data, error } = await this.supabase.client
        .from('purchase_lines')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('purchase_id', purchaseId)
        .order('created_at', { ascending: true });
      if (error) {
        if (mayPublish()) {
          this.syncStatus.melde('Laden der Einkaufspositionen', error);
        }
        return;
      }
      if (mayPublish()) {
        this.purchaseLinesRaw.set((data ?? []) as PurchaseLine[]);
      }
    } catch (error: unknown) {
      if (mayPublish()) {
        this.syncStatus.melde('Laden der Einkaufspositionen', error);
      }
    }
  }

  private get writeTarget(): PurchaseWriteTarget {
    return { supabase: this.supabase, syncStatus: this.syncStatus };
  }

  private get entrySources(): PurchaseEntrySources {
    return {
      workspaceService: this.workspaceService,
      sourcesService: this.sourcesService,
      suppliersService: this.suppliersService,
    };
  }

  private get records(): PurchaseRecords {
    return {
      purchasesRaw: this.purchasesRaw,
      selectedPurchaseRaw: this.selectedPurchaseRaw,
      announceChange: () => this.announceChange(),
    };
  }

  async createPurchase(payload: CreatePurchasePayload): Promise<CreatePurchaseResult> {
    return createPurchaseDraft(
      this.writeTarget,
      this.entrySources,
      (purchase, lines) => {
        this.upsertPurchase(purchase);
        if (this.selectedPurchase()?.id === purchase.id) this.purchaseLinesRaw.set(lines);
        this.webhookService.sendPurchaseNotification(purchase);
      },
      payload,
    );
  }

  async updatePurchaseDraft(
    purchaseId: string,
    payload: CreatePurchasePayload,
  ): Promise<MutationResult<Purchase>> {
    return updatePurchaseDraft(
      this.writeTarget,
      this.entrySources,
      (confirmed, lines) => {
        const existing = findLoadedPurchase(this.records, purchaseId);
        const updated = existing ? mergePurchaseMutation(existing, confirmed) : confirmed;
        this.upsertPurchase(updated);
        if (this.selectedPurchase()?.id === purchaseId) this.purchaseLinesRaw.set(lines);
        return updated;
      },
      purchaseId,
      payload,
    );
  }

  async createPurchaseLines(
    purchaseId: string,
    inputs: readonly CreatePurchaseLineInput[],
  ): Promise<MutationResult<readonly PurchaseLine[]>> {
    return createPurchaseLines(
      this.writeTarget,
      this.workspaceService,
      () => this.selectedPurchase(),
      (lines) => this.purchaseLinesRaw.update((current) => [...current, ...lines]),
      purchaseId,
      inputs,
    );
  }

  /** Zusatzkosten für ältere Einkäufe ohne Entwurfspositionen. */
  private async legeZusatzkostenAn(
    workspaceId: string,
    purchaseId: string,
    zeilen: PurchaseCost[],
  ): Promise<{ error: Error | null; reportedBySyncStatus: boolean }> {
    return insertPurchaseCosts(this.writeTarget, workspaceId, purchaseId, zeilen);
  }

  /** Stammangaben ändern, ohne die bereits verteilten Artikelkosten anzutasten. */
  async updatePurchase(
    purchaseId: string,
    updates: PurchaseChanges,
  ): Promise<{ error: Error | null }> {
    return savePurchaseChanges(
      this.writeTarget,
      this.records,
      this.entrySources,
      purchaseId,
      updates,
    );
  }

  /**
   * Trägt Quelle und Verkäuferangaben nach, auch bei abgeschlossenen Einkäufen.
   * Kosten, Positionen, Bestand und Status bleiben unberührt; ein veralteter
   * Versionsstand wird als Konflikt gemeldet statt still zu überschreiben.
   */
  async updatePurchaseSellerDetails(
    purchaseId: string,
    expectedVersion: number,
    details: PurchaseSellerDetails,
    reason: string | null,
  ): Promise<{ error: Error | null; conflict: boolean }> {
    return saveSellerDetails(
      this.writeTarget,
      this.records,
      this.entrySources,
      purchaseId,
      expectedVersion,
      details,
      reason,
    );
  }

  async setPurchaseWorkflowStatus(
    purchaseId: string,
    status: 'ordered' | 'arrived',
  ): Promise<{ error: Error | null }> {
    if (!findLoadedPurchase(this.records, purchaseId))
      return { error: new Error('Der Einkauf wurde nicht gefunden.') };
    return savePurchaseStatus(
      this.writeTarget,
      (updated) => this.upsertPurchase(updated),
      purchaseId,
      status,
    );
  }

  /** Das Formular übergibt immer die vollständige Liste der Zusatzkosten. */
  async ersetzeZusatzkosten(
    purchaseId: string,
    kosten: AdditionalPurchaseCosts,
  ): Promise<{ error: Error | null }> {
    return replacePurchaseCosts(this.writeTarget, this.records, purchaseId, kosten);
  }

  async updatePurchaseTracking(
    purchaseId: string,
    trackingNumber: string | null,
    carrier?: TrackingCarrier | null,
    status?: InboundTrackingStatus | null,
  ): Promise<{ data: Purchase | null; error: Error | null }> {
    const existing = findLoadedPurchase(this.records, purchaseId);
    if (!existing) return { data: null, error: new Error('Einkauf nicht gefunden') };
    return savePurchaseTracking(
      this.writeTarget,
      (updated) => this.upsertPurchase(updated),
      existing,
      trackingNumber,
      carrier,
      status,
    );
  }

  async markPurchaseDeliveredAndSyncItems(
    purchaseId: string,
  ): Promise<{ updatedCount: number; error: Error | null }> {
    const existing = findLoadedPurchase(this.records, purchaseId);
    if (!existing) return { updatedCount: 0, error: new Error('Einkauf nicht gefunden') };

    const { error } = await this.setPurchaseWorkflowStatus(purchaseId, 'arrived');
    if (error) return { updatedCount: 0, error };

    // Eine Zustellung bestätigt nur die Paketankunft. Bestand entsteht weiterhin
    // ausschließlich über den ausdrücklich ausgelösten Wareneingang.
    return { updatedCount: 0, error: null };
  }

  /**
   * Bucht nur mengenverfolgte Einkaufspositionen ein. Einzelartikel bleiben
   * absichtlich beim expliziten Inventarfluss und werden nicht als Lose
   * vervielfacht.
   */
  async receivePurchaseLines(
    purchaseId: string,
    lines: readonly ReceivePurchaseLineInput[],
  ): Promise<MutationResult<ReceivePurchaseResult>> {
    const result = await this.stockService.receivePurchaseLines(purchaseId, lines);
    if (result.data) this.announceChange();
    return result;
  }

  async receiveIndividualPurchaseLine(
    purchaseId: string,
    purchaseLineId: string,
    input: ReceiveIndividualPurchaseLineInput,
  ): Promise<MutationResult<ReceiveIndividualPurchaseResult>> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId)
      return { data: null, error: new Error('Kein aktives Konto'), reportedBySyncStatus: false };
    const result = await receivePurchaseItem(
      this.writeTarget,
      workspaceId,
      purchaseId,
      purchaseLineId,
      input,
    );
    if (!result.data) return result;
    try {
      await this.inventory.refreshInventory(workspaceId);
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return result;
      const { purchaseLine, purchase } = result.data;
      this.purchaseLinesRaw.update((lines) =>
        lines.map((line) => (line.id === purchaseLineId ? purchaseLine : line)),
      );
      this.upsertPurchase(purchase);
      return result;
    } catch (error: unknown) {
      const reported = this.syncStatus.melde('Wareneingang für Einzelartikel buchen', error);
      return { data: null, error: reported, reportedBySyncStatus: true };
    }
  }

  /**
   * Stellt nach einer bestätigten Kostenstatus-Änderung alle Anzeigequellen
   * gemeinsam auf denselben Datenbankstand. Die RPC-Bestätigung wird vor dem
   * Neuladen direkt in die Signals übernommen.
   */
  async refreshAfterCostingChange(
    workspaceId: string,
    purchaseId: string,
    confirmed?: PurchaseCostingResult,
  ): Promise<Error | null> {
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return null;
    if (confirmed?.purchaseId === purchaseId) {
      const applyConfirmation = (purchase: Purchase): Purchase => ({
        ...purchase,
        entry_status: confirmed.entryStatus,
        total_purchase_cost: confirmed.totalPurchaseCost,
      });
      this.purchasesRaw.update((purchases) =>
        purchases.map((purchase) =>
          purchase.id === purchaseId && purchase.workspace_id === workspaceId
            ? applyConfirmation(purchase)
            : purchase,
        ),
      );
      const selected = this.selectedPurchaseRaw();
      if (selected?.id === purchaseId && selected.workspace_id === workspaceId) {
        this.selectedPurchaseRaw.set(applyConfirmation(selected));
      }
    }
    await Promise.all([
      this.refreshPurchases(workspaceId),
      this.stockService.refreshPositions(workspaceId),
      this.inventory.refreshInventory(workspaceId),
    ]);
    if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return null;
    return this.loadError() ?? this.refreshSelectedPurchase(workspaceId, purchaseId);
  }

  /** Liest den geöffneten Einkauf neu, ohne die Ansicht zwischendurch zu leeren. */
  private async refreshSelectedPurchase(
    workspaceId: string,
    purchaseId: string,
  ): Promise<Error | null> {
    const requestId = this.detailLoadRequestId;
    const isSelected = (): boolean => {
      const selected = this.selectedPurchaseRaw();
      return (
        this.isCurrentDetailLoad(requestId, workspaceId) &&
        selected?.id === purchaseId &&
        selected.workspace_id === workspaceId
      );
    };
    if (!isSelected()) return null;
    const { data, error } = await fetchPurchaseDetail(this.supabase, workspaceId, purchaseId);
    if (!isSelected()) return null;
    if (error || !data)
      return this.syncStatus.melde(
        'Abrufen des Einkaufs',
        error ?? new Error('Der Einkauf wurde nicht gefunden.'),
      );
    const purchase = purchaseForWorkspace(data as unknown as Purchase, workspaceId);
    await this.loadPurchaseLines(purchaseId, requestId);
    if (!isSelected()) return null;
    this.selectedPurchaseRaw.set(purchase);
    this.purchaseItemsFallback.set(purchase.items ?? []);
    return null;
  }

  /** Nach einer Buchung: alle Einkäufe nur neu laden, wenn eine Ansicht sie braucht. */
  private async refreshPurchases(workspaceId: string): Promise<void> {
    this.announceChange();
    if (this.demand.needed()) await this.loadPurchases(workspaceId, true);
    else this.discardLoadedPurchases();
  }

  async deletePurchase(purchaseId: string, workspaceId: string): Promise<{ error: Error | null }> {
    try {
      const { error } = await this.supabase.client.rpc('delete_purchase_draft', {
        p_workspace_id: workspaceId,
        p_purchase_id: purchaseId,
      });
      if (error) {
        return { error: this.syncStatus.melde('Löschen des Einkaufs', error) };
      }
    } catch (e: unknown) {
      return { error: this.syncStatus.melde('Löschen des Einkaufs', e) };
    }

    this.purchasesRaw.update((list) => list.filter((p) => p.id !== purchaseId));
    this.announceChange();
    this.inventory.entferneArtikelZuEinkauf(purchaseId);
    if (this.selectedPurchase()?.id === purchaseId) {
      this.selectedPurchaseRaw.set(null);
    }

    return { error: null };
  }

  async addPurchaseCost(
    purchaseId: string,
    type: string,
    amount: number,
    description?: string,
    taxTreatment: PurchaseCostTaxTreatment | null = null,
  ): Promise<{ error: Error | null }> {
    return addPurchaseCost(
      this.writeTarget,
      this.records,
      purchaseId,
      type,
      amount,
      description,
      taxTreatment,
    );
  }

  async updateCostAllocationMode(
    purchaseId: string,
    mode: CostAllocationMode,
  ): Promise<{ error: Error | null }> {
    const speichern = await saveCostAllocationMode(this.writeTarget, purchaseId, mode);
    if (speichern.error) return speichern;

    this.uebernehmeVerteilungsmodusLokal(purchaseId, mode);
    return { error: null };
  }

  private uebernehmeVerteilungsmodusLokal(purchaseId: string, mode: CostAllocationMode): void {
    const current = this.selectedPurchase();
    if (current && current.id === purchaseId) {
      const updated = { ...current, cost_allocation_mode: mode };
      this.selectedPurchaseRaw.set(updated);
    }
    this.purchasesRaw.update((list) =>
      list.map((p) => (p.id === purchaseId ? { ...p, cost_allocation_mode: mode } : p)),
    );
  }

  async redistributeCosts(
    purchaseId: string,
    mode: CostAllocationMode,
    _itemValues?: { id: string; expected_value: number }[],
  ): Promise<{ error: Error | null }> {
    // Im Entwurf ist der Modus nur eine Planungseingabe. Echte Artikel- und
    // Loskosten schreibt ausschliesslich die atomare Einkaufsfinalisierung.
    // Insbesondere darf der geschaetzte Marktwert keine Kosten gewichten.
    return this.updateCostAllocationMode(purchaseId, mode);
  }

  async deletePurchaseCost(costId: string, purchaseId: string): Promise<{ error: Error | null }> {
    const result = await removePurchaseCost(this.writeTarget, costId);
    if (!result.error) await this.getPurchaseById(purchaseId);
    return result;
  }

  /** Einzelartikel über denselben Bestand anlegen, aus dem die Einkaufsübersicht ihre Anzahl ableitet. */
  async addItemToPurchase(
    purchaseId: string,
    itemData: {
      title: string;
      condition: ItemCondition;
      expected_value?: number;
      purchase_line_id?: string | null;
    },
  ): Promise<{ data: InventoryItem | null; error: Error | null }> {
    return this.inventory.createItem({
      purchase_id: purchaseId,
      purchase_line_id: itemData.purchase_line_id ?? null,
      title: itemData.title,
      condition: itemData.condition,
      status: 'received',
      allocated_purchase_cost: 0,
      expected_value: itemData.expected_value ?? null,
    });
  }

  /** Übernimmt eine bestätigte Buchung in geladene Daten und meldet sie den Seitenansichten. */
  private upsertPurchase(purchase: Purchase): void {
    this.announceChange();
    this.replaceLoadedPurchase(purchase);
    this.selectedPurchaseRaw.update((selected) =>
      selected?.id === purchase.id ? mergePurchaseMutation(selected, purchase) : selected,
    );
  }

  /** Eine nicht geladene Gesamtliste bleibt leer, damit niemand mit einem Teil rechnet. */
  private replaceLoadedPurchase(purchase: Purchase): void {
    this.purchasesRaw.update((list) => {
      if (list.some((entry) => entry.id === purchase.id))
        return list.map((entry) =>
          entry.id === purchase.id ? mergePurchaseMutation(entry, purchase) : entry,
        );
      return this.loadedWorkspaceId() === purchase.workspace_id ? [purchase, ...list] : list;
    });
  }

  private announceChange(): void {
    this.changeCount.update((count) => count + 1);
    if (!this.isLoading()) return;
    // Ein laufendes Laden kann den Stand vor der Buchung enthalten.
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (workspaceId) void this.loadPurchases(workspaceId, true);
  }
}
