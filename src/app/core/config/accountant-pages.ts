/**
 * Steuerberater haben nur Lesezugriff. In der App sehen sie deshalb nur
 * Auswertung, Steuer & DATEV-Export und ihre persönlichen Einstellungen.
 * Die Datenbank sperrt Änderungen unabhängig davon.
 */
export const ACCOUNTANT_HOME = '/accounting';

const ACCOUNTANT_PAGES = ['/accounting', '/analytics'] as const;

/** Einstellungsbereiche, die nur die eigene Person oder den Export betreffen. */
export const ACCOUNTANT_SETTINGS_SECTIONS: readonly string[] = [
  'account',
  'ai-connections',
  'notifications',
  'legal',
  'app',
  'data',
];

export function isAccountantPage(url: string): boolean {
  const path = url.split(/[?#]/u)[0];
  if (ACCOUNTANT_PAGES.some((page) => path === page || path.startsWith(`${page}/`))) return true;
  const settings = /^\/settings(?:\/([^/]+))?/u.exec(path);
  return settings !== null && (!settings[1] || ACCOUNTANT_SETTINGS_SECTIONS.includes(settings[1]));
}
