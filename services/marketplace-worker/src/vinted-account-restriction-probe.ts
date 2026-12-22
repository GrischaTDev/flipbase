/**
 * Messpunkt für Vinted-Kontosperren: Was liefert Vinted bei einem gesperrten oder
 * eingeschränkten Konto tatsächlich zurück? Erfasst werden nur Felder, deren Name nach
 * Sperre, Einschränkung oder Kontozustand klingt, und nur einfache Werte. Keine Anfrage
 * zusätzlich, keine Speicherung in der Datenbank, keine Wirkung auf den Abgleich.
 */

export type VintedRestrictionValue = boolean | number | string | null;

export interface VintedAccountRestrictionProbe {
  /** `profile`: erfolgreiche Profilabfrage; `forbidden`: von Vinted mit 403 abgelehnte Profilabfrage. */
  readonly source: 'profile' | 'forbidden';
  readonly fields: Readonly<Record<string, VintedRestrictionValue>>;
  /** Nur Feldnamen des Profilobjekts, keine Werte; zeigt anders benannte Sperrfelder. */
  readonly fieldNames?: readonly string[];
}

const restrictionKey =
  /ban|restrict|suspen|block|limit|frozen|freez|lock|moderat|warn|penal|violat|deactiv|delet|closed|status|hold|holiday|until|expire/i;
const fieldName = /^[A-Za-z0-9_.[\]]{1,80}$/;
const maxFields = 40;
const maxFieldNames = 400;
const maxText = 200;

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function scalar(value: unknown): VintedRestrictionValue | undefined {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = [...value]
    .map((character) =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? ' ' : character,
    )
    .join('')
    .trim();
  return text.length <= maxText ? text : text.slice(0, maxText) + '…';
}

function addScalars(
  target: Record<string, VintedRestrictionValue>,
  prefix: string,
  value: Record<string, unknown>,
): void {
  for (const [key, entry] of Object.entries(value)) {
    if (Object.keys(target).length >= maxFields) return;
    const name = prefix + '.' + key;
    const plain = scalar(entry);
    if (plain !== undefined && fieldName.test(name)) target[name] = plain;
  }
}

/** Sperrbezogene Felder aus dem `user`-Objekt von `/api/v2/users/current`. */
export function readVintedAccountRestrictionFields(
  profile: unknown,
): VintedAccountRestrictionProbe | null {
  const user = plainRecord(plainRecord(profile)?.['user']);
  if (!user) return null;
  const fields: Record<string, VintedRestrictionValue> = {};
  const fieldNames = new Set<string>();
  for (const [key, value] of Object.entries(user)) {
    if (!/^[a-z0-9_]{1,40}$/.test(key)) continue;
    fieldNames.add(key);
    const nested = plainRecord(Array.isArray(value) ? value[0] : value);
    for (const inner of Object.keys(nested ?? {}))
      if (/^[a-z0-9_]{1,40}$/.test(inner)) fieldNames.add(key + '.' + inner);
    if (!restrictionKey.test(key) || Object.keys(fields).length >= maxFields) continue;
    const plain = scalar(value);
    if (plain !== undefined) fields[key] = plain;
    else if (Array.isArray(value)) {
      fields[key + '.length'] = value.length;
      const first = plainRecord(value[0]);
      if (first) addScalars(fields, key + '[0]', first);
    } else if (nested) addScalars(fields, key, nested);
  }
  return {
    source: 'profile',
    fields,
    fieldNames: [...fieldNames].sort().slice(0, maxFieldNames),
  };
}

/**
 * Inhalt einer 403-Antwort auf die Profilabfrage. `body` ist der rohe Antworttext
 * (höchstens die ersten 64 KB), `contentType` der gemeldete Inhaltstyp.
 */
export function readVintedForbiddenProfileResponse(
  contentType: string | null,
  body: string,
): VintedAccountRestrictionProbe {
  const fields: Record<string, VintedRestrictionValue> = {
    status: 403,
    content_type: scalar(contentType ?? null) ?? null,
  };
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = undefined;
  }
  const response = plainRecord(json);
  if (response) {
    for (const [key, value] of Object.entries(response)) {
      if (Object.keys(fields).length >= maxFields || !/^[a-z0-9_]{1,40}$/.test(key)) continue;
      const plain = scalar(value);
      if (plain !== undefined) fields[key] = plain;
      else if (Array.isArray(value)) {
        fields[key + '.length'] = value.length;
        const first = plainRecord(value[0]);
        if (first) addScalars(fields, key + '[0]', first);
        else if (scalar(value[0]) !== undefined) fields[key + '[0]'] = scalar(value[0]) ?? null;
      } else {
        const nested = plainRecord(value);
        if (nested) addScalars(fields, key, nested);
      }
    }
  } else {
    const title = /<title[^>]*>([^<]{0,400})<\/title>/i.exec(body)?.[1];
    fields['html_title'] = title === undefined ? null : (scalar(title) ?? null);
    fields['mentions_datadome'] = /datadome|captcha-delivery/i.test(body);
    fields['body_length'] = body.length;
  }
  return { source: 'forbidden', fields };
}

/** Prüft einen Messwert, der aus dem isolierten Browserprozess zurückkommt. */
export function parseVintedAccountRestrictionProbe(
  value: unknown,
): VintedAccountRestrictionProbe | undefined {
  const probe = plainRecord(value);
  if (!probe || (probe['source'] !== 'profile' && probe['source'] !== 'forbidden'))
    return undefined;
  const rawFields = plainRecord(probe['fields']);
  if (!rawFields) return undefined;
  const fields: Record<string, VintedRestrictionValue> = {};
  for (const [key, entry] of Object.entries(rawFields).slice(0, maxFields)) {
    const plain = scalar(entry);
    if (plain !== undefined && fieldName.test(key)) fields[key] = plain;
  }
  const rawNames = probe['fieldNames'];
  const fieldNames = Array.isArray(rawNames)
    ? rawNames
        .filter((name): name is string => typeof name === 'string' && fieldName.test(name))
        .slice(0, maxFieldNames)
    : undefined;
  return { source: probe['source'], fields, ...(fieldNames ? { fieldNames } : {}) };
}

/** Eine Protokollzeile; `null`, wenn sich am Messwert für dieses Konto nichts geändert hat. */
export class VintedRestrictionProbeLog {
  private readonly lastByAccount = new Map<string, string>();

  line(
    operationId: string,
    accountId: string | undefined,
    probe: VintedAccountRestrictionProbe,
  ): string | null {
    const signature = JSON.stringify(probe);
    if (accountId && probe.source === 'profile') {
      if (this.lastByAccount.get(accountId) === signature) return null;
      if (this.lastByAccount.size >= 500) this.lastByAccount.clear();
      this.lastByAccount.set(accountId, signature);
    }
    return (
      JSON.stringify({
        event: 'vinted_account_restriction_probe',
        operationId,
        ...(accountId ? { accountId } : {}),
        ...probe,
      }) + '\n'
    );
  }
}

/**
 * Kennungen, mit denen Vinted die Profilabfrage eines dauerhaft gesperrten Kontos eindeutig
 * ablehnt. `106` („access_denied“) ist bewusst NICHT enthalten: Am 22.12.2026 wurde belegt,
 * dass Vinted genau denselben Code `106` auch bei jeder abgemeldeten Gast-Sitzung
 * (`scope: "public"`, z. B. nach `/web/api/auth/expire-cookies`) liefert — selbst beim
 * ursprünglichen Referenzkonto vom 17.12.2026 lagen Gast-Cookies vor. Neue Codes erst nach
 * eindeutigem Nachweis bei nachweislich angemeldeter Sitzung ergänzen.
 */
export const vintedPermanentBanCodes: ReadonlySet<number> = new Set();

/** Flaches Rohsignal für die interne Codeliste; `source` nennt die Herkunft. */
export type VintedAccountBanSignal = Readonly<Record<string, VintedRestrictionValue>>;

const signalKey = /^[a-z_][a-z0-9_.]{0,79}$/;
const maxSignalFields = 20;

function signalValue(value: unknown): VintedRestrictionValue | undefined {
  const plain = scalar(value);
  return typeof plain === 'string' && plain.length > maxText
    ? plain.slice(0, maxText - 1) + '…'
    : plain;
}

/** Baut das Rohsignal aus einfachen Feldern; verschachtelte Werte und fremde Namen fallen weg. */
export function vintedAccountBanSignal(
  source: VintedAccountRestrictionProbe['source'],
  fields: Readonly<Record<string, unknown>>,
): VintedAccountBanSignal {
  const signal: Record<string, VintedRestrictionValue> = { source };
  for (const [key, value] of Object.entries(fields)) {
    if (Object.keys(signal).length > maxSignalFields) break;
    if (key === 'source' || !signalKey.test(key)) continue;
    const plain = signalValue(value);
    if (plain !== undefined) signal[key] = plain;
  }
  return signal;
}

/** Prüft ein Rohsignal erneut, bevor es die Prozessgrenze oder die Datenbank erreicht. */
export function isVintedAccountBanSignal(value: unknown): value is VintedAccountBanSignal {
  const signal = plainRecord(value);
  if (!signal || (signal['source'] !== 'profile' && signal['source'] !== 'forbidden')) return false;
  const entries = Object.entries(signal);
  return (
    entries.length <= maxSignalFields + 1 &&
    entries.every(
      ([key, entry]) =>
        signalKey.test(key) &&
        (entry === null ||
          typeof entry === 'boolean' ||
          (typeof entry === 'number' && Number.isFinite(entry)) ||
          (typeof entry === 'string' && entry.length <= maxText)),
    )
  );
}

/**
 * Deutet eine von Vinted abgelehnte Profilabfrage. Nur eine JSON-Antwort mit Code gilt als
 * Signal (eine HTML-Seite stammt vom Bot-Schutz); als Sperre zählen nur bekannte Codes.
 */
export function readVintedForbiddenAccountBan(
  probe: VintedAccountRestrictionProbe,
): { readonly banned: boolean; readonly signal: VintedAccountBanSignal } | null {
  if (probe.source !== 'forbidden' || !Object.hasOwn(probe.fields, 'code')) return null;
  const code = probe.fields['code'];
  return {
    banned: typeof code === 'number' && vintedPermanentBanCodes.has(code),
    signal: vintedAccountBanSignal('forbidden', probe.fields),
  };
}
