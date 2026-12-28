import type {
  NegotiationDiscount,
  NegotiationMessageEvent,
  MarketplaceNegotiationEvent,
  MarketplaceNegotiationOffer,
  VintedNegotiationConfig,
} from './marketplace-negotiation-contracts.d.ts';

export const NEGOTIATION_MESSAGE_EVENTS: readonly NegotiationMessageEvent[] = [
  'accepted',
  'counter',
  'final',
  'after_final',
  'after_acceptance',
  'buyer_accepted',
  'purchased',
];
export const MAX_NEGOTIATION_PRICE_CENTS = 100_000_000;

export function createDefaultNegotiationConfig(): VintedNegotiationConfig {
  return {
    discountType: 'percentage',
    discountValue: 10,
    priceBands: [],
    stages: [50, 80, 100],
    delaySeconds: 0,
    sendOrder: 'offer_first',
    purchaseEnabled: false,
    messages: {
      accepted: [],
      counter: [],
      final: [],
      after_final: [],
      after_acceptance: [],
      buyer_accepted: [],
      purchased: [],
    },
  };
}

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}

function hasExactKeys(candidate: Record<string, unknown>, expected: readonly string[]): boolean {
  const fields = Object.keys(candidate);
  return fields.length === expected.length && fields.every((field) => expected.includes(field));
}

function isDelay(candidate: unknown): candidate is number {
  return (
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 0 &&
    candidate <= 604_800
  );
}

function isDiscountAmount(discountType: unknown, value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return false;
  if (discountType === 'percentage')
    return value <= 50 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;
  // Feste Nachlässe sind Eurobeträge; nur Cent-genaue Eingaben sind zulässig.
  return (
    discountType === 'amount' &&
    value <= 500_000 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-7
  );
}

function isDiscount(candidate: Record<string, unknown>): boolean {
  if (!isDiscountAmount(candidate['discountType'], candidate['discountValue'])) return false;
  if (!Object.hasOwn(candidate, 'stepValues')) return true;
  const stepValues = candidate['stepValues'];
  if (!Array.isArray(stepValues) || stepValues.length < 1 || stepValues.length > 10) return false;
  let previous = 0;
  for (const step of stepValues) {
    if (!isDiscountAmount(candidate['discountType'], step) || step <= previous) return false;
    previous = step;
  }
  return Math.round(previous * 100) === Math.round((candidate['discountValue'] as number) * 100);
}

function hasAllowedKeys(
  candidate: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const fields = Object.keys(candidate);
  return (
    required.every((field) => Object.hasOwn(candidate, field)) &&
    fields.every((field) => required.includes(field) || optional.includes(field))
  );
}

export function isNegotiationConfig(candidate: unknown): candidate is VintedNegotiationConfig {
  if (
    !isRecord(candidate) ||
    !hasAllowedKeys(
      candidate,
      [
        'discountType',
        'discountValue',
        'priceBands',
        'stages',
        'delaySeconds',
        'sendOrder',
        'purchaseEnabled',
        'messages',
      ],
      ['stepValues'],
    ) ||
    !isDiscount(candidate)
  )
    return false;
  if (
    !isDelay(candidate['delaySeconds']) ||
    !['offer_first', 'message_first'].includes(String(candidate['sendOrder'])) ||
    typeof candidate['purchaseEnabled'] !== 'boolean'
  )
    return false;
  const bands = candidate['priceBands'];
  if (!Array.isArray(bands) || bands.length > 20) return false;
  let previousLimit = 0;
  for (let index = 0; index < bands.length; index++) {
    const band: unknown = bands[index];
    if (
      !isRecord(band) ||
      !hasAllowedKeys(band, ['upToCents', 'discountType', 'discountValue'], ['stepValues']) ||
      !isDiscount(band)
    )
      return false;
    const limit = band['upToCents'];
    if (limit === null) {
      if (index !== bands.length - 1) return false;
    } else {
      if (
        typeof limit !== 'number' ||
        !Number.isSafeInteger(limit) ||
        limit <= previousLimit ||
        limit > MAX_NEGOTIATION_PRICE_CENTS
      )
        return false;
      previousLimit = limit;
    }
  }
  const stages = candidate['stages'];
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > 10 || stages.at(-1) !== 100)
    return false;
  let previousStage = 0;
  for (const stage of stages) {
    if (
      typeof stage !== 'number' ||
      !Number.isInteger(stage) ||
      stage <= previousStage ||
      stage > 100
    )
      return false;
    previousStage = stage;
  }
  const messages = candidate['messages'];
  if (!isRecord(messages) || !hasExactKeys(messages, NEGOTIATION_MESSAGE_EVENTS)) return false;
  for (const event of NEGOTIATION_MESSAGE_EVENTS) {
    const steps = messages[event];
    if (!Array.isArray(steps) || steps.length > 5) return false;
    for (const step of steps) {
      if (
        !isRecord(step) ||
        !hasExactKeys(step, ['templates', 'delaySeconds']) ||
        !isDelay(step['delaySeconds'])
      )
        return false;
      const templates = step['templates'];
      if (
        !Array.isArray(templates) ||
        templates.length < 1 ||
        templates.length > 10 ||
        templates.some(
          (template: unknown) =>
            typeof template !== 'string' ||
            template.trim().length === 0 ||
            [...template].length > 2000 ||
            [...template].some((character) => {
              const code = character.charCodeAt(0);
              return code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31);
            }),
        )
      )
        return false;
    }
  }
  return true;
}

export function parseNegotiationConfig(candidate: unknown): VintedNegotiationConfig {
  if (!isNegotiationConfig(candidate)) throw new Error('Ungültige Verhandlungseinstellung');
  return candidate;
}

export function isNegotiationEvent(candidate: unknown): candidate is MarketplaceNegotiationEvent {
  if (
    !isRecord(candidate) ||
    candidate['confirmed'] !== true ||
    !['buyer_accepted', 'purchased'].includes(String(candidate['type'])) ||
    typeof candidate['id'] !== 'string' ||
    !/^[1-9][0-9]{0,31}$/.test(candidate['id']) ||
    typeof candidate['transactionId'] !== 'string' ||
    !/^[1-9][0-9]{0,31}$/.test(candidate['transactionId'])
  )
    return false;
  const fields = ['id', 'type', 'transactionId', 'confirmed'];
  if (hasExactKeys(candidate, fields)) return true;
  if (
    !hasExactKeys(candidate, [...fields, 'originalPriceCents', 'priceCents', 'currency']) ||
    candidate['currency'] !== 'EUR'
  )
    return false;
  const originalPriceCents = candidate['originalPriceCents'];
  const priceCents = candidate['priceCents'];
  return (
    typeof originalPriceCents === 'number' &&
    Number.isSafeInteger(originalPriceCents) &&
    originalPriceCents >= 1 &&
    originalPriceCents <= MAX_NEGOTIATION_PRICE_CENTS &&
    typeof priceCents === 'number' &&
    Number.isSafeInteger(priceCents) &&
    priceCents >= 1 &&
    priceCents <= originalPriceCents
  );
}

export function isNegotiationOffer(candidate: unknown): candidate is MarketplaceNegotiationOffer {
  if (
    !isRecord(candidate) ||
    !hasExactKeys(candidate, [
      'offerId',
      'transactionId',
      'itemId',
      'buyerId',
      'sellerId',
      'originalPriceCents',
      'offeredPriceCents',
      'currency',
      'status',
    ]) ||
    candidate['currency'] !== 'EUR' ||
    candidate['status'] !== 'pending'
  )
    return false;
  for (const field of ['offerId', 'transactionId', 'itemId', 'buyerId', 'sellerId']) {
    const identifier = candidate[field];
    if (typeof identifier !== 'string' || !/^[1-9][0-9]{0,31}$/.test(identifier)) return false;
  }
  const originalPriceCents = candidate['originalPriceCents'];
  const offeredPriceCents = candidate['offeredPriceCents'];
  return (
    candidate['buyerId'] !== candidate['sellerId'] &&
    typeof originalPriceCents === 'number' &&
    Number.isSafeInteger(originalPriceCents) &&
    originalPriceCents >= 1 &&
    originalPriceCents <= MAX_NEGOTIATION_PRICE_CENTS &&
    typeof offeredPriceCents === 'number' &&
    Number.isSafeInteger(offeredPriceCents) &&
    offeredPriceCents >= 1 &&
    offeredPriceCents <= originalPriceCents
  );
}

/** Rechnet direkte Schrittwerte in abwärtskompatible ganzzahlige Stufenanteile (1..100) um. */
export function buildLegacyNegotiationStages(stepValues: readonly number[]): number[] {
  if (stepValues.length <= 1) return [100];
  const last = stepValues[stepValues.length - 1];
  if (!Number.isFinite(last) || last <= 0) return [100];
  const stages: number[] = [];
  let previous = 0;
  for (let index = 0; index < stepValues.length; index++) {
    if (index === stepValues.length - 1) {
      stages.push(100);
      break;
    }
    const remaining = stepValues.length - 1 - index;
    const raw = Math.round((stepValues[index] / last) * 100);
    const bounded = Math.min(100 - remaining, Math.max(previous + 1, raw));
    stages.push(bounded);
    previous = bounded;
  }
  return stages;
}

/** Liefert die direkten Rabattwerte einer Regel; ältere gespeicherte Stufenanteile werden umgerechnet. */
export function resolveNegotiationStepValues(
  discount: NegotiationDiscount,
  fallbackStages: readonly number[],
): number[] {
  if (discount.stepValues && discount.stepValues.length > 0) return [...discount.stepValues];
  const values: number[] = [];
  let previous = 0;
  for (let index = 0; index < fallbackStages.length; index++) {
    const isLast = index === fallbackStages.length - 1;
    const rounded = isLast
      ? Math.round(discount.discountValue * 100) / 100
      : Math.round(((discount.discountValue * fallbackStages[index]) / 100) * 100) / 100;
    if (rounded > previous) {
      values.push(rounded);
      previous = rounded;
    }
  }
  if (
    !values.length ||
    values[values.length - 1] !== Math.round(discount.discountValue * 100) / 100
  ) {
    const finalValue = Math.round(discount.discountValue * 100) / 100;
    if (values.length) values[values.length - 1] = finalValue;
    else values.push(finalValue);
  }
  return values;
}

export function matchNegotiationRule(
  originalPriceCents: number,
  config: VintedNegotiationConfig,
): { readonly bandIndex: number | null; readonly rule: NegotiationDiscount } {
  const bandIndex = config.priceBands.findIndex(
    (band) => band.upToCents === null || originalPriceCents <= band.upToCents,
  );
  return bandIndex >= 0
    ? { bandIndex, rule: config.priceBands[bandIndex] }
    : { bandIndex: null, rule: config };
}

export function calculateNegotiationPrices(
  originalPriceCents: number,
  config: VintedNegotiationConfig,
) {
  parseNegotiationConfig(config);
  if (
    !Number.isSafeInteger(originalPriceCents) ||
    originalPriceCents < 1 ||
    originalPriceCents > MAX_NEGOTIATION_PRICE_CENTS
  )
    throw new Error('Ungültiger Artikelpreis');
  const { rule: discount } = matchNegotiationRule(originalPriceCents, config);
  const discountCents =
    discount.discountType === 'amount'
      ? Math.round(discount.discountValue * 100)
      : Math.round((originalPriceCents * discount.discountValue) / 100);
  const minimumPriceCents = originalPriceCents - discountCents;
  if (
    discountCents < 1 ||
    minimumPriceCents < 1 ||
    minimumPriceCents < Math.ceil(originalPriceCents / 2)
  )
    throw new Error('Nachlass liegt außerhalb der Preisgrenze');
  const stagePriceCents = discount.stepValues
    ? discount.stepValues.map((stepValue) => {
        const stepDiscountCents =
          discount.discountType === 'amount'
            ? Math.round(stepValue * 100)
            : Math.round((originalPriceCents * stepValue) / 100);
        return originalPriceCents - stepDiscountCents;
      })
    : config.stages.map((stage) => originalPriceCents - Math.round((discountCents * stage) / 100));
  return {
    minimumPriceCents,
    stagePriceCents,
  };
}
