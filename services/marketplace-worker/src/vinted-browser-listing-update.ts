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
  mapVintedListingPhotoIds,
  parseVintedListingItemRecord,
  parseVintedListingItemPhotos,
  readVintedListingItem,
  readVintedListingItemWithExtras,
  readVintedListingItemPhotos,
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
  isNewVintedListingPhoto,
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
  collectVintedListingFormMetadata,
  collectVintedListingFormValues,
  validateVintedListingSubmission,
} from './vinted-listing-contracts.ts';
import type { VintedListingReadStep } from './vinted-listing-read-error.ts';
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
    'Speichern abgebrochen bei ' + vintedListingUpdateSteps[step] + (detail ? ' ' + detail : ''),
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
  const photoOnly = onPhotoContentRead !== undefined;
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
  const open = async () => {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await page
      .locator(vintedListingFormSelector + ' input[name="title"]')
      .waitFor({ state: 'visible', timeout: 15_000 });
  };
  const identify = async () => {
    if (page.url() !== target || (await readVintedAccountIdentity(page))?.id !== accountId)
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
  const confirmByForm = (desiredPhotos: readonly string[], aiPhoto: boolean) =>
    // Wie bei der späteren Nachprüfung wird der gespeicherte Stand in einer neuen Seite gelesen.
    confirmVintedEdit(
      async () =>
        readVintedListingCurrentContent(
          await page.context().newPage(),
          accountId,
          externalId,
          authorize,
        ),
      (saved) =>
        sameContent(saved.content, desired) &&
        (!verifyExtras ||
          vintedListingExtrasMatch(
            desired.attributes,
            saved.content.attributes,
            base.attributes,
          )) &&
        (!preparedReplacements.length ||
          sameVintedListingPhotoAssets(saved.photoUrls, desiredPhotos)) &&
        (sameVintedListingPhotos(saved.photoUrls, desiredPhotos) ||
          // Mit Zuschnitten belegt nur ein neues Foto an der Stelle das Speichern.
          (croppedIndexes.length > 0
            ? !!photos && matchesCroppedVintedListingPhotos(saved.photoUrls, photos)
            : sameVintedListingPhotoAssets(saved.photoUrls, desiredPhotos, photos?.base) ||
              (!!photos &&
                sameVintedListingPhotoAssets(saved.photoUrls, photos.desired, photos.base)))) &&
        saved.aiPhoto === aiPhoto,
      // Die Maske ist nur der letzte Rückfall nach Antwort und Nachlesen.
      Math.min(confirmationTimeoutMs, 30_000),
    );
  /** Eingabefelder und Fotoraster, ohne eine Auswahlliste zu öffnen. */
  const readFormState = async () => {
    try {
      const values = await page.evaluate(collectVintedListingFormValues, {
        allowMissingAiPhoto: true,
        allowMissingBump: true,
      });
      const grid = await readLoadedVintedListingPhotos(page);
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
    const item = fresh ? null : await readVintedListingItem(page, externalId);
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
      form.photoUrls,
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
    /** Raster vor der Änderung; ein zugeschnittenes Foto darf keines davon zeigen. */
    previousPhotos: readonly string[],
  ): Promise<VintedEditResult> => {
    const response = await observeVintedListingSave(page, externalId, confirmationTimeoutMs);
    try {
      step = 'save';
      await beforeVintedWrite(authorizeChange);
      try {
        await save.click({ timeout: 10_000 });
      } catch {
        // Der Klick kann bereits gespeichert haben; ein automatischer Wiederholungsversuch wäre unsicher.
        return 'unconfirmed';
      }
      step = 'confirm';
      const replaced = new Set(croppedIndexes);
      const croppedPhotosMatch = (saved: readonly VintedListingItemPhoto[]) => {
        if (
          saved.length !== desiredPhotos.length ||
          (preparedReplacements.length > 0 &&
            mapVintedListingPhotoIds(desiredPhotos, saved, desiredPhotos) === null) ||
          new Set(saved.map((photo) => photo.id)).size !== saved.length
        )
          return false;
        if (expectedPhotoIds && knownPhotoIds)
          return saved.every((photo, index) =>
            replaced.has(index)
              ? !knownPhotoIds.has(photo.id)
              : photo.id === expectedPhotoIds[index],
          );
        const kept = desiredPhotos.flatMap((_, index) => (replaced.has(index) ? [] : [index]));
        if (
          kept.length > 0 &&
          mapVintedListingPhotoIds(
            kept.map((index) => desiredPhotos[index]!),
            kept.map((index) => saved[index]!),
            photos?.base,
          ) === null
        )
          return false;
        const known = [
          ...(photos?.base ?? []),
          ...previousPhotos,
          ...kept.flatMap((index) => saved[index]!.urls),
        ];
        return [...replaced].every((index) => isNewVintedListingPhoto(saved[index]!.urls, known));
      };
      const photosMatch = (saved: readonly VintedListingItemPhoto[]) =>
        replaced.size > 0
          ? croppedPhotosMatch(saved)
          : saved.length === desiredPhotos.length &&
            (expectedPhotoIds
              ? saved.every((photo, index) => photo.id === expectedPhotoIds[index])
              : !photosChanged ||
                mapVintedListingPhotoIds(desiredPhotos, saved, photos?.base) !== null ||
                (photoOnly &&
                  !!photos &&
                  mapVintedListingPhotoIds(photos.desired, saved, photos.base) !== null));
      const needsTextRead =
        verifyExtras &&
        Object.keys(
          vintedListingExtraAttributes({ ...base.attributes, ...desired.attributes }).texts,
        ).length > 0;
      const savedMatches = (saved: ReturnType<typeof parseVintedListingItemRecord>) =>
        saved !== null &&
        !needsTextRead &&
        sameContent(itemContent(saved.item), desired) &&
        photosMatch(saved.item.photos) &&
        (!verifyExtras ||
          vintedListingExtrasMatch(desired.attributes, saved.extraAttributes, base.attributes));
      const { status, evidence } = await confirmVintedSave({
        response: response.result,
        responseMatches: (item) => {
          if (!photoOnly) return savedMatches(parseVintedListingItemRecord(item, externalId));
          const saved = parseVintedListingItemPhotos(item, externalId);
          return saved !== null && photosMatch(saved);
        },
        readSaved: async () => {
          if ((await readVintedAccountIdentity(page))?.id !== accountId) return false;
          if (!photoOnly)
            return (
              !needsTextRead &&
              savedMatches(await readVintedListingItemWithExtras(page, externalId))
            );
          const saved = await readVintedListingItemPhotos(page, externalId);
          return saved !== null && photosMatch(saved);
        },
        matches: (confirmed) => confirmed,
        timeoutMs: confirmationTimeoutMs,
        preferResponseDuringRead: photoOnly,
        // Nach Vinteds Weiterleitung oder Antwort ist das Speichern abgeschlossen; liefert die
        // Abfrage dann weiter keinen passenden Stand, entscheidet zügig die Maske.
        settledReads: {
          settled: () => !page.url().includes('/items/' + externalId + '/edit'),
          reads: photoOnly || needsTextRead ? 1 : 4,
        },
      });
      if (status === 'confirmed' || evidence === 'rejected') return status;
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
    return await clickAndConfirm(
      save,
      desiredPhotos,
      current.aiPhoto,
      null,
      null,
      current.photoUrls,
    );
  } catch {
    throw authorizationFailed
      ? vintedListingUpdateFailure('authorize')
      : vintedListingUpdateFailure(step, step === 'verify' ? detail : undefined);
  } finally {
    // Eine fehlende Antwort auf das Schließen des eigenen Tabs darf das Ergebnis nicht verlieren.
    await closeReservedListingPage(page);
  }
}
