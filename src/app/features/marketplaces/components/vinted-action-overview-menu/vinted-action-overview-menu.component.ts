import { DatePipe, NgOptimizedImage, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideListTodo,
  LucideLoader2,
  LucideTrash2,
  LucideX,
  type LucideIconData,
} from '@lucide/angular';
import { ActionStatusIndicatorComponent } from '../action-status-indicator/action-status-indicator.component';
import { ActionStatusThumbnailComponent } from '../action-status-thumbnail/action-status-thumbnail.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  SegmentedTabsComponent,
  type SegmentedTab,
} from '../../../../shared/components/segmented-tabs/segmented-tabs.component';
import {
  actionDrawerItems,
  isActionDrawerFailure,
  pastActions,
  requiresActionReview,
  runningActionQueue,
  vintedAccountActionIndicator,
} from '../../models/vinted-action-drawer';
import { VintedActionOverviewHeaderStore } from '../../services/vinted-action-overview-header.store';
import { KleinanzeigenExtensionBridge } from '../../services/kleinanzeigen-extension-bridge';
import { KleinanzeigenActionStore } from '../../services/kleinanzeigen-action.store';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import {
  VintedAccountActionStore,
  type VintedAccountActionEntry,
} from '../../services/vinted-account-action.store';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import {
  isVintedAccountActionReconciling,
  vintedAccountActionStatus,
  vintedAccountActionTitle,
  type VintedAccountAction,
} from '../../models/vinted-account-action';
import { VintedActionOverviewComponent } from '../vinted-action-overview/vinted-action-overview.component';
import { VintedListingActionOverviewComponent } from '../vinted-listing-action-overview/vinted-listing-action-overview.component';

type ActionTab = 'running' | 'past';

@Component({
  selector: 'app-vinted-action-overview-menu',
  imports: [
    DatePipe,
    NgOptimizedImage,
    NgTemplateOutlet,
    ActionStatusIndicatorComponent,
    ActionStatusThumbnailComponent,
    ButtonComponent,
    LoadingIndicatorComponent,
    NoticeBannerComponent,
    ModalShellComponent,
    SegmentedTabsComponent,
    VintedActionOverviewComponent,
    VintedListingActionOverviewComponent,
  ],
  templateUrl: './vinted-action-overview-menu.component.html',
  providers: [KleinanzeigenExtensionBridge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative inline-flex' },
})
export class VintedActionOverviewMenuComponent {
  readonly store = inject(VintedActionOverviewHeaderStore);
  readonly extension = inject(KleinanzeigenExtensionBridge);
  readonly kleinanzeigen = inject(KleinanzeigenActionStore);
  readonly listingOperations = inject(VintedListingOperationStore);
  readonly accountActions = inject(VintedAccountActionStore);
  private readonly images = inject(VintedListingImageService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly accountActionTitle = vintedAccountActionTitle;
  readonly accountActionStatus = vintedAccountActionStatus;
  readonly accountActionReconciling = isVintedAccountActionReconciling;
  readonly accountActionIndicator = vintedAccountActionIndicator;
  readonly opened = signal(false);
  readonly tab = signal<ActionTab>('running');
  /** Signierte erste Entwurfsfotos je Speicherpfad. */
  readonly coverUrls = signal<ReadonlyMap<string, string>>(new Map());

  readonly visible = computed(
    () =>
      this.store.enabled() ||
      this.count() > 0 ||
      this.kleinanzeigen.entries().length > 0 ||
      this.listingOperations.entries().length > 0 ||
      this.accountActions.entries().length > 0 ||
      !!this.accountActions.error(),
  );

  readonly items = computed(() =>
    actionDrawerItems({
      accountActions: this.accountActions.entries(),
      operations: this.listingOperations.entries(),
      overviewGroups: this.store.groups(),
      listings: this.store.listings(),
      kleinanzeigen: this.kleinanzeigen.entries(),
    }),
  );
  readonly runningQueue = computed(() => runningActionQueue(this.items()));
  readonly past = computed(() => pastActions(this.items(), this.store.actionHistoryCutoff()));
  readonly clearablePast = computed(() =>
    this.past().filter((item) => !requiresActionReview(item)),
  );
  readonly tabs = computed<readonly SegmentedTab[]>(() => [
    { value: 'running', label: 'Laufend', count: this.count() },
    { value: 'past', label: 'Vergangen', count: this.past().length },
  ]);

  readonly count = computed(() => this.runningQueue().length);
  readonly hasRunning = computed(
    () =>
      this.store.hasRunning() ||
      this.accountActions.hasRunning() ||
      this.kleinanzeigen.runningCount() > 0 ||
      this.listingOperations.runningCount() > 0,
  );
  readonly hasFailure = computed(
    () =>
      !!this.store.error() ||
      !!this.accountActions.error() ||
      this.past().some(isActionDrawerFailure),
  );
  readonly label = computed(() => `Laufende Aktionen (${this.count()})`);
  readonly queueIcon = LucideListTodo;
  readonly runningIcon: LucideIconData = {
    ...LucideLoader2.icon,
    node: LucideLoader2.icon.node.map(([element, attributes]) => [
      element,
      { ...attributes, class: 'origin-center animate-spin motion-reduce:animate-none' },
    ]),
  };
  readonly closeIcon = LucideX;
  readonly clearIcon = LucideTrash2;

  constructor() {
    effect(() => {
      const active = this.opened() || this.count() > 0;
      this.store.menuState.set(!this.visible() ? 'hidden' : active ? 'active' : 'idle');
    });
    inject(DestroyRef).onDestroy(() => this.store.menuState.set('hidden'));
    effect(() => {
      this.store.context();
      untracked(() => this.close(false));
    });
    // Private Ausgaben erst beim Öffnen signieren. Ein Anbieterfoto kann noch veraltet sein.
    effect(() => {
      if (!this.opened()) return;
      const known = untracked(this.coverUrls);
      const covers = [
        ...this.store.listings().map(({ job }) => job),
        ...this.accountActions.entries().map(({ action }) => action),
      ];
      const paths = [
        ...new Set(
          covers.flatMap(({ coverStoragePath: path }) => (path && !known.has(path) ? [path] : [])),
        ),
      ];
      if (!paths.length) return;
      void this.images.coverUrls(paths).then((urls) => {
        if (urls.size) this.coverUrls.update((current) => new Map([...current, ...urls]));
      });
    });
  }

  coverUrl(path: string | null | undefined): string | null {
    return path ? (this.coverUrls().get(path) ?? null) : null;
  }

  toggle(): void {
    if (this.opened()) return this.close();
    this.tab.set(this.runningQueue().length || !this.past().length ? 'running' : 'past');
    this.opened.set(true);
    void this.store.refresh();
    void this.accountActions.refresh();
  }

  close(restoreFocus = true): void {
    if (!this.opened()) return;
    this.opened.set(false);
    if (restoreFocus)
      this.host.nativeElement
        .querySelector<HTMLElement>('[data-action-overview-trigger] button')
        ?.focus();
  }

  selectTab(value: string): void {
    this.tab.set(value === 'past' ? 'past' : 'running');
  }

  clearHistory(): void {
    const newest = this.clearablePast()[0];
    if (!newest) return;
    this.store.clearActionHistory(newest.updatedAt);
    this.host.nativeElement.querySelector<HTMLElement>('#action-overview-tab-past')?.focus();
  }

  blockedByEntry(action: VintedAccountAction): VintedAccountActionEntry | undefined {
    if (
      action.state !== 'queued' ||
      action.waitReason !== 'dependency_unresolved' ||
      !action.blockedByActionId
    )
      return undefined;
    return this.accountActions
      .entries()
      .find(
        (candidate) =>
          candidate.action.id === action.blockedByActionId &&
          candidate.action.state === 'outcome_unknown',
      );
  }
}
