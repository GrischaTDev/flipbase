import { Injectable, signal } from '@angular/core';

const motionKey = 'flipbase.tariff-motion';

@Injectable({ providedIn: 'root' })
export class TariffMotionService {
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
