import '@angular/compiler';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../core/services/supabase.service';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { PwaService } from '../../core/services/pwa.service';
import { VintedInboxUnreadCountStore } from '../../features/marketplaces/services/vinted-inbox-unread-count.store';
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

  it('zeigt dem Steuerberater nur Steuer, Auswertung und Einstellungen', async () => {
    const { element } = await renderAt('/dashboard', false, 'accountant');
    const links = Array.from(element.querySelectorAll<HTMLAnchorElement>('a[href]')).map((link) =>
      link.getAttribute('href'),
    );
    expect(links).toEqual(['/dashboard', '/accounting', '/analytics', '/settings']);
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
      'Kundenverwaltung',
      'Partner & Rabatte',
      'Community & Support',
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
      ],
      [
        'Kunden & Vertrieb',
        '/admin/users',
        '/admin/partners',
        '/admin/community',
        '/admin/privacy',
      ],
      ['Team & Rechte', '/admin/team/members', '/admin/team/roles', '/admin/team/log'],
      ['Anwendung', '/admin/vinted-catalog', '/admin/system-prompts', '/tools/brand-labels/admin'],
    ]);
    expect(links[0].getAttribute('href')).toBe('/admin/overview');
    expect(element.querySelector('a[href="/dashboard"]')?.textContent).toContain(
      'Zurück zu Flipbase',
    );
    expect(element.querySelector('a[href="/purchases"]')).toBeNull();
    expect(element.querySelector('a[href="/admin"]')).toBeNull();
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

  it('klappt unter Systemprompts je Prompt einen Unterpunkt auf', async () => {
    const { element } = await renderAt('/admin/system-prompts/listing-optimize');
    const children = Array.from(
      element.querySelectorAll<HTMLAnchorElement>(
        '[data-admin-navigation] [data-sub-navigation] a',
      ),
    );
    expect(children.map((link) => link.textContent?.trim())).toEqual([
      'Inserat-Grundregeln',
      'Inserat vervollständigen',
      'Inserat optimieren',
      'Artikel freistellen',
      'Hintergrund erzeugen',
      'Hintergrund nach Titelbild',
      'Hintergrund ersetzen',
      'Anprobe',
    ]);
    expect(children[2].getAttribute('href')).toBe('/admin/system-prompts/listing-optimize');
    expect(children[2].getAttribute('aria-current')).toBe('page');
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(
      element
        .querySelector('[data-admin-navigation] a[href="/admin/system"]')
        ?.getAttribute('aria-current'),
    ).toBeNull();
  });

  it('klappt unter Systemzustand die Fehlerprotokolle je Bereich auf', async () => {
    const { element } = await renderAt('/admin/system/push');
    const children = Array.from(
      element.querySelectorAll<HTMLAnchorElement>(
        '[data-admin-navigation] [data-sub-navigation] a',
      ),
    );
    expect(children.map((link) => link.textContent?.trim())).toEqual([
      'Übersicht',
      'Alle Meldungen',
      'Vinted-Abrufe',
      'Vinted-Aktionen',
      'Kleinanzeigen',
      'Push',
      'Feed-Bot',
      'Flipbase',
    ]);
    expect(children.map((link) => link.getAttribute('href'))[5]).toBe('/admin/system/push');
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(children[5].getAttribute('aria-current')).toBe('page');
    expect(
      element
        .querySelector('[data-admin-navigation] a[href="/admin/system"]')
        ?.getAttribute('aria-current'),
    ).toBeNull();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);

    TestBed.resetTestingModule();
    const other = await renderAt('/admin/users');
    expect(other.element.querySelector('[data-admin-navigation] [data-sub-navigation]')).toBeNull();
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

  it('zeigt das groessere Logo ohne Trennlinie und OS-Zusatz', async () => {
    const { element } = await renderAt('/dashboard');
    const brandHeader = element.querySelector('aside > div');
    const logo = brandHeader?.querySelector('img');

    expect(brandHeader?.classList).not.toContain('border-b');
    expect(logo?.getAttribute('width')).toBe('36');
    expect(brandHeader?.textContent).toContain('Flipbase');
    expect(brandHeader?.textContent).not.toContain('OS');
  });

  it('ordnet Ideen und danach Einstellungen und Administration am unteren Rand an', async () => {
    const { element } = await renderAt('/dashboard');
    const navigation = element.querySelector('nav')!;
    const lower = navigation.querySelector('[data-sidebar-lower]')!;
    const divider = lower.querySelector('[data-sidebar-divider]')!;
    const ideas = lower.querySelector('[aria-controls="sidebar-ideas"]')!;
    const settings = divider.querySelector('a[href="/settings"]')!;
    const admin = divider.querySelector('a[href="/admin"]')!;

    expect(navigation.lastElementChild).toBe(lower);
    expect(lower.classList).toContain('mt-auto');
    expect(ideas.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(settings.compareDocumentPosition(admin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(element.textContent).not.toContain('Flipbase Core');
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
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Feed', 'Favoriten']);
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

  it('blendet deaktivierte Marktplätze dynamisch aus der Navigation aus', async () => {
    const { element, fixture } = await renderAt('/dashboard');
    const settings = TestBed.inject(MarketplaceSettingsService);
    await settings.load('user', 'workspace');
    await settings.setMarketplaceEnabled('ebay', false);
    await settings.setMarketplaceEnabled('kleinanzeigen', false);
    fixture.detectChanges();

    expect(element.querySelector('a[href="/marketplaces/ebay"]')).toBeNull();
    expect(element.querySelector('a[href="/marketplaces/kleinanzeigen"]')).toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted"]')).not.toBeNull();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();

    await settings.setMarketplaceEnabled('vinted', false);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/marketplaces/vinted"]')).toBeNull();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();

    await settings.setMarketplaceEnabled('vinted', true);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/vinted-bot"]')).toBeNull();
  });

  it('besitzt eine Pufferzone im Sidebar-Footer gegen den Browser-Link-Tooltip', async () => {
    const { element } = await renderAt('/dashboard');
    const divider = element.querySelector('[data-sidebar-divider]');
    expect(divider?.classList.contains('pb-2')).toBe(true);
  });

  it('zeigt Nicht-Betreibern weder Administration noch Admin-Menü', async () => {
    const { element, adminLink, subLinks } = await renderAt('/admin/partners', false);

    expect(adminLink).toBeNull();
    expect(subLinks).toEqual([]);
    expect(element.querySelector('[data-admin-navigation]')).toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted"]')).not.toBeNull();
    expect(element.querySelector('a[href="/marketplaces/ebay"]')?.textContent).toContain('eBay');
  });

  it('zeigt Vinted ohne Admin-Kennzeichnung', async () => {
    const { element } = await renderAt('/dashboard');
    const vintedLink = element.querySelector('a[href="/marketplaces/vinted"]');
    expect(vintedLink).not.toBeNull();
    expect(vintedLink?.querySelector('app-badge')).toBeNull();
  });

  it('rendert eigene Plattform-Logos für die Marktplätze in der Sidebar', async () => {
    const { element } = await renderAt('/dashboard');
    const vintedImg = element.querySelector('a[href="/marketplaces/vinted"] img');
    const ebayImg = element.querySelector('a[href="/marketplaces/ebay"] img');
    const kleinanzeigenImg = element.querySelector('a[href="/marketplaces/kleinanzeigen"] img');

    expect(vintedImg?.getAttribute('src')).toContain('vinted.svg');
    expect(ebayImg?.getAttribute('src')).toContain('ebay.svg');
    expect(kleinanzeigenImg?.getAttribute('src')).toContain('kleinanzeigen.svg');
    for (const platform of ['vinted', 'ebay', 'kleinanzeigen']) {
      TestBed.resetTestingModule();
      const context = await renderAt(`/marketplaces/${platform}`);
      const heading = context.element.querySelector('nav > p');
      expect(heading?.querySelector('img')?.getAttribute('src')).toContain(`${platform}.svg`);
      expect(heading?.querySelectorAll('img')).toHaveLength(1);
    }
  });

  it('versieht die Administration mit einer Admin-Badge', async () => {
    const { element } = await renderAt('/dashboard');
    const adminLink = element.querySelector('a[href="/admin"]');
    expect(adminLink?.querySelector('app-badge')?.textContent?.trim()).toBe('Admin');
  });
  it('ersetzt im Vinted-Bereich die Hauptnavigation und stellt sie beim Zurückwechseln wieder her', async () => {
    const { element, fixture } = await renderAt(
      '/marketplaces/vinted/messages?connectionId=account-b',
    );
    expect(element.querySelector('a[href="/dashboard"]')?.textContent).toContain(
      'Zurück zu Flipbase',
    );
    expect(
      element
        .querySelector('a[href="/marketplaces/vinted/messages"]')
        ?.getAttribute('aria-current'),
    ).toBe('page');
    expect(element.querySelector('a[href="/purchases"]')).toBeNull();
    expect(
      element.querySelector('[data-sidebar-lower] a[href="/settings"]')?.getAttribute('aria-label'),
    ).toBe('Allgemeine Einstellungen');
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
    const { element } = await renderAt('/marketplaces/vinted/listings', true, 'member');
    expect(element.querySelector('a[aria-label="Zurück zu Flipbase"]')?.getAttribute('href')).toBe(
      '/settings/notifications',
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
    'behält in %s den unteren Bereich für Inhaber ohne Betreiberrolle',
    async (platform) => {
      const { element } = await renderAt(`/marketplaces/${platform}`, false, 'owner');
      const lower = element.querySelector('[data-sidebar-lower]');
      expect(element.querySelectorAll('[data-sidebar-lower]')).toHaveLength(1);
      expect(lower?.querySelector('button[aria-controls="sidebar-ideas"]')).not.toBeNull();
      expect(
        [...(lower?.querySelectorAll('a[href="/plans"], [data-sidebar-divider] a') ?? [])].map(
          (link) => link.getAttribute('href'),
        ),
      ).toEqual(['/plans', '/master-data', '/settings']);
      expect(lower?.querySelector('a[href="/admin"]')).toBeNull();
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
  it('zeigt nicht anklickbare Vinted-Gruppen und schließt mobile Navigation beim Linkklick', async () => {
    const { element, fixture } = await renderAt('/marketplaces/vinted/favorite-messages');
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    const groups = [...element.querySelectorAll<HTMLElement>('[data-vinted-navigation-group]')];
    expect(groups.map((group) => group.querySelector('[id]')?.textContent?.trim())).toEqual([
      'Konto',
      'Automatisierungen',
      'Feed',
    ]);
    expect(groups[0]?.querySelectorAll('a')).toHaveLength(9);
    expect(groups[0]?.querySelector('a[href="/marketplaces/vinted/overview"]')).not.toBeNull();
    expect(groups[0]?.querySelector('a[href="/marketplaces/vinted/profile"]')).toBeNull();
    expect(groups[1]?.querySelectorAll('a')).toHaveLength(2);
    expect(
      groups[1]
        ?.querySelector('a[href="/marketplaces/vinted/automatic-negotiation"]')
        ?.textContent?.trim(),
    ).toBe('Verhandlung');
    for (const group of groups) {
      const label = group.querySelector('[id]');
      expect(label?.tagName).toBe('DIV');
      expect(label?.querySelector('a, button')).toBeNull();
      expect(label?.getAttribute('tabindex')).toBeNull();
    }
    const links = [
      ...element.querySelectorAll<HTMLAnchorElement>('nav a[href^="/marketplaces/vinted/"]'),
    ];
    expect(element.querySelector('a[href="/marketplaces/overview"]')).toBeNull();
    expect(element.querySelector('a[aria-label="Zurück zu Flipbase"]')).not.toBeNull();
    expect(links[0].textContent?.trim()).toBe('Konten');
    expect(links[1].textContent?.trim()).toBe('Einstellungen');
    expect(links.at(-1)?.textContent?.trim()).toBe('Favoriten');
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toHaveLength(1);
    links[1].click();
    expect(closed).toHaveBeenCalledOnce();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/marketplaces/vinted/settings');
  });
});
