import { setTimeout as wait } from 'node:timers/promises';
import type { MarketplaceListingResult } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedListingDeletionReceipt } from './cloud-browser-contracts.ts';
import type { NewVintedListingForm } from './new-vinted-listing-form.ts';
import { deleteVintedListing } from './vinted-browser-listing-delete.ts';

/**
 * Kurze Sicherheitspause zwischen bestätigter Löschung (HTTP 404) und sofortigem
 * Neu-Veröffentlichen, damit Vinteds interne Dienste die Entfernung verarbeiten können.
 */
export const defaultRelistPostDeleteDelayMs = 5_000;

/**
 * Löscht beim Relisten das alte Inserat. Die vollständigen Angaben, privaten Originale und
 * angenommenen Uploads liegen dann schon in der Maske. Erst nach bestätigter und gespeicherter
 * Löschung darf die neue Veröffentlichung beginnen; `null` heißt: jetzt veröffentlichen.
 */
export async function deleteRelistedVintedListing(
  form: NewVintedListingForm,
  externalId: string,
  beginWrite: () => Promise<void>,
  recordSourceDeletion: ((receipt: VintedListingDeletionReceipt) => Promise<boolean>) | undefined,
  postDeleteDelayMs = defaultRelistPostDeleteDelayMs,
  deleteListing = deleteVintedListing,
): Promise<MarketplaceListingResult | null> {
  const { page, accountId } = form;
  if (!recordSourceDeletion) throw new Error('Löschbeleg kann nicht gespeichert werden.');
  form.enter('relisting_delete');
  const removed = await deleteListing(
    () => page.context().newPage(),
    externalId,
    accountId,
    Object.assign(() => form.authorize(), { beforeWrite: beginWrite }),
    // Die geöffnete Verkaufsmaske gehört bereits nachweislich zu diesem Konto.
    { sessionPage: page, acceptsMissing: true },
  );
  // Eine unklare Löschung darf erneut geprüft werden: Fehlt das alte Inserat, gilt sie als belegt.
  if (removed.status !== 'confirmed')
    return {
      outcome: 'failed',
      errorCode:
        'relisting_delete_' +
        removed.step +
        '_' +
        (removed.status === 'failed' ? 'failed' : 'unconfirmed'),
    };
  const receipt = { externalId, verifiedAt: new Date().toISOString() };
  if (!(await recordSourceDeletion(receipt)))
    return { outcome: 'relisting_deleted', ...receipt, externalAccountId: accountId };
  if (postDeleteDelayMs > 0) await wait(postDeleteDelayMs);
  await form.checkAccount();
  return null;
}
