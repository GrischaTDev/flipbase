import { CurrencyPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceOverviewListing } from '../../../../overview/models/marketplace-overview.models';
import { overviewListingKey } from '../../../../overview/models/marketplace-overview-normalization';
import {
  vintedAccountColorIndex,
  vintedAccountLabels,
} from '../../../accounts/models/vinted-account-labels';
import { VintedCardPhotoOverlaysComponent } from '../../../photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import {
  MarketplaceApiError,
  MarketplaceApiService,
} from '../../../../shared/services/marketplace-api.service';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { VintedAccountViewService } from '../../../accounts/services/vinted-account-view.service';
import { VintedWorkspaceCacheService } from '../../../services/vinted-workspace-cache.service';
import { vintedProviderDraftsContext } from '../../models/vinted-draft-list-context';
import { readVintedProviderDraftPage } from '../../services/vinted-provider-draft-page';
import { withVintedCoverUrls } from '../../../photos/services/vinted-listing-original-photo.service';

@Component({
  selector: 'app-vinted-provider-drafts',
  imports: [
    CurrencyPipe,
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    NoticeBannerComponent,
    ProductThumbnailComponent,
    VintedCardPhotoOverlaysComponent,
  ],
  templateUrl: './vinted-provider-drafts.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedProviderDraftsComponent {
  private readonly store = inject(MarketplaceAccountStore);
  private readonly api = inject(MarketplaceApiService);
  private readonly toast = inject(ToastService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  readonly query = input('');
  readonly viewMode = input<'grid' | 'list'>('grid');
  readonly showAllAccounts = this.accountView.showAllAccounts;
  readonly accountLabels = computed(() => vintedAccountLabels(this.store.connections()));
  isAccountBanned(connectionId: string): boolean {
    const account = this.store
      .connections()
      .find((candidate) => candidate.connectionId === connectionId);
    return account?.accountBanned === true && account.status !== 'disconnected';
  }
  accountColorIndex(connectionId: string): number {
    return vintedAccountColorIndex(connectionId, this.store.connections());
  }
  cardMeta(draft: MarketplaceOverviewListing): string {
    return [draft.brand, draft.size].filter(Boolean).join(' · ');
  }
  readonly listingKey = overviewListingKey;
  private readonly connectionId = computed(() =>
    this.showAllAccounts() ? null : (this.store.selectedConnection()?.connectionId ?? null),
  );
  private readonly context = computed(() => {
    const workspace = this.workspace.currentWorkspace(),
      user = this.auth.currentUser(),
      connectionId = this.connectionId();
    const showAllAccounts = this.showAllAccounts();
    return this.store.canManage() &&
      user &&
      workspace &&
      !workspace.archived_at &&
      (showAllAccounts || connectionId)
      ? vintedProviderDraftsContext({
          userId: user.id,
          workspaceId: workspace.id,
          connectionId: connectionId ?? undefined,
          query: this.query(),
          connections: this.store.connections(),
        })
      : null;
  });
  private readonly loaded = signal<string | null>(null);
  private readonly freshness = computed(() =>
    JSON.stringify(
      this.store
        .connections()
        .filter((account) => !this.connectionId() || account.connectionId === this.connectionId())
        .map((account) => account.lastSyncedAt),
    ),
  );
  private readonly rows = signal<readonly MarketplaceOverviewListing[]>([]);
  readonly items = withVintedCoverUrls(() => (this.loaded() === this.context() ? this.rows() : []));
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly cursor = signal<string | null>(null);
  private generation = 0;
  private pages = 0;
  constructor() {
    effect(() => {
      const context = this.context();
      this.freshness();
      untracked(() => void this.load(false, context));
    });
    this.destroyRef.onDestroy(() => this.generation++);
  }
  async load(more = false, context = this.context()): Promise<void> {
    if (more && (this.loading() || !this.cursor())) return;
    const generation = ++this.generation,
      workspace = this.workspace.currentWorkspace(),
      connectionId = this.connectionId();
    let cursor = more ? this.cursor() : null;
    const cached = !more && context ? this.workspaceCache.getProviderDrafts(context) : null;
    if (!more) {
      this.rows.set(cached?.rows ?? []);
      this.pages = cached?.pages ?? 0;
      this.cursor.set(cached?.cursor ?? null);
      this.loaded.set(context);
    }
    this.error.set(null);
    if (!context || !workspace) {
      this.loading.set(false);
      return;
    }
    this.loading.set(!cached);
    try {
      const rows = new Map(
        (more ? this.rows() : []).map((row) => [this.listingKey(row.reference), row]),
      );
      let pages = more ? this.pages : 0;
      do {
        const page = await readVintedProviderDraftPage(
          this.api,
          workspace.id,
          connectionId,
          this.query(),
          cursor,
        );
        if (!this.current(generation, context)) return;
        for (const row of page.items) rows.set(this.listingKey(row.reference), row);
        cursor = page.nextCursor;
        pages++;
      } while (!more && cursor && pages < this.pages);
      this.pages = pages;
      this.rows.set([...rows.values()]);
      this.cursor.set(cursor);
      this.workspaceCache.setProviderDrafts(context, {
        rows: this.rows(),
        cursor: this.cursor(),
        pages,
      });
    } catch (error) {
      if (!this.current(generation, context)) return;
      if (error instanceof MarketplaceApiError && error.code === 'forbidden')
        this.store.revokeAccess();
      else if (cached) this.toast.error('Vinted-Entwürfe konnten nicht aktualisiert werden.');
      else
        this.error.set(
          error instanceof Error ? error.message : 'Vinted-Entwürfe konnten nicht geladen werden.',
        );
    } finally {
      if (this.current(generation, context)) this.loading.set(false);
    }
  }
  private current(generation: number, context: string): boolean {
    return (
      !this.destroyRef.destroyed && generation === this.generation && this.context() === context
    );
  }
}
