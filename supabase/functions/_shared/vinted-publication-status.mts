/** Gerundete Anbieterangabe, getrennt von einem genauen Veröffentlichungszeitpunkt. */
export interface VintedPublicationAge {
  readonly value: number;
  readonly unit: 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';
  readonly observedAt: string;
}

export function parseVintedPublicationAge(value: unknown): VintedPublicationAge | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const age = value as Record<string, unknown>;
  if (
    typeof age['value'] !== 'number' ||
    !Number.isSafeInteger(age['value']) ||
    age['value'] < 0 ||
    age['value'] > 10000 ||
    !['minute', 'hour', 'day', 'week', 'month', 'year'].includes(String(age['unit'])) ||
    typeof age['observedAt'] !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T/.test(age['observedAt']) ||
    !Number.isFinite(Date.parse(age['observedAt']))
  )
    return null;
  return {
    value: age['value'],
    unit: age['unit'] as VintedPublicationAge['unit'],
    observedAt: age['observedAt'],
  };
}

export type VintedPublicationState =
  'active' | 'reserved' | 'draft' | 'hidden' | 'processing' | 'ended' | 'unknown';

export function parseVintedPublicationState(value: unknown): VintedPublicationState {
  return value === 'active' ||
    value === 'reserved' ||
    value === 'draft' ||
    value === 'hidden' ||
    value === 'processing' ||
    value === 'ended'
    ? value
    : 'unknown';
}
