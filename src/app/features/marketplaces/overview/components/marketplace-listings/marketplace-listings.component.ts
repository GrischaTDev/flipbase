import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { LucideChevronRight, LucideExternalLink, LucidePencil } from '@lucide/angular';
import { ButtonComponent } from '../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../../shared/components/card/card.component';
import { CustomSearchInputComponent } from '../../../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../../../shared/components/custom-select/custom-select.component';
import { ProductThumbnailComponent } from '../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { MarketplacePlatformIdentityComponent } from '../../../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { marketplacePlatformLabel } from '../../../../../shared/models/marketplace-platform';
import { ListingTransferActionComponent } from '../../../kleinanzeigen/components/listing-transfer-action/listing-transfer-action.component';
import { MarketplaceOverviewStore } from '../../services/marketplace-overview.store';
import {
  overviewAccountKey,
  overviewListingKey,
} from '../../models/marketplace-overview-normalization';
import type { MarketplaceListingState } from '../../models/marketplace-overview.models';

/** Ein sehr langsames Konto hält die übrigen nicht länger auf. */
const OPENING_LIMIT_MS = 2_000;

@Component({
  selector: 'app-marketplace-listings',
  templateUrl: './marketplace-listings.component.html',
  imports: [
    CurrencyPipe,
    ButtonComponent,
    BadgeComponent,
    CardComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    ProductThumbnailComponent,
    MarketplacePlatformIdentityComponent,
    ListingTransferActionComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 @container' },
})
export class MarketplaceListingsComponent {
  readonly store = inject(MarketplaceOverviewStore);
  readonly platformLabel = marketplacePlatformLabel;
  readonly accountKey = overviewAccountKey;
  readonly listingKey = overviewListingKey;
  readonly view = LucideChevronRight;
  readonly external = LucideExternalLink;
  readonly edit = LucidePencil;
  readonly states: Record<MarketplaceListingState, string> = {
    active: 'Online',
    reserved: 'Reserviert',
    draft: 'Entwurf',
    hidden: 'Versteckt',
    ended: 'Beendet',
    processing: 'In Prüfung',
    unknown: 'Status unbekannt',
  };
  readonly search = signal('');
  readonly state = signal('all');
  readonly sort = signal('mixed');
  readonly sorts = [
    { value: 'mixed', label: 'Konten gemischt' },
    { value: 'recent', label: 'Neueste zuerst' },
    { value: 'low', label: 'Preis aufsteigend' },
    { value: 'high', label: 'Preis absteigend' },
    { value: 'title', label: 'Titel A–Z' },
  ];
  readonly platforms = computed(() => [
    { value: 'all', label: 'Alle Marktplätze' },
    ...this.store
      .platforms()
      .map((g) => ({ value: g.platform, label: marketplacePlatformLabel(g.platform) })),
  ]);
  readonly selected = signal(
    inject(ActivatedRoute).snapshot.queryParamMap.get('platform') ?? 'all',
  );
  readonly platform = computed(() =>
    this.platforms().some((p) => p.value === this.selected()) ? this.selected() : 'all',
  );
  readonly groups = computed(() =>
    this.store
      .platforms()
      .filter((g) => this.platform() === 'all' || this.platform() === g.platform),
  );
  readonly accounts = computed(() =>
    this.groups().flatMap((g) =>
      g.accounts.filter((a) => a.status === 'connected' && !a.accountBanned),
    ),
  );
  readonly accountOptions = computed(() => [
    { value: 'all', label: 'Alle Konten' },
    ...this.accounts().map((a) => ({
      value: overviewAccountKey(a),
      label: a.displayName + ' · ' + marketplacePlatformLabel(a.platform),
    })),
  ]);
  readonly account = linkedSignal(() => {
    this.platform();
    return 'all';
  });
  readonly sections = computed(() =>
    this.accounts()
      .filter((a) => this.account() === 'all' || overviewAccountKey(a) === this.account())
      .flatMap((a) => this.store.section(a) ?? []),
  );
  readonly loading = computed(
    () => this.groups().some((g) => g.loading) || this.sections().some((s) => !s.page && !s.error),
  );
  readonly incomplete = computed(
    () => this.groups().some((g) => !!g.error) || this.sections().some((s) => !!s.error),
  );
  /**
   * Die Konten sind nach Rang gemischt; jedes später eintreffende Konto würde sichtbare Zeilen
   * verschieben. Beim Öffnen erscheint die Liste deshalb erst mit allen Konten.
   */
  private readonly opened = signal(false);
  readonly items = computed(() =>
    (this.opened() ? this.sections() : []).flatMap((s) =>
      (s.page?.items ?? []).map((item, rank) => ({ item, rank, account: s.account })),
    ),
  );
  readonly filters = computed(() => [
    { value: 'all', label: 'Alle Status' },
    ...Object.entries(this.states)
      .filter(
        ([state]) => this.items().some((r) => r.item.state === state) || this.state() === state,
      )
      .map(([value, label]) => ({ value, label })),
  ]);
  readonly results = computed(() => {
    const text = this.search().trim().toLowerCase(),
      sort = this.sort();
    return this.items()
      .filter(
        ({ item, account }) =>
          (this.state() === 'all' || item.state === this.state()) &&
          [item.title, item.brand, account.displayName, item.reference.externalId].some((v) =>
            v?.toLowerCase().includes(text),
          ),
      )
      .sort(({ item: a, rank: left }, { item: b, rank: right }) => {
        if (sort === 'mixed') return left - right;
        if (sort === 'title') return a.title.localeCompare(b.title, 'de', { numeric: true });
        if (sort === 'recent')
          return (b.publishedAt ?? b.createdAt ?? b.publishedOn ?? '').localeCompare(
            a.publishedAt ?? a.createdAt ?? a.publishedOn ?? '',
          );
        if (a.priceCents === null || b.priceCents === null)
          return Number(a.priceCents === null) - Number(b.priceCents === null);
        return (a.priceCents - b.priceCents) * (sort === 'low' ? 1 : -1);
      });
  });
  readonly filtered = computed(
    () =>
      this.sort() !== 'mixed' ||
      !!this.search() ||
      this.platform() !== 'all' ||
      this.account() !== 'all' ||
      this.state() !== 'all',
  );
  readonly limit = linkedSignal(() => {
    this.search();
    this.platform();
    this.account();
    this.state();
    this.sort();
    return 20;
  });
  constructor() {
    const waited = setTimeout(() => this.opened.set(true), OPENING_LIMIT_MS);
    inject(DestroyRef).onDestroy(() => clearTimeout(waited));
    effect(() => {
      if (this.groups().length && !this.loading()) this.opened.set(true);
    });
    effect(() => {
      // Der Dienst begrenzt die gleichzeitigen Abrufe; bekannte Bestände erscheinen alle sofort.
      for (const s of this.sections().filter((s) => !s.expanded))
        untracked(() => void this.store.expand(s.account, true));
    });
    effect(() => {
      if (!this.accountOptions().some((a) => a.value === this.account())) this.account.set('all');
    });
  }
  showMore() {
    this.limit.update((n) => n + 20);
  }
  reset() {
    this.sort.set('mixed');
    this.selected.set('all');
    this.account.set('all');
    this.state.set('all');
    this.search.set('');
  }
}
