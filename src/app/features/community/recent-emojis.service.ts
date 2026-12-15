import { computed, inject, Injectable, linkedSignal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';

@Injectable({ providedIn: 'root' })
export class RecentEmojisService {
  private readonly auth = inject(AuthService);
  private readonly key = computed(() => {
    const id = this.auth.currentUser()?.id;
    return id ? `flipbase:community:recent-emojis:${id}` : null;
  });
  private readonly history = linkedSignal<string[]>(() => {
    const key = this.key();
    if (!key) return [];
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(saved) ? saved.filter((value) => typeof value === 'string') : [];
    } catch {
      return [];
    }
  });
  readonly symbols = this.history.asReadonly();

  remember(symbol: string): void {
    const key = this.key();
    if (!key) return;
    const next = [...new Set([symbol, ...this.history()])];
    this.history.set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Bei gesperrtem Browserspeicher bleibt der Verlauf für die Sitzung verfügbar.
    }
  }
}
