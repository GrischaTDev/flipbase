import { MarketplaceAccountHeaderComponent } from '../../../../shared/components/marketplace-account-header/marketplace-account-header.component';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ModalDialogDirective } from '../../../../../../shared/directives/modal-dialog.directive';
import { VintedCloudBrowserComponent } from '../vinted-cloud-browser/vinted-cloud-browser.component';
import { MarketplaceSyncProgressComponent } from '../marketplace-sync-progress/marketplace-sync-progress.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { DataTableComponent } from '../../../../../../shared/components/data-table/data-table.component';
import { CustomSearchInputComponent } from '../../../../../../shared/components/custom-search-input/custom-search-input.component';
import { TableColumnMenuComponent } from '../../../../../../shared/components/table-column-menu/table-column-menu.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { TableActionButtonComponent } from '../../../../../../shared/components/table-action-button/table-action-button.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import {
  CLOUD_SWITCH_BLOCKED_MESSAGE,
  CLOUD_SUBSCRIPTION_CHANGE_MESSAGE,
  MarketplaceCloudSetupApiService,
} from '../../services/marketplace-cloud-setup-api.service';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { MarketplaceAccountsComponent } from './marketplace-accounts.component';
import {
  VintedLocalExtensionBridge,
  type VintedLocalAccountStatus,
} from '../../services/vinted-local-extension-bridge';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { savePendingExtensionInstallation } from '../../models/pending-extension-installation';
import { VintedLocalSetupComponent } from '../vinted-local-setup/vinted-local-setup.component';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
const account = {
  ...createMarketplaceFixtures().connections[0],
  workspaceId: '25500000-0000-4000-8000-000000000011',
  connectionId: '25500000-0000-4000-8000-000000000021',
};
const createConnection = vi.fn();
const renameConnection = vi.fn().mockResolvedValue(true);
const deleteConnection = vi.fn().mockResolvedValue(true);
const currentWorkspace = signal({ id: account.workspaceId });
const canManage = signal(true);
const loading = signal(false);
const reloadConnections = vi.fn().mockResolvedValue(undefined);
const remainingSlots = signal(10);
const connections = signal([account]);
const selectedConnection = signal(account);
const selectConnection = vi.fn().mockResolvedValue(undefined);
const extension = {
  localAccount: signal<VintedLocalAccountStatus | null | undefined>(undefined),
  installed: signal(false),
  checkingInstallation: signal(false),
  checkInstallation: vi.fn(),
};
const cloud = {
  available: vi.fn().mockResolvedValue(true),
  begin: vi.fn().mockResolvedValue({ status: 'no_capacity' }),
  resume: vi.fn().mockResolvedValue({ status: 'normal' }),
  action: vi.fn().mockResolvedValue(undefined),
};

it('öffnet die bestehende Cloud-Verbindung nach Wiederaufnahme mit Setup-ID ohne neues Konto', async () => {
  const fixture = await createFixture();
  const cloudAccount = {
    ...account,
    executionMode: 'cloud' as const,
    status: 'needs_login' as const,
  };
  connections.set([cloudAccount]);
  selectedConnection.set(cloudAccount);
  cloud.resume.mockResolvedValueOnce({
    status: 'ready',
    setup: {
      workspaceId: account.workspaceId,
      connectionId: account.connectionId,
      setupId: '37100000-0000-4000-8000-000000000031',
      state: 'reserved',
      sessionId: null,
      startActionId: null,
      startState: 'idle',
      waitReason: null,
      version: 1,
    },
  });
  await fixture.componentInstance.openLogin(cloudAccount);
  expect(fixture.componentInstance.dialog()).toMatchObject({
    mode: 'login',
    connectionId: account.connectionId,
    newAccount: false,
    cloudSetupId: '37100000-0000-4000-8000-000000000031',
    resumeCloudSetup: true,
  });
  expect(cloud.resume).toHaveBeenCalledOnce();
  expect(cloud.begin).not.toHaveBeenCalled();
  expect(createConnection).not.toHaveBeenCalled();
});
it('öffnet bei noch laufender Bereinigung keinen unvorbereiteten Login', async () => {
  const fixture = await createFixture();
  cloud.resume.mockResolvedValueOnce({ status: 'pending' });
  await fixture.componentInstance.openLogin(account);
  expect(fixture.componentInstance.dialog()).toBeNull();
  expect(cloud.begin).not.toHaveBeenCalled();
});

it('reserviert für ein bestehendes Cloudkonto eine IP und öffnet den Einrichtungsdialog', async () => {
  const fixture = TestBed.createComponent(MarketplaceAccountsComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const cloudAccount = { ...account, executionMode: 'cloud' as const };
  connections.set([cloudAccount]);
  cloud.begin.mockResolvedValueOnce({
    status: 'ready',
    setup: {
      workspaceId: account.workspaceId,
      connectionId: account.connectionId,
      setupId: '37100000-0000-4000-8000-000000000031',
      sessionId: null,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'idle',
      waitReason: null,
      version: 1,
      state: 'reserved',
    },
  });
  await fixture.componentInstance.upgrade(cloudAccount);
  expect(cloud.begin).toHaveBeenCalledWith(
    expect.objectContaining({ connectionId: account.connectionId }),
    expect.any(String),
  );
  expect(fixture.componentInstance.dialog()).toMatchObject({
    mode: 'login',
    connectionId: account.connectionId,
    cloudSetupId: '37100000-0000-4000-8000-000000000031',
  });
});

it('öffnet für ein bereits fertig eingerichtetes Cloudkonto keinen neuen Anmeldedialog', async () => {
  const fixture = TestBed.createComponent(MarketplaceAccountsComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const cloudAccount = { ...account, executionMode: 'cloud' as const };
  connections.set([cloudAccount]);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  cloud.begin.mockResolvedValueOnce({
    status: 'ready',
    setup: {
      workspaceId: account.workspaceId,
      connectionId: account.connectionId,
      setupId: '37100000-0000-4000-8000-000000000031',
      sessionId: null,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'idle',
      waitReason: null,
      version: 1,
      state: 'completed',
    },
  });
  await fixture.componentInstance.upgrade(cloudAccount);
  expect(fixture.componentInstance.dialog()).toBeNull();
  expect(navigate).toHaveBeenCalledWith(['/marketplaces/vinted/overview']);
  expect(fixture.componentInstance.cloud.setup()).toBeNull();
  fixture.destroy();
  await Promise.resolve();
  expect(cloud.action).not.toHaveBeenCalled();
});
beforeEach(() => {
  TestBed.resetTestingModule();
  vi.clearAllMocks();
  currentWorkspace.set({ id: account.workspaceId });
  canManage.set(true);
  loading.set(false);
  reloadConnections.mockResolvedValue(undefined);
  remainingSlots.set(10);
  connections.set([account]);
  selectedConnection.set(account);
  extension.localAccount.set(undefined);
  extension.installed.set(false);
  sessionStorage.clear();
  cloud.begin.mockResolvedValue({ status: 'no_capacity' });
  cloud.resume.mockResolvedValue({ status: 'normal' });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          currentUser: signal({ id: 'operator' }),
          session: signal({ access_token: 'test-token' }),
        },
      },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          connections,
          canManage,
          accountLimit: 10,
          remainingSlots,
          selectedConnection,
          selectionVersion: signal(0),
          selectConnection,
          reloadConnections,
          busy: signal(false),
          loading,
          error: signal(null),
          mutationError: signal(null),
          clearMutationError: vi.fn(),
          createConnection,
          renameConnection,
          deleteConnection,
        },
      },
      { provide: MarketplaceCloudSetupApiService, useValue: cloud },
      { provide: VintedLocalExtensionBridge, useValue: extension },
      { provide: VintedLocalExtensionStore, useValue: { error: signal(null) } },
    ],
  });
});
async function createFixture() {
  const fixture = TestBed.createComponent(MarketplaceAccountsComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  return fixture;
}
it('rendert ausschließlich Dialoge und keine zweite Kontotabelle', async () => {
  const fixture = await createFixture();
  expect(fixture.nativeElement.querySelector('app-data-table')).toBeNull();
  expect(fixture.nativeElement.querySelector('app-card')).toBeNull();
  expect(fixture.nativeElement.textContent.trim()).toBe('');
});
it('blockiert eine neue lokale Verbindung bei bekannter Browserprofilbindung', async () => {
  const fixture = await createFixture();
  extension.localAccount.set({
    boundUsername: 'profilkonto',
    boundConnectionId: '35000000-0000-4000-8000-000000000021',
    expiresAt: '2026-10-07T10:00:00.000Z',
    state: 'expired',
  });
  fixture.componentInstance.openDialog(undefined, 'local');
  fixture.componentInstance.name.setValue('Noch ein Konto');
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('@profilkonto');
  expect(fixture.nativeElement.textContent).toContain('neues Browserprofil');
  await fixture.componentInstance.save();
  expect(createConnection).not.toHaveBeenCalled();
  fixture.componentInstance.connectionMethod.setValue('cloud');
  await fixture.componentInstance.save();
  expect(cloud.begin).toHaveBeenCalledOnce();
});
it('führt die lokale Einrichtung im selben Dialog weiter und legt noch kein Konto an', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDialog(undefined, 'local');
  fixture.componentInstance.name.setValue('Mein Konto');
  fixture.detectChanges();
  const modal = fixture.nativeElement.querySelector('app-modal-shell');
  await fixture.componentInstance.save();
  extension.installed.set(true);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-modal-shell')).toBe(modal);
  expect(modal.querySelector('app-vinted-local-setup').textContent).toContain(
    'Erweiterung erkannt',
  );
  expect(createConnection).not.toHaveBeenCalled();
});
it('setzt nach dem Neuladen nur die Installation aus diesem Arbeitsbereich fort', async () => {
  const { componentInstance } = await createFixture();
  const resumeFrom = (workspaceId: string) => {
    const context = JSON.stringify(['operator', workspaceId]);
    savePendingExtensionInstallation({ context, accountName: 'Mein Konto' });
    return componentInstance.resumeLocalSetup();
  };
  expect(resumeFrom('other-workspace')).toBe(false);
  expect(componentInstance.dialog()).toBeNull();
  expect(resumeFrom(account.workspaceId)).toBe(true);
  expect(componentInstance.dialog()?.mode).toBe('local-setup');
  expect(componentInstance.name.value).toBe('Mein Konto');
});
it('wählt beim Hinzufügen standardmäßig den Cloudbrowser aus, wenn Cloud verfügbar ist', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDialog();
  fixture.detectChanges();
  expect(fixture.componentInstance.connectionMethod.value).toBe('cloud');
  const initialModal = fixture.nativeElement.querySelector('app-modal-shell');
  const rail = fixture.nativeElement.querySelector(
    'aside[aria-label="Fortschritt der Einrichtung"]',
  );
  expect(initialModal).not.toBeNull();
  expect(rail?.firstElementChild?.textContent?.trim()).toBe('');

  let resolveCloud: (result: {
    status: 'ready';
    setup: {
      workspaceId: string;
      connectionId: string;
      setupId: string;
      sessionId: null;
      startActionId: string;
      startState: 'idle';
      waitReason: null;
      version: number;
      state: 'reserved';
    };
  }) => void = () => undefined;
  cloud.begin.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolveCloud = done;
      }),
  );
  fixture.componentInstance.name.setValue('Durchgehendes Konto');
  const pending = fixture.componentInstance.save();
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-modal-shell')).toBe(initialModal);
  expect(fixture.componentInstance.activeWizardStep()).toBe(2);

  resolveCloud({
    status: 'ready',
    setup: {
      workspaceId: account.workspaceId,
      connectionId: account.connectionId,
      setupId: '37100000-0000-4000-8000-000000000039',
      sessionId: null,
      startActionId: '70000000-0000-4000-8000-000000000009',
      startState: 'idle',
      waitReason: null,
      version: 1,
      state: 'reserved',
    },
  });
  await pending;
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-modal-shell')).toBe(initialModal);
  expect(fixture.nativeElement.querySelector('app-vinted-cloud-browser')).not.toBeNull();
});
it('fällt beim Hinzufügen auf lokal zurück, wenn Cloud nicht verfügbar ist', async () => {
  cloud.available.mockResolvedValueOnce(false);
  const fixture = await createFixture();
  fixture.componentInstance.openDialog();
  fixture.detectChanges();
  expect(fixture.componentInstance.connectionMethod.value).toBe('local');
});
it('beachtet die Kontogrenze auch nach Öffnen und erlaubt weiterhin Umbenennen', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDialog();
  fixture.componentInstance.name.setValue('Elftes Konto');
  remainingSlots.set(0);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('10 Vinted-Konten');
  await fixture.componentInstance.save();
  expect(createConnection).not.toHaveBeenCalled();
  fixture.componentInstance.openDialog(account);
  fixture.componentInstance.name.setValue('Neuer Name');
  await fixture.componentInstance.save();
  expect(renameConnection).toHaveBeenCalledWith(account.connectionId, 'Neuer Name');
});
it('registriert ein neues Konto immer über eine reservierte Cloud-IP', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openRegistration();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(fixture.componentInstance.dialog()).toMatchObject({ mode: 'create', registration: true });
  expect(root.textContent).toContain('Neues Vinted-Konto registrieren');
  expect(root.textContent).not.toContain('Verbindung');
  expect(root.textContent).toContain('Weiter zur Registrierung');
  cloud.begin.mockResolvedValueOnce({
    status: 'ready',
    setup: {
      workspaceId: account.workspaceId,
      connectionId: account.connectionId,
      setupId: '37100000-0000-4000-8000-000000000032',
      sessionId: null,
      startActionId: '70000000-0000-4000-8000-000000000002',
      startState: 'idle',
      waitReason: null,
      version: 1,
      state: 'reserved',
    },
  });
  fixture.componentInstance.name.setValue('Konto Mama');
  await fixture.componentInstance.save();
  expect(createConnection).not.toHaveBeenCalled();
  expect(cloud.begin).toHaveBeenCalledWith(
    expect.objectContaining({ displayName: 'Konto Mama' }),
    expect.any(String),
  );
  expect(fixture.componentInstance.dialog()).toMatchObject({
    mode: 'login',
    registration: true,
    cloudSetupId: '37100000-0000-4000-8000-000000000032',
  });
});

it('übernimmt die gewählte Cloudmethode und zeigt bei der Reservierung einen Wartedialog', async () => {
  const fixture = await createFixture();
  let resolve: (result: { status: 'no_capacity' }) => void = () => undefined;
  cloud.begin.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fixture.componentInstance.openDialog(undefined, 'cloud');
  fixture.componentInstance.name.setValue('Cloudkonto');
  expect(fixture.componentInstance.connectionMethod.value).toBe('cloud');
  const pending = fixture.componentInstance.save();
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Cloud-Anmeldung wird vorbereitet');
  expect(fixture.nativeElement.querySelector('app-loading-indicator')).not.toBeNull();
  expect(fixture.nativeElement.querySelector('app-vinted-cloud-browser')).toBeNull();
  fixture.componentInstance.closeDialog();
  resolve({ status: 'no_capacity' });
  await pending;
  fixture.detectChanges();
  expect(fixture.componentInstance.dialog()).toBeNull();
});
it.each(['context', 'permission', 'closed'] as const)(
  'öffnet nach spätem Cloudwechsel keinen Dialog bei %s',
  async (change) => {
    const fixture = await createFixture();
    const localAccount = { ...account, executionMode: 'local' as const };
    connections.set([localAccount]);
    let resolve: (result: unknown) => void = () => undefined;
    cloud.begin.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = fixture.componentInstance.upgrade(localAccount);
    if (change === 'context') currentWorkspace.set({ id: 'other-workspace' });
    else if (change === 'permission') canManage.set(false);
    else fixture.componentInstance.closeDialog();
    resolve({
      status: 'ready',
      setup: {
        workspaceId: account.workspaceId,
        connectionId: account.connectionId,
        setupId: '37100000-0000-4000-8000-000000000031',
        sessionId: null,
        startActionId: '70000000-0000-4000-8000-000000000001',
        startState: 'idle',
        waitReason: null,
        version: 1,
        state: 'reserved',
      },
    });
    await pending;
    fixture.detectChanges();
    expect(fixture.componentInstance.dialog()).toBeNull();
  },
);
it('schließt einen offenen Dialog bei Rechteverlust', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDialog(account);
  canManage.set(false);
  fixture.detectChanges();
  expect(fixture.componentInstance.dialog()).toBeNull();
});
it.each(['rename', 'cloud'] as const)(
  'behält den autorisierten Dialog beim Neuladen nach %s und führt den nächsten Schritt aus',
  async (operation) => {
    const fixture = await createFixture();
    fixture.componentInstance.openDialog(
      operation === 'rename' ? account : undefined,
      operation === 'cloud' ? 'cloud' : undefined,
    );
    fixture.componentInstance.name.setValue('Aktualisiertes Konto');
    const originalDialog = fixture.componentInstance.dialog();
    let finishReload: () => void = () => undefined;
    const pauseReload = () => {
      loading.set(true);
      canManage.set(false);
      return new Promise<void>((resolve) => {
        finishReload = () => {
          canManage.set(true);
          loading.set(false);
          resolve();
        };
      });
    };
    if (operation === 'rename')
      renameConnection.mockImplementationOnce(async () => {
        await pauseReload();
        return true;
      });
    else {
      cloud.begin.mockResolvedValueOnce({
        status: 'ready',
        setup: {
          workspaceId: account.workspaceId,
          connectionId: account.connectionId,
          setupId: '37100000-0000-4000-8000-000000000031',
          sessionId: null,
          startActionId: '70000000-0000-4000-8000-000000000001',
          startState: 'idle',
          waitReason: null,
          version: 1,
          state: 'reserved',
        },
      });
      reloadConnections.mockImplementationOnce(pauseReload);
    }
    const pending = fixture.componentInstance.save();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    const dialogDuringReload = fixture.componentInstance.dialog();
    const checkingDuringReload = fixture.componentInstance.checkingCloud();
    const nameDuringReload = fixture.componentInstance.name.value;
    finishReload();
    await pending;
    expect(dialogDuringReload).toBe(originalDialog);
    expect(nameDuringReload).toBe('Aktualisiertes Konto');
    if (operation === 'rename') expect(fixture.componentInstance.dialog()).toBeNull();
    else {
      expect(checkingDuringReload).toBe(true);
      expect(fixture.componentInstance.dialog()?.mode).toBe('login');
    }
  },
);
it('öffnet während des Ladens ohne bestätigten Zugriff keinen neuen Dialog', async () => {
  const fixture = await createFixture();
  loading.set(true);
  canManage.set(false);
  fixture.componentInstance.openDialog();
  fixture.detectChanges();
  expect(fixture.componentInstance.dialog()).toBeNull();
});
it.each(['local', 'cloud', 'rename', 'delete'] as const)(
  'sperrt Eingaben und Schreibaufrufe während eines Neuladens für %s',
  async (operation) => {
    const fixture = await createFixture();
    if (operation === 'delete') fixture.componentInstance.openDelete(account);
    else
      fixture.componentInstance.openDialog(
        operation === 'rename' ? account : undefined,
        operation === 'cloud' ? 'cloud' : 'local',
      );
    fixture.componentInstance.name.setValue('Beibehaltenes Konto');
    loading.set(true);
    canManage.set(false);
    fixture.detectChanges();
    const nameDisabled = fixture.componentInstance.name.disabled;
    const methodDisabled = fixture.componentInstance.connectionMethod.disabled;
    const submitButton =
      operation === 'delete'
        ? ([...fixture.nativeElement.querySelectorAll('button')].find((button: HTMLButtonElement) =>
            button.textContent?.includes('Verknüpfung entfernen'),
          ) as HTMLButtonElement | undefined)
        : (fixture.nativeElement.querySelector(
            'button[type="submit"]',
          ) as HTMLButtonElement | null);
    const submitDisabled = submitButton?.disabled;
    if (operation === 'delete') await fixture.componentInstance.confirmDelete();
    else await fixture.componentInstance.save();
    canManage.set(true);
    loading.set(false);
    fixture.detectChanges();
    expect(nameDisabled).toBe(true);
    expect(methodDisabled).toBe(true);
    expect(submitDisabled).toBe(true);
    expect(createConnection).not.toHaveBeenCalled();
    expect(renameConnection).not.toHaveBeenCalled();
    expect(deleteConnection).not.toHaveBeenCalled();
    expect(cloud.begin).not.toHaveBeenCalled();
    expect(fixture.componentInstance.checkingCloud()).toBe(false);
    expect(fixture.componentInstance.name.enabled).toBe(true);
  },
);
it('beendet die Cloudprüfanzeige auch bei einem währenddessen gestarteten Neuladen', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDialog(undefined, 'cloud');
  fixture.componentInstance.name.setValue('Cloudkonto');
  cloud.begin.mockImplementationOnce(async () => {
    loading.set(true);
    canManage.set(false);
    return { status: 'no_capacity' };
  });
  await fixture.componentInstance.save();
  const checkingDuringReload = fixture.componentInstance.checkingCloud();
  canManage.set(true);
  loading.set(false);
  fixture.detectChanges();
  expect(checkingDuringReload).toBe(false);
  expect(fixture.componentInstance.checkingCloud()).toBe(false);
  expect(fixture.componentInstance.dialog()?.mode).toBe('create');
});
it('beendet mit einer alten Cloudantwort keine neu gestartete Cloudprüfung', async () => {
  const fixture = await createFixture();
  const responses: ((result: { status: 'no_capacity' }) => void)[] = [];
  cloud.begin.mockImplementation(
    () =>
      new Promise((resolve) => {
        responses.push(resolve);
      }),
  );
  fixture.componentInstance.openDialog(undefined, 'cloud');
  fixture.componentInstance.name.setValue('Erste Prüfung');
  const firstRequest = fixture.componentInstance.save();
  fixture.componentInstance.closeDialog();
  fixture.componentInstance.openDialog(undefined, 'cloud');
  fixture.componentInstance.name.setValue('Neue Prüfung');
  const secondRequest = fixture.componentInstance.save();
  expect(responses).toHaveLength(2);
  responses[0]?.({ status: 'no_capacity' });
  await firstRequest;
  const secondChecking = fixture.componentInstance.checkingCloud();
  responses[1]?.({ status: 'no_capacity' });
  await secondRequest;
  expect(secondChecking).toBe(true);
  expect(fixture.componentInstance.checkingCloud()).toBe(false);
  expect(fixture.componentInstance.dialog()?.mode).toBe('create');
  expect(fixture.componentInstance.name.value).toBe('Neue Prüfung');
});
it('schließt auch während des Ladens bei einem Workspacewechsel', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDialog(account);
  loading.set(true);
  canManage.set(false);
  currentWorkspace.set({ id: 'other-workspace' });
  fixture.detectChanges();
  expect(fixture.componentInstance.dialog()).toBeNull();
});
it.each(['context', 'permission', 'closed'] as const)(
  'öffnet nach später Kontoauswahl keinen Anmeldedialog bei %s',
  async (change) => {
    const fixture = await createFixture();
    let finishSelection: () => void = () => undefined;
    selectConnection.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSelection = resolve;
        }),
    );
    const pending = fixture.componentInstance.openLogin(account);
    if (change === 'context') currentWorkspace.set({ id: 'other-workspace' });
    else if (change === 'permission') canManage.set(false);
    else fixture.componentInstance.closeDialog();
    finishSelection();
    await pending;
    expect(fixture.componentInstance.dialog()).toBeNull();
  },
);
it('öffnet eine bestätigte Anmeldung für das aktuelle Konto', async () => {
  const fixture = await createFixture();
  await fixture.componentInstance.openLogin(account);
  expect(fixture.componentInstance.dialog()?.mode).toBe('login');
  expect(fixture.componentInstance.dialog()?.connectionId).toBe(account.connectionId);
});
it('beschreibt das Entfernen ausschließlich als Flipbase-Verknüpfung', async () => {
  const fixture = await createFixture();
  fixture.componentInstance.openDelete(account);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Verknüpfung');
  expect(fixture.nativeElement.textContent).toContain(
    'Browserprofil und Dein Vinted-Konto bleiben erhalten',
  );
  expect(fixture.nativeElement.textContent).not.toContain('Browserprofil werden entfernt');
});
it.each(['create', 'delete'] as const)(
  'erfüllt die AXE-Prüfung für den Dialog %s',
  async (mode) => {
    const fixture = await createFixture();
    if (mode === 'create') fixture.componentInstance.openDialog();
    else fixture.componentInstance.openDelete(account);
    fixture.detectChanges();
    const result = await axe.run(fixture.nativeElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  },
);
it('zeigt bei fehlender IP den Hinweis und lässt lokale Einrichtung ohne Browserdialog zu', async () => {
  const fixture = TestBed.createComponent(MarketplaceAccountsComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.componentInstance.openDialog();
  fixture.componentInstance.name.setValue('Cloudtest');
  fixture.componentInstance.connectionMethod.setValue('cloud');
  await fixture.componentInstance.save();
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain(
    'Aktuell ist keine weitere Cloud-Verbindung verfügbar.',
  );
  expect(fixture.nativeElement.querySelector('app-vinted-cloud-browser')).toBeNull();
  expect(createConnection).not.toHaveBeenCalled();
  expect(fixture.componentInstance.connectionMethod.enabled).toBe(true);
});
it('meldet einen gescheiterten Wechsel ohne offenen Dialog als Toast statt als breiten Hinweis', async () => {
  const fixture = TestBed.createComponent(MarketplaceAccountsComponent);
  const toasts = TestBed.inject(ToastService);
  toasts.toasts().forEach((toast) => toasts.dismiss(toast.id));
  fixture.detectChanges();
  await fixture.whenStable();
  cloud.begin.mockRejectedValue(new Error(CLOUD_SWITCH_BLOCKED_MESSAGE));
  try {
    await fixture.componentInstance.upgrade(account);
    await fixture.componentInstance.upgrade(account);
  } finally {
    cloud.begin.mockReset();
    cloud.begin.mockResolvedValue({ status: 'no_capacity' });
  }
  fixture.detectChanges();
  expect(toasts.toasts()).toEqual([
    expect.objectContaining({
      type: 'error',
      title: 'Wechsel zur Cloud nicht möglich',
      description: CLOUD_SWITCH_BLOCKED_MESSAGE,
    }),
  ]);
  expect(fixture.nativeElement.querySelector('app-notice-banner')).toBeNull();
  expect(fixture.componentInstance.dialog()).toBeNull();
  toasts.toasts().forEach((toast) => toasts.dismiss(toast.id));
});

let restore: (() => void) | undefined;
it('verlinkt bei einer Downgrade-Sperre auf den geplanten Wechsel statt auf einen IP-Prüffehler', async () => {
  const fixture = await createFixture();
  cloud.begin.mockRejectedValueOnce(new Error(CLOUD_SUBSCRIPTION_CHANGE_MESSAGE));
  await fixture.componentInstance.upgrade(account);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.textContent).toContain(CLOUD_SUBSCRIPTION_CHANGE_MESSAGE);
  const link = element.querySelector<HTMLAnchorElement>('a[href="/settings/subscription"]');
  expect(link?.textContent).toContain('Wechsel in den Aboeinstellungen aufheben');
  expect(fixture.componentInstance.dialog()).toBeNull();
});

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: MarketplaceAccountHeaderComponent,
      path: 'src/app/features/marketplaces/shared/components/marketplace-account-header/marketplace-account-header.component.ts',
    },
    {
      type: MarketplaceAccountsComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/marketplace-accounts/marketplace-accounts.component.ts',
    },
    {
      type: VintedLocalSetupComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-local-setup/vinted-local-setup.component.ts',
    },
    {
      type: VintedCloudBrowserComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-cloud-browser/vinted-cloud-browser.component.ts',
    },
    {
      type: MarketplaceSyncProgressComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/marketplace-sync-progress/marketplace-sync-progress.component.ts',
    },
    { type: ModalDialogDirective, path: 'src/app/shared/directives/modal-dialog.directive.ts' },
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: LoadingIndicatorComponent,
      path: 'src/app/shared/components/loading-indicator/loading-indicator.component.ts',
    },
    { type: CardComponent, path: 'src/app/shared/components/card/card.component.ts' },
    {
      type: DataTableComponent,
      path: 'src/app/shared/components/data-table/data-table.component.ts',
    },
    {
      type: CustomSearchInputComponent,
      path: 'src/app/shared/components/custom-search-input/custom-search-input.component.ts',
    },
    {
      type: TableColumnMenuComponent,
      path: 'src/app/shared/components/table-column-menu/table-column-menu.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
    },
    {
      type: TableActionButtonComponent,
      path: 'src/app/shared/components/table-action-button/table-action-button.component.ts',
    },
    {
      type: TextFieldComponent,
      path: 'src/app/shared/components/text-field/text-field.component.ts',
    },
    {
      type: CustomSelectComponent,
      path: 'src/app/shared/components/custom-select/custom-select.component.ts',
    },
    {
      type: CustomCheckboxComponent,
      path: 'src/app/shared/components/custom-checkbox/custom-checkbox.component.ts',
    },
    {
      type: FormFieldComponent,
      path: 'src/app/shared/components/form-field/form-field.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
