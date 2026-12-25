import type { Page } from 'playwright';
import { closeReservedListingPage } from './browser-step-limit.ts';
import { vintedListingFormExtrasMatch } from './vinted-browser-listing-extras.ts';
import { deleteVintedListing } from './vinted-browser-listing-delete.ts';
import { resolveVintedScarfCategory } from './vinted-browser-listing-category.ts';
import { publishAndConfirmVintedListing } from './vinted-browser-listing-confirmation.ts';
import type { VintedListingSubmitReports } from './cloud-browser-contracts.ts';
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
  VintedInteractionRequiredError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import {
  VintedListingReadError,
  listingFieldError,
  type VintedListingReadStep,
} from './vinted-listing-read-error.ts';
import {
  vintedListingFormSelector,
  collectVintedListingFormValues,
  collectVintedListingFormMetadata,
  parseVintedListingSnapshot,
  vintedListingFormMismatch,
  validateVintedListingSubmission,
} from './vinted-listing-contracts.ts';

interface VintedListingSubmitOptions extends Partial<VintedListingSubmitReports> {
  saveTimeoutMs?: number;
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
  beginWrite: () => Promise<void>,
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
        tracked(beginWrite),
        tracked(authorize),
        tracked(loadPhoto),
        storedCategoryPath,
        {
          ...options,
          ...(options.recordSourceDeletion && {
            recordSourceDeletion: tracked(options.recordSourceDeletion),
          }),
        },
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
  beginWrite: () => Promise<void>,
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
    // Vorbereitung und Fotoupload prüfen das Konto selbst; dazwischen genügen Freigabe und URL.
    const authorizeNewForm = async () => {
      const previousStep = step;
      onStep(previousStep);
      step = 'authorize';
      await authorize();
      if (page.url() !== 'https://www.vinted.de/items/new')
        throw new VintedListingReadError('form');
      step = previousStep;
    };
    const authorizeAccount = async () => {
      await authorizeNewForm();
      step = 'identity';
      await assertVintedListingAccount(page, accountId);
    };
    await authorizeAccount();
    step = 'category';
    const { content: providerContent, categoryPath } = await resolveVintedScarfCategory(
      page,
      snapshot.content,
      storedCategoryPath,
      authorizeNewForm,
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
      authorizeNewForm,
      {
        photoOptions: snapshot.photoOptions,
        onStep: (currentStep) => {
          step = currentStep;
          onStep(currentStep);
        },
      },
    );
    await authorizeNewForm();
    step = 'metadata';
    const aiPhoto = page.locator(vintedListingFormSelector + ' input#ai_photo[type="checkbox"]');
    const aiPhotoCount = await aiPhoto.count();
    if (aiPhotoCount === 1) {
      await aiPhoto.setChecked(snapshot.aiPhoto, { timeout: 5000 });
    } else if (aiPhotoCount !== 0 || snapshot.aiPhoto) {
      throw new VintedListingReadError('metadata');
    }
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
      await selectVintedListingField(
        page,
        parcel,
        [snapshot.content.packageSizeId],
        authorizeNewForm,
      );
      schema = await readVintedListingCategoryFields(
        page,
        accountId,
        snapshot.content.categoryId!,
        categoryPath,
        formOptions,
      );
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
          authorizeNewForm,
        );
      }
      schema = await readVintedListingCategoryFields(
        page,
        accountId,
        snapshot.content.categoryId!,
        categoryPath,
        formOptions,
      );
    }
    step = 'verify_attributes';
    if (!(await vintedListingFormExtrasMatch(page, snapshot.content.attributes, authorizeNewForm)))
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
      await authorizeNewForm();
      if (!(await dismissCoveringVintedDialog(page)))
        throw new VintedListingReadError('save_button_blocked');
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
    await authorizeAccount();
    if (snapshot.relistExternalId && snapshot.relistStage !== 'publish') {
      const { recordSourceDeletion } = options;
      if (!recordSourceDeletion) throw new Error('Löschbeleg kann nicht gespeichert werden.');
      step = 'relisting_delete';
      onStep(step);
      // Die vollständigen Angaben, privaten Originale und angenommenen Uploads liegen vor.
      // Erst nach bestätigter und gespeicherter Löschung darf die neue Veröffentlichung beginnen.
      const removed = await deleteVintedListing(
        () => page.context().newPage(),
        snapshot.relistExternalId,
        accountId,
        Object.assign(() => authorize(), { beforeWrite: beginWrite }),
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
      const receipt = {
        externalId: snapshot.relistExternalId,
        verifiedAt: new Date().toISOString(),
      };
      if (!(await recordSourceDeletion(receipt)))
        return { outcome: 'relisting_deleted', ...receipt, externalAccountId: accountId };
      await authorizeAccount();
    }
    onStep('result');
    return await publishAndConfirmVintedListing({
      page,
      accountId,
      snapshot,
      uploaded,
      categoryPath,
      button,
      timeoutMs: timeout,
      beginWrite,
      authorize,
      onSaveUnconfirmed: options.onSaveUnconfirmed,
    });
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
