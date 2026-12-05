import { describe, expect, it } from 'vitest';
import { vintedListingAge } from './vinted-listing-age';

const publishedAt = '2026-10-01T10:30:00Z';
const hour = 3_600_000;
const start = Date.parse(publishedAt);

describe('Alter eines Vinted-Inserats', () => {
  it('zeigt genaue Veröffentlichungen nie mehr pauschal als Neu', () => {
    expect(vintedListingAge(publishedAt, start + 23.999 * hour).compact).toBe('23 Std.');
    expect(vintedListingAge(publishedAt, start + 24 * hour).compact).toBe('1 T');
    expect(vintedListingAge(null, start, null, '2026-10-01').compact).toBe('< 1 Tag');
    expect(vintedListingAge(null, start, null, null, publishedAt).compact).not.toBe('Neu');
  });
  it.each([
    [0, '0 Sek.', '0 Sekunden online'],
    [1_000, '1 Sek.', '1 Sekunde online'],
    [59_999, '59 Sek.', '59 Sekunden online'],
    [60_000, '1 Min.', '1 Minute online'],
    [59 * 60_000 + 59_999, '59 Min.', '59 Minuten online'],
    [hour, '1 Std.', '1 Stunde online'],
    [1.5 * hour, '1 Std.', '1 Stunde online'],
    [6.9 * hour, '6 Std.', '6 Stunden online'],
    [24 * hour, '1 T', '1 Tag online'],
    [36.5 * hour, '1 T 12 Std.', '1 Tag 12 Stunden online'],
    [49 * hour, '2 T 1 Std.', '2 Tage 1 Stunde online'],
    [167.9 * hour, '6 T 23 Std.', '6 Tage 23 Stunden online'],
    [168 * hour, '7 T', '7 Tage online'],
    [190 * hour, '7 T', '7 Tage online'],
    [240 * hour, '10 T', '10 Tage online'],
  ] as const)('zählt nach %s ms als %s', (elapsed, compact, text) => {
    expect(vintedListingAge(publishedAt, start + elapsed)).toMatchObject({ compact, text });
  });
  it.each([
    [0, 'success'],
    [71.999, 'success'],
    [72, 'caution'],
    [119.999, 'caution'],
    [120, 'critical'],
    [167.999, 'critical'],
    [168, 'critical'],
    [240, 'critical'],
  ] as const)('zeigt nach %s Stunden die passende Stufe', (hours, tone) => {
    const age = vintedListingAge(publishedAt, start + hours * hour);
    expect(age.tone).toBe(tone);
    expect(age.overdue).toBe(hours >= 168);
  });
  it.each([null, undefined, '', 'kein Datum', '2026-02-30T10:00:00Z', '2026-10-02T00:00:00Z'])(
    'zeigt fehlende, ungültige und zukünftige Zeitpunkte neutral: %s',
    (value) => {
      expect(vintedListingAge(value, start)).toMatchObject({
        tone: 'neutral',
        overdue: false,
        text: 'Inseratsalter unbekannt',
      });
    },
  );
  it('berechnet 24-Stunden-Tage auch über die Zeitumstellung', () => {
    const age = vintedListingAge(
      '2026-10-24T12:00:00+02:00',
      Date.parse('2026-10-25T11:00:00+01:00'),
    );
    expect(age.text).toBe('1 Tag online');
    expect(age.compact).toBe('1 T');
  });
});

describe('Gerundetes Vinted-Alter', () => {
  it('zeigt gerundete Angaben unter einem Tag ohne Neu und ohne Scheingenauigkeit', () => {
    const age = { value: 23, unit: 'hour', observedAt: publishedAt } as const;
    expect(vintedListingAge(null, start, age).compact).toBe('< 1 Tag');
    expect(vintedListingAge(null, start + hour / 2, age).compact).toBe('< 1 Tag');
    expect(vintedListingAge(null, start, { ...age, value: 0, unit: 'day' }).compact).toBe(
      '< 1 Tag',
    );
  });
  const approximate = { value: 2, unit: 'day', observedAt: publishedAt } as const;
  it('zeigt das Anbieter-Alter in Tagen und zählt ab der Beobachtung weiter', () => {
    expect(vintedListingAge(null, start, approximate)).toMatchObject({
      compact: '2 T',
      text: '2 Tage online',
      tone: 'success',
    });
    expect(vintedListingAge(null, start + 24 * hour, approximate)).toMatchObject({
      text: '3 Tage online',
      tone: 'caution',
    });
  });
  it('bevorzugt ein genaues Veröffentlichungsdatum', () => {
    expect(vintedListingAge(publishedAt, start + hour, approximate).text).toBe('1 Stunde online');
  });
  it('erfindet bei ungültigen oder zukünftigen Beobachtungen kein Alter', () => {
    expect(vintedListingAge(null, start - hour, approximate).tone).toBe('neutral');
    expect(vintedListingAge(null, start, { ...approximate, value: -1 }).tone).toBe('neutral');
  });
});

describe('Einheitliche Tagesgrenzen', () => {
  it.each([
    [0, 'Unter 1 Tag online'],
    [23.999, 'Unter 1 Tag online'],
    [24, '1 Tag online'],
    [47.999, '1 Tag online'],
    [48, '2 Tage online'],
  ] as const)('zeigt gerundete Angaben nach %s Stunden als %s', (hours, text) => {
    expect(
      vintedListingAge(null, start + hours * hour, {
        value: 0,
        unit: 'hour',
        observedAt: publishedAt,
      }).text,
    ).toBe(text);
  });
  it('rechnet auch gröbere Anbieterangaben in Tage um und bewahrt deren Herkunft', () => {
    expect(
      vintedListingAge(null, start, { value: 1, unit: 'week', observedAt: publishedAt }),
    ).toMatchObject({ text: '7 Tage online', approximate: true });
    expect(
      vintedListingAge(null, start, { value: 1, unit: 'month', observedAt: publishedAt }),
    ).toMatchObject({ text: '30 Tage online', approximate: true });
  });
});

describe('Taggenaues Veröffentlichungsdatum', () => {
  it.each([
    ['2026-10-16T21:59:00Z', '2026-10-15', '1 Tag online', 'success'],
    ['2026-10-16T22:00:00Z', '2026-10-15', '2 Tage online', 'success'],
    ['2026-10-17T22:00:00Z', '2026-10-15', '3 Tage online', 'caution'],
    ['2026-10-19T22:00:00Z', '2026-10-15', '5 Tage online', 'critical'],
    ['2026-10-25T23:00:00Z', '2026-10-24', '2 Tage online', 'success'],
  ] as const)(
    'zählt in Berlin am %s seit %s volle Kalendertage',
    (now, publishedOn, text, tone) => {
      expect(vintedListingAge(null, Date.parse(now), null, publishedOn)).toMatchObject({
        text,
        tone,
        dateOnly: true,
      });
    },
  );
  it.each(['2026-02-30', '2026-10-18', '15.10.2026', '', null])(
    'erfindet kein Alter bei ungültigem oder zukünftigem Datum %s',
    (publishedOn) => {
      expect(
        vintedListingAge(null, Date.parse('2026-10-17T12:00:00Z'), null, publishedOn).tone,
      ).toBe('neutral');
    },
  );
});
