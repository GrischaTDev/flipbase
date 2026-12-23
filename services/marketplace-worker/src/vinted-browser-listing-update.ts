import { assertVintedPhotoExport } from './vinted-browser-photo-export.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';
import { closeReservedListingPage } from './browser-step-limit.ts';
import { selectVintedListingNewCategory } from './vinted-browser-listing-category.ts';
import {
  readVintedListingCategoryFields,
  readVintedListingChoices,
} from './vinted-browser-listing-form.ts';
import { setTimeout as wait } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import type {
  VintedListingChoiceField,
  VintedListingContent,
  VintedListingCurrentContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import type { VintedEditResult } from './vinted-browser-listing-edit.ts';
import {
  parseVintedListingPriceCents,
  readLoadedVintedListingPhotos,
  readOpenVintedListingContent,
  readVintedListingCurrentContent,
  readVintedListingItemReference,
} from './vinted-browser-listing-content.ts';
import {
  fetchVintedListingItemRecord,
  mapVintedListingPhotoIds,
  parseVintedListingItemRecord,
  parseVintedListingItemPhotos,
  readVintedListingItemWithExtras,
  type VintedListingItem,
  type VintedListingItemPhoto,
} from './vinted-browser-listing-item.ts';
import { selectVintedListingField } from './vinted-browser-listing-fields.ts';
import {
  fillVintedListingExtras,
  vintedListingExtraAttributes,
  vintedListingExtrasMatch,
  vintedListingFormExtrasMatch,
} from './vinted-browser-listing-extras.ts';
import {
  confirmVintedEdit,
  confirmVintedSave,
  vintedSaveConfirmationMs,
} from './vinted-edit-confirmation.ts';
import { observeVintedListingSave } from './vinted-listing-save-response.ts';
import {
  arrangeVintedListingPhotos,
  croppedVintedListingPhotoIndexes,
  matchesCroppedVintedListingPhotos,
  replaceVintedListingPhotos,
  resolveVintedListingPhotoOrder,
  sameVintedListingPhotoAssets,
  sameVintedListingPhotos,
  withVintedListingPhotoReplacements,
  type VintedListingPhotoArrangement,
  type VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import {
  renderVintedListingPhotoCrops,
  type VintedListingPhotoDownload,
} from './vinted-browser-listing-photo-crop.ts';
import {
  vintedListingFormSelector,
  vintedListingPhotoAssetKey,
  collectVintedListingFormMetadata,
  collectVintedListingFormValues,
  validateVintedListingSubmission,
} from './vinted-listing-contracts.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';
import { fillVintedListingPrice } from './vinted-browser-listing-price-input.ts';

function invalid(): Error {
  return new Error('Die Änderungen konnten nicht sicher in das Vinted-Inserat übernommen werden.');
}

/**
 * Abschnitte des Speicherns. Bei einem Abbruch steht nur diese feste Bezeichnung im Protokoll,
 * nie Inhalte, Kennungen oder Anbieterantworten. Bis einschließlich „gegenlesen“ wurde bei
 * Vinted nichts gespeichert.
 */
export const vintedListingUpdateSteps = {
  authorize: 'berechtigung',
  open: 'öffnen',
  read: 'lesen',
  check: 'prüfen',
  photoCrop: 'fotos zuschneiden',
  photoRemove: 'fotos entfernen',
  photoUpload: 'fotos hochladen',
  photoMove: 'fotos verschieben',
  text: 'texte eintragen',
  fields: 'merkmale wählen',
  verify: 'gegenlesen',
  save: 'speichern',
  confirm: 'bestätigen',
} as const;
export type VintedListingUpdateStep = keyof typeof vintedListingUpdateSteps;

/** Feste Meldung eines Abbruchs; besteht nur aus gewöhnlichen Wörtern und übersteht so den Transport. */
export function vintedListingUpdateFailure(
  step: VintedListingUpdateStep,
  /** Feste Zusatzangabe, etwa der Schritt des Lesens oder was beim Gegenlesen abwich. */
  detail?: VintedListingReadStep | 'inhalt' | 'fotos' | 'knopf',
): Error {
  return new Error(
    'Speichern abgebrochen bei ' +
      vintedListingUpdateSteps[step] +
      (detail ? ' ' + detail.replaceAll('_', ' ') : ''),
  );
}

/**
 * Ob eine Abbruchmeldung einen Abschnitt vor dem Speichern nennt. Nur dann steht fest, dass bei
 * Vinted nichts geändert wurde; jede andere Meldung lässt das offen.
 */
export function vintedListingUpdateStoppedBeforeSaving(detail: string): boolean {
  const prefix = 'Error: Speichern abgebrochen bei ';
  if (!detail.startsWith(prefix)) return false;
  const section = detail.slice(prefix.length);
  return (Object.keys(vintedListingUpdateSteps) as VintedListingUpdateStep[]).some(
    (step) =>
      step !== 'save' &&
      step !== 'confirm' &&
      (section === vintedListingUpdateSteps[step] ||
        section.startsWith(vintedListingUpdateSteps[step] + ' ')),
  );
}

/** Gewünschte Auswahl je Merkmal; ein nie gewähltes Merkmal bleibt leer statt „Keine Marke“. */
function wanted(
  content: VintedListingContent,
  field: VintedListingChoiceField,
): readonly (number | null)[] {
  switch (field) {
    case 'accessory_department':
      return content.attributes['accessory_department']
        ? [Number(content.attributes['accessory_department'])]
        : [];
    case 'brand':
      return content.brandId === null && !content.brandLabel ? [] : [content.brandId];
    case 'size':
      return content.sizeId === null ? [] : [content.sizeId];
    case 'condition':
      return content.conditionId === null ? [] : [content.conditionId];
    case 'package':
      return content.packageSizeId === null ? [] : [content.packageSizeId];
    case 'color':
      return content.colorIds;
    case 'material':
      return content.materialIds;
    default:
      throw invalid();
  }
}
const choiceFields = [
  'brand',
  'size',
  'condition',
  'package',
  'color',
  'material',
  'accessory_department',
] as const;

function sameChoice(
  left: VintedListingContent,
  right: VintedListingContent,
  field: VintedListingChoiceField,
): boolean {
  const a = wanted(left, field),
    b = wanted(right, field);
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** Vergleicht nur, was Vinted speichert; die Reihenfolge von Farben und Materialien ist unerheblich. */
function sameContent(left: VintedListingContent, right: VintedListingContent): boolean {
  return (
    left.title === right.title &&
    left.description === right.description &&
    left.priceCents === right.priceCents &&
    left.categoryId === right.categoryId &&
    choiceFields.every((field) => sameChoice(left, right, field))
  );
}

export type VintedListingPhotoUpdateResult =
  { status: 'confirmed'; content: VintedListingContent } | { status: 'unconfirmed' | 'conflict' };

/** Jeder neuen Kennung muss ihr bestätigter Platz im Fotoraster entsprechen.
 * Für die spätere Anzeige zählen nur echte CDN-Adressen des gespeicherten Artikels. */
function orderedVintedListingPhotoUrls(
  prepared: readonly string[],
  saved: readonly VintedListingItemPhoto[],
): readonly string[] | null {
  if (
    !prepared.length ||
    new Set(saved.map((photo) => photo.id)).size !== saved.length ||
    !mapVintedListingPhotoIds(prepared, saved, prepared)
  )
    return null;
  const result: string[] = [];
  for (const [index, photo] of saved.entries()) {
    const wanted = prepared[index]!;
    const matches = photo.urls.filter(
      (url) =>
        vintedListingPhotoAssetKey(url) && sameVintedListingPhotoAssets([url], [wanted], prepared),
    );
    const best =
      matches.find((url) => url === wanted) ??
      matches.find((url) => url.includes('/f800/')) ??
      matches[0];
    if (!best) return null;
    result.push(best);
  }
  return result;
}

/** Liest und bearbeitet das Foto in derselben reservierten Maske. */
export async function updateVintedListingPhotos(
  page: Page,
  accountId: string,
  externalId: string,
  base: VintedListingContent,
  photos: VintedListingPhotoArrangement,
  authorizeChange: () => Promise<void>,
): Promise<VintedListingPhotoUpdateResult> {
  let current = base;
  const status = await updateVintedListingContent(
    page,
    accountId,
    externalId,
    base,
    base,
    authorizeChange,
    undefined,
    photos,
    (content) => {
      current = content;
    },
  );
  return status === 'confirmed' ? { status, content: current } : { status };
}

/**
 * Ändert ein bestehendes Inserat ausschließlich auf einer neu reservierten Seite. Kategorie
 * und unbekannte Zusatzfelder bleiben unberührt. Fotos können entfernt, umsortiert und durch
 * zugeschnittene Kopien ersetzt, aber nicht frei hinzugefügt werden. Gespeichert wird genau einmal; als bestätigt gilt nur, was Vinted
 * danach als gespeicherten Stand zeigt.
 *
 * Ändern sich nur Titel, Beschreibung, Preis oder Fotos, kommt die Aktion ohne das Aufklappen der
 * Auswahllisten aus: Ausgangsstand und Bestätigung stammen dann aus Vinteds eigener Abfrage des
 * Inserats. Passt dort etwas nicht eindeutig, entscheidet wie bisher das Lesen der Maske.
 */
export async function updateVintedListingContent(
  page: Page,
  accountId: string,
  externalId: string,
  /** Stand, auf dem die Änderung beruht. Weicht Vinted davon ab, wird nichts geschrieben. */
  expected: VintedListingContent,
  targetContent: VintedListingContent,
  authorizeChange: () => Promise<void>,
  confirmationTimeoutMs = vintedSaveConfirmationMs,
  /** Fehlt die Angabe, bleiben die Fotos unverändert. */
  photos?: VintedListingPhotoArrangement,
  /** Nur bei einem Fotoauftrag wird der frische Inhalt für den Cache übernommen. */
  onPhotoContentRead?: (content: VintedListingContent) => void,
  /** Lädt gespeicherte Vinted-Fotos für einen Zuschnitt. */
  downloadPhoto?: VintedListingPhotoDownload,
  preparedReplacements: readonly VintedListingPhotoReplacement[] = [],
  onSavedPhotos?: (urls: readonly string[]) => void,
  onPreparedPhotos?: (urls: readonly string[]) => Promise<void>,
): Promise<VintedEditResult> {
  if (
    typeof accountId !== 'string' ||
    typeof externalId !== 'string' ||
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !/^[1-9][0-9]{0,31}$/.test(externalId)
  )
    throw invalid();
  // Eine Seite mit Benutzerarbeit wird weder verwendet noch geschlossen.
  if (page.url() !== 'about:blank') throw new Error('Die Inseratseite ist nicht neu reserviert.');
  try {
    photos = withVintedListingPhotoReplacements(photos, preparedReplacements);
  } catch {
    await closeReservedListingPage(page);
    throw invalid();
  }
  let base = expected;
  let desired = targetContent;
  const uploadReceipts = new Map<string, string>();
  let authorizationFailed = false;
  const authorize = async () => {
    try {
      await authorizeChange();
    } catch (error) {
      authorizationFailed = true;
      throw error;
    }
  };
  const target = 'https://www.vinted.de/items/' + externalId + '/edit';
  const open = async (tab = page) => {
    await tab.goto(target, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await tab
      .locator(vintedListingFormSelector + ' input[name="title"]')
      .waitFor({ state: 'visible', timeout: 15_000 });
  };
  const identify = async (tab = page) => {
    if (tab.url() !== target || (await readVintedAccountIdentity(tab))?.id !== accountId)
      throw invalid();
  };
  const check = async () => {
    await authorize();
    await identify();
    await authorize();
  };
  let step: VintedListingUpdateStep = 'open';
  let detail: Parameters<typeof vintedListingUpdateFailure>[1];
  const fatal = ['form', 'bump', 'attributes', 'currency', 'category'];
  const trackPhotoStep = (next: 'remove' | 'upload' | 'move') => {
    step = next === 'remove' ? 'photoRemove' : next === 'upload' ? 'photoUpload' : 'photoMove';
  };
  const croppedIndexes = croppedVintedListingPhotoIndexes(photos);
  /** Zugeschnittene Kopien entstehen vor jeder Änderung an der Maske. */
  const renderCrops = async (): Promise<readonly VintedListingPhotoReplacement[]> => {
    if (!photos || croppedIndexes.length === 0) return [];
    step = 'photoCrop';
    await check();
    await assertVintedPhotoExport(page);
    if (!photos.crops) return preparedReplacements;
    return [
      ...preparedReplacements,
      ...(await renderVintedListingPhotoCrops(page, photos, downloadPhoto)),
    ];
  };
  const fillTexts = async (changed: ReadonlySet<string>) => {
    for (const [name, selector, value] of [
      ['title', 'input[name="title"]', desired.title],
      ['description', 'textarea[name="description"]', desired.description],
      [
        'price',
        'input[name="price"]',
        Math.floor(desired.priceCents! / 100) +
          ',' +
          String(desired.priceCents! % 100).padStart(2, '0'),
      ],
    ] as const) {
      if (!changed.has(name)) continue;
      await check();
      const input = page.locator(vintedListingFormSelector + ' ' + selector);
      if (name === 'price') {
        await fillVintedListingPrice(input, value);
        continue;
      }
      await input.fill(value);
      // Das Feld verlassen, damit die Maske die Eingabe vor dem Gegenlesen übernimmt.
      await input.blur();
    }
    if (changed.has('title') || changed.has('description') || changed.has('price')) await wait(200);
  };
  const enabledSaveButton = async () => {
    const save = page
      .locator(vintedListingFormSelector)
      .getByRole('button', { name: 'Speichern', exact: true });
    if ((await save.count()) !== 1 || !(await save.isVisible()) || !(await save.isEnabled()))
      throw invalid();
    return save;
  };
  const savedGridMatches = (saved: readonly string[], prepared: readonly string[]) => {
    if (croppedIndexes.length) {
      return (
        !!photos &&
        saved.every(vintedListingPhotoAssetKey) &&
        sameVintedListingPhotoAssets(saved, prepared) &&
        matchesCroppedVintedListingPhotos(saved, photos)
      );
    }
    return (
      sameVintedListingPhotos(saved, prepared) ||
      sameVintedListingPhotoAssets(saved, prepared, photos?.base) ||
      (!!photos && sameVintedListingPhotoAssets(saved, photos.desired, photos.base))
    );
  };
  const confirmByForm = async (
    desiredPhotos: readonly string[],
    aiPhoto: boolean,
  ): Promise<VintedEditResult> => {
    // Nach einer reinen Fotoänderung genügt das vollständige Raster einer frischen Maske.
    // Die noch offene Bearbeitungsseite zeigt auch bei einer Ablehnung unsere eigenen Vorschauen.
    if (photoOnly) {
      const tab = await page.context().newPage();
      try {
        await authorize();
        await open(tab);
        const fresh = await readFormState(tab);
        await identify(tab);
        if (
          !fresh ||
          fresh.values.bump ||
          fresh.values.ai_photo !== aiPhoto ||
          fresh.values.title !== desired.title ||
          fresh.values.description !== desired.description ||
          fresh.priceCents !== desired.priceCents ||
          !savedGridMatches(fresh.photoUrls, desiredPhotos)
        )
          return 'unconfirmed';
        onSavedPhotos?.(fresh.photoUrls);
        return 'confirmed';
      } catch {
        return 'unconfirmed';
      } finally {
        await closeReservedListingPage(tab);
      }
    }
    let confirmedUrls: readonly string[] | undefined;
    const status = await confirmVintedEdit(
      async () =>
        readVintedListingCurrentContent(
          await page.context().newPage(),
          accountId,
          externalId,
          authorize,
        ),
      (saved) => {
        if (
          !sameContent(saved.content, desired) ||
          (verifyExtras &&
            !vintedListingExtrasMatch(
              desired.attributes,
              saved.content.attributes,
              base.attributes,
            )) ||
          saved.aiPhoto !== aiPhoto ||
          !savedGridMatches(saved.photoUrls, desiredPhotos)
        )
          return false;
        confirmedUrls = saved.photoUrls;
        return true;
      },
      Math.min(confirmationTimeoutMs, 30_000),
    );
    if (photosChanged && confirmedUrls) onSavedPhotos?.(confirmedUrls);
    return status;
  };
  /** Eingabefelder und Fotoraster, ohne eine Auswahlliste zu öffnen. */
  const readFormState = async (tab = page) => {
    try {
      const values = await tab.evaluate(collectVintedListingFormValues, {
        allowMissingAiPhoto: true,
        allowMissingBump: true,
      });
      const grid = await readLoadedVintedListingPhotos(
        tab,
        tab === page && uploadReceipts.size ? uploadReceipts : undefined,
      );
      if (!values || grid.items.some((entry) => entry.url === null)) return null;
      return {
        values,
        priceCents: parseVintedListingPriceCents(values.price),
        photoUrls: grid.items.map((entry) => entry.url as string),
      };
    } catch {
      return null;
    }
  };
  /** Der gespeicherte Stand in der Form des Ausgangsstands; verglichen werden Texte und Kennungen. */
  const itemContent = (item: VintedListingItem): VintedListingContent => ({
    ...base,
    title: item.title,
    description: item.description,
    priceCents: item.priceCents,
    categoryId: item.categoryId,
    brandId: item.brandId,
    // Die Abfrage nennt die Marke nur als Kennung; eine frei eingetragene bleibt die des Ausgangsstands.
    brandLabel: item.brandId === null && base.brandId !== null ? '' : base.brandLabel,
    sizeId: item.sizeId,
    attributes: {
      ...Object.fromEntries(
        Object.entries(base.attributes).filter(
          ([key]) => !['accessory_department', 'accessory_department_label'].includes(key),
        ),
      ),
      ...(item.accessoryDepartmentId === null
        ? {}
        : { accessory_department: String(item.accessoryDepartmentId) }),
    },
    conditionId: item.conditionId,
    colorIds: [...item.colorIds],
    materialIds: [...item.materialIds],
    packageSizeId: item.packageSizeId,
  });
  /**
   * Speichert Änderungen an Titel, Beschreibung, Preis und Fotos ohne geöffnete Auswahlliste.
   * `null` heißt: nicht anwendbar oder nicht eindeutig – dann wurde die Maske noch nicht verändert
   * und der vollständige Weg über die Maske übernimmt.
   */
  // Zusatzmerkmale wie Rocklänge oder Maße; nur geänderte werden in der Maske gesetzt.
  const extrasChanged = !vintedListingExtrasMatch(
    desired.attributes,
    base.attributes,
    base.attributes,
  );
  const verifyExtras = extrasChanged || desired.categoryId !== base.categoryId;
  const photosChanged =
    !!photos &&
    (!sameVintedListingPhotos(photos.base, photos.desired) || croppedIndexes.length > 0);
  const photoOnly = photosChanged && !verifyExtras && sameContent(base, desired);
  const saveWithoutChoiceLists = async (
    fresh?: VintedListingCurrentContent,
  ): Promise<VintedEditResult | null> => {
    if (
      desired.categoryId !== base.categoryId ||
      desired.categoryLabel !== base.categoryLabel ||
      !choiceFields.every((field) => sameChoice(base, desired, field)) ||
      extrasChanged
    )
      return null;
    const form = await readFormState();
    const record = fresh ? null : await readVintedListingItemWithExtras(page, externalId);
    if (record && record.ownerId !== null && record.ownerId !== accountId) return 'conflict';
    const item = record?.item;
    const categoryId = fresh?.schema.categoryId ?? item?.categoryId;
    if (
      !form ||
      categoryId === undefined ||
      form.values.bump ||
      form.values.title !== base.title ||
      form.values.description !== base.description ||
      form.priceCents !== base.priceCents ||
      (fresh && !sameVintedListingPhotos(form.photoUrls, fresh.photoUrls)) ||
      (item && !sameContent(itemContent(item), base))
    )
      return null;
    let desiredPhotos = photos
      ? resolveVintedListingPhotoOrder(photos, form.photoUrls)
      : form.photoUrls;
    if (!desiredPhotos) return null;
    const photoIds = item
      ? mapVintedListingPhotoIds(
          form.photoUrls,
          item.photos,
          photosChanged ? form.photoUrls : undefined,
        )
      : null;
    if (photosChanged && !fresh && !photoIds) return null;
    const changed = new Set<string>();
    if (desired.title !== base.title) changed.add('title');
    if (desired.description !== base.description) changed.add('description');
    if (desired.priceCents !== base.priceCents) changed.add('price');
    let rules: Awaited<ReturnType<typeof collectVintedListingFormMetadata>>;
    try {
      rules = await page.evaluate(collectVintedListingFormMetadata);
    } catch {
      return null;
    }
    if (
      validateVintedListingSubmission(
        desired,
        desiredPhotos.map(() => ({ mimeType: rules.acceptedPhotoMimeTypes[0] ?? '', byteSize: 1 })),
        { ...rules, categoryId, fields: [] },
      ).some((issue) => fatal.includes(issue.field) || changed.has(issue.field))
    )
      return null;
    if (changed.size === 0 && !photosChanged) return 'confirmed';
    const replacements = await renderCrops();
    // Ab hier wird die Maske verändert; ein Abbruch endet ohne Speichern.
    step = 'check';
    await check();
    if (photosChanged && !sameVintedListingPhotos(form.photoUrls, desiredPhotos))
      await arrangeVintedListingPhotos(page, form.photoUrls, desiredPhotos, check, trackPhotoStep);
    if (replacements.length)
      desiredPhotos = await replaceVintedListingPhotos(
        page,
        desiredPhotos,
        replacements,
        check,
        trackPhotoStep,
        undefined,
        uploadReceipts,
        accountId,
      );
    const preparedPhotos = desiredPhotos;
    step = 'text';
    await fillTexts(changed);
    await check();
    step = 'verify';
    for (const deadline = Date.now() + 3_000; ;) {
      const prepared = await readFormState();
      const contentMatches =
        prepared !== null &&
        prepared.values.title === desired.title &&
        prepared.values.description === desired.description &&
        prepared.priceCents === desired.priceCents &&
        prepared.values.ai_photo === form.values.ai_photo &&
        !prepared.values.bump;
      if (contentMatches && sameVintedListingPhotos(prepared.photoUrls, preparedPhotos)) break;
      if (Date.now() >= deadline) {
        detail = contentMatches ? 'fotos' : 'inhalt';
        throw invalid();
      }
      await wait(150);
    }
    detail = 'knopf';
    const save = await enabledSaveButton();
    detail = undefined;
    await check();
    return await clickAndConfirm(
      save,
      preparedPhotos,
      form.values.ai_photo,
      photoIds ? preparedPhotos.map((url) => photoIds.get(url)) : null,
      photoIds ? new Set(photoIds.values()) : null,
    );
  };
  /**
   * Genau ein Speicherklick. Bestätigt wird über Vinteds Antwort auf diesen Aufruf und eine
   * Abfrage ohne Neuladen; erst danach liest die Maske neu, weil ihr Neuladen einen noch
   * laufenden Speicheraufruf abbrechen könnte.
   */
  const clickAndConfirm = async (
    save: Locator,
    desiredPhotos: readonly string[],
    aiPhoto: boolean,
    expectedPhotoIds: readonly (number | undefined)[] | null,
    /** Kennungen aller Fotos vor der Änderung; ein zugeschnittenes Foto braucht eine neue. */
    knownPhotoIds: ReadonlySet<number> | null,
  ): Promise<VintedEditResult> => {
    desiredPhotos = desiredPhotos.map((url) => uploadReceipts.get(url) ?? url);
    if (photosChanged) {
      step = 'verify';
      detail = 'fotos';
      // Auch aus der Auswahl entfernte Originale dürfen nicht als Ersatz wiederkehren.
      if (
        croppedIndexes.length &&
        (!photos || !matchesCroppedVintedListingPhotos(desiredPhotos, photos))
      )
        throw invalid();
      if (onPreparedPhotos) {
        await onPreparedPhotos(desiredPhotos);
        await check();
      }
      detail = undefined;
    }
    const response = await observeVintedListingSave(page, externalId, confirmationTimeoutMs);
    try {
      step = 'save';
      await beforeVintedWrite(authorizeChange);
      try {
        await save.click({ timeout: 10_000 });
      } catch {
        // Auch bei einem Navigationsfehler kann der Klick gespeichert haben. Niemals erneut klicken.
        if (!photoOnly) return 'unconfirmed';
      }
      step = 'confirm';
      const replaced = new Set(croppedIndexes);
      let confirmedUrls: readonly string[] | undefined;
      const photosMatch = (saved: readonly VintedListingItemPhoto[]) => {
        if (saved.length !== desiredPhotos.length) return false;
        if (
          expectedPhotoIds &&
          knownPhotoIds &&
          !saved.every((photo, index) =>
            replaced.has(index)
              ? !knownPhotoIds.has(photo.id)
              : photo.id === expectedPhotoIds[index],
          )
        )
          return false;
        if (replaced.size || (photosChanged && onSavedPhotos)) {
          const urls = orderedVintedListingPhotoUrls(desiredPhotos, saved);
          if (!urls || !savedGridMatches(urls, desiredPhotos)) return false;
          confirmedUrls = urls;
          return true;
        }
        return (
          expectedPhotoIds !== null ||
          !photosChanged ||
          mapVintedListingPhotoIds(desiredPhotos, saved, photos?.base) !== null ||
          (photoOnly &&
            !!photos &&
            mapVintedListingPhotoIds(photos.desired, saved, photos.base) !== null)
        );
      };
      const needsTextRead =
        verifyExtras &&
        Object.keys(
          vintedListingExtraAttributes({ ...base.attributes, ...desired.attributes }).texts,
        ).length > 0;
      const savedMatches = (item: unknown) => {
        if (
          !item ||
          typeof item !== 'object' ||
          !('id' in item) ||
          !(
            item.id === externalId ||
            (Number.isSafeInteger(item.id) && String(item.id) === externalId)
          ) ||
          ('user_id' in item &&
            item.user_id != null &&
            item.user_id !== accountId &&
            !(Number.isSafeInteger(item.user_id) && String(item.user_id) === accountId))
        )
          return false;
        if (photoOnly) {
          const saved = parseVintedListingItemPhotos(item, externalId);
          return saved !== null && photosMatch(saved);
        }
        const saved = parseVintedListingItemRecord(item, externalId);
        return (
          saved !== null &&
          !needsTextRead &&
          sameContent(itemContent(saved.item), desired) &&
          (!verifyExtras ||
            vintedListingExtrasMatch(desired.attributes, saved.extraAttributes, base.attributes)) &&
          photosMatch(saved.item.photos)
        );
      };
      const { status, evidence } = await confirmVintedSave({
        response: response.result,
        responseMatches: savedMatches,
        readSaved: async () => {
          if (needsTextRead || (await readVintedAccountIdentity(page))?.id !== accountId)
            return null;
          return fetchVintedListingItemRecord(page, externalId);
        },
        matches: savedMatches,
        timeoutMs: photoOnly ? Math.min(confirmationTimeoutMs, 6000) : confirmationTimeoutMs,
        preferResponseDuringRead: photoOnly,
        // Eine zunächst verzögerte Fotoliste noch einmal direkt lesen. Danach entscheidet
        // das neu geladene Raster, ohne die restlichen Auswahllisten zu öffnen.
        settledReads: {
          settled: () => !page.url().includes('/items/' + externalId + '/edit'),
          reads: photoOnly ? 2 : needsTextRead ? 1 : 4,
        },
      });
      if (status === 'confirmed' || evidence === 'rejected') {
        if (status === 'confirmed' && confirmedUrls) onSavedPhotos?.(confirmedUrls);
        return status;
      }
    } finally {
      await response.close();
    }
    return await confirmByForm(desiredPhotos, aiPhoto);
  };
  try {
    await authorize();
    await open();
    await check();
    step = 'read';
    let fresh: VintedListingCurrentContent | undefined;
    if (onPhotoContentRead) {
      fresh = await readOpenVintedListingContent(page, accountId, externalId, check);
      if (fresh.content.categoryId !== expected.categoryId) return 'conflict';
      base = fresh.content;
      desired = fresh.content;
      onPhotoContentRead(fresh.content);
    }
    const quick = await saveWithoutChoiceLists(fresh);
    if (quick) return quick;
    const current = await readOpenVintedListingContent(page, accountId, externalId, check);
    step = 'check';
    if (!sameContent(current.content, base)) return 'conflict';
    if (
      verifyExtras &&
      !vintedListingExtrasMatch(
        base.attributes,
        current.content.attributes,
        current.content.attributes,
      )
    )
      return 'conflict';
    // Fotos, die inzwischen bei Vinted geändert wurden, werden nicht überschrieben.
    let desiredPhotos = photos
      ? resolveVintedListingPhotoOrder(photos, current.photoUrls)
      : current.photoUrls;
    if (!desiredPhotos) return 'conflict';
    if (current.bump) throw invalid();
    const categoryChanged = desired.categoryId !== current.content.categoryId;
    let schema = current.schema;
    if (categoryChanged) {
      if (desired.categoryId === null) throw invalid();
      step = 'fields';
      await selectVintedListingNewCategory(page, accountId, desired.categoryId, [], check, {
        existingExternalId: externalId,
        categoryLabel: desired.categoryLabel,
      });
      schema = await readVintedListingCategoryFields(page, accountId, desired.categoryId, [], {
        authorize: check,
        brand: desired,
        sizeId: desired.sizeId,
      });
    }
    const changed = new Set<string>(
      choiceFields.filter(
        (field) => categoryChanged || !sameChoice(current.content, desired, field),
      ),
    );
    if (categoryChanged) changed.add('category');
    // Eine neu gesuchte Marke steht nicht in Vinteds Vorschlägen, eine Größe kann in einer nicht
    // angezeigten Größengruppe liegen. Solche Felder werden mit Suche bzw. Gruppenwechsel neu gelesen.
    for (const [field, wantedId] of [
      ['brand', desired.brandId],
      ['size', desired.sizeId],
    ] as const) {
      if (
        categoryChanged ||
        !changed.has(field) ||
        wantedId === null ||
        desired.categoryId === null ||
        schema.fields
          .find((entry) => entry.field === field)
          ?.choices.some((choice) => choice.id === wantedId)
      )
        continue;
      step = 'fields';
      // Die Bearbeitungsmaske markiert die Kategorie nicht; ihre Kennung kommt aus dem Inserat.
      const reread = await readVintedListingChoices(
        page,
        accountId,
        desired.categoryId,
        field,
        [],
        {
          brand: desired,
          sizeId: desired.sizeId,
          readCategoryId: async () =>
            (await readVintedListingItemReference(page, externalId))?.categoryId ?? null,
        },
      );
      await check();
      schema = {
        ...schema,
        fields: schema.fields.map((entry) => (entry.field === field ? reread : entry)),
      };
    }
    if (desired.title !== current.content.title) changed.add('title');
    if (desired.description !== current.content.description) changed.add('description');
    if (desired.priceCents !== current.content.priceCents) changed.add('price');
    // Die verbleibenden Fotos hat Vinted bereits angenommen; die Prüfung braucht nur ihre Anzahl.
    const acceptedPhotos = desiredPhotos.map(() => ({
      mimeType: current.schema.acceptedPhotoMimeTypes[0] ?? '',
      byteSize: 1,
    }));
    // Unveränderte Angaben und unbekannte Zusatzfelder hat Vinted schon akzeptiert; geprüft wird die Änderung.
    if (
      validateVintedListingSubmission(desired, acceptedPhotos, schema).some(
        (issue) => fatal.includes(issue.field) || changed.has(issue.field),
      )
    )
      throw invalid();
    if (changed.size === 0 && !photosChanged && !extrasChanged) return 'confirmed';
    const replacements = await renderCrops();
    if (photosChanged && !sameVintedListingPhotos(current.photoUrls, desiredPhotos))
      await arrangeVintedListingPhotos(
        page,
        current.photoUrls,
        desiredPhotos,
        check,
        trackPhotoStep,
      );
    if (replacements.length)
      desiredPhotos = await replaceVintedListingPhotos(
        page,
        desiredPhotos,
        replacements,
        check,
        trackPhotoStep,
        undefined,
        uploadReceipts,
        accountId,
      );
    step = 'text';
    await fillTexts(changed);
    step = 'fields';
    for (const field of schema.fields)
      if (changed.has(field.field))
        await selectVintedListingField(page, field, wanted(desired, field.field), check);
    if (extrasChanged || categoryChanged)
      await fillVintedListingExtras(
        page,
        desired.attributes,
        current.content.attributes,
        check,
        categoryChanged,
      );
    await check();
    step = 'verify';
    const prepared = await readOpenVintedListingContent(
      page,
      accountId,
      externalId,
      check,
      (next) => {
        detail = next;
      },
      desired,
      categoryChanged,
      uploadReceipts,
      current.photoUrls,
    );
    detail = 'inhalt';
    if (!sameContent(prepared.content, desired)) throw invalid();
    if (
      verifyExtras &&
      !(await vintedListingFormExtrasMatch(
        page,
        desired.attributes,
        check,
        base.attributes,
        categoryChanged,
      ))
    )
      throw invalid();
    detail = 'fotos';
    if (
      !sameVintedListingPhotos(prepared.photoUrls, desiredPhotos) ||
      prepared.aiPhoto !== current.aiPhoto
    )
      throw invalid();
    detail = 'knopf';
    const save = await enabledSaveButton();
    detail = undefined;
    await check();
    return await clickAndConfirm(save, desiredPhotos, current.aiPhoto, null, null);
  } catch (error) {
    throw authorizationFailed
      ? vintedListingUpdateFailure('authorize')
      : vintedListingUpdateFailure(
          step,
          error instanceof VintedListingReadError && error.step.startsWith('photo_')
            ? error.step
            : step === 'verify'
              ? detail
              : undefined,
        );
  } finally {
    // Eine fehlende Antwort auf das Schließen des eigenen Tabs darf das Ergebnis nicht verlieren.
    await closeReservedListingPage(page);
  }
}
