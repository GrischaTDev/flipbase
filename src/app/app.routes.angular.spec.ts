import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Routes } from '@angular/router';
import { routes } from './app.routes';
import { PlatformFeatureSwitchService } from './core/services/platform-feature-switch.service';
import { MARKETPLACES_ROUTES } from './features/marketplaces/marketplaces.routes';
import { unsavedEntryGuard } from './core/guards/unsaved-entry.guard';
import { AuthService } from './core/services/auth.service';
import { WorkspaceService } from './core/services/workspace.service';
import { PagePreloadService } from './layout/page-preload.service';
import { MarketplaceApiService } from './features/marketplaces/shared/services/marketplace-api.service';

describe('Alte Bestandslinks', () => {
  it('konfiguriert alle Routen ohne Guards an Weiterleitungen', () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    try {
      expect(() => TestBed.inject(Router)).not.toThrow();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it.each(['offline', 'offline/purchases'])(
    'führt den alten %s-Link ohne lokale Parameter zu den normalen Einkäufen',
    async (path) => {
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      try {
        const route = routes.find((candidate) => candidate.path === path);
        expect(route?.pathMatch).toBe('full');
        expect(route?.loadComponent).toBeUndefined();
        expect(route?.canActivate).toBeUndefined();
        const redirect = route?.redirectTo;
        if (typeof redirect !== 'function') throw new Error('Legacy route needs a safe redirect');
        const target = await TestBed.runInInjectionContext(() =>
          redirect({ queryParams: { deviceDrafts: '1', localDraft: 'old' } } as never),
        );
        expect(TestBed.inject(Router).serializeUrl(target as never)).toBe('/purchases');
      } finally {
        TestBed.resetTestingModule();
      }
    },
  );
  const adminRoutes = routes.find((route) => route.path === '' && route.children)?.children ?? [];

  it('führt die frühere Bestandsliste zum Bestandsfilter der Artikeltabelle', () => {
    expect(adminRoutes.find((route) => route.path === 'inventory')).toMatchObject({
      pathMatch: 'full',
      redirectTo: '/catalog?view=stock',
    });
  });

  it('erhält Einzelstücklinks und führt die alte Neuanlage zum Artikeleditor', () => {
    expect(adminRoutes.find((route) => route.path === 'inventory/:id')?.loadComponent).toBeTypeOf(
      'function',
    );
    expect(adminRoutes.find((route) => route.path === 'inventory/new')?.redirectTo).toBe(
      '/catalog/new',
    );
    expect(adminRoutes.findIndex((route) => route.path === 'inventory/:id')).toBeLessThan(
      adminRoutes.findIndex((route) => route.path === 'inventory'),
    );
  });
});

describe('Verlegte Marktplatzfunktionen', () => {
  afterEach(() => TestBed.resetTestingModule());

  // Hier wird die echte Routenauswahl mit ihren Guards geprüft, ohne Fachseiten zu rendern.
  function withoutPageComponents(config: Routes): Routes {
    return config.map((route) =>
      route.redirectTo
        ? route
        : {
            ...route,
            loadComponent: undefined,
            children: withoutPageComponents(route.children ?? []),
          },
    );
  }

  const toolRoutes =
    routes
      .find((route) => route.path === '' && route.children)
      ?.children?.filter((route) =>
        [
          'deal-monitor',
          'vinted-bot',
          'vinted-bot/filters',
          'vinted-bot/favorites',
          'deal-calculator/ebay',
        ].includes(route.path ?? ''),
      ) ?? [];

  function setup(
    feedEnabled: boolean,
    options: { vintedEnabled?: boolean; ebayEnabled?: boolean; canManage?: boolean } = {},
  ) {
    const isEnabled = vi.fn(async (key: string) =>
      key === 'vinted_feed'
        ? feedEnabled
        : key === 'vinted'
          ? !!options.vintedEnabled
          : !!options.ebayEnabled,
    );
    const currentUser = signal({ id: 'user-a' });
    const currentWorkspace = signal({ id: 'workspace-a' });
    const canManage = vi.fn(async () => !!options.canManage);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          ...toolRoutes,
          { path: 'marketplaces', children: withoutPageComponents(MARKETPLACES_ROUTES) },
          { path: 'maintenance/:feature', children: [] },
          { path: 'dashboard', children: [] },
        ]),
        { provide: PlatformFeatureSwitchService, useValue: { isEnabled } },
        { provide: AuthService, useValue: { currentUser, sessionReady: Promise.resolve() } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace, ensureLoaded: async () => undefined },
        },
        { provide: MarketplaceApiService, useValue: { canManage } },
        { provide: PagePreloadService, useValue: { prepare: async () => undefined } },
      ],
    });
    return { router: TestBed.inject(Router), isEnabled, currentUser, currentWorkspace, canManage };
  }

  it.each([
    ['/deal-monitor', '/marketplaces/vinted/feed'],
    ['/vinted-bot', '/marketplaces/vinted/feed'],
    ['/vinted-bot/filters', '/marketplaces/vinted/feed'],
    ['/vinted-bot/favorites', '/marketplaces/vinted/feed/favorites'],
    ['/deal-calculator/ebay', '/marketplaces/ebay/fee-calculator'],
  ])('erhält bei %s Parameter und Fragment am neuen Ziel', async (source, target) => {
    const { router } = setup(true);
    try {
      await router.navigateByUrl(`${source}?sort=asc#list`);
      expect(router.url).toBe(`${target}?sort=asc#list`);
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it.each(['/marketplaces/vinted/feed', '/marketplaces/vinted/feed/favorites'])(
    'öffnet %s weiterhin ohne Vinted-Kontoverwaltungsrechte',
    async (path) => {
      const { router, isEnabled } = setup(true);
      try {
        await router.navigateByUrl(path);
        expect(router.url).toBe(path);
        expect(isEnabled).toHaveBeenCalled();
        expect(isEnabled.mock.calls.every(([key]) => key === 'vinted_feed')).toBe(true);
      } finally {
        TestBed.resetTestingModule();
      }
    },
  );

  it.each(['/marketplaces/vinted/feed', '/marketplaces/vinted/feed/favorites'])(
    'erhält die Feed-Wartungssperre für %s',
    async (path) => {
      const { router } = setup(false);
      try {
        await router.navigateByUrl(path);
        expect(router.url).toBe('/maintenance/vinted_feed');
      } finally {
        TestBed.resetTestingModule();
      }
    },
  );

  it('erhält den Schutz vor dem Verlassen ungespeicherter Feed-Änderungen', () => {
    expect(
      MARKETPLACES_ROUTES.find((route) => route.path === 'vinted/feed')?.children?.find(
        (route) => route.path === '',
      )?.canDeactivate,
    ).toContain(unsavedEntryGuard);
  });

  it('öffnet den Gebührenrechner auch bei abgeschalteter eBay-Integration', async () => {
    const { router, isEnabled } = setup(false);
    try {
      await router.navigateByUrl('/marketplaces/ebay/fee-calculator');
      expect(router.url).toBe('/marketplaces/ebay/fee-calculator');
      expect(isEnabled).not.toHaveBeenCalled();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it.each([
    [true, true, '/marketplaces/vinted/accounts'],
    [true, false, '/marketplaces/vinted/feed'],
    [false, true, '/marketplaces/vinted/feed'],
  ] as const)(
    'erhält den Vinted-Menüeinstieg bei Integration=%s und Kontorecht=%s',
    async (vintedEnabled, canManage, target) => {
      const { router } = setup(true, { vintedEnabled, canManage });
      await router.navigateByUrl('/marketplaces/vinted?connectionId=account-a#overview');
      expect(router.url).toBe(`${target}?connectionId=account-a#overview`);
    },
  );

  it('übernimmt beim Menüeinstieg keine Verwaltungsberechtigung eines vorherigen Workspace', async () => {
    const { router, currentWorkspace, canManage } = setup(true, {
      vintedEnabled: true,
      canManage: true,
    });
    canManage.mockImplementationOnce(async () => {
      currentWorkspace.set({ id: 'workspace-b' });
      return true;
    });
    await router.navigateByUrl('/marketplaces/vinted');
    expect(router.url).toBe('/marketplaces/vinted/feed');
  });

  it('schützt die Vinted-Kontoseiten weiterhin vor Nutzern ohne Verwaltungsrecht', async () => {
    const { router } = setup(true, { vintedEnabled: true, canManage: false });
    await router.navigateByUrl('/marketplaces/vinted/accounts');
    expect(router.url).toBe('/dashboard');
  });

  it.each([
    [true, '/marketplaces/ebay/listings'],
    [false, '/marketplaces/ebay/fee-calculator'],
  ] as const)('erhält den eBay-Menüeinstieg bei Integration=%s', async (ebayEnabled, target) => {
    const { router } = setup(true, { ebayEnabled });
    await router.navigateByUrl('/marketplaces/ebay?source=menu');
    expect(router.url).toBe(`${target}?source=menu`);
  });

  it('schützt die eigentliche eBay-Integration weiterhin mit dem Wartungsschalter', async () => {
    const { router } = setup(true, { ebayEnabled: false });
    await router.navigateByUrl('/marketplaces/ebay/listings');
    expect(router.url).toBe('/maintenance/ebay');
  });
});
