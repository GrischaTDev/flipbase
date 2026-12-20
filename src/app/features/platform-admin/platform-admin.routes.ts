import { Routes } from '@angular/router';

// Die Unterseiten der Administration stehen in der Seitenleiste
// (core/config/platform-admin-navigation.ts) und ersetzen dort das Hauptmenü.
export const platformAdminRoutes: Routes = [
  { path: '', redirectTo: 'overview', pathMatch: 'full' },
  ...['privacy', 'privacy/:section'].map((path) => ({
    path,
    title: 'Datenschutz · Flipbase',
    data: { admin: true },
    loadComponent: () =>
      import('../privacy-requests/privacy-requests.component').then(
        (m) => m.PrivacyRequestsComponent,
      ),
  })),
  { path: 'team', pathMatch: 'full', redirectTo: 'team/members' },
  {
    path: 'team/:section',
    loadComponent: () =>
      import('./team/platform-team.component').then((m) => m.PlatformTeamComponent),
  },
  {
    path: 'faq',
    loadComponent: () =>
      import('./pages/support-faq/support-faq-admin.component').then(
        (m) => m.SupportFaqAdminComponent,
      ),
  },
  { path: 'community', pathMatch: 'full', redirectTo: 'community/tickets' },
  {
    path: 'community/:area',
    data: { admin: true },
    loadComponent: () =>
      import('../community/community.component').then((m) => m.CommunityComponent),
  },
  {
    path: 'overview',
    loadComponent: () =>
      import('./pages/platform-overview/platform-overview.component').then(
        (m) => m.PlatformOverviewComponent,
      ),
  },
  {
    path: 'system',
    loadComponent: () =>
      import('./pages/platform-system/platform-system.component').then(
        (m) => m.PlatformSystemComponent,
      ),
  },
  {
    path: 'system/:area',
    loadComponent: () =>
      import('./pages/platform-error-log/platform-error-log.component').then(
        (m) => m.PlatformErrorLogComponent,
      ),
  },
  {
    path: 'interfaces',
    loadComponent: () =>
      import('./pages/provider-interfaces/provider-interfaces.component').then(
        (m) => m.ProviderInterfacesComponent,
      ),
  },
  {
    path: 'proxy-ips',
    title: 'Proxy-IPs · Flipbase',
    loadComponent: () =>
      import('./pages/proxy-admin/proxy-admin.component').then((m) => m.ProxyAdminComponent),
  },
  {
    path: 'vinted-requests',
    loadComponent: () =>
      import('./pages/vinted-request-runs/vinted-request-runs.component').then(
        (m) => m.VintedRequestRunsComponent,
      ),
  },
  {
    path: 'vinted-catalog',
    loadComponent: () =>
      import('./pages/vinted-listing-catalog/vinted-listing-catalog.component').then(
        (m) => m.VintedListingCatalogComponent,
      ),
  },
  {
    path: 'server-storage',
    loadComponent: () =>
      import('./pages/server-storage/server-storage.component').then(
        (component) => component.ServerStorageComponent,
      ),
  },
  { path: 'system-prompts', redirectTo: 'system-prompts/listing-rules', pathMatch: 'full' },
  {
    path: 'system-prompts/:prompt',
    loadComponent: () =>
      import('./pages/ai-system-prompt/ai-system-prompt.component').then(
        (m) => m.AiSystemPromptComponent,
      ),
  },
  {
    path: 'partners',
    loadComponent: () =>
      import('./pages/partner-management/partner-management.component').then(
        (m) => m.PartnerManagementComponent,
      ),
  },
  { path: 'applications', redirectTo: 'users/applications', pathMatch: 'full' },
  {
    path: 'users/applications',
    data: { applications: true },
    loadComponent: () =>
      import('./pages/customer-panel/customer-panel.component').then(
        (m) => m.CustomerPanelComponent,
      ),
  },
  {
    path: 'users/profile/:account',
    loadComponent: () =>
      import('./pages/customer-panel/customer-panel.component').then(
        (m) => m.CustomerPanelComponent,
      ),
  },
  {
    path: 'users',
    loadComponent: () =>
      import('./pages/customer-panel/customer-panel.component').then(
        (m) => m.CustomerPanelComponent,
      ),
  },
  {
    path: 'users/:userId',
    loadComponent: () =>
      import('./pages/platform-user-usage/platform-user-usage.component').then(
        (m) => m.PlatformUserUsageComponent,
      ),
  },
  // Frühere Adressen der zentralen Bot-Verwaltung führen zum Systemzustand.
  { path: 'vinted-bot', redirectTo: '/admin/system', pathMatch: 'full' },
  { path: 'vinted-bot/:page', redirectTo: '/admin/system', pathMatch: 'full' },
  { path: 'queries', redirectTo: '/admin/system', pathMatch: 'full' },
  { path: 'operation', redirectTo: '/admin/system', pathMatch: 'full' },
  { path: 'categories', redirectTo: '/admin/system', pathMatch: 'full' },
];
