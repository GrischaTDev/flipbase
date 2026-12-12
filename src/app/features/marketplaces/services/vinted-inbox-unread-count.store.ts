import { Injectable, signal } from '@angular/core';

/**
 * Zahl ungelesener Vinted-Gespräche für den Postfach-Punkt der Seitenleiste.
 * Die Seitenleiste liegt außerhalb der Vinted-Arbeitsfläche; geladen wird die
 * Zahl darum dort (`VintedInboxUnreadCountLoader`) und hier nur bereitgestellt.
 */
@Injectable({ providedIn: 'root' })
export class VintedInboxUnreadCountStore {
  private readonly value = signal(0);
  readonly count = this.value.asReadonly();

  publish(count: number): void {
    this.value.set(Math.max(0, count));
  }
}
