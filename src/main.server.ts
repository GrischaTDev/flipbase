import { DOCUMENT, ErrorHandler, inject, provideAppInitializer } from '@angular/core';
import { bootstrapApplication, type BootstrapContext } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideServerRendering, RenderMode, withRoutes } from '@angular/ssr';
import { App } from './app/app';
import { publicContractRoutes } from './app/features/subscriptions/public-contract.routes';
import { publicPageHydration } from './app/public-page-hydration';

// Der statische Bau kennt weder private Routen noch Supabase-Sitzungen.
export default (context: BootstrapContext) =>
  bootstrapApplication(
    App,
    {
      providers: [
        // Angular protokolliert Renderfehler sonst nur und liefert unvollständiges HTML aus.
        {
          provide: ErrorHandler,
          useValue: {
            handleError(error: unknown) {
              throw error;
            },
          },
        },
        provideRouter(publicContractRoutes),
        provideServerRendering(
          withRoutes([
            ...publicContractRoutes.map(({ path }) => ({
              path,
              renderMode: RenderMode.Prerender as const,
            })),
            { path: '**', renderMode: RenderMode.Client },
          ]),
        ),
        publicPageHydration,
        provideAppInitializer(() => {
          const document = inject(DOCUMENT);
          document.documentElement.setAttribute('data-flipbase-prerender', '');
          document.querySelector('app-root')?.setAttribute('inert', '');
        }),
      ],
    },
    context,
  );
