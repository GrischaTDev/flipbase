import {
  ApplicationConfig,
  ErrorHandler,
  LOCALE_ID,
  provideZonelessChangeDetection,
  provideAppInitializer,
  inject,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideTranslateService, TranslateLoader } from '@ngx-translate/core';
import { SyncTranslateLoader } from './core/i18n/translations';
import { AppErrorHandler } from './core/errors/app-error-handler';

import { routes } from './app.routes';
import { WebPushService } from './core/services/web-push.service';
import { WebPushRevocationStoreService } from './core/services/web-push-revocation-store.service';
import { PwaService } from './core/services/pwa.service';
import { AppErrorReportService } from './core/services/app-error-report.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideAppInitializer(() => {
      inject(PwaService);
      const store = inject(WebPushRevocationStoreService);
      try {
        if (store.listBindings().length) inject(WebPushService);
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
        useClass: SyncTranslateLoader,
      },
    }),
  ],
};
