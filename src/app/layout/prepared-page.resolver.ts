import { inject } from '@angular/core';
import { Router, type ResolveFn, type Routes } from '@angular/router';
import { PagePreloadService, type PreparedPage } from './page-preload.service';

/** Beim Wechsel bleibt solange die bisherige Seite sichtbar und bedienbar. */
const NAVIGATION_LIMIT_MS = 700;
/** Beim Start der App steht solange der Startbildschirm. */
const START_LIMIT_MS = 1_500;

/** Öffnet die Seite erst, wenn ihre Werte und Bilder bereitliegen, höchstens bis zur Frist. */
function preparePage(page: PreparedPage): ResolveFn<boolean> {
  return async () => {
    const starting = !inject(Router).navigated;
    await inject(PagePreloadService).prepare(page, starting ? START_LIMIT_MS : NAVIGATION_LIMIT_MS);
    return true;
  };
}

/** Für die `resolve`-Angabe einer Route. */
export function preparedPage(page: PreparedPage): Routes[number]['resolve'] {
  return { prepared: preparePage(page) };
}
