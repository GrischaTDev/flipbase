const MAX_PRELOADED_IMAGES = 80;

/** Nur ein gehaltenes Bild zeichnet der Browser beim nächsten Anzeigen sofort. */
const preloaded = new Map<string, HTMLImageElement>();

/** Lädt ein fremdes Bild vor dem Anzeigen. Ein Fehler zeigt sich erst in der Ansicht. */
export function preloadImage(url: string | null | undefined): Promise<void> {
  if (!url || preloaded.get(url)?.complete) return Promise.resolve();
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      preloaded.set(url, image);
      const oldest = preloaded.keys().next();
      if (preloaded.size > MAX_PRELOADED_IMAGES && !oldest.done) preloaded.delete(oldest.value);
      resolve();
    };
    image.onerror = () => resolve();
    image.src = url;
  });
}

export function isImagePreloaded(url: string): boolean {
  return preloaded.has(url);
}

export function clearPreloadedImages(): void {
  preloaded.clear();
}
