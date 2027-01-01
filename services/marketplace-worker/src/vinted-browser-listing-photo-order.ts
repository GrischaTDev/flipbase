import { setTimeout as wait } from 'node:timers/promises';
import type { Page } from 'playwright';
import { observeVintedPhotoUpload } from './vinted-browser-listing-photos.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';
import type {
  VintedListingPhotoCrop,
  VintedListingPhotoEdit,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { parseVintedListingPhotoLook } from './vinted-listing-photo-look.ts';
import {
  vintedListingFormSelector,
  collectVintedListingPhotoState,
  vintedListingPhotoAssetKey,
} from './vinted-listing-contracts.ts';
import {
  hasUniqueVintedListingPhotoFolder,
  isVintedListingPhotoUrl,
  matchingVintedListingPhotoAliasFolder,
  vintedListingPhotoFolder,
  directPhotoFolder,
} from './vinted-listing-photo-variants.ts';

export {
  hasUniqueVintedListingPhotoFolder,
  matchingVintedListingPhotoAliasFolder,
  vintedListingPhotoFolder,
} from './vinted-listing-photo-variants.ts';

/**
 * Gewünschte Fotos eines bestehenden Inserats: `base` ist der Stand, auf dem die Änderung beruht,
 * `desired` eine Auswahl daraus in neuer Reihenfolge. `crops` nennt je Foto aus `desired` einen
 * Ausschnitt und bei Bedarf die Optik; eine fertige Kopie ersetzt dieses Foto an derselben Stelle.
 * Ein zusätzliches Foto steht als `added:<id>` in `desired` und verlangt eine fertige Datei.
 */
export interface VintedListingPhotoArrangement {
  readonly base: readonly string[];
  readonly desired: readonly string[];
  readonly crops?: Readonly<Record<string, VintedListingPhotoEdit>>;
  /** Kennungen hochgeladener Dateien; sie werden vor der Maske in fertige Dateien aufgelöst. */
  readonly assets?: Readonly<Record<string, string>>;
  /** Nur intern: bereits fertig bearbeitete Dateien, nullbasiert in `desired`. */
  readonly replacementIndexes?: readonly number[];
}

/** Platzhalter für ein zusätzliches Foto, das Vinted noch nicht kennt. */
export function isAddedVintedListingPhoto(key: unknown): key is string {
  return typeof key === 'string' && /^added:[A-Za-z0-9-]{1,64}$/.test(key);
}

const assetId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const rotations = [0, 90, 180, 270];
const fraction = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/** Ein Ausschnitt in Bildanteilen. Das vollständige Bild ist nur zusammen mit einer Optik erlaubt. */
function parseEdit(input: unknown): VintedListingPhotoEdit {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  const keys = Object.keys(input);
  const look = 'look' in input ? parseVintedListingPhotoLook(input.look) : undefined;
  if (look === null) throw invalid();
  if (
    keys.length !== (look ? 6 : 5) ||
    !['x', 'y', 'width', 'height', 'rotation'].every((key) => keys.includes(key))
  )
    throw invalid();
  const { x, y, width, height, rotation } = input as Record<string, unknown>;
  if (
    !fraction(x) ||
    !fraction(y) ||
    !fraction(width) ||
    !fraction(height) ||
    width < 0.01 ||
    height < 0.01 ||
    x + width > 1.000001 ||
    y + height > 1.000001 ||
    !rotations.includes(rotation as number) ||
    (!look && x === 0 && y === 0 && width === 1 && height === 1 && rotation === 0)
  )
    throw invalid();
  return {
    x,
    y,
    width,
    height,
    rotation: rotation as VintedListingPhotoCrop['rotation'],
    ...(look ? { look } : {}),
  };
}

function invalid(): Error {
  return new Error('Die Fotos des Vinted-Inserats konnten nicht sicher geändert werden.');
}

/** Prüft eine übertragene Fotoanordnung; fremde Adressen und Doppelte werden abgewiesen. */
export function parseVintedListingPhotoArrangement(input: unknown): VintedListingPhotoArrangement {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  if (
    !('base' in input) ||
    !('desired' in input) ||
    Object.keys(input).some((key) => !['base', 'desired', 'crops', 'assets'].includes(key))
  )
    throw invalid();
  const { base, desired } = input;
  if (
    !Array.isArray(base) ||
    !Array.isArray(desired) ||
    base.length < 1 ||
    base.length > 20 ||
    desired.length < 1 ||
    desired.length > 20 ||
    !base.every(isVintedListingPhotoUrl) ||
    new Set(base).size !== base.length ||
    new Set(desired).size !== desired.length ||
    desired.some((url) => !base.includes(url) && !isAddedVintedListingPhoto(url))
  )
    throw invalid();
  const entriesOf = (edits: unknown): [string, unknown][] => {
    if (!edits || typeof edits !== 'object' || Array.isArray(edits)) throw invalid();
    const entries = Object.entries(edits);
    if (entries.length < 1 || entries.some(([url]) => !desired.includes(url))) throw invalid();
    return entries;
  };
  const crops = 'crops' in input ? entriesOf(input.crops) : [];
  const assets = 'assets' in input ? entriesOf(input.assets) : [];
  if (
    crops.some(([url]) => !base.includes(url) || assets.some(([key]) => key === url)) ||
    assets.some(([, id]) => typeof id !== 'string' || !assetId.test(id)) ||
    new Set(assets.map(([, id]) => id)).size !== assets.length
  )
    throw invalid();
  return {
    base: [...base],
    desired: [...desired],
    ...(crops.length
      ? { crops: Object.fromEntries(crops.map(([url, crop]) => [url, parseEdit(crop)])) }
      : {}),
    ...(assets.length ? { assets: Object.fromEntries(assets) as Record<string, string> } : {}),
  };
}

/** Ein Auftrag muss zu jedem zusätzlichen Foto die hochgeladene Datei nennen. */
export function parseVintedListingPhotoEdit(input: unknown): VintedListingPhotoArrangement {
  const photos = parseVintedListingPhotoArrangement(input);
  if (photos.desired.some((url) => isAddedVintedListingPhoto(url) && !photos.assets?.[url]))
    throw invalid();
  return photos;
}

/** Stellen in `desired`, an denen bei Vinted ein neues Foto erscheint. */
export function croppedVintedListingPhotoIndexes(
  photos: VintedListingPhotoArrangement | undefined,
): readonly number[] {
  if (!photos) return [];
  const { replacementIndexes: indexes = [] } = photos;
  if (!Array.isArray(indexes)) throw invalid();
  const prepared = new Set(indexes);
  if (
    prepared.size !== indexes.length ||
    indexes.some(
      (index) =>
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index >= photos.desired.length ||
        !!photos.crops?.[photos.desired[index]!],
    )
  )
    throw invalid();
  return photos.desired.flatMap((url, index) =>
    photos.crops?.[url] ||
    photos.assets?.[url] ||
    isAddedVintedListingPhoto(url) ||
    prepared.has(index)
      ? [index]
      : [],
  );
}

/** Ob eine Fotoadresse weder eines der bisherigen Fotos noch ein anderes neues Foto zeigt. */
export function isNewVintedListingPhoto(
  urls: readonly string[],
  known: readonly string[],
): boolean {
  const knownIdentities = new Set(known.map(photoIdentity));
  const knownFolders = new Set(known.map(vintedListingPhotoFolder));
  return (
    urls.length > 0 &&
    urls.every((url) => {
      const identity = photoIdentity(url);
      const folder = vintedListingPhotoFolder(url);
      return (
        identity !== null &&
        !knownIdentities.has(identity) &&
        (!folder || !knownFolders.has(folder))
      );
    })
  );
}

/**
 * Prüft einen gespeicherten Fotostand gegen eine Änderung mit Zuschnitten: Nicht zugeschnittene
 * Fotos stehen wie gewünscht, an zugeschnittenen Stellen steht jeweils ein neues Foto.
 */
export function matchesCroppedVintedListingPhotos(
  saved: readonly string[],
  photos: VintedListingPhotoArrangement,
): boolean {
  const cropped = new Set(croppedVintedListingPhotoIndexes(photos));
  if (cropped.size === 0 || saved.length !== photos.desired.length) return false;
  const kept = photos.desired.flatMap((_, index) => (cropped.has(index) ? [] : [index]));
  if (
    kept.length > 0 &&
    !sameVintedListingPhotoAssets(
      kept.map((index) => saved[index]!),
      kept.map((index) => photos.desired[index]!),
      photos.base,
    )
  )
    return false;
  const known = [...photos.base, ...kept.map((index) => saved[index]!)];
  for (const index of cropped) {
    if (!isNewVintedListingPhoto([saved[index]!], known)) return false;
    known.push(saved[index]!);
  }
  return true;
}

export function sameVintedListingPhotos(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return left.length === right.length && left.every((url, index) => url === right[index]);
}

function photoIdentity(address: string): string | null {
  if (directPhotoFolder(address)) return address;
  return isVintedListingPhotoUrl(address) ? (vintedListingPhotoAssetKey(address) ?? address) : null;
}

/** Verschiedene Ausgaben derselben Vinted-Fotos zählen nur in derselben eindeutigen Reihenfolge. */
export function sameVintedListingPhotoAssets(
  left: readonly string[],
  right: readonly string[],
  source: readonly string[] = right,
): boolean {
  if (left.length !== right.length) return false;
  const leftIdentities = new Set<string>();
  const rightIdentities = new Set<string>();
  return left.every((url, index) => {
    const other = right[index]!;
    const leftIdentity = photoIdentity(url);
    const rightIdentity = photoIdentity(other);
    if (
      !leftIdentity ||
      !rightIdentity ||
      leftIdentities.has(leftIdentity) ||
      rightIdentities.has(rightIdentity)
    )
      return false;
    if (leftIdentity !== rightIdentity) {
      const direct = directPhotoFolder(other);
      const folder =
        direct && vintedListingPhotoAssetKey(url) && vintedListingPhotoFolder(url) === direct
          ? direct
          : matchingVintedListingPhotoAliasFolder(url, other);
      if (
        !folder ||
        !hasUniqueVintedListingPhotoFolder(folder, left) ||
        !hasUniqueVintedListingPhotoFolder(folder, right) ||
        (source !== right && !hasUniqueVintedListingPhotoFolder(folder, source))
      )
        return false;
    }
    leftIdentities.add(leftIdentity);
    rightIdentities.add(rightIdentity);
    return true;
  });
}

/** Ordnet die gewünschte Auswahl den geöffneten Vorschauadressen zu; Zusätze behalten ihren Platzhalter. */
export function resolveVintedListingPhotoOrder(
  photos: VintedListingPhotoArrangement,
  current: readonly string[],
): readonly string[] | null {
  if (!sameVintedListingPhotoAssets(photos.base, current)) return null;
  const desired: string[] = [];
  for (const url of photos.desired) {
    const formUrl = isAddedVintedListingPhoto(url) ? url : current[photos.base.indexOf(url)];
    if (!formUrl) return null;
    desired.push(formUrl);
  }
  return desired;
}

async function gridUrls(page: Page): Promise<readonly string[] | null> {
  const state = await page.evaluate(collectVintedListingPhotoState);
  if (!state.valid || state.items.some((item) => !item.ready || !(item.url ?? item.localUrl)))
    return null;
  // Lokale Adressen zählen nur bei exakter Übereinstimmung mit der zuvor bestätigten Kachel.
  return state.items.map((item) => (item.url ?? item.localUrl)!);
}

async function gridShows(
  page: Page,
  expected: readonly string[],
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const urls = await gridUrls(page);
    if (urls && sameVintedListingPhotos(urls, expected)) return true;
    if (Date.now() >= deadline) return false;
    await wait(150);
  }
}

async function waitForGrid(page: Page, expected: readonly string[]): Promise<void> {
  if (!(await gridShows(page, expected, 6_000))) throw invalid();
}

/**
 * Zieht ein Foto wie von Hand: drücken, kurz halten, langsam zum Ziel bewegen, dort verweilen,
 * loslassen. Ein Ziehrahmen kann eine Haltezeit oder eine Mindestbewegung verlangen; beides ist
 * damit erfüllt.
 */
async function dragPhoto(
  page: Page,
  from: number,
  target: number,
  /** Anteil der Zielbreite, an dem abgelegt wird; knapp vor der Mitte rückt das Foto davor. */
  dropAt: number,
): Promise<void> {
  const source = await page
    .locator(`${vintedListingFormSelector} [data-testid="image-wrapper-${from}"]`)
    .boundingBox({ timeout: 5_000 });
  const destination = await page
    .locator(`${vintedListingFormSelector} [data-testid="image-wrapper-${target}"]`)
    .boundingBox({ timeout: 5_000 });
  if (!source || !destination) throw invalid();
  const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const end = {
    x: destination.x + destination.width * dropAt,
    y: destination.y + destination.height / 2,
  };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    await wait(350);
    await page.mouse.move(start.x + 6, start.y + 6, { steps: 3 });
    await wait(120);
    const steps = 24;
    for (let step = 1; step <= steps; step++) {
      await page.mouse.move(
        start.x + 6 + ((end.x - start.x - 6) * step) / steps,
        start.y + 6 + ((end.y - start.y - 6) * step) / steps,
      );
      await wait(15);
    }
    await wait(350);
  } finally {
    await page.mouse.up();
  }
}

/** Zieht das Foto an Stelle `from` nach vorn auf `target` und bestätigt das neue Raster. */
async function movePhotoForward(
  page: Page,
  expected: readonly string[],
  from: number,
  target: number,
): Promise<string[]> {
  const moved = expected[from]!;
  const next = expected.filter((_, position) => position !== from);
  next.splice(target, 0, moved);
  // Greift das Ablegen knapp vor der Mitte nicht, folgt ein zweiter Versuch am vorderen Rand.
  for (const dropAt of [0.35, 0.15]) {
    const before = await gridUrls(page);
    if (!before || !sameVintedListingPhotos(before, expected)) throw invalid();
    await dragPhoto(page, from, target, dropAt);
    if (await gridShows(page, next, 3_000)) return next;
    // Ein anderes Ergebnis als „unverändert“ wird nicht weiter verschoben.
    if (!(await gridShows(page, expected, 1_500))) throw invalid();
  }
  throw invalid();
}

/** Eine fertige Datei für Stelle `index`: Ersatz oder zusätzliches Foto. */
export interface VintedListingPhotoReplacement {
  readonly index: number;
  readonly mimeType: 'image/jpeg';
  readonly bytes: Uint8Array;
  /** Zufälliger, eindeutiger Dateiname ohne Bezug zum Original. */
  readonly fileName: string;
}

/** Die interne Positionsliste muss genau den tatsächlich übergebenen JPEGs entsprechen. */
export function withVintedListingPhotoReplacements(
  photos: VintedListingPhotoArrangement | undefined,
  files: readonly VintedListingPhotoReplacement[],
): VintedListingPhotoArrangement | undefined {
  if (!Array.isArray(files)) throw invalid();
  const added = photos?.desired.flatMap((url, index) =>
    isAddedVintedListingPhoto(url) ? [index] : [],
  );
  if (photos?.assets || added?.some((index) => !files.some((file) => file.index === index)))
    throw invalid();
  if (!files.length && photos?.replacementIndexes === undefined) return photos;
  if (!photos || !files.length || files.length > photos.desired.length) throw invalid();
  const { replacementIndexes = files.map((file) => file.index), ...arrangement } = photos;
  const bound = { ...parseVintedListingPhotoArrangement(arrangement), replacementIndexes };
  croppedVintedListingPhotoIndexes(bound);
  if (
    files.length !== replacementIndexes.length ||
    new Set(files.map((file) => file.index)).size !== files.length ||
    new Set(files.map((file) => file.fileName)).size !== files.length ||
    files.some(
      ({ index, bytes, mimeType, fileName }) =>
        !replacementIndexes.includes(index) ||
        mimeType !== 'image/jpeg' ||
        typeof fileName !== 'string' ||
        !/^[^/\\\p{Cc}]+\.jpe?g$/iu.test(fileName) ||
        fileName.length > 255 ||
        !(bytes instanceof Uint8Array) ||
        bytes.length < 5 ||
        bytes.length > 15 * 1024 * 1024 ||
        bytes[0] !== 255 ||
        bytes[1] !== 216 ||
        bytes[2] !== 255 ||
        bytes.at(-2) !== 255 ||
        bytes.at(-1) !== 217,
    )
  )
    throw invalid();
  return bound;
}

/**
 * Ersetzt Fotos der geöffneten Bearbeitungsmaske durch fertige Kopien: altes Foto entfernen,
 * Kopie hochladen und an dieselbe Stelle ziehen. Für Stellen aus `added` entfällt das Entfernen.
 * Die Stellen gelten für das fertige Raster und werden von vorn gefüllt. Jeder Schritt wird am
 * Raster geprüft; gespeichert wird hier nichts. Entfernt wird zuerst, damit auch bei 20 Fotos
 * Platz für die Kopie ist. Liefert das neue Raster.
 */
export async function replaceVintedListingPhotos(
  page: Page,
  current: readonly string[],
  replacements: readonly VintedListingPhotoReplacement[],
  check: () => Promise<void>,
  onStep: (step: 'remove' | 'upload' | 'move') => void = () => undefined,
  uploadTimeoutMs = 20_000,
  uploadReceipts = new Map<string, string>(),
  accountId = '',
  added: ReadonlySet<number> = new Set(),
): Promise<readonly string[]> {
  const indexes = replacements.map((replacement) => replacement.index);
  if (
    replacements.length < 1 ||
    new Set(indexes).size !== indexes.length ||
    new Set(replacements.map((replacement) => replacement.fileName)).size !== indexes.length ||
    indexes.some(
      (index) => !Number.isSafeInteger(index) || index < 0 || index >= current.length + added.size,
    ) ||
    [...added].some((index) => !indexes.includes(index))
  )
    throw invalid();
  let expected = [...current];
  await waitForGrid(page, expected);
  const input = page.locator(`${vintedListingFormSelector} input[name="photos"][type="file"]`);
  for (const replacement of [...replacements].sort((a, b) => a.index - b.index)) {
    // Beim vollständigen Austausch wandern alle neuen Bilder in Auswahlreihenfolge ans Ende.
    const replaceAll = replacements.length - added.size === current.length;
    const index = replaceAll ? 0 : replacement.index;
    let remaining = expected;
    if (!added.has(replacement.index)) {
      onStep('remove');
      await check();
      const remove = page.locator(
        `${vintedListingFormSelector} [data-testid="media-select-grid-delete-button-${index}"]`,
      );
      if ((await remove.count()) !== 1 || !(await remove.isEnabled())) throw invalid();
      await remove.click({ timeout: 5_000 });
      remaining = expected.filter((_, position) => position !== index);
      await waitForGrid(page, remaining);
    }
    onStep('upload');
    await check();
    if ((await input.count()) !== 1 || !(await input.isEnabled()))
      throw new VintedListingReadError('photo_input_not_ready');
    const accepted = (await input.getAttribute('accept'))
      ?.split(',')
      .map((type) => type.trim().toLowerCase());
    if (accepted && !accepted.includes(replacement.mimeType))
      throw new VintedListingReadError('photo_input_not_ready');
    const watch = observeVintedPhotoUpload(page, accountId);
    let uploaded: string | null = null;
    try {
      await input.setInputFiles(
        {
          name: replacement.fileName,
          mimeType: replacement.mimeType,
          buffer: Buffer.from(
            replacement.bytes.buffer,
            replacement.bytes.byteOffset,
            replacement.bytes.byteLength,
          ),
        },
        { timeout: 10_000 },
      );
      // Die Kopie erscheint am Ende; davor muss das Raster unverändert bleiben.
      for (const deadline = Date.now() + uploadTimeoutMs; Date.now() < deadline;) {
        const state = await page.evaluate(collectVintedListingPhotoState);
        if (
          !state.valid ||
          state.items.length > remaining.length + 1 ||
          remaining.some(
            (url, position) =>
              (state.items[position]?.url ?? state.items[position]?.localUrl) !== url,
          )
        )
          throw new VintedListingReadError('photo_preview_grid');
        const last = state.items[remaining.length];
        const receipt = watch.receipt;
        if (typeof receipt === 'string') throw new VintedListingReadError(receipt);
        if (watch.requests > 1) throw new VintedListingReadError('photo_upload_unverified');
        const proof = receipt && ('url' in receipt ? receipt.url : 'id:' + receipt.directImageId);
        const known = [...current, ...remaining.map((url) => uploadReceipts.get(url) ?? url)];
        if (last?.ready && last.url && (!watch.requests || proof)) {
          if (
            (proof && !sameVintedListingPhotoAssets([last.url], [proof])) ||
            !isNewVintedListingPhoto([last.url], known)
          )
            throw new VintedListingReadError('photo_preview_confirm');
          uploaded = last.url;
          break;
        }
        if (last?.ready && last.localUrl && proof && watch.requests === 1) {
          if (uploadReceipts.has(last.localUrl) || !isNewVintedListingPhoto([proof], known))
            throw new VintedListingReadError('photo_preview_confirm');
          // Firefox kann die lokale Vorschau nach der Quittung einmal austauschen.
          await check();
          const confirmed = await gridUrls(page);
          if (
            !confirmed ||
            confirmed.length !== remaining.length + 1 ||
            !sameVintedListingPhotos(confirmed.slice(0, -1), remaining)
          ) {
            await wait(150);
            continue;
          }
          uploaded = confirmed[remaining.length]!;
          if (watch.requests !== 1 || uploadReceipts.has(uploaded))
            throw new VintedListingReadError('photo_preview_confirm');
          if (uploaded.startsWith('blob:')) uploadReceipts.set(uploaded, proof);
          else if (!sameVintedListingPhotoAssets([uploaded], [proof]))
            throw new VintedListingReadError('photo_preview_confirm');
          break;
        }
        await wait(150);
      }
      if (!uploaded)
        throw new VintedListingReadError(
          watch.receipt
            ? 'photo_receipt_without_tile'
            : watch.requests
              ? 'photo_upload_pending'
              : 'photo_upload_unseen',
        );
    } finally {
      watch.close();
    }
    const withUpload = [...remaining, uploaded];
    await waitForGrid(page, withUpload);
    onStep('move');
    await check();
    expected =
      replaceAll || index === remaining.length
        ? withUpload
        : await movePhotoForward(page, withUpload, remaining.length, index);
  }
  await check();
  await waitForGrid(page, expected);
  return expected;
}

/**
 * Entfernt und verschiebt Fotos in der geöffneten Bearbeitungsmaske, bis sie `desired`
 * entsprechen. Jeder Schritt wird am Raster geprüft; gespeichert wird hier nichts. Am 12.10.2026
 * an der echten Maske gemessen: je Foto ein Löschknopf `media-select-grid-delete-button-<n>` und
 * ein ziehbarer Rahmen um `image-wrapper-<n>`.
 */
export async function arrangeVintedListingPhotos(
  page: Page,
  current: readonly string[],
  desired: readonly string[],
  check: () => Promise<void>,
  /** Meldet den begonnenen Abschnitt, damit ein Abbruch eingeordnet werden kann. */
  onStep: (step: 'remove' | 'move') => void = () => undefined,
): Promise<void> {
  if (
    desired.length < 1 ||
    new Set(desired).size !== desired.length ||
    desired.some((url) => !current.includes(url))
  )
    throw invalid();
  let expected = [...current];
  await waitForGrid(page, expected);
  // Von hinten löschen, damit die Positionen der übrigen Fotos bis zum Klick stimmen.
  onStep('remove');
  for (let index = expected.length - 1; index >= 0; index--) {
    if (desired.includes(expected[index]!)) continue;
    await check();
    const remove = page.locator(
      `${vintedListingFormSelector} [data-testid="media-select-grid-delete-button-${index}"]`,
    );
    if ((await remove.count()) !== 1 || !(await remove.isEnabled())) throw invalid();
    await remove.click({ timeout: 5_000 });
    expected = expected.filter((_, position) => position !== index);
    await waitForGrid(page, expected);
  }
  onStep('move');
  for (let target = 0; target < desired.length; target++) {
    const from = expected.indexOf(desired[target]!);
    if (from === target) continue;
    if (from < target) throw invalid();
    await check();
    expected = await movePhotoForward(page, expected, from, target);
  }
  if (!sameVintedListingPhotos(expected, desired)) throw invalid();
  await check();
  await waitForGrid(page, desired);
}
