// Diese Texte werden vor dem Stripe-Checkout angezeigt und im Vertragsnachweis gespeichert.
// Bei Änderungen die Kennung wechseln, damit offene Kassen zum angezeigten Stand passen.
export const subscriptionCheckoutNotice = {
  version: 'subscription-checkout-v1',
  start:
    'Ich verlange ausdrücklich, dass Flipbase vor Ablauf der Widerrufsfrist beginnt. Bei Widerruf kann anteiliger Wertersatz anfallen. Ich weiß, dass mein Widerrufsrecht bei vollständiger Leistung durch Flipbase erlischt.',
  terms: 'Mit deiner Bestellung akzeptierst du die',
  termsLabel: 'AGB von Flipbase',
  termsUrl: 'https://flipbase.de/agb/',
  withdrawalUrl: 'https://flipbase.de/widerrufsbelehrung/',
} as const;
