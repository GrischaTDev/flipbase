import { describe, expect, it } from 'vitest';
import {
  parsePlatformErrorEvents,
  groupListingErrors,
  platformErrorAreaBySlug,
  platformErrorCodeLabel,
  platformErrorSourceLabel,
} from './platform-error-log';

describe('Fehlerprotokoll', () => {
  it('bündelt nur Wiederholungen desselben Auftrags und Schritts und erhält Direktlinks', () => {
    const rows = parsePlatformErrorEvents(
      ['7', '7', '8'].map((referenceId, id) => ({
        referenceId,
        id,
        source: 'marketplace_listing_jobs',
        code: 'provider_unavailable',
        occurredAt: '2026-12-15T10:00:00Z',
        detail: { stage: 'category_open_covered' },
      })),
    );
    const result = groupListingErrors(rows, 1);
    expect(result.map((event) => event.id)).toEqual([1, 2]);
    expect(result[0].diagnosis).toContain('2×');
    expect(rows[1].diagnosis).not.toContain('2×');
  });
  it('unterscheidet verdeckte Felder, Markenauswahl und Auftragsstatus', () => {
    const [category, brand] = parsePlatformErrorEvents(
      ['category_open_covered', 'brand_match'].map((stage, id) => ({
        id,
        occurredAt: '2026-12-15T10:00:00Z',
        code: 'provider_unavailable',
        detail: { stage, state: 'failed', fields: { condition: true } },
      })),
    );
    expect(category.diagnosis).toContain('verdeckt');
    expect(category.detail).toContainEqual({ label: 'Auftragsstatus', value: 'Fehlgeschlagen' });
    expect(category.fields).toContainEqual({ label: 'Zustand', value: 'Belegt' });
    expect(brand.diagnosis).toContain('Markenauswahl');
  });
  it('übersetzt Zeilen mit lesbaren Details und verwirft unbrauchbare Einträge', () => {
    const events = parsePlatformErrorEvents([
      {
        id: 7,
        occurredAt: '2026-11-06T15:26:12Z',
        severity: 'error',
        source: 'marketplace_operations',
        code: 'cleanup',
        message: null,
        accountLabel: 'Wiehen Store',
        workspaceName: 'Flipbase',
        userEmail: null,
        referenceId: '84eeb3be',
        detail: { authorization_kind: 'scheduled_read', stage: 'cleanup', nested: { a: 1 } },
      },
      { id: 'x', occurredAt: '2026-11-06T15:26:12Z', code: 'cleanup' },
      { id: 8, occurredAt: '', code: 'cleanup' },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].accountLabel).toBe('Wiehen Store');
    expect(events[0].detail).toEqual([
      { label: 'Auslöser', value: 'Automatik' },
      { label: 'Schritt', value: 'Sitzung abschließen' },
    ]);
  });

  it('nennt bekannte Codes und Quellen auf Deutsch und lässt Unbekanntes stehen', () => {
    expect(platformErrorCodeLabel('retry_limit')).toBe('Automatik nach Fehlversuchen angehalten');
    expect(platformErrorCodeLabel('inbox_read_failed')).toContain('Postfach');
    expect(platformErrorCodeLabel('favorite_reply_rejected')).toContain('Favoritennachricht');
    expect(platformErrorCodeLabel('reply_not_allowed')).toContain('Antwort');
    expect(platformErrorCodeLabel('conversation_unconfirmed')).toContain('Gespräch');
    expect(platformErrorCodeLabel('page_timeout')).toContain('nicht rechtzeitig');
    expect(platformErrorCodeLabel('extension_unreachable')).toContain('Tab');
    expect(platformErrorCodeLabel('listing_retention_failed')).toBe(
      'Artikelbereinigung fehlgeschlagen',
    );
    expect(platformErrorCodeLabel('neuer_code')).toBe('neuer_code');
    expect(platformErrorSourceLabel('marketplace_sync_schedules')).toBe('Automatik');
  });

  it('trennt eine Feldabweichung, ungültige Auswahl und spätere Bestätigung', () => {
    const [difference, invalid, confirmed] = parsePlatformErrorEvents(
      ['verify_color', 'invalid_color', 'save_response'].map((stage, id) => ({
        id,
        occurredAt: '2026-12-13T21:00:00Z',
        code: id === 0 ? 'provider_unavailable' : 'provider_unconfirmed_save_response',
        area: 'vinted_actions',
        detail: {
          stage,
          fields: { color: false, photos: 2, title: 'privat' },
          current_state: id === 2 ? 'confirmed' : null,
        },
      })),
    );
    expect(difference.diagnosis).toContain('Abweichung');
    expect(difference.fields).toEqual([
      { label: 'Farben', value: 'Leer' },
      { label: 'Fotos', value: '2' },
    ]);
    expect(invalid.diagnosis).toContain('ungültig');
    expect(confirmed.diagnosis).toContain('nicht sofort bestätigt');
    expect(confirmed.resolution).toBe('Inzwischen bestätigt');
  });

  it('zeigt bei Foto- und Speicherproblemen den konkreten Schritt vor dem allgemeinen Fehlercode', () => {
    const [photo, check] = parsePlatformErrorEvents(
      ['photo_receipt_without_tile', 'save_check_missing'].map((stage, id) => ({
        id,
        occurredAt: '2026-11-07T06:41:02Z',
        code: id === 0 ? 'provider_unavailable' : 'provider_unconfirmed_save_response',
        area: 'vinted_actions',
        detail: { stage },
      })),
    );
    expect(photo.diagnosis).toContain('keine neue Fotokachel erkannt');
    expect(photo.detail).toEqual([{ label: 'Schritt', value: 'Fotoupload' }]);
    expect(check.diagnosis).toContain('noch nicht in der Kleiderstange gefunden');
    expect(check.detail).toEqual([{ label: 'Schritt', value: 'Direktabgleich' }]);
  });

  it('trennt beim Direktabgleich belegte Fotounterschiede von alten und unklaren Ergebnissen', () => {
    const [order, count, previous, unknown, missing] = parsePlatformErrorEvents(
      [
        'save_mismatch_photo_order',
        'save_mismatch_photo_count',
        'save_item_mismatch',
        'save_mismatch_unbekannt',
        null,
      ].map((stage, id) => ({
        id,
        occurredAt: '2026-11-07T06:41:02Z',
        code:
          id === 0
            ? 'provider_unconfirmed_saved_form_match'
            : 'provider_unconfirmed_saved_item_mismatch',
        area: 'vinted_actions',
        detail: stage ? { stage } : {},
      })),
    );
    expect(order.diagnosis).toContain('Reihenfolge der Fotos');
    expect(count.diagnosis).toContain('Anzahl der Fotos');
    for (const result of [order, count, previous, unknown]) {
      expect(result.detail).toEqual([{ label: 'Schritt', value: 'Direktabgleich' }]);
    }
    for (const result of [previous, unknown, missing]) {
      expect(result.diagnosis).toBe('Abgleich unklar. Prüfe das Inserat bei Vinted.');
    }
  });

  it('meldet ein nicht wiederholbar belegtes Ergebnis ohne behauptete Abweichung', () => {
    const [check, missing] = parsePlatformErrorEvents(
      [{ stage: 'save_check_unavailable' }, {}].map((detail, id) => ({
        id,
        occurredAt: '2026-11-07T06:41:02Z',
        code: 'provider_unconfirmed_saved_item_check',
        area: 'vinted_actions',
        detail,
      })),
    );
    expect(check.diagnosis).toBe('Direktabgleich mit Vinted ohne eindeutiges Ergebnis');
    expect(check.detail).toEqual([{ label: 'Schritt', value: 'Direktabgleich' }]);
    expect(missing.diagnosis).toBe('Abgleich unklar. Prüfe das Inserat bei Vinted.');
  });

  it('ordnet Adressteile den Bereichen zu', () => {
    expect(platformErrorAreaBySlug('vinted-sync')?.area).toBe('vinted_sync');
    expect(platformErrorAreaBySlug('unbekannt')).toBeNull();
    expect(() => parsePlatformErrorEvents({})).toThrow();
  });

  it('zeigt Zeitpunkte in den Details deutsch formatiert', () => {
    const [event] = parsePlatformErrorEvents([
      {
        id: 1,
        occurredAt: '2026-11-07T06:41:02Z',
        code: 'network',
        detail: { retry_after: '2026-11-07T07:11:02Z' },
      },
    ]);
    expect(event.detail[0].label).toBe('Nächster Versuch');
    expect(event.detail[0].value).toMatch(/^07\.11\.2026, \d{2}:11:02$/);
  });
});
