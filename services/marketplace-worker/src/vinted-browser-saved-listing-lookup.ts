import type { Page } from 'playwright';
import type {
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { findVintedCreatedListing } from './vinted-browser-created-listing.ts';
import type { VintedUploadedListingPhoto } from './vinted-browser-listing-photos.ts';
import {
  canVerifyVintedListingByItem,
  readVintedPublishedListing,
} from './vinted-browser-listing-result.ts';
import { vintedListingSaveDestination } from './vinted-browser-listing-save.ts';
import {
  newVintedListingUrl,
  type VintedListingSaveObserver,
  type VintedListingSaveOutcome,
} from './vinted-listing-save-outcome.ts';

interface SavedVintedListingLookup {
  readonly page: Page;
  readonly accountId: string;
  readonly snapshot: MarketplaceListingSnapshot;
  readonly uploaded: readonly VintedUploadedListingPhoto[];
  readonly authorize: () => Promise<void>;
  readonly outcome: VintedListingSaveOutcome;
  readonly observer: VintedListingSaveObserver;
}

/** Entweder steht das Ergebnis fest oder die gefundene Nummer braucht noch die Inhaltsprüfung. */
export type SavedVintedListing =
  | { readonly result: MarketplaceListingResult }
  | { readonly externalId: string; readonly isContentVerified: boolean };

/** Vergleicht alle Stellen, an denen Vinted die neue Inseratnummer nennt. */
function readCreatedListingId(
  { snapshot, outcome, observer }: SavedVintedListingLookup,
  landing: string | null,
): string | null {
  const itemId = landing === 'profile' ? null : landing;
  const formId = outcome.photoFolders && landing ? observer.formItemId : null;
  outcome.createdExternalId = observer.itemId;
  if (outcome.createdExternalId) outcome.confirmationStep = 'save_navigation';
  const ids = new Set([outcome.createdExternalId, itemId, formId].filter(Boolean));
  const previous = snapshot.relistExternalId && ids.has(snapshot.relistExternalId);
  if (ids.size > 1 || previous) {
    outcome.reportMismatch(previous ? 'previous' : 'item');
    if (outcome.createdExternalId === snapshot.relistExternalId) outcome.createdExternalId = null;
    return 'mismatch';
  }
  return outcome.createdExternalId ?? (outcome.photoFolders ? (itemId ?? formId) : null);
}

/** Sucht nach dem einen Speicherklick ausschließlich lesend nach dem neuen Inserat. */
export async function findSavedVintedListing(
  lookup: SavedVintedListingLookup,
): Promise<SavedVintedListing> {
  const { page, accountId, snapshot, uploaded, authorize, outcome, observer } = lookup;
  const { photoFolders } = outcome;
  const destination = () => vintedListingSaveDestination(new URL(page.url()), accountId);
  const mismatch = async () => ({ result: await outcome.unconfirmed('mismatch') });
  let externalId = readCreatedListingId(lookup, destination());
  if (externalId === 'mismatch') return mismatch();
  if (!destination() && page.url() !== newVintedListingUrl)
    return { result: await outcome.unconfirmed('unavailable') };
  const canCheckItem = canVerifyVintedListingByItem(snapshot);
  const checkItem = (id: string) => {
    if (canCheckItem) outcome.lookup = 'item';
    return readVintedPublishedListing(
      page,
      accountId,
      id,
      snapshot,
      uploaded,
      authorize,
      observer.createdItem,
      outcome.reportMismatch,
    );
  };
  let state = externalId ? await checkItem(externalId) : null;
  if (state === 'mismatch') return mismatch();
  // Kurz nach dem Speichern liefert die Einzelabfrage noch wechselnde Angaben. Dann
  // entscheidet der Kleiderschrank; nur ohne Fotobeleg und ohne bekannte ID bleibt der Auftrag sofort offen.
  if (state === 'unverified' && !photoFolders && !externalId)
    return { result: await outcome.unverified() };
  if (externalId && (state === 'active' || state === 'processing'))
    return { result: outcome.confirmed(externalId, state) };

  // Ohne Nummer helfen nur die frischen Fotos in voller Reihenfolge. Mit Nummer genügt
  // auch ohne Foto-Ordner ein Blick auf die neuesten Artikel im eigenen Kleiderschrank.
  if ((photoFolders || externalId) && (!externalId || canCheckItem)) {
    const created = await findVintedCreatedListing(
      page,
      {
        accountId,
        externalId,
        photoFolders,
        photoCount: snapshot.images.length,
        title: snapshot.content.title,
        priceCents: snapshot.content.priceCents,
        currency: snapshot.content.currency,
        previousExternalId: snapshot.relistExternalId ?? null,
      },
      authorize,
      externalId ? (state === 'unverified' ? [0, 500, 1_200] : [0]) : undefined,
      outcome.reportMismatch,
    );
    if (observer.rejected) return { result: await outcome.unconfirmed() };
    const lateId = readCreatedListingId(lookup, destination());
    const match = typeof created === 'string' ? null : created;
    const candidate = externalId ?? lateId ?? match?.externalId;
    if (lateId === 'mismatch' || created === 'mismatch') return mismatch();
    if (created === 'unverified') return { result: await outcome.unverified() };
    if ((lateId && lateId !== candidate) || (match && match.externalId !== candidate)) {
      outcome.reportMismatch('item');
      return mismatch();
    }
    if (!externalId && candidate) {
      externalId = candidate;
      state = await checkItem(externalId);
      if (state === 'mismatch') return mismatch();
      if (state === 'active' || state === 'processing')
        return { result: outcome.confirmed(externalId, state) };
    }
    if (match) {
      if (state === 'unverified' && canCheckItem) {
        // Vinteds Daten hatten inzwischen Zeit; ein bleibender Widerspruch zählt weiterhin.
        state = await checkItem(match.externalId);
        if (state === 'mismatch') return mismatch();
      }
      outcome.lookup = 'wardrobe';
      // Alle frischen Fotos in richtiger Reihenfolge, Konto, Titel, Preis und Status stimmen.
      // Eine noch unvollständige Einzelabfrage widerlegt diesen Beleg nicht, auch nicht bei
      // Zusatzmerkmalen wie der Zielgruppe eines Schals. Ein echter Widerspruch endet oben.
      if (canCheckItem) return { result: outcome.confirmed(match.externalId, match.providerState) };
    } else if (typeof created === 'string') outcome.lookup = created;
    if (state === 'unverified') return { result: await outcome.unverified() };
  }
  if (!externalId) return { result: await outcome.unconfirmed() };
  const isContentVerified = state === 'content';
  if (canCheckItem && !destination() && outcome.lookup !== 'wardrobe' && !isContentVerified)
    return {
      result: await outcome.unconfirmed(outcome.lookup === 'missing' ? 'missing' : 'unavailable'),
    };
  // Ab hier beschreibt der konkrete Formular- oder Aktivitätsbefund den Abbruch.
  if (outcome.lookup === 'missing' || outcome.lookup === 'unavailable') outcome.lookup = 'item';
  return { externalId, isContentVerified };
}
