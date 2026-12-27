// Aktivierte Zahlungsarten. Stripe bestimmt die konkrete Auswahl pro Checkout.
export const paymentMethods = [
  { label: 'Apple Pay', logo: '/images/payment-methods/apple-pay.svg' },
  { label: 'PayPal', logo: '/images/payment-methods/paypal.svg' },
  { label: 'Visa', logo: '/images/payment-methods/visa.svg' },
  { label: 'Mastercard', logo: '/images/payment-methods/mastercard.svg' },
  { label: 'Amazon Pay', logo: '/images/payment-methods/amazon-pay.svg' },
  { label: 'Klarna', logo: '/images/payment-methods/klarna.svg' },
] as const;
