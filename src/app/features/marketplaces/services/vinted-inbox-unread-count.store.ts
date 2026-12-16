import { Injectable, effect, signal, untracked } from '@angular/core';

/**
 * Zahl ungelesener Vinted-Gespräche für den Postfach-Punkt der Seitenleiste.
 * Die Seitenleiste liegt außerhalb der Vinted-Arbeitsfläche; geladen wird die
 * Zahl darum dort (`VintedInboxUnreadCountLoader`) und hier nur bereitgestellt.
 */
@Injectable({ providedIn: 'root' })
export class VintedInboxUnreadCountStore {
  private readonly value = signal(0);
  readonly count = this.value.asReadonly();
  private readonly changes = signal(0);
  readonly revision = this.changes.asReadonly();

  refresh(): void {
    this.changes.update((value) => value + 1);
  }

  /** Die Glocke kann den Lesestatus ändern, ohne dass ein neuer Kontoimport erfolgt. */
  onRefresh(reload: () => void): void {
    let revision = this.revision();
    effect(() => {
      if (revision === this.revision()) return;
      revision = this.revision();
      untracked(reload);
    });
  }

  publish(count: number): void {
    this.value.set(Math.max(0, count));
  }
}
