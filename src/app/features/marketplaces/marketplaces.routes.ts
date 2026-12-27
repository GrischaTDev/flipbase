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
import { preloadImage } from '../../core/utils/preload-image';
import type { PreparePage } from '../../layout/page-preload.service';
import { preparedPage } from '../../layout/prepared-page.resolver';
import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';
import type { EbayPageId } from './preload-ebay-pages';
import type { VintedPage } from './preload-vinted-pages';

type PageOptions = Parameters<typeof preparedPage>[1];

/** Das Logo steht im Seitenkopf und gehört deshalb zum ersten Bild der Seite. */
function platformPage(
  platform: 'vinted' | 'ebay' | 'kleinanzeigen',
  load: () => Promise<PreparePage>,
  options?: PageOptions,
) {
  return preparedPage(async () => {
    const prepare = await load();
    return async (injector, preparation) => {
      await Promise.all([
        prepare(injector, preparation),
        preloadImage(marketplacePlatformAppearance(platform).logo),
      ]);
    };
  }, options);
}

function vintedPage(page: VintedPage, options?: PageOptions) {
  return platformPage(
    'vinted',
    async () => {
      const { preloadVintedPage } = await import('./preload-vinted-pages');
      return (injector, preparation) => preloadVintedPage(page, injector, preparation);
    },
    options,
  );
}

/** Formulare behalten ihre Werte nicht und werden deshalb bei jedem Öffnen frisch vorbereitet. */
function vintedForm(page: VintedPage) {
  return vintedPage(page, { everyTime: true });
}

function ebayPage(page: EbayPageId, options?: PageOptions) {
  return platformPage(
    'ebay',
    async () => {
      const { preloadEbayPage } = await import('./preload-ebay-pages');
      return (injector, preparation) => preloadEbayPage(page, injector, preparation);
    },
    options,
  );
}

const vintedSections = [
  'overview',
  'listings',
  'messages',
  'sales',
  'profile',
  'activity',
] as const;

export const MARKETPLACES_ROUTES: Routes = [
  { path: '', redirectTo: 'overview', pathMatch: 'full' },
  {
    path: 'overview',
    resolve: preparedPage(() =>
      import('./preload-marketplace-listing-pages').then((m) => m.preloadMarketplaceOverview),
    ),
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
        resolve: ebayPage('listing-create', { everyTime: true }),
        loadComponent: () =>
          import('./components/ebay-listing-create/ebay-listing-create.component').then(
            (module) => module.EbayListingCreateComponent,
          ),
      },
      {
        path: 'messages',
        canDeactivate: [ebayUnsavedChangesGuard],
        // „Ungelesen“ teilt sich die Adresse mit dem ganzen Postfach und braucht eigene Werte.
        resolve: ebayPage('messages', { everyTime: true }),
        loadComponent: () =>
          import('./components/ebay-messages/ebay-messages.component').then(
            (module) => module.EbayMessagesComponent,
          ),
      },
      {
        path: 'listings/:listingId/edit',
        runGuardsAndResolvers: 'paramsOrQueryParamsChange',
        canDeactivate: [ebayUnsavedChangesGuard],
        resolve: ebayPage('listing-editor', { everyTime: true }),
        loadComponent: () =>
          import('./components/ebay-listing-editor/ebay-listing-editor.component').then(
            (module) => module.EbayListingEditorComponent,
          ),
      },
      ...(['listings', 'orders', 'statistics', 'connection'] as const).map((page) => ({
        path: page,
        resolve: ebayPage(page),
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
        resolve: platformPage('kleinanzeigen', () =>
          import('./preload-marketplace-listing-pages').then((m) =>
            page === 'connection' ? m.preloadKleinanzeigenAccounts : m.preloadKleinanzeigenListings,
          ),
        ),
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
        resolve: preparedPage(
          () => import('../deal-monitor/preload-deal-feed').then((m) => m.preloadDealFeed),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('../deal-monitor/deal-monitor.component').then(
            (module) => module.DealMonitorComponent,
          ),
      },
      {
        path: 'favorites',
        resolve: preparedPage(() =>
          import('../deal-monitor/preload-deal-feed').then((m) => m.preloadDealFavorites),
        ),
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
    resolve: preparedPage(
      () =>
        import('./components/vinted-monitor/preload-vinted-monitor').then(
          (m) => m.preloadVintedMonitor,
        ),
      { everyTime: true },
    ),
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
        resolve: vintedForm('listing-editor'),
        canDeactivate: [vintedListingEditorGuard],
        loadComponent: () =>
          import('./components/vinted-listing-editor/vinted-listing-editor.component').then(
            (module) => module.VintedListingEditorComponent,
          ),
      },
      {
        path: 'listings/relist-plan/:jobId',
        resolve: vintedPage('relist-plan'),
        canDeactivate: [vintedListingEditorGuard],
        loadComponent: () =>
          import('./components/vinted-listing-editor/vinted-listing-editor.component').then(
            (module) => module.VintedListingEditorComponent,
          ),
      },
      {
        path: 'listing-drafts/:draftId',
        resolve: vintedForm('listing-editor'),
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
        resolve: vintedForm('automatic-negotiation'),
        loadComponent: () =>
          import('./components/vinted-negotiation/vinted-negotiation.component').then(
            (module) => module.VintedNegotiationComponent,
          ),
      },
      {
        path: 'favorite-messages',
        resolve: vintedForm('favorite-messages'),
        loadComponent: () =>
          import('./components/vinted-favorite-messages/vinted-favorite-messages.component').then(
            (module) => module.VintedFavoriteMessagesComponent,
          ),
      },
      { path: '', redirectTo: 'accounts', pathMatch: 'full' },
      {
        path: 'setup',
        resolve: vintedPage('setup'),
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
        resolve: vintedForm('settings'),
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
        resolve: vintedPage('setup'),
        loadComponent: () =>
          import('./components/vinted-local-connect/vinted-local-connect.component').then(
            (module) => module.VintedLocalConnectComponent,
          ),
      },
      {
        path: 'connect/:connectionId',
        resolve: vintedPage('connect'),
        loadComponent: () =>
          import('./components/marketplace-connect/marketplace-connect.component').then(
            (m) => m.MarketplaceConnectComponent,
          ),
      },
      {
        path: 'listings/:connectionId/:entryId',
        resolve: vintedForm('listing-detail'),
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
      ...vintedSections.map((section) => ({
        path: section,
        resolve: vintedPage(section),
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
