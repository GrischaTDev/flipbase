import { Injectable, effect, inject } from '@angular/core';
import {
  readLastKnownValue,
  removeLastKnownValue,
  saveLastKnownValue,
} from '../utils/last-known-value-storage';
import { AuthService } from './auth.service';
import { readContext } from './pending-read';
import { WorkspaceService } from './workspace.service';

const MAX_VALUES = 120;
/** So lange gilt ein vor dem Öffnen gelesener Wert als frisch genug für ein Formular. */
const HANDOVER_MS = 10_000;

/**
 * Zuletzt gelesene Werte einer Ansicht für das aktuelle Konto. Beim nächsten Öffnen stehen sie
 * sofort da, während der neue Stand im Hintergrund gelesen wird. Ein Konto- oder Rechtewechsel
 * verwirft alle.
 */
@Injectable({ providedIn: 'root' })
export class LastKnownValuesService {
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly values = new Map<
    string,
    { readonly value: unknown; readonly savedAt: number }
  >();
  private context: unknown = null;

  constructor() {
    effect(() => {
      this.synchronizeContext();
    });
  }

  read<T>(key: string): T | null {
    this.synchronizeContext();
    return (this.values.get(key)?.value as T | undefined) ?? null;
  }

  /**
   * Übergibt einen gerade vorbereiteten Wert einmalig an die geöffnete Seite. Sie braucht ihn dann
   * nicht noch einmal zu lesen; ein Formular bekommt so nie veraltete Angaben.
   */
  takeFresh<T>(key: string): T | null {
    this.synchronizeContext();
    const known = this.values.get(key);
    this.values.delete(key);
    return known && Date.now() - known.savedAt <= HANDOVER_MS ? (known.value as T) : null;
  }

  /** `context` ist der Stand beim Start des Abrufs; eine verspätete Antwort wird verworfen. */
  store(key: string, value: unknown, context: unknown = this.currentContext()): void {
    if (!context || this.synchronizeContext() !== context) return;
    this.values.delete(key);
    this.values.set(key, { value, savedAt: Date.now() });
    const oldest = this.values.keys().next();
    if (this.values.size > MAX_VALUES && !oldest.done) this.values.delete(oldest.value);
  }

  /** Nur für kleine, unkritische Werte, deren Abruf beim Neuladen zu lange dauert. */
  readFromDevice<T>(key: string): T | null {
    const known = this.read<T>(key);
    const owner = this.owner();
    if (known !== null || !owner) return known;
    const stored = readLastKnownValue(owner, key) as T | null;
    if (stored !== null) this.store(key, stored);
    return stored;
  }

  storeOnDevice(key: string, value: unknown, context: unknown = this.currentContext()): void {
    if (!context || this.synchronizeContext() !== context) return;
    this.store(key, value, context);
    const owner = this.owner();
    if (owner) saveLastKnownValue(owner, key, value);
  }

  forget(key: string): void {
    this.values.delete(key);
    const owner = this.owner();
    if (owner) removeLastKnownValue(owner, key);
  }

  currentContext(): unknown {
    return readContext(this.workspace);
  }

  private owner(): string | null {
    const userId = this.auth.currentUser()?.id;
    const context = this.currentContext();
    return userId && context ? JSON.stringify([userId, context]) : null;
  }

  private synchronizeContext(): unknown {
    const context = this.currentContext();
    if (context !== this.context) {
      this.context = context;
      this.values.clear();
    }
    return context;
  }
}
