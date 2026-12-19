import { describe, expect, it } from 'vitest';
import {
  formatCountdown,
  isVintedRequestAccountActive,
  parseVintedRequestAccounts,
  vintedRequestAccountStatus,
} from './vinted-request-accounts';

const now = Date.parse('2026-12-19T12:00:00Z');
const run = {
  id: 1,
  started_at: '2026-12-19T11:55:00Z',
  account_label: 'Konto A',
  method: 'direct',
  result: 'ok',
  duration_ms: 1900,
};
function account(overrides: Record<string, unknown> = {}) {
  return parseVintedRequestAccounts([
    {
      id: 'a',
      label: 'Konto A',
      enabled: true,
      intervalMinutes: 5,
      nextDueAt: '2026-12-19T12:02:07Z',
      pausedReason: null,
      activity: null,
      runs: [run],
      ...overrides,
    },
  ])[0]!;
}
const status = (overrides?: Record<string, unknown>) =>
  vintedRequestAccountStatus(account(overrides), now)?.label ?? null;

describe('vinted-request-accounts', () => {
  it('meldet nur Abweichungen vom planmäßigen Ablauf', () => {
    expect(status()).toBeNull();
    expect(status({ activity: 'running' })).toBe('Läuft gerade');
    expect(status({ activity: 'queued' })).toBe('Wartet');
    expect(status({ runs: [{ ...run, result: 'blocked' }] })).toBe('Blockiert');
    expect(status({ enabled: false, pausedReason: 'needs_login' })).toBe('Anmeldung nötig');
  });

  it('wertet den planmäßigen Wechsel zu Chrome nicht als Problem', () => {
    expect(status({ runs: [{ ...run, result: 'token_short' }] })).toBeNull();
  });

  it('gilt erst nach zwei Minuten Wartezeit als überfällig', () => {
    const due = { nextDueAt: '2026-12-19T11:58:30Z' };
    expect(status(due)).toBeNull();
    expect(isVintedRequestAccountActive(account(due), now)).toBe(true);
    const late = { nextDueAt: '2026-12-19T11:57:30Z' };
    expect(status(late)).toBe('Überfällig');
    expect(isVintedRequestAccountActive(account(late), now)).toBe(false);
  });

  it('zählt die Restzeit herunter und bleibt bei null stehen', () => {
    expect(formatCountdown(now + 127_000, now)).toBe('2:07');
    expect(formatCountdown(now - 5_000, now)).toBe('0:00');
  });

  it('lehnt eine unerwartete Antwort ab', () => {
    expect(() => parseVintedRequestAccounts(null)).toThrow('ungültig');
  });
});
