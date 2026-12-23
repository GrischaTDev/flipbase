import type { Page } from 'playwright';
import { closeReservedListingPage } from './browser-step-limit.ts';
import { setTimeout as wait } from 'node:timers/promises';
import { vintedListingFormExtrasMatch } from './vinted-browser-listing-extras.ts';
import { deleteVintedListing } from './vinted-browser-listing-delete.ts';
import { findVintedCreatedListing } from './vinted-browser-created-listing.ts';
import { resolveVintedScarfCategory } from './vinted-browser-listing-category.ts';
import {
  invalidListingFields,
  observeVintedListingCreation,
  vintedListingSaveDestination,
  type VintedListingSaveDiagnostic,
} from './vinted-browser-listing-save.ts';
import { resolveFlipbaseVintedListingContent } from './vinted-listing-form-mapping.ts';
import type {
  MarketplaceListingAction,
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import {
  assertVintedListingAccount,
  prepareVintedListingFields,
  selectVintedListingField,
} from './vinted-browser-listing-fields.ts';
import {
  dismissCoveringVintedDialog,
  readVintedListingCategoryFields,
} from './vinted-browser-listing-form.ts';
import {
  readVintedUploadGrid,
  uploadVintedListingPhotos,
  vintedUploadGridMatches,
} from './vinted-browser-listing-photos.ts';
import {
  canVerifyVintedListingByItem,
  readVintedPublishedListing,
  readVintedListingActiveState,
  verifyVintedListingSavedContent,
  type VintedListingMismatch,
} from './vinted-browser-listing-result.ts';
import {
  VintedInteractionRequiredError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import {
  VintedListingReadError,
  vintedListingReadSteps,
  listingFieldError,
  type VintedListingReadStep,
} from './vinted-listing-read-error.ts';
import {
  vintedListingFormSelector,
  collectVintedListingFormValues,
  collectVintedListingFormMetadata,
  parseVintedListingSnapshot,
  vintedListingFormMismatch,
  vintedListingPhotoAssetKey,
  validateVintedListingSubmission,
  isVintedListingResult,
} from './vinted-listing-contracts.ts';

interface VintedListingSubmitOptions {
  saveTimeoutMs?: number;
  onSaveUnconfirmed?: (diagnostic: VintedListingSaveDiagnostic) => void;
  /** Längste Zeit ohne jeden Fortschritt, bevor der Versuch mit seinem Schritt endet. */
  stallLimitMs?: number;
}

/**
 * Beendet einen Versuch, der keinen Fortschritt mehr macht, mit dem tatsächlich hängenden Schritt.
 * Sonst liefe er bis zum Sitzungsende und belegte so lange den gemeinsamen Browserplatz.
 */
export async function submitVintedListing(
  page: Page,
  accountId: string,
  action: MarketplaceListingAction,
  input: MarketplaceListingSnapshot,
  beforeWrite: () => Promise<void>,
  authorize: () => Promise<void>,
  loadPhoto: (imageId: string) => Promise<MarketplaceListingPhoto>,
  storedCategoryPath: readonly number[],
  options: VintedListingSubmitOptions = {},
): Promise<MarketplaceListingResult> {
  const stallLimitMs = options.stallLimitMs ?? 90_000;
  let step: VintedListingReadStep = 'parse';
  let lastProgress = performance.now();
  let isStalled = false;
  const tracked =
    <Arguments extends unknown[], Result>(action: (...input: Arguments) => Promise<Result>) =>
    async (...input: Arguments): Promise<Result> => {
      // Ein aufgegebener Versuch darf nach einer verspäteten Antwort nichts mehr bei Vinted ändern.
      if (isStalled) throw new VintedListingReadError(step);
      lastProgress = performance.now();
      const result = await action(...input);
      lastProgress = performance.now();
      return result;
    };
  let watchdog: ReturnType<typeof setInterval> | undefined;
  try {
    return await Promise.race([
      submitReservedVintedListing(
        page,
        accountId,
        action,
        input,
        tracked(beforeWrite),
        tracked(authorize),
        tracked(loadPhoto),
        storedCategoryPath,
        options,
        (currentStep) => {
          step = currentStep;
          lastProgress = performance.now();
        },
      ),
      new Promise<never>((_, reject) => {
        watchdog = setInterval(
          () => {
            if (performance.now() - lastProgress < stallLimitMs) return;
            isStalled = true;
            reject(new VintedListingReadError(step));
          },
          Math.min(1_000, stallLimitMs),
        );
      }),
    ]);
  } finally {
    clearInterval(watchdog);
  }
}

/** Verwendet ausschließlich eine neue, reservierte about:blank-Seite und schließt sie danach. */
async function submitReservedVintedListing(
  page: Page,
  accountId: string,
  action: MarketplaceListingAction,
  input: MarketplaceListingSnapshot,
  beforeWrite: () => Promise<void>,
  authorize: () => Promise<void>,
  loadPhoto: (imageId: string) => Promise<MarketplaceListingPhoto>,
  storedCategoryPath: readonly number[],
  options: VintedListingSubmitOptions,
  onStep: (step: VintedListingReadStep) => void,
): Promise<MarketplaceListingResult> {
  // Eine bestehende Benutzerseite darf weder überschrieben noch geschlossen werden.
  if (page.url() !== 'about:blank') throw new Error('Die Inseratseite ist nicht neu reserviert.');
  let step: VintedListingReadStep = 'parse';
  try {
    // Ergebnisroute/Kennung nativer Entwürfe sind noch nicht anhand eines echten Falls geprüft.
    if (action !== 'publish') return { outcome: 'failed', errorCode: 'unsupported' };
    const timeout = options.saveTimeoutMs ?? 15_000;
    if (
      typeof accountId !== 'string' ||
      !/^[1-9][0-9]{0,31}$/.test(accountId) ||
      !Number.isSafeInteger(timeout) ||
      timeout < 200 ||
      timeout > 15_000
    )
      throw new Error('Inseratversuch ungültig.');
    const workspaceId = input.images[0]?.storagePath.split('/')[0] ?? '';
    let snapshot = parseVintedListingSnapshot(input, workspaceId, input.connectionId);
    step = 'authorize';
    await authorize();
    step = 'navigate';
    onStep(step);
    await page.goto('https://www.vinted.de/items/new', {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    step = 'form';
    await page
      .locator(vintedListingFormSelector + ' input[name="title"]')
      .waitFor({ state: 'visible', timeout: 15_000 });
    // Vorbereitung und Fotoupload prüfen das Konto selbst; Freigabe und exakte URL bleiben hier.
    const authorizeNewForm = async () => {
      const previousStep = step;
      onStep(previousStep);
      step = 'authorize';
      await authorize();
      if (page.url() !== 'https://www.vinted.de/items/new')
        throw new VintedListingReadError('form');
      step = previousStep;
    };
    const check = async () => {
      const previousStep = step;
      onStep(previousStep);
      step = 'authorize';
      await authorize();
      step = 'identity';
      if (page.url() !== 'https://www.vinted.de/items/new')
        throw new VintedListingReadError('form');
      await assertVintedListingAccount(page, accountId);
      step = 'authorize';
      await authorize();
      step = previousStep;
    };
    step = 'identity';
    await check();
    step = 'category';
    const { content: providerContent, categoryPath } = await resolveVintedScarfCategory(
      page,
      snapshot.content,
      storedCategoryPath,
      check,
    );
    const prepared = await prepareVintedListingFields(
      page,
      accountId,
      providerContent,
      snapshot.images,
      categoryPath,
      authorizeNewForm,
      {
        allowRememberedChoices: true,
        onPrepareStep: (currentStep) => {
          step = currentStep;
          onStep(currentStep);
        },
      },
    );
    snapshot = {
      ...snapshot,
      content: resolveFlipbaseVintedListingContent(providerContent, prepared, {
        deferPackage: true,
      }),
    };
    // Ohne Fotos fehlen die Foto-Zusatzfelder bei Vinted noch. Bezahlte Extras bleiben gesperrt;
    // die vollständigen Werte werden nach dem Upload geprüft.
    step = 'metadata';
    const initial = await page.evaluate(collectVintedListingFormMetadata);
    const uniquePhotoOptions = await page.evaluate(() => {
      const roots = document.querySelectorAll(':is(#content, main:not(:has(#content)))');
      return (
        roots.length === 1 &&
        ['ai_photo', 'bump'].every(
          (id) => roots[0]!.querySelectorAll(`input#${id}[type="checkbox"]`).length <= 1,
        )
      );
    });
    if (!uniquePhotoOptions || initial.bump === true)
      throw new Error('Vinted-Zusatzoptionen nicht verfügbar.');
    step = 'photos';
    const uploaded = await uploadVintedListingPhotos(
      page,
      accountId,
      snapshot.images,
      loadPhoto,
      beforeWrite,
      authorizeNewForm,
      {
        photoOptions: snapshot.photoOptions,
        onStep: (currentStep) => {
          step = currentStep;
          onStep(currentStep);
        },
      },
    );
    await check();
    step = 'metadata';
    const aiPhoto = page.locator(vintedListingFormSelector + ' input#ai_photo[type="checkbox"]');
    const aiPhotoCount = await aiPhoto.count();
    if (aiPhotoCount === 1) {
      await aiPhoto.setChecked(snapshot.aiPhoto, { timeout: 5000 });
    } else if (aiPhotoCount !== 0 || snapshot.aiPhoto) {
      throw new VintedListingReadError('metadata');
    }
    await check();
    const deferredPackage = !prepared.fields.some((field) => field.field === 'package');
    if (deferredPackage) {
      step = 'package';
      await page
        .locator(vintedListingFormSelector + ' input[id^="package_type_selector_"]')
        .first()
        .waitFor({ state: 'attached', timeout: 5000 });
    }
    const formOptions = {
      brand: snapshot.content,
      sizeId: snapshot.content.sizeId,
      confirmedAccessoryDepartment: prepared.fields.find(
        (field) => field.field === 'accessory_department',
      ),
    };
    let schema = await readVintedListingCategoryFields(
      page,
      accountId,
      snapshot.content.categoryId!,
      categoryPath,
      formOptions,
    );
    await check();
    if (deferredPackage) {
      // Erst die echte Auswahl nach dem Upload zuordnen, auswählen und erneut gegenlesen.
      snapshot = {
        ...snapshot,
        content: resolveFlipbaseVintedListingContent(providerContent, schema),
      };
      const parcel = schema.fields.find((field) => field.field === 'package');
      if (!parcel) throw new VintedListingReadError('package');
      const [issue] = validateVintedListingSubmission(snapshot.content, snapshot.images, schema);
      if (issue) throw listingFieldError(issue.field, issue.code);
      step = 'package';
      await selectVintedListingField(page, parcel, [snapshot.content.packageSizeId], check);
      schema = await readVintedListingCategoryFields(
        page,
        accountId,
        snapshot.content.categoryId!,
        categoryPath,
        formOptions,
      );
      await check();
    }
    const autoFilled = schema.fields.filter((field) => {
      if (field.field !== 'color' && field.field !== 'material') return false;
      const expectedIds =
        field.field === 'color' ? snapshot.content.colorIds : snapshot.content.materialIds;
      const selectedIds = field.choices
        .filter((choice) => choice.selected)
        .map((choice) => choice.id);
      return (
        selectedIds.length !== expectedIds.length ||
        selectedIds.some((id) => id === null || !expectedIds.includes(id))
      );
    });
    if (autoFilled.length) {
      // Vinted befüllt Farben/Materialien nach dem Fotoupload teils automatisch per Bilderkennung;
      // wir stellen den gewünschten Entwurfsstand gezielt wieder her, bevor geprüft und gespeichert wird.
      for (const field of autoFilled) {
        step = field.field;
        await selectVintedListingField(
          page,
          field,
          field.field === 'color' ? snapshot.content.colorIds : snapshot.content.materialIds,
          check,
        );
      }
      schema = await readVintedListingCategoryFields(
        page,
        accountId,
        snapshot.content.categoryId!,
        categoryPath,
        formOptions,
      );
      await check();
    }
    step = 'verify_attributes';
    if (!(await vintedListingFormExtrasMatch(page, snapshot.content.attributes, check)))
      throw new VintedListingReadError(step);
    step = 'publish_button';
    const button = page.locator(
      vintedListingFormSelector + ' [data-testid="upload-form-save-button"]',
    );
    // Vor einer möglichen Relist-Löschung auch Überlagerungen und bewegte Bedienelemente prüfen.
    try {
      await button.click({ trial: true, timeout: 5000 });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('intercepts pointer events'))
        throw new VintedListingReadError('save_button_blocked');
      await check();
      if (!(await dismissCoveringVintedDialog(page)))
        throw new VintedListingReadError('save_button_blocked');
      await check();
      // Nach einem verdeckenden Dialog ausschließlich die Bedienbarkeit erneut prüfen.
      await button.click({ trial: true, timeout: 2000 }).catch(() => {
        throw new VintedListingReadError('save_button_blocked');
      });
    }
    step = 'verify_controls';
    const mismatch = vintedListingFormMismatch(
      snapshot.content,
      snapshot.images,
      schema,
      await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
      snapshot.aiPhoto,
    );
    if (mismatch) throw listingFieldError(mismatch);
    step = 'verify_photos';
    if (
      !vintedUploadGridMatches(
        uploaded,
        await readVintedUploadGrid(page, uploaded),
        snapshot.images.map((image) => image.id),
      )
    )
      throw new VintedListingReadError(step);
    await check();
    if (snapshot.relistExternalId && snapshot.relistStage !== 'publish') {
      step = 'relisting_delete';
      onStep(step);
      // Die vollständigen Angaben, privaten Originale und angenommenen Uploads liegen vor.
      // Erst nach bestätigter Löschung darf die neue Veröffentlichung beginnen.
      const removed = await deleteVintedListing(
        () => page.context().newPage(),
        snapshot.relistExternalId,
        accountId,
        authorize,
        // Die geöffnete Verkaufsmaske gehört bereits nachweislich zu diesem Konto.
        { sessionPage: page },
      );
      if (removed.status !== 'confirmed')
        return {
          outcome: removed.status,
          errorCode:
            'relisting_delete_' +
            removed.step +
            '_' +
            (removed.status === 'failed' ? 'failed' : 'unconfirmed'),
        };
      if (snapshot.relistStage === 'delete')
        return {
          outcome: 'relisting_deleted',
          externalId: snapshot.relistExternalId,
          externalAccountId: accountId,
          verifiedAt: new Date().toISOString(),
        };
      await check();
    }
    // Nur feste Prüfschritte speichern; Anbieterantworten und Artikeldaten bleiben im Browser.
    onStep('result');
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
    const unconfirmed = async (): Promise<MarketplaceListingResult> => {
      const response = observer?.response ?? 'none';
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
      const result: MarketplaceListingResult = {
        outcome: 'outcome_unknown',
        errorCode: 'provider_unconfirmed_' + confirmationStep,
        ...(createdExternalId
          ? { externalId: createdExternalId, externalAccountId: accountId }
          : confirmationStep === 'save_response' && observer && !observer.rejected && photoReceipt
            ? { uploadedPhotoFolders: photoReceipt, externalAccountId: accountId }
            : {}),
      };
      if (!options.onSaveUnconfirmed) return result;
      // Nur feste Kategorien und Zahlen protokollieren, keine Adresse, Texte oder Kennungen.
      let step = diagnosticStep ?? confirmationStep;
      const status = observer?.responseStatus ?? null;
      let destination: VintedListingSaveDiagnostic['destination'] = 'other';
      try {
        const landing = vintedListingSaveDestination(new URL(page.url()), accountId);
        destination = landing === 'profile' ? 'profile' : landing ? 'item' : 'other';
      } catch {
        // Eine unlesbare Adresse bleibt "other".
      }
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
      try {
        options.onSaveUnconfirmed({
          step,
          relist: !!snapshot.relistExternalId,
          clicked: saveClicked,
          requested: observer?.requested ?? false,
          ...(lookup && { lookup }),
          response,
          status,
          destination,
          invalidFields,
        });
      } catch {
        // Die Diagnose darf das Ergebnis nie verändern.
      }
      return result;
    };
    // Nach einem Widerspruch darf ein schwächerer Statusbeleg den Auftrag nicht bestätigen.
    const unverified = () => {
      confirmationStep = 'saved_item_check';
      lookup = 'unavailable';
      return unconfirmed();
    };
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
      const confirmed = (id: string, providerState: 'active' | 'processing') =>
        withConfirmedListingImage(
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
        if (saveObserver.rejected) return await unconfirmed();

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
        if (!destination() && page.url() !== 'https://www.vinted.de/items/new') {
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
        if (state === 'unverified') return await unverified();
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
            externalId ? [0] : undefined,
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
            if (state === 'unverified') return await unverified();
            if (state === 'active' || state === 'processing') return confirmed(externalId, state);
          }
          if (match) {
            lookup = 'wardrobe';
            if (
              canCheckItem &&
              (state === 'content' || !Object.keys(snapshot.content.attributes).length)
            )
              return confirmed(match.externalId, match.providerState);
          } else if (typeof created === 'string') lookup = created;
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
  } catch (error) {
    if (
      error instanceof VintedInteractionRequiredError ||
      error instanceof VintedVerificationRequiredError ||
      error instanceof VintedListingReadError
    )
      throw error;
    // Nur feste Schrittnamen verlassen die Browsergrenze, keine Anbieterantworten.
    throw new VintedListingReadError(step);
  } finally {
    await closeReservedListingPage(page);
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
