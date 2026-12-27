import type { Routes } from '@angular/router';
import { platformFeatureGuard } from '../../core/guards/platform-feature.guard';
import { marketplaceAccessGuard } from './guards/marketplace-access.guard';
import { vintedListingEditorGuard } from './guards/vinted-listing-editor.guard';
import { ebayUnsavedChangesGuard } from './guards/ebay-unsaved-changes.guard';
import { unsavedEntryGuard } from '../../core/guards/unsaved-entry.guard';
import {
  ebayWorkspaceEntryRedirect,
  vintedWorkspaceEntryRedirect,
} from './marketplace-entry-redirects';
import { preparedPage } from '../../layout/prepared-page.resolver';
import type { VintedPage } from './preload-vinted-pages';

function vintedPage(page: VintedPage) {
  return preparedPage(async () => {
    const { preloadVintedPage } = await import('./preload-vinted-pages');
    return (injector, preparation) => preloadVintedPage(page, injector, preparation);
  });
}

const preparedSections = ['overview', 'listings', 'sales', 'profile'] as const;

function isPreparedSection(section: string): section is (typeof preparedSections)[number] {
  return (preparedSections as readonly string[]).includes(section);
}

export const MARKETPLACES_ROUTES: Routes = [
  { path: '', redirectTo: 'overview', pathMatch: 'full' },
  {
    path: 'overview',
    loadComponent: () =>
      import('./components/marketplace-overview/marketplace-overview.component').then(
        (module) => module.MarketplaceOverviewComponent,
      ),
  },
  {
    // Der Rechner bleibt auch ohne eBay-Verbindung oder freigeschaltete Integration nutzbar.
    path: 'ebay/fee-calculator',
    loadComponent: () =>
      import('../ebay-fee-calculator/ebay-fee-calculator.component').then(
        (module) => module.EbayFeeCalculatorComponent,
      ),
  },
  {
    path: 'ebay',
    pathMatch: 'full',
    redirectTo: ebayWorkspaceEntryRedirect,
  },
  {
    path: 'ebay',
    canActivate: [platformFeatureGuard('ebay')],
    canActivateChild: [platformFeatureGuard('ebay')],
    loadComponent: () =>
      import('./ebay-workspace.component').then((module) => module.EbayWorkspaceComponent),
    children: [
      { path: '', redirectTo: 'listings', pathMatch: 'full' },
      {
        path: 'listings/new',
        canDeactivate: [ebayUnsavedChangesGuard],
        loadComponent: () =>
          import('./components/ebay-listing-create/ebay-listing-create.component').then(
            (module) => module.EbayListingCreateComponent,
          ),
      },
      {
        path: 'messages',
        canDeactivate: [ebayUnsavedChangesGuard],
        loadComponent: () =>
          import('./components/ebay-messages/ebay-messages.component').then(
            (module) => module.EbayMessagesComponent,
          ),
      },
      {
        path: 'listings/:listingId/edit',
        runGuardsAndResolvers: 'paramsOrQueryParamsChange',
        canDeactivate: [ebayUnsavedChangesGuard],
        loadComponent: () =>
          import('./components/ebay-listing-editor/ebay-listing-editor.component').then(
            (module) => module.EbayListingEditorComponent,
          ),
      },
      ...['listings', 'orders', 'statistics', 'connection'].map((page) => ({
        path: page,
        data: { page },
        loadComponent: () =>
          import('./components/ebay-account/ebay-account.component').then(
            (module) => module.EbayAccountComponent,
          ),
      })),
    ],
  },
  {
    path: 'kleinanzeigen',
    canActivate: [platformFeatureGuard('kleinanzeigen')],
    canActivateChild: [platformFeatureGuard('kleinanzeigen')],
    children: [
      { path: '', redirectTo: 'listings', pathMatch: 'full' },
      { path: 'inbox', redirectTo: 'listings', pathMatch: 'full' },
      { path: 'overview', redirectTo: 'listings', pathMatch: 'full' },
      ...['listings', 'connection'].map((page) => ({
        path: page,
        data: { page },
        loadComponent: () =>
          import('./components/kleinanzeigen-workspace/kleinanzeigen-workspace.component').then(
            (m) => m.KleinanzeigenWorkspaceComponent,
          ),
      })),
    ],
  },
  {
    // Feeds und persönliche Favoriten benötigen keine Verwaltung eines Vinted-Kontos.
    path: 'vinted/feed',
    canActivate: [platformFeatureGuard('vinted_feed')],
    canActivateChild: [platformFeatureGuard('vinted_feed')],
    children: [
      {
        path: '',
        pathMatch: 'full',
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('../deal-monitor/deal-monitor.component').then(
            (module) => module.DealMonitorComponent,
          ),
      },
      {
        path: 'favorites',
        loadComponent: () =>
          import('../deal-monitor/pages/deal-favorites/deal-favorites.component').then(
            (module) => module.DealFavoritesComponent,
          ),
      },
    ],
  },
  {
    path: 'vinted/monitor',
    canActivate: [platformFeatureGuard('vinted'), marketplaceAccessGuard],
    loadComponent: () =>
      import('./components/vinted-monitor/vinted-monitor.component').then(
        (m) => m.VintedMonitorComponent,
      ),
  },
  {
    path: 'vinted',
    pathMatch: 'full',
    redirectTo: vintedWorkspaceEntryRedirect,
  },
  {
    path: 'vinted',
    canActivate: [platformFeatureGuard('vinted'), marketplaceAccessGuard],
    canActivateChild: [platformFeatureGuard('vinted')],
    loadComponent: () =>
      import('./vinted-workspace.component').then((m) => m.VintedWorkspaceComponent),
    children: [
      {
        path: 'listings/new',
        canDeactivate: [vintedListingEditorGuard],
        loadComponent: () =>
          import('./components/vinted-listing-editor/vinted-listing-editor.component').then(
            (module) => module.VintedListingEditorComponent,
          ),
      },
      {
        path: 'listings/relist-plan/:jobId',
        canDeactivate: [vintedListingEditorGuard],
        loadComponent: () =>
          import('./components/vinted-listing-editor/vinted-listing-editor.component').then(
            (module) => module.VintedListingEditorComponent,
          ),
      },
      {
        path: 'listing-drafts/:draftId',
        canDeactivate: [vintedListingEditorGuard],
        loadComponent: () =>
          import('./components/vinted-listing-editor/vinted-listing-editor.component').then(
            (module) => module.VintedListingEditorComponent,
          ),
      },
      {
        path: 'listing-drafts',
        resolve: vintedPage('listing-drafts'),
        loadComponent: () =>
          import('./components/vinted-listing-drafts/vinted-listing-drafts.component').then(
            (module) => module.VintedListingDraftsComponent,
          ),
      },
      {
        path: 'automatic-negotiation',
        loadComponent: () =>
          import('./components/vinted-negotiation/vinted-negotiation.component').then(
            (module) => module.VintedNegotiationComponent,
          ),
      },
      {
        path: 'favorite-messages',
        loadComponent: () =>
          import('./components/vinted-favorite-messages/vinted-favorite-messages.component').then(
            (module) => module.VintedFavoriteMessagesComponent,
          ),
      },
      { path: '', redirectTo: 'accounts', pathMatch: 'full' },
      {
        path: 'setup',
        loadComponent: () =>
          import('./components/vinted-setup/vinted-setup.component').then(
            (module) => module.VintedSetupComponent,
          ),
      },
      { path: 'manage', redirectTo: 'accounts', pathMatch: 'full' },
      {
        path: 'accounts',
        resolve: vintedPage('accounts'),
        loadComponent: () =>
          import('./components/vinted-account-grid/vinted-account-grid.component').then(
            (m) => m.VintedAccountGridComponent,
          ),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./components/vinted-settings/vinted-settings.component').then(
            (m) => m.VintedSettingsComponent,
          ),
      },
      {
        path: 'media',
        resolve: vintedPage('media'),
        loadComponent: () =>
          import('./components/vinted-media-library/vinted-media-library.component').then(
            (m) => m.VintedMediaLibraryComponent,
          ),
      },
      {
        path: 'local-connect/:connectionId',
        loadComponent: () =>
          import('./components/vinted-local-connect/vinted-local-connect.component').then(
            (module) => module.VintedLocalConnectComponent,
          ),
      },
      {
        path: 'connect/:connectionId',
        loadComponent: () =>
          import('./components/marketplace-connect/marketplace-connect.component').then(
            (m) => m.MarketplaceConnectComponent,
          ),
      },
      {
        path: 'listings/:connectionId/:entryId',
        loadComponent: () =>
          import('./components/vinted-listing-detail/vinted-listing-detail.component').then(
            (m) => m.VintedListingDetailComponent,
          ),
      },
      {
        path: 'shipping-labels',
        resolve: vintedPage('shipping-labels'),
        loadComponent: () =>
          import('./components/vinted-shipping-labels/vinted-shipping-labels.component').then(
            (m) => m.VintedShippingLabelsComponent,
          ),
      },
      {
        path: 'statistics',
        resolve: vintedPage('statistics'),
        loadComponent: () =>
          import('./components/vinted-statistics/vinted-statistics.component').then(
            (m) => m.VintedStatisticsComponent,
          ),
      },
      { path: 'feedback', redirectTo: '/marketplaces/vinted/profile#reviews', pathMatch: 'full' },
      ...['overview', 'listings', 'messages', 'sales', 'profile', 'activity'].map((section) => ({
        path: section,
        ...(isPreparedSection(section) ? { resolve: vintedPage(section) } : {}),
        data: { section },
        loadComponent: () =>
          import('./components/vinted-account-content/vinted-account-content.component').then(
            (m) => m.VintedAccountContentComponent,
          ),
      })),
      { path: '**', redirectTo: 'accounts' },
    ],
  },
];
