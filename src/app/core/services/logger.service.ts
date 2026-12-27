import { Injectable, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

/** Dringlichkeit eines Eintrags. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  readonly details: readonly unknown[];
  readonly occurredAt: string;
}

/** So viele Einträge werden vorgehalten. */
const BUFFER_SIZE = 200;

/**
 * Zentrale Stelle für technische Protokollmeldungen.
 *
 * Was er heute leistet: Er bündelt die Ausgaben an einer Stelle und hält die
 * letzten Einträge im Speicher vor. `debug` und `info` erscheinen nur in der
 * Entwicklung; `warn` und `error` immer, weil sie sonst genau dann fehlen,
 * wenn man sie braucht.
 *
 * Was er ausdrücklich **nicht** leistet: Er verschickt nichts. Es gibt keine
 * Fehlerüberwachung im Hintergrund. Der Nutzen liegt darin, dass ein solcher
 * Versand später an genau einer Stelle nachrüstbar ist, statt an 29.
 *
 * Nicht zu verwechseln mit dem {@link SyncStatusService}: Der meldet dem
 * **Nutzer**, dass eine Speicherung fehlgeschlagen ist. Dieser Dienst
 * protokolliert für **Entwickler**. Ein fehlgeschlagener Schreibvorgang
 * gehört in beide.
 */
@Injectable({
  providedIn: 'root',
})
export class LoggerService {
  /** Die jüngsten Einträge, neueste zuerst. Für eine Diagnoseansicht. */
  readonly entries = signal<readonly LogEntry[]>([]);

  debug(message: string, ...details: unknown[]): void {
    this.write('debug', message, details);
  }

  info(message: string, ...details: unknown[]): void {
    this.write('info', message, details);
  }

  warn(message: string, ...details: unknown[]): void {
    this.write('warn', message, details);
  }

  error(message: string, ...details: unknown[]): void {
    this.write('error', message, details);
  }

  private write(level: LogLevel, message: string, details: unknown[]): void {
    this.entries.update((previous) =>
      [{ level, message, details, occurredAt: new Date().toISOString() }, ...previous].slice(
        0,
        BUFFER_SIZE,
      ),
    );

    // In der Produktion nur das, was auf ein Problem hinweist.
    if (environment.production && (level === 'debug' || level === 'info')) return;

    const output =
      level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    output(message, ...details);
  }
}
