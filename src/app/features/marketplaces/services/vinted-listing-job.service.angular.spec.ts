import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../core/services/supabase.service';
import { VintedListingJobService } from './vinted-listing-job.service';
import { emptyVintedListingContent } from '../models/vinted-listing-content';
import type { VintedListingDraft } from '../models/vinted-listing-draft';
import { parseVintedListingJob } from '../models/vinted-listing-job';

const draft: VintedListingDraft = {
  id: '9007199254740998',
  workspaceId: 'workspace-a',
  connectionId: '46300000-0000-4000-8000-000000000021',
  revision: 3,
  content: emptyVintedListingContent(),
  images: [],
  inventoryItemId: null,
  createdAt: '2026-10-09T12:00:00Z',
  updatedAt: '2026-10-09T12:00:00Z',
};
const body = {
  id: '9007199254740999',
  workspaceId: draft.workspaceId,
  connectionId: draft.connectionId,
  draftId: draft.id,
  draftRevision: 3,
  executionMode: 'local',
  externalAccountId: '46301',
  action: 'publish',
  state: 'queued',
  version: 1,
  scheduledAt: '2026-10-10T12:00:00Z',
  timeZone: 'Europe/Berlin',
  latePolicy: 'pause_after_30_minutes',
  errorCode: null,
  externalId: null,
  providerState: null,
  verifiedAt: null,
  replacesJobId: null,
  createdAt: draft.createdAt,
  updatedAt: draft.updatedAt,
};
const intent = {
  requestId: '46300000-0000-4000-8000-000000000037',
  action: 'publish' as const,
  aiPhoto: false,
  schedule: {
    scheduledAt: body.scheduledAt,
    timeZone: body.timeZone,
    latePolicy: 'pause_after_30_minutes' as const,
  },
};
afterEach(() => TestBed.resetTestingModule());
function api(rpc: ReturnType<typeof vi.fn>) {
  TestBed.configureTestingModule({
    providers: [{ provide: SupabaseService, useValue: { client: { rpc } } }],
  });
  return TestBed.inject(VintedListingJobService);
}
describe('Vinted-Inseratauftragservice', () => {
  it('zeigt ungeklärte Sofortaufträge nur während einer laufenden Prüfung im Kleiderschrank', async () => {
    const job = {
      ...body,
      executionMode: 'cloud',
      state: 'outcome_unknown',
      scheduledAt: null,
      timeZone: null,
      confirmationPending: true,
    };
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { items: [], publishing: [{ job, draft }] }, error: null });
    const service = api(rpc);
    expect(await service.listWorkspaceRelistingPlans(draft.workspaceId)).toHaveLength(1);
    await expect(service.listPlans(draft.workspaceId, 'anderes-konto')).rejects.toThrow();
    job.confirmationPending = false;
    expect(await service.listWorkspaceRelistingPlans(draft.workspaceId)).toHaveLength(0);
  });
  it('liest Planinhalt nur aus der kontogebundenen angenommenen Revision', async () => {
    const plan = {
      job: { ...body, relistExternalId: '123' },
      draft: { ...draft, relistExternalId: '123' },
    };
    const rpc = vi.fn().mockResolvedValue({ data: { items: [plan] }, error: null });
    const service = api(rpc);
    expect(
      (await service.listPlans(draft.workspaceId, draft.connectionId!))[0]?.draft.revision,
    ).toBe(3);
    for (const wrong of [
      { ...plan, draft: { ...plan.draft, revision: 4 } },
      { ...plan, draft: { ...plan.draft, connectionId: 'foreign' } },
      { ...plan, draft: { ...plan.draft, relistExternalId: '456' } },
    ]) {
      rpc.mockResolvedValue({ data: { items: [wrong] }, error: null });
      await expect(service.listPlans(draft.workspaceId, draft.connectionId!)).rejects.toThrow();
    }
  });
  it('listens privately to this draft, validates change hints and stops late callbacks', () => {
    const workspaceId = '46600000-0000-4000-8000-000000000011';
    const onChange = vi.fn(),
      onReconnect = vi.fn();
    let broadcast!: (message: { payload: unknown }) => void;
    let status!: (value: string) => void;
    const channel = {
      on: vi.fn((_type, _filter, callback) => {
        broadcast = callback;
        return channel;
      }),
      subscribe: vi.fn((callback) => {
        status = callback;
        return channel;
      }),
    };
    const client = {
      channel: vi.fn(() => channel),
      removeChannel: vi.fn().mockResolvedValue('ok'),
      realtime: { setAuth: vi.fn().mockResolvedValue(undefined) },
    };
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client } }],
    });
    const service = TestBed.inject(VintedListingJobService);
    const stop = service.listen(workspaceId, draft.id, onChange, onReconnect);
    expect(client.channel).toHaveBeenCalledWith(
      `workspace:${workspaceId}:marketplace_listing:${draft.id}`,
      { config: { private: true } },
    );
    expect(channel.on.mock.calls[0].slice(0, 2)).toEqual([
      'broadcast',
      { event: 'listing_jobs_changed' },
    ]);
    for (const payload of [
      null,
      [],
      {},
      { workspaceId, draftId: 12 },
      { workspaceId: 'foreign', draftId: draft.id },
      { workspaceId, draftId: '42' },
      { workspaceId, draftId: draft.id, snapshot: { private: true } },
    ])
      broadcast({ payload });
    expect(onChange).not.toHaveBeenCalled();
    broadcast({ payload: { workspaceId, draftId: draft.id } });
    broadcast({ payload: { workspaceId, draftId: draft.id, id: 'invalid' } });
    broadcast({
      payload: { workspaceId, draftId: draft.id, id: '46600000-0000-4000-8000-000000000099' },
    });
    status('CHANNEL_ERROR');
    status('SUBSCRIBED');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onReconnect).toHaveBeenCalledTimes(1);
    service.authenticate('new-token');
    expect(client.realtime.setAuth).toHaveBeenCalledWith('new-token');
    stop();
    stop();
    broadcast({ payload: { workspaceId, draftId: draft.id } });
    status('SUBSCRIBED');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onReconnect).toHaveBeenCalledTimes(1);
    expect(client.removeChannel).toHaveBeenCalledTimes(1);
  });
  it('ändert den Termin ohne Foto- oder Aktionseinstellungen im Client neu zu setzen', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { ...body, id: '9007199254741000', replacesJobId: body.id },
      error: null,
    });
    const service = api(rpc),
      job = parseVintedListingJob(body, draft.workspaceId);
    await service.reschedule(job, draft, intent.requestId, intent.schedule);
    expect(rpc.mock.calls[0]).toEqual([
      'marketplace_reschedule_listing',
      {
        p_job_id: job.id,
        p_expected_version: job.version,
        p_expected_revision: draft.revision,
        p_request_id: intent.requestId,
        p_scheduled_at: body.scheduledAt,
        p_time_zone: body.timeZone,
        p_late_policy: body.latePolicy,
      },
    ]);
    rpc.mockClear();
    for (const change of [
      { state: 'writing' as const },
      { connectionId: null },
      { scheduledAt: null },
    ])
      await expect(
        service.reschedule({ ...job, ...change }, draft, intent.requestId, intent.schedule),
      ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('sendet die unveränderte Anfragenkennung und Textkennungen auch beim Wiederholen', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: body, error: null });
    const service = api(rpc);
    expect((await service.enqueue(draft, intent)).state).toBe('queued');
    await service.enqueue(draft, intent);
    expect(rpc.mock.calls[0]).toEqual([
      'marketplace_enqueue_listing',
      {
        p_draft_id: draft.id,
        p_expected_revision: 3,
        p_action: 'publish',
        p_request_id: intent.requestId,
        p_ai_photo: false,
        p_scheduled_at: body.scheduledAt,
        p_time_zone: body.timeZone,
        p_late_policy: 'pause_after_30_minutes',
      },
    ]);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });
  it('verwendet für Planungsersatz eine einzige revisions- und versionsgebundene Funktion', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { ...body, id: '9007199254741000', replacesJobId: body.id },
      error: null,
    });
    await api(rpc).replace(parseVintedListingJob(body, draft.workspaceId), draft, intent);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe('marketplace_replace_planned_listing');
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_job_id: body.id,
      p_expected_version: 1,
      p_expected_revision: 3,
      p_request_id: intent.requestId,
    });
  });
  it('verwirft falsche Kontexte, Aktionen und Revisionen einer Auftragsantwort', async () => {
    for (const change of [
      { workspaceId: 'workspace-b' },
      { draftId: '42' },
      { draftRevision: 2 },
      { action: 'vinted_draft' },
      { scheduledAt: '2026-10-11T12:00:00Z' },
      { timeZone: 'UTC' },
    ]) {
      const rpc = vi.fn().mockResolvedValue({ data: { ...body, ...change }, error: null });
      await expect(api(rpc).enqueue(draft, intent)).rejects.toThrow();
      TestBed.resetTestingModule();
    }
  });
  it('zeigt die konkrete Katalogmeldung der Auftragsannahme, aber keine anderen Datenbanktexte', async () => {
    const catalog = 'Wähle eine Vinted-Größe für diese Kategorie.';
    let rpc = vi.fn().mockResolvedValue({ data: null, error: { code: 'PV001', message: catalog } });
    await expect(api(rpc).enqueue(draft, intent)).rejects.toMatchObject({
      code: 'request_failed',
      message: catalog,
    });
    TestBed.resetTestingModule();
    rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'interner Datenbanktext' },
    });
    const error = await api(rpc)
      .enqueue(draft, intent)
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'request_failed' });
    expect((error as Error).message).not.toContain('interner Datenbanktext');
  });

  it('erhält Versionskonflikte beim Abbrechen und akzeptiert keinen anderen Auftrag', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { code: '40001' } })
      .mockResolvedValueOnce({ data: { ...body, id: '42', state: 'cancelled' }, error: null });
    const service = api(rpc),
      job = parseVintedListingJob(body, draft.workspaceId);
    await expect(service.cancel(job)).rejects.toMatchObject({ code: 'conflict' });
    await expect(service.cancel(job)).rejects.toThrow();
    expect(rpc.mock.calls[0][1]).toEqual({ p_job_id: body.id, p_expected_version: 1 });
  });
  it('verwirft doppelte Verlaufseinträge und sendet keine Aktion ohne Zielkonto', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { items: [body, body] }, error: null });
    const service = api(rpc);
    await expect(service.list(draft.workspaceId, draft.id)).rejects.toThrow();
    rpc.mockClear();
    await expect(service.enqueue({ ...draft, connectionId: null }, intent)).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('fragt Inseratrechte gesondert mit der erwarteten Anbieteridentität an', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { allowed: true, executionMode: 'local', authorizationVersion: 1 },
      error: null,
    });
    expect((await api(rpc).approve(draft.workspaceId, draft.connectionId!, '46301')).allowed).toBe(
      true,
    );
    expect(rpc.mock.calls[0]).toEqual([
      'marketplace_approve_listings',
      {
        p_workspace_id: draft.workspaceId,
        p_connection_id: draft.connectionId,
        p_expected_external_account_id: '46301',
      },
    ]);
  });
});

it('übergibt die Wartezeit ohne vorab berechneten Termin an den Relist-Auftrag', async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: {
      ...body,
      executionMode: 'cloud',
      relistExternalId: '98765',
      relistDelaySeconds: 180,
      scheduledAt: null,
      timeZone: null,
    },
    error: null,
  });
  await api(rpc).enqueue(
    { ...draft, relistExternalId: '98765' },
    { ...intent, schedule: null, relistDelaySeconds: 180 },
  );
  expect(rpc).toHaveBeenCalledWith(
    'marketplace_enqueue_relisting',
    expect.objectContaining({
      p_delay_seconds: 180,
      p_scheduled_at: undefined,
      p_time_zone: undefined,
    }),
  );
});
it('ersetzt beim Speichern einer bearbeiteten Planung genau den pausierten Auftrag', async () => {
  const previous = parseVintedListingJob(
    {
      ...body,
      state: 'paused',
      errorCode: 'editing',
      relistExternalId: '98765',
      relistDeletedAt: body.createdAt,
    },
    draft.workspaceId,
  );
  const rpc = vi.fn().mockResolvedValue({
    data: {
      ...body,
      relistExternalId: '98765',
      relistDeletedAt: body.createdAt,
      replacesJobId: previous.id,
    },
    error: null,
  });
  await api(rpc).relist({ ...draft, relistExternalId: '98765' }, intent, previous);
  expect(rpc).toHaveBeenCalledWith(
    'marketplace_enqueue_relisting',
    expect.objectContaining({
      p_replaces_job_id: previous.id,
      p_replaces_version: previous.version,
    }),
  );
});
