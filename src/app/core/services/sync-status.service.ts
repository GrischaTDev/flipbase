import { Injectable, computed, signal } from '@angular/core';

/** Ein Vorgang, der nicht in die Datenbank geschrieben werden konnte. */
export interface SyncFailure {
  /** Laufende Kennung, damit Meldungen gezielt geschlossen werden koennen. */
  readonly id: number;
  /** Was der Nutzer tun wollte, in seiner Sprache. Zum Beispiel "Einkauf speichern". */
  readonly operation: string;
  /** Verstaendliche Ursache. */
  readonly message: string;
  /** Technische Fehlerkennung, falls vorhanden. */
  readonly code?: string;
  readonly occurredAt: string;
  /** Kennung einer zusammengehörigen Nutzeraktion, falls vorhanden. */
  readonly actionId?: number;
  /** Stabiler, fachlich normalisierter Schlüssel zur Batch-Deduplizierung. */
  readonly deduplicationKey: string;
}

/** Kennzeichnet mehrere technische Vorgänge als eine Nutzeraktion. */
export interface SyncFailureAction {
  readonly id: number;
}

interface ActiveFailureAction {
  readonly seenKeys: Set<string>;
  readonly firstFailures: Map<string, SyncFailure>;
}

/** Fehler, der bereits als Sync-Status sichtbar gemacht wurde. */
export class CentrallyReportedError extends Error {
  constructor(
    readonly syncFailure: SyncFailure,
    options?: ErrorOptions,
  ) {
    super(`${syncFailure.operation} fehlgeschlagen: ${syncFailure.message}`, options);
    this.name = 'CentrallyReportedError';
  }
}

/**
 * Sammelt fehlgeschlagene Schreibvorgänge und macht sie in der Oberfläche sichtbar.
 *
 * Hintergrund: Die Services haben Datenbankfehler bisher nur mit `console.error`
 * protokolliert und der Oberfläche trotzdem Erfolg gemeldet. Ein Einkauf
 * erschien dann in der Liste, stand aber nicht in der Datenbank – und war beim
 * nächsten Neuladen spurlos verschwunden. Für ein Werkzeug, das Einkäufe und
 * Buchhaltung führt, ist das der schlimmste mögliche Ausgang.
 */
@Injectable({
  providedIn: 'root',
})
export class SyncStatusService {
  private nextId = 1;
  private nextActionId = 1;
  private readonly activeFailureActions = new Map<number, ActiveFailureAction>();

  /**
   * Fehlercodes, die bedeuten können: Die Anmeldung gilt nicht mehr.
   *
   * `42501` kommt, wenn eine Abfrage **ohne** Token durchgeht und damit als
   * `anon` läuft – die Rolle darf nichts. `PGRST301` und `PGRST303` melden ein
   * unlesbares oder abgelaufenes Token.
   *
   * `42501` kann allerdings genauso ein echter Rechte-Fehler sein. Hier wird
   * deshalb nur Bescheid gesagt; ob wirklich abgemeldet wird, entscheidet der
   * `AuthService` nach einer Nachfrage beim Server.
   */
  private static readonly SESSION_ERROR_CODES = new Set(['42501', 'PGRST301', 'PGRST303']);

  private suspectedSessionEndHandler: (() => void) | null = null;

  /** Alle offenen, noch nicht weggeklickten Fehler. */
  readonly failures = signal<SyncFailure[]>([]);

  readonly hasFailures = computed<boolean>(() => this.failures().length > 0);
  readonly count = computed<number>(() => this.failures().length);

  /** Der jüngste Fehler – für eine kompakte Anzeige im Header. */
  readonly latestFailure = computed<SyncFailure | null>(() => this.failures()[0] ?? null);

  /**
   * Meldet einen fehlgeschlagenen Schreibvorgang.
   *
   * @param vorgang Was versucht wurde, aus Sicht des Nutzers formuliert.
   * @param ursache Der Fehler von Supabase oder eine geworfene Ausnahme.
   * @returns Ein `Error` mit verständlichem Text, den der Aufrufer zurückgeben kann.
   */
  report(operation: string, cause: unknown, action?: SyncFailureAction): CentrallyReportedError {
    const { message, code } = this.interpret(cause);
    const deduplicationKey = this.deduplicationKey(operation, code, message);
    const activeAction =
      action === undefined ? undefined : this.activeFailureActions.get(action.id);
    const existingEntry = activeAction?.seenKeys.has(deduplicationKey)
      ? activeAction.firstFailures.get(deduplicationKey)
      : undefined;

    if (existingEntry) return new CentrallyReportedError(existingEntry, { cause: cause });

    const entry: SyncFailure = {
      id: this.nextId++,
      operation,
      message,
      code,
      occurredAt: new Date().toISOString(),
      actionId: action?.id,
      deduplicationKey,
    };

    activeAction?.seenKeys.add(deduplicationKey);
    activeAction?.firstFailures.set(deduplicationKey, entry);

    // Offene Fehler bleiben bis zum ausdrücklichen Schließen erhalten.
    this.failures.update((list) => [entry, ...list]);

    if (code && SyncStatusService.SESSION_ERROR_CODES.has(code)) {
      this.suspectedSessionEndHandler?.();
    }

    return new CentrallyReportedError(entry, { cause: cause });
  }

  /** Erstellt einen eindeutigen Kontext für eine zusammenhängende Nutzeraktion. */
  startFailureAction(): SyncFailureAction {
    const action = { id: this.nextActionId++ };
    this.activeFailureActions.set(action.id, {
      seenKeys: new Set<string>(),
      firstFailures: new Map<string, SyncFailure>(),
    });
    return action;
  }

  /** Beendet einen Batch und gibt sein internes Deduplizierungsgedächtnis frei. */
  endFailureAction(action: SyncFailureAction): void {
    this.activeFailureActions.delete(action.id);
  }

  /** Prüft die Herkunft ohne Fehlermeldungstexte vergleichen zu müssen. */
  isCentrallyReported(cause: unknown): cause is CentrallyReportedError {
    return cause instanceof CentrallyReportedError;
  }

  /**
   * Hinterlegt, wer benachrichtigt werden will, wenn ein Fehler auf eine
   * beendete Anmeldung hindeutet. Es gibt genau einen Empfänger – den
   * `AuthService`.
   */
  onSuspectedSessionEnd(handler: () => void): void {
    this.suspectedSessionEndHandler = handler;
  }

  dismiss(id: number): void {
    this.failures.update((list) => list.filter((f) => f.id !== id));
  }

  dismissAll(): void {
    this.failures.set([]);
  }

  private deduplicationKey(operation: string, code: string | undefined, message: string): string {
    return JSON.stringify([operation, code ?? null, message]);
  }

  /** Übersetzt technische Fehler in verständliche Sätze. */
  private interpret(cause: unknown): { message: string; code?: string } {
    if (cause === null || cause === undefined) {
      return { message: 'Unbekannter Fehler.' };
    }

    const errorObject = cause as { code?: string; message?: string };
    const code = typeof errorObject.code === 'string' ? errorObject.code : undefined;
    const rawMessage =
      typeof errorObject.message === 'string' ? errorObject.message : String(cause);

    // Ein Steuerberater hat bewusst nur Lesezugriff; das ist kein Sitzungsproblem.
    if (rawMessage === 'accountant_read_only')
      return {
        message: 'Als Steuerberater hast du nur Lesezugriff.',
        code: 'accountant_read_only',
      };

    switch (code) {
      case '42501':
        return { message: 'Keine Berechtigung für dieses Konto.', code };
      case '23505':
        return { message: 'Ein Eintrag mit diesen Daten existiert bereits.', code };
      case '23503':
        return { message: 'Ein verknüpfter Datensatz fehlt oder wurde gelöscht.', code };
      case '23502':
        return { message: 'Ein Pflichtfeld ist nicht ausgefüllt.', code };
      case '22P02':
        return { message: 'Ein Wert hat ein ungültiges Format.', code };
      case 'PGRST116':
      case 'P0002':
        return { message: 'Der Datensatz wurde nicht gefunden.', code };
      case 'PGRST204':
      case 'PGRST200':
        return { message: 'Die Datenbankstruktur passt nicht zur Anwendung.', code };
      default:
        break;
    }

    if (/failed to fetch|networkerror|load failed/i.test(rawMessage)) {
      return {
        message: 'Keine Verbindung zur Datenbank. Läuft der Supabase-Dienst?',
        code,
      };
    }

    return { message: rawMessage || 'Unbekannter Fehler.', code };
  }
}
