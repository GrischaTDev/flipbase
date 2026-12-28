import type { Locator, Page } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import type {
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { closeReservedListingPage } from './browser-step-limit.ts';
import type { VintedUploadedListingPhoto } from './vinted-browser-listing-photos.ts';
import {
  canVerifyVintedListingByItem,
  readVintedListingActiveState,
  verifyVintedListingSavedContent,
} from './vinted-browser-listing-result.ts';
import {
  observeVintedListingCreation,
  vintedListingSaveDestination,
  type VintedListingSaveDiagnostic,
} from './vinted-browser-listing-save.ts';
import { findSavedVintedListing } from './vinted-browser-saved-listing-lookup.ts';
import { VintedListingReadError, vintedListingReadSteps } from './vinted-listing-read-error.ts';
import {
  VintedListingSaveOutcome,
  type VintedListingSaveObserver,
} from './vinted-listing-save-outcome.ts';

interface PreparedVintedListing {
  page: Page;
  accountId: string;
  snapshot: MarketplaceListingSnapshot;
  uploaded: readonly VintedUploadedListingPhoto[];
  categoryPath: readonly number[];
  button: Locator;
  timeoutMs: number;
  beginWrite: () => Promise<void>;
  authorize: () => Promise<void>;
  onSaveDiagnostic?: ((diagnostic: VintedListingSaveDiagnostic) => void) | undefined;
}

/** Klickt genau einmal und wartet auf Vinteds Antwort oder die Weiterleitung; `false` heißt abgelehnt. */
async function clickSaveOnce(
  { button, timeoutMs }: PreparedVintedListing,
  outcome: VintedListingSaveOutcome,
  observer: VintedListingSaveObserver,
  landed: Promise<boolean>,
): Promise<boolean> {
  // Ein Klickfehler kann nach dem Versand eintreten. Ausschließlich lesen, nie erneut klicken.
  try {
    await button.click({ timeout: 5000, noWaitAfter: true });
    outcome.isSaveClicked = true;
  } catch {
    outcome.diagnosticStep = 'save_click_unconfirmed';
  }
  const navigation = landed.then((arrived) => (arrived ? undefined : observer.result));
  if (!observer.requested)
    await Promise.race([observer.result, navigation, wait(Math.min(timeoutMs, 1_000))]);
  if (observer.requested) await Promise.race([observer.result, navigation]);
  if (observer.rejected) {
    // Eine echte Ablehnung lässt die Maske stehen. Eine Weiterleitung hier noch abwarten.
    await Promise.race([landed, wait(1_000)]);
    return false;
  }
  // Die Navigation kann das Dokument während des ersten GET austauschen.
  if (observer.response === 'item_id' || observer.response === 'no_item_id')
    await Promise.race([landed, wait(100)]);
  return true;
}

/** Prüft Inhalt und Sichtbarkeit eines Inserats, dessen Nummer bereits bekannt ist. */
async function confirmSavedListing(
  { page, accountId, snapshot, uploaded, categoryPath, authorize }: PreparedVintedListing,
  outcome: VintedListingSaveOutcome,
  externalId: string,
  isContentVerified: boolean,
): Promise<MarketplaceListingResult> {
  let verificationPage = page;
  let isPublicationDelayed = false;
  try {
    const contentMatches =
      isContentVerified ||
      (await verifyVintedListingSavedContent(
        page,
        accountId,
        externalId,
        snapshot,
        uploaded,
        categoryPath,
        authorize,
        (step) => {
          if (outcome.createdExternalId) outcome.confirmationStep = 'saved_' + step;
        },
        () => {
          isPublicationDelayed = true;
        },
        true,
        outcome.reportMismatch,
      ));
    if (contentMatches === 'unverified') return await outcome.unverified();
    // Ein späterer Kontoimport darf einen Inhaltswiderspruch nicht per Status auflösen.
    if (!contentMatches) return await outcome.unconfirmed('mismatch');
    outcome.createdExternalId = externalId;
  } catch (error) {
    // Ein fehlendes Formular ist kein Inhaltswiderspruch. Die bekannte neue ID
    // direkt im eigenen Aktiv-Filter prüfen, bevor der Gesamtabruf einspringt.
    if (!canVerifyVintedListingByItem(snapshot)) {
      if (
        ['save_response', 'save_navigation', 'saved_navigation', 'saved_form'].includes(
          outcome.confirmationStep,
        )
      )
        outcome.confirmationStep = 'saved_controls';
      return await outcome.unconfirmed('unavailable');
    }
    if (!outcome.createdExternalId) return await outcome.unconfirmed();
    if (!['saved_navigation', 'saved_form'].includes(outcome.confirmationStep)) throw error;
    await authorize();
    verificationPage = await page.context().newPage();
  }
  if (isPublicationDelayed) return outcome.confirmed(externalId, 'processing');
  try {
    const isActive = await readVintedListingActiveState(
      verificationPage,
      accountId,
      externalId,
      snapshot.content.title,
      authorize,
      (step) => {
        outcome.confirmationStep = 'active_' + step;
      },
    );
    if (!isActive) return await outcome.unconfirmed();
  } finally {
    if (verificationPage !== page) await closeReservedListingPage(verificationPage);
  }
  return outcome.confirmed(externalId, 'active');
}

/**
 * Sendet die vollständig geprüfte Maske genau einmal ab und belegt das neue Inserat.
 * Ab dem Klick wird ausschließlich gelesen; ein fehlender Beleg bleibt unklar.
 */
export async function publishAndConfirmVintedListing(
  listing: PreparedVintedListing,
): Promise<MarketplaceListingResult> {
  const { page, accountId, timeoutMs, beginWrite } = listing;
  const outcome = new VintedListingSaveOutcome(listing);
  await beginWrite();
  try {
    // Die echte Formularantwort beobachten, keinen eigenen API-Schreibaufruf auslösen.
    // Vinted leitet eine Neuanlage auch zum eigenen Profil statt zur Artikeladresse weiter.
    const landed = page
      .waitForURL((url) => vintedListingSaveDestination(url, accountId) !== null, {
        timeout: timeoutMs,
        waitUntil: 'domcontentloaded',
      })
      .then(
        () => true,
        () => false,
      );
    const observer = await observeVintedListingCreation(page, timeoutMs, !!outcome.photoFolders);
    outcome.observer = observer;
    let saved: Awaited<ReturnType<typeof findSavedVintedListing>>;
    try {
      if (!(await clickSaveOnce(listing, outcome, observer, landed)))
        return await outcome.unconfirmed();
      saved = await findSavedVintedListing({ ...listing, outcome, observer });
    } finally {
      await observer.close();
    }
    if ('result' in saved) return saved.result;
    return await confirmSavedListing(listing, outcome, saved.externalId, saved.isContentVerified);
  } catch (error) {
    if (error instanceof VintedListingReadError && vintedListingReadSteps.includes(error.step))
      outcome.confirmationStep += '_' + error.step;
    return await outcome.unconfirmed();
  }
}
