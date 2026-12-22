import type { CycleReport } from './scheduler.js';

const FAILURE_KIND_LABELS: Readonly<Record<string, string>> = {
  timeout: 'Zeitüberschreitung',
  network: 'Netzwerkfehler',
  server_error: 'Vinted-Serverfehler (5xx)',
  parser_error: 'Antwortformat unerwartet',
  unauthorized: 'Sitzung abgelaufen (401)',
  forbidden: 'Zugriff abgewiesen (403)',
  due_queries: 'Abfragen konnten nicht geladen werden',
  storage_unavailable: 'Speicher nicht verfügbar',
  unhandled: 'Unerwarteter Fehler',
};

/**
 * Fasst die Fehlerarten eines Sammeldurchlaufs stabil für den Systemzustand zusammen.
 * Bewusst ohne Einzelzähler, damit schwankende Trefferzahlen bei derselben Ursache
 * keine doppelten Fehlerzeilen auslösen.
 */
export function formatCycleFailureSummary(
  report: Pick<CycleReport, 'failed' | 'rateLimitedFailures' | 'failureKinds'>,
): string | null {
  if (report.failed <= (report.rateLimitedFailures ?? 0)) return null;
  const labels = [
    ...new Set(
      Object.entries(report.failureKinds ?? {})
        .filter(([kind, count]) => kind !== 'rate_limited' && count > 0)
        .map(([kind]) => FAILURE_KIND_LABELS[kind] ?? 'Technischer Fehler'),
    ),
  ].sort((a, b) => a.localeCompare(b, 'de'));
  if (labels.length === 0) {
    return 'Der Sammeldurchlauf enthält Fehler. Bitte das Dienstprotokoll prüfen.';
  }
  return `Sammeldurchlauf fehlgeschlagen: ${labels.join(', ')}.`;
}
