import { LucideBox, LucideLayers, LucideStar, LucideZap } from '@lucide/angular';
import { features, type FeatureKey } from './subscription-features';

export const plans = [
  {
    id: 'beta',
    name: 'Beta',
    price: 999,
    seats: 1,
    credits: 250,
    icon: LucideZap,
    audience: 'Teste den Live-Feed schon ab einem Cloud-Konto.',
  },
  {
    id: 'standard',
    name: 'Standard',
    price: 1999,
    seats: 1,
    credits: 500,
    icon: LucideBox,
    audience: 'Für deinen Verkauf mit einem Vinted-Konto.',
  },
  {
    id: 'pro',
    name: 'Pro',
    price: 3599,
    seats: 3,
    credits: 1500,
    icon: LucideLayers,
    audience: 'Behalte neue Angebote für deinen Einkauf im Blick.',
  },
  {
    id: 'ultra',
    name: 'Ultra',
    price: 5999,
    seats: 6,
    credits: 3000,
    icon: LucideStar,
    audience: 'Für größere Bestände und mehr KI-Fotos.',
  },
] as const;
export type SubscriptionPlan = (typeof plans)[number];
export type SubscriptionPlanKey = SubscriptionPlan['id'];
export const isSubscriptionPlanKey = (value: unknown): value is SubscriptionPlanKey =>
  plans.some((plan) => plan.id === value);
export const subscriptionPlan = (key: string | null | undefined) =>
  plans.find((plan) => plan.id === key);
export interface FeatureSelection {
  plan: SubscriptionPlan;
  key: FeatureKey;
}
export const extraSeatPrice = plans[0].price;
const currency = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const money = (cents: number) => currency.format(cents / 100);
export function betaTotal(seats: number | null): number | null {
  if (seats === null || !Number.isSafeInteger(seats) || seats < 1) return null;
  const cents = plans[0].price + (seats - 1) * extraSeatPrice;
  return Number.isSafeInteger(cents) ? cents : null;
}
export function subscriptionTotal(
  plan: SubscriptionPlan,
  additionalSeats: number | null,
  additionalSeatPrice: number | null,
): number | null {
  if (
    additionalSeats === null ||
    !Number.isSafeInteger(additionalSeats) ||
    additionalSeats < 0 ||
    (additionalSeats > 0 &&
      (additionalSeatPrice === null ||
        !Number.isSafeInteger(additionalSeatPrice) ||
        additionalSeatPrice <= 0))
  )
    return null;
  const amount = plan.price + additionalSeats * (additionalSeatPrice ?? 0);
  return Number.isSafeInteger(amount) ? amount : null;
}
export function includesFeature(plan: SubscriptionPlan, key: FeatureKey) {
  if (key === 'areas') return plan.id === 'pro' || plan.id === 'ultra';
  return key !== 'feed' || plan.id !== 'standard';
}
export function describeFeature({ plan, key }: FeatureSelection) {
  const feature = features[key];
  let body: string = feature.body;
  if (key === 'feed')
    body +=
      ' Während der Beta ist der Feed ab dem ersten Konto dabei. Bei den regulären Tarifen ist er ab Pro enthalten.';
  if (key === 'credits')
    body = `Mit ${plan.name} erhält dein Flipbase-Konto ${plan.credits} KI-Credits pro bezahltem Monat. Ein Tragebild kostet 10 Credits, ein Hintergrundwechsel bis zu 20 Credits. Nicht verbrauchte Abo-Credits verfallen am Ende des Abrechnungszeitraums. Separat gekaufte Credits bleiben erhalten.`;
  let status = `${plan.name} · inklusive`;
  if (!includesFeature(plan, key))
    status = key === 'areas' ? 'In Pro und Ultra' : 'In Beta, Pro und Ultra';
  if (key === 'credits') status = `${plan.name} · ${plan.credits} Credits`;
  return { ...feature, body, status, tier: plan.id };
}
