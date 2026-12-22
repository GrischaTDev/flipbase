import {
  ApplicationConfig,
  ErrorHandler,
  LOCALE_ID,
  provideZonelessChangeDetection,
  provideAppInitializer,
  inject,
  Injector,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideTranslateService, TranslateLoader } from '@ngx-translate/core';
import { FlipbaseTranslateLoader } from './core/i18n/translations';
import { AppErrorHandler } from './core/errors/app-error-handler';

import { routes } from './app.routes';
import { WebPushRevocationStoreService } from './core/services/web-push-revocation-store.service';
import { PwaService } from './core/services/pwa.service';
import { AppErrorReportService } from './core/services/app-error-report.service';
import { publicPageHydration } from './public-page-hydration';

export const appConfig: ApplicationConfig = {
  providers: [
    ...(typeof document !== 'undefined' &&
    document.documentElement.hasAttribute('data-flipbase-prerender')
      ? [publicPageHydration]
      : []),
    provideAppInitializer(() => {
      inject(PwaService);
      const store = inject(WebPushRevocationStoreService);
      const injector = inject(Injector);
      try {
        // Der Push-Dienst wird nur für Geräte mit eingerichteten Mitteilungen nachgeladen.
        if (store.listBindings().length)
          void import('./core/services/web-push.service').then(({ WebPushService }) =>
            injector.get(WebPushService),
          );
      } catch {
        // Ohne zugänglichen Gerätespeicher bleibt der normale App-Start möglich.
      }
      inject(AppErrorReportService).start();
    }),
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding()),
    { provide: LOCALE_ID, useValue: 'de' },
    { provide: ErrorHandler, useClass: AppErrorHandler },
    provideTranslateService({
      fallbackLang: 'de',
      lang: 'de',
      loader: {
        provide: TranslateLoader,
        useClass: FlipbaseTranslateLoader,
      },
    }),
  ],
};
