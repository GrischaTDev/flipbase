import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import { readPendingExtensionInstallation } from '../../models/pending-extension-installation';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import {
  VintedLocalExtensionBridge,
  type VintedLocalAccountStatus,
} from '../../services/vinted-local-extension-bridge';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { VintedLocalSetupComponent } from './vinted-local-setup.component';

const account = { ...createMarketplaceFixtures().connections[0], executionMode: 'local' as const };
const context = JSON.stringify(['operator', account.workspaceId]);
const identity = { tokenHash: 'a'.repeat(64), identity: { id: '123', username: 'testkonto' } };

const connections = signal<readonly MarketplaceConnection[]>([]);
const createConnection = vi.fn();
const extension = {
  installed: signal(false),
  checkingInstallation: signal(false),
  localAccount: signal<VintedLocalAccountStatus | null | undefined>(undefined),
  checkInstallation: vi.fn(),
};
const imported = signal<{ counts: { publication: number } } | null>(null);
const localError = signal<string | null>(null);
const validBinding = signal(false);
let boundAccountId = identity.identity.id;
const local = {
  error: localError,
  imported,
  identify: vi.fn(),
  loadConnection: vi.fn(),
  binding: () => (validBinding() ? { externalAccountId: boundAccountId } : null),
  hasValidBinding: validBinding,
  canUseBrowserProfile: vi.fn(() => validBinding()),
  prepare: vi.fn(),
  approve: vi.fn(),
  waitForBrowserProfile: vi.fn(),
  sync: vi.fn(),
};

let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedLocalSetupComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-local-setup/vinted-local-setup.component.ts',
    },
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: LoadingIndicatorComponent,
      path: 'src/app/shared/components/loading-indicator/loading-indicator.component.ts',
    },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
    },
  ]);
});
afterAll(() => {
  restore?.();
  vi.restoreAllMocks();
});
beforeEach(() => {
  TestBed.resetTestingModule();
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/143.0.0.0');
  connections.set([]);
  extension.installed.set(false);
  extension.localAccount.set(undefined);
  imported.set(null);
  localError.set(null);
  validBinding.set(false);
  boundAccountId = identity.identity.id;
  // Wie im echten Speicher bleibt ein Fehler stehen, bis der nächste Vorgang beginnt.
  local.prepare.mockReset().mockImplementation(async () => localError.set(null));
  local.identify.mockReset().mockResolvedValue(identity);
  local.approve.mockReset().mockImplementation(async () => validBinding.set(true));
  local.waitForBrowserProfile.mockResolvedValue(true);
  local.sync.mockReset().mockImplementation(async () => {
    localError.set(null);
    imported.set({ counts: { publication: 11 } });
  });
  createConnection.mockReset().mockImplementation(async () => {
    connections.set([account]);
    return account.connectionId;
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { currentUser: signal({ id: 'operator' }) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: account.workspaceId }) },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: { connections, createConnection, mutationError: signal(null) },
      },
      { provide: VintedLocalExtensionBridge, useValue: extension },
      { provide: VintedLocalExtensionStore, useValue: local },
    ],
  });
});

function render(connection: MarketplaceConnection | null = null) {
  const fixture = TestBed.createComponent(VintedLocalSetupComponent);
  fixture.componentRef.setInput('accountName', 'Mein Konto');
  fixture.componentRef.setInput('connection', connection);
  const reload = vi
    .spyOn(fixture.componentInstance, 'reloadPage')
    .mockImplementation(() => undefined);
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, reload };
}
function leaveAndReturn(): void {
  window.dispatchEvent(new Event('blur'));
  window.dispatchEvent(new Event('focus'));
}

describe('Erweiterung installieren und erkennen', () => {
  it('verlinkt den Store und prüft nach der Rückkehr durch genau ein Neuladen', () => {
    const { fixture, component, reload } = render();
    const install = fixture.nativeElement.querySelector(
      'a[href^="https://chromewebstore.google.com/detail/"]',
    ) as HTMLAnchorElement;
    expect(install.target).toBe('_blank');
    leaveAndReturn();
    expect(reload).not.toHaveBeenCalled();
    component.startInstallation();
    expect(readPendingExtensionInstallation(context)).toEqual({
      context,
      accountName: 'Mein Konto',
    });
    window.dispatchEvent(new Event('focus'));
    expect(reload).not.toHaveBeenCalled();
    leaveAndReturn();
    window.dispatchEvent(new Event('focus'));
    expect(reload).toHaveBeenCalledOnce();
  });
  it('prüft nach dem Neuladen weiter, wenn die Installation noch nicht fertig war', () => {
    const first = render();
    first.component.startInstallation();
    const saved = sessionStorage.getItem('flipbase.vinted-extension-installation')!;
    first.fixture.destroy();
    sessionStorage.setItem('flipbase.vinted-extension-installation', saved);
    const { reload } = render();
    leaveAndReturn();
    expect(reload).toHaveBeenCalledOnce();
  });
  it('geht nach der Erkennung ohne Klick weiter und lädt nicht mehr neu', () => {
    const { fixture, component, reload } = render();
    component.startInstallation();
    extension.installed.set(true);
    fixture.detectChanges();
    expect(component.step()).toBe(3);
    expect(fixture.nativeElement.textContent).toContain('Erweiterung erkannt');
    expect(readPendingExtensionInstallation(context)).toBeNull();
    leaveAndReturn();
    expect(reload).not.toHaveBeenCalled();
  });
  it('bietet auf dem Handy keine Installation an', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0.0.0 Mobile Safari/537.36',
    );
    const { fixture } = render();
    expect(fixture.nativeElement.textContent).toContain('nur am Computer');
    expect(fixture.nativeElement.querySelector('a[href*="chromewebstore"]')).toBeNull();
  });
});

describe('Vinted-Konto verbinden', () => {
  beforeEach(() => extension.installed.set(true));

  it('liest, legt an, verknüpft und übernimmt mit einem Klick', async () => {
    const { fixture, component } = render();
    await component.connect();
    fixture.detectChanges();
    expect(createConnection).toHaveBeenCalledExactlyOnceWith('Mein Konto');
    expect(local.loadConnection).toHaveBeenCalledWith(account);
    expect(local.prepare).toHaveBeenCalledExactlyOnceWith(identity);
    expect(local.approve).toHaveBeenCalledOnce();
    expect(local.identify.mock.invocationCallOrder[0]).toBeLessThan(
      createConnection.mock.invocationCallOrder[0],
    );
    expect(component.step()).toBe(4);
    expect(fixture.nativeElement.textContent).toContain('@testkonto ist verbunden');
    expect(fixture.nativeElement.textContent).toContain('11 Inserate übernommen');
  });
  it('legt ohne Vinted-Anmeldung kein Konto an', async () => {
    local.identify.mockRejectedValue(new Error('Melde Dich zuerst an.'));
    const { fixture, component } = render();
    await component.connect();
    fixture.detectChanges();
    expect(createConnection).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Melde Dich zuerst an.');
    expect(component.progress()).toBeNull();
  });
  it('zeigt an, wenn der Server das Anlegen ablehnt, und verknüpft nichts', async () => {
    createConnection.mockResolvedValue(null);
    const { component } = render();
    await component.connect();
    expect(component.error()).toContain('nicht angelegt');
    expect(local.prepare).not.toHaveBeenCalled();
  });
  it('verwendet nach einer abgelehnten Bestätigung dasselbe Konto erneut', async () => {
    local.approve.mockImplementationOnce(async () => localError.set('Abgelehnt.'));
    const { component } = render();
    await component.connect();
    expect(component.error()).toBe('Abgelehnt.');
    await component.connect();
    expect(createConnection).toHaveBeenCalledOnce();
    expect(component.step()).toBe(4);
  });
  it('holt nach einem fehlgeschlagenen Abruf nur noch die Daten nach', async () => {
    local.sync.mockImplementationOnce(async () => localError.set('Abruf fehlgeschlagen.'));
    const { component } = render();
    await component.connect();
    expect(component.step()).toBe(3);
    await component.connect();
    expect(local.approve).toHaveBeenCalledOnce();
    expect(component.step()).toBe(4);
  });
  it('übernimmt keine Daten, wenn inzwischen ein anderes Vinted-Konto angemeldet ist', async () => {
    validBinding.set(true);
    boundAccountId = '999';
    local.prepare.mockImplementation(async () => localError.set('Anderes Vinted-Konto.'));
    const { component } = render(account);
    await component.connect();
    expect(component.error()).toBe('Anderes Vinted-Konto.');
    expect(local.sync).not.toHaveBeenCalled();
  });
  it('legt nach dem Schließen kein Konto mehr an', async () => {
    let finish: (value: typeof identity) => void = () => undefined;
    local.identify.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { fixture, component } = render();
    const pending = component.connect();
    fixture.destroy();
    finish(identity);
    await pending;
    expect(createConnection).not.toHaveBeenCalled();
  });
  it('verbindet ein vorhandenes Konto ohne ein neues anzulegen', async () => {
    const { component } = render(account);
    await component.connect();
    expect(createConnection).not.toHaveBeenCalled();
    expect(local.loadConnection).toHaveBeenCalledWith(account);
    expect(component.step()).toBe(4);
  });
});
