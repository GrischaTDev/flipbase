import { expiredSubscriptionGuard } from './features/subscriptions/expired-subscription.guard';
import { publicContractRoutes } from './features/subscriptions/public-contract.routes';
import { rememberReferral } from './features/subscriptions/models/referral-link';
import { inject } from '@angular/core';
import { workspaceShopGuard } from './core/guards/workspace-shop.guard';
import { Router, Routes, type Route } from '@angular/router';
import { unsavedEntryGuard } from './core/guards/unsaved-entry.guard';
import { authGuard, guestGuard } from './core/guards/auth.guard';
import { workspaceAccessGuard } from './core/guards/workspace-access.guard';
import { accountantPagesGuard } from './core/guards/accountant-pages.guard';
import { operatorGuard } from './core/guards/operator.guard';
import { preparedPage } from './layout/prepared-page.resolver';

const loadAccountShell = () =>
  import('./layout/account-shell/account-shell.component').then((m) => m.AccountShellComponent);
const loadCommunity = () =>
  import('./features/community/community.component').then((m) => m.CommunityComponent);

export const routes: Routes = [
  {
    path: 'r/:code',
    pathMatch: 'full',
    redirectTo: ({ params }) => {
      rememberReferral(params['code']);
      return '/plans';
    },
  },
  {
    path: 'offline',
    pathMatch: 'full',
    redirectTo: () => inject(Router).createUrlTree(['/purchases']),
  },
  {
    path: 'offline/purchases',
    pathMatch: 'full',
    redirectTo: () => inject(Router).createUrlTree(['/purchases']),
  },
  {
    path: 'push/open',
    loadComponent: () =>
      import('./features/settings/components/push-entry/push-entry.component').then(
        (module) => module.PushEntryComponent,
      ),
  },
  {
    path: 'privacy-requests',
    title: 'Datenschutzanfragen · Flipbase',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/privacy-requests/privacy-requests.component').then(
        (m) => m.PrivacyRequestsComponent,
      ),
  },
  {
    path: 'team',
    canActivateChild: [authGuard],
    loadComponent: loadAccountShell,
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/platform-admin/team/team-access.component').then(
            (m) => m.TeamAccessComponent,
          ),
      },
      {
        path: 'community/:area',
        data: { admin: true, accountOnly: true },
        loadComponent: loadCommunity,
      },
    ],
  },
  { path: 'support', pathMatch: 'full', redirectTo: 'support/tickets' },
  {
    path: 'support',
    canActivateChild: [authGuard],
    loadComponent: loadAccountShell,
    children: [{ path: ':area', data: { accountOnly: true }, loadComponent: loadCommunity }],
  },
  // Ausschließlich die Tarifwahl und Aborückkehr sind nach Ablauf ohne App-Rahmen erreichbar.
  ...['plans', 'settings/subscription'].map((path): Route => ({
    path,
    pathMatch: 'full',
    canMatch: [expiredSubscriptionGuard],
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/subscriptions/expired-subscription.component').then(
        (m) => m.ExpiredSubscriptionComponent,
      ),
  })),
  {
    path: 'beta-ended',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/auth/beta-ended/beta-ended.component').then((m) => m.BetaEndedComponent),
  },
  ...publicContractRoutes,
  // Kundenansicht des Shops.
  //
  // Bewusst hinter der Anmeldung, obwohl es eine Ladenfront ist: Zahlungen sind
  // derzeit vorgetaeuscht (jede Zahlung meldet Erfolg, ohne dass Geld fliesst),
  // und Impressum, USt-IdNr. und Rechtstexte sind Platzhalter. Oeffentlich
  // erreichbar waere das ein geschaeftsmaessiger Auftritt mit erfundenen
  // Pflichtangaben. Der Shop zieht spaeter auf eine eigene Domain um; bis dahin
  // sieht ihn nur, wer angemeldet ist.
  {
    path: 'shop',
    canActivate: [authGuard, workspaceAccessGuard],
    canActivateChild: [workspaceAccessGuard],
    loadComponent: () =>
      import('./features/store/store-layout/store-layout.component').then(
        (m) => m.StoreLayoutComponent,
      ),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/store/pages/store-catalog/store-catalog.component').then(
            (m) => m.StoreCatalogComponent,
          ),
      },
      {
        path: 'item/:id/:handle',
        loadComponent: () =>
          import('./features/store/pages/store-item-detail/store-item-detail.component').then(
            (m) => m.StoreItemDetailComponent,
          ),
      },
      {
        path: 'item/:id',
        loadComponent: () =>
          import('./features/store/pages/store-item-detail/store-item-detail.component').then(
            (m) => m.StoreItemDetailComponent,
          ),
      },
      {
        path: 'checkout',
        loadComponent: () =>
          import('./features/store/pages/store-checkout/store-checkout.component').then(
            (m) => m.StoreCheckoutComponent,
          ),
      },
      {
        path: 'order-success/:orderId',
        loadComponent: () =>
          import('./features/store/pages/store-order-success/store-order-success.component').then(
            (m) => m.StoreOrderSuccessComponent,
          ),
      },
    ],
  },

  // Auth Routes
  {
    path: 'auth',
    children: [
      {
        path: 'ai-connection',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/auth/ai-connection/ai-connection-consent.component').then(
            (m) => m.AiConnectionConsentComponent,
          ),
      },
      {
        path: 'login',
        canActivate: [guestGuard],
        loadComponent: () =>
          import('./features/auth/login/login.component').then((m) => m.LoginComponent),
      },
      {
        path: 'register',
        redirectTo: 'login',
        pathMatch: 'full',
      },
      {
        path: 'set-password',
        loadComponent: () =>
          import('./features/auth/set-password/set-password.component').then(
            (m) => m.SetPasswordComponent,
          ),
      },
      {
        path: 'discord-callback',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/beta-discord/pages/discord-callback/discord-callback.component').then(
            (m) => m.DiscordCallbackComponent,
          ),
      },
      {
        path: '',
        redirectTo: 'login',
        pathMatch: 'full',
      },
    ],
  },

  {
    path: 'onboarding/discord',
    canActivate: [authGuard, workspaceAccessGuard],
    loadComponent: () =>
      import('./features/beta-discord/pages/discord-onboarding/discord-onboarding.component').then(
        (m) => m.DiscordOnboardingComponent,
      ),
  },

  // Protected Admin OS Dashboard & Workspace
  {
    path: '',
    loadComponent: () => import('./layout/shell/shell.component').then((m) => m.ShellComponent),
    canActivate: [authGuard, workspaceAccessGuard],
    canActivateChild: [workspaceAccessGuard, accountantPagesGuard],
    children: [
      { path: 'community', pathMatch: 'full', redirectTo: 'community/home' },
      {
        path: 'community/:area',
        loadComponent: loadCommunity,
      },
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
      },
      { path: 'store', pathMatch: 'full', redirectTo: 'store/overview' },
      {
        path: 'store/overview',
        loadComponent: () =>
          import('./features/store/pages/shop-overview/shop-overview.component').then(
            (m) => m.ShopOverviewComponent,
          ),
      },
      { path: 'store/settings', pathMatch: 'full', redirectTo: 'settings/store' },
      {
        path: 'store/orders',
        loadComponent: () =>
          import('./features/store/pages/store-orders/store-orders.component').then(
            (module) => module.StoreOrdersComponent,
          ),
      },
      {
        path: 'purchases',
        resolve: preparedPage(() =>
          import('./features/purchases/preload-purchases-page').then((m) => m.preloadPurchasesPage),
        ),
        loadComponent: () =>
          import('./features/purchases/purchases.component').then((m) => m.PurchasesComponent),
      },
      {
        path: 'purchases/new',
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('./features/purchases/pages/purchase-create/purchase-create.component').then(
            (m) => m.PurchaseCreateComponent,
          ),
      },
      {
        path: 'purchases/:id/edit',
        canDeactivate: [unsavedEntryGuard],
        data: { edit: true },
        loadComponent: () =>
          import('./features/purchases/pages/purchase-detail/purchase-detail.component').then(
            (m) => m.PurchaseDetailComponent,
          ),
      },
      {
        path: 'purchases/:id/print',
        loadComponent: () =>
          import('./features/purchases/pages/purchase-print/purchase-print.component').then(
            (m) => m.PurchasePrintComponent,
          ),
      },
      {
        path: 'purchases/:id',
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('./features/purchases/pages/purchase-detail/purchase-detail.component').then(
            (m) => m.PurchaseDetailComponent,
          ),
      },
      {
        path: 'inventory/new',
        redirectTo: '/catalog/new',
      },
      {
        path: 'inventory/:id',
        canActivate: [workspaceShopGuard],
        loadComponent: () =>
          import('./features/inventory/pages/item-detail/item-detail.component').then(
            (m) => m.ItemDetailComponent,
          ),
      },
      { path: 'inventory', pathMatch: 'full', redirectTo: '/catalog?view=stock' },
      {
        path: 'catalog',
        canActivate: [workspaceShopGuard],
        loadComponent: () =>
          import('./features/catalog/catalog.component').then((m) => m.CatalogComponent),
      },
      {
        path: 'catalog/new',
        canActivate: [workspaceShopGuard],
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('./features/catalog/pages/product-detail/product-detail.component').then(
            (m) => m.ProductDetailComponent,
          ),
      },
      {
        path: 'catalog/brands',
        pathMatch: 'full',
        redirectTo: '/master-data/brands',
      },
      {
        path: 'catalog/:id',
        canActivate: [workspaceShopGuard],
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('./features/catalog/pages/product-detail/product-detail.component').then(
            (m) => m.ProductDetailComponent,
          ),
      },
      {
        path: 'research',
        loadComponent: () =>
          import('./features/research/research.component').then((m) => m.ResearchComponent),
      },
      // Frühere Tool-Adressen bleiben einschließlich Filtern und Fragmenten erreichbar.
      ...['deal-monitor', 'vinted-bot', 'vinted-bot/filters'].map<Route>((path) => ({
        path,
        pathMatch: 'full',
        redirectTo: ({ queryParams, fragment }) =>
          inject(Router).createUrlTree(['/marketplaces/vinted/feed'], {
            queryParams,
            fragment: fragment ?? undefined,
          }),
      })),
      {
        path: 'vinted-bot/favorites',
        pathMatch: 'full',
        redirectTo: ({ queryParams, fragment }) =>
          inject(Router).createUrlTree(['/marketplaces/vinted/feed/favorites'], {
            queryParams,
            fragment: fragment ?? undefined,
          }),
      },
      {
        path: 'deal-calculator/ebay',
        pathMatch: 'full',
        redirectTo: ({ queryParams, fragment }) =>
          inject(Router).createUrlTree(['/marketplaces/ebay/fee-calculator'], {
            queryParams,
            fragment: fragment ?? undefined,
          }),
      },
      {
        path: 'deal-calculator',
        loadComponent: () =>
          import('./features/deal-calculator/deal-calculator.component').then(
            (m) => m.DealCalculatorComponent,
          ),
      },
      {
        path: 'maintenance/:feature',
        loadComponent: () =>
          import('./features/maintenance/maintenance.component').then(
            (m) => m.MaintenanceComponent,
          ),
      },
      {
        path: 'marketplaces',
        loadChildren: () =>
          import('./features/marketplaces/marketplaces.routes').then((m) => m.MARKETPLACES_ROUTES),
      },
      {
        path: 'listings',
        loadChildren: () =>
          import('./features/listings/listings.routes').then((routes) => routes.LISTINGS_ROUTES),
      },
      {
        path: 'image-optimizer',
        loadComponent: () =>
          import('./features/image-optimizer/image-optimizer.component').then(
            (m) => m.ImageOptimizerComponent,
          ),
      },
      {
        path: 'sales/ebay/:connectionId/:orderId',
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('./features/sales/pages/ebay-sale-review/ebay-sale-review.component').then(
            (m) => m.EbaySaleReviewComponent,
          ),
      },
      {
        path: 'sales/new',
        canDeactivate: [unsavedEntryGuard],
        loadComponent: () =>
          import('./features/sales/pages/sale-create/sale-create.component').then(
            (m) => m.SaleCreateComponent,
          ),
      },
      {
        path: 'sales',
        resolve: preparedPage(() =>
          import('./features/sales/preload-sales-page').then((m) => m.preloadSalesPage),
        ),
        loadComponent: () =>
          import('./features/sales/sales.component').then((m) => m.SalesComponent),
      },
      {
        path: 'sellers',
        pathMatch: 'full',
        redirectTo: '/master-data/sellers',
      },
      {
        path: 'expenses',
        loadComponent: () =>
          import('./features/expenses/expenses.component').then((m) => m.ExpensesComponent),
      },
      {
        path: 'analytics',
        loadComponent: () =>
          import('./features/analytics/analytics.component').then((m) => m.AnalyticsComponent),
      },
      {
        path: 'accounting',
        resolve: preparedPage(() =>
          import('./features/accounting/preload-accounting-page').then(
            (m) => m.preloadAccountingPage,
          ),
        ),
        loadComponent: () =>
          import('./features/accounting/accounting.component').then((m) => m.AccountingComponent),
      },
      {
        path: 'fulfillment',
        resolve: preparedPage(() =>
          import('./features/fulfillment/preload-shipping-page').then((m) => m.preloadShippingPage),
        ),
        loadComponent: () =>
          import('./features/fulfillment/shipping.component').then((m) => m.ShippingComponent),
      },
      {
        path: 'master-data',
        loadChildren: () =>
          import('./features/master-data/master-data.routes').then((m) => m.MASTER_DATA_ROUTES),
      },
      {
        path: 'plans',
        loadChildren: () =>
          import('./features/subscriptions/subscriptions.routes').then(
            (m) => m.SUBSCRIPTION_ROUTES,
          ),
      },
      {
        path: 'settings',
        loadChildren: () =>
          import('./features/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
      // Betreiberbereich fuer die Beta-Bewerbungen.
      //
      // Bewusst innerhalb der Shell: Der Menuepunkt steht in der Seitenleiste,
      // und eine Seite ohne Seitenleiste liesse den Betreiber ohne Weg zurueck
      // stehen. Der spaetere Umzug in eine eigene Anwendung bleibt trotzdem ein
      // Verschieben - der Bereich selbst haengt an nichts aus der Shell, er
      // importiert nur aus core/ und shared/.
      {
        path: 'admin',
        canActivate: [operatorGuard],
        loadChildren: () =>
          import('./features/platform-admin/platform-admin.routes').then(
            (m) => m.platformAdminRoutes,
          ),
      },
      {
        path: 'tools/brand-labels',
        loadChildren: () =>
          import('./features/brand-labels/brand-labels.routes').then(
            (module) => module.brandLabelRoutes,
          ),
      },
      {
        path: '',
        redirectTo: 'dashboard',
        pathMatch: 'full',
      },
    ],
  },
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];
