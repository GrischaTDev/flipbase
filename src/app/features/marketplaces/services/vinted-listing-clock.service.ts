import { DestroyRef, Injectable, inject, signal } from '@angular/core';

/**
 * Eine gemeinsame Uhr für sämtliche sichtbaren Inserat-Badges.
 *
 * Normal tickt sie minütlich. Solange ein frisch veröffentlichtes Inserat seine
 * Sekunden zeigt, fordert es sekündliche Takte an und gibt sie danach wieder ab.
 */
@Injectable({ providedIn: 'root' })
export class VintedListingClockService {
  readonly now = signal(Date.now());
  private secondTickRequests = 0;
  private interval: ReturnType<typeof setInterval>;
  private destroyed = false;

  refresh(): void {
    this.now.set(Date.now());
  }

  /** Startet sekündliche Takte; die zurückgegebene Funktion gibt die Anforderung frei. */
  requestSecondTicks(): () => void {
    if (++this.secondTickRequests === 1) this.restart(1000);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.secondTickRequests === 0) this.restart(60_000);
    };
  }

  constructor() {
    const refresh = () => this.refresh();
    this.interval = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearInterval(this.interval);
      document.removeEventListener('visibilitychange', refresh);
    });
  }

  private restart(periodMs: number): void {
    clearInterval(this.interval);
    if (this.destroyed) return;
    this.interval = setInterval(() => this.refresh(), periodMs);
  }
}
