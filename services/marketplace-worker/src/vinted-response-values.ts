export function recordOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function identifierOrNull(value: unknown): string | null {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === 'string' && /^[1-9][0-9]{0,31}$/.test(id) ? id : null;
}

export function countOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function decimalOrNull(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function dateOrFallback(value: unknown, fallback: string): string {
  if (typeof value === 'string' && /^[0-9]{10,13}$/.test(value))
    return dateOrFallback(Number(value), fallback);
  if (typeof value === 'string' && Number.isFinite(Date.parse(value)))
    return new Date(value).toISOString();
  if (typeof value === 'number' && Number.isFinite(value) && value > 0)
    return new Date(value < 10_000_000_000 ? value * 1000 : value).toISOString();
  return fallback;
}

export function imageUrlOrNull(value: unknown): string | null {
  const url = textOrNull(value);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** Nur gültige Anbieterzeitpunkte bis zum Zeitpunkt der Beobachtung übernehmen. */
export function pastTimestampOrNull(value: unknown, observedAt: string): string | null {
  let milliseconds: number;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value))) {
    const numeric = Number(value);
    milliseconds = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  } else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const [year = 0, month = 0, day = 0] = value.slice(0, 10).split('-').map(Number);
    if (day < 1 || month < 1 || month > 12 || day > new Date(Date.UTC(year, month, 0)).getUTCDate())
      return null;
    milliseconds = Date.parse(value);
  } else return null;
  if (Number.isFinite(milliseconds) && milliseconds > 0 && milliseconds <= Date.parse(observedAt))
    return new Date(milliseconds).toISOString();
  return null;
}

/** Feldnamen einer Anbieterantwort bis zur zweiten Ebene; niemals Werte. */
export function vintedFieldNames(value: Record<string, unknown> | null): string[] {
  const names = new Set<string>();
  const valid = (name: string) => /^[a-z0-9_]{1,40}$/.test(name);
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (!valid(key)) continue;
    names.add(key);
    const nested = recordOrNull(Array.isArray(entry) ? entry[0] : entry);
    for (const inner of Object.keys(nested ?? {})) if (valid(inner)) names.add(key + '.' + inner);
  }
  return [...names].sort().slice(0, 400);
}
