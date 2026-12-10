import type Stripe from 'npm:stripe@23.2.0';

export const accountPlans = {
  beta: { cents: 999, credits: 250, includedSeats: 1 },
  standard: { cents: 1999, credits: 500, includedSeats: 1 },
  pro: { cents: 3599, credits: 1500, includedSeats: 3 },
  ultra: { cents: 5999, credits: 3000, includedSeats: 6 },
} as const;
export type AccountPlanKey = keyof typeof accountPlans;

export interface AccountPrices {
  base: string;
  legacyExtra: string;
  standard?: string;
  pro?: string;
  ultra?: string;
  proxy?: string;
}

export function isAccountPlan(value: unknown): value is AccountPlanKey {
  return typeof value === 'string' && Object.hasOwn(accountPlans, value);
}

export function accountPlanPrice(prices: AccountPrices, plan: AccountPlanKey): string {
  return (plan === 'beta' ? prices.base : prices[plan]) ?? '';
}

export function configuredAccountPlans(prices: AccountPrices): AccountPlanKey[] {
  return (Object.keys(accountPlans) as AccountPlanKey[]).filter((key) =>
    Boolean(accountPlanPrice(prices, key)),
  );
}

export function validAccountPrice(price: Stripe.Price, cents: number): boolean {
  return Boolean(
    price.active &&
    price.currency === 'eur' &&
    price.unit_amount === cents &&
    price.recurring?.interval === 'month' &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed' &&
    price.billing_scheme === 'per_unit' &&
    price.tax_behavior === 'inclusive' &&
    !price.transform_quantity,
  );
}

export interface AccountSubscriptionItems {
  planKey: AccountPlanKey;
  base: Stripe.SubscriptionItem;
  addons: Stripe.SubscriptionItem[];
  addonSeats: number;
}

// Alte Beta-Verträge können mehrere Plätze auf dem bisherigen Basispreis führen.
// Ab regulären Paketen besteht der Basisposten immer aus genau einem Paket.
export function accountSubscriptionItems(
  sub: Stripe.Subscription,
  prices: AccountPrices,
  legacyPriceId?: string | null,
): AccountSubscriptionItems | null {
  if (sub.items.has_more || sub.items.data.length === 0) return null;
  const keys = configuredAccountPlans(prices);
  if (new Set(keys.map((key) => accountPlanPrice(prices, key))).size !== keys.length) return null;
  const regular = sub.items.data.filter((item) =>
    keys.some((key) => key !== 'beta' && accountPlanPrice(prices, key) === item.price.id),
  );
  if (regular.length > 1) return null;
  const base =
    regular[0] ??
    sub.items.data.find(
      (item) =>
        item.price.id === prices.base || Boolean(legacyPriceId && item.price.id === legacyPriceId),
    );
  if (!base) return null;
  const planKey =
    legacyPriceId && base.price.id === legacyPriceId
      ? 'beta'
      : keys.find((key) => accountPlanPrice(prices, key) === base.price.id);
  if (!planKey || !Number.isSafeInteger(base.quantity) || (base.quantity ?? 0) < 1) return null;
  if (planKey !== 'beta' && base.quantity !== 1) return null;
  const addons = sub.items.data.filter((item) => item.id !== base.id);
  const addonPrices = new Set([prices.base, prices.legacyExtra, prices.proxy].filter(Boolean));
  if (
    addons.some(
      (item) =>
        !addonPrices.has(item.price.id) ||
        !Number.isSafeInteger(item.quantity) ||
        (item.quantity ?? 0) < 1 ||
        item.current_period_start >= item.current_period_end ||
        item.current_period_end !== base.current_period_end,
    )
  )
    return null;
  if (base.current_period_end <= base.current_period_start) return null;
  return {
    planKey,
    base,
    addons,
    addonSeats: base.quantity! - 1 + addons.reduce((sum, item) => sum + item.quantity!, 0),
  };
}

export function accountChangedItems(
  current: AccountSubscriptionItems,
  target: AccountPlanKey,
  prices: AccountPrices,
): Stripe.SubscriptionUpdateParams.Item[] {
  const betaAddons = current.addons.filter((item) => item.price.id === prices.base);
  const combinedBetaSeats =
    target === 'beta' ? betaAddons.reduce((sum, item) => sum + item.quantity!, 0) : 0;
  const items: Stripe.SubscriptionUpdateParams.Item[] = [
    {
      id: current.base.id,
      price: accountPlanPrice(prices, target),
      quantity: 1 + combinedBetaSeats,
    },
  ];
  if (target === 'beta') {
    items.push(...betaAddons.map((item) => ({ id: item.id, deleted: true as const })));
  } else if (current.planKey === 'beta' && current.base.quantity! > 1) {
    items.push({ price: prices.base, quantity: current.base.quantity! - 1 });
  }
  return items;
}

export function accountRecurringAmount(current: AccountSubscriptionItems, prices: AccountPrices) {
  return (
    accountPlans[current.planKey].cents +
    (current.base.quantity! - 1) * accountPlans.beta.cents +
    current.addons.reduce(
      (sum, item) =>
        sum +
        item.quantity! * (item.price.id === prices.legacyExtra ? 1000 : accountPlans.beta.cents),
      0,
    )
  );
}

export function upgradeCreditGrant(
  from: AccountPlanKey,
  to: AccountPlanKey,
  periodStart: number,
  periodEnd: number,
  prorationDate: number,
): number {
  if (
    ![periodStart, periodEnd, prorationDate].every(Number.isSafeInteger) ||
    periodEnd <= periodStart ||
    prorationDate < periodStart ||
    prorationDate >= periodEnd
  )
    throw new Error('Der Abrechnungszeitraum hat sich geändert. Bitte erneut prüfen.');
  return Math.floor(
    (Math.max(0, accountPlans[to].credits - accountPlans[from].credits) *
      (periodEnd - prorationDate)) /
      (periodEnd - periodStart),
  );
}
