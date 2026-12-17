import '@angular/compiler';
import { Component, signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TRANSLATIONS_DE } from '../../core/i18n/translations';
import { TRANSLATIONS_EN } from '../../core/i18n/translations-en';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PwaService } from '../../core/services/pwa.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { SidebarComponent } from './sidebar.component';
import { WorkspaceShopService } from '../../core/services/workspace-shop.service';

class TestPageComponent {}
Component({ selector: 'app-test-page', template: '' })(TestPageComponent);

const routes: Routes = [
  'dashboard',
  'plans',
  'catalog',
  'inventory/:id',
  'research',
  'expenses',
  'accounting',
  'tools/brand-labels/sizes',
  'deal-calculator',
  'fulfillment',
  'shop',
].map((path) => ({ path, component: TestPageComponent }));

const toggleSelector = 'button[aria-controls="sidebar-ideas"]';
const listSelector = '#sidebar-ideas';

describe('Arbeitsnavigation und Ideen in der Sidebar', () => {
  beforeAll(async () => {
    await ɵresolveComponentResources((url) =>
      readFile(
        url.includes('badge.component.')
          ? resolve('src/app/shared/components/badge', url.split('/').at(-1) ?? '')
          : url.includes('premium-effect.component.')
            ? resolve('src/app/shared/components/premium-effect', url.split('/').at(-1) ?? '')
            : url.includes('marketplace-platform-identity.component.')
              ? resolve(
                  'src/app/shared/components/marketplace-platform-identity',
                  url.split('/').at(-1) ?? '',
                )
              : new URL(url, import.meta.url),
        'utf8',
      ),
    );
  });

  afterEach(() => TestBed.resetTestingModule());

  async function renderAt(url: string, navigateBeforeCreation = false) {
    const shopActive = signal(true);
    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [
        provideRouter(routes),
        {
          provide: WorkspaceService,
          useFactory: () => Object.assign(new WorkspaceService(), { currentRole: signal('owner') }),
        },
        { provide: WorkspaceShopService, useValue: { active: shopActive } },
        provideTranslateService({ lang: 'de' }),
        {
          provide: PlatformOperatorService,
          useValue: { operator: signal(false), isOperator: vi.fn(async () => false) },
        },
        {
          provide: PwaService,
          useValue: {
            showInstallationOffer: signal(false),
            isInstallable: signal(false),
            promptInstall: vi.fn(),
          },
        },
      ],
    }).compileComponents();

    const translator = TestBed.inject(TranslateService);
    translator.setTranslation('de', TRANSLATIONS_DE);
    translator.setTranslation('en', TRANSLATIONS_EN);
    await firstValueFrom(translator.use('de'));
    const router = TestBed.inject(Router);
    if (navigateBeforeCreation) await router.navigateByUrl(url);

    const fixture = TestBed.createComponent(SidebarComponent);
    fixture.detectChanges();
    if (!navigateBeforeCreation) await router.navigateByUrl(url);
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const toggle = element.querySelector<HTMLButtonElement>(toggleSelector)!;
    const list = element.querySelector<HTMLUListElement>(listSelector)!;
    return { element, fixture, router, toggle, list, shopActive };
  }

  it('zeigt Tarife direkt unter Ideen und markiert die aktive Tarifseite', async () => {
    const { element, list, router, fixture } = await renderAt('/dashboard');
    const plans = element.querySelector<HTMLAnchorElement>('a[href="/plans"]')!;
    expect(list.nextElementSibling).toBe(plans);
    expect(plans.textContent?.trim()).toBe('Tarife entdecken');
    plans.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(router.url).toBe('/plans');
    expect(plans.getAttribute('aria-current')).toBe('page');
  });

  it('blendet Bestand beim Umschalten aus und erhält Einkäufe, Verkäufe und Ideen', async () => {
    const { element, fixture, shopActive, list } = await renderAt('/dashboard');
    shopActive.set(false);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/catalog"]')).toBeNull();
    expect(element.querySelector('a[href="/purchases"]')).not.toBeNull();
    expect(element.querySelector('a[href="/sales"]')).not.toBeNull();
    expect(list.querySelector('a[href="/shop"]')).not.toBeNull();
    shopActive.set(true);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/catalog"]')).not.toBeNull();
  });
  it('zeigt die vereinbarten Gruppen und ordnet jeden Arbeitslink zu', async () => {
    const { element } = await renderAt('/dashboard');
    const groups = Array.from(element.querySelectorAll('[data-navigation-group]'));
    const names = groups.map((group) => group.querySelector('[id]')?.textContent?.trim());
    const links = groups.map((group) => {
      return Array.from(group.querySelectorAll('a')).map((link) => link.getAttribute('href'));
    });

    expect(names).toEqual(['Warenwirtschaft', 'Marktplätze', 'Finanzen', 'Tools']);
    expect(links).toEqual([
      ['/purchases', '/sales', '/catalog'],
      [
        '/marketplaces/overview',
        '/marketplaces/vinted',
        '/marketplaces/ebay',
        '/marketplaces/kleinanzeigen',
      ],
      ['/expenses', '/accounting', '/analytics'],
      ['/tools/brand-labels', '/image-optimizer', '/deal-calculator'],
    ]);
    expect(element.textContent).not.toContain('Warenwirtschaft & Store');
    expect(element.textContent).not.toContain('Werkzeuge & Ertrag');
    expect(element.textContent).not.toContain('System & Daten');
  });

  it('ordnet Tools vor Ideen an und öffnet Finanzen und Tools unabhängig voneinander', async () => {
    const { element, fixture, router, toggle } = await renderAt('/dashboard');
    const lower = element.querySelector('[data-sidebar-lower]')!;
    const tools = lower.querySelector<HTMLButtonElement>('[aria-controls="sidebar-tools"]')!;
    const finances = element.querySelector<HTMLButtonElement>(
      '[data-sidebar-primary] [aria-controls="sidebar-finances"]',
    )!;
    expect(tools.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const button of [tools, finances]) {
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(
        element.querySelector<HTMLElement>('#' + button.getAttribute('aria-controls'))?.hidden,
      ).toBe(true);
      button.click();
      fixture.detectChanges();
    }
    expect(router.url).toBe('/dashboard');
    expect(tools.getAttribute('aria-expanded')).toBe('true');
    expect(finances.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('öffnet den aktiven Bereich beim Einstieg und respektiert Zuklappen bis zum nächsten Wechsel', async () => {
    const { element, fixture, router } = await renderAt('/expenses', true);
    const finances = element.querySelector<HTMLButtonElement>(
      '[aria-controls="sidebar-finances"]',
    )!;
    expect(finances.getAttribute('aria-expanded')).toBe('true');
    finances.click();
    fixture.detectChanges();
    expect(finances.getAttribute('aria-expanded')).toBe('false');
    await router.navigateByUrl('/accounting');
    fixture.detectChanges();
    expect(finances.getAttribute('aria-expanded')).toBe('true');
    await router.navigateByUrl('/tools/brand-labels/sizes');
    fixture.detectChanges();
    expect(element.querySelector('#sidebar-tools')?.hasAttribute('hidden')).toBe(false);
    expect(
      element.querySelector('#sidebar-tools [aria-current="page"]')?.getAttribute('href'),
    ).toBe('/tools/brand-labels/sizes');
  });

  it('haelt Ideen anfangs geschlossen und erhaelt alle drei Links samt Demo-Hinweis', async () => {
    const { element, toggle, list } = await renderAt('/dashboard');
    const paths = Array.from(list.querySelectorAll('a')).map((link) => link.getAttribute('href'));

    expect(toggle.type).toBe('button');
    expect(toggle.textContent?.trim()).toBe('Ideen');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(list.hidden).toBe(true);
    expect(paths).toEqual(['/shop', '/research', '/fulfillment']);
    expect(element.querySelector('a[href="/ideas"]')).toBeNull();
    expect(list.querySelector('a[href="/shop"]')?.textContent).toContain('Demo');
  });

  it('klappt Ideen ohne Navigation und ohne mobiles Schliessen auf und zu', async () => {
    const { fixture, router, toggle, list } = await renderAt('/dashboard');
    fixture.componentRef.setInput('isOpen', true);
    const onClose = vi.fn();
    fixture.componentInstance.closed.subscribe(onClose);

    toggle.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(list.hidden).toBe(false);
    expect(router.url).toBe('/dashboard');
    expect(onClose).not.toHaveBeenCalled();

    toggle.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(list.hidden).toBe(true);
    expect(router.url).toBe('/dashboard');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('oeffnet Ideen auch beim Einstieg vor Erstellung der Sidebar', async () => {
    const { element, toggle, list } = await renderAt('/research?query=jacke#vergleich', true);
    const research = element.querySelector('a[href="/research"]');

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(list.hidden).toBe(false);
    expect(toggle.classList.contains('font-semibold')).toBe(true);
    expect(research?.getAttribute('aria-current')).toBe('page');
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('behandelt den Deal-Rechner als Tool statt als Idee', async () => {
    const { element, fixture, router, toggle, list } = await renderAt('/dashboard');
    await router.navigateByUrl('/deal-calculator');
    await fixture.whenStable();
    fixture.detectChanges();
    const calculator = element.querySelector('a[href="/deal-calculator"]');

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(list.hidden).toBe(true);
    expect(calculator?.getAttribute('aria-current')).toBe('page');
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('respektiert manuelles Zuklappen bis zum naechsten passenden Seitenwechsel', async () => {
    const { element, fixture, router, toggle, list } = await renderAt('/research');
    toggle.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(list.hidden).toBe(true);

    await router.navigateByUrl('/fulfillment');
    await fixture.whenStable();
    fixture.detectChanges();
    const shipping = element.querySelector('a[href="/fulfillment"]');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(shipping?.getAttribute('aria-current')).toBe('page');
  });

  it('schliesst das mobile Menue erst nach Auswahl einer Ideen-Seite', async () => {
    const { element, fixture, router, toggle } = await renderAt('/dashboard');
    fixture.componentRef.setInput('isOpen', true);
    const onClose = vi.fn();
    fixture.componentInstance.closed.subscribe(onClose);
    toggle.click();
    await fixture.whenStable();
    fixture.detectChanges();
    element.querySelector<HTMLAnchorElement>('#sidebar-ideas a[href="/research"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe('/research');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('markiert Bestandsdetails unter dem einzigen Artikelmenüpunkt', async () => {
    const { element } = await renderAt('/inventory/123?tab=details');
    const article = element.querySelector('a[href="/catalog"]');
    const inventory = element.querySelector('a[href="/inventory"]');

    expect(article?.textContent?.trim()).toBe('Bestand');
    expect(article?.getAttribute('aria-current')).toBe('page');
    expect(inventory).toBeNull();
    expect(element.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('uebersetzt auch neue Gruppen und Menuebezeichnungen beim Sprachwechsel', async () => {
    const { element, fixture, toggle } = await renderAt('/dashboard');
    await firstValueFrom(TestBed.inject(TranslateService).use('en'));
    await fixture.whenStable();
    fixture.detectChanges();
    const headings = Array.from(
      element.querySelectorAll('[data-navigation-group] [id^="sidebar-group-"]'),
    );
    const names = headings.map((heading) => heading.textContent?.trim());
    const article = element.querySelector('a[href="/catalog"]');
    const sales = element.querySelector('a[href="/sales"]');
    const research = element.querySelector('a[href="/research"]');

    expect(names).toEqual(['Merchandise Management', 'Marketplaces', 'Finances', 'Tools']);
    expect(toggle.textContent?.trim()).toBe('Ideas');
    expect(article?.textContent?.trim()).toBe('Inventory');
    expect(sales?.textContent?.trim()).toBe('Sales');
    expect(research?.textContent?.trim()).toBe('Price research');
    expect(element.textContent).not.toContain('NAV.');
  });

  it('hat auch bei geoeffneten Ideen keine schweren automatisch erkennbaren Barrieren', async () => {
    const { element, fixture } = await renderAt('/research');
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    const severe = result.violations.filter((violation) => {
      return ['critical', 'serious'].includes(violation.impact ?? '');
    });

    expect(severe).toEqual([]);
  });
});
