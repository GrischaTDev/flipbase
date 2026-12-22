import type { WorkspaceNavigationIcon } from './workspace-navigation';

export interface VintedNavigationItem {
  readonly path: string;
  readonly label: string;
  readonly icon: WorkspaceNavigationIcon;
  readonly ariaLabel?: string;
}

export interface VintedNavigationGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly VintedNavigationItem[];
}

export const VINTED_CREATE_LINK: VintedNavigationItem = {
  path: '/marketplaces/vinted/listings/new',
  label: 'Inserat erstellen',
  icon: 'tag',
};
export const VINTED_WORKSPACE_MAIN_LINKS: readonly VintedNavigationItem[] = [
  { path: '/marketplaces/vinted/overview', label: 'Übersicht', icon: 'dashboard' },
  { path: '/marketplaces/vinted/messages', label: 'Postfach', icon: 'shoppingBag' },
];
export const VINTED_MONITOR_LINK = {
  path: '/marketplaces/vinted/monitor',
  label: 'Vinted-Monitor',
  icon: 'activity',
  afterGroup: 'automations',
} as const;
export const VINTED_WORKSPACE_NAVIGATION_GROUPS: readonly VintedNavigationGroup[] = [
  {
    id: 'listings',
    label: 'Inserate',
    items: [
      { path: '/marketplaces/vinted/listings', label: 'Kleiderschrank', icon: 'tag' },
      { path: '/marketplaces/vinted/listing-drafts', label: 'Entwürfe', icon: 'bookOpen' },
      {
        path: '/marketplaces/vinted/media',
        label: 'Mediathek',
        ariaLabel: 'Vinted-Mediathek',
        icon: 'image',
      },
      { path: '/marketplaces/vinted/statistics', label: 'Statistik', icon: 'barChart' },
    ],
  },
  {
    id: 'shipping',
    label: 'Verkauf & Versand',
    items: [
      { path: '/marketplaces/vinted/sales', label: 'Verkäufe', icon: 'trendingUp' },
      { path: '/marketplaces/vinted/shipping-labels', label: 'Versandscheine', icon: 'truck' },
    ],
  },
  {
    id: 'automations',
    label: 'Automatisierungen',
    items: [
      {
        path: '/marketplaces/vinted/automatic-negotiation',
        label: 'Verhandlung',
        icon: 'handshake',
      },
      {
        path: '/marketplaces/vinted/favorite-messages',
        label: 'Favoritennachrichten',
        icon: 'messageCircle',
      },
    ],
  },
  {
    id: 'feed',
    label: 'Feed-Bot',
    items: [
      { path: '/marketplaces/vinted/feed', label: 'Feed', icon: 'bot' },
      { path: '/marketplaces/vinted/feed/favorites', label: 'Favoriten', icon: 'bookOpen' },
    ],
  },
  {
    id: 'account',
    label: 'Konto',
    items: [
      { path: '/marketplaces/vinted/accounts', label: 'Konten', icon: 'users' },
      { path: '/marketplaces/vinted/activity', label: 'Verlauf', icon: 'bookOpen' },
      {
        path: '/marketplaces/vinted/settings',
        label: 'Einstellungen',
        ariaLabel: 'Vinted-Einstellungen',
        icon: 'settings',
      },
    ],
  },
];

export const VINTED_WORKSPACE_NAVIGATION: readonly VintedNavigationItem[] = [
  VINTED_CREATE_LINK,
  ...VINTED_WORKSPACE_MAIN_LINKS,
  ...VINTED_WORKSPACE_NAVIGATION_GROUPS.flatMap((group) =>
    group.id === VINTED_MONITOR_LINK.afterGroup
      ? [...group.items, VINTED_MONITOR_LINK]
      : group.items,
  ),
];

export function isVintedWorkspaceRoute(url: string): boolean {
  const path = url.split(/[?#]/)[0];
  return path === '/marketplaces/vinted' || path.startsWith('/marketplaces/vinted/');
}

export function isVintedNavigationActive(path: string, url: string): boolean {
  const currentPath = url.split(/[?#]/)[0];
  if (path === '/marketplaces/vinted/feed') return currentPath === path;
  if (
    path === '/marketplaces/vinted/listings' &&
    currentPath === '/marketplaces/vinted/listings/new'
  )
    return false;
  return (
    currentPath === path ||
    (path === '/marketplaces/vinted/overview' && currentPath === '/marketplaces/vinted/profile') ||
    currentPath.startsWith(`${path}/`) ||
    (path === '/marketplaces/vinted/accounts' && currentPath === '/marketplaces/vinted')
  );
}
