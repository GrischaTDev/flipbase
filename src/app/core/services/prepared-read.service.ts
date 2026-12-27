import { Injectable, untracked, type Injector } from '@angular/core';
import { PlatformOperatorService } from './platform-operator.service';

/** So lange darf eine gerade vorbereitete Seite ihre Antwort noch abholen. */
const HANDOVER_MS = 10_000;

export interface PreparedValue<T> {
  readonly value: T;
  /** Zeitpunkt der Antwort; Anzeigen wie „Zuletzt gelesen“ bleiben damit ehrlich. */
  readonly readAt: number;
}

interface PreparedRead {
  readonly request: Promise<unknown>;
  readonly isCurrent: () => boolean;
  result: PreparedValue<unknown> | null;
}

/**
 * Reicht Antworten, die vor dem Öffnen einer Seite gelesen wurden, genau einmal an diese Seite
 * weiter. Danach und nach wenigen Sekunden sind sie vergessen: Geschützte Angaben bleiben nicht
 * liegen, und ein alter Stand kann nicht als aktueller erscheinen.
 */
@Injectable({ providedIn: 'root' })
export class PreparedReadService {
  private readonly reads = new Map<string, PreparedRead>();
  private openings = 0;
  private handoverClosed = false;

  /**
   * Beginnt das Öffnen einer Seite und liefert dessen Ende. Danach liest die Seite selbst; was erst
   * dann vorbereitet wird, bliebe liegen und käme nach dem nächsten Speichern als alter Stand zurück.
   */
  beginOpening(): () => void {
    this.openings++;
    this.handoverClosed = false;
    return () => {
      this.openings--;
      this.handoverClosed = this.openings === 0;
    };
  }

  /** `isCurrent` gilt bis zur Übergabe; nach einem Konto- oder Rechtewechsel verfällt die Antwort. */
  prepare<T>(key: string, read: () => Promise<T>, isCurrent: () => boolean): Promise<T> {
    const request = read();
    if (this.handoverClosed) return request;
    const prepared: PreparedRead = { request, isCurrent, result: null };
    this.reads.set(key, prepared);
    const forget = () => {
      if (this.reads.get(key) === prepared) this.reads.delete(key);
    };
    request.then((value) => {
      prepared.result = { value, readAt: Date.now() };
      setTimeout(forget, HANDOVER_MS);
    }, forget);
    return request;
  }

  /** Für das erste Zeichnen: die fertige Antwort oder nichts. */
  take<T>(key: string): PreparedValue<T> | null {
    const prepared = this.reads.get(key);
    if (!prepared?.result) return null;
    this.reads.delete(key);
    return isUsable(prepared) ? (prepared.result as PreparedValue<T>) : null;
  }

  /** Nutzt eine vorbereitete oder noch laufende Abfrage, statt dieselbe erneut zu stellen. */
  read<T>(key: string, read: () => Promise<T>): Promise<T> {
    const prepared = this.reads.get(key);
    this.reads.delete(key);
    if (!prepared || !isUsable(prepared)) return read();
    return prepared.request.then((value) => (prepared.isCurrent() ? (value as T) : read()));
  }
}

function isUsable({ isCurrent, result }: PreparedRead): boolean {
  return untracked(isCurrent) && (!result || Date.now() - result.readAt <= HANDOVER_MS);
}

/** Konto und Rolle im Arbeitsbereich sagen nichts über Betreiberrechte; deshalb zusätzlich prüfen. */
export function whileOperatorUnchanged(
  injector: Injector,
  isCurrent: () => boolean,
): () => boolean {
  const { operator } = injector.get(PlatformOperatorService);
  const initial = untracked(operator);
  return () => isCurrent() && untracked(operator) === initial;
}

/** Für reine Betreiberseiten: Ohne bestätigtes Recht wird nichts übergeben. */
export function whileOperatorConfirmed(
  injector: Injector,
  isCurrent: () => boolean,
): () => boolean {
  const { operator } = injector.get(PlatformOperatorService);
  return () => isCurrent() && untracked(operator);
}
