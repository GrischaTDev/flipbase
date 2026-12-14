import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

let resourceIndex: Map<string, string[]> | undefined;

/**
 * Vorlagen und Stile unter src/app einmal je Testdatei mit einem einzigen
 * Verzeichnislesen einsammeln. Vorher durchsuchte jeder Test für jede Vorlage
 * den ganzen Baum; unter Last überschritt die Vorbereitung das Zeitlimit.
 */
function componentResourceIndex(): Map<string, string[]> {
  if (resourceIndex) return resourceIndex;
  const index = new Map<string, string[]>();
  for (const entry of readdirSync('src/app', { recursive: true, encoding: 'utf8' })) {
    const path = 'src/app/' + entry.replaceAll('\\', '/');
    if (!/\.(?:html|css|scss)$/u.test(path)) continue;
    const name = path.slice(path.lastIndexOf('/') + 1);
    index.set(name, [...(index.get(name) ?? []), path]);
  }
  resourceIndex = index;
  return index;
}

/** Liest eine Komponentenressource für `ɵresolveComponentResources` im JIT-Test. */
export async function readTestComponentResource(url: string): Promise<string> {
  const resourceUrl = String(url);
  if (!url || resourceUrl === 'undefined' || resourceUrl.endsWith('/undefined')) return '';
  const relativePath = resourceUrl.replace(/^(?:\.\.?\/)+/u, '');
  const name = relativePath.slice(relativePath.lastIndexOf('/') + 1);
  const matches = (componentResourceIndex().get(name) ?? []).filter((path) =>
    path.endsWith('/' + relativePath),
  );
  if (matches.length !== 1) {
    throw new Error(`Test-Ressource ${url} ist nicht eindeutig: ${matches.join(', ')}`);
  }
  return readFile(matches[0], 'utf8');
}
