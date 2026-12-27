import { inject } from '@angular/core';
import { Router, type ResolveFn, type Routes } from '@angular/router';
import { PagePreloadService, type PreparePage } from './page-preload.service';

/** Beim Wechsel bleibt solange die bisherige Seite sichtbar und bedienbar. */
const NAVIGATION_LIMIT_MS = 700;
/** Beim Start der App steht solange der Startbildschirm. */
const START_LIMIT_MS = 1_500;

interface PreparedPageOptions {
  /**
   * Für Seiten, die ihre Werte nicht zwischenspeichern, etwa Formulare. Sie warten bei jedem
   * Öffnen auf frische Werte, statt nur beim ersten Mal.
   */
  readonly everyTime?: boolean;
}

/**
 * Für die `resolve`-Angabe einer Route: Die Seite erscheint erst, wenn ihre Werte und Bilder
 * bereitliegen, höchstens bis zur Frist.
 */
export function preparedPage(
  load: () => Promise<PreparePage>,
  { everyTime = false }: PreparedPageOptions = {},
): Routes[number]['resolve'] {
  const prepared: ResolveFn<boolean> = async ({ params }, { url }) => {
    const limit = inject(Router).navigated ? NAVIGATION_LIMIT_MS : START_LIMIT_MS;
    const path = url.split(/[?#]/)[0] ?? url;
    await inject(PagePreloadService).prepare({ path, params, load, everyTime }, limit);
    return true;
  };
  return { prepared };
}
