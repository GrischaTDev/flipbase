/** Eintrag der Flipbase-Erweiterung im Chrome Web Store; auch Edge und Brave installieren von dort. */
export const BROWSER_EXTENSION_STORE_URL =
  'https://chromewebstore.google.com/detail/fagliobkefmlpnlijmlmfajooiiidelb';

/** Nur Chromium-Browser am Computer können die Erweiterung installieren. */
export function canInstallBrowserExtension(userAgent: string): boolean {
  return /Chrom(?:e|ium)\/\d/.test(userAgent) && !/Mobile|Android/.test(userAgent);
}
