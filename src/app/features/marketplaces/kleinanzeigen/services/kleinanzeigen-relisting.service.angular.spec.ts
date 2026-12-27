import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { KleinanzeigenAccountService } from './kleinanzeigen-account.service';
import { KleinanzeigenExtensionBridge } from './kleinanzeigen-extension-bridge';
import { KleinanzeigenActionStore } from './kleinanzeigen-action.store';
import { KleinanzeigenRelistingService } from './kleinanzeigen-relisting.service';
import type { MarketplaceOverviewSection } from '../../overview/services/marketplace-overview.store';

describe('Ausgewählte Kleinanzeigen neu inserieren', () => {
  const auth = { currentUser: signal<{ id: string } | null>({ id: 'owner' }) };
  const workspace = { currentWorkspace: signal({ id: 'workspace', archived_at: null }) };
  const accounts = { readAccounts: vi.fn(), requestSync: vi.fn() };
  const extension = {
    relistingAvailable: signal(true),
    updateRequired: signal(false),
    ensureCurrent: vi.fn().mockResolvedValue(undefined),
    relist: vi.fn(),
    deleteListing: vi.fn(),
    relistingAttempts: vi.fn(),
    synchronize: vi.fn(),
  };
  const confirmation = { frage: vi.fn() };
  const reference = {
    platform: 'kleinanzeigen' as const,
    workspaceId: 'workspace',
    connectionId: '9',
    externalId: '11',
  };
  const section: MarketplaceOverviewSection = {
    account: {
      ...reference,
      displayName: 'Privat',
      status: 'connected',
      activeCount: 2,
      listingCount: 2,
      observedAt: null,
      completeness: 'complete',
      supportsSearch: true,
      supportsStatus: true,
      canEdit: true,
      error: null,
    },
    query: { state: 'all', search: '', limit: 25 },
    expanded: true,
    loading: false,
    error: null,
    history: [],
    page: null,
    selection: [reference, { ...reference, externalId: '12' }],
  };
  beforeEach(() => {
    vi.clearAllMocks();
    auth.currentUser.set({ id: 'owner' });
    workspace.currentWorkspace.set({ id: 'workspace', archived_at: null });
    accounts.readAccounts.mockResolvedValue({
      canManage: true,
      accounts: [
        {
          workspaceId: 'workspace',
          connectionId: '9',
          accountType: 'private',
          status: 'connected',
          localGrant: { active: true, canPublish: true, generation: 2 },
        },
      ],
    });
    accounts.requestSync.mockResolvedValue({ id: 'run' });
    confirmation.frage.mockResolvedValue(true);
    extension.relistingAvailable.set(true);
    extension.updateRequired.set(false);
    extension.relistingAttempts.mockResolvedValue([]);
    extension.synchronize.mockResolvedValue(undefined);
    extension.relist.mockImplementation(async (_scope, externalId) => ({
      externalId,
      outcome: 'confirmed',
      newExternalId: '99',
    }));
    TestBed.configureTestingModule({
      providers: [
        KleinanzeigenRelistingService,
        { provide: AuthService, useValue: auth },
        { provide: WorkspaceService, useValue: workspace },
        { provide: KleinanzeigenAccountService, useValue: accounts },
        { provide: KleinanzeigenExtensionBridge, useValue: extension },
        { provide: ConfirmDialogService, useValue: confirmation },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());
  it('führt bereits vor dem Löschstart auftretende Versionsfehler als fehlgeschlagene Aktion auf', async () => {
    const service = TestBed.inject(KleinanzeigenRelistingService);
    const store = TestBed.inject(KleinanzeigenActionStore);
    extension.ensureCurrent.mockRejectedValueOnce(
      new Error('Aktualisiere die Flipbase-Erweiterung.'),
    );
    extension.updateRequired.set(true);
    expect(await service.remove(deletable, reference)).toBe(false);
    expect(store.entries()).toHaveLength(1);
    expect(store.entries()[0]).toMatchObject({
      state: 'error',
      operation: 'delete',
      requiresExtensionUpdate: true,
    });
    expect(store.hasFailure()).toBe(true);
    expect(extension.deleteListing).not.toHaveBeenCalled();
    expect(confirmation.frage).not.toHaveBeenCalled();
  });
  it('startet bei veralteter Erweiterung weder Bestätigung noch Anbieteraktion', async () => {
    extension.ensureCurrent.mockRejectedValueOnce(new Error('Erweiterung veraltet'));
    const service = TestBed.inject(KleinanzeigenRelistingService);
    expect(await service.run(section)).toBe(false);
    expect(service.error()).toBe('Erweiterung veraltet');
    expect(confirmation.frage).not.toHaveBeenCalled();
    expect(extension.relist).not.toHaveBeenCalled();
  });
  it('verarbeitet bestätigte Auswahl nacheinander und gleicht den Bestand erst danach ab', async () => {
    const service = TestBed.inject(KleinanzeigenRelistingService);
    expect(await service.run(section)).toBe(true);
    expect(extension.relist.mock.calls.map((call) => call[1])).toEqual(['11', '12']);
    expect(confirmation.frage).toHaveBeenCalledTimes(1);
    expect(service.results().map((value) => value.message)).toEqual([
      'Neu inseriert',
      'Neu inseriert',
    ]);
    expect(accounts.requestSync).toHaveBeenCalledTimes(1);
  });
  it('stoppt die Auswahl bei unklarem Ausgang ohne falschen Erfolg oder weiteren Auftrag', async () => {
    extension.relist.mockResolvedValue({ externalId: '11', outcome: 'outcome_unknown' });
    const service = TestBed.inject(KleinanzeigenRelistingService);
    expect(await service.run(section)).toBe(false);
    expect(extension.relist).toHaveBeenCalledTimes(1);
    expect(service.results()[0].message).toContain('kein zweites Inserat');
    expect(accounts.requestSync).not.toHaveBeenCalled();
  });
  it('löscht bei abgebrochener Bestätigung oder fremder Auswahl keine Anzeige', async () => {
    confirmation.frage.mockResolvedValue(false);
    const service = TestBed.inject(KleinanzeigenRelistingService);
    await service.run(section);
    confirmation.frage.mockResolvedValue(true);
    await service.run({ ...section, selection: [{ ...reference, connectionId: '10' }] });
    expect(extension.relist).not.toHaveBeenCalled();
  });
  it('startet nach Abmeldung während einer laufenden Anzeige keinen Folgeauftrag', async () => {
    extension.relist.mockImplementation(async () => {
      auth.currentUser.set(null);
      return { externalId: '11', outcome: 'confirmed', newExternalId: '99' };
    });
    const service = TestBed.inject(KleinanzeigenRelistingService);
    await service.run(section);
    expect(extension.relist).toHaveBeenCalledTimes(1);
    expect(service.results()).toEqual([]);
    expect(accounts.requestSync).not.toHaveBeenCalled();
  });
  const deletable: MarketplaceOverviewSection = {
    ...section,
    page: {
      total: 1,
      nextCursor: null,
      completeness: 'complete',
      items: [
        {
          reference,
          title: 'Jacke',
          state: 'active',
          priceCents: 1200,
          currency: 'EUR',
          imageUrl: null,
          publishedAt: null,
          actions: [],
          detailLink: null,
          externalUrl: null,
          editLink: null,
        },
      ],
    },
  };
  it('löscht nur die bestätigte einzelne Anzeige und gleicht danach ab', async () => {
    extension.deleteListing.mockResolvedValue(undefined);
    const service = TestBed.inject(KleinanzeigenRelistingService);
    expect(await service.remove(deletable, reference)).toBe(true);
    expect(confirmation.frage).toHaveBeenCalledWith(
      expect.objectContaining({ titel: 'Inserat endgültig löschen?' }),
    );
    expect(extension.deleteListing).toHaveBeenCalledWith(
      { workspaceId: 'workspace', connectionId: '9', generation: 2 },
      '11',
      'Jacke',
    );
    expect(accounts.requestSync).toHaveBeenCalledTimes(1);
    expect(extension.relist).not.toHaveBeenCalled();
  });
  it('löscht nach Abbruch oder mit fremdem Konto nichts', async () => {
    confirmation.frage.mockResolvedValue(false);
    const service = TestBed.inject(KleinanzeigenRelistingService);
    expect(await service.remove(deletable, reference)).toBe(false);
    confirmation.frage.mockResolvedValue(true);
    expect(await service.remove(deletable, { ...reference, connectionId: 'foreign' })).toBe(false);
    expect(extension.deleteListing).not.toHaveBeenCalled();
  });
  it.each([
    ['Die Löschung ist unklar.', 'unklar'],
    [
      'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
      'Die Verbindung zur Erweiterung wurde unterbrochen.',
    ],
  ])(
    'meldet die unbestätigte Löschung auf Deutsch und ohne zweiten Versuch: %s',
    async (error, expected) => {
      extension.deleteListing.mockRejectedValue(new Error(error));
      const service = TestBed.inject(KleinanzeigenRelistingService);
      expect(await service.remove(deletable, reference)).toBe(false);
      expect(extension.deleteListing).toHaveBeenCalledTimes(1);
      expect(service.error()).toContain(expected);
      expect(TestBed.inject(KleinanzeigenActionStore).entries()[0]).toMatchObject({
        state: 'error',
        operation: 'delete',
        message: expect.stringContaining(expected),
      });
      expect(accounts.requestSync).not.toHaveBeenCalled();
    },
  );
  it('entfernt bestätigte Vorgänge aus der offenen Auswahl', async () => {
    extension.relistingAttempts.mockResolvedValue([
      { externalId: '11', title: 'Jacke', phase: 'confirmed' },
      { externalId: '12', title: 'Hose', phase: 'deleted' },
    ]);
    const service = TestBed.inject(KleinanzeigenRelistingService);
    await service.loadPending(section);
    expect(service.pending().map((value) => value.externalId)).toEqual(['12']);
  });
  it('widerruft eine bestätigte Löschung nicht bei anschließend fehlgeschlagenem Bestandsabgleich', async () => {
    extension.deleteListing.mockResolvedValue(undefined);
    accounts.requestSync.mockRejectedValue(new Error('offline'));
    const service = TestBed.inject(KleinanzeigenRelistingService);
    expect(await service.remove(deletable, reference)).toBe(true);
    expect(service.error()).toContain('Inserat gelöscht');
    expect(extension.deleteListing).toHaveBeenCalledTimes(1);
  });
  it('behält angehaltene Vorgänge bis zum belegten Abschluss und entfernt danach den Hinweis', async () => {
    extension.relist.mockResolvedValue({ externalId: '11', outcome: 'outcome_unknown' });
    const service = TestBed.inject(KleinanzeigenRelistingService);
    await service.run(section);
    expect(service.error()).toContain('Ergebnis noch unklar');
    extension.relistingAttempts.mockResolvedValue([
      { externalId: '11', title: 'Jacke', phase: 'confirmed' },
    ]);
    await service.loadPending(section);
    expect(service.error()).toBeNull();
    expect(service.pending()).toEqual([]);
  });
});
