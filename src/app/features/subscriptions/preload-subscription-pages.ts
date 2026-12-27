import type { Injector } from '@angular/core';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import { preloadImage } from '../../core/utils/preload-image';
import { waitUntil } from '../../core/utils/wait-until';
import { AccountCreditStatusStore, returnedCreditCheckout } from './account-credit-status.store';
import { AccountSubscriptionService } from './account-subscription.service';
import { paymentMethods } from './models/payment-methods';

export async function preloadPlanPage(injector: Injector): Promise<void> {
  await Promise.all([readSubscription(injector), preloadPaymentLogos()]);
}

export async function preloadCreditPage(injector: Injector): Promise<void> {
  await Promise.all([
    readSubscription(injector),
    readCreditStatus(injector),
    preloadPaymentLogos(),
  ]);
}

export async function preloadSubscriptionSettings(injector: Injector): Promise<void> {
  await Promise.all([readSubscription(injector), readCreditStatus(injector)]);
}

export async function preloadPaymentLogos(): Promise<void> {
  await Promise.all(paymentMethods.map(({ logo }) => preloadImage(logo)));
}

function readSubscription(injector: Injector): Promise<void> {
  const billing = injector.get(AccountSubscriptionService);
  billing.refreshOnOpen();
  return waitUntil(injector, () => !billing.state.isLoading());
}

function readCreditStatus(injector: Injector): Promise<void> {
  const credits = injector.get(AccountCreditStatusStore);
  const checkout = returnedCreditCheckout(openingQueryParams(injector));
  // Ohne neuen Kauf bleibt die Auswahl der noch sichtbaren Seite unangetastet.
  if (checkout) credits.selectCheckout(checkout);
  credits.refreshOnOpen();
  return waitUntil(injector, () => !credits.status.isLoading());
}
