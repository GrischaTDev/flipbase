import { computed, effect, inject, signal } from '@angular/core';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { VintedFavoriteMessageApiService } from '../../../messages/services/vinted-favorite-message-api.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import { parseVintedListingPrice } from '../../models/vinted-listing-content';
import {
  validateFavoriteOffer,
  type ListingFavoriteDiscount,
} from '../../../messages/models/vinted-favorite-messages';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import type { VintedListingDraftFields } from './vinted-listing-draft-fields';

export class VintedListingFavoriteDiscount {
  private readonly favoriteMessageApi = inject(VintedFavoriteMessageApiService);
  private readonly preparedReads = inject(PreparedReadService);

  constructor(
    private readonly session: VintedListingEditorSession,
    private readonly fields: VintedListingDraftFields,
  ) {}

  private readonly favoriteDiscountLoadVersion = signal(0);
  readonly favoriteDiscountOverride = signal<number | null | undefined>(undefined);
  private readonly favoriteDiscountSettings = signal<
    (ListingFavoriteDiscount & { readonly scopeKey: string }) | null
  >(null);
  private readonly favoriteDiscountConnectionId = computed(() => {
    const account = this.fields.selectedAccount();
    return account?.marketplace === 'vinted' && account.workspaceId === this.session.workspaceId()
      ? account.connectionId
      : null;
  });
  private readonly relistingDiscountItemId = computed(() => {
    // Ein neu eingestelltes Inserat behält den Rabatt des bisherigen, auch vor dem ersten Speichern.
    const source = this.session.relistingListing() ? this.session.sourceListing() : null;
    return source?.externalId ?? this.session.draft()?.relistExternalId ?? undefined;
  });
  private readonly favoriteDiscountScopeKey = computed(() => {
    const context = this.session.context();
    const connectionId = this.favoriteDiscountConnectionId();
    return context &&
      connectionId &&
      !this.session.loading() &&
      !this.session.loadError() &&
      !this.session.preparingSource()
      ? JSON.stringify([
          context,
          connectionId,
          this.relistingDiscountItemId(),
          this.favoriteDiscountLoadVersion(),
        ])
      : null;
  });
  readonly favoriteDiscountAccount = computed(() => {
    const settings = this.favoriteDiscountSettings();
    return settings?.enabled && settings.scopeKey === this.favoriteDiscountScopeKey()
      ? settings
      : null;
  });
  readonly favoriteDiscountPercent = computed(() => {
    const override = this.favoriteDiscountOverride();
    return override === undefined
      ? (this.favoriteDiscountAccount()?.discountPercent ?? null)
      : override;
  });
  readonly favoriteDiscountPriceCents = computed(() => {
    this.session.changed();
    try {
      return parseVintedListingPrice(this.fields.form.controls.price.value);
    } catch {
      return null;
    }
  });
  private readonly hasInvalidFavoriteDiscount = computed(() => {
    const value = this.favoriteDiscountOverride();
    return value != null && !validateFavoriteOffer({ type: 'percentage', value });
  });
  readonly favoriteDiscountVisible = computed(
    () => !this.session.editingRelistPlan() || this.favoriteDiscountAccount() !== null,
  );
  readonly hasVisibleInvalidFavoriteDiscount = computed(
    () => this.favoriteDiscountVisible() && this.hasInvalidFavoriteDiscount(),
  );

  changeFavoriteDiscount(percent: number | null): void {
    if (
      !this.favoriteDiscountVisible() ||
      this.session.saving() ||
      Object.is(this.favoriteDiscountPercent(), percent)
    )
      return;
    this.favoriteDiscountOverride.set(percent);
    this.session.changed.update((value) => value + 1);
    this.session.dirty.set(true);
  }

  favoriteDiscountForSave(): number | null | undefined {
    return this.hasInvalidFavoriteDiscount()
      ? this.session.draft()?.favoriteDiscountPercent
      : this.favoriteDiscountOverride();
  }

  trackDiscount(): void {
    effect((onCleanup) => {
      const scopeKey = this.favoriteDiscountScopeKey();
      const workspaceId = this.session.workspaceId();
      const connectionId = this.favoriteDiscountConnectionId();
      const itemId = this.relistingDiscountItemId();
      if (!scopeKey || !workspaceId || !connectionId) return;
      let isCurrent = true;
      onCleanup(() => {
        isCurrent = false;
      });
      const key = vintedPreparedReadKeys.listingDiscount(connectionId, itemId);
      const prepared = this.preparedReads.take<ListingFavoriteDiscount>(key)?.value;
      this.favoriteDiscountSettings.set(prepared ? { ...prepared, scopeKey } : null);
      if (prepared) return;
      const read = () =>
        this.favoriteMessageApi.readListingDiscount({ workspaceId, connectionId }, itemId);
      void this.preparedReads.read(key, read).then(
        (settings) => {
          if (isCurrent && this.favoriteDiscountScopeKey() === scopeKey)
            this.favoriteDiscountSettings.set({ ...settings, scopeKey });
        },
        () => {
          if (isCurrent && this.favoriteDiscountScopeKey() === scopeKey)
            this.favoriteDiscountSettings.set(null);
        },
      );
    });
  }

  resetForLoad(generation: number): void {
    this.favoriteDiscountLoadVersion.set(generation);
    this.favoriteDiscountOverride.set(undefined);
    this.favoriteDiscountSettings.set(null);
  }
}
