import { Routes } from '@angular/router';
import { preparedPage } from '../../layout/prepared-page.resolver';

type PlatformPagePreload = keyof typeof import('./preload-platform-pages');
type PlatformSystemPreload = keyof typeof import('./preload-platform-system');

// Admindaten werden nie zwischengespeichert, deshalb bereitet jedes Öffnen frisch vor.
const platformPage = (name: PlatformPagePreload) =>
  preparedPage(() => import('./preload-platform-pages').then((m) => m[name]), { everyTime: true });
const systemPage = (name: PlatformSystemPreload) =>
  preparedPage(() => import('./preload-platform-system').then((m) => m[name]), {
    everyTime: true,
  });

/** Beim Wechsel zwischen den Unterpunkten bleiben Seite und Daten stehen. */
const onlyWhenOpened = () => false;

// Die Unterseiten der Administration stehen in der Seitenleiste
// (core/config/platform-admin-navigation.ts) und ersetzen dort das Hauptmenü.
export const platformAdminRoutes: Routes = [
  { path: '', redirectTo: 'overview', pathMatch: 'full' },
  ...['privacy', 'privacy/:section'].map((path) => ({
    path,
    title: 'Datenschutz · Flipbase',
    data: { admin: true },
    resolve: preparedPage(
      () =>
        import('../privacy-requests/preload-privacy-requests').then((m) =>
          m.preloadPrivacyRequests(true),
        ),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('../privacy-requests/privacy-requests.component').then(
        (m) => m.PrivacyRequestsComponent,
      ),
  })),
  { path: 'team', pathMatch: 'full', redirectTo: 'team/members' },
  {
    path: 'team/:section',
    resolve: platformPage('preloadPlatformTeam'),
    runGuardsAndResolvers: onlyWhenOpened,
    loadComponent: () =>
      import('./team/platform-team.component').then((m) => m.PlatformTeamComponent),
  },
  {
    path: 'faq',
    resolve: platformPage('preloadSupportFaq'),
    loadComponent: () =>
      import('./pages/support-faq/support-faq-admin.component').then(
        (m) => m.SupportFaqAdminComponent,
      ),
  },
  { path: 'community', pathMatch: 'full', redirectTo: 'community/tickets' },
  {
    path: 'community/:area',
    data: { admin: true },
    resolve: preparedPage(
      () =>
        import('../community/preload-community-page').then((m) =>
          m.preloadCommunity('/admin/community'),
        ),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('../community/community.component').then((m) => m.CommunityComponent),
  },
  {
    path: 'overview',
    resolve: systemPage('preloadPlatformOverview'),
    loadComponent: () =>
      import('./pages/platform-overview/platform-overview.component').then(
        (m) => m.PlatformOverviewComponent,
      ),
  },
  {
    path: 'system',
    resolve: systemPage('preloadPlatformSystem'),
    loadComponent: () =>
      import('./pages/platform-system/platform-system.component').then(
        (m) => m.PlatformSystemComponent,
      ),
  },
  {
    path: 'system/:area',
    resolve: systemPage('preloadPlatformErrorLog'),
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
    resolve: platformPage('preloadProxyIps'),
    loadComponent: () =>
      import('./pages/proxy-admin/proxy-admin.component').then((m) => m.ProxyAdminComponent),
  },
  {
    path: 'vinted-requests',
    resolve: platformPage('preloadRequestRuns'),
    loadComponent: () =>
      import('./pages/vinted-request-runs/vinted-request-runs.component').then(
        (m) => m.VintedRequestRunsComponent,
      ),
  },
  {
    path: 'vinted-catalog',
    resolve: platformPage('preloadListingCatalog'),
    loadComponent: () =>
      import('./pages/vinted-listing-catalog/vinted-listing-catalog.component').then(
        (m) => m.VintedListingCatalogComponent,
      ),
  },
  {
    path: 'server-storage',
    resolve: platformPage('preloadServerStorage'),
    loadComponent: () =>
      import('./pages/server-storage/server-storage.component').then(
        (component) => component.ServerStorageComponent,
      ),
  },
  { path: 'system-prompts', redirectTo: 'system-prompts/listing-rules', pathMatch: 'full' },
  {
    path: 'system-prompts/:prompt',
    resolve: platformPage('preloadSystemPrompts'),
    runGuardsAndResolvers: onlyWhenOpened,
    loadComponent: () =>
      import('./pages/ai-system-prompt/ai-system-prompt.component').then(
        (m) => m.AiSystemPromptComponent,
      ),
  },
  {
    path: 'partners',
    resolve: platformPage('preloadPartners'),
    loadComponent: () =>
      import('./pages/partner-management/partner-management.component').then(
        (m) => m.PartnerManagementComponent,
      ),
  },
  { path: 'applications', redirectTo: 'users/applications', pathMatch: 'full' },
  {
    path: 'users/applications',
    data: { applications: true },
    resolve: platformPage('preloadApplications'),
    loadComponent: () =>
      import('./pages/customer-panel/customer-panel.component').then(
        (m) => m.CustomerPanelComponent,
      ),
  },
  {
    path: 'users/profile/:account',
    resolve: platformPage('preloadCustomers'),
    loadComponent: () =>
      import('./pages/customer-panel/customer-panel.component').then(
        (m) => m.CustomerPanelComponent,
      ),
  },
  {
    path: 'users',
    resolve: platformPage('preloadCustomers'),
    loadComponent: () =>
      import('./pages/customer-panel/customer-panel.component').then(
        (m) => m.CustomerPanelComponent,
      ),
  },
  {
    path: 'users/:userId',
    resolve: platformPage('preloadUserUsage'),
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
