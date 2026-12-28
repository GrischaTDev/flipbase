import {
  isVintedAccountBanSignal,
  vintedAccountBanSignal,
  type VintedAccountBanSignal,
} from './vinted-account-restriction-probe.ts';
import { recordOrNull } from './vinted-response-values.ts';

export interface VintedAccountBanState {
  readonly banned: boolean;
  /** Sperrende bei befristeter Sperre; `null` bei dauerhafter Sperre oder ohne Sperre. */
  readonly banDate: string | null;
  /** Rohsignal für die interne Codeliste, nur bei auffälligen Kontofeldern. */
  readonly signal?: VintedAccountBanSignal;
}

function vintedBanTime(rawDate: unknown): string | null {
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const text = rawDate.trim();
    // Ein reines Datum (z. B. Ablauf einer befristeten Einschränkung) gilt ab Tagesbeginn UTC.
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text)
      ? Date.parse(text + 'T00:00:00.000Z')
      : /^\d{10,13}$/.test(text)
        ? Number(text) < 10_000_000_000
          ? Number(text) * 1000
          : Number(text)
        : Date.parse(text);
    return Number.isFinite(parsed) && parsed > 0 ? new Date(parsed).toISOString() : null;
  }
  if (typeof rawDate === 'number' && Number.isFinite(rawDate) && rawDate > 0) {
    const ms = rawDate < 10_000_000_000 ? rawDate * 1000 : rawDate;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

/** Auffällige Sperr- und Kontofelder als Rohsignal für die interne Codeliste. */
function vintedProfileBanSignal(user: Record<string, unknown>): VintedAccountBanSignal | undefined {
  const restriction = user['action_restriction'];
  const status = user['account_status'];
  const noticeable =
    user['is_account_banned'] === true ||
    (restriction !== null && restriction !== undefined) ||
    (typeof status === 'number' && status !== 0) ||
    user['soft_restricted_by_terms'] === true;
  if (!noticeable) return undefined;
  const fields: Record<string, unknown> = {
    is_account_banned: user['is_account_banned'],
    account_ban_date: user['account_ban_date'] ?? null,
    account_status: status ?? null,
    soft_restricted_by_terms: user['soft_restricted_by_terms'] ?? null,
  };
  const details = recordOrNull(restriction);
  if (details)
    for (const [key, value] of Object.entries(details)) fields['action_restriction.' + key] = value;
  else if (restriction !== null && restriction !== undefined)
    fields['action_restriction'] = restriction;
  return vintedAccountBanSignal('profile', fields);
}

/**
 * Liest den Vinted-Sperrstatus aus `/api/v2/users/current`: `is_account_banned` für eine
 * Kontosperre, `action_restriction` mit `expiration_date` für eine befristete Einschränkung
 * (belegt: `action: 6` bei einer 5-Tage-Sperre, 17.12.2026).
 */
export function parseVintedAccountBan(profileValue: unknown): VintedAccountBanState | null {
  const user = recordOrNull(recordOrNull(profileValue)?.['user']);
  if (typeof user?.['is_account_banned'] !== 'boolean') return null;
  const signal = vintedProfileBanSignal(user);
  const withSignal = (state: VintedAccountBanState): VintedAccountBanState =>
    signal ? { ...state, signal } : state;
  if (user['is_account_banned'])
    return withSignal({ banned: true, banDate: vintedBanTime(user['account_ban_date']) });
  // Eine Einschränkung ohne lesbares Ende wird nur notiert: Ohne Ende würde sie wie eine
  // dauerhafte Sperre den automatischen Abruf anhalten.
  const restrictionEnd = vintedBanTime(
    recordOrNull(user['action_restriction'])?.['expiration_date'],
  );
  if (restrictionEnd) return withSignal({ banned: true, banDate: restrictionEnd });
  return withSignal({ banned: false, banDate: null });
}

/** Prüft einen bereits geparsten Kontosperrstatus an Prozessgrenzen erneut, ohne Zusatzfelder. */
export function isVintedAccountBanState(value: unknown): value is VintedAccountBanState {
  const ban = recordOrNull(value);
  return (
    ban !== null &&
    Object.keys(ban).every((key) => ['banned', 'banDate', 'signal'].includes(key)) &&
    Object.hasOwn(ban, 'banned') &&
    Object.hasOwn(ban, 'banDate') &&
    typeof ban['banned'] === 'boolean' &&
    (!Object.hasOwn(ban, 'signal') || isVintedAccountBanSignal(ban['signal'])) &&
    (ban['banDate'] === null ||
      (ban['banned'] === true &&
        typeof ban['banDate'] === 'string' &&
        /^\d{4}-\d{2}-\d{2}T/.test(ban['banDate']) &&
        Number.isFinite(Date.parse(ban['banDate']))))
  );
}
