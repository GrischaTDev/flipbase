import { describe, expect, it } from 'vitest';
import { isAccountantPage } from './accountant-pages';

describe('Seiten für Steuerberater', () => {
  it('erlaubt Steuer, Auswertung und persönliche Einstellungen', () => {
    for (const url of [
      '/accounting',
      '/accounting?month=2026-11',
      '/analytics',
      '/settings',
      '/settings/account',
      '/settings/legal',
      '/settings/data/print',
      '/settings/ai-connections',
    ])
      expect(isAccountantPage(url), url).toBe(true);
  });

  it('sperrt Bearbeitungsseiten und Kontoeinstellungen', () => {
    for (const url of [
      '/dashboard',
      '/sales',
      '/purchases/new',
      '/expenses',
      '/accountingx',
      '/settings/team',
      '/settings/company',
      '/settings/subscription',
    ])
      expect(isAccountantPage(url), url).toBe(false);
  });
});
