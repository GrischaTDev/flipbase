import type { Routes } from '@angular/router';
import { preparedPage } from '../../layout/prepared-page.resolver';
import { SubscriptionProductsComponent } from './subscription-products.component';

export const SUBSCRIPTION_ROUTES: Routes = [
  {
    path: '',
    component: SubscriptionProductsComponent,
    children: [
      {
        path: '',
        pathMatch: 'full',
        resolve: preparedPage(() =>
          import('./preload-subscription-pages').then((m) => m.preloadPlanPage),
        ),
        loadComponent: () =>
          import('./subscription-plan-selection.component').then(
            (m) => m.SubscriptionPlanSelectionComponent,
          ),
      },
      {
        path: 'cloud-accounts',
        // Buchungen bleiben bis zum geprüften Abostand gesperrt; er wird vor jedem Öffnen gelesen.
        resolve: preparedPage(
          () => import('./preload-subscription-pages').then((m) => m.preloadPlanPage),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('./components/cloud-account-addons.component').then(
            (m) => m.CloudAccountAddonsComponent,
          ),
      },
      {
        path: 'credits',
        resolve: preparedPage(
          () => import('./preload-subscription-pages').then((m) => m.preloadCreditPage),
          { everyTime: true },
        ),
        data: { showOffers: true },
        loadComponent: () =>
          import('./components/account-credit-purchases.component').then(
            (m) => m.AccountCreditPurchasesComponent,
          ),
      },
      {
        path: 'sniper',
        resolve: preparedPage(() =>
          import('./preload-subscription-pages').then((m) => m.preloadPaymentLogos),
        ),
        loadComponent: () => import('./sniper-offer.component').then((m) => m.SniperOfferComponent),
      },
      { path: '**', redirectTo: '' },
    ],
  },
];
