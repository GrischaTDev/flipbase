/**
 * Merkt sich je Auftrag, ob ein gescheiterter Browserstart schon einmal wiederholt wurde.
 *
 * Ein Start, der vor jedem Anbieterschritt scheitert und dessen Reservierung bestätigt
 * freigegeben ist, darf gefahrlos noch einmal laufen. Die Datenbank reiht solche Aufträge
 * beim nächsten Claim selbst wieder ein; dieser Zähler begrenzt das auf eine Wiederholung.
 * Er lebt nur im Arbeitsspeicher: Nach einem Neustart beginnt die Zählung neu.
 */
export class BrowserStartRetryBudget {
  private readonly retried = new Set<string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  /** true, wenn der Auftrag noch keine Wiederholung hatte; die Wiederholung gilt dann als verbraucht. */
  claimRetry(jobKey: string): boolean {
    if (this.retried.has(jobKey)) return false;
    if (this.retried.size >= this.maxEntries) {
      const oldest = this.retried.values().next().value;
      if (oldest !== undefined) this.retried.delete(oldest);
    }
    this.retried.add(jobKey);
    return true;
  }

  forget(jobKey: string): void {
    this.retried.delete(jobKey);
  }
}

/** Nur feste Kategorien protokollieren, keine Auftrags- oder Kontodaten. */
export function logBrowserStartRetry(kind: 'message' | 'negotiation' | 'favorite'): void {
  process.stderr.write(`${JSON.stringify({ event: 'marketplace_browser_start_retry', kind })}\n`);
}
