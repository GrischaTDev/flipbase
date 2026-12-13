import Stripe from 'npm:stripe@23.2.0';

// Monatsabrechnung bleibt am ursprünglichen Buchungstag, auch nach kurzen Monaten.
export function nextBillingDate(start: number, anchor: number): number {
  const result = new Date(start * 1000);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 2, 0);
  result.setUTCDate(Math.min(result.getUTCDate(), new Date(anchor * 1000).getUTCDate()));
  return result.getTime();
}

export function newStripe() {
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) throw new Error('Stripe fehlt');
  return new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 });
}
