import type { Locator } from 'playwright';
import { closeReservedListingPage } from './browser-step-limit.ts';
import { readVintedListingCurrentContent } from './vinted-browser-listing-content.ts';
import type { VintedEditResult } from './vinted-browser-listing-edit.ts';
import {
  vintedListingExtraAttributes,
  vintedListingExtrasMatch,
} from './vinted-browser-listing-extras.ts';
import {
  fetchVintedListingItemRecord,
  mapVintedListingPhotoIds,
  parseVintedListingItemPhotos,
  parseVintedListingItemRecord,
  type VintedListingItemPhoto,
} from './vinted-browser-listing-item.ts';
import {
  matchesCroppedVintedListingPhotos,
  sameVintedListingPhotoAssets,
  sameVintedListingPhotos,
} from './vinted-browser-listing-photo-order.ts';
import { readVintedUpdateFormState } from './vinted-browser-listing-update-form.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { confirmVintedEdit, confirmVintedSave } from './vinted-edit-confirmation.ts';
import {
  sameVintedListingContent,
  vintedListingContentFromItem,
} from './vinted-listing-content-comparison.ts';
import { vintedListingPhotoAssetKey } from './vinted-listing-contracts.ts';
import { observeVintedListingSave } from './vinted-listing-save-response.ts';
import {
  invalidVintedListingUpdate,
  type VintedListingUpdateRun,
} from './vinted-listing-update-run.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';

/** Die gegengelesene Maske unmittelbar vor dem Speicherklick. */
export interface PreparedVintedListingUpdate {
  readonly photoUrls: readonly string[];
  readonly aiPhoto: boolean;
  /** Fehlt, wenn Vinteds Abfrage die Fotos vor der Änderung nicht eindeutig zuordnen ließ. */
  readonly photoIds: {
    readonly expected: readonly (number | undefined)[];
    /** Kennungen aller Fotos vor der Änderung; ein zugeschnittenes Foto braucht eine neue. */
    readonly known: ReadonlySet<number>;
  } | null;
}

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

function savedGridMatches(
  { photos, croppedIndexes }: VintedListingUpdateRun,
  saved: readonly string[],
  prepared: readonly string[],
): boolean {
  if (croppedIndexes.length)
    return (
      !!photos &&
      saved.every(vintedListingPhotoAssetKey) &&
      sameVintedListingPhotoAssets(saved, prepared) &&
      matchesCroppedVintedListingPhotos(saved, photos)
    );
  return (
    sameVintedListingPhotos(saved, prepared) ||
    sameVintedListingPhotoAssets(saved, prepared, photos?.base) ||
    (!!photos && sameVintedListingPhotoAssets(saved, photos.desired, photos.base))
  );
}

/** Vergleicht Vinteds gespeicherte Artikeldaten mit der abgesendeten Maske. */
class SavedVintedItemCheck {
  private readonly run: VintedListingUpdateRun;
  private readonly prepared: PreparedVintedListingUpdate;
  private readonly replacedIndexes: ReadonlySet<number>;
  /** Texte in Zusatzmerkmalen fehlen in der Abfrage; dann entscheidet die Maske. */
  readonly needsTextRead: boolean;
  /** Bestätigte Adressen in Anzeigereihenfolge, sobald eine Prüfung sie belegt hat. */
  photoUrls: readonly string[] | undefined;

  constructor(run: VintedListingUpdateRun, prepared: PreparedVintedListingUpdate) {
    this.run = run;
    this.prepared = prepared;
    this.replacedIndexes = new Set(run.croppedIndexes);
    this.needsTextRead =
      run.verifiesExtras &&
      Object.keys(
        vintedListingExtraAttributes({ ...run.base.attributes, ...run.desired.attributes }).texts,
      ).length > 0;
  }

  readonly matches = (item: unknown): boolean => {
    const { run } = this;
    if (!this.isOwnItem(item)) return false;
    if (run.photoOnly) {
      const saved = parseVintedListingItemPhotos(item, run.request.externalId);
      return saved !== null && this.photosMatch(saved);
    }
    const saved = parseVintedListingItemRecord(item, run.request.externalId);
    return (
      saved !== null &&
      !this.needsTextRead &&
      sameVintedListingContent(vintedListingContentFromItem(saved.item, run.base), run.desired) &&
      (!run.verifiesExtras ||
        vintedListingExtrasMatch(
          run.desired.attributes,
          saved.extraAttributes,
          run.base.attributes,
        )) &&
      this.photosMatch(saved.item.photos)
    );
  };

  private isOwnItem(item: unknown): boolean {
    const { accountId, externalId } = this.run.request;
    const isId = (value: unknown, id: string) =>
      value === id || (Number.isSafeInteger(value) && String(value) === id);
    return (
      !!item &&
      typeof item === 'object' &&
      'id' in item &&
      isId(item.id, externalId) &&
      (!('user_id' in item) || item.user_id == null || isId(item.user_id, accountId))
    );
  }

  private photosMatch(saved: readonly VintedListingItemPhoto[]): boolean {
    const { run, replacedIndexes } = this;
    const { photoUrls, photoIds } = this.prepared;
    if (saved.length !== photoUrls.length) return false;
    if (
      photoIds &&
      !saved.every((photo, index) =>
        replacedIndexes.has(index)
          ? !photoIds.known.has(photo.id)
          : photo.id === photoIds.expected[index],
      )
    )
      return false;
    if (replacedIndexes.size || (run.photosChanged && run.request.onSavedPhotos)) {
      const urls = orderedVintedListingPhotoUrls(photoUrls, saved);
      if (!urls || !savedGridMatches(run, urls, photoUrls)) return false;
      this.photoUrls = urls;
      return true;
    }
    return (
      photoIds !== null ||
      !run.photosChanged ||
      mapVintedListingPhotoIds(photoUrls, saved, run.photos?.base) !== null ||
      (run.photoOnly &&
        !!run.photos &&
        mapVintedListingPhotoIds(run.photos.desired, saved, run.photos.base) !== null)
    );
  }
}

/**
 * Nach einer reinen Fotoänderung genügt das vollständige Raster einer frischen Maske.
 * Die noch offene Bearbeitungsseite zeigt auch bei einer Ablehnung unsere eigenen Vorschauen.
 */
async function confirmPhotosByFreshForm(
  run: VintedListingUpdateRun,
  prepared: PreparedVintedListingUpdate,
): Promise<VintedEditResult> {
  const { desired } = run;
  const tab = await run.page.context().newPage();
  try {
    await run.authorize();
    await run.openForm(tab);
    const fresh = await readVintedUpdateFormState(run, tab);
    await run.identify(tab);
    if (
      !fresh ||
      fresh.values.bump ||
      fresh.values.ai_photo !== prepared.aiPhoto ||
      fresh.values.title !== desired.title ||
      fresh.values.description !== desired.description ||
      fresh.priceCents !== desired.priceCents ||
      !savedGridMatches(run, fresh.photoUrls, prepared.photoUrls)
    )
      return 'unconfirmed';
    run.request.onSavedPhotos?.(fresh.photoUrls);
    return 'confirmed';
  } catch {
    return 'unconfirmed';
  } finally {
    await closeReservedListingPage(tab);
  }
}

/** Liest den gespeicherten Stand in neuen Tabs, bis er dem gewünschten entspricht. */
async function confirmByCurrentContent(
  run: VintedListingUpdateRun,
  prepared: PreparedVintedListingUpdate,
): Promise<VintedEditResult> {
  const { base, desired } = run;
  const { accountId, externalId, confirmationTimeoutMs, onSavedPhotos } = run.request;
  let confirmedUrls: readonly string[] | undefined;
  const status = await confirmVintedEdit(
    async () =>
      readVintedListingCurrentContent(
        await run.page.context().newPage(),
        accountId,
        externalId,
        run.authorize,
      ),
    (saved) => {
      if (
        !sameVintedListingContent(saved.content, desired) ||
        (run.verifiesExtras &&
          !vintedListingExtrasMatch(
            desired.attributes,
            saved.content.attributes,
            base.attributes,
          )) ||
        saved.aiPhoto !== prepared.aiPhoto ||
        !savedGridMatches(run, saved.photoUrls, prepared.photoUrls)
      )
        return false;
      confirmedUrls = saved.photoUrls;
      return true;
    },
    Math.min(confirmationTimeoutMs, 30_000),
  );
  if (run.photosChanged && confirmedUrls) onSavedPhotos?.(confirmedUrls);
  return status;
}

/** Letzte Prüfung der Fotos vor dem Klick; auch der Aufrufer darf hier noch abbrechen. */
async function checkPreparedPhotos(
  run: VintedListingUpdateRun,
  photoUrls: readonly string[],
): Promise<void> {
  run.step = 'verify';
  run.detail = 'fotos';
  // Auch aus der Auswahl entfernte Originale dürfen nicht als Ersatz wiederkehren.
  if (
    run.croppedIndexes.length &&
    (!run.photos || !matchesCroppedVintedListingPhotos(photoUrls, run.photos))
  )
    throw invalidVintedListingUpdate();
  const { onPreparedPhotos } = run.request;
  if (onPreparedPhotos) {
    await onPreparedPhotos(photoUrls);
    await run.check();
  }
  run.detail = undefined;
}

/**
 * Genau ein Speicherklick. Bestätigt wird über Vinteds Antwort auf diesen Aufruf und eine
 * Abfrage ohne Neuladen; erst danach liest die Maske neu, weil ihr Neuladen einen noch
 * laufenden Speicheraufruf abbrechen könnte.
 */
export async function saveVintedListingUpdate(
  run: VintedListingUpdateRun,
  save: Locator,
  form: PreparedVintedListingUpdate,
): Promise<VintedEditResult> {
  const { page, photoOnly } = run;
  const { accountId, externalId, confirmationTimeoutMs, authorizeChange, onSavedPhotos } =
    run.request;
  const prepared = {
    ...form,
    photoUrls: form.photoUrls.map((url) => run.uploadReceipts.get(url) ?? url),
  };
  if (run.photosChanged) await checkPreparedPhotos(run, prepared.photoUrls);
  const response = await observeVintedListingSave(page, externalId, confirmationTimeoutMs);
  try {
    run.step = 'save';
    await beforeVintedWrite(authorizeChange);
    try {
      await save.click({ timeout: 10_000 });
    } catch {
      // Auch bei einem Navigationsfehler kann der Klick gespeichert haben. Niemals erneut klicken.
      if (!photoOnly) return 'unconfirmed';
    }
    run.step = 'confirm';
    const saved = new SavedVintedItemCheck(run, prepared);
    const { status, evidence } = await confirmVintedSave({
      response: response.result,
      responseMatches: saved.matches,
      readSaved: async () => {
        if (saved.needsTextRead || (await readVintedAccountIdentity(page))?.id !== accountId)
          return null;
        return fetchVintedListingItemRecord(page, externalId);
      },
      matches: saved.matches,
      timeoutMs: photoOnly ? Math.min(confirmationTimeoutMs, 6000) : confirmationTimeoutMs,
      preferResponseDuringRead: photoOnly,
      // Eine zunächst verzögerte Fotoliste noch einmal direkt lesen. Danach entscheidet
      // das neu geladene Raster, ohne die restlichen Auswahllisten zu öffnen.
      settledReads: {
        settled: () => !page.url().includes('/items/' + externalId + '/edit'),
        reads: photoOnly ? 2 : saved.needsTextRead ? 1 : 4,
      },
    });
    if (status === 'confirmed' || evidence === 'rejected') {
      if (status === 'confirmed' && saved.photoUrls) onSavedPhotos?.(saved.photoUrls);
      return status;
    }
  } finally {
    await response.close();
  }
  return photoOnly
    ? confirmPhotosByFreshForm(run, prepared)
    : confirmByCurrentContent(run, prepared);
}
