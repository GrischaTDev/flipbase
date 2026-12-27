import type { Injector } from '@angular/core';
import { Router, convertToParamMap, type ParamMap } from '@angular/router';

/** Suchparameter der Adresse, die gerade geöffnet wird; `ActivatedRoute` kennt sie noch nicht. */
export function openingQueryParams(injector: Injector): ParamMap {
  const navigation = injector.get(Router).currentNavigation();
  return (navigation?.finalUrl ?? navigation?.extractedUrl)?.queryParamMap ?? convertToParamMap({});
}
