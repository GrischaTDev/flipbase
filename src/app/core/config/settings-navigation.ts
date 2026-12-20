import {
  LucideBell,
  LucideCreditCard,
  LucideLink,
  LucideMonitor,
  LucideHash,
  LucideBuilding2,
  LucideDatabase,
  LucideIconInput,
  LucidePackage,
  LucideScale,
  LucideStore,
  LucideUser,
  LucideUsers,
} from '@lucide/angular';
import type { WorkspaceRole } from '../models/flipbase.models';
import { ACCOUNTANT_SETTINGS_SECTIONS } from './accountant-pages';

export interface SettingsNavigationItem {
  readonly path: string;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIconInput;
}

interface SettingsNavigationGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly SettingsNavigationItem[];
}

export const SETTINGS_GROUPS: readonly SettingsNavigationGroup[] = [
  {
    id: 'settings-account',
    label: 'Konto & Unternehmen',
    items: [
      {
        path: 'account',
        label: 'Konto',
        description: 'Persönliche Daten & Sicherheit',
        icon: LucideUser,
      },
      {
        path: 'company',
        label: 'Unternehmen',
        description: 'Geschäfts- und Rechnungsdaten',
        icon: LucideBuilding2,
      },
      {
        path: 'subscription',
        label: 'Abonnement',
        description: 'Tarife und Rechnungen',
        icon: LucideCreditCard,
      },
      {
        path: 'team',
        label: 'Team & Rollen',
        description: 'Zugriffe verwalten',
        icon: LucideUsers,
      },
      {
        path: 'numbering',
        label: 'Nummernkreise',
        description: 'Formate und Zähler',
        icon: LucideHash,
      },
    ],
  },
  {
    id: 'settings-sales',
    label: 'Verkauf & Versand',
    items: [
      {
        path: 'marketplaces',
        label: 'Marktplätze',
        description: 'Verkaufskanäle und Kontoverbindungen',
        icon: LucideStore,
      },
      {
        path: 'shipping',
        label: 'Versand',
        description: 'Versanddienste anbinden',
        icon: LucidePackage,
      },
      {
        path: 'store',
        label: 'Online-Shop einrichten',
        description: 'Shop-System aktivieren',
        icon: LucideStore,
      },
    ],
  },
  {
    id: 'settings-app',
    label: 'App & Verbindungen',
    items: [
      { path: 'app', label: 'App', description: 'Persönliche Darstellung', icon: LucideMonitor },
      {
        path: 'notifications',
        label: 'Benachrichtigungen',
        description: 'Push und weitere Benachrichtigungen',
        icon: LucideBell,
      },
      {
        path: 'ai-connections',
        label: 'KI-Verbindung',
        description: 'Persönliche KI-Zugänge',
        icon: LucideLink,
      },
    ],
  },
  {
    id: 'settings-data',
    label: 'Daten & Rechtliches',
    items: [
      {
        path: 'data',
        label: 'Daten & Protokolle',
        description: 'Prüfprotokoll und Exporte',
        icon: LucideDatabase,
      },
      {
        path: 'legal',
        label: 'Rechtliches',
        description: 'Dokumente und Verträge',
        icon: LucideScale,
      },
    ],
  },
];

export function settingsGroups(
  role: WorkspaceRole | null,
  shopActive: boolean,
  newDesign: boolean,
) {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (role === 'member') return item.path === 'notifications';
      if (role === 'accountant') return ACCOUNTANT_SETTINGS_SECTIONS.includes(item.path);
      if (role === 'admin' && item.path === 'subscription') return false;
      return !newDesign || item.path !== 'store' || !shopActive;
    }),
  })).filter((group) => group.items.length > 0);
}
