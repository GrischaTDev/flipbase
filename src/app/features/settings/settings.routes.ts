import { Routes } from '@angular/router';
import { unsavedEntryGuard } from '../../core/guards/unsaved-entry.guard';
import { preparedPage } from '../../layout/prepared-page.resolver';

export const SETTINGS_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./settings-shell/settings-shell.component').then((m) => m.SettingsShellComponent),
    children: [
      { path: '', redirectTo: 'account', pathMatch: 'full' },
      {
        path: 'subscription',
        resolve: preparedPage(() =>
          import('../subscriptions/preload-subscription-pages').then(
            (m) => m.preloadSubscriptionSettings,
          ),
        ),
        loadComponent: () =>
          import('../subscriptions/subscription-settings.component').then(
            (m) => m.SubscriptionSettingsComponent,
          ),
      },
      {
        path: 'legal',
        resolve: preparedPage(
          () =>
            import('./pages/legal-settings/preload-legal-settings').then(
              (m) => m.preloadLegalSettings,
            ),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('./pages/legal-settings/legal-settings.component').then(
            (m) => m.LegalSettingsComponent,
          ),
      },
      {
        path: 'ai-connections',
        resolve: preparedPage(
          () =>
            import('./pages/ai-connections/preload-ai-connections').then(
              (m) => m.preloadAiConnections,
            ),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('./pages/ai-connections/ai-connections.component').then(
            (m) => m.AiConnectionsComponent,
          ),
      },
      {
        path: 'account',
        loadComponent: () =>
          import('./pages/account-settings/account-settings.component').then(
            (m) => m.AccountSettingsComponent,
          ),
      },
      {
        path: 'company',
        canDeactivate: [unsavedEntryGuard],
        data: { unsavedEntryLocked: false },
        resolve: preparedPage(() =>
          import('./pages/company-settings/preload-company-settings').then(
            (m) => m.preloadCompanySettings,
          ),
        ),
        loadComponent: () =>
          import('./pages/company-settings/company-settings.component').then(
            (m) => m.CompanySettingsComponent,
          ),
      },
      {
        path: 'numbering',
        canDeactivate: [unsavedEntryGuard],
        resolve: preparedPage(
          () =>
            import('./pages/numbering-settings/preload-numbering-settings').then(
              (m) => m.preloadNumberingSettings,
            ),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('./pages/numbering-settings/numbering-settings.component').then(
            (m) => m.NumberingSettingsComponent,
          ),
      },
      {
        path: 'team',
        resolve: preparedPage(() =>
          import('./pages/team-settings/preload-team-settings').then((m) => m.preloadTeamSettings),
        ),
        loadComponent: () =>
          import('./pages/team-settings/team-settings.component').then(
            (m) => m.TeamSettingsComponent,
          ),
      },
      {
        path: 'marketplaces',
        resolve: preparedPage(() =>
          import('./pages/marketplaces-settings/preload-marketplaces-settings').then(
            (m) => m.preloadMarketplacesSettings,
          ),
        ),
        loadComponent: () =>
          import('./pages/marketplaces-settings/marketplaces-settings.component').then(
            (m) => m.MarketplacesSettingsComponent,
          ),
      },
      {
        path: 'notifications',
        resolve: preparedPage(() =>
          import('./pages/notification-settings/preload-notification-settings').then(
            (m) => m.preloadNotificationSettings,
          ),
        ),
        loadComponent: () =>
          import('./pages/notification-settings/notification-settings.component').then(
            (m) => m.NotificationSettingsComponent,
          ),
      },
      {
        path: 'store',
        resolve: preparedPage(() =>
          import('./pages/store-settings/preload-store-settings').then(
            (m) => m.preloadStoreSettings,
          ),
        ),
        loadComponent: () =>
          import('./pages/store-settings/store-settings.component').then(
            (m) => m.StoreSettingsComponent,
          ),
      },
      {
        path: 'shipping',
        resolve: preparedPage(() =>
          import('./pages/shipping-settings/preload-shipping-settings').then(
            (m) => m.preloadShippingSettings,
          ),
        ),
        loadComponent: () =>
          import('./pages/shipping-settings/shipping-settings.component').then(
            (m) => m.ShippingSettingsComponent,
          ),
      },
      {
        path: 'app',
        loadComponent: () =>
          import('./pages/app-settings/app-settings.component').then((m) => m.AppSettingsComponent),
      },
      {
        path: 'data',
        resolve: preparedPage(
          () =>
            import('./pages/data-and-audit/preload-data-and-audit').then(
              (m) => m.preloadDataAndAudit,
            ),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('./pages/data-and-audit/data-and-audit.component').then(
            (m) => m.DataAndAuditComponent,
          ),
      },
      {
        path: 'data/print',
        resolve: preparedPage(
          () => import('./pages/audit-print/preload-audit-print').then((m) => m.preloadAuditPrint),
          { everyTime: true },
        ),
        loadComponent: () =>
          import('./pages/audit-print/audit-print.component').then((m) => m.AuditPrintComponent),
      },
      { path: '**', redirectTo: 'account' },
    ],
  },
];
