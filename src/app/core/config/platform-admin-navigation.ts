import { AI_SYSTEM_PROMPT_PAGES } from './ai-system-prompt-pages';
import { PLATFORM_ERROR_AREAS } from './platform-error-areas';
import type { WorkspaceNavigationIcon } from './workspace-navigation';

export interface SubNavigationItem {
  readonly label: string;
  readonly path: string;
}

export interface PlatformAdminNavigationItem extends SubNavigationItem {
  readonly icon: WorkspaceNavigationIcon;
  /** Klappt unter dem Eintrag auf, solange einer seiner Pfade geöffnet ist. */
  readonly children?: readonly SubNavigationItem[];
}

/** Systemzustand mit je einer Detailseite für das Fehlerprotokoll eines Bereichs. */
const SYSTEM_HEALTH_NAVIGATION: readonly SubNavigationItem[] = [
  { label: 'Übersicht', path: '/admin/system' },
  ...PLATFORM_ERROR_AREAS.map((area) => ({
    label: area.label,
    path: `/admin/system/${area.slug}`,
  })),
];

/**
 * Die Seiten der Administration. Im Admin-Bereich ersetzt diese Liste die
 * Hauptnavigation der Seitenleiste. Die Reihenfolge hier ist die Reihenfolge im Menü.
 */
export const ADMIN_OVERVIEW: PlatformAdminNavigationItem = {
  label: 'Übersicht',
  path: '/admin/overview',
  icon: 'dashboard',
};

export const ADMIN_NAVIGATION_GROUPS: readonly {
  id: string;
  label: string;
  items: readonly PlatformAdminNavigationItem[];
}[] = [
  {
    id: 'system',
    label: 'Server & System',
    items: [
      {
        label: 'Systemzustand',
        path: '/admin/system',
        icon: 'activity',
        children: SYSTEM_HEALTH_NAVIGATION,
      },
      { label: 'Schnittstellen', path: '/admin/interfaces', icon: 'plug' },
      { label: 'Vinted-Abrufe', path: '/admin/vinted-requests', icon: 'activity' },
      { label: 'Server-Speicher', path: '/admin/server-storage', icon: 'hardDrive' },
      { label: 'Proxy-IPs', path: '/admin/proxy-ips', icon: 'database' },
    ],
  },
  {
    id: 'customers',
    label: 'Kunden & Vertrieb',
    items: [
      { label: 'Kundenverwaltung', path: '/admin/users', icon: 'users' },
      { label: 'Partner & Rabatte', path: '/admin/partners', icon: 'userPlus' },
      { label: 'Community & Support', path: '/admin/community', icon: 'messageCircle' },
      { label: 'Support-FAQ', path: '/admin/faq', icon: 'bookOpen' },
      { label: 'Datenschutz', path: '/admin/privacy', icon: 'shieldCheck' },
    ],
  },
  {
    id: 'team',
    label: 'Team & Rechte',
    items: [
      { label: 'Mitglieder', path: '/admin/team/members', icon: 'users' },
      { label: 'Rollen', path: '/admin/team/roles', icon: 'shieldCheck' },
      { label: 'Protokoll', path: '/admin/team/log', icon: 'activity' },
    ],
  },
  {
    id: 'application',
    label: 'Anwendung',
    items: [
      { label: 'Vinted-Katalog', path: '/admin/vinted-catalog', icon: 'tag' },
      {
        label: 'Systemprompts',
        path: '/admin/system-prompts',
        icon: 'bot',
        children: AI_SYSTEM_PROMPT_PAGES.map((page) => ({
          label: page.label,
          path: '/admin/system-prompts/' + page.slug,
        })),
      },
      { label: 'Referenzbibliothek', path: '/tools/brand-labels/admin', icon: 'bookOpen' },
    ],
  },
];

const PLATFORM_ADMIN_AREA_ROOTS = ['/admin', '/tools/brand-labels/admin'];

/** Liegt die Adresse im Admin-Bereich, der die Seitenleiste austauscht? */
export function isPlatformAdminRoute(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0];
  return PLATFORM_ADMIN_AREA_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}
