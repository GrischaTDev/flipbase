const MAX_PRELOADED_IMAGES = 80;
/** So lange zeigt eine Ansicht für ein nicht ladbares Bild gleich den Platzhalter. */
const UNAVAILABLE_MS = 5 * 60_000;

/** Nur ein gehaltenes Bild zeichnet der Browser beim nächsten Anzeigen sofort. */
const preloaded = new Map<string, HTMLImageElement>();
const unavailableSince = new Map<string, number>();

/** Lädt ein fremdes Bild vor dem Anzeigen. Bei einem Fehler zeigt die Ansicht den Platzhalter. */
export function preloadImage(url: string | null | undefined): Promise<void> {
  if (!url || preloaded.get(url)?.complete || isImageUnavailable(url)) return Promise.resolve();
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      preloaded.set(url, image);
      const oldest = preloaded.keys().next();
      if (preloaded.size > MAX_PRELOADED_IMAGES && !oldest.done) preloaded.delete(oldest.value);
      resolve();
    };
    image.onerror = () => {
      // Ohne Internet sagt der Fehler nichts über das Bild.
      if (navigator.onLine) unavailableSince.set(url, Date.now());
      resolve();
    };
    image.src = url;
  });
}

export function isImagePreloaded(url: string): boolean {
  return preloaded.has(url);
}

export function isImageUnavailable(url: string): boolean {
  const since = unavailableSince.get(url);
  if (since === undefined) return false;
  if (Date.now() - since < UNAVAILABLE_MS) return true;
  unavailableSince.delete(url);
  return false;
}

export function clearPreloadedImages(): void {
  preloaded.clear();
  unavailableSince.clear();
}
