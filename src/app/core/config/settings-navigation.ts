import { computed, type Signal } from '@angular/core';
import {
  LucideBell,
  LucideCreditCard,
  LucideBlocks,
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
import type { SectionMenu } from '../services/page-layout.service';
import { ACCOUNTANT_SETTINGS_SECTIONS } from './accountant-pages';
import { MASTER_DATA_NAVIGATION } from './workspace-navigation';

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
        label: 'KI-Apps',
        description: 'KI-Apps verbinden und Rechte ändern',
        icon: LucideBlocks,
      },
    ],
  },
  {
    id: 'settings-data',
    label: 'Daten & Rechtliches',
    items: [
      {
        path: MASTER_DATA_NAVIGATION.path,
        label: MASTER_DATA_NAVIGATION.label,
        description: 'Marken, Einkaufsquellen, Verkaufsplattformen und Verkäufer',
        icon: LucideDatabase,
      },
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
      if (item.path === MASTER_DATA_NAVIGATION.path) return newDesign;
      if (role === 'admin' && item.path === 'subscription') return false;
      return !newDesign || item.path !== 'store' || !shopActive;
    }),
  })).filter((group) => group.items.length > 0);
}

export function settingsUrl(path: string): string {
  return path.startsWith('/') ? path : '/settings/' + path;
}

export function settingsSectionMenu(
  source: Signal<readonly SettingsNavigationGroup[]>,
  activeId: Signal<string>,
): SectionMenu {
  const groups = computed(() =>
    source().map((group) => ({
      ...group,
      items: group.items.map((item) => ({
        ...item,
        id: item.path,
        path: settingsUrl(item.path),
      })),
    })),
  );
  return {
    title: 'Einstellungen',
    label: 'Einstellungsbereiche',
    groups,
    items: computed(() => groups().flatMap((group) => group.items)),
    activeId,
  };
}
