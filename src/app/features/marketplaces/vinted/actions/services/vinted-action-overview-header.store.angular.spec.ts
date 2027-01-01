import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { AppDisplayPreferencesService } from '../../../../../core/services/app-display-preferences.service';
import { createMarketplaceFixtures } from '../../../shared/testing/marketplace-fixtures';
import type { VintedAction } from '../models/vinted-action-overview';
import {
  MarketplaceApiError,
  MarketplaceApiService,
} from '../../../shared/services/marketplace-api.service';
import { VintedActionOverviewApiService } from './vinted-action-overview-api.service';
import {
  VintedActionOverviewHeaderStore,
  vintedActionDismissKey,
  vintedListingDismissKey,
} from './vinted-action-overview-header.store';
import { VintedListingJobService } from '../../listings/services/vinted-listing-job.service';
import type { VintedListingJob } from '../../listings/models/vinted-listing-job';
import { VintedListingDraftService } from '../../listings/services/vinted-listing-draft.service';
import { VintedListingActionOverviewComponent } from '../components/vinted-listing-action-overview/vinted-listing-action-overview.component';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { VintedListingOperationStore } from '../../listings/services/vinted-listing-operation.store';
import { VintedUncertainPublicationService } from '../../listings/services/vinted-uncertain-publication.service';
import { ConfirmDialogService } from '../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';

const accounts = createMarketplaceFixtures().connections;
const action: VintedAction = {
  id: 'negotiation:job',
  sourceId: 'job',
  source: 'negotiation',
  isAutomated: false,
  kind: 'accept',
  state: 'running',
  conversationId: null,
  messageId: null,
  offerId: null,
  partnerName: 'Anna',
  itemTitle: null,
  priceCents: 2000,
  currency: 'EUR',
  textPreview: null,
  createdAt: '2026-10-27T10:00:00Z',
  updatedAt: '2026-10-27T10:00:00Z',
  errorCode: null,
};
let enabled = signal(false);
let user = signal<{ id: string } | null>({ id: 'user-a' });
let workspace = signal({ id: accounts[0].workspaceId, archived_at: null as string | null });
let list: ReturnType<typeof vi.fn>;
let read: ReturnType<typeof vi.fn>;
let readListingJobs: ReturnType<typeof vi.fn>;
let listen: ReturnType<typeof vi.fn>;
async function settle() {
  TestBed.tick();
  for (let index = 0; index < 20; index++) await Promise.resolve();
  TestBed.tick();
}
beforeEach(() => {
  enabled = signal(false);
  user = signal({ id: 'user-a' });
  workspace = signal({ id: accounts[0].workspaceId, archived_at: null });
  list = vi.fn().mockResolvedValue({ canManage: true, connections: accounts.slice(0, 2) });
  readListingJobs = vi.fn().mockResolvedValue([]);
  listen = vi.fn(() => vi.fn());
  read = vi.fn().mockResolvedValue({
    actions: [
      action,
      { ...action, id: 'queued', state: 'queued' },
      { ...action, id: 'done', state: 'succeeded' },
    ],
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: user, session: signal(null) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: workspace, canManageMarketplaceAccounts: signal(true) },
      },
      { provide: AppDisplayPreferencesService, useValue: { actionOverviewEnabled: enabled } },
      { provide: MarketplaceApiService, useValue: { listConnections: list } },
      { provide: VintedActionOverviewApiService, useValue: { read } },
      { provide: VintedListingDraftService, useValue: {} },
      {
        provide: VintedListingJobService,
        useValue: {
          list: readListingJobs,
          listen,
          authenticate: vi.fn(),
        },
      },
    ],
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  localStorage.clear();
});
describe('Appweite laufende Vinted-Aktionen', () => {
  it('zeigt in der echten Auftragsübersicht Vorbereitung, bestätigte Planung und Inserieren getrennt', async () => {
    const now = Date.now();
    const job: VintedListingJob = {
      id: '30',
      workspaceId: accounts[0].workspaceId,
      connectionId: accounts[0].connectionId,
      draftId: '20',
      draftRevision: 1,
      executionMode: 'cloud',
      externalAccountId: '123',
      action: 'publish',
      state: 'queued',
      version: 1,
      scheduledAt: new Date(now + 299000).toISOString(),
      timeZone: 'Europe/Berlin',
      latePolicy: 'pause_after_30_minutes',
      errorCode: null,
      externalId: null,
      providerState: null,
      verifiedAt: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      replacesJobId: null,
      relistExternalId: '456',
      relistDeletedAt: null,
    };
    const entry = signal<{ job: VintedListingJob; accountName: string }>({
      job,
      accountName: 'Konto',
    });
    const component = TestBed.runInInjectionContext(
      () => new VintedListingActionOverviewComponent(),
    );
    vi.spyOn(component, 'entry').mockImplementation(() => entry());
    expect(component.row()).toMatchObject({
      label: 'Wird vorbereitet',
      indicator: 'running',
      planned: false,
    });
    entry.set({ job: { ...job, state: 'writing' }, accountName: 'Konto' });
    expect(component.row().label).toBe('Wird vorbereitet');
    entry.set({
      job: { ...job, relistDeletedAt: new Date(now).toISOString() },
      accountName: 'Konto',
    });
    expect(component.row()).toMatchObject({
      label: 'Wird in 5 Minuten relistet',
      indicator: 'paused',
      planned: true,
    });
    entry.set({
      job: { ...job, state: 'writing', relistDeletedAt: new Date(now).toISOString() },
      accountName: 'Konto',
    });
    expect(component.row()).toMatchObject({
      label: 'Wird inseriert',
      indicator: 'running',
      planned: false,
    });
    entry.set({ job: { ...job, state: 'failed' }, accountName: 'Konto' });
    expect(component.row()).toMatchObject({ label: 'Fehlgeschlagen', indicator: 'error' });
    const overview = TestBed.inject(VintedActionOverviewHeaderStore);
    vi.spyOn(overview, 'context').mockReturnValue('scope');
    vi.spyOn(overview, 'refresh').mockResolvedValue(undefined);
    const cancel = vi
      .fn()
      .mockImplementation(async (value: VintedListingJob) => ({ ...value, state: 'cancelled' }));
    Object.assign(TestBed.inject(VintedListingJobService), { cancel });
    const release = vi.spyOn(TestBed.inject(VintedListingOperationStore), 'releaseRelisting');
    entry.set({ job, accountName: 'Konto' });
    await component.cancel(job);
    expect(release).toHaveBeenCalledOnce();
    release.mockClear();
    const deleted = { ...job, relistDeletedAt: new Date(now).toISOString() };
    const failed: VintedListingJob = { ...deleted, state: 'failed' };
    entry.set({ job: failed, accountName: 'Konto' });
    expect(component.row()).toMatchObject({
      resumable: true,
      discardable: false,
      dismissible: false,
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await component.resume(failed);
    expect(navigate).toHaveBeenCalledWith([
      '/marketplaces/vinted/listings/relist-plan',
      deleted.id,
    ]);
    entry.set({ job: { ...deleted, state: 'outcome_unknown' }, accountName: 'Konto' });
    expect(component.row().resumable).toBe(false);
    entry.set({
      job: {
        ...deleted,
        state: 'outcome_unknown',
        stage: 'save_mismatch_photo_order',
        errorCode: 'provider_unconfirmed_saved_item_mismatch',
        confirmationPending: false,
      },
      accountName: 'Konto',
    });
    expect(component.row()).toMatchObject({
      label: 'Die Reihenfolge der Fotos weicht bei Vinted ab',
      indicator: 'error',
      resumable: false,
      reconcilable: false,
    });
    entry.set({ job: deleted, accountName: 'Konto' });
    await component.cancel(deleted);
    expect(release).not.toHaveBeenCalled();
  });
  it('meldet beobachtete Abschlüsse einmalig als kurze Toasts und entfernt sie aus den Aktionen', async () => {
    vi.useFakeTimers();
    try {
      enabled.set(true);
      const store = TestBed.inject(VintedActionOverviewHeaderStore);
      await settle();
      const toast = TestBed.inject(ToastService);
      expect(toast.toasts()).toEqual([]);
      read.mockResolvedValue({ actions: [{ ...action, state: 'succeeded' }] });
      await vi.advanceTimersByTimeAsync(5_000);
      await settle();
      expect(store.count()).toBe(0);
      expect(store.groups()).toEqual([]);
      expect(toast.toasts().map(({ title }) => title)).toEqual([
        'Angebot angenommen',
        'Angebot angenommen',
      ]);
      await store.refresh();
      expect(toast.toasts()).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(toast.toasts()).toEqual([]);
      await vi.advanceTimersByTimeAsync(5_000);
      await settle();
      expect(store.groups()).toEqual([]);
      expect(toast.toasts()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([false, true])(
    'zeigt Kontoabgleiche nicht in der Kopfzeile und schließt sie ohne Toast ab (automatisch: %s)',
    async (isAutomated) => {
      enabled.set(true);
      const syncAction: VintedAction = {
        ...action,
        id: 'sync:job',
        source: 'sync',
        kind: 'sync',
        isAutomated,
      };
      read.mockResolvedValue({ actions: [syncAction] });
      const store = TestBed.inject(VintedActionOverviewHeaderStore);
      await settle();
      expect(store.count()).toBe(0);
      expect(store.hasRunning()).toBe(false);
      expect(store.groups()).toEqual([]);
      read.mockResolvedValue({ actions: [{ ...syncAction, state: 'succeeded' }] });
      await store.refresh();
      expect(store.groups()).toEqual([]);
      expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    },
  );
  it('meldet einen neu beobachteten Fehler beim Kontoabgleich einmalig als Toast', async () => {
    enabled.set(true);
    list.mockResolvedValue({ canManage: true, connections: accounts.slice(0, 1) });
    const syncAction: VintedAction = {
      ...action,
      id: 'sync:job',
      source: 'sync',
      kind: 'sync',
      isAutomated: true,
      updatedAt: new Date().toISOString(),
    };
    const oldFailure: VintedAction = { ...syncAction, id: 'sync:old', state: 'failed' };
    read.mockResolvedValue({ actions: [syncAction, oldFailure] });
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    const toasts = TestBed.inject(ToastService);
    await settle();
    expect(toasts.toasts()).toEqual([]);
    read.mockResolvedValue({ actions: [{ ...syncAction, state: 'failed' }, oldFailure] });
    await store.refresh();
    expect(toasts.toasts()).toEqual([
      expect.objectContaining({ title: 'Aktualisierung fehlgeschlagen' }),
    ]);
    expect(store.groups()).toEqual([]);
    await store.refresh();
    expect(toasts.toasts()).toHaveLength(1);
  });
  it('behält beim erneuten Abruf den geladenen Stand statt eines Ladehinweises', async () => {
    enabled.set(true);
    read.mockResolvedValue({ actions: [] });
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(store.loaded()).toBe(true);
    let finish: ((value: { actions: VintedAction[] }) => void) | undefined;
    read.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    void store.refresh();
    await settle();
    expect(store.loading()).toBe(true);
    expect(store.loaded()).toBe(true);
    finish?.({ actions: [] });
  });
  it('liest nach Rückkehr ins Fenster den aktuellen Stand ohne manuellen Button', async () => {
    enabled.set(true);
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    read.mockResolvedValue({ actions: [] });
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(store.count()).toBe(0);
  });
  it('liest nach Aktivierung wartende und laufende Vorgänge aus allen Konten', async () => {
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(list).not.toHaveBeenCalled();
    enabled.set(true);
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(store.count()).toBe(4);
    expect(store.groups().map((group) => group.accountName)).toEqual(
      accounts.slice(0, 2).map((account) => account.displayName),
    );
    const queued = { ...action, id: 'queued', state: 'queued' };
    expect(store.groups().flatMap((group) => group.actions)).toEqual([
      action,
      queued,
      action,
      queued,
    ]);
  });
  it('liest bei deaktivierter Übersicht nur die Inserataufträge des sichtbaren Menüs', async () => {
    vi.useFakeTimers();
    try {
      const store = TestBed.inject(VintedActionOverviewHeaderStore);
      await settle();
      expect(readListingJobs).not.toHaveBeenCalled();
      store.menuState.set('idle');
      await settle();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(readListingJobs).toHaveBeenCalledExactlyOnceWith(accounts[0].workspaceId);
      store.menuState.set('active');
      await settle();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(readListingJobs).toHaveBeenCalledTimes(2);
      expect(read).not.toHaveBeenCalled();
      enabled.set(true);
      await settle();
      expect(store.count()).toBe(4);
      enabled.set(false);
      expect(store.groups()).toEqual([]);
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      store.menuState.set('hidden');
      await settle();
      readListingJobs.mockClear();
      await store.refresh();
      expect(readListingJobs).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it('merkt sich das Leeren nur für die aktuelle Person und den aktuellen Workspace', () => {
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    const workspaceA = workspace();
    const clearedAt = Date.now() + 1_000;
    store.clearActionHistory(clearedAt);
    expect(store.actionHistoryCutoff()).toBe(clearedAt);
    workspace.set({ ...workspaceA, id: 'other-workspace' });
    expect(store.actionHistoryCutoff()).toBeLessThan(clearedAt);
    workspace.set(workspaceA);
    user.set({ id: 'other-user' });
    expect(store.actionHistoryCutoff()).toBeLessThan(clearedAt);
    user.set({ id: 'user-a' });
    expect(store.actionHistoryCutoff()).toBe(clearedAt);
  });
  it('übernimmt laufende Inserataufträge nach dem Abschluss in den Verlauf und meldet den Erfolg einmal', async () => {
    enabled.set(true);
    const pending: VintedListingJob = {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      workspaceId: accounts[0].workspaceId,
      connectionId: accounts[0].connectionId,
      draftId: 'bbbb2222-2222-4222-8222-222222222222',
      draftRevision: 1,
      executionMode: 'cloud',
      externalAccountId: '123',
      action: 'publish',
      state: 'queued',
      version: 1,
      scheduledAt: null,
      timeZone: null,
      latePolicy: 'pause_after_30_minutes',
      errorCode: null,
      externalId: null,
      providerState: null,
      verifiedAt: null,
      createdAt: '2026-10-27T10:00:00Z',
      updatedAt: '2026-10-27T10:00:00Z',
      replacesJobId: null,
    };
    readListingJobs.mockResolvedValueOnce([pending]);
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(store.listings().map(({ job }) => job.id)).toEqual([pending.id]);
    expect(store.count()).toBe(5);
    expect(store.hasRunning()).toBe(true);
    const onChange = listen.mock.calls[0]?.[2] as (() => void) | undefined;
    expect(onChange).toBeTypeOf('function');
    readListingJobs.mockResolvedValue([
      { ...pending, state: 'confirmed', providerState: 'active', version: 2 },
    ]);
    onChange?.();
    await settle();
    expect(store.listings().map(({ job }) => job.state)).toEqual(['confirmed']);
    const toast = TestBed.inject(ToastService);
    expect(toast.toasts()).toMatchObject([{ type: 'success', title: 'Veröffentlicht' }]);
    await store.refresh();
    expect(store.listings().map(({ job }) => job.id)).toEqual([pending.id]);
    expect(toast.toasts()).toHaveLength(1);
    expect(store.count()).toBe(4);
    read.mockResolvedValue({ actions: [] });
    readListingJobs.mockResolvedValue([
      { ...pending, state: 'queued', scheduledAt: '2026-11-01T10:00:00Z' },
    ]);
    await store.refresh();
    expect(store.hasRunning()).toBe(false);
    readListingJobs.mockResolvedValue([{ ...pending, state: 'claimed' }]);
    await store.refresh();
    await settle();
    expect(store.hasRunning()).toBe(true);
    const unsubscribe = listen.mock.results.at(-1)?.value;
    const subscriptions = listen.mock.calls.length;
    const changed = listen.mock.calls.at(-1)?.[2] as () => void;
    const previousNotices = toast.toasts().length;
    readListingJobs.mockResolvedValue([
      { ...pending, state: 'confirmed', providerState: 'processing' },
    ]);
    changed();
    await settle();
    expect(store.listings().map(({ job }) => job.providerState)).toEqual(['processing']);
    expect(store.hasRunning()).toBe(false);
    expect(toast.toasts()).toHaveLength(previousNotices);
    expect(listen).toHaveBeenCalledTimes(subscriptions);
    expect(unsubscribe).not.toHaveBeenCalled();
    readListingJobs.mockResolvedValue([
      { ...pending, state: 'confirmed', providerState: 'active' },
    ]);
    changed();
    await settle();
    expect(store.listings().map(({ job }) => job.providerState)).toEqual(['active']);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(toast.toasts()).toHaveLength(previousNotices);
    expect(store.hasRunning()).toBe(false);
    enabled.set(false);
    expect(store.listings()).toEqual([]);
  });
  it('behält Inserate bei einem vorübergehenden Auftragslesefehler im selben Workspace', async () => {
    enabled.set(true);
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    readListingJobs.mockRejectedValueOnce(new Error('offline'));
    await store.refresh();
    expect(store.listings()).toEqual([]);
    expect(store.error()).toContain('nicht aktualisiert');
  });
  it('blendet fremde Daten sofort bei Workspace-, Nutzer- und Einstellungswechsel aus', async () => {
    enabled.set(true);
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(store.count()).toBe(4);
    workspace.set({ id: 'other-workspace', archived_at: null });
    expect(store.groups()).toEqual([]);
    await settle();
    user.set(null);
    expect(store.groups()).toEqual([]);
    enabled.set(false);
    expect(store.groups()).toEqual([]);
  });
  it('ignoriert verspätete Antworten nach Abmelden und neuem Nutzer', async () => {
    enabled.set(true);
    let finish: ((result: { actions: VintedAction[] }) => void) | undefined;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    user.set({ id: 'user-b' });
    read.mockResolvedValue({ actions: [] });
    await settle();
    finish?.({ actions: [action] });
    await settle();
    expect(store.groups()).toEqual([]);
  });
  it('zeigt bei Teilfehlern den letzten Stand und entfernt entzogene Konten', async () => {
    enabled.set(true);
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    read
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new MarketplaceApiError('forbidden'));
    await store.refresh();
    expect(store.count()).toBe(2);
    expect(store.groups()[0].actions[0].state).toBe('running');
    expect(store.error()).toContain('nicht aktualisiert');
  });
  it('meldet den Abschluss nur für weiterhin verfügbare Konten', async () => {
    enabled.set(true);
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    list.mockResolvedValueOnce({ canManage: true, connections: accounts.slice(0, 1) });
    read.mockResolvedValueOnce({ actions: [{ ...action, state: 'succeeded' }] });
    await store.refresh();
    expect(store.count()).toBe(0);
    expect(store.groups()).toEqual([]);
    expect(TestBed.inject(ToastService).toasts()).toMatchObject([
      { type: 'success', title: 'Angebot angenommen', description: accounts[0].displayName },
    ]);
  });
  it('liest ohne Verwaltungsrecht keine Kontodetails', async () => {
    enabled.set(true);
    list.mockResolvedValue({ canManage: false, connections: accounts });
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(store.groups()).toEqual([]);
  });
  it('holt eine angeforderte Aktualisierung nach einem laufenden Abruf nach', async () => {
    enabled.set(true);
    let finish:
      ((result: { canManage: boolean; connections: typeof accounts }) => void) | undefined;
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    void store.refresh();
    finish?.({ canManage: true, connections: accounts });
    await settle();
    expect(list).toHaveBeenCalledTimes(2);
    expect(store.loading()).toBe(false);
  });
  it('lädt vorhandene Erfolge still und merkt sich ausgeblendete Fehler', async () => {
    enabled.set(true);
    const base: VintedListingJob = {
      id: 'cccc3333-3333-4333-8333-333333333333',
      workspaceId: accounts[0].workspaceId,
      connectionId: accounts[0].connectionId,
      draftId: 'dddd4444-4444-4444-8444-444444444444',
      draftRevision: 1,
      executionMode: 'cloud',
      externalAccountId: '123',
      action: 'publish',
      state: 'confirmed',
      version: 3,
      scheduledAt: null,
      timeZone: null,
      latePolicy: 'pause_after_30_minutes',
      errorCode: null,
      externalId: '456',
      providerState: 'active',
      verifiedAt: '2026-10-27T10:00:00.000Z',
      createdAt: '2026-10-27T10:00:00Z',
      updatedAt: new Date().toISOString(),
      replacesJobId: null,
    };
    const failed = {
      ...base,
      id: 'eeee5555-5555-4555-8555-555555555555',
      draftId: 'failed-draft',
      state: 'outcome_unknown' as const,
      externalId: null,
      providerState: null,
      verifiedAt: null,
    };
    const oldFailure = {
      ...failed,
      id: 'ffff6666-6666-4666-8666-666666666666',
      draftId: 'old-draft',
      updatedAt: '2020-01-01T00:00:00Z',
    };
    readListingJobs.mockResolvedValue([base, failed, oldFailure]);
    read.mockResolvedValue({
      actions: [
        { ...action, id: 'negotiation:failed', state: 'failed', updatedAt: base.updatedAt },
      ],
    });
    const store = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(store.listings().map(({ job }) => job.id)).toEqual([failed.id, base.id]);
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    expect(store.groups().flatMap((group) => group.actions.map((entry) => entry.state))).toEqual([
      'failed',
      'failed',
    ]);
    store.dismiss(vintedListingDismissKey(failed));
    store.dismiss(
      vintedActionDismissKey(accounts[0].connectionId, {
        ...action,
        id: 'negotiation:failed',
      }),
    );
    expect(store.listings().map(({ job }) => job.id)).toEqual([base.id]);
    expect(store.groups().map((group) => group.scope.connectionId)).toEqual([
      accounts[1].connectionId,
    ]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: user, session: signal(null) } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: workspace, canManageMarketplaceAccounts: signal(true) },
        },
        { provide: AppDisplayPreferencesService, useValue: { actionOverviewEnabled: enabled } },
        { provide: MarketplaceApiService, useValue: { listConnections: list } },
        { provide: VintedActionOverviewApiService, useValue: { read } },
        {
          provide: VintedListingJobService,
          useValue: { list: readListingJobs, listen, authenticate: vi.fn() },
        },
      ],
    });
    const reloaded = TestBed.inject(VintedActionOverviewHeaderStore);
    await settle();
    expect(reloaded.listings().map(({ job }) => job.id)).toEqual([base.id]);
    expect(reloaded.groups().map((group) => group.scope.connectionId)).toEqual([
      accounts[1].connectionId,
    ]);
    readListingJobs.mockResolvedValue([
      base,
      { ...failed, state: 'confirmed', externalId: '789', providerState: 'active' },
    ]);
    await reloaded.refresh();
    expect(reloaded.listings().map(({ job }) => job.id)).toEqual([failed.id, base.id]);
  });
  it.each(['confirmed', 'cancelled', 'failed'] as const)(
    'zeigt nur den neuesten Versuch je Entwurf, auch wenn dieser %s ist',
    async (state) => {
      enabled.set(true);
      const now = Date.now();
      const older: VintedListingJob = {
        id: '9',
        workspaceId: accounts[0].workspaceId,
        connectionId: accounts[0].connectionId,
        externalAccountId: '123',
        draftId: '11',
        draftRevision: 1,
        executionMode: 'cloud',
        action: 'publish',
        state: 'failed',
        version: 3,
        scheduledAt: null,
        timeZone: null,
        latePolicy: 'pause_after_30_minutes',
        errorCode: 'provider_unavailable',
        externalId: null,
        providerState: null,
        verifiedAt: null,
        createdAt: new Date(now - 60000).toISOString(),
        updatedAt: new Date(now).toISOString(),
        replacesJobId: null,
      };
      const latest = {
        ...older,
        id: '10',
        state,
        updatedAt: new Date(now - 30000).toISOString(),
      };
      const otherAccount = {
        ...older,
        id: '11',
        connectionId: accounts[1].connectionId,
      };
      // Gleiche Annahmezeit: die numerische Auftragskennung entscheidet, nicht updatedAt.
      readListingJobs.mockResolvedValue([older, otherAccount, latest]);
      const store = TestBed.inject(VintedActionOverviewHeaderStore);
      await settle();
      expect(TestBed.inject(ToastService).toasts()).toEqual([]);
      expect(store.listings().map(({ job }) => job.id)).toEqual(
        state === 'cancelled' ? [otherAccount.id] : [otherAccount.id, latest.id],
      );
      if (state === 'failed') {
        store.dismiss(vintedListingDismissKey(latest));
        await store.refresh();
        expect(store.listings().map(({ job }) => job.id)).toEqual([otherAccount.id]);
      }
    },
  );
});

it('meldet bestätigtes Relisting erst nach Übernahme der sichtbaren Karte einmalig erfolgreich', async () => {
  const now = new Date().toISOString();
  const pending: VintedListingJob = {
    id: '32',
    workspaceId: accounts[0].workspaceId,
    connectionId: accounts[0].connectionId,
    draftId: '17',
    draftRevision: 1,
    executionMode: 'cloud',
    externalAccountId: '123',
    action: 'publish',
    state: 'outcome_unknown',
    version: 2,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: 'provider_unconfirmed_saved_form',
    externalId: '10672542627',
    providerState: null,
    verifiedAt: null,
    createdAt: now,
    updatedAt: now,
    replacesJobId: null,
    relistExternalId: '12345',
    relistEntryId: 'original-card',
  };
  let finishView: ((ready: boolean) => void) | undefined;
  const viewReady = new Promise<boolean>((resolve) => {
    finishView = resolve;
  });
  const synchronizeRelisting = vi.fn(() => viewReady).mockResolvedValueOnce(false);
  TestBed.overrideProvider(VintedListingOperationStore, { useValue: { synchronizeRelisting } });
  enabled.set(true);
  read.mockResolvedValue({ actions: [] });
  readListingJobs.mockResolvedValue([pending]);
  const store = TestBed.inject(VintedActionOverviewHeaderStore);
  await settle();
  const toast = TestBed.inject(ToastService);
  expect(store.count()).toBe(1);
  expect(store.hasRunning()).toBe(true);
  const confirmed = {
    ...pending,
    state: 'confirmed' as const,
    version: 3,
    errorCode: null,
    providerState: 'active' as const,
    verifiedAt: now,
  };
  readListingJobs.mockResolvedValue([confirmed]);
  await store.refresh();
  expect(toast.toasts()).toHaveLength(0);
  const refresh = store.refresh();
  await settle();
  expect(toast.toasts()).toHaveLength(0);
  finishView?.(true);
  await refresh;
  expect(synchronizeRelisting).toHaveBeenCalledWith(confirmed);
  expect(toast.toasts()).toHaveLength(1);
  await store.refresh();
  expect(store.listings().map(({ job }) => job.state)).toEqual(['confirmed']);
  expect(synchronizeRelisting).toHaveBeenCalledTimes(2);
  expect(toast.toasts()).toHaveLength(1);
});

it('ordnet einen eindeutigen aktiven Treffer erst nach ausdrücklicher Bestätigung zu', async () => {
  const now = new Date().toISOString();
  const job: VintedListingJob = {
    id: '98',
    workspaceId: accounts[0].workspaceId,
    connectionId: accounts[0].connectionId,
    draftId: '63',
    draftRevision: 1,
    executionMode: 'cloud',
    externalAccountId: '123',
    action: 'publish',
    state: 'outcome_unknown',
    version: 3,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: 'provider_unconfirmed_save_response',
    externalId: null,
    providerState: null,
    verifiedAt: null,
    createdAt: now,
    updatedAt: now,
    replacesJobId: null,
  };
  const entry = signal({ job, accountName: 'Konto' });
  const overview = TestBed.inject(VintedActionOverviewHeaderStore);
  vi.spyOn(overview, 'context').mockReturnValue('scope');
  const refresh = vi.spyOn(overview, 'refresh').mockResolvedValue(undefined);
  const component = TestBed.runInInjectionContext(() => new VintedListingActionOverviewComponent());
  vi.spyOn(component, 'entry').mockImplementation(() => entry());
  const confirm = vi.spyOn(TestBed.inject(ConfirmDialogService), 'ask').mockResolvedValue(false);
  const existingPublicationCandidate = vi
    .fn()
    .mockResolvedValue({ externalId: '456', title: 'Schal' });
  const confirmExistingPublication = vi.fn().mockResolvedValue(undefined);
  Object.assign(TestBed.inject(VintedListingJobService), {
    existingPublicationCandidate,
    confirmExistingPublication,
  });

  expect(component.row().reconcilable).toBe(true);
  await component.reconcile(job);
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ text: expect.stringContaining('456') }),
  );
  expect(confirmExistingPublication).not.toHaveBeenCalled();

  confirm.mockResolvedValue(true);
  await component.reconcile(job);
  expect(confirmExistingPublication).toHaveBeenCalledExactlyOnceWith(job, '456');
  expect(refresh).toHaveBeenCalledOnce();

  entry.set({ job: { ...job, relistExternalId: '123' }, accountName: 'Konto' });
  expect(component.row().reconcilable).toBe(false);
});

it('setzt einen unklaren Relist erst nach eigener Prüfung mit demselben Entwurf fort', async () => {
  const now = new Date().toISOString();
  const job: VintedListingJob = {
    id: '98',
    workspaceId: accounts[0].workspaceId,
    connectionId: accounts[0].connectionId,
    draftId: '63',
    draftRevision: 1,
    executionMode: 'cloud',
    externalAccountId: '123',
    action: 'publish',
    state: 'outcome_unknown',
    version: 3,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: 'provider_unconfirmed_save_response',
    externalId: null,
    providerState: null,
    verifiedAt: null,
    createdAt: now,
    updatedAt: now,
    replacesJobId: null,
    relistExternalId: '456',
    relistDeletedAt: now,
  };
  const draft = { id: '63', workspaceId: job.workspaceId };
  const release = vi.fn().mockResolvedValue(true);
  TestBed.configureTestingModule({
    providers: [{ provide: VintedUncertainPublicationService, useValue: { release } }],
  });
  const overview = TestBed.inject(VintedActionOverviewHeaderStore);
  vi.spyOn(overview, 'context').mockReturnValue('scope');
  const refresh = vi.spyOn(overview, 'refresh').mockResolvedValue(undefined);
  Object.assign(TestBed.inject(VintedListingDraftService), {
    load: vi.fn().mockResolvedValue(draft),
  });
  const existingPublicationCandidate = vi
    .fn()
    .mockResolvedValueOnce({ externalId: '789', title: 'Schal' })
    .mockResolvedValueOnce({ externalId: '789', title: 'Schal' })
    .mockResolvedValue(null);
  const confirmExistingPublication = vi.fn().mockResolvedValue(undefined);
  Object.assign(TestBed.inject(VintedListingJobService), {
    existingPublicationCandidate,
    confirmExistingPublication,
  });
  const component = TestBed.runInInjectionContext(() => new VintedListingActionOverviewComponent());
  vi.spyOn(component, 'entry').mockReturnValue({ job, accountName: 'Konto' });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const confirm = vi.spyOn(TestBed.inject(ConfirmDialogService), 'ask').mockResolvedValue(false);

  expect(component.row()).toMatchObject({ releasable: true, dismissible: false });
  // Ein schon vorhandenes Inserat wird zugeordnet; es entsteht kein zweites.
  await component.release(job);
  expect(confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: expect.stringContaining('Vinted-ID 789') }),
  );
  expect(confirmExistingPublication).not.toHaveBeenCalled();
  confirm.mockResolvedValue(true);
  await component.release(job);
  expect(confirmExistingPublication).toHaveBeenCalledExactlyOnceWith(job, '789');
  expect(release).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  refresh.mockClear();

  confirm.mockResolvedValue(false);
  await component.release(job);
  expect(confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: 'Relist fortsetzen?' }),
  );
  expect(release).not.toHaveBeenCalled();

  confirm.mockResolvedValue(true);
  await component.release(job);
  expect(release).toHaveBeenCalledExactlyOnceWith(draft, job, expect.any(Function));
  expect(refresh).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledExactlyOnceWith([
    '/marketplaces/vinted/listings/relist-plan',
    '98',
  ]);
});

it('stellt die Freigabe außerhalb der Vinted-Arbeitsfläche mit eigenem Kontenstand bereit', () => {
  TestBed.overrideComponent(VintedListingActionOverviewComponent, {
    set: { template: '', templateUrl: undefined, imports: [] },
  });
  const { injector } = TestBed.createComponent(VintedListingActionOverviewComponent).componentRef;

  expect(TestBed.inject(MarketplaceAccountStore, null, { optional: true })).toBeNull();
  expect(injector.get(VintedUncertainPublicationService)).toBeInstanceOf(
    VintedUncertainPublicationService,
  );
});
