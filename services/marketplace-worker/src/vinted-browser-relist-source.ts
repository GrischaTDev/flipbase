import type { MarketplaceListingResult } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedListingDeletionReceipt } from './cloud-browser-contracts.ts';
import type { NewVintedListingForm } from './new-vinted-listing-form.ts';
import { deleteVintedListing } from './vinted-browser-listing-delete.ts';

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
): Promise<MarketplaceListingResult | null> {
  const { page, accountId } = form;
  if (!recordSourceDeletion) throw new Error('Löschbeleg kann nicht gespeichert werden.');
  form.enter('relisting_delete');
  const removed = await deleteVintedListing(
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
  await form.checkAccount();
  return null;
}
