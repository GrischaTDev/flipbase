import { inject } from '@angular/core';
import type { ResolveFn, Routes } from '@angular/router';
import { PagePreloadService, type PreparePage } from './page-preload.service';

/**
 * Solange bleibt beim Wechsel die bisherige Seite bedienbar und beim Start der Startbildschirm
 * stehen. Das Menü markiert die neue Seite bereits, siehe `selectedPageUrl`.
 */
const PREPARATION_LIMIT_MS = 1_500;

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
    const path = url.split(/[?#]/)[0] ?? url;
    await inject(PagePreloadService).prepare(
      { path, params, load, everyTime },
      PREPARATION_LIMIT_MS,
    );
    return true;
  };
  return { prepared };
}
