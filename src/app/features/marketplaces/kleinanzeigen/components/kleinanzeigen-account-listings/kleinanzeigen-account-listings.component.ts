import { KleinanzeigenExtensionBridge } from '../../services/kleinanzeigen-extension-bridge';
import { KleinanzeigenRelistingService } from '../../services/kleinanzeigen-relisting.service';
import { TableActionMenuComponent } from '../../../../../shared/components/table-action-menu/table-action-menu.component';
import { KleinanzeigenActionStore } from '../../services/kleinanzeigen-action.store';
import { LoadingIndicatorComponent } from '../../../../../shared/components/loading-indicator/loading-indicator.component';
import { KleinanzeigenRelistingActionComponent } from '../kleinanzeigen-relisting-action/kleinanzeigen-relisting-action.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  untracked,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { CurrencyPipe, DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { LucideEye, LucideRefreshCw, LucideSettings, LucideTrash2 } from '@lucide/angular';
import { CardComponent } from '../../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../shared/components/badge/badge.component';
import { CustomCheckboxComponent } from '../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../../shared/components/data-table/data-table.component';
import { ProductThumbnailComponent } from '../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { VintedListingAgeComponent } from '../../../vinted/listings/components/vinted-listing-age/vinted-listing-age.component';
import type { MarketplaceOverviewSection } from '../../../overview/services/marketplace-overview.store';
import type {
  MarketplaceListingQuery,
  MarketplaceListingReference,
  MarketplaceListingState,
} from '../../../overview/models/marketplace-overview.models';
import { overviewListingKey } from '../../../overview/models/marketplace-overview-normalization';

@Component({
  selector: 'app-kleinanzeigen-account-listings',
  imports: [
    TableActionMenuComponent,
    LoadingIndicatorComponent,
    RouterLink,
    KleinanzeigenRelistingActionComponent,
    CurrencyPipe,
    DatePipe,
    DecimalPipe,
    NgTemplateOutlet,
    CardComponent,
    ButtonComponent,
    BadgeComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    DataTableComponent,
    ProductThumbnailComponent,
    VintedListingAgeComponent,
  ],
  providers: [KleinanzeigenExtensionBridge, KleinanzeigenRelistingService],
  templateUrl: './kleinanzeigen-account-listings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class KleinanzeigenAccountListingsComponent {
  readonly relisting = inject(KleinanzeigenRelistingService);
  readonly extension = inject(KleinanzeigenExtensionBridge);
  readonly deleteIcon = LucideTrash2;
  readonly kleinanzeigenActions = inject(KleinanzeigenActionStore);
  readonly section = input.required<MarketplaceOverviewSection>();
  readonly accountManagementRequested = output<void>();
  readonly retried = output<void>();
  readonly nextRequested = output<void>();
  readonly previousRequested = output<void>();
  readonly queryChanged = output<MarketplaceListingQuery>();
  readonly selectionChanged = output<{
    reference: MarketplaceListingReference;
    checked: boolean;
  }>();
  readonly allSelected = output<boolean>();
  private readonly destroy = inject(DestroyRef);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  readonly viewIcon = LucideEye;
  readonly retryIcon = LucideRefreshCw;
  readonly settingsIcon = LucideSettings;
  readonly listingKey = overviewListingKey;
  readonly selected = computed(() => new Set(this.section().selection.map(overviewListingKey)));
  readonly allChecked = computed(
    () =>
      !!this.section().page?.items.length &&
      this.section().page!.items.every((item) =>
        this.selected().has(overviewListingKey(item.reference)),
      ),
  );
  readonly partiallyChecked = computed(() => this.selected().size > 0 && !this.allChecked());
  readonly stateOptions = [
    { value: 'all', label: 'Alle Inserate' },
    { value: 'active', label: 'Online' },
    { value: 'ended', label: 'Beendet' },
  ];
  constructor() {
    this.destroy.onDestroy(() => this.cancelSearch());
    const accountScope = computed(
      () => this.section().account.workspaceId + ':' + this.section().account.connectionId,
    );
    effect(() => {
      accountScope();
      untracked(() => this.extension.checkInstallation());
    });
    effect(() => {
      accountScope();
      if (this.extension.relistingAvailable())
        untracked(() => void this.relisting.loadPending(this.section()));
    });
    const reconcile = () => {
      if (document.visibilityState !== 'hidden' && !this.relisting.busy())
        void this.relisting.loadPending(this.section());
    };
    window.addEventListener('focus', reconcile);
    const timer = setInterval(reconcile, 30_000);
    this.destroy.onDestroy(() => {
      clearInterval(timer);
      window.removeEventListener('focus', reconcile);
    });
  }
  async relistOne(reference: MarketplaceListingReference): Promise<void> {
    const pending = this.relisting
      .pending()
      .find((attempt) => attempt.externalId === reference.externalId);
    if (await this.relisting.run({ ...this.section(), selection: [reference] }, pending))
      this.retried.emit();
  }
  async deleteOne(reference: MarketplaceListingReference): Promise<void> {
    if (await this.relisting.remove(this.section(), reference)) this.retried.emit();
  }
  stateLabel(state: MarketplaceListingState): string {
    return {
      active: 'Online',
      reserved: 'Reserviert',
      draft: 'Entwurf',
      hidden: 'Versteckt',
      ended: 'Beendet',
      processing: 'Wird verarbeitet',
      unknown: 'Status unbekannt',
    }[state];
  }
  changeState(value: string | null): void {
    this.cancelSearch();
    const state = value === 'active' || value === 'ended' ? value : 'all';
    this.queryChanged.emit({ ...this.section().query, state, cursor: undefined });
  }
  search(value: string): void {
    this.cancelSearch();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.queryChanged.emit({ ...this.section().query, search: value, cursor: undefined });
    }, 300);
  }
  private cancelSearch(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }
}
