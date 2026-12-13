import { Injectable, signal } from '@angular/core';

// Der Speicherschlüssel bleibt, damit gespeicherte Pausen erhalten bleiben.
const motionKey = 'flipbase.tariff-motion';

/** Gemeinsame Pause für alle Premium-Effekte: Tarifköpfe, KI-Band, Tarif-Link und Kaufknöpfe. */
@Injectable({ providedIn: 'root' })
export class PremiumEffectMotionService {
  private readonly preference = signal(this.restorePause());
  readonly paused = this.preference.asReadonly();

  toggle(): void {
    this.preference.update((value) => !value);
    try {
      localStorage.setItem(motionKey, this.paused() ? 'paused' : 'playing');
    } catch {
      /* Lokale Einstellungen sind optional. */
    }
  }

  private restorePause(): boolean {
    try {
      return localStorage.getItem(motionKey) === 'paused';
    } catch {
      return false;
    }
  }
}
