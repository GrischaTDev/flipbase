import { Injectable, inject, resource, signal } from '@angular/core';
import type { ParamMap } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { AccountCreditPurchaseService } from './account-credit-purchase.service';

/** So lange gilt ein vor dem Öffnen gelesener Stand beim Erzeugen der Seite als frisch. */
const JUST_READ_MS = 10_000;

/** Kennung des Kaufs, von dem der Zahlungsdienst gerade zurückleitet. */
export function returnedCreditCheckout(params: ParamMap): string | null {
  const sessionId = params.get('credit_checkout');
  return sessionId && /^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId) ? sessionId : null;
}

/** Der Guthabenstand bleibt über Seitenwechsel sichtbar, während der neue gelesen wird. */
@Injectable({ providedIn: 'root' })
export class AccountCreditStatusStore {
  private readonly auth = inject(AuthService);
  private readonly purchases = inject(AccountCreditPurchaseService);
  private readonly sessionId = signal<string | null>(null);
  private readAt = 0;

  readonly status = resource({
    params: () => {
      const owner = this.auth.currentUser()?.id;
      return owner ? { owner, sessionId: this.sessionId() } : undefined;
    },
    loader: async ({ params, abortSignal }) => {
      const status = await this.purchases.status(params.sessionId, abortSignal);
      this.readAt = Date.now();
      return { ...status, ...params };
    },
  });

  selectCheckout(sessionId: string | null): void {
    this.sessionId.set(sessionId);
  }

  /** Den gerade für diese Seite vorbereiteten Stand liest sie nicht noch einmal. */
  refreshOnOpen(): void {
    if (!this.status.hasValue() || Date.now() - this.readAt > JUST_READ_MS) this.status.reload();
  }
}
