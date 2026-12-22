import type { Page } from 'playwright';
import { findVintedWardrobeListingState } from './vinted-account-import.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { fetchVintedListingItemRecord } from './vinted-browser-listing-item.ts';
import { readVintedListingActiveState } from './vinted-browser-listing-result.ts';

/**
 * Ergebnis der gezielten Statusprüfung eines einzelnen eigenen Inserats. Nur `active` und
 * `processing` sind belastbar; alles andere klärt weiter der reguläre Kontoabgleich.
 */
export type VintedListingPublicationCheck = 'active' | 'processing' | 'unknown';

export const vintedListingPublicationChecks: readonly VintedListingPublicationCheck[] = [
  'active',
  'processing',
  'unknown',
];

/** Prüft, ob ein gelesener Artikeldatensatz noch Vinteds Hinweis auf eine verzögerte Veröffentlichung trägt. */
export function vintedListingStillProcessing(
  item: unknown,
  accountId: string,
  externalId: string,
): boolean | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const record = item as Record<string, unknown>;
  if (String(record['id']) !== externalId) return null;
  const owner = record['user_id'];
  if (owner !== undefined && owner !== null && String(owner) !== accountId) return null;
  const alert = record['item_alert'];
  const nested =
    alert && typeof alert === 'object' && !Array.isArray(alert)
      ? (alert as Record<string, unknown>)['item_alert_type']
      : undefined;
  return nested === 'delayed_publication' || record['item_alert_type'] === 'delayed_publication';
}

/**
 * Nutzt auch im Browser zuerst den Kleiderschrank. Fehlt das Inserat dort,
 * bleiben die Einzelabfrage und der eigene Aktiv-Filter als Ausweichweg.
 * Speichert nichts; fremde oder unklare Antworten ergeben `unknown`.
 */
export async function readVintedListingPublicationState(
  page: Page,
  accountId: string,
  externalId: string,
  title: string,
  authorize: () => Promise<void>,
): Promise<VintedListingPublicationCheck> {
  await authorize();
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !/^[1-9][0-9]{0,31}$/.test(externalId) ||
    typeof title !== 'string' ||
    !title.trim() ||
    (await readVintedAccountIdentity(page))?.id !== accountId
  )
    return 'unknown';
  const state = await findVintedWardrobeListingState(page, accountId, externalId, title, authorize);
  if (state !== null) return state;
  const processing = vintedListingStillProcessing(
    await fetchVintedListingItemRecord(page, externalId),
    accountId,
    externalId,
  );
  await authorize();
  if (processing === null) return 'unknown';
  if (processing) return 'processing';
  const contexts = page.context();
  const verification = await contexts.newPage();
  try {
    return (await readVintedListingActiveState(
      verification,
      accountId,
      externalId,
      title,
      authorize,
    ))
      ? 'active'
      : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    await verification.close().catch(() => undefined);
  }
}
