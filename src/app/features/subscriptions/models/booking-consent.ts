import type { subscriptionCheckoutNotice } from '../../../../../supabase/functions/cloud-billing/subscription-checkout-notice';
import { legalVersion } from '../../../core/models/flipbase-legal-documents';
import { computed, linkedSignal } from '@angular/core';
export interface BookingConsent {
  legalVersion: typeof legalVersion;
  termsAccepted: true;
  immediateStart: boolean;
}

export interface SubscriptionCheckout {
  legalVersion: typeof legalVersion;
  termsNotice: typeof subscriptionCheckoutNotice.version;
  immediateStart: true;
}

export function createBookingConsent(
  offer: () => string | number | null,
  immediateStart: () => boolean,
) {
  const termsAccepted = linkedSignal({ source: offer, computation: () => false });
  const startRequested = linkedSignal({ source: offer, computation: () => false });
  const consent = computed<BookingConsent | undefined>(() => {
    if (!termsAccepted() || (immediateStart() && !startRequested())) return undefined;
    return { termsAccepted: true, immediateStart: immediateStart(), legalVersion };
  });
  return { termsAccepted, startRequested, immediateStart, consent };
}
