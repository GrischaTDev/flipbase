import '@angular/compiler';
import {
  Component,
  signal,
  ɵresolveComponentResources,
  ɵɵqueryAdvance,
  ɵɵviewQuerySignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { PageLayoutService } from '../../../core/services/page-layout.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { SettingsShellComponent } from './settings-shell.component';

class TestPageComponent {}
Component({ selector: 'app-test-page', template: '<p>Testseite</p>' })(TestPageComponent);

describe('SettingsShellComponent', () => {
  const operator = signal(false);
  const currentWorkspace = signal({ shop_enabled: false, shop_entitled: true });
  let shellMetadata: { viewQuery?: (flags: number, context: unknown) => void };
  let originalViewQuery: typeof shellMetadata.viewQuery;
  beforeAll(async () => {
    await ɵresolveComponentResources((url) => {
      const resource = url.includes('custom-select.component')
        ? `../../../shared/components/custom-select/${url}`
        : url;
      return readFile(new URL(resource, import.meta.url), 'utf8');
    });
    shellMetadata = (
      SettingsShellComponent as unknown as {
        ɵcmp: typeof shellMetadata;
      }
    ).ɵcmp;
    originalViewQuery = shellMetadata.viewQuery;
    // Signal-Queries benötigen im JIT-Test denselben Bindungsschritt wie im Angular-Bau.
    shellMetadata.viewQuery = (flags, context) => {
      const component = context as { content: Parameters<typeof ɵɵviewQuerySignal>[0] };
      if (flags & 1) ɵɵviewQuerySignal(component.content, ['settingsContent'], 5);
      if (flags & 2) ɵɵqueryAdvance();
    };
  });

  afterAll(() => {
    shellMetadata.viewQuery = originalViewQuery;
  });

  beforeEach(async () => {
    operator.set(false);
    currentWorkspace.set({ shop_enabled: false, shop_entitled: true });
    const metadata = (
      CustomSelectComponent as unknown as {
        ɵcmp: { inputs: Record<string, unknown>; declaredInputs: Record<string, string> };
      }
    ).ɵcmp;
    metadata.inputs = {
      ...metadata.inputs,
      options: ['options', 1, null],
      value: ['value', 1, null],
      ariaLabel: ['ariaLabel', 1, null],
    };
    metadata.declaredInputs = {
      ...metadata.declaredInputs,
      options: 'options',
      value: 'value',
      ariaLabel: 'ariaLabel',
    };
    const routes: Routes = [
      { path: 'master-data', component: TestPageComponent },
      {
        path: 'settings',
        component: SettingsShellComponent,
        children: [
          { path: 'account', component: TestPageComponent },
          { path: 'data', component: TestPageComponent },
          { path: 'data/print', component: TestPageComponent },
        ],
      },
    ];
    await TestBed.configureTestingModule({
      imports: [SettingsShellComponent],
      providers: [
        provideRouter(routes),
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace, currentRole: () => 'owner' },
        },
        {
          provide: PlatformOperatorService,
          useValue: { operator, isOperator: async () => operator() },
        },
      ],
    }).compileComponents();
    TestBed.inject(PageLayoutService).setNewDesign(true);
  });

  it('zeigt den Bereich Marktplätze in der Navigation an', () => {
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    expect(
      TestBed.inject(PageLayoutService)
        .sectionMenu()
        ?.items()
        .map((item) => item.label),
    ).toContain('Marktplätze');
  });

  afterEach(() => TestBed.resetTestingModule());

  it('bietet die Shop-Einrichtung nur bei inaktivem Shop in den Einstellungen an', () => {
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    const menu = TestBed.inject(PageLayoutService).sectionMenu()!;
    expect(menu.items().some((item) => item.path === '/settings/store')).toBe(true);
    currentWorkspace.set({ shop_enabled: true, shop_entitled: true });
    expect(menu.items().some((item) => item.path === '/settings/store')).toBe(false);
  });

  it('bietet dieselben Bereiche als semantische Desktop-Navigation und mobile Auswahl an', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    await router.navigateByUrl('/settings/account');
    await fixture.whenStable();
    fixture.detectChanges();

    const menu = TestBed.inject(PageLayoutService).sectionMenu()!;
    const links = menu.items();
    const mobileSelect = fixture.nativeElement.querySelector('app-custom-select');
    expect(fixture.nativeElement.querySelector('nav')).toBeNull();
    expect(menu.label).toBe('Einstellungsbereiche');
    expect(links.map((item) => item.id)).toEqual(
      fixture.componentInstance.mobileOptions().map((option) => option.value),
    );
    expect(links.some((link) => link.label === 'Daten & Protokolle')).toBe(true);
    expect(links.slice(0, 6).map((item) => [item.label, item.description])).toEqual([
      ['Konto', 'Persönliche Daten & Sicherheit'],
      ['Unternehmen', 'Geschäfts- und Rechnungsdaten'],
      ['Abonnement', 'Tarife und Rechnungen'],
      ['Team & Rollen', 'Zugriffe verwalten'],
      ['Nummernkreise', 'Formate und Zähler'],
      ['Marktplätze', 'Verkaufskanäle und Kontoverbindungen'],
    ]);
    expect(menu.groups?.().map((group) => group.label)).toEqual([
      'Konto & Unternehmen',
      'Verkauf & Versand',
      'App & Verbindungen',
      'Daten & Rechtliches',
    ]);
    expect(links.at(-1)?.path).toBe('/settings/legal');
    expect(menu.activeId()).toBe('account');
    expect(links.find((item) => item.id === menu.activeId())?.path).toBe('/settings/account');
    expect(mobileSelect).not.toBeNull();
    expect(links.some((link) => link.path === '/settings/app')).toBe(true);
    expect(fixture.componentInstance.mobileOptions().some((option) => option.value === 'app')).toBe(
      true,
    );
    expect(fixture.nativeElement.querySelector('router-outlet')).not.toBeNull();
    const version = fixture.nativeElement.querySelector('footer span') as HTMLSpanElement;
    expect(version.textContent).toContain(`Flipbase v${fixture.componentInstance.version.nummer}`);
    expect(version.title).toContain('Commit ');
  });

  it('navigiert nach einer Auswahl und stellt den aktuellen Seitentitel bereit', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/settings/account');
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();

    await fixture.componentInstance.onMobileSectionChange('data');
    fixture.detectChanges();

    expect(router.url).toBe('/settings/data');
    expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain('Daten & Protokolle');
    await fixture.componentInstance.onMobileSectionChange('/master-data');
    expect(router.url).toBe('/master-data');
    TestBed.inject(PageLayoutService).setNewDesign(false);
    expect(
      fixture.componentInstance.navigation().some((item) => item.path === '/master-data'),
    ).toBe(false);
  });

  it('begrenzt Einstellungen auf den Viewport und gibt ihn beim Verlassen wieder frei', () => {
    const layout = TestBed.inject(PageLayoutService);
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();

    expect(layout.viewportLocked()).toBe(true);

    fixture.destroy();

    expect(layout.viewportLocked()).toBe(false);
    expect(layout.sectionMenu()).toBeNull();
  });

  it('setzt beim Bereichswechsel nur den Inhaltsbereich an den Anfang', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    await router.navigateByUrl('/settings/account');
    fixture.detectChanges();
    const content = fixture.nativeElement.querySelector('[data-settings-content]') as HTMLElement;
    const menu = TestBed.inject(PageLayoutService).sectionMenu()!;
    content.scrollTop = 320;
    expect(menu.activeId()).toBe('account');

    await fixture.componentInstance.onMobileSectionChange('data');
    fixture.detectChanges();

    expect(content.scrollTop).toBe(0);
    expect(menu.activeId()).toBe('data');
  });

  it('laesst die Druckansicht ohne Hoehenbegrenzung und sperrt erst die normale Ansicht wieder', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/settings/data/print?from=2026-01-01');
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    const layout = TestBed.inject(PageLayoutService);

    expect(layout.viewportLocked()).toBe(false);
    expect(fixture.componentInstance.printView()).toBe(true);
    expect(
      fixture.nativeElement
        .querySelector('[data-settings-content]')
        .classList.contains('overflow-y-auto'),
    ).toBe(false);

    await router.navigateByUrl('/settings/data');
    fixture.detectChanges();

    expect(layout.viewportLocked()).toBe(true);
    expect(fixture.componentInstance.printView()).toBe(false);
  });

  it('hat keine automatisch erkennbaren schwerwiegenden Barrieren', async () => {
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    const result = await axe.run(fixture.nativeElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });

    expect(result.violations.filter((violation) => violation.impact === 'critical')).toEqual([]);
    expect(result.violations.filter((violation) => violation.impact === 'serious')).toEqual([]);
  });
});
