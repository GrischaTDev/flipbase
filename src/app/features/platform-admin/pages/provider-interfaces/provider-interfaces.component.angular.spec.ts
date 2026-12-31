import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { ProviderInterfaceService } from '../../services/provider-interface.service';
import { ProviderInterfacesComponent } from './provider-interfaces.component';

describe('ProviderInterfacesComponent', () => {
  let restoreBindings: (() => void) | undefined;

  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: ProviderInterfacesComponent,
        path: 'src/app/features/platform-admin/pages/provider-interfaces/provider-interfaces.component.ts',
      },
    ]);
  });

  afterAll(() => restoreBindings?.());
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  async function render() {
    const probeEndpoints = vi.fn(async (ids: readonly string[]) => ({
      checkedAt: '2026-12-15T22:10:00.000Z',
      results: ids.map((id) => ({
        id,
        status: 'ok' as const,
        httpStatus: 200,
        latencyMs: 112,
        checkedAt: '2026-12-15T22:10:00.000Z',
        summary: 'OPTIONS 200 · CORS & Header bestätigt',
        steps: ['OPTIONS https://api.vinted.de/messaging/main/inquiries', 'HTTP 200 (112 ms)'],
      })),
    }));
    const scanWebBundles = vi.fn(async () => ({
      checkedAt: '2026-12-15T22:11:00.000Z',
      status: 'ok' as const,
      scannedScripts: 2,
      knownPathsFound: ['/messaging/main/inquiries'],
      unknownPaths: ['/messaging/main/offers'],
      note: '2 Web-Skripte geprüft · 1 neuer Pfad entdeckt.',
    }));

    await TestBed.configureTestingModule({
      imports: [ProviderInterfacesComponent],
      providers: [
        provideRouter([]),
        {
          provide: ProviderInterfaceService,
          useValue: { probeEndpoints, scanWebBundles },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ProviderInterfacesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, probeEndpoints, scanWebBundles };
  }

  it('zeigt das Schnittstellen-Inventar barrierefrei an und öffnet den Detail-Drawer', async () => {
    const { fixture, component } = await render();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Gespräch zum Artikel anlegen');
    expect(element.textContent).toContain('Ungeprüft');

    component.openDrawer('favorite-inquiry');
    fixture.detectChanges();
    expect(
      element.querySelector('aside[aria-label="Schnittstellendetails"]')?.textContent,
    ).toContain('Schreibender Aufruf');

    const a11y = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(a11y.violations).toEqual([]);
  });

  it('führt Einzelprüfung, Sammelprüfung und Web-Skript-Abgleich über den Service aus', async () => {
    const { fixture, component, probeEndpoints, scanWebBundles } = await render();
    await component.probeOne('favorite-inquiry');
    fixture.detectChanges();
    expect(probeEndpoints).toHaveBeenCalledWith(['favorite-inquiry']);
    const updated = component.entries().find((entry) => entry.id === 'favorite-inquiry');
    expect(updated?.latencyMs).toBe(112);
    expect(updated?.liveSteps).toHaveLength(2);

    await component.probeAll();
    expect(probeEndpoints).toHaveBeenCalledTimes(2);
    const checkedIds = probeEndpoints.mock.calls[1]?.[0];
    expect(checkedIds).toContain('current-user');
    expect(checkedIds).not.toContain('listing-delete');

    await component.scanBundles();
    fixture.detectChanges();
    expect(scanWebBundles).toHaveBeenCalledTimes(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      '2 Web-Skripte geprüft · 1 neuer Pfad entdeckt.',
    );
  });

  it('filtert nach Plattform und zeigt bei noch leeren Plattformen den Hinweis', async () => {
    const { fixture, component } = await render();
    component.selectPlatform('kleinanzeigen');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Noch keine automatischen Endpunkt-Proben eingerichtet',
    );
  });
});
