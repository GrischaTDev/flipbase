import type { Locator, Page } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import type {
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { closeReservedListingPage } from './browser-step-limit.ts';
import { findVintedCreatedListing } from './vinted-browser-created-listing.ts';
import type { VintedUploadedListingPhoto } from './vinted-browser-listing-photos.ts';
import {
  canVerifyVintedListingByItem,
  readVintedPublishedListing,
  readVintedListingActiveState,
  verifyVintedListingSavedContent,
  type VintedListingMismatch,
} from './vinted-browser-listing-result.ts';
import {
  invalidListingFields,
  observeVintedListingCreation,
  vintedListingSaveDestination,
  type VintedListingSaveDiagnostic,
} from './vinted-browser-listing-save.ts';
import {
  isVintedListingResult,
  vintedListingFormSelector,
  vintedListingPhotoAssetKey,
} from './vinted-listing-contracts.ts';
import { VintedListingReadError, vintedListingReadSteps } from './vinted-listing-read-error.ts';

const newListingUrl = 'https://www.vinted.de/items/new';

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
  onSaveDiagnostic?: (diagnostic: VintedListingSaveDiagnostic) => void;
}

/**
 * Sendet die vollständig geprüfte Maske genau einmal ab und belegt das neue Inserat.
 * Ab dem Klick wird ausschließlich gelesen; ein fehlender Beleg bleibt unklar.
 */
export async function publishAndConfirmVintedListing({
  page,
  accountId,
  snapshot,
  uploaded,
  categoryPath,
  button,
  timeoutMs: timeout,
  beginWrite,
  authorize,
  onSaveDiagnostic,
}: PreparedVintedListing): Promise<MarketplaceListingResult> {
  // Nur feste Prüfschritte speichern; Anbieterantworten und Artikeldaten bleiben im Browser.
  let confirmationStep = 'save_response';
  let createdExternalId: string | null = null;
  let saveClicked = false;
  let diagnosticStep: string | undefined;
  let lookup: VintedListingSaveDiagnostic['lookup'];
  const reportMismatch = (field: VintedListingMismatch | 'multiple' | 'previous') => {
    diagnosticStep = 'save_mismatch_' + field;
  };
  // Die Uploadordner sind von Vinted vergebene Kennungen der gerade angenommenen Fotos.
  // Ohne vollständige, eindeutige Folge bleibt ein Auftrag ohne Erstellungsnummer offen.
  const folders = uploaded.map(
    (photo) => photo.directImageId ?? vintedListingPhotoAssetKey(photo.previewUrl)?.split('/')[0],
  );
  const photoReceipt =
    folders.length > 0 &&
    folders.every((folder): folder is string => !!folder && /^[A-Za-z0-9_-]{33}$/.test(folder)) &&
    new Set(folders).size === folders.length
      ? folders
      : null;
  let observer: Awaited<ReturnType<typeof observeVintedListingCreation>> | undefined;
  const landingKind = (): VintedListingSaveDiagnostic['destination'] => {
    try {
      const landing = vintedListingSaveDestination(new URL(page.url()), accountId);
      return landing === 'profile' ? 'profile' : landing ? 'item' : 'other';
    } catch {
      return 'other';
    }
  };
  // Nur feste Kategorien, Zahlen und Anfragemuster protokollieren, keine Texte oder Kennungen.
  const reportSave = (
    finding: Pick<
      VintedListingSaveDiagnostic,
      'confirmed' | 'step' | 'destination' | 'invalidFields'
    >,
  ) => {
    try {
      onSaveDiagnostic?.({
        ...finding,
        relist: !!snapshot.relistExternalId,
        clicked: saveClicked,
        requested: observer?.requested ?? false,
        ...(lookup && { lookup }),
        response: observer?.response ?? 'none',
        status: observer?.responseStatus ?? null,
        ...(observer?.writes.length && { writes: observer.writes }),
      });
    } catch {
      // Die Diagnose darf das Ergebnis nie verändern.
    }
  };
  const unconfirmed = async (): Promise<MarketplaceListingResult> => {
    const response = observer?.response ?? 'none';
    // Eine eindeutige Ablehnung hat nichts angelegt; der Entwurf darf danach erneut gesendet werden.
    // Leitet Vinted trotzdem weiter, widersprechen sich die Belege und das Ergebnis bleibt offen.
    const isRejected =
      !!observer?.rejected &&
      lookup !== 'mismatch' &&
      !createdExternalId &&
      !observer.formItemId &&
      !page.isClosed() &&
      page.url() === newListingUrl;
    if (lookup === 'mismatch') {
      if (!diagnosticStep?.startsWith('save_mismatch_')) diagnosticStep = 'save_item_mismatch';
      if (confirmationStep === 'save_navigation' || confirmationStep === 'save_response')
        confirmationStep = 'saved_item_mismatch';
    } else if (observer?.rejected) diagnosticStep = 'save_rejected';
    else if (lookup === 'missing') diagnosticStep = 'save_check_missing';
    else if (lookup === 'unavailable') diagnosticStep = 'save_check_unavailable';
    else if (confirmationStep === 'save_response')
      diagnosticStep = !observer?.requested
        ? 'save_click_unconfirmed'
        : response === 'no_item_id'
          ? 'save_missing_id'
          : 'save_response_lost';
    const result: MarketplaceListingResult = isRejected
      ? { outcome: 'failed', errorCode: 'provider_rejected' }
      : {
          outcome: 'outcome_unknown',
          errorCode: 'provider_unconfirmed_' + confirmationStep,
          ...(createdExternalId
            ? { externalId: createdExternalId, externalAccountId: accountId }
            : confirmationStep === 'save_response' && observer && !observer.rejected && photoReceipt
              ? { uploadedPhotoFolders: photoReceipt, externalAccountId: accountId }
              : {}),
        };
    if (!onSaveDiagnostic) return result;
    let step = diagnosticStep ?? confirmationStep;
    const destination = landingKind();
    let invalidFields: number | null = null;
    try {
      if (!page.isClosed()) {
        const invalid = await page
          .locator(vintedListingFormSelector + ' [aria-invalid="true"]')
          .evaluateAll(invalidListingFields);
        invalidFields = invalid.count;
        if (invalid.field && confirmationStep === 'save_response' && destination === 'other')
          step = 'invalid_' + invalid.field;
      }
    } catch {
      // Ein bereits gewechseltes Dokument liefert keine Formularfehler.
    }
    reportSave({ step, destination, invalidFields });
    return result;
  };
  // Nach einem Widerspruch darf ein schwächerer Statusbeleg den Auftrag nicht bestätigen.
  // Ohne Inseratnummer bleibt der Fotobeleg erhalten: Der Kontoabgleich vergleicht damit
  // später Fotos und Inhalt vollständig, statt das vorhandene Inserat zu übersehen.
  const unverified = () => {
    if (createdExternalId || !photoReceipt) confirmationStep = 'saved_item_check';
    lookup = 'unavailable';
    return unconfirmed();
  };
  await beginWrite();
  try {
    // Die echte Formularantwort beobachten, keinen eigenen API-Schreibaufruf auslösen.
    // Vinted leitet eine Neuanlage auch zum eigenen Profil statt zur Artikeladresse weiter.
    const landed = page
      .waitForURL((url) => vintedListingSaveDestination(url, accountId) !== null, {
        timeout,
        waitUntil: 'domcontentloaded',
      })
      .then(
        () => true,
        () => false,
      );
    const saveObserver = await observeVintedListingCreation(page, timeout, !!photoReceipt);
    observer = saveObserver;
    let externalId: string | null;
    let contentVerified = false;
    const confirmed = (id: string, providerState: 'active' | 'processing') => {
      // Ohne erkannte Antwort belegt erst die Messung, wohin Vinteds Seite tatsächlich speichert.
      if (saveObserver.response !== 'item_id')
        reportSave({
          confirmed: true,
          step: 'save_response_unrecognized',
          destination: landingKind(),
          invalidFields: null,
        });
      return withConfirmedListingImage(
        {
          outcome: 'confirmed',
          action: 'publish',
          externalId: id,
          externalAccountId: accountId,
          providerState,
          verifiedAt: new Date().toISOString(),
        },
        uploaded,
        accountId,
      );
    };
    try {
      // Ein Klickfehler kann nach dem Versand eintreten. Ausschließlich lesen, nie erneut klicken.
      try {
        await button.click({ timeout: 5000, noWaitAfter: true });
        saveClicked = true;
      } catch {
        diagnosticStep = 'save_click_unconfirmed';
      }
      const navigation = landed.then((arrived) => (arrived ? undefined : saveObserver.result));
      if (!saveObserver.requested)
        await Promise.race([saveObserver.result, navigation, wait(Math.min(timeout, 1_000))]);
      if (saveObserver.requested) await Promise.race([saveObserver.result, navigation]);
      if (saveObserver.rejected) {
        // Eine echte Ablehnung lässt die Maske stehen. Eine Weiterleitung hier noch abwarten.
        await Promise.race([landed, wait(1_000)]);
        return await unconfirmed();
      }

      // Die Navigation kann das Dokument während des ersten GET austauschen.
      if (saveObserver.response === 'item_id' || saveObserver.response === 'no_item_id')
        await Promise.race([landed, wait(100)]);
      const destination = () => vintedListingSaveDestination(new URL(page.url()), accountId);
      const receiptId = () => {
        const landing = destination();
        const itemId = landing === 'profile' ? null : landing;
        const formId = photoReceipt && landing ? saveObserver.formItemId : null;
        createdExternalId = saveObserver.itemId;
        if (createdExternalId) confirmationStep = 'save_navigation';
        const ids = new Set([createdExternalId, itemId, formId].filter(Boolean));
        const previous = snapshot.relistExternalId && ids.has(snapshot.relistExternalId);
        if (ids.size > 1 || previous) {
          reportMismatch(previous ? 'previous' : 'item');
          if (createdExternalId === snapshot.relistExternalId) createdExternalId = null;
          return 'mismatch';
        }
        return createdExternalId ?? (photoReceipt ? (itemId ?? formId) : null);
      };
      const itemMismatch = () => {
        lookup = 'mismatch';
        return unconfirmed();
      };
      externalId = receiptId();
      if (externalId === 'mismatch') return await itemMismatch();
      if (!destination() && page.url() !== newListingUrl) {
        lookup = 'unavailable';
        return await unconfirmed();
      }
      const canCheckItem = canVerifyVintedListingByItem(snapshot);
      const checkItem = (id: string) => {
        if (canCheckItem) lookup = 'item';
        return readVintedPublishedListing(
          page,
          accountId,
          id,
          snapshot,
          uploaded,
          authorize,
          saveObserver.createdItem,
          reportMismatch,
        );
      };
      let state = externalId ? await checkItem(externalId) : null;
      if (state === 'mismatch') return await itemMismatch();
      // Kurz nach dem Speichern liefert die Einzelabfrage noch wechselnde Angaben. Dann
      // entscheidet der Kleiderschrank; nur ohne Fotobeleg bleibt der Auftrag sofort offen.
      if (state === 'unverified' && !photoReceipt) return await unverified();
      if (externalId && (state === 'active' || state === 'processing'))
        return confirmed(externalId, state);

      // Ohne Nummer helfen nur die frischen Fotos in voller Reihenfolge. Mit Nummer genügt
      // bei fehlendem Status ein Blick auf die neuesten Artikel vor der Formularprüfung.
      if (photoReceipt && (!externalId || canCheckItem)) {
        const created = await findVintedCreatedListing(
          page,
          {
            accountId,
            externalId,
            photoFolders: photoReceipt,
            title: snapshot.content.title,
            priceCents: snapshot.content.priceCents,
            currency: snapshot.content.currency,
            previousExternalId: snapshot.relistExternalId ?? null,
          },
          authorize,
          externalId && state !== 'unverified' ? [0] : undefined,
          reportMismatch,
        );
        if (saveObserver.rejected) return await unconfirmed();
        const lateId = receiptId();
        const match = typeof created === 'string' ? null : created;
        const candidate = externalId ?? lateId ?? match?.externalId;
        if (lateId === 'mismatch' || created === 'mismatch') return await itemMismatch();
        if (created === 'unverified') return await unverified();
        if ((lateId && lateId !== candidate) || (match && match.externalId !== candidate)) {
          reportMismatch('item');
          return await itemMismatch();
        }
        if (!externalId && candidate) {
          externalId = candidate;
          state = await checkItem(externalId);
          if (state === 'mismatch') return await itemMismatch();
          if (state === 'active' || state === 'processing') return confirmed(externalId, state);
        }
        if (match) {
          if (state === 'unverified' && canCheckItem) {
            // Vinteds Daten hatten inzwischen Zeit; ein bleibender Widerspruch zählt weiterhin.
            state = await checkItem(match.externalId);
            if (state === 'mismatch') return await itemMismatch();
          }
          lookup = 'wardrobe';
          // Alle frischen Fotos in richtiger Reihenfolge, Konto, Titel, Preis und Status stimmen.
          // Eine noch unvollständige Einzelabfrage widerlegt diesen Beleg nicht, auch nicht bei
          // Zusatzmerkmalen wie der Zielgruppe eines Schals. Ein echter Widerspruch endet oben.
          if (canCheckItem) return confirmed(match.externalId, match.providerState);
        } else if (typeof created === 'string') lookup = created;
        if (state === 'unverified') return await unverified();
      }
      if (!externalId) return await unconfirmed();
      contentVerified = state === 'content';
      if (canCheckItem && !destination() && lookup !== 'wardrobe' && !contentVerified) {
        if (lookup !== 'missing') lookup = 'unavailable';
        return await unconfirmed();
      }
      // Ab hier beschreibt der konkrete Formular- oder Aktivitätsbefund den Abbruch.
      if (lookup === 'missing' || lookup === 'unavailable') lookup = 'item';
    } finally {
      await saveObserver.close();
    }
    let verificationPage = page;
    let delayedPublication = false;
    try {
      const contentMatches =
        contentVerified ||
        (await verifyVintedListingSavedContent(
          page,
          accountId,
          externalId,
          snapshot,
          uploaded,
          categoryPath,
          authorize,
          (step) => {
            if (createdExternalId) confirmationStep = 'saved_' + step;
          },
          () => {
            delayedPublication = true;
          },
          true,
          reportMismatch,
        ));
      if (contentMatches === 'unverified') return await unverified();
      if (!contentMatches) {
        // Ein späterer Kontoimport darf einen Inhaltswiderspruch nicht per Status auflösen.
        lookup = 'mismatch';
        return await unconfirmed();
      }
      createdExternalId = externalId;
    } catch (error) {
      // Ein fehlendes Formular ist kein Inhaltswiderspruch. Die bekannte neue ID
      // direkt im eigenen Aktiv-Filter prüfen, bevor der Gesamtabruf einspringt.
      if (!canVerifyVintedListingByItem(snapshot)) {
        if (
          ['save_response', 'save_navigation', 'saved_navigation', 'saved_form'].includes(
            confirmationStep,
          )
        )
          confirmationStep = 'saved_controls';
        lookup = 'unavailable';
        return await unconfirmed();
      }
      if (!createdExternalId) return await unconfirmed();
      if (!['saved_navigation', 'saved_form'].includes(confirmationStep)) throw error;
      await authorize();
      verificationPage = await page.context().newPage();
    }
    if (delayedPublication) return confirmed(externalId, 'processing');
    try {
      if (
        !(await readVintedListingActiveState(
          verificationPage,
          accountId,
          externalId,
          snapshot.content.title,
          authorize,
          (step) => {
            confirmationStep = 'active_' + step;
          },
        ))
      )
        return await unconfirmed();
    } finally {
      if (verificationPage !== page) await closeReservedListingPage(verificationPage);
    }
    return confirmed(externalId, 'active');
  } catch (error) {
    if (error instanceof VintedListingReadError && vintedListingReadSteps.includes(error.step))
      confirmationStep += '_' + error.step;
    return await unconfirmed();
  }
}

/**
 * Hängt das bestätigte erste Vinted-Foto an, damit Flipbase die Karte sofort zeigen kann.
 * Nur eine Vorschau aus Vinteds eigenem Bildserver; jede andere Adresse entfällt ohne Folgen.
 */
function withConfirmedListingImage(
  result: Extract<MarketplaceListingResult, { outcome: 'confirmed' }>,
  uploaded: readonly { readonly previewUrl: string }[],
  accountId: string,
): MarketplaceListingResult {
  const imageUrl = uploaded[0]?.previewUrl;
  if (!imageUrl || !vintedListingPhotoAssetKey(imageUrl)) return result;
  const withImage = { ...result, imageUrl };
  return isVintedListingResult(withImage, 'publish', accountId) ? withImage : result;
}
