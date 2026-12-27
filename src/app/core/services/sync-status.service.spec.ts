import { describe, it, expect, beforeEach } from 'vitest';
import { SyncFailureAction, SyncStatusService } from './sync-status.service';

describe('SyncStatusService – sichtbare Meldung fehlgeschlagener Speichervorgänge', () => {
  let service: SyncStatusService;

  beforeEach(() => {
    service = new SyncStatusService();
  });

  it('startet ohne Fehler', () => {
    expect(service.hasFailures()).toBe(false);
    expect(service.count()).toBe(0);
    expect(service.latestFailure()).toBeNull();
  });

  it('nimmt einen Fehler auf und meldet ihn nach aussen', () => {
    const failure = service.report('Einkauf speichern', { code: '42501', message: 'denied' });

    expect(service.hasFailures()).toBe(true);
    expect(service.count()).toBe(1);
    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toContain('Einkauf speichern');
  });

  it('bewahrt die ursprüngliche technische Ursache für die Diagnose', () => {
    const databaseError = new Error('Legacy constraint failed');
    const visibleError = new Error('Der historische Verkauf konnte nicht gespeichert werden.', {
      cause: databaseError,
    });

    const failure = service.report('Nachtragen des historischen Verkaufs', visibleError);

    expect(failure.cause).toBe(visibleError);
    expect((failure.cause as Error).cause).toBe(databaseError);
  });

  describe('Übersetzung technischer Fehler', () => {
    const cases: readonly [string, unknown, string][] = [
      ['fehlende Berechtigung', { code: '42501' }, 'Keine Berechtigung'],
      ['doppelter Eintrag', { code: '23505' }, 'existiert bereits'],
      ['fehlende Verknüpfung', { code: '23503' }, 'verknüpfter Datensatz'],
      ['fehlendes Pflichtfeld', { code: '23502' }, 'Pflichtfeld'],
      ['ungültiges Format', { code: '22P02' }, 'ungültiges Format'],
      ['nicht gefunden', { code: 'PGRST116' }, 'nicht gefunden'],
      ['SQL-Funktion ohne Treffer', { code: 'P0002' }, 'nicht gefunden'],
      ['Strukturfehler', { code: 'PGRST204' }, 'Datenbankstruktur'],
    ];

    for (const [name, cause, expected] of cases) {
      it(`übersetzt ${name}`, () => {
        service.report('Test', cause);
        expect(service.latestFailure()?.message).toContain(expected);
      });
    }

    it('erkennt einen Verbindungsabbruch', () => {
      service.report('Test', new Error('Failed to fetch'));
      expect(service.latestFailure()?.message).toContain('Keine Verbindung');
    });

    it('reicht unbekannte Meldungen unverändert durch', () => {
      service.report('Test', { message: 'irgendwas Seltsames' });
      expect(service.latestFailure()?.message).toBe('irgendwas Seltsames');
    });

    it('kommt mit null und undefined zurecht', () => {
      expect(() => service.report('Test', null)).not.toThrow();
      expect(service.latestFailure()?.message).toBe('Unbekannter Fehler.');
    });
  });

  it('führt den jüngsten Fehler zuerst', () => {
    service.report('Erster Vorgang', { message: 'a' });
    service.report('Zweiter Vorgang', { message: 'b' });

    expect(service.latestFailure()?.operation).toBe('Zweiter Vorgang');
    expect(service.count()).toBe(2);
  });

  it('behält alle Fehler, bis sie ausdrücklich geschlossen werden', () => {
    for (let i = 0; i < 30; i++) {
      service.report(`Vorgang ${i}`, { message: 'x' });
    }

    expect(service.count()).toBe(30);
    expect(service.latestFailure()?.operation).toBe('Vorgang 29');
    expect(service.failures().at(-1)?.operation).toBe('Vorgang 0');
  });

  it('lässt einen einzelnen Fehler schliessen', () => {
    service.report('A', { message: 'a' });
    service.report('B', { message: 'b' });
    const id = service.latestFailure()!.id;

    service.dismiss(id);

    expect(service.count()).toBe(1);
    expect(service.latestFailure()?.operation).toBe('A');
  });

  it('lässt alle Fehler auf einmal schliessen', () => {
    service.report('A', { message: 'a' });
    service.report('B', { message: 'b' });

    service.dismissAll();

    expect(service.hasFailures()).toBe(false);
  });

  it('vergibt für jeden Fehler eine eigene Kennung', () => {
    service.report('A', { message: 'a' });
    service.report('B', { message: 'b' });
    const ids = service.failures().map((f) => f.id);

    expect(new Set(ids).size).toBe(2);
  });

  it('hält die technische Fehlerkennung fest', () => {
    service.report('Einkauf speichern', { code: '42501', message: 'denied' });
    expect(service.latestFailure()?.code).toBe('42501');
  });

  it('dedupliziert über den Batch-Lebenszyklus und meldet in einer neuen Aktion erneut', () => {
    const action = service.startFailureAction();
    const first = service.report('Speichern des Artikels', new Error('offline'), action);
    service.dismiss(first.syncFailure.id);

    service.report('Speichern des Artikels', new Error('offline'), action);

    expect(service.failures()).toEqual([]);

    const withLifecycle = service as SyncStatusService & {
      endFailureAction(action: SyncFailureAction): void;
    };
    expect(withLifecycle.endFailureAction).toBeTypeOf('function');
    withLifecycle.endFailureAction(action);

    const laterAction = service.startFailureAction();
    service.report('Speichern des Artikels', new Error('offline'), laterAction);

    expect(service.failures()).toHaveLength(1);
  });

  it('behält verschiedene fachliche Ursachen mit gleichem Fehlercode getrennt', () => {
    const action = service.startFailureAction();
    service.report(
      'Speichern des Artikels',
      {
        code: '23514',
        message: 'Preis verletzt Check A',
      },
      action,
    );
    service.report(
      'Speichern des Artikels',
      {
        code: '23514',
        message: 'Titel verletzt Check B',
      },
      action,
    );
    service.report(
      'Speichern des Artikels',
      {
        code: '23514',
        message: 'Preis verletzt Check A',
      },
      action,
    );

    expect(service.failures()).toHaveLength(2);
    expect(service.failures().map((failure) => failure.message)).toEqual([
      'Titel verletzt Check B',
      'Preis verletzt Check A',
    ]);
  });
});
