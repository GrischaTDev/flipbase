import Stripe from 'npm:stripe@23.2.0';

export function checkoutSettings(
  appUrl: string,
  mode: 'subscription' | 'payment',
  summary: string,
  termsLink = '[AGB](https://flipbase.de/agb/)',
) {
  // Die Belehrung mit Musterformular ist bereits vor der Weiterleitung verlinkt.
  const actions = [`[Vertrag widerrufen](${appUrl}/widerrufen)`];
  if (mode === 'subscription') actions.push(`[Verträge hier kündigen](${appUrl}/kuendigen)`);
  return {
    mode,
    locale: 'de' as const,
    custom_text: {
      submit: {
        message: [
          summary,
          termsLink + ' · [Datenschutz & Impressum](https://flipbase.de/datenschutz/)',
          actions.join(' · '),
        ].join('\n\n'),
      },
    },
  };
}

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
