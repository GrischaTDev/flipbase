import { CommunityApiService } from '../../features/community/community-api.service';
import '@angular/compiler';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SETTINGS_GROUPS, settingsSectionMenu } from '../../core/config/settings-navigation';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { PwaService } from '../../core/services/pwa.service';
import { VintedInboxUnreadCountStore } from '../../features/marketplaces/vinted/messages/services/vinted-inbox-unread-count.store';
import { SidebarComponent } from './sidebar.component';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { WorkspaceRole } from '../../core/models/flipbase.models';

class TestPageComponent {}
Component({ selector: 'app-test-page', template: '' })(TestPageComponent);

// Dieselben Pfade wie platform-admin.routes.ts; die Seiten sind Platzhalter,
// weil hier nur die Navigation geprueft wird.
const routes: Routes = [
  { path: 'dashboard', component: TestPageComponent },
  { path: 'catalog', component: TestPageComponent },
  { path: 'marketplaces/overview', component: TestPageComponent },
  { path: 'marketplaces/vinted', component: TestPageComponent },
  { path: 'marketplaces/vinted/feed/favorites', component: TestPageComponent },
  { path: 'marketplaces/vinted/:section', component: TestPageComponent },
  { path: 'marketplaces/ebay', component: TestPageComponent },
  { path: 'marketplaces/ebay/:section', component: TestPageComponent },
  { path: 'marketplaces/ebay/listings/:listingId/edit', component: TestPageComponent },
  { path: 'marketplaces/kleinanzeigen', component: TestPageComponent },
  { path: 'tools/brand-labels', component: TestPageComponent },
  { path: 'tools/brand-labels/sizes', component: TestPageComponent },
  { path: 'deal-calculator', component: TestPageComponent },
  { path: 'deal-calculator/ebay', component: TestPageComponent },
  { path: 'vinted-bot', component: TestPageComponent },
  { path: 'vinted-bot/filters', component: TestPageComponent },
  { path: 'vinted-bot/favorites', component: TestPageComponent },
  {
    path: 'admin',
    children: [
      { path: '', redirectTo: 'overview', pathMatch: 'full' },
      { path: 'overview', component: TestPageComponent },
      { path: 'system', component: TestPageComponent },
      { path: 'system/:area', component: TestPageComponent },
      { path: 'system-prompts/:prompt', component: TestPageComponent },
      { path: 'partners', component: TestPageComponent },
      { path: 'community/:area', component: TestPageComponent },
      { path: 'privacy', component: TestPageComponent },
      { path: 'privacy/:section', component: TestPageComponent },
      { path: 'users', component: TestPageComponent },
      { path: 'users/:userId', component: TestPageComponent },
    ],
  },
];

describe('SidebarComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      { type: SidebarComponent, path: 'src/app/layout/sidebar/sidebar.component.ts' },
    ]);
  });

  afterAll(() => restoreBindings?.());
  afterEach(() => {
    TestBed.resetTestingModule();
    vintedInboxUnread.set(0);
  });

  const vintedInboxUnread = signal(0);

  async function renderAt(url: string, operator = true, role: WorkspaceRole | null = null) {
    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [
        provideRouter(routes),
        { provide: CommunityApiService, useValue: { unreadDirectCount: signal(0) } },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: () => {
                const query = {
                  select: () => query,
                  eq: () => query,
                  maybeSingle: async () => ({
                    data: { vinted: true, ebay: true, kleinanzeigen: true },
                    error: null,
                  }),
                };
                return query;
              },
              rpc: async (
                _name: string,
                p: { p_vinted: boolean; p_ebay: boolean; p_kleinanzeigen: boolean },
              ) => ({
                data: { vinted: p.p_vinted, ebay: p.p_ebay, kleinanzeigen: p.p_kleinanzeigen },
                error: null,
              }),
            },
          },
        },
        provideTranslateService({ lang: 'de' }),
        {
          provide: PlatformOperatorService,
          useValue: { operator: signal(operator), isOperator: vi.fn(async () => operator) },
        },
        {
          provide: VintedInboxUnreadCountStore,
          useValue: { count: vintedInboxUnread },
        },
        {
          provide: PwaService,
          useValue: {
            showInstallationOffer: signal(false),
            isInstallable: signal(false),
            installationHelp: signal('Nutze das Browser-Menü.'),
            promptInstall: vi.fn(),
          },
        },
        {
          provide: WorkspaceService,
          useFactory: () =>
            Object.assign(new WorkspaceService(), {
              currentRole: signal(role),
              permissions: signal(['vinted']),
            }),
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SidebarComponent);
    fixture.detectChanges();
    await TestBed.inject(Router).navigateByUrl(url);
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      element,
      adminLink: element.querySelector<HTMLAnchorElement>('a[href="/admin"]'),
      subLinks: Array.from(element.querySelectorAll<HTMLAnchorElement>('[data-sub-navigation] a')),
    };
  }

  it('zeigt dem Steuerberater Steuer, Auswertung, Support und Einstellungen', async () => {
    const { element, fixture } = await renderAt('/dashboard', false, 'accountant');
    expect(fixture.componentInstance.results().map((x) => x.path)).toEqual([
      '/accounting',
      '/analytics',
      '/settings/account',
      '/settings/app',
      '/settings/notifications',
      '/settings/ai-connections',
      '/settings/data',
      '/settings/legal',
      '/support/chat',
      '/support/feedback',
      '/support/tickets',
      '/settings',
    ]);
    const links = Array.from(element.querySelectorAll<HTMLAnchorElement>('a[href]')).map((link) =>
      link.getAttribute('href'),
    );
    expect(links).toEqual([
      '/accounting',
      '/support/chat',
      '/support/tickets',
      '/settings',
      '/accounting',
      '/analytics',
    ]);
    expect(element.querySelector('[data-area=marketplaces]')).toBeNull();
  });

  it('ersetzt im Admin-Bereich die Hauptnavigation durch das Admin-Menü', async () => {
    const { element, fixture } = await renderAt('/admin/partners');
    const links = Array.from(
      element.querySelectorAll<HTMLAnchorElement>('[data-admin-navigation] a'),
    );

    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Übersicht',
      'Systemzustand',
      'Schnittstellen',
      'Vinted-Abrufe',
      'Server-Speicher',
      'Proxy-IPs',
      'Kundenverwaltung',
      'Partner & Rabatte',
      'Community & Support',
      'Support-FAQ',
      'Datenschutz',
      'Mitglieder',
      'Rollen',
      'Protokoll',
      'Vinted-Katalog',
      'Systemprompts',
      'Referenzbibliothek',
    ]);
    const groups = element.querySelectorAll('[data-admin-navigation] [role="group"]');
    expect(
      Array.from(groups, (group) => [
        group.querySelector('h2')?.textContent?.trim(),
        ...Array.from(group.querySelectorAll('a'), (link) => link.getAttribute('href')),
      ]),
    ).toEqual([
      [
        'Server & System',
        '/admin/system',
        '/admin/interfaces',
        '/admin/vinted-requests',
        '/admin/server-storage',
        '/admin/proxy-ips',
      ],
      [
        'Kunden & Vertrieb',
        '/admin/users',
        '/admin/partners',
        '/admin/community',
        '/admin/faq',
        '/admin/privacy',
      ],
      ['Team & Rechte', '/admin/team/members', '/admin/team/roles', '/admin/team/log'],
      ['Anwendung', '/admin/vinted-catalog', '/admin/system-prompts', '/tools/brand-labels/admin'],
    ]);
    expect(links[0].getAttribute('href')).toBe('/admin/overview');
    expect(element.querySelector('a[href="/dashboard"]')?.getAttribute('aria-label')).toBe(
      'Zurück zu Flipbase',
    );
    expect(element.querySelector('a[href="/purchases"]')).toBeNull();
    expect(element.querySelector('[data-area=admin]')?.getAttribute('aria-current')).toBe('true');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);

    await TestBed.inject(Router).navigateByUrl('/dashboard');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelector('[data-admin-navigation]')).toBeNull();
    expect(element.querySelector('a[href="/purchases"]')).not.toBeNull();
  });

  // Beide Richtungen, damit der Test nicht gruen bliebe, wenn aria-current
  // fest auf einem Punkt stuende.
  it('zeichnet nur den aktiven Admin-Punkt als aktuelle Seite aus', async () => {
    const current = (element: HTMLElement) =>
      Array.from(
        element.querySelectorAll('[data-admin-navigation] a[aria-current="page"]'),
        (link) => link.getAttribute('href'),
      );
    const partners = await renderAt('/admin/partners');
    expect(current(partners.element)).toEqual(['/admin/partners']);
    expect(partners.element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);

    TestBed.resetTestingModule();
    const userDetails = await renderAt('/admin/users/example');
    expect(current(userDetails.element)).toEqual(['/admin/users']);
    expect(userDetails.element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    TestBed.resetTestingModule();
    const support = await renderAt('/admin/community/reports');
    const active = support.element.querySelectorAll(
      '[data-admin-navigation] a[aria-current="page"]',
    );
    expect(Array.from(active, (link) => link.getAttribute('href'))).toEqual(['/admin/community']);
    TestBed.resetTestingModule();
    const privacy = await renderAt('/admin/privacy/monitor');
    const highlighted = privacy.element.querySelectorAll(
      '[data-admin-navigation] a[aria-current="page"]',
    );
    expect(Array.from(highlighted, (link) => link.getAttribute('href'))).toEqual([
      '/admin/privacy',
    ]);
  });

  it.each([
    ['/admin/system/push', '/admin/system'],
    ['/admin/system-prompts/listing-optimize', '/admin/system-prompts'],
  ])('markiert bei %s nur die übergeordnete Seite in der Leiste', async (url, parent) => {
    const { element, fixture } = await renderAt(url);
    expect(
      element.querySelector('[data-admin-navigation] a[aria-current="page"]')?.getAttribute('href'),
    ).toBe(parent);
    expect(element.querySelector('[data-sub-navigation]')).toBeNull();
    expect(fixture.componentInstance.results().some((item) => item.path === url)).toBe(true);
  });

  it('behält den Deal-Rechner unter Tools und entfernt die verlegten Hauptlinks', async () => {
    const { element } = await renderAt('/dashboard');

    expect(element.querySelector('a[href="/deal-calculator"]')).not.toBeNull();
    expect(element.querySelector('a[href="/deal-calculator/ebay"]')).toBeNull();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();
    expect(element.querySelector('a[href="/deal-monitor"]')).toBeNull();
  });

  it('verlinkt das Flipbase-Logo mit dem Dashboard', async () => {
    const { element } = await renderAt('/catalog');
    const brandLink = element.querySelector<HTMLAnchorElement>(
      'a[aria-label="Flipbase – Zur Übersicht"]',
    );

    expect(brandLink?.getAttribute('href')).toBe('/dashboard');
    expect(brandLink?.textContent).toContain('Flipbase');
  });

  it('hält die Bereichswechsel auch bei eingeklapptem Seitenmenü bereit', async () => {
    const { element, fixture } = await renderAt('/dashboard');
    fixture.componentInstance.setCollapsed(true);
    fixture.detectChanges();
    expect(
      Array.from(element.querySelectorAll('aside.collapsed [data-area]'), (el) =>
        el.getAttribute('data-area'),
      ),
    ).toEqual([
      'home',
      'vinted',
      'ebay',
      'kleinanzeigen',
      'shop',
      'community',
      'support',
      'settings',
      'admin',
    ]);
    expect(element.querySelector('.reopen')).not.toBeNull();
    expect(element.querySelector('.brand-mark')).not.toBeNull();
  });

  it('klappt die Unterpunkte ausserhalb der Administration zu', async () => {
    const { adminLink, subLinks } = await renderAt('/dashboard');

    expect(adminLink).not.toBeNull();
    expect(adminLink?.classList.contains('font-semibold')).toBe(false);
    expect(subLinks).toEqual([]);
  });

  it('klappt die Unterpunkte für Marken & Größen auf und hebt die aktive Seite hervor', async () => {
    const { element, subLinks } = await renderAt('/tools/brand-labels/sizes', false);

    expect(subLinks.map((link) => link.textContent?.trim())).toEqual([
      'Labels vergleichen',
      'Größen nachschlagen',
    ]);
    expect(subLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/tools/brand-labels',
      '/tools/brand-labels/sizes',
    ]);
    expect(subLinks.map((link) => link.getAttribute('aria-current'))).toEqual([null, 'page']);
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('führt Feed und Favoriten im Vinted-Menü und schließt es auf Mobil nach dem Wechsel', async () => {
    const { element, fixture } = await renderAt('/marketplaces/vinted/feed/favorites', false);
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    const links = Array.from(
      element.querySelectorAll<HTMLAnchorElement>('[data-vinted-navigation-group="feed"] a'),
    );
    expect(element.querySelector('[data-navigation-group="tools"]')).toBeNull();
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Live-Feeds', 'Favoriten']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/marketplaces/vinted/feed',
      '/marketplaces/vinted/feed/favorites',
    ]);
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([null, 'page']);
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    links[0].click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(closed).toHaveBeenCalledOnce();
    expect(TestBed.inject(Router).url).toBe('/marketplaces/vinted/feed');
    expect(links[0].getAttribute('aria-current')).toBe('page');
    expect(links[1].getAttribute('aria-current')).toBeNull();
  });

  it('markiert Inserate nur in der Warenwirtschaft', async () => {
    const { element, fixture } = await renderAt('/marketplaces/overview', false);
    expect(element.querySelector('[data-area=marketplaces]')).toBeNull();
    expect(element.querySelector('[data-area=home]')?.getAttribute('aria-current')).toBe('true');
    const active = element.querySelectorAll('.menu [aria-current=page]');
    expect(active).toHaveLength(1);
    expect(active[0].getAttribute('href')).toBe('/marketplaces/overview');
    expect(element.querySelector('#sidebar-finances')).not.toBeNull();
    expect(active[0].closest('#sidebar-merchandise')).not.toBeNull();
    expect(active[0].textContent?.trim()).toBe('Inserate');
    expect(element.querySelectorAll('.menu a[href="/marketplaces/overview"]')).toHaveLength(1);
    expect(element.querySelector('#sidebar-connections')).toBeNull();
    expect(
      fixture.componentInstance.results().filter((item) => item.path === '/marketplaces/overview'),
    ).toHaveLength(1);
  });

  it('blendet deaktivierte Marktplätze dynamisch aus der Navigation aus', async () => {
    const { element, fixture } = await renderAt('/dashboard');
    const settings = TestBed.inject(MarketplaceSettingsService);
    await settings.load('user', 'workspace');
    await settings.setMarketplaceEnabled('ebay', false);
    await settings.setMarketplaceEnabled('kleinanzeigen', false);
    fixture.detectChanges();

    expect(element.querySelector('a[href="/marketplaces/ebay"]')).toBeNull();
    expect(element.querySelector('a[href="/marketplaces/kleinanzeigen"]')).toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted/overview"]')).not.toBeNull();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();

    await settings.setMarketplaceEnabled('vinted', false);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/marketplaces/vinted/overview"]')).toBeNull();
    expect(element.querySelector('.menu a[href="/marketplaces/overview"]')).not.toBeNull();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();

    await settings.setMarketplaceEnabled('vinted', true);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();
  });

  it('durchsucht nur sichtbare Bereiche und springt per Tastatur zur Seite', async () => {
    const { fixture, element } = await renderAt('/dashboard', false);
    const menu = fixture.componentInstance;
    expect(menu.results().some((item) => item.path.startsWith('/admin'))).toBe(false);
    menu.openSearch();
    menu.query.set('vinted versandscheine');
    fixture.detectChanges();
    expect(element.querySelectorAll('[role=option]')).toHaveLength(1);
    menu.searchKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/marketplaces/vinted/shipping-labels');
    expect(menu.searchOpen()).toBe(false);
  });

  it('zeigt Nicht-Betreibern weder Administration noch Admin-Menü', async () => {
    const { element, adminLink, subLinks } = await renderAt('/admin/partners', false);

    expect(adminLink).toBeNull();
    expect(subLinks).toEqual([]);
    expect(element.querySelector('[data-admin-navigation]')).toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted/overview"]')).not.toBeNull();
    expect(element.querySelector('a[href="/marketplaces/ebay"]')?.textContent).toContain('eBay');
  });

  it('zeigt Vinted ohne Admin-Kennzeichnung', async () => {
    const { element } = await renderAt('/dashboard');
    const vintedLink = element.querySelector('a[href="/marketplaces/vinted/overview"]');
    expect(vintedLink).not.toBeNull();
    expect(vintedLink?.querySelector('app-badge')).toBeNull();
  });

  it('rendert eigene Plattform-Logos für die Marktplätze in der Sidebar', async () => {
    const { element } = await renderAt('/dashboard');
    expect(element.querySelectorAll('.rail .platform-mark')).toHaveLength(3);
    for (const platform of ['vinted', 'ebay', 'kleinanzeigen']) {
      TestBed.resetTestingModule();
      const context = await renderAt(`/marketplaces/${platform}`);
      const heading = context.element.querySelector('.rail [aria-current]');
      expect(heading?.getAttribute('data-area')).toBe(platform);
      expect(heading?.querySelectorAll('.platform-mark[aria-hidden=true]')).toHaveLength(1);
    }
  });

  it('beschriftet den Bereich Administration kompakt', async () => {
    const { element } = await renderAt('/dashboard');
    const adminLink = element.querySelector('a[href="/admin"]');
    expect(adminLink?.textContent?.trim()).toBe('Admin');
  });
  it('ersetzt im Vinted-Bereich die Hauptnavigation und stellt sie beim Zurückwechseln wieder her', async () => {
    const { element, fixture } = await renderAt(
      '/marketplaces/vinted/messages?connectionId=account-b',
    );
    expect(element.querySelector('a[href="/dashboard"]')?.getAttribute('aria-label')).toBe(
      'Zurück zu Flipbase',
    );
    expect(
      element
        .querySelector('a[href="/marketplaces/vinted/messages"]')
        ?.getAttribute('aria-current'),
    ).toBe('page');
    expect(element.querySelector('a[href="/purchases"]')).toBeNull();
    expect(element.querySelector('[data-area=settings]')?.getAttribute('href')).toBe('/settings');
    expect(
      element.querySelector('a[href="/marketplaces/vinted/settings"]')?.getAttribute('aria-label'),
    ).toBe('Vinted-Einstellungen');
    expect(element.querySelector('a[href="/marketplaces/vinted/manage"]')).toBeNull();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    await TestBed.inject(Router).navigateByUrl('/dashboard');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelector('a[href="/purchases"]')).not.toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted/manage"]')).toBeNull();
  });

  it('zeigt am Vinted-Postfach die Zahl ungelesener Gespräche', async () => {
    vintedInboxUnread.set(3);
    const { element, fixture } = await renderAt('/marketplaces/vinted/overview');
    const inboxLink = () =>
      element.querySelector<HTMLAnchorElement>('a[href="/marketplaces/vinted/messages"]');
    expect(inboxLink()?.querySelector('[data-vinted-inbox-unread]')?.textContent?.trim()).toBe(
      '3 ungelesen',
    );
    expect(element.querySelectorAll('[data-vinted-inbox-unread]')).toHaveLength(1);

    vintedInboxUnread.set(140);
    fixture.detectChanges();
    expect(inboxLink()?.querySelector('[data-vinted-inbox-unread]')?.textContent?.trim()).toBe(
      '99+ ungelesen',
    );

    vintedInboxUnread.set(0);
    fixture.detectChanges();
    expect(inboxLink()?.querySelector('[data-vinted-inbox-unread]')).toBeNull();
  });

  it('hat keine automatisch erkennbaren schwerwiegenden Barrieren', async () => {
    const { element } = await renderAt('/admin/partners');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });

    expect(
      result.violations.filter((violation) =>
        ['critical', 'serious'].includes(violation.impact ?? ''),
      ),
    ).toEqual([]);
  });
  it('zeigt im Mitarbeiterkonto den Verkauf ohne Konten, Tarife und Stammdaten', async () => {
    const { element, fixture } = await renderAt('/marketplaces/vinted/listings', true, 'member');
    const hits = fixture.componentInstance.results().map((x) => x.path);
    expect(hits.filter((path) => path.startsWith('/settings/'))).toEqual([
      '/settings/notifications',
    ]);
    expect(hits).not.toContain('/shop');
    expect(hits).not.toContain('/master-data');
    expect(element.querySelector('a[aria-label="Zurück zu Flipbase"]')?.getAttribute('href')).toBe(
      '/fulfillment',
    );
    for (const path of [
      '/marketplaces/vinted/listings',
      '/marketplaces/vinted/shipping-labels',
      '/marketplaces/vinted/media',
    ]) {
      expect(element.querySelector('a[href="' + path + '"]')).not.toBeNull();
    }
    for (const path of [
      '/marketplaces/vinted/accounts',
      '/marketplaces/vinted/settings',
      '/admin',
      '/plans',
      '/master-data',
    ]) {
      expect(element.querySelector('a[href="' + path + '"]')).toBeNull();
    }
  });
  it.each(['vinted', 'ebay', 'kleinanzeigen'])(
    'behält in %s den direkten Zugang zu den Einstellungen',
    async (platform) => {
      const { element, fixture } = await renderAt('/marketplaces/' + platform, false, 'owner');
      expect(element.querySelector('[data-area=master-data]')).toBeNull();
      expect(element.querySelector('[data-area=settings]')?.getAttribute('href')).toBe('/settings');
      expect(element.querySelector('[data-area=admin]')).toBeNull();
      expect(element.querySelector('a[href="/plans"]')).not.toBeNull();
      expect(fixture.componentInstance.results().map((x) => x.path)).toEqual(
        expect.arrayContaining(['/plans', '/master-data', '/settings']),
      );
    },
  );
  it('zeigt im eBay-Editor das eBay-Menü und stellt beim Verlassen Flipbase wieder her', async () => {
    const { element, fixture } = await renderAt(
      '/marketplaces/ebay/listings/123/edit?connection=a',
      false,
    );
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();
    const links = [...element.querySelectorAll<HTMLAnchorElement>('[data-ebay-navigation] a')];
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Inserate',
      'Bestellungen',
      'Postfach',
      'Statistiken',
      'Gebührenrechner',
      'Kontoverbindung',
    ]);
    expect(
      links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => link.textContent?.trim()),
    ).toEqual(['Inserate']);
    expect(element.querySelector('a[href="/purchases"]')).toBeNull();
    expect(element.querySelector('a[aria-label="Zurück zu Flipbase"]')).not.toBeNull();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    element.querySelector<HTMLAnchorElement>('a[href="/marketplaces/ebay/statistics"]')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(closed).toHaveBeenCalledOnce();
    expect(TestBed.inject(Router).url).toBe('/marketplaces/ebay/statistics');
    expect(element.querySelector('a[aria-current="page"]')?.textContent).toContain('Statistiken');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    await TestBed.inject(Router).navigateByUrl('/dashboard');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelector('[data-ebay-navigation]')).toBeNull();
    expect(element.querySelector('a[href="/purchases"]')).not.toBeNull();
  });
  it('markiert den angeklickten Bereichseintrag schon, während seine Seite noch lädt', async () => {
    const { element, fixture } = await renderAt('/dashboard', false, 'owner');
    const router = TestBed.inject(Router);
    let finish: () => void = () => undefined;
    const prepared = () => new Promise<boolean>((resolve) => (finish = () => resolve(true)));
    router.resetConfig([
      ...routes,
      { path: 'settings/account', component: TestPageComponent },
      { path: 'settings/team', component: TestPageComponent, resolve: { prepared } },
      { path: 'sales', component: TestPageComponent, resolve: { prepared } },
    ]);
    // Wie die echte Einstellungsseite: Ihr Menü kennt nur die bereits geöffnete Seite.
    const openedPage = signal('account');
    TestBed.inject(PageLayoutService).sectionMenu.set(
      settingsSectionMenu(signal(SETTINGS_GROUPS), openedPage),
    );
    await router.navigateByUrl('/settings/account');
    fixture.detectChanges();
    const marked = () =>
      Array.from(element.querySelectorAll('.menu [aria-current="page"]'), (link) =>
        link.getAttribute('href'),
      );
    expect(marked()).toEqual(['/settings/account']);

    const toTeam = router.navigateByUrl('/settings/team');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(marked()).toEqual(['/settings/team']);
    });
    expect(router.url).toBe('/settings/account');
    finish();
    await toTeam;
    openedPage.set('team');
    fixture.detectChanges();
    expect(marked()).toEqual(['/settings/team']);

    const toSales = router.navigateByUrl('/sales');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(element.querySelector('[aria-label="Einstellungsbereiche"]')).toBeNull();
    });
    expect(router.url).toBe('/settings/team');
    finish();
    await toSales;
  });

  it('zeigt den Vinted-Monitor direkt nach dem Postfach', async () => {
    const { element } = await renderAt('/marketplaces/vinted/monitor');
    const monitor = element.querySelector('a[href="/marketplaces/vinted/monitor"]');
    expect(monitor?.getAttribute('aria-current')).toBe('page');
    expect(monitor?.previousElementSibling?.getAttribute('href')).toBe(
      '/marketplaces/vinted/messages',
    );
    expect(monitor?.nextElementSibling?.getAttribute('data-vinted-navigation-group')).toBe(
      'listings',
    );
    expect(monitor?.querySelector('svg')).not.toBeNull();
  });
  it('zeigt alle Vinted-Gruppen und wechselt mobil erst beim Zielklick', async () => {
    const { element, fixture } = await renderAt('/marketplaces/vinted/favorite-messages');
    fixture.componentRef.setInput('isOpen', true);
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    fixture.detectChanges();
    const groups = Array.from(element.querySelectorAll('[data-vinted-navigation-group] h2'));
    expect(groups.map((g) => g.textContent?.trim())).toEqual([
      'Inserate',
      'Bestellungen & Versand',
      'Automatisierungen',
      'Vinted Sniper',
      'Konto',
    ]);
    expect(groups[2].querySelector('.glyph.active')).not.toBeNull();
    expect(element.querySelectorAll('.menu-group .glyph.active')).toHaveLength(1);
    expect(element.querySelectorAll('.menu-group a')).toHaveLength(15);
    expect(element.querySelector('a[href="/marketplaces/vinted/purchases"]')).not.toBeNull();
    expect(
      element.querySelector('.menu-group a svg, .menu-group button, .menu-group [hidden]'),
    ).toBeNull();
    expect(closed).not.toHaveBeenCalled();
    element.querySelector<HTMLAnchorElement>('a[href="/marketplaces/vinted/settings"]')!.click();
    expect(closed).toHaveBeenCalledOnce();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/marketplaces/vinted/settings');
  });
});
