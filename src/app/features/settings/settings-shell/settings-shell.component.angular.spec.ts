import '@angular/compiler';
import { Component, signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
  beforeAll(async () => {
    await ɵresolveComponentResources((url) => {
      const resource = url.includes('custom-select.component')
        ? `../../../shared/components/custom-select/${url}`
        : url;
      return readFile(new URL(resource, import.meta.url), 'utf8');
    });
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
  });

  it('scrollt mit der Seite und räumt das Bereichsmenü beim Verlassen ab', () => {
    const layout = TestBed.inject(PageLayoutService);
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();

    expect(layout.viewportLocked()).toBe(false);
    expect(fixture.nativeElement.querySelector('[class*="overflow-y"]')).toBeNull();

    fixture.destroy();

    expect(layout.sectionMenu()).toBeNull();
  });

  it('beginnt nach einem Bereichswechsel oben auf der Seite', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(SettingsShellComponent);
    fixture.detectChanges();
    await router.navigateByUrl('/settings/account');
    fixture.detectChanges();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const menu = TestBed.inject(PageLayoutService).sectionMenu()!;
    expect(menu.activeId()).toBe('account');

    await fixture.componentInstance.onMobileSectionChange('data');
    fixture.detectChanges();

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    scrollTo.mockRestore();
    expect(menu.activeId()).toBe('data');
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
