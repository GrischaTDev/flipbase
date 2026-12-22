import { VintedProviderDraftsComponent } from '../vinted-provider-drafts/vinted-provider-drafts.component';
import { VintedPhotoStatusComponent } from '../vinted-photo-status/vinted-photo-status.component';
import { vintedAccountLabels } from '../../models/vinted-account-labels';
import { VintedAccountViewService } from '../../services/vinted-account-view.service';
import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideLayoutGrid, LucideList, LucidePlus, LucideTrash2 } from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSearchInputComponent } from '../../../../shared/components/custom-search-input/custom-search-input.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import type { BadgeTone } from '../../../../shared/components/badge/badge.component';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import {
  VintedListingDraftService,
  type VintedListingDraftCursor,
  type VintedListingDraftOverview,
} from '../../services/vinted-listing-draft.service';
import {
  VintedListingStorageError,
  type VintedListingDraft,
} from '../../models/vinted-listing-draft';
import {
  isVintedListingConfirmationPending,
  vintedListingJobLabel,
  type VintedListingJob,
} from '../../models/vinted-listing-job';

/** Stand des jüngsten Veröffentlichungsauftrags auf der Entwurfskarte. */
export interface VintedDraftPublicationStatus {
  readonly label: string;
  readonly tone: BadgeTone;
  readonly busy: boolean;
}
/** Solange Vinted einen Auftrag bearbeitet, fragt die Übersicht in diesem Abstand neu ab. */
const publicationRefreshMs = 5000;
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';

@Component({
  selector: 'app-vinted-listing-drafts',
  templateUrl: './vinted-listing-drafts.component.html',
  imports: [
    VintedProviderDraftsComponent,
    VintedPhotoStatusComponent,
    CurrencyPipe,
    DatePipe,
    RouterLink,
    ButtonComponent,
    BadgeComponent,
    CardComponent,
    CustomSearchInputComponent,
    ProductThumbnailComponent,
    PageHeaderComponent,
    NoticeBannerComponent,
    LoadingIndicatorComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedListingDraftsComponent {
  readonly store = inject(MarketplaceAccountStore);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  readonly releasingId = signal<string | null>(null);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly workspace = inject(WorkspaceService);
  private readonly api = inject(VintedListingDraftService);
  private readonly images = inject(VintedListingImageService);
  private readonly jobs = inject(VintedListingJobService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  readonly assigningId = signal<string | null>(null);
  private readonly dialog = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly draftLinks = viewChildren<ElementRef<HTMLAnchorElement>>('draftLink');
  private readonly viewSwitcher = viewChild<ElementRef<HTMLDivElement>>('viewSwitcher');
  readonly viewMode = signal<'grid' | 'list'>('grid');
  readonly thumbnails = signal<ReadonlyMap<string, string>>(new Map());
  readonly deletingId = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly announcement = signal('');
  readonly search = signal('');
  readonly query = signal('');
  private readonly scope = computed(() => {
    const workspace = this.workspace.currentWorkspace(),
      user = this.auth.currentUser();
    return workspace && !workspace.archived_at && user && this.store.canManage()
      ? JSON.stringify([user.id, workspace.id])
      : null;
  });
  private readonly draftConnectionId = computed(() =>
    this.accountView.showAllAccounts() ? undefined : this.store.selectedConnection()?.connectionId,
  );
  private readonly accountLabels = computed(() => vintedAccountLabels(this.store.connections()));
  isAccountBanned(connectionId: string | null): boolean {
    if (!connectionId) return false;
    const account = this.store
      .connections()
      .find((candidate) => candidate.connectionId === connectionId);
    return account?.accountBanned === true && account.status !== 'disconnected';
  }
  private readonly context = computed(() => {
    const scope = this.scope();
    const connection = this.draftConnectionId();
    return scope
      ? JSON.stringify([
          scope,
          this.query(),
          connection,
          this.store
            .connections()
            .filter((account) => !connection || account.connectionId === connection)
            .map((account) => [account.connectionId, account.externalAccountId]),
        ])
      : null;
  });
  private readonly loaded = signal<string | null>(null);
  private readonly rows = signal<readonly VintedListingDraftOverview[]>([]);
  private readonly cursor = signal<VintedListingDraftCursor | null>(null);
  private readonly fetching = signal(false);
  private readonly failure = signal<string | null>(null);
  readonly loadingMore = signal(false);
  readonly moreError = signal<string | null>(null);
  readonly drafts = computed(() => (this.context() === this.loaded() ? this.rows() : []));
  readonly nextCursor = computed(() => (this.context() === this.loaded() ? this.cursor() : null));
  readonly loading = computed(
    () => this.context() !== null && (this.fetching() || this.context() !== this.loaded()),
  );
  readonly error = computed(() => (this.context() === this.loaded() ? this.failure() : null));
  readonly gridIcon = LucideLayoutGrid;
  readonly listIcon = LucideList;
  readonly deleteIcon = LucideTrash2;
  readonly addIcon = LucidePlus;
  private readonly deletedIds = new Set<string>();
  private activeDelete: { readonly scope: string } | null = null;
  private loadedScope: string | null = null;
  private generation = 0;
  private pages = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly refreshRound = signal(0);
  /** Ob mindestens ein sichtbarer Entwurf gerade bei Vinted veröffentlicht wird. */
  private readonly publishing = computed(() =>
    this.drafts().some((draft) => this.publicationStatus(draft)?.busy),
  );
  constructor() {
    effect(() => {
      const context = this.context();
      untracked(() => void this.load(context));
    });
    effect(() => {
      this.refreshRound();
      const publishing = this.publishing() && !this.fetching();
      untracked(() => {
        if (this.refreshTimer) clearTimeout(this.refreshTimer);
        this.refreshTimer = publishing
          ? setTimeout(() => void this.refreshPublications(), publicationRefreshMs)
          : null;
      });
    });
    let scrollY = 0;
    const rememberScroll = () => (scrollY = window.scrollY);
    if (typeof window !== 'undefined')
      window.addEventListener('scroll', rememberScroll, { passive: true });
    this.destroyRef.onDestroy(() => {
      if (typeof window !== 'undefined') window.removeEventListener('scroll', rememberScroll);
      const context = this.context();
      if (context && context === this.loaded() && this.workspaceCache.getListingDrafts(context)) {
        this.saveCache(context, scrollY);
      }
      this.generation++;
      if (this.searchTimer) clearTimeout(this.searchTimer);
      if (this.refreshTimer) clearTimeout(this.refreshTimer);
    });
  }
  publicationStatus(draft: VintedListingDraftOverview): VintedDraftPublicationStatus | null {
    const job = draft.publication;
    if (!job || job.state === 'cancelled') return null;
    const label = vintedListingJobLabel(job);
    if (job.state === 'failed') return { label, tone: 'critical', busy: false };
    if (job.state === 'outcome_unknown')
      return isVintedListingConfirmationPending(job)
        ? { label, tone: 'info', busy: true }
        : { label, tone: 'caution', busy: false };
    const scheduled =
      job.state === 'paused' ||
      (job.state === 'queued' && !!job.scheduledAt && Date.parse(job.scheduledAt) > Date.now());
    return {
      label,
      tone: 'info',
      busy:
        (job.state === 'confirmed' && job.providerState === 'processing') ||
        (!scheduled && ['queued', 'claimed', 'writing'].includes(job.state)),
    };
  }
  setSearch(value: string): void {
    this.search.set(value.slice(0, 160));
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.query.set(this.search().trim());
    }, 250);
  }
  async reload(): Promise<void> {
    await this.load(this.context());
  }
  accountName(id: string | null): string {
    return id === null
      ? 'Noch kein Konto'
      : (this.accountLabels().get(id) ?? 'Konto nicht verfügbar');
  }
  private uncertainPublication(draft: VintedListingDraftOverview): VintedListingJob | null {
    const job = draft.publication;
    return job?.state === 'outcome_unknown' &&
      job.action === 'publish' &&
      !job.relistExternalId &&
      !isVintedListingConfirmationPending(job)
      ? job
      : null;
  }
  canAssign(draft: VintedListingDraftOverview): boolean {
    const job = this.uncertainPublication(draft);
    return (
      job?.executionMode === 'cloud' &&
      job.errorCode === 'provider_unconfirmed_save_response' &&
      !job.externalId
    );
  }
  async assignPublication(draft: VintedListingDraftOverview): Promise<void> {
    const context = this.context(),
      generation = this.generation;
    const job = this.uncertainPublication(draft);
    if (
      !job ||
      !this.canAssign(draft) ||
      !context ||
      this.loading() ||
      this.activeDelete ||
      this.assigningId() ||
      this.releasingId() ||
      !this.currentPublication(draft, job)
    )
      return;
    this.assigningId.set(draft.id);
    this.actionError.set(null);
    this.announcement.set('');
    try {
      const match = await this.jobs.existingPublicationCandidate(job);
      if (!this.current(generation, context) || !this.currentPublication(draft, job)) return;
      if (!match) {
        this.actionError.set(
          'Kein eindeutiges aktives Inserat auf diesem Konto gefunden. Prüfe Vinted. Du kannst den Flipbase-Entwurf auch separat löschen.',
        );
        return;
      }
      const accepted = await this.dialog.frage({
        titel: 'Veröffentlichtes Inserat zuordnen?',
        text: `„${match.title}“ (Vinted-ID ${match.externalId}) ist bereits aktiv. Die Zuordnung bestätigt nur diesen Auftrag. Auf Vinted ändert sich nichts.`,
        bestaetigenText: 'Inserat zuordnen',
      });
      if (!accepted || !this.current(generation, context) || !this.currentPublication(draft, job))
        return;
      await this.jobs.confirmExistingPublication(job, match.externalId);
      if (!this.current(generation, context)) return;
      this.deletedIds.add(draft.id);
      this.workspaceCache.forgetDraft(draft.id);
      this.rows.update((rows) => rows.filter((row) => row.id !== draft.id));
      this.thumbnails.update((urls) => new Map([...urls].filter(([id]) => id !== draft.id)));
      this.saveCache(context);
      this.announcement.set('Veröffentlichung bestätigt.');
      if (!this.rows().length && this.nextCursor()) await this.loadMore();
      afterNextRender(
        () => {
          if (this.current(generation, context)) this.viewSwitcher()?.nativeElement.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      if (this.current(generation, context))
        this.actionError.set(
          error instanceof Error ? error.message : 'Das Inserat konnte nicht zugeordnet werden.',
        );
    } finally {
      this.assigningId.set(null);
    }
  }
  canRelease(draft: VintedListingDraftOverview): boolean {
    const job = this.uncertainPublication(draft);
    return (
      job?.executionMode === 'cloud' &&
      !!job.connectionId &&
      job.connectionId === draft.connectionId &&
      !this.isAccountBanned(job.connectionId) &&
      job.externalId === null
    );
  }
  async releasePublication(draft: VintedListingDraftOverview): Promise<void> {
    const context = this.context(),
      generation = this.generation;
    const job = this.uncertainPublication(draft);
    if (
      !job ||
      !job.connectionId ||
      !this.canRelease(draft) ||
      !context ||
      this.loading() ||
      this.activeDelete ||
      this.assigningId() ||
      this.releasingId() ||
      !this.currentPublication(draft, job)
    )
      return;
    this.releasingId.set(draft.id);
    try {
      const accepted = await this.dialog.frage({
        titel: 'Entwurf zum Inserieren freigeben?',
        text: `Bestätige, dass du auf dem Vinted-Konto „${this.accountName(draft.connectionId)}“ nach „${draft.content.title || 'Unbenannter Entwurf'}“ gesucht hast und dort kein passendes Inserat aktiv, verborgen oder in Prüfung ist. Flipbase gleicht bei Bedarf diesen Kleiderschrank ab, bevor der alte Auftrag beendet wird. Der Entwurf mit seinen Fotos bleibt erhalten.`,
        bestaetigenText: 'Geprüft und freigeben',
      });
      const stillCurrent = () =>
        this.current(generation, context) &&
        this.currentPublication(draft, job) &&
        this.canRelease(draft);
      if (!accepted || !stillCurrent()) return;
      try {
        await this.api.releaseUncertain(draft, job);
      } catch (error) {
        if (!(error instanceof VintedListingStorageError) || error.code !== 'sync_required')
          throw error;
        if (!stillCurrent()) return;
        this.announcement.set('Vinted-Kleiderschrank wird abgeglichen.');
        const synced = await this.store.syncConnection(job.connectionId);
        if (!stillCurrent()) return;
        if (!synced)
          throw new Error(
            this.store.mutationError() ??
              'Der Vinted-Abgleich ist nicht abgeschlossen. Der Entwurf bleibt gesperrt.',
            { cause: error },
          );
        await this.api.releaseUncertain(draft, job);
      }
      if (!stillCurrent()) return;
      this.rows.update((rows) =>
        rows.map((row) =>
          row.id === draft.id && row.publication?.id === job.id
            ? { ...row, publication: null }
            : row,
        ),
      );
      this.saveCache(context);
      this.announcement.set('Entwurf zum Inserieren freigegeben.');
      afterNextRender(
        () => {
          if (this.current(generation, context)) this.viewSwitcher()?.nativeElement.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      if (this.current(generation, context)) {
        this.announcement.set('');
        this.toast.error(
          error instanceof VintedListingStorageError && error.code === 'sync_required'
            ? 'Vinted hat den Kleiderschrank nur teilweise oder nicht rechtzeitig abgeglichen. Der Entwurf bleibt gesperrt.'
            : error instanceof Error
              ? error.message
              : 'Der Entwurf konnte nicht freigegeben werden.',
        );
      }
    } finally {
      this.releasingId.set(null);
    }
  }
  private currentPublication(draft: VintedListingDraftOverview, job: VintedListingJob): boolean {
    return this.drafts().some(
      (row) =>
        row.id === draft.id &&
        row.revision === draft.revision &&
        row.publication?.id === job.id &&
        row.publication.version === job.version,
    );
  }
  async deleteDraft(draft: VintedListingDraft, event?: MouseEvent): Promise<void> {
    const context = this.context(),
      scope = this.scope(),
      generation = this.generation;
    if (
      !context ||
      !scope ||
      this.loading() ||
      this.activeDelete ||
      this.assigningId() ||
      this.releasingId() ||
      !this.drafts().some((row) => row.id === draft.id && row.revision === draft.revision)
    )
      return;
    const currentDraft = this.drafts().find((row) => row.id === draft.id);
    const unresolved = currentDraft ? this.uncertainPublication(currentDraft) : null;
    const trigger = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const operation = { scope };
    let deleted = false;
    this.activeDelete = operation;
    this.actionError.set(null);
    this.announcement.set('');
    try {
      const confirmed = await this.dialog.frage({
        titel: unresolved ? 'Ungeklärten Flipbase-Entwurf löschen?' : 'Entwurf löschen?',
        text: unresolved
          ? `Der Entwurf „${draft.content.title || 'Unbenannter Entwurf'}“ wird nur in Flipbase gelöscht und der ungeklärte Auftrag beendet. Ein eventuell bereits veröffentlichtes Vinted-Inserat bleibt bestehen. Ordne es stattdessen zu, falls du es auf Vinted findest.`
          : `Der Entwurf „${draft.content.title || 'Unbenannter Entwurf'}“ wird gelöscht.`,
        bestaetigenText: unresolved ? 'Nur Flipbase-Entwurf löschen' : 'Löschen',
        gefahr: true,
      });
      if (!confirmed || !this.current(generation, context)) return;
      this.deletingId.set(draft.id);
      if (currentDraft && unresolved) {
        if (!this.currentPublication(currentDraft, unresolved)) return;
        await this.api.discardUncertain(currentDraft, unresolved);
      } else await this.api.remove(draft);
      if (!this.currentDeletion(operation)) return;
      deleted = true;
      const removedIndex = this.rows().findIndex((row) => row.id === draft.id);
      this.deletedIds.add(draft.id);
      this.workspaceCache.forgetDraft(draft.id);
      this.rows.update((rows) => rows.filter((row) => row.id !== draft.id));
      this.thumbnails.update((urls) => {
        const remaining = new Map(urls);
        remaining.delete(draft.id);
        return remaining;
      });
      const currentContext = this.context();
      if (currentContext && currentContext === this.loaded()) this.saveCache(currentContext);
      this.announcement.set('Entwurf gelöscht.');
      if (!this.rows().length && this.nextCursor()) await this.loadMore();
      afterNextRender(
        () => {
          if (!this.current(generation, context)) return;
          const links = this.draftLinks();
          const target =
            links[Math.min(removedIndex, links.length - 1)]?.nativeElement ??
            this.viewSwitcher()?.nativeElement;
          target?.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      if (this.currentDeletion(operation))
        this.actionError.set(
          error instanceof Error ? error.message : 'Der Entwurf konnte nicht gelöscht werden.',
        );
    } finally {
      if (this.currentDeletion(operation)) {
        this.activeDelete = null;
        this.deletingId.set(null);
        if (!deleted && trigger)
          afterNextRender(
            () => {
              if (this.current(generation, context) && trigger.isConnected) trigger.focus();
            },
            { injector: this.injector },
          );
      }
    }
  }
  async loadMore(): Promise<void> {
    const cursor = this.nextCursor(),
      context = this.context(),
      generation = this.generation,
      workspace = this.workspace.currentWorkspace();
    if (!cursor || !context || !workspace || this.loadingMore() || this.loading()) return;
    this.loadingMore.set(true);
    this.moreError.set(null);
    try {
      const page = await this.api.list(
        workspace.id,
        this.query(),
        cursor,
        this.draftConnectionId(),
      );
      if (!this.current(generation, context)) return;
      this.rows.update((rows) => [
        ...new Map(
          [...rows, ...page.items]
            .filter((row) => !this.deletedIds.has(row.id))
            .map((row) => [row.id, row]),
        ).values(),
      ]);
      this.cursor.set(page.nextCursor);
      this.pages++;
      this.saveCache(context);
      this.updateThumbnails(generation, context);
    } catch (error) {
      if (
        this.current(generation, context) &&
        error instanceof VintedListingStorageError &&
        error.code === 'forbidden'
      )
        this.store.revokeAccess();
      if (this.current(generation, context))
        this.moreError.set(
          error instanceof Error ? error.message : 'Weitere Entwürfe konnten nicht geladen werden.',
        );
    } finally {
      if (this.current(generation, context)) this.loadingMore.set(false);
    }
  }
  /**
   * Aktualisiert den Veröffentlichungsstand ohne Ladeanzeige. Ein Entwurf verschwindet erst,
   * wenn Vinted die Veröffentlichung bestätigt hat und die erste Seite ihn nicht mehr enthält.
   */
  private async refreshPublications(): Promise<void> {
    this.refreshTimer = null;
    const context = this.context(),
      generation = this.generation,
      workspace = this.workspace.currentWorkspace();
    if (!context || !workspace || this.loading() || this.loadingMore()) {
      this.refreshRound.update((round) => round + 1);
      return;
    }
    try {
      const page = await this.api.list(
        workspace.id,
        this.query(),
        undefined,
        this.draftConnectionId(),
      );
      if (!this.current(generation, context)) return;
      const fresh = new Map(page.items.map((row) => [row.id, row]));
      const oldest = page.items.at(-1)?.createdAt ?? '';
      const covered = (row: VintedListingDraftOverview) =>
        page.nextCursor === null || row.createdAt >= oldest;
      let published = 0;
      this.rows.update((rows) =>
        rows.flatMap((row) => {
          const next = fresh.get(row.id);
          if (next) return [next];
          if (this.publicationStatus(row)?.busy && covered(row)) {
            published++;
            return [];
          }
          return [row];
        }),
      );
      this.saveCache(context);
      this.updateThumbnails(generation, context);
      if (published)
        this.announcement.set(
          published === 1 ? 'Ein Entwurf wurde veröffentlicht.' : 'Entwürfe wurden veröffentlicht.',
        );
    } catch (error) {
      if (
        this.current(generation, context) &&
        error instanceof VintedListingStorageError &&
        error.code === 'forbidden'
      )
        this.store.revokeAccess();
      // Ein einzelner fehlgeschlagener Abruf ändert nichts; der nächste Durchlauf versucht es erneut.
    } finally {
      if (this.current(generation, context)) this.refreshRound.update((round) => round + 1);
    }
  }
  private current(generation: number, context: string): boolean {
    return (
      !this.destroyRef.destroyed && generation === this.generation && this.context() === context
    );
  }
  private currentDeletion(operation: { readonly scope: string }): boolean {
    return (
      !this.destroyRef.destroyed &&
      this.activeDelete === operation &&
      this.scope() === operation.scope
    );
  }
  private updateThumbnails(generation: number, context: string): void {
    const drafts = this.rows();
    const valid = this.images.cachedThumbnails(drafts);
    this.thumbnails.set(valid);
    const missing = drafts.filter((draft) => !valid.has(draft.id));
    if (missing.length) void this.loadThumbnails(missing, generation, context);
  }
  private async loadThumbnails(
    drafts: readonly VintedListingDraft[],
    generation: number,
    context: string,
  ): Promise<void> {
    try {
      const urls = await this.images.thumbnailUrls(drafts);
      if (!this.current(generation, context)) return;
      const covers = new Map(this.rows().map((row) => [row.id, row.images[0]?.storagePath]));
      this.thumbnails.update((current) => {
        const next = new Map(current);
        for (const draft of drafts) {
          const url = urls.get(draft.id);
          if (url && covers.has(draft.id) && covers.get(draft.id) === draft.images[0]?.storagePath)
            next.set(draft.id, url);
        }
        return next;
      });
    } catch {
      // Ohne Vorschaubild bleibt der gemeinsame Kleidungsplatzhalter sichtbar.
    }
  }
  private saveCache(context: string, scrollY?: number): void {
    this.workspaceCache.setListingDrafts(context, {
      rows: this.rows(),
      cursor: this.cursor(),
      pages: this.pages,
      viewMode: this.viewMode(),
      scrollY,
    });
  }
  private async load(context: string | null): Promise<void> {
    const generation = ++this.generation;
    const scope = this.scope();
    this.loaded.set(context);
    const cached = context ? this.workspaceCache.getListingDrafts(context) : null;
    this.pages = cached?.pages ?? 0;
    if (this.loadedScope !== scope) {
      this.loadedScope = scope;
      this.deletedIds.clear();
      this.activeDelete = null;
      this.deletingId.set(null);
    }
    this.actionError.set(null);
    this.announcement.set('');
    this.failure.set(null);
    this.moreError.set(null);
    this.loadingMore.set(false);
    if (cached && context) {
      const visibleRows = cached.rows.filter((row) => !this.deletedIds.has(row.id));
      this.rows.set(visibleRows);
      this.cursor.set(cached.cursor);
      this.updateThumbnails(generation, context);
      if (cached.viewMode) this.viewMode.set(cached.viewMode);
      const scrollY = cached.scrollY;
      if (scrollY)
        afterNextRender(
          () => {
            if (this.current(generation, context))
              window.scrollTo({ top: scrollY, behavior: 'instant' });
          },
          { injector: this.injector },
        );
    } else {
      this.rows.set([]);
      this.cursor.set(null);
      this.thumbnails.set(new Map());
    }
    const workspace = this.workspace.currentWorkspace();
    if (!context || !workspace) {
      this.fetching.set(false);
      return;
    }
    this.fetching.set(!cached);
    try {
      const previousPages = this.pages;
      let cursor: VintedListingDraftCursor | null = null;
      let pages = 0;
      const rows = new Map<string, VintedListingDraftOverview>();
      do {
        const page = await this.api.list(
          workspace.id,
          this.query(),
          cursor ?? undefined,
          this.draftConnectionId(),
        );
        if (
          !this.current(generation, context) ||
          this.loadingMore() ||
          this.pages !== previousPages
        )
          return;
        for (const row of page.items) rows.set(row.id, row);
        cursor = page.nextCursor;
        pages++;
      } while (cursor && pages < previousPages);
      this.pages = pages;
      this.rows.set([...rows.values()].filter((row) => !this.deletedIds.has(row.id)));
      this.cursor.set(cursor);
      this.saveCache(context);
      this.updateThumbnails(generation, context);
    } catch (error) {
      if (!this.current(generation, context)) return;
      if (error instanceof VintedListingStorageError && error.code === 'forbidden')
        this.store.revokeAccess();
      else if (!cached)
        this.failure.set(
          error instanceof Error ? error.message : 'Die Entwürfe konnten nicht geladen werden.',
        );
      else this.toast.error('Entwürfe konnten nicht aktualisiert werden.');
    } finally {
      if (this.current(generation, context)) this.fetching.set(false);
    }
  }
}
