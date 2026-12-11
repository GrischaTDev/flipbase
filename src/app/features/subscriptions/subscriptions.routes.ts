import type { Routes } from '@angular/router';
import { SubscriptionProductsComponent } from './subscription-products.component';

export const SUBSCRIPTION_ROUTES: Routes = [
  {
    path: '',
    component: SubscriptionProductsComponent,
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./subscription-plan-selection.component').then(
            (m) => m.SubscriptionPlanSelectionComponent,
          ),
      },
      {
        path: 'credits',
        data: { showOffers: true },
        loadComponent: () =>
          import('./components/account-credit-purchases.component').then(
            (m) => m.AccountCreditPurchasesComponent,
          ),
      },
      {
        path: 'sniper',
        loadComponent: () => import('./sniper-offer.component').then((m) => m.SniperOfferComponent),
      },
      { path: '**', redirectTo: '' },
    ],
  },
];
