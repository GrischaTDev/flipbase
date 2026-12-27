/** Verkleinerte Fotos auf diesem Gerät. Originale liegen ausschließlich im Speicher des Servers. */
const CACHE_NAME = 'flipbase-image-previews';
const SAVED_AT = 'x-flipbase-saved-at';
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1200;

/** Steigt mit jedem Löschen, damit eine noch laufende Speicherung danach nichts zurücklässt. */
let generation = 0;

/** Die Person gehört zum Schlüssel: Eine andere Anmeldung findet die Bilder nicht. */
export function storedImagePreviewKey(
  userId: string,
  bucket: string,
  path: string,
  size: string,
): string {
  return `/__image-previews/${[userId, bucket, path, size].map(encodeURIComponent).join('/')}`;
}

export async function readStoredImagePreview(key: string): Promise<Blob | null> {
  try {
    const cache = await openCache();
    const stored = await cache?.match(key);
    if (!cache || !stored) return null;
    const age = Date.now() - Number(stored.headers.get(SAVED_AT));
    if (age >= 0 && age <= MAX_AGE) return await stored.blob();
    await cache.delete(key);
  } catch {
    // Ohne lesbaren Gerätespeicher kommt das Bild vom Server.
  }
  return null;
}

export async function storeImagePreview(key: string, image: Blob): Promise<void> {
  const started = generation;
  try {
    const cache = await openCache();
    if (!cache || started !== generation) return;
    await cache.put(
      key,
      new Response(image, {
        headers: { 'content-type': image.type, [SAVED_AT]: String(Date.now()) },
      }),
    );
    if (started !== generation) await caches.delete(CACHE_NAME);
  } catch {
    // Ein voller oder gesperrter Gerätespeicher verhindert die Anzeige nicht.
  }
}

export async function removeStoredImagePreviews(keys: readonly string[]): Promise<void> {
  try {
    const cache = await openCache();
    await Promise.all(keys.map((key) => cache?.delete(key)));
  } catch {
    // Nicht gelöschte Bilder laufen nach der Höchstdauer ab.
  }
}

/** Entfernt die ältesten Bilder oberhalb der Höchstzahl. */
export async function pruneStoredImagePreviews(): Promise<void> {
  try {
    const cache = await openCache();
    const keys = (await cache?.keys()) ?? [];
    await Promise.all(
      keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((key) => cache?.delete(key)),
    );
  } catch {
    // Der nächste Start versucht es erneut.
  }
}

export async function clearStoredImagePreviews(): Promise<void> {
  generation++;
  try {
    if (typeof caches !== 'undefined') await caches.delete(CACHE_NAME);
  } catch {
    // Ohne Gerätespeicher gibt es nichts zu löschen.
  }
}

async function openCache(): Promise<Cache | null> {
  return typeof caches === 'undefined' ? null : caches.open(CACHE_NAME);
}
