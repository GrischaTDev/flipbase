/**
 * Dienste, an die Vinteds eigene Seite sendet. Die Formulare rufen `/api/v2` nicht auf der
 * Seitenadresse auf: Vinteds Skript lenkt diese Aufrufe im Browser auf `core.vinted.de` um.
 */
const vintedPageServices: Readonly<Record<string, string>> = {
  'https://www.vinted.de': 'www',
  'https://core.vinted.de': 'core',
  'https://api.vinted.de': 'api',
  'https://api.edge.vinted.de': 'edge',
};

/** Kurzname des Dienstes; ein noch unbekannter Vinted-Dienst heißt `other`, Fremdes ergibt `null`. */
export function vintedPageService(url: URL): string | null {
  return (
    vintedPageServices[url.origin] ??
    (url.origin === 'https://' + url.hostname && url.hostname.endsWith('.vinted.de')
      ? 'other'
      : null)
  );
}

/** Pfad eines Aufrufs von Vinteds Hauptschnittstelle, gleich über welche ihrer beiden Adressen. */
export function vintedMainApiPath(address: string): string | null {
  const url = URL.parse(address);
  if (!url || !['www', 'core'].includes(vintedPageService(url) ?? '')) return null;
  return url.pathname.startsWith('/api/v2/') ? url.pathname : null;
}
