import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  LucideBot,
  LucideCheck,
  LucideColumns3,
  LucideDynamicIcon,
  LucideEdit2,
  LucideLayoutGrid,
  LucideLayoutList,
  LucideMaximize2,
  LucideMoreHorizontal,
  LucidePause,
  LucidePlay,
  LucidePlus,
  LucideSquare,
  LucideTrash2,
} from '@lucide/angular';
import type { VintedCategory } from '../../core/models/vinted-category.model';
import { NgTemplateOutlet } from '@angular/common';
import { ToastService } from '../../shared/components/toast/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { LockedFeatureBadgeComponent } from '../../shared/components/locked-feature-badge/locked-feature-badge.component';
import { TableActionMenuComponent } from '../../shared/components/table-action-menu/table-action-menu.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../shared/components/notice-banner/notice-banner.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../shared/components/segmented-choice/segmented-choice.component';
import { UnsavedEntryPage } from '../../core/guards/unsaved-entry.guard';
import { DealFeedSearchComponent } from './components/deal-feed-search/deal-feed-search.component';
import { DealBuyerSelection } from './services/deal-buyer-selection';
import { PersonalFeedEditorComponent } from './components/personal-feed-editor/personal-feed-editor.component';
import {
  PersonalFeed,
  PersonalFeedDraft,
  feedAudienceLabel,
  feedSizeLabels,
} from './models/deal-monitor.model';
import {
  DealMonitorService,
  FEED_PLAN_REQUIRED_MESSAGE,
  FeedPlanRequiredError,
} from './services/deal-monitor.service';
import { feedPreparedReadKeys, type PersonalFeedAnswer } from './services/feed-prepared-reads';
import {
  MULTI_VIEW_QUERY,
  canShowSeveralFeeds,
  feedCardStyleStorageKey,
  feedViewModeStorageKey,
  initialVisibleFeedIds,
  liveFilterStorageKey,
  readStoredCardStyle,
  readStoredFeedId,
  readStoredViewMode,
  selectedFeedStorageKey,
  visibleFeedsStorageKey,
  type FeedCardStyle,
  type FeedViewMode,
} from './utils/feed-view';

@Component({
  selector: 'app-deal-monitor',
  providers: [DealBuyerSelection],
  imports: [
    NgTemplateOutlet,
    BadgeComponent,
    ButtonComponent,
    CustomSelectComponent,
    DealFeedSearchComponent,
    LucideDynamicIcon,
    LockedFeatureBadgeComponent,
    ModalShellComponent,
    NoticeBannerComponent,
    PageHeaderComponent,
    PersonalFeedEditorComponent,
    SegmentedChoiceComponent,
    TableActionMenuComponent,
  ],
  templateUrl: './deal-monitor.component.html',
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DealMonitorComponent implements UnsavedEntryPage {
  readonly buyer = inject(DealBuyerSelection);
  private readonly api = inject(DealMonitorService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly workspace = inject(WorkspaceService).currentWorkspace;
  private readonly currentUser = inject(AuthService).currentUser;
  private readonly userId = computed(() => this.currentUser()?.id);
  private readonly layout = inject(PageLayoutService);
  private readonly editor = viewChild(PersonalFeedEditorComponent);
  readonly workspaceId = computed(() => (this.userId() && this.workspace()?.id) || null);
  readonly icons = {
    feed: LucideBot,
    add: LucidePlus,
    edit: LucideEdit2,
    start: LucidePlay,
    stop: LucidePause,
    delete: LucideTrash2,
    focus: LucideMaximize2,
    focusMode: LucideSquare,
    multiMode: LucideColumns3,
    photoCards: LucideLayoutGrid,
    listCards: LucideLayoutList,
    more: LucideMoreHorizontal,
    check: LucideCheck,
  };
  readonly feeds = signal<PersonalFeed[]>([]);
  readonly knownCategories = signal<ReadonlyMap<number, string> | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly selectedFeed = computed(
    () => this.feeds().find(({ id }) => id === this.selectedId()) ?? this.feeds()[0],
  );
  readonly activeFeeds = computed(() => this.feeds().filter(({ is_active }) => is_active));
  /** Ob die Bildschirmbreite mehrere Feeds nebeneinander zulässt (ab 768px). */
  readonly canMultiView = signal(canShowSeveralFeeds(this.document.defaultView));
  /** Gewählter Ansichtsmodus auf Desktop (`focus` oder `multi`). */
  readonly viewMode = signal<FeedViewMode>('multi');
  /** Gewählter Kartenstil (`photo` für Photo-Hero-Karten oder `list` für kompakte Streifen). */
  readonly cardStyle = signal<FeedCardStyle>('photo');
  /** Merkt sich einen 1-Klick-Sprung aus „Nebeneinander“ in den Fokus für die schnelle Rückkehr. */
  readonly cameFromMulti = signal(false);
  /** Im Nebeneinander-Modus eingeblendete Feeds in Spaltenreihenfolge (ohne künstliche Obergrenze). */
  readonly visibleIds = signal<string[]>([]);
  readonly effectiveViewMode = computed<FeedViewMode>(() =>
    this.canMultiView() && this.feeds().length > 1 ? this.viewMode() : 'focus',
  );
  readonly viewModeOptions = computed<readonly SegmentedChoiceOption<FeedViewMode>[]>(() => [
    { value: 'focus', label: 'Fokus', icon: this.icons.focusMode },
    {
      value: 'multi',
      label: 'Nebeneinander',
      icon: this.icons.multiMode,
      count: this.multiVisibleFeeds().length,
    },
  ]);
  readonly cardStyleOptions: readonly SegmentedChoiceOption<FeedCardStyle>[] = [
    { value: 'photo', label: 'Foto-Karten', icon: this.icons.photoCards },
    { value: 'list', label: 'Kompakte Liste', icon: this.icons.listCards },
  ];
  readonly multiVisibleFeeds = computed(() => {
    const byId = new Map(this.feeds().map((feed) => [feed.id, feed]));
    const shown = this.visibleIds()
      .map((id) => byId.get(id))
      .filter((feed): feed is PersonalFeed => feed !== undefined);
    const first = this.feeds()[0];
    return shown.length === 0 && first ? [first] : shown;
  });
  readonly shownFeeds = computed(() => {
    if (this.effectiveViewMode() === 'focus') {
      const focused = this.selectedFeed();
      return focused ? [focused] : [];
    }
    return this.multiVisibleFeeds();
  });
  readonly showColumns = computed(() => this.shownFeeds().length > 1);
  readonly compactFeeds = computed(() => this.showColumns() || !this.canMultiView());
  readonly gridTemplateColumns = computed(() => {
    const count = this.shownFeeds().length;
    if (this.effectiveViewMode() === 'focus' || count <= 1) return 'minmax(0, 1fr)';
    return `repeat(${count}, minmax(18.5rem, 1fr))`;
  });
  readonly mobileFeedOptions = computed(() =>
    this.feeds().map((feed) => ({
      value: feed.id,
      label: feed.is_active ? feed.title : `${feed.title} (Pausiert)`,
    })),
  );
  readonly loadingFeeds = signal(false);
  readonly planRequired = signal(false);
  readonly planRequiredMessage = FEED_PLAN_REQUIRED_MESSAGE;
  readonly editorOpen = signal(false);
  readonly editing = signal<PersonalFeed | null>(null);
  readonly pending = signal<'save' | 'toggle' | 'delete' | null>(null);
  readonly pendingFeedId = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly editorError = signal<string | null>(null);
  private readonly toast = inject(ToastService);
  private listGeneration = 0;
  private workspaceGeneration = 0;

  constructor() {
    this.layout.setViewportLocked?.(true);
    this.layout.setForceFullWidth?.(true);
    this.destroyRef.onDestroy(() => {
      this.layout.setViewportLocked?.(false);
      this.layout.setForceFullWidth?.(false);
    });
    this.watchMultiView();
    effect(() => {
      const workspaceId = this.workspaceId();
      const user = this.userId();
      untracked(() => {
        this.workspaceGeneration++;
        this.listGeneration++;
        this.feeds.set([]);
        this.selectedId.set(null);
        this.visibleIds.set([]);
        this.cameFromMulti.set(false);
        this.loadingFeeds.set(false);
        this.planRequired.set(false);
        this.editorOpen.set(false);
        this.editing.set(null);
        this.pending.set(null);
        this.pendingFeedId.set(null);
        this.error.set(null);
        this.editorError.set(null);

        if (user && workspaceId) {
          const view = this.document.defaultView;
          this.viewMode.set(readStoredViewMode(view, workspaceId));
          this.cardStyle.set(readStoredCardStyle(view, workspaceId));
          void this.loadFeeds(workspaceId, readStoredFeedId(view, workspaceId), true);
          void this.loadCategoryIndex();
        }
      });
    });
  }

  hasUnsavedChanges(): boolean {
    return this.editor()?.hasChanges() ?? false;
  }

  isSaving(): boolean {
    return this.pending() !== null;
  }

  isShown(feed: PersonalFeed): boolean {
    return this.shownFeeds().some(({ id }) => id === feed.id);
  }

  setViewMode(mode: FeedViewMode): void {
    if (!this.canMultiView() && mode === 'multi') return;
    this.cameFromMulti.set(false);
    this.viewMode.set(mode);
    const workspaceId = this.workspaceId();
    if (workspaceId) this.storeViewMode(workspaceId, mode);
  }

  setCardStyle(style: FeedCardStyle): void {
    this.cardStyle.set(style);
    const workspaceId = this.workspaceId();
    if (workspaceId) this.storeCardStyle(workspaceId, style);
  }

  /** Klick auf einen Feed-Chip oben: im Fokus direkt wechseln, in Nebeneinander ein-/ausblenden. */
  selectFeed(feed: PersonalFeed): void {
    this.focusFeed(feed.id);
    if (this.effectiveViewMode() === 'focus') return;
    const shown = this.multiVisibleFeeds().map(({ id }) => id);
    if (shown.includes(feed.id)) {
      if (shown.length <= 1) {
        this.toast.info('Mindestens ein Feed bleibt sichtbar.');
        return;
      }
      this.setVisibleIds(shown.filter((id) => id !== feed.id));
      this.toast.info(`„${feed.title}“ ausgeblendet – der Feed läuft unverändert weiter.`);
    } else {
      this.setVisibleIds([...shown, feed.id]);
    }
  }

  /** Mobile Select-Box wechselt direkt auf den gewählten Feed. */
  selectMobileFeed(feedId: string | null): void {
    if (!feedId || !this.feeds().some(({ id }) => id === feedId)) return;
    this.focusFeed(feedId);
  }

  /** Mit 1 Klick aus der Nebeneinander-Ansicht einen Feed einzeln groß ansehen. */
  quickFocus(feed: PersonalFeed): void {
    this.focusFeed(feed.id);
    this.cameFromMulti.set(
      this.effectiveViewMode() === 'multi' && this.multiVisibleFeeds().length > 1,
    );
    this.viewMode.set('focus');
    const workspaceId = this.workspaceId();
    if (workspaceId) this.storeViewMode(workspaceId, 'focus');
  }

  /** Kehrt nach einem 1-Klick-Fokus wieder zu den zuvor offenen Spalten zurück. */
  returnToMulti(): void {
    if (!this.canMultiView()) return;
    this.cameFromMulti.set(false);
    this.viewMode.set('multi');
    const workspaceId = this.workspaceId();
    if (workspaceId) this.storeViewMode(workspaceId, 'multi');
  }

  hasOutdatedCategory(feed: PersonalFeed): boolean {
    const categories = this.knownCategories();
    return feed.catalog_id !== null && categories !== null && !categories.has(feed.catalog_id);
  }

  feedBadges(feed: PersonalFeed): string[] {
    const badges: string[] = [];
    const categoryPath =
      feed.catalog_id !== null ? this.knownCategories()?.get(feed.catalog_id) : undefined;
    if (categoryPath) badges.push(categoryPath);
    const audience = feedAudienceLabel(feed.audience);
    if (audience) badges.push(audience);
    if (feed.brand) badges.push(feed.brand);
    if (feed.search_text) badges.push(`„${feed.search_text}“`);
    if (feed.sizes.length) badges.push(feedSizeLabels(feed.sizes));
    if (feed.condition) badges.push(feed.condition);
    if (feed.price_from !== null && feed.price_to !== null) {
      badges.push(`${feed.price_from}–${feed.price_to} €`);
    } else if (feed.price_from !== null) {
      badges.push(`ab ${feed.price_from} €`);
    } else if (feed.price_to !== null) {
      badges.push(`bis ${feed.price_to} €`);
    }
    return badges;
  }

  async loadFeeds(
    workspaceId = this.workspaceId(),
    selectId = this.selectedId(),
    opening = false,
  ): Promise<void> {
    if (!workspaceId) return;
    const generation = ++this.listGeneration;
    this.loadingFeeds.set(true);
    this.error.set(null);
    try {
      const key = feedPreparedReadKeys.feeds(workspaceId);
      const read = (): Promise<PersonalFeedAnswer> => this.api.personalFeeds(workspaceId);
      // Nur beim Öffnen gilt der vorbereitete Stand; nach Änderungen wird immer neu gelesen.
      const rows = opening
        ? (this.preparedReads.take<PersonalFeedAnswer>(key)?.value ??
          (await this.preparedReads.read(key, read)))
        : await read();
      if (this.destroyRef.destroyed || generation !== this.listGeneration) return;
      if (rows instanceof FeedPlanRequiredError) throw rows;
      this.planRequired.set(false);
      this.feeds.set(rows);
      const nextId = rows.some(({ id }) => id === selectId) ? selectId : (rows[0]?.id ?? null);
      this.selectedId.set(nextId);
      if (nextId) this.storeSelectedFeedId(workspaceId, nextId);
      this.restoreVisibleIds(workspaceId, rows, nextId);
    } catch (error) {
      if (generation === this.listGeneration && !this.destroyRef.destroyed) {
        if (error instanceof FeedPlanRequiredError) {
          this.planRequired.set(true);
          this.feeds.set([]);
        } else this.error.set('Deine Feeds konnten nicht geladen werden.');
      }
    } finally {
      if (generation === this.listGeneration && !this.destroyRef.destroyed)
        this.loadingFeeds.set(false);
    }
  }

  openEditor(feed: PersonalFeed | null = null): void {
    if (this.planRequired()) return;
    this.editing.set(feed);
    this.editorError.set(null);
    this.editorOpen.set(true);
  }

  async closeEditor(): Promise<void> {
    if (this.isSaving()) return;
    const generation = this.workspaceGeneration;
    if (
      this.hasUnsavedChanges() &&
      !(await this.confirm.ask({
        title: 'Änderungen verwerfen?',
        text: 'Deine ungespeicherten Änderungen gehen verloren.',
        confirmLabel: 'Verwerfen',
        cancelLabel: 'Weiter bearbeiten',
        keepEditingPrimary: true,
        destructive: true,
      }))
    )
      return;
    if (this.isCurrent(generation)) this.editorOpen.set(false);
  }

  async save(draft: PersonalFeedDraft): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || this.isSaving()) return;
    const generation = this.workspaceGeneration;
    this.pending.set('save');
    this.editorError.set(null);

    try {
      const id = await this.api.save(workspaceId, draft);
      if (!this.isCurrent(generation)) return;
      this.editorOpen.set(false);
      await this.loadFeeds(workspaceId, id);
      if (this.isCurrent(generation)) this.bringIntoView(id);
      if (this.isCurrent(generation) && !this.error()) this.toast.success('Feed gespeichert.');
    } catch (error) {
      if (this.isCurrent(generation))
        this.editorError.set(error instanceof Error ? error.message : 'Speichern fehlgeschlagen.');
    } finally {
      if (this.isCurrent(generation)) this.pending.set(null);
    }
  }

  async toggle(feed: PersonalFeed): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || this.isSaving()) return;
    const generation = this.workspaceGeneration;
    const active = !feed.is_active;
    this.pending.set('toggle');
    this.pendingFeedId.set(feed.id);
    this.error.set(null);

    try {
      await this.api.setActive(workspaceId, feed.id, active);
      if (!this.isCurrent(generation)) return;
      if (!active)
        this.feeds.update((rows) =>
          rows.map((row) => (row.id === feed.id ? { ...row, is_active: false } : row)),
        );
      await this.loadFeeds(workspaceId, feed.id);
      if (this.isCurrent(generation) && !this.error())
        this.toast.success(active ? 'Feed gestartet.' : 'Feed gestoppt.');
    } catch (error) {
      if (this.isCurrent(generation))
        this.error.set(
          error instanceof Error ? error.message : 'Feed konnte nicht umgeschaltet werden.',
        );
    } finally {
      if (this.isCurrent(generation)) {
        this.pending.set(null);
        this.pendingFeedId.set(null);
      }
    }
  }

  async remove(feed: PersonalFeed): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || this.isSaving()) return;
    const generation = this.workspaceGeneration;
    const confirmed = await this.confirm.ask({
      title: 'Feed löschen?',
      text: `„${feed.title}“ wird dauerhaft gelöscht. Deine Favoriten bleiben erhalten.`,
      confirmLabel: 'Feed löschen',
      cancelLabel: 'Abbrechen',
      destructive: true,
    });
    if (!confirmed || !this.isCurrent(generation) || this.isSaving()) return;
    this.pending.set('delete');
    this.pendingFeedId.set(feed.id);
    this.error.set(null);

    try {
      await this.api.delete(workspaceId, feed.id);
      if (!this.isCurrent(generation)) return;
      this.clearStoredLiveFilters(workspaceId, feed.id);
      this.feeds.update((rows) => rows.filter(({ id }) => id !== feed.id));
      this.visibleIds.update((ids) => ids.filter((id) => id !== feed.id));
      await this.loadFeeds(workspaceId);
      if (this.isCurrent(generation) && !this.error()) this.toast.success('Feed gelöscht.');
    } catch (error) {
      if (this.isCurrent(generation))
        this.error.set(error instanceof Error ? error.message : 'Löschen fehlgeschlagen.');
    } finally {
      if (this.isCurrent(generation)) {
        this.pending.set(null);
        this.pendingFeedId.set(null);
      }
    }
  }

  private async loadCategoryIndex(): Promise<void> {
    if (this.knownCategories() !== null || typeof this.api.categories !== 'function') return;
    try {
      const key = feedPreparedReadKeys.categories();
      const categories =
        this.preparedReads.take<VintedCategory[]>(key)?.value ??
        (await this.preparedReads.read(key, () => this.api.categories()));
      if (this.destroyRef.destroyed || !categories.length) return;
      this.knownCategories.set(new Map(categories.map((entry) => [entry.id, entry.path])));
    } catch {
      // Katalog-Hinweis ist optional; der Feed bleibt ohne ihn normal nutzbar.
    }
  }

  private focusFeed(feedId: string): void {
    this.selectedId.set(feedId);
    const workspaceId = this.workspaceId();
    if (workspaceId) this.storeSelectedFeedId(workspaceId, feedId);
  }

  /** Ein neu gespeicherter Feed erscheint sofort in der aktuellen Ansicht. */
  private bringIntoView(feedId: string): void {
    if (!this.feeds().some(({ id }) => id === feedId)) return;
    this.focusFeed(feedId);
    if (this.effectiveViewMode() === 'focus') return;
    const shown = this.multiVisibleFeeds().map(({ id }) => id);
    if (!shown.includes(feedId)) this.setVisibleIds([...shown, feedId]);
  }

  private setVisibleIds(ids: string[]): void {
    const unique = [...new Set(ids)];
    this.visibleIds.set(unique);
    const workspaceId = this.workspaceId();
    if (!workspaceId) return;
    try {
      this.document.defaultView?.localStorage.setItem(
        visibleFeedsStorageKey(workspaceId),
        JSON.stringify(unique),
      );
    } catch {
      // Ohne Browserspeicher gilt die Ansicht nur für die laufende Sitzung.
    }
  }

  /** Übernimmt die gespeicherte Ansicht; ohne sie stehen zunächst bis zu drei Feeds nebeneinander. */
  private restoreVisibleIds(
    workspaceId: string,
    rows: readonly PersonalFeed[],
    preferredId: string | null,
  ): void {
    const known = new Set(rows.map(({ id }) => id));
    const current = this.visibleIds().filter((id) => known.has(id));
    if (current.length) {
      this.visibleIds.set(current);
      return;
    }
    this.visibleIds.set(
      initialVisibleFeedIds(this.document.defaultView, workspaceId, rows, preferredId),
    );
  }

  private storeViewMode(workspaceId: string, mode: FeedViewMode): void {
    try {
      this.document.defaultView?.localStorage.setItem(feedViewModeStorageKey(workspaceId), mode);
    } catch {
      // Ohne Browserspeicher gilt die Auswahl für die laufende Sitzung.
    }
  }

  private storeCardStyle(workspaceId: string, style: FeedCardStyle): void {
    try {
      this.document.defaultView?.localStorage.setItem(feedCardStyleStorageKey(workspaceId), style);
    } catch {
      // Ohne Browserspeicher gilt die Auswahl für die laufende Sitzung.
    }
  }

  private watchMultiView(): void {
    const matchMedia = this.document.defaultView?.matchMedia;
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia(MULTI_VIEW_QUERY);
    const update = () => {
      const allowed = query.matches;
      this.canMultiView.set(allowed);
      if (!allowed) this.cameFromMulti.set(false);
    };
    query.addEventListener?.('change', update);
    this.destroyRef.onDestroy(() => query.removeEventListener?.('change', update));
  }

  private isCurrent(generation: number): boolean {
    return !this.destroyRef.destroyed && generation === this.workspaceGeneration;
  }

  private storeSelectedFeedId(workspaceId: string, feedId: string): void {
    try {
      this.document.defaultView?.localStorage.setItem(selectedFeedStorageKey(workspaceId), feedId);
    } catch {
      // Ohne Browserspeicher gilt die Auswahl für die laufende Sitzung.
    }
  }

  private clearStoredLiveFilters(workspaceId: string, feedId: string): void {
    try {
      this.document.defaultView?.localStorage.removeItem(liveFilterStorageKey(workspaceId, feedId));
    } catch {
      // Ohne Browserspeicher bleibt kein lokaler Filter zurück.
    }
  }
}
