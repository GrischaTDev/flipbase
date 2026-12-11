import { MarketplaceAccountHeaderComponent } from '../../../../shared/components/marketplace-account-header/marketplace-account-header.component';
import '@angular/compiler';
import { Component, computed, forwardRef, signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../../core/services/auth.service';
import { PlatformOperatorService } from '../../../../core/services/platform-operator.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { ModalDialogDirective } from '../../../../shared/directives/modal-dialog.directive';
import type { MarketplaceConnection } from '../../models/marketplace.models';
import type { VintedLocalReadiness } from '../../models/vinted-local-readiness';
import { MarketplaceApiService } from '../../services/marketplace-api.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import type { MarketplaceSyncProgress } from '../../services/marketplace-browser-test-api.service';
import { MarketplaceCloudSetupStore } from '../../services/marketplace-cloud-setup.store';
import { VintedAccountPreviewsStore } from '../../services/vinted-account-previews.store';
import { VintedAccountSyncStatusStore } from '../../services/vinted-account-sync-status.store';
import type { MarketplaceSyncSchedule } from '../../models/marketplace-sync-schedule';
import { VintedLocalExtensionBridge } from '../../services/vinted-local-extension-bridge';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { VintedLocalRuntimeStore } from '../../services/vinted-local-runtime.store';
import { createMarketplaceFixtures } from '../../testing/marketplace-fixtures';
import { MarketplaceAccountsComponent } from '../marketplace-accounts/marketplace-accounts.component';
import { MarketplaceSyncProgressComponent } from '../marketplace-sync-progress/marketplace-sync-progress.component';
import { VintedFavoriteSettingsComponent } from '../vinted-favorite-settings/vinted-favorite-settings.component';
import { VintedMessageSendSettingsComponent } from '../vinted-message-send-settings/vinted-message-send-settings.component';
import { VintedMessageSettingsComponent } from '../vinted-message-settings/vinted-message-settings.component';
import { VintedAccountGridComponent } from './vinted-account-grid.component';

class AccountManagementStub {
  readonly openLogin = vi.fn();
  readonly upgrade = vi.fn();
  readonly openDelete = vi.fn();
  readonly openDialog = vi.fn();
  readonly openRegistration = vi.fn();
}
Component({
  selector: 'app-marketplace-accounts',
  inputs: ['embedded'],
  template: '',
  providers: [
    { provide: MarketplaceAccountsComponent, useExisting: forwardRef(() => AccountManagementStub) },
  ],
})(AccountManagementStub);
class FavoriteSettingsStub {}
Component({
  selector: 'app-vinted-favorite-settings',
  template: '',
  inputs: ['account'],
})(FavoriteSettingsStub);

class MessageSettingsStub {}
Component({
  selector: 'app-vinted-message-settings',
  template: '',
  inputs: ['account'],
})(MessageSettingsStub);

class MessageSendSettingsStub {}
Component({
  selector: 'app-vinted-message-send-settings',
  template: '',
  inputs: ['account'],
})(MessageSendSettingsStub);

const account = { ...createMarketplaceFixtures().connections[0], executionMode: 'local' as const };
const accountList = signal<readonly MarketplaceConnection[]>([account]);
const canManage = signal(true);
const operator = signal(true);
const selected = signal<MarketplaceConnection | null>(null);
const workspace = signal({ id: account.workspaceId });
const readiness = signal<VintedLocalReadiness | null>(null);
const runtime = { readiness, checking: signal(false), error: signal(null), check: vi.fn() };
const accounts = {
  connections: accountList,
  canManage,
  accountLimit: 10,
  remainingSlots: computed(() => 10 - accountList().length),
  loading: signal(false),
  busy: signal(false),
  error: signal(null),
  mutationError: signal<string | null>(null),
  syncProgress: signal<MarketplaceSyncProgress | null>(null),
  selectedConnection: selected,
  selectConnection: vi.fn(async (connectionId: string) => {
    selected.set(
      accountList().find((connection) => connection.connectionId === connectionId) ?? null,
    );
  }),
  syncSelectedConnection: vi.fn().mockResolvedValue(true),
  reorderConnections: vi.fn().mockResolvedValue(true),
  setPaused: vi.fn(),
};
const local = {
  busy: signal(false),
  error: signal(null),
  loadConnection: vi.fn(),
  isCurrentConnection: vi.fn(() => true),
  hasValidBinding: vi.fn(() => true),
  sync: vi.fn(),
  revoke: vi.fn(),
};
const readCapacity = vi.fn();
const cloud = { canSetup: signal(true), busy: signal(false) };
const accountSchedule = signal<Pick<MarketplaceSyncSchedule, 'enabled' | 'pausedReason'> | null>(
  null,
);
const syncStatus = { schedule: () => accountSchedule(), refresh: vi.fn() };
let restore: (() => void) | undefined;
beforeAll(async () => {
  const resourceFiles = new Map(
    [...globSync('src/app/**/*.{html,scss}')].map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  restore = await prepareMarketplaceRendering([
    {
      type: MarketplaceAccountHeaderComponent,
      path: 'src/app/shared/components/marketplace-account-header/marketplace-account-header.component.ts',
    },
    {
      type: VintedAccountGridComponent,
      path: 'src/app/features/marketplaces/components/vinted-account-grid/vinted-account-grid.component.ts',
    },
    {
      type: MarketplaceSyncProgressComponent,
      path: 'src/app/features/marketplaces/components/marketplace-sync-progress/marketplace-sync-progress.component.ts',
    },
    ...[
      [BadgeComponent, 'badge'],
      [ButtonComponent, 'button'],
      [CardComponent, 'card'],
      [ModalShellComponent, 'modal-shell'],
      [NoticeBannerComponent, 'notice-banner'],
      [ProductThumbnailComponent, 'product-thumbnail'],
    ].map(([type, folder]) => ({
      type,
      path: `src/app/shared/components/${folder}/${folder}.component.ts`,
    })),
    { type: ModalDialogDirective, path: 'src/app/shared/directives/modal-dialog.directive.ts' },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());
beforeEach(() => {
  vi.clearAllMocks();
  readCapacity.mockResolvedValue({ used: 3, free: 1 });
  accountList.set([account]);
  canManage.set(true);
  workspace.set({ id: account.workspaceId });
  selected.set(null);
  accounts.busy.set(false);
  accounts.mutationError.set(null);
  accounts.syncProgress.set(null);
  accounts.syncSelectedConnection.mockResolvedValue(true);
  runtime.checking.set(false);
  cloud.canSetup.set(true);
  operator.set(true);
  cloud.busy.set(false);
  readiness.set({
    ...account,
    state: 'ready',
    checkedAt: '2026-10-06T10:00:00Z',
    version: '1.6.0',
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: MarketplaceAccountStore, useValue: accounts },
      { provide: MarketplaceApiService, useValue: { readCloudAccountCapacity: readCapacity } },
      { provide: PlatformOperatorService, useValue: { operator } },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: VintedLocalRuntimeStore, useValue: runtime },
      {
        provide: VintedLocalExtensionBridge,
        useValue: { installed: signal(true), checkInstallation: vi.fn() },
      },
      { provide: VintedLocalExtensionStore, useValue: local },
      { provide: VintedAccountSyncStatusStore, useValue: syncStatus },
    ],
  });
  TestBed.overrideComponent(VintedAccountGridComponent, {
    remove: {
      imports: [
        MarketplaceAccountsComponent,
        VintedFavoriteSettingsComponent,
        VintedMessageSettingsComponent,
        VintedMessageSendSettingsComponent,
      ],
    },
    add: {
      imports: [
        AccountManagementStub,
        FavoriteSettingsStub,
        MessageSettingsStub,
        MessageSendSettingsStub,
      ],
    },
  });
  TestBed.overrideComponent(VintedAccountGridComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      styles: [],
      template: readFileSync(
        resolve(
          'src/app/features/marketplaces/components/vinted-account-grid/vinted-account-grid.component.html',
        ),
        'utf8',
      ),
      providers: [
        { provide: MarketplaceCloudSetupStore, useValue: cloud },
        {
          provide: VintedAccountPreviewsStore,
          useValue: {
            tiles: computed(() =>
              accountList().map((connection) => ({
                connection,
                preview: null,
                loading: false,
                error: false,
              })),
            ),
          },
        },
      ],
    },
  });
});
async function render() {
  const fixture = TestBed.createComponent(VintedAccountGridComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  // Der bestehende Vitest-JIT-Lauf liefert keine Signal-ViewQuery-Metadaten.
  const management = fixture.debugElement.query(By.directive(AccountManagementStub));
  Object.defineProperty(fixture.componentInstance, 'management', {
    value: signal(management.componentInstance as AccountManagementStub),
  });
  return { fixture, element: fixture.nativeElement as HTMLElement };
}
function syncButton(element: HTMLElement): HTMLButtonElement | null {
  return element.querySelector('.row-actions button[aria-label="Synchronisieren"]');
}
function repairAction(element: HTMLElement): HTMLElement | null {
  return element.querySelector('.account-status .row-control :is(button,a)');
}
describe('Kompakte Vinted-Konten', () => {
  it('verlinkt für Beta-Nutzer das Cloud-Abo und behält die lokale Kontoanlage', async () => {
    operator.set(false);
    cloud.canSetup.set(false);
    readCapacity.mockResolvedValue({ used: 0, free: 0 });
    const { element } = await render();
    const offer = element.querySelector('a[href="/plans"]');
    expect(offer?.textContent).toContain('Tarife ansehen');
    const add = [...element.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Konto hinzufügen'),
    );
    expect(add?.disabled).toBe(false);
  });
  it('zeigt bei fehlerhafter Cloud-Abfrage weiterhin die freien Kontoplätze', async () => {
    readCapacity.mockRejectedValueOnce(new Error('offline'));
    const { element } = await render();
    const [accounts, cloud] = element.querySelectorAll('.capacity-cell');
    expect(accounts.textContent).toContain('9 frei');
    expect(cloud.textContent).toContain('Belegung unbekannt');
    expect(cloud.textContent).not.toContain('0 frei');
  });
  it('hält die Cloud-Belegung beim Neuladen der Kontoliste ohne Flackern sichtbar', async () => {
    const { fixture, element } = await render();
    const cloudCell = () => element.querySelectorAll('.capacity-cell')[1];
    expect(cloudCell().textContent).toContain('1 frei');
    expect(readCapacity).toHaveBeenCalledTimes(1);

    accountList.set([{ ...account }]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(readCapacity).toHaveBeenCalledTimes(1);
    expect(cloudCell().textContent).toContain('1 frei');

    let finish: (value: { used: number; free: number }) => void = () => undefined;
    readCapacity.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    accountList.set([{ ...account, status: 'disconnected' }]);
    fixture.detectChanges();
    expect(readCapacity).toHaveBeenCalledTimes(2);
    expect(cloudCell().textContent).toContain('1 frei');
    expect(cloudCell().textContent).toContain('3 von 4 belegt');

    finish({ used: 2, free: 2 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(cloudCell().textContent).toContain('2 frei');
  });
  it('bietet die Registrierung eines neuen Kontos nur mit Cloud-Einrichtung an', async () => {
    const { fixture, element } = await render();
    const registration = [...element.querySelectorAll('app-button button')].find((button) =>
      button.textContent?.includes('Neues Konto registrieren'),
    ) as HTMLButtonElement | undefined;
    expect(registration).toBeDefined();
    registration?.click();
    const management = fixture.debugElement.query(By.directive(AccountManagementStub))
      .componentInstance as AccountManagementStub;
    expect(management.openRegistration).toHaveBeenCalledOnce();
    expect(management.openDialog).not.toHaveBeenCalled();
    expect(element.querySelector('app-locked-feature-badge')?.textContent).toContain('Nur Admin');

    fixture.destroy();
    operator.set(false);
    const locked = await render();
    const lockedRegistration = [...locked.element.querySelectorAll('app-button button')].find(
      (button) => button.textContent?.includes('Neues Konto registrieren'),
    ) as HTMLButtonElement | undefined;
    expect(lockedRegistration?.disabled).toBe(true);
    expect(locked.element.querySelector('app-locked-feature-badge')?.textContent).toContain(
      'Noch gesperrt',
    );

    locked.fixture.destroy();
    cloud.canSetup.set(false);
    readCapacity.mockResolvedValue({ used: 0, free: 0 });
    const withoutCloud = await render();
    expect(withoutCloud.element.textContent).not.toContain('Neues Konto registrieren');
  });
  it('zeigt einen Status und eine Synchronisierungsaktion innerhalb der Karte ohne Kennzahlen oder Platzhalter', async () => {
    const { element } = await render();
    expect(element.querySelector('.account-row dl')).toBeNull();
    expect(element.querySelector('.account-mode')?.textContent?.trim()).toBe('Lokal');
    expect(element.querySelectorAll('.row-actions button')).toHaveLength(2);
    expect(syncButton(element)?.textContent?.trim()).toBe('');
    expect(element.querySelectorAll('.capacity-value')[1]?.textContent?.trim()).toBe('1 frei');
    syncButton(element)?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(local.sync).toHaveBeenCalledOnce();
    expect(TestBed.inject(Router).url).toBe('/');
    expect(element.querySelector('a a')).toBeNull();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
  it.each([
    ['expired', 'Freigabe erneuern'],
    ['login_required', 'Vinted öffnen'],
    ['paused', 'Einstellungen öffnen'],
    ['identity_mismatch', 'Browserprofil prüfen'],
    ['permission_required', 'Verbindung prüfen'],
  ] as const)('erhält die Reparaturaktion für %s innerhalb der Karte', async (state, label) => {
    readiness.update((current) => (current ? { ...current, state } : null));
    const { element } = await render();
    expect(repairAction(element)?.textContent).toContain(label);
    expect(syncButton(element)?.disabled).toBe(true);
    if (state === 'expired')
      expect(repairAction(element)?.getAttribute('href')).toContain('/local-connect/');
    if (state === 'login_required')
      expect(repairAction(element)?.getAttribute('href')).toBe('https://www.vinted.de/');
  });
  it('zeigt bei einem Cloudkonto den Abrufzustand statt eines grünen Verbunden-Schilds', async () => {
    accountList.set([{ ...account, executionMode: 'cloud', status: 'connected' }]);
    accountSchedule.set(null);
    const { fixture } = await render();
    const card = fixture.nativeElement as HTMLElement;
    expect(card.textContent).toContain('Verbunden');
    expect(syncStatus.refresh).toHaveBeenCalled();

    accountSchedule.set({ enabled: false, pausedReason: 'needs_login' });
    fixture.detectChanges();
    expect(card.textContent).toContain('Anmeldung erforderlich');
    expect(card.textContent).not.toContain('Verbunden');

    accountSchedule.set({ enabled: true, pausedReason: 'needs_login' });
    fixture.detectChanges();
    expect(card.textContent).toContain('Abruf wartet');
    accountSchedule.set(null);
  });

  it('synchronisiert ein Cloudkonto über den bestehenden Kontostore', async () => {
    accountList.set([{ ...account, executionMode: 'cloud' }]);
    const { element } = await render();
    expect(syncButton(element)?.disabled).toBe(false);
    syncButton(element)?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(accounts.selectConnection).toHaveBeenCalledWith(account.connectionId);
    expect(accounts.syncSelectedConnection).toHaveBeenCalledOnce();
    expect(local.sync).not.toHaveBeenCalled();
  });
  it('bietet einem Cloudkonto die erneute Anmeldung und den bestätigten Wechsel auf lokal', async () => {
    const cloudAccount = { ...account, executionMode: 'cloud' as const };
    accountList.set([cloudAccount]);
    const { element, fixture } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const dialogButton = (label: string) =>
      [...element.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) =>
        button.textContent?.includes(label),
      );
    const openSettings = async () => {
      element.querySelector<HTMLButtonElement>('button[aria-label$="einstellen"]')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await openSettings();
    expect(element.textContent).not.toContain('Cloud-IP einrichten');
    expect(element.textContent).not.toContain('Auf Cloud wechseln');
    dialogButton('Erneut bei Vinted anmelden')?.click();
    expect(fixture.componentInstance.management()?.openLogin).toHaveBeenCalledWith(cloudAccount);
    fixture.detectChanges();
    await openSettings();
    dialogButton('Auf lokale Verbindung umstellen')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(navigate).not.toHaveBeenCalled();
    const confirmation = element.querySelector('[role="dialog"]');
    expect(confirmation?.textContent).toContain('nicht mehr verlängert');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    dialogButton('Weiter zur lokalen Verbindung')?.click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith([
      '/marketplaces/vinted/local-connect',
      cloudAccount.connectionId,
    ]);
    fixture.detectChanges();
    expect(element.querySelector('[role="dialog"]')).toBeNull();
  });
  it('bricht den Wechsel auf lokal ohne Navigation ab', async () => {
    accountList.set([{ ...account, executionMode: 'cloud' }]);
    const { element, fixture } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.componentInstance.openLocalSwitch(accountList()[0]);
    fixture.detectChanges();
    [...element.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((button) => button.textContent?.includes('Abbrechen'))
      ?.click();
    fixture.detectChanges();
    expect(navigate).not.toHaveBeenCalled();
    expect(element.querySelector('[role="dialog"]')).toBeNull();
  });
  it.each(['paused', 'blocked'] as const)(
    'sperrt Anmeldung und Wechsel eines %s Cloudkontos',
    async (status) => {
      accountList.set([{ ...account, executionMode: 'cloud', status }]);
      const { element, fixture } = await render();
      element.querySelector<HTMLButtonElement>('button[aria-label$="einstellen"]')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      for (const label of ['Erneut bei Vinted anmelden', 'Auf lokale Verbindung umstellen']) {
        const button = [
          ...element.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
        ].find((candidate) => candidate.textContent?.includes(label));
        expect(button?.disabled).toBe(true);
      }
    },
  );
  it('sortiert Karten per Tastatur ohne Griff oder Pfeilbuttons und zeigt den Cloudwechsel direkt', async () => {
    accountList.set([account, { ...account, connectionId: 'account-b', displayName: 'Konto B' }]);
    const { element, fixture } = await render();
    expect(element.querySelectorAll('.account-row')).toHaveLength(2);
    expect(element.querySelector('[cdkDragHandle]')).toBeNull();
    expect(element.querySelector('button[aria-label$="verschieben"]')).toBeNull();
    element
      .querySelector('.account-link')
      ?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }),
      );
    await Promise.resolve();
    expect(accounts.reorderConnections).toHaveBeenCalledWith(['account-b', account.connectionId]);
    element
      .querySelector<HTMLButtonElement>('.row-actions button[aria-label$="einstellen"]')
      ?.click();
    fixture.detectChanges();
    const upgrade = [...element.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent?.includes('Auf Cloud wechseln'),
    );
    expect(upgrade).toBeDefined();
    upgrade?.click();
    expect(fixture.componentInstance.management()?.upgrade).toHaveBeenCalledWith(account);
    expect(TestBed.inject(Router).url).toBe('/');
  });
  it('ordnet Einstellungen nach Aufgaben und erklärt die Wirkung von Trennen und Entfernen', async () => {
    const { element, fixture } = await render();
    element.querySelector<HTMLButtonElement>('button[aria-label$="einstellen"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const dialog = element.querySelector('[role="dialog"]');
    expect(
      [...(dialog?.querySelectorAll('h3') ?? [])].map((heading) => heading.textContent?.trim()),
    ).toEqual([
      'Testkonto A',
      'Verbindung',
      'Benachrichtigungen für alle Vinted-Konten',
      'Kontoverwaltung',
      'Trennen und entfernen',
    ]);
    expect(dialog?.textContent).toContain('Verbindung prüfen');
    expect(dialog?.textContent).toContain('Konto entfernen');
    expect(dialog?.textContent).toContain('gespeicherten Daten bleiben erhalten');
    expect(dialog?.textContent).toContain('Auf Cloud wechseln');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
  it('verlinkt bei fehlendem Cloud-Zugang das Abo und erlaubt die lokale Synchronisierung', async () => {
    cloud.canSetup.set(false);
    readCapacity.mockResolvedValue({ used: 0, free: 0 });
    const { element } = await render();
    const offer = element.querySelector('a[href="/plans"]');
    expect(offer?.textContent).toContain('Tarife ansehen');
    expect(
      [...element.querySelectorAll('.account-row button')].some((button) =>
        button.textContent?.includes('Auf Cloud wechseln'),
      ),
    ).toBe(false);
    expect((syncButton(element) as HTMLButtonElement).disabled).toBe(false);
    syncButton(element)?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(local.sync).toHaveBeenCalledOnce();
  });
  it.each(['mousedown', 'touchstart'])(
    'nimmt Bedienelemente bei %s vom Ziehen aus und lässt die übrige Kartenfläche ziehbar',
    async (eventType) => {
      const { element } = await render();
      const pointerDown = vi.fn();
      element.addEventListener(eventType, pointerDown);
      element
        .querySelector('.row-actions app-button svg')
        ?.dispatchEvent(new Event(eventType, { bubbles: true }));
      expect(pointerDown).not.toHaveBeenCalled();
      element.querySelector('.row-actions')?.dispatchEvent(new Event(eventType, { bubbles: true }));
      expect(pointerDown).toHaveBeenCalledOnce();
    },
  );
  it('kennzeichnet ein ungebundenes Konto trotz fremder Bereitschaft nicht als verbunden', async () => {
    accountList.set([{ ...account, externalAccountId: null }]);
    const { element } = await render();
    expect(repairAction(element)?.textContent).toContain('Lokal verbinden');
    expect(element.textContent).toContain('Lokal noch nicht verbunden');
    expect(local.sync).not.toHaveBeenCalled();
  });
  it.each(['paused', 'blocked', 'needs_login', 'disconnected'] as const)(
    'erhält die Cloud-Reparatur bei %s',
    async (status) => {
      accountList.set([{ ...account, executionMode: 'cloud', status }]);
      const { element } = await render();
      expect(repairAction(element)?.textContent).toContain(
        status === 'paused' || status === 'blocked' ? 'Einstellungen öffnen' : 'Cloud verbinden',
      );
      expect(accounts.syncSelectedConnection).not.toHaveBeenCalled();
    },
  );
  it('bricht die Cloud-Synchronisierung bei zwischenzeitlichem Arbeitsbereichwechsel ab', async () => {
    accountList.set([{ ...account, executionMode: 'cloud' }]);
    const { element } = await render();
    accounts.selectConnection.mockImplementationOnce(async () => {
      selected.set(accountList()[0]);
      workspace.set({ id: 'anderer-arbeitsbereich' });
    });
    syncButton(element)?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(accounts.syncSelectedConnection).not.toHaveBeenCalled();
  });
  it('verhindert Live-Aktionen ohne Verwaltungsrecht', async () => {
    const { element, fixture } = await render();
    canManage.set(false);
    fixture.detectChanges();
    expect((syncButton(element) as HTMLButtonElement | null)?.disabled).toBe(true);
    syncButton(element)?.click();
    expect(local.sync).not.toHaveBeenCalled();
  });
  it('weist bei einem gesperrten Cloudkonto auf laufende IP-Kosten sowie die nicht wiederverwendbare IP hin und sperrt den Cloudwechsel bei lokal gesperrten Konten', async () => {
    const bannedCloud = {
      ...account,
      executionMode: 'cloud' as const,
      status: 'connected' as const,
      accountBanned: true,
    };
    accountList.set([bannedCloud]);
    const { element, fixture } = await render();
    expect(element.textContent).toContain('Cloud-IP läuft weiter');
    repairAction(element)?.click();
    fixture.detectChanges();
    expect(element.querySelector('[role="dialog"]')?.textContent).toContain('weiter Kosten');
    fixture.componentInstance.showCloudHintFor.set(null);
    fixture.detectChanges();

    element.querySelector<HTMLButtonElement>('button[aria-label$="einstellen"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const settingsDialog = element.querySelector('[role="dialog"]');
    expect(settingsDialog?.textContent).toContain('verursacht weiter Kosten');
    expect(settingsDialog?.textContent).toContain('nicht neu vergeben');

    [...element.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((button) => button.textContent?.includes('Auf lokale Verbindung umstellen'))
      ?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const switchDialog = element.querySelector('[role="dialog"]');
    expect(switchDialog?.textContent).toContain('nicht an andere Konten vergeben');
    expect(switchDialog?.textContent).not.toContain('dieselbe IP weiterverwendet');

    fixture.destroy();
    accountList.set([{ ...account, executionMode: 'local', accountBanned: true }]);
    const localView = await render();
    localView.element
      .querySelector<HTMLButtonElement>('.row-actions button[aria-label$="einstellen"]')
      ?.click();
    localView.fixture.detectChanges();
    const upgrade = [
      ...localView.element.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((button) => button.textContent?.includes('Auf Cloud wechseln'));
    expect(upgrade?.disabled).toBe(true);
  });
  it('öffnet bei Cloud-Synchronisierung in der Kontenübersicht das Fortschrittsmodal und schließt es nach fehlerfreiem Abschluss automatisch', async () => {
    try {
      accountList.set([{ ...account, executionMode: 'cloud', status: 'connected' }]);
      accounts.syncSelectedConnection.mockImplementationOnce(async () => {
        accounts.syncProgress.set({
          id: 'op-sync-1',
          state: 'succeeded',
          stage: 'cleanup',
          errorCode: null,
          sourceResults: {
            profile: { status: 'complete' },
            publications: { status: 'complete' },
            conversations: { status: 'complete' },
            messages: { status: 'complete' },
            sales: { status: 'complete' },
            feedback: { status: 'complete' },
          },
        });
        return true;
      });
      const { element, fixture } = await render();
      vi.useFakeTimers();
      syncButton(element)?.click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(element.querySelector('app-marketplace-sync-progress')?.textContent).toContain(
        'Profil abrufen',
      );
      vi.advanceTimersByTime(1_500);
      fixture.detectChanges();
      expect(element.querySelector('app-marketplace-sync-progress')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it('hält das Fortschrittsmodal bei Fehler oder Teilwarnung offen bis zum manuellen Schließen', async () => {
    try {
      accountList.set([{ ...account, executionMode: 'cloud', status: 'connected' }]);
      accounts.syncSelectedConnection.mockImplementationOnce(async () => {
        accounts.mutationError.set('Nachrichten konnten nicht geladen werden.');
        accounts.syncProgress.set({
          id: 'op-sync-2',
          state: 'failed',
          stage: 'conversations',
          errorCode: 'messages',
          sourceResults: {
            profile: { status: 'complete' },
            publications: { status: 'partial' },
            conversations: { status: 'complete' },
            messages: { status: 'failed', failure: 'invalid_response' },
            sales: { status: 'partial' },
            feedback: { status: 'partial' },
          },
        });
        return false;
      });
      const { element, fixture } = await render();
      vi.useFakeTimers();
      syncButton(element)?.click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      vi.advanceTimersByTime(2_000);
      fixture.detectChanges();
      const dialog = element.querySelector('app-marketplace-sync-progress');
      expect(dialog).not.toBeNull();
      expect(dialog?.textContent).toContain('Nachrichten konnten nicht geladen werden.');

      const closeButton = dialog?.querySelector<HTMLButtonElement>(
        'button[aria-label="Dialog schließen"]',
      );
      expect(closeButton).not.toBeNull();
      closeButton?.click();
      fixture.detectChanges();
      expect(element.querySelector('app-marketplace-sync-progress')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
