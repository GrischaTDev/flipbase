import { describe, expect, it } from 'vitest';
import {
  presentVintedCloudStatus,
  vintedAccountBanBadge,
  vintedAccountBanDaysLeft,
  vintedAccountBanLabel,
  vintedAccountBanNotice,
} from './marketplace-presentation';

describe('Schild eines Vinted-Cloud-Kontos', () => {
  it('zeigt ohne Abrufstörung den Verbindungsstatus', () => {
    expect(presentVintedCloudStatus('connected', null)).toEqual({
      label: 'Verbunden',
      tone: 'success',
    });
    expect(presentVintedCloudStatus('connected', { enabled: true, pausedReason: null })).toEqual({
      label: 'Verbunden',
      tone: 'success',
    });
    // Eine bewusst pausierte Automatik ist keine Störung.
    expect(
      presentVintedCloudStatus('connected', { enabled: false, pausedReason: null }).label,
    ).toBe('Verbunden');
  });

  it('zeigt bei gestörtem Abruf den schlechteren Zustand', () => {
    expect(
      presentVintedCloudStatus('connected', { enabled: false, pausedReason: 'needs_login' }),
    ).toEqual({ label: 'Anmeldung erforderlich', tone: 'critical' });
    expect(
      presentVintedCloudStatus('connected', { enabled: true, pausedReason: 'needs_login' }),
    ).toEqual({ label: 'Abruf wartet', tone: 'caution' });
    expect(
      presentVintedCloudStatus('connected', { enabled: false, pausedReason: 'challenge' }).label,
    ).toBe('Prüfung erforderlich');
    expect(
      presentVintedCloudStatus('connected', { enabled: false, pausedReason: 'forbidden' }).label,
    ).toBe('Abruf abgelehnt');
    expect(
      presentVintedCloudStatus('connected', { enabled: false, pausedReason: 'retry_limit' }).label,
    ).toBe('Abruf angehalten');
    expect(
      presentVintedCloudStatus('connected', { enabled: true, pausedReason: 'network' }),
    ).toEqual({ label: 'Abruf wartet', tone: 'caution' });
  });

  it('lässt einen nicht verbundenen Status unverändert', () => {
    expect(
      presentVintedCloudStatus('paused', { enabled: false, pausedReason: 'needs_login' }).label,
    ).toBe('Pausiert');
    expect(presentVintedCloudStatus('needs_login', null).label).toBe('Anmeldung ausstehend');
  });

  it('zeigt eine erkannte Vinted-Kontosperre vor dem normalen Verbindungsstatus', () => {
    expect(
      presentVintedCloudStatus('connected', { enabled: true, pausedReason: null }, true),
    ).toEqual({ label: 'Bei Vinted gesperrt', tone: 'critical' });
    expect(presentVintedCloudStatus('disconnected', null, true)).toEqual({
      label: 'Getrennt',
      tone: 'neutral',
    });
  });
});

describe('Befristete und dauerhafte Vinted-Kontosperre', () => {
  const now = Date.parse('2026-12-17T16:00:00.000Z');

  it('zählt Resttage aufgerundet und erkennt dauerhafte Sperren ohne Ende', () => {
    expect(vintedAccountBanDaysLeft('2026-12-22T00:00:00.000Z', now)).toBe(5);
    expect(vintedAccountBanDaysLeft('2026-12-18T00:00:00.000Z', now)).toBe(1);
    expect(vintedAccountBanDaysLeft('2026-12-17T00:00:00.000Z', now)).toBe(0);
    expect(vintedAccountBanDaysLeft(null, now)).toBeNull();
    expect(vintedAccountBanDaysLeft('kein Datum', now)).toBeNull();
  });

  it('zeigt bei befristeter Sperre die Resttage statt „gesperrt“', () => {
    expect(vintedAccountBanLabel('2026-12-22T00:00:00.000Z', now)).toBe('Gesperrt · noch 5 Tage');
    expect(vintedAccountBanLabel('2026-12-18T00:00:00.000Z', now)).toBe('Gesperrt · noch 1 Tag');
    expect(vintedAccountBanLabel('2026-12-17T00:00:00.000Z', now)).toBe('Vorübergehend gesperrt');
    expect(vintedAccountBanLabel(null, now)).toBe('Bei Vinted gesperrt');
    expect(vintedAccountBanBadge('2026-12-22T00:00:00.000Z', now)).toBe(
      'Konto gesperrt · noch 5 Tage',
    );
    expect(vintedAccountBanBadge(null, now)).toBe('Konto gesperrt');
    expect(
      presentVintedCloudStatus('connected', null, true, '2099-01-01T00:00:00.000Z').label,
    ).toMatch(/^Gesperrt · noch \d+ Tage$/);
  });

  it('nennt im Hinweis, ob Abrufe weiterlaufen oder die Automatik ruht', () => {
    expect(vintedAccountBanNotice('2026-12-22T00:00:00.000Z', now)).toContain(
      'noch 5 Tage gesperrt (bis 22.12.2026). Abrufe laufen weiter',
    );
    expect(vintedAccountBanNotice(null, now)).toContain('dauerhaft gesperrt');
    expect(vintedAccountBanNotice(null, now)).toContain('auf eigene Gefahr');
    expect(vintedAccountBanNotice('2026-12-17T00:00:00.000Z', now)).toContain('abgelaufen');
  });
});
