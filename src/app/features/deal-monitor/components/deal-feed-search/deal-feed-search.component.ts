import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  LucideDynamicIcon,
  LucideEdit2,
  LucideLoader2,
  LucideRadio,
  LucideRotateCcw,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { AttributePickerComponent } from '../../../../shared/components/attribute-picker/attribute-picker.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../../shared/components/custom-search-input/custom-search-input.component';
import { FormFieldComponent } from '../../../../shared/components/form-field/form-field.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import {
  DealSelection,
  FeedPage,
  LiveFeedFilter,
  PersonalFeed,
  availableLiveSizes,
  effectiveFeedPriceBounds,
  feedSizeLabels,
  feedSizeValues,
  filterLiveFeedItems,
  recentFeedItems,
} from '../../models/deal-monitor.model';
import { DealFavoritesService } from '../../services/deal-favorites.service';
import { DealFeedState } from '../../services/deal-feed-state';
import { DealFeedUpdatesService } from '../../services/deal-feed-updates.service';
import { DealMonitorService } from '../../services/deal-monitor.service';
import { FeedClockService } from '../../services/feed-clock.service';
import { feedPreparedReadKeys } from '../../services/feed-prepared-reads';
import { discoveryAge } from '../../utils/discovery-date';
import {
  buildFeedRequest,
  liveFilterStorageKey,
  normalizeFeedPrice,
  readStoredLiveFilter,
  type FeedCardStyle,
} from '../../utils/feed-view';
import { DealCardComponent } from '../deal-card/deal-card.component';
import { DealDetailModalComponent } from '../deal-detail-modal/deal-detail-modal.component';

const RECONCILE_INTERVAL_MS = 15_000;
const LIVE_QUERY_DEBOUNCE_MS = 250;
@Component({
  selector: 'app-deal-feed-search',
  imports: [
    AttributePickerComponent,
    ButtonComponent,
    CustomSearchInputComponent,
    DealCardComponent,
    DealDetailModalComponent,
    FormFieldComponent,
    LucideDynamicIcon,
    ModalShellComponent,
    NgTemplateOutlet,
    NumberInputComponent,
    ReactiveFormsModule,
  ],
  templateUrl: './deal-feed-search.component.html',
  host: { class: '@container flex min-h-0 min-w-0 flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DealFeedSearchComponent {
  readonly workspaceId = input.required<string>();
  readonly feed = input.required<PersonalFeed>();
  readonly compact = input(false);
  readonly mobile = input(false);
  readonly cardStyle = input<FeedCardStyle>('photo');
  readonly editFeed = output<void>();
  private readonly feedId = computed(() => this.feed().id);
  private readonly startedAt = computed(() => this.feed().started_at);
  private readonly active = computed(() => this.feed().is_active);
  private readonly api = inject(DealMonitorService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly updates = inject(DealFeedUpdatesService);
  private readonly document = inject(DOCUMENT);
  private readonly clock = inject(FeedClockService);
  readonly favorites = inject(DealFavoritesService);
  readonly state = new DealFeedState((request) =>
    this.preparedReads.read(feedPreparedReadKeys.page(request), () => this.api.feed(request)),
  );
  readonly selectedDeal = signal<DealSelection | null>(null);
  readonly icons = {
    edit: LucideEdit2,
    filter: LucideSlidersHorizontal,
    live: LucideRadio,
    loading: LucideLoader2,
    reset: LucideRotateCcw,
  };

  readonly liveQuery = signal('');
  readonly sizeSelection = new FormControl('', { nonNullable: true });
  readonly liveSizes = signal<string[]>([]);
  readonly liveMinPrice = signal<number | null>(null);
  readonly liveMaxPrice = signal<number | null>(null);
  readonly compactFiltersOpen = signal(false);
  private querySyncTimer: ReturnType<typeof setTimeout> | null = null;

  readonly priceBounds = computed(() => effectiveFeedPriceBounds(this.feed()));
  readonly sizeChoices = computed(() => availableLiveSizes(this.feed()).map(({ label }) => label));
  readonly showSizeFilter = computed(() => this.sizeChoices().length > 1);
  readonly filterCount = computed(
    () =>
      [
        this.liveQuery().trim().length > 0,
        this.liveMinPrice() !== null,
        this.liveMaxPrice() !== null,
      ].filter(Boolean).length + this.liveSizes().length,
  );
  readonly hasLiveFilters = computed(() => this.filterCount() > 0);
  readonly showFilterPanel = computed(() => !this.compact() || this.compactFiltersOpen());

  readonly priceBoundHint = computed(() => {
    const bounds = this.priceBounds();
    const min = this.liveMinPrice();
    const max = this.liveMaxPrice();
    if (min !== null && this.feed().price_from !== null && min < bounds.min) {
      return `Mindestpreis des Feeds ist ${bounds.min} €.`;
    }
    if (max !== null && bounds.max !== null && max > bounds.max) {
      return `Höchstpreis des Feeds ist ${bounds.max} €.`;
    }
    if (min !== null && max !== null && min > max) {
      return 'Mindestpreis darf nicht über dem Höchstpreis liegen.';
    }
    return null;
  });

  readonly gridColumns = computed(() => {
    if (this.cardStyle() === 'list') {
      if (this.compact()) {
        return 'grid-cols-1 gap-2 @min-[42rem]:grid-cols-2';
      }
      return 'grid-cols-1 gap-2.5 @min-[40rem]:grid-cols-2 @min-[68rem]:grid-cols-3';
    }
    if (this.compact()) {
      return 'grid-cols-2 gap-2 sm:gap-2.5 @min-[36rem]:grid-cols-3 @min-[48rem]:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]';
    }
    return 'grid-cols-2 gap-2 sm:gap-3 @min-[38rem]:grid-cols-3 @min-[52rem]:grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))]';
  });

  readonly recentItems = computed(() =>
    recentFeedItems(this.state.items(), this.clock.now().getTime()),
  );
  /** Nur neue Treffer gleiten herein; der Bestand steht beim Öffnen gleich an seinem Platz. */
  readonly shownOnOpening = linkedSignal<
    { feedId: string; loaded: boolean },
    ReadonlySet<string> | null
  >({
    source: () => ({ feedId: this.feedId(), loaded: this.state.loaded() }),
    computation: ({ feedId, loaded }, previous) => {
      if (previous?.value && previous.source.feedId === feedId) return previous.value;
      return loaded ? new Set(untracked(this.state.items).map(({ id }) => id)) : null;
    },
  });
  readonly feedItems = computed(() =>
    filterLiveFeedItems(this.recentItems(), this.feed(), {
      query: this.liveQuery(),
      sizes: this.liveSizes(),
      minPrice: this.liveMinPrice(),
      maxPrice: this.liveMaxPrice(),
    }),
  );

  readonly stale = computed(() => {
    const reportedAt = this.state.reportedAt();
    return reportedAt !== null && this.clock.now().getTime() - Date.parse(reportedAt) > 120_000;
  });

  readonly checkedAgeLabel = computed(() => {
    const timestamp = this.state.lastCheckedAt();
    return timestamp ? discoveryAge(timestamp, this.clock.now()) : null;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.sizeSelection.valueChanges.pipe(takeUntilDestroyed()).subscribe((selection) => {
      this.liveSizes.set(feedSizeValues(selection));
      this.persistLiveFilters();
      this.syncServerFilter();
    });
    effect((onCleanup) => {
      const workspace = this.workspaceId();
      const watchlist = this.feedId();
      const active = this.active();
      const startedAt = this.startedAt();
      untracked(() => {
        this.clearQuerySyncTimer();
        this.selectedDeal.set(null);
        this.restoreLiveFilters(workspace);
        const request =
          active && startedAt ? buildFeedRequest(workspace, watchlist, this.liveFilter()) : null;
        const prepared =
          request && this.preparedReads.take<FeedPage>(feedPreparedReadKeys.page(request));
        this.state.setContext(request, prepared?.value);
      });
      if (!active || !startedAt) return;
      const refresh = (delta: boolean) => {
        if (!this.document.hidden) this.state.notifyUpdate(delta);
      };
      const cleanup = this.updates.watch(workspace, refresh);
      const onVisibilityChange = () => refresh(false);
      const timer = setInterval(onVisibilityChange, RECONCILE_INTERVAL_MS);
      this.document.addEventListener('visibilitychange', onVisibilityChange);
      onCleanup(() => {
        cleanup();
        clearInterval(timer);
        this.document.removeEventListener('visibilitychange', onVisibilityChange);
      });
    });
    destroyRef.onDestroy(() => {
      this.clearQuerySyncTimer();
      this.state.destroy();
    });
  }

  setLiveQuery(query: string): void {
    this.liveQuery.set(query);
    this.persistLiveFilters();
    this.scheduleServerFilterSync();
  }

  setLiveMinPrice(value: number | null): void {
    this.liveMinPrice.set(normalizeFeedPrice(value));
    this.persistLiveFilters();
    this.syncServerFilter();
  }

  setLiveMaxPrice(value: number | null): void {
    this.liveMaxPrice.set(normalizeFeedPrice(value));
    this.persistLiveFilters();
    this.syncServerFilter();
  }

  private restoreSizeSelection(sizes: string[]): void {
    this.liveSizes.set(sizes);
    this.sizeSelection.setValue(feedSizeLabels(sizes), { emitEvent: false });
  }

  resetLiveFilters(): void {
    this.clearQuerySyncTimer();
    this.liveQuery.set('');
    this.restoreSizeSelection([]);
    this.liveMinPrice.set(null);
    this.liveMaxPrice.set(null);
    this.persistLiveFilters();
    this.syncServerFilter();
  }

  private liveFilter(): LiveFeedFilter {
    return {
      query: this.liveQuery(),
      sizes: this.liveSizes(),
      minPrice: this.liveMinPrice(),
      maxPrice: this.liveMaxPrice(),
    };
  }

  private syncServerFilter(): void {
    this.clearQuerySyncTimer();
    if (!this.active() || !this.startedAt()) return;
    this.state.updateRequest(
      buildFeedRequest(this.workspaceId(), this.feedId(), this.liveFilter()),
    );
  }

  private scheduleServerFilterSync(): void {
    this.clearQuerySyncTimer();
    if (!this.active() || !this.startedAt()) return;
    this.querySyncTimer = setTimeout(() => {
      this.querySyncTimer = null;
      this.syncServerFilter();
    }, LIVE_QUERY_DEBOUNCE_MS);
  }

  private clearQuerySyncTimer(): void {
    if (this.querySyncTimer !== null) {
      clearTimeout(this.querySyncTimer);
      this.querySyncTimer = null;
    }
  }

  private restoreLiveFilters(workspaceId: string): void {
    const stored = readStoredLiveFilter(this.document.defaultView, workspaceId, this.feed());
    this.liveQuery.set(stored.query);
    this.restoreSizeSelection(stored.sizes);
    this.liveMinPrice.set(stored.minPrice);
    this.liveMaxPrice.set(stored.maxPrice);
  }

  private persistLiveFilters(): void {
    const key = liveFilterStorageKey(this.workspaceId(), this.feedId());
    try {
      const storage = this.document.defaultView?.localStorage;
      if (!storage) return;
      const filter = this.liveFilter();
      if (
        !filter.query.trim() &&
        filter.sizes.length === 0 &&
        filter.minPrice === null &&
        filter.maxPrice === null
      ) {
        storage.removeItem(key);
        return;
      }
      storage.setItem(key, JSON.stringify(filter));
    } catch {
      // Ohne Browserspeicher gelten Live-Filter nur für die aktuelle Ansicht.
    }
  }
}
