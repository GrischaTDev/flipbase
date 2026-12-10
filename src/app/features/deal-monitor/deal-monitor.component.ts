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
  LucideArrowLeftRight,
  LucideBot,
  LucideDynamicIcon,
  LucideEdit2,
  LucideEyeOff,
  LucidePause,
  LucidePlay,
  LucidePlus,
  LucideTrash2,
} from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { LockedFeatureBadgeComponent } from '../../shared/components/locked-feature-badge/locked-feature-badge.component';
import { TableActionMenuComponent } from '../../shared/components/table-action-menu/table-action-menu.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../shared/components/notice-banner/notice-banner.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { UnsavedEntryPage } from '../../shared/guards/unsaved-entry.guard';
import {
  DealFeedSearchComponent,
  liveFilterStorageKey,
} from './components/deal-feed-search/deal-feed-search.component';
import { PersonalFeedEditorComponent } from './components/personal-feed-editor/personal-feed-editor.component';
import { PersonalFeed, PersonalFeedDraft, feedSizeLabels } from './models/deal-monitor.model';
import {
  DealMonitorService,
  FEED_PLAN_REQUIRED_MESSAGE,
  FeedPlanRequiredError,
} from './services/deal-monitor.service';

const SELECTED_FEED_STORAGE_PREFIX = 'flipbase:vinted-feed:selected:';
const VISIBLE_FEEDS_STORAGE_PREFIX = 'flipbase:vinted-feed:visible:';

/** Höchstens so viele Feeds stehen nebeneinander; weitere werden getauscht. */
export const MAX_VISIBLE_FEEDS = 3;
/** Ab diesen Breiten passen zwei bzw. drei Feeds nebeneinander, darunter einer. */
const TWO_FEEDS_QUERY = '(min-width: 768px)';
const THREE_FEEDS_QUERY = '(min-width: 1200px)';

@Component({
  selector: 'app-deal-monitor',
  imports: [
    BadgeComponent,
    ButtonComponent,
    DealFeedSearchComponent,
    LucideDynamicIcon,
    LockedFeatureBadgeComponent,
    ModalShellComponent,
    NoticeBannerComponent,
    PageHeaderComponent,
    PersonalFeedEditorComponent,
    TableActionMenuComponent,
  ],
  templateUrl: './deal-monitor.component.html',
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DealMonitorComponent implements UnsavedEntryPage {
  private readonly api = inject(DealMonitorService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly workspace = inject(WorkspaceService).currentWorkspace;
  private readonly currentUser = inject(AuthService).currentUser;
  private readonly layout = inject(PageLayoutService);
  private readonly editor = viewChild(PersonalFeedEditorComponent);
  readonly workspaceId = computed(() => (this.currentUser() && this.workspace()?.id) || null);
  readonly icons = {
    feed: LucideBot,
    add: LucidePlus,
    edit: LucideEdit2,
    start: LucidePlay,
    stop: LucidePause,
    delete: LucideTrash2,
    swap: LucideArrowLeftRight,
    hide: LucideEyeOff,
  };
  readonly feeds = signal<PersonalFeed[]>([]);
  readonly knownCategories = signal<ReadonlyMap<number, string> | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly selectedFeed = computed(() => this.feeds().find(({ id }) => id === this.selectedId()));
  readonly activeFeeds = computed(() => this.feeds().filter(({ is_active }) => is_active));
  /** Wie viele Feeds die aktuelle Bildschirmbreite nebeneinander erlaubt (1–3). */
  readonly slotCount = signal(this.measureSlotCount());
  /** Vom Nutzer gewählte Feeds der Ansicht, in Spaltenreihenfolge. */
  readonly visibleIds = signal<string[]>([]);
  readonly shownFeeds = computed(() => {
    const byId = new Map(this.feeds().map((feed) => [feed.id, feed]));
    const shown = this.visibleIds()
      .map((id) => byId.get(id))
      .filter((feed): feed is PersonalFeed => feed !== undefined)
      .slice(0, this.slotCount());
    const first = this.feeds()[0];
    return shown.length === 0 && first ? [first] : shown;
  });
  readonly hiddenFeeds = computed(() => {
    const shown = new Set(this.shownFeeds().map(({ id }) => id));
    return this.feeds().filter(({ id }) => !shown.has(id));
  });
  readonly showColumns = computed(() => this.shownFeeds().length > 1);
  readonly compactFeeds = computed(() => this.showColumns() || this.slotCount() === 1);
  readonly canSwapFeeds = computed(
    () => this.slotCount() > 1 && (this.hiddenFeeds().length > 0 || this.showColumns()),
  );
  readonly gridColumns = computed(
    () =>
      ({ 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' })[
        Math.min(Math.max(this.shownFeeds().length, 1), MAX_VISIBLE_FEEDS) as 1 | 2 | 3
      ],
  );
  /** Feed, der angezeigt werden soll, obwohl alle Spalten belegt sind. */
  readonly replacementCandidate = signal<PersonalFeed | null>(null);
  readonly loadingFeeds = signal(false);
  readonly planRequired = signal(false);
  readonly planRequiredMessage = FEED_PLAN_REQUIRED_MESSAGE;
  readonly editorOpen = signal(false);
  readonly editing = signal<PersonalFeed | null>(null);
  readonly pending = signal<'save' | 'toggle' | 'delete' | null>(null);
  readonly pendingFeedId = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly editorError = signal<string | null>(null);
  readonly message = signal('');
  private listGeneration = 0;
  private workspaceGeneration = 0;

  constructor() {
    this.layout.setViewportLocked?.(true);
    this.destroyRef.onDestroy(() => this.layout.setViewportLocked?.(false));
    this.watchSlotCount();
    effect(() => {
      const workspaceId = this.workspaceId();
      const user = this.currentUser()?.id;
      untracked(() => {
        this.workspaceGeneration++;
        this.listGeneration++;
        this.feeds.set([]);
        this.selectedId.set(null);
        this.visibleIds.set([]);
        this.replacementCandidate.set(null);
        this.loadingFeeds.set(false);
        this.planRequired.set(false);
        this.editorOpen.set(false);
        this.editing.set(null);
        this.pending.set(null);
        this.pendingFeedId.set(null);
        this.error.set(null);
        this.editorError.set(null);
        this.message.set('');
        if (user && workspaceId) {
          void this.loadFeeds(workspaceId, this.readStoredFeedId(workspaceId));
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

  /** Klick in der Feed-Leiste: Feed anzeigen, bei voller Ansicht nach dem Tauschpartner fragen. */
  selectFeed(feed: PersonalFeed): void {
    this.replacementCandidate.set(null);
    this.focusFeed(feed.id);
    if (this.isShown(feed)) return;
    const shown = this.shownFeeds().map(({ id }) => id);
    if (this.slotCount() === 1) {
      // Auf dem Handy wechselt die Leiste den einen Feed; die Desktop-Auswahl bleibt dahinter erhalten.
      this.setVisibleIds([feed.id, ...this.visibleIds()]);
    } else if (shown.length < this.slotCount()) {
      this.setVisibleIds([...shown, feed.id]);
    } else {
      this.replacementCandidate.set(feed);
    }
  }

  /** Ersetzt `current` in der Ansicht an derselben Stelle durch `next`. */
  replaceFeed(current: PersonalFeed, next: PersonalFeed): void {
    this.replacementCandidate.set(null);
    const shown = this.shownFeeds().map(({ id }) => id);
    this.setVisibleIds(shown.map((id) => (id === current.id ? next.id : id)));
    this.focusFeed(next.id);
  }

  /** Nimmt einen Feed aus der Ansicht; er läuft unverändert weiter. */
  hideFeed(feed: PersonalFeed): void {
    const shown = this.shownFeeds().map(({ id }) => id);
    if (shown.length <= 1) return;
    this.replacementCandidate.set(null);
    this.setVisibleIds(shown.filter((id) => id !== feed.id));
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

  async loadFeeds(workspaceId = this.workspaceId(), selectId = this.selectedId()): Promise<void> {
    if (!workspaceId) return;
    const generation = ++this.listGeneration;
    this.loadingFeeds.set(true);
    this.error.set(null);
    try {
      const rows = await this.api.personalFeeds(workspaceId);
      if (this.destroyRef.destroyed || generation !== this.listGeneration) return;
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
      !(await this.confirm.frage({
        titel: 'Änderungen verwerfen?',
        text: 'Deine ungespeicherten Änderungen gehen verloren.',
        bestaetigenText: 'Verwerfen',
        abbrechenText: 'Weiter bearbeiten',
        keepEditingPrimary: true,
        gefahr: true,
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
    this.message.set('');
    try {
      const id = await this.api.save(workspaceId, draft);
      if (!this.isCurrent(generation)) return;
      this.editorOpen.set(false);
      await this.loadFeeds(workspaceId, id);
      if (this.isCurrent(generation)) this.bringIntoView(id);
      if (this.isCurrent(generation) && !this.error()) this.message.set('Feed gespeichert.');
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
    this.message.set('');
    try {
      await this.api.setActive(workspaceId, feed.id, active);
      if (!this.isCurrent(generation)) return;
      if (!active)
        this.feeds.update((rows) =>
          rows.map((row) => (row.id === feed.id ? { ...row, is_active: false } : row)),
        );
      await this.loadFeeds(workspaceId, feed.id);
      if (this.isCurrent(generation) && !this.error())
        this.message.set(active ? 'Feed gestartet.' : 'Feed gestoppt.');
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
    const confirmed = await this.confirm.frage({
      titel: 'Feed löschen?',
      text: `„${feed.title}“ wird gelöscht. Deine Favoriten bleiben erhalten.`,
      bestaetigenText: 'Feed löschen',
      abbrechenText: 'Abbrechen',
      gefahr: true,
    });
    if (!confirmed || !this.isCurrent(generation) || this.isSaving()) return;
    this.pending.set('delete');
    this.pendingFeedId.set(feed.id);
    this.error.set(null);
    this.message.set('');
    try {
      await this.api.delete(workspaceId, feed.id);
      if (!this.isCurrent(generation)) return;
      this.clearStoredLiveFilters(workspaceId, feed.id);
      this.feeds.update((rows) => rows.filter(({ id }) => id !== feed.id));
      this.visibleIds.update((ids) => ids.filter((id) => id !== feed.id));
      await this.loadFeeds(workspaceId);
      if (this.isCurrent(generation) && !this.error()) this.message.set('Feed gelöscht.');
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
      const categories = await this.api.categories();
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

  /** Ein neu gespeicherter Feed erscheint sofort, notfalls statt des letzten Feeds der Ansicht. */
  private bringIntoView(feedId: string): void {
    if (!this.feeds().some(({ id }) => id === feedId)) return;
    const shown = this.shownFeeds().map(({ id }) => id);
    if (shown.includes(feedId)) return;
    if (this.slotCount() === 1) this.setVisibleIds([feedId, ...this.visibleIds()]);
    else if (shown.length < this.slotCount()) this.setVisibleIds([...shown, feedId]);
    else this.setVisibleIds([...shown.slice(0, -1), feedId]);
  }

  private setVisibleIds(ids: string[]): void {
    const unique = [...new Set(ids)].slice(0, MAX_VISIBLE_FEEDS);
    this.visibleIds.set(unique);
    const workspaceId = this.workspaceId();
    if (!workspaceId) return;
    try {
      this.document.defaultView?.localStorage.setItem(
        VISIBLE_FEEDS_STORAGE_PREFIX + workspaceId,
        JSON.stringify(unique),
      );
    } catch {
      // Ohne Browserspeicher gilt die Ansicht nur für die laufende Sitzung.
    }
  }

  /** Übernimmt die gespeicherte Ansicht; ohne sie stehen die ersten Feeds nebeneinander. */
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
    const stored = this.readStoredVisibleIds(workspaceId).filter((id) => known.has(id));
    if (stored.length) {
      this.visibleIds.set(stored.slice(0, MAX_VISIBLE_FEEDS));
      return;
    }
    const ordered = preferredId
      ? [preferredId, ...rows.map(({ id }) => id).filter((id) => id !== preferredId)]
      : rows.map(({ id }) => id);
    this.visibleIds.set(ordered.slice(0, MAX_VISIBLE_FEEDS));
  }

  private readStoredVisibleIds(workspaceId: string): string[] {
    try {
      const raw = this.document.defaultView?.localStorage.getItem(
        VISIBLE_FEEDS_STORAGE_PREFIX + workspaceId,
      );
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : [];
    } catch {
      return [];
    }
  }

  private measureSlotCount(): number {
    const view = this.document.defaultView;
    if (typeof view?.matchMedia !== 'function') return MAX_VISIBLE_FEEDS;
    if (view.matchMedia(THREE_FEEDS_QUERY).matches) return 3;
    return view.matchMedia(TWO_FEEDS_QUERY).matches ? 2 : 1;
  }

  private watchSlotCount(): void {
    const view = this.document.defaultView;
    if (typeof view?.matchMedia !== 'function') return;
    const update = () => this.slotCount.set(this.measureSlotCount());
    for (const query of [TWO_FEEDS_QUERY, THREE_FEEDS_QUERY]) {
      const list = view.matchMedia(query);
      list.addEventListener?.('change', update);
      this.destroyRef.onDestroy(() => list.removeEventListener?.('change', update));
    }
  }

  private readStoredFeedId(workspaceId: string): string | null {
    try {
      return (
        this.document.defaultView?.localStorage.getItem(
          SELECTED_FEED_STORAGE_PREFIX + workspaceId,
        ) ?? null
      );
    } catch {
      return null;
    }
  }

  private storeSelectedFeedId(workspaceId: string, feedId: string): void {
    try {
      this.document.defaultView?.localStorage.setItem(
        SELECTED_FEED_STORAGE_PREFIX + workspaceId,
        feedId,
      );
    } catch {
      // Ohne Browserspeicher gilt die Auswahl nur für die laufende Sitzung.
    }
  }

  private clearStoredLiveFilters(workspaceId: string, feedId: string): void {
    try {
      this.document.defaultView?.localStorage.removeItem(liveFilterStorageKey(workspaceId, feedId));
    } catch {
      // Ignorieren, falls kein Browserspeicher verfügbar ist.
    }
  }

  private isCurrent(generation: number): boolean {
    return !this.destroyRef.destroyed && generation === this.workspaceGeneration;
  }
}
