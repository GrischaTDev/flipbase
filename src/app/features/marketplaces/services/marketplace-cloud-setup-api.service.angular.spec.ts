import { afterEach, expect, it, vi } from 'vitest';
import {
  MarketplaceCloudSetupApiService,
  CLOUD_CHECK_MESSAGE,
  CLOUD_SWITCH_BLOCKED_MESSAGE,
  CLOUD_SUBSCRIPTION_CHANGE_MESSAGE,
} from './marketplace-cloud-setup-api.service';
const api = new MarketplaceCloudSetupApiService();
const request = {
  workspaceId: '25500000-0000-4000-8000-000000000011',
  connectionId: '25500000-0000-4000-8000-000000000021',
  requestId: '25500000-0000-4000-8000-000000000031',
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it.each(['pending', 'unavailable'] as const)(
  'bewahrt Resume-Status %s nach einer Anfrage ohne Bestellschleife',
  async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ status }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await api.resume(request, 'test-token')).toEqual({ status });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/marketplace-browser/cloud-setups/resume',
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      }),
    );
  },
);
it('nutzt bei fehlendem Resume-Endpunkt nur den weiterhin servergeprüften normalen Login', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await api.resume(request, 'test-token')).toEqual({ status: 'normal' });
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    '/marketplace-browser/cloud-setups/resume',
    expect.objectContaining({ body: JSON.stringify(request) }),
  );
});
it.each([
  { name: 'Kaufantwort', response: () => Response.json({ status: 'purchase_pending' }) },
  ...[401, 403, 409, 503].map((status) => ({
    name: `HTTP ${status}`,
    response: () => Response.json({ status: 'normal' }, { status }),
  })),
  {
    name: 'Transportfehler',
    response: () => Promise.reject(new TypeError('internal network detail')),
  },
  {
    name: 'ungültiges JSON',
    response: () => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
  },
])('verwirft $name beim Wiederaufnehmen ohne normalen Login als Fallback', async ({ response }) => {
  const fetchMock = vi.fn(response);
  vi.stubGlobal('fetch', fetchMock);
  await expect(api.resume(request, 'test-token')).rejects.toThrow(CLOUD_CHECK_MESSAGE);
  expect(fetchMock).toHaveBeenCalledOnce();
});
it('continues preparing an IP beyond the old eight-poll limit with the same request', async () => {
  vi.useFakeTimers();
  const fetchMock = vi
    .fn()
    .mockImplementation(async () => Response.json({ status: 'purchase_pending' }));
  vi.stubGlobal('fetch', fetchMock);
  const operation = api.begin(request, 'test-token');
  await vi.advanceTimersByTimeAsync(18_000);
  fetchMock.mockImplementation(async () => Response.json({ status: 'no_capacity' }));
  await vi.runAllTimersAsync();
  expect(await operation).toEqual({ status: 'no_capacity' });
  expect(fetchMock.mock.calls.length).toBeGreaterThan(8);
  for (const call of fetchMock.mock.calls) expect(call[1].body).toBe(JSON.stringify(request));
});
it('wartet auf die bestellte IP mit derselben Anfrage statt einen neuen Kauf auszulösen', async () => {
  vi.useFakeTimers();
  const setup = {
    workspaceId: request.workspaceId,
    connectionId: request.connectionId,
    setupId: request.requestId,
    state: 'login',
    sessionId: null,
    startActionId: '70000000-0000-4000-8000-000000000001',
    startState: 'idle',
    waitReason: null,
    version: 1,
  };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ status: 'purchase_pending' }))
    .mockResolvedValueOnce(Response.json({ status: 'ready', setup }));
  vi.stubGlobal('fetch', fetchMock);
  const operation = api.begin(request, 'test-token');
  await vi.runAllTimersAsync();
  expect(await operation).toEqual({ status: 'ready', setup });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[0][1].body).toBe(fetchMock.mock.calls[1][1].body);
});
it('sendet die Bestellung authentifiziert und trennt Kapazität von technischen Fehlern', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ status: 'no_capacity' }))
    .mockResolvedValueOnce(Response.json({ error: 'internal secret' }, { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await api.begin(request, 'test-token')).toEqual({ status: 'no_capacity' });
  expect(fetchMock).toHaveBeenCalledWith(
    '/marketplace-browser/cloud-setups/begin',
    expect.objectContaining({
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }),
  );
  await expect(api.begin(request, 'test-token')).rejects.toThrow(CLOUD_CHECK_MESSAGE);
});
it('verwirft eine fremde Einrichtungsantwort', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        ...request,
        setupId: request.requestId,
        state: 'reserved',
        sessionId: null,
        startActionId: '70000000-0000-4000-8000-000000000001',
        startState: 'idle',
        waitReason: null,
        version: 1,
      }),
    ),
  );
  await expect(
    api.action({ ...request, setupId: request.requestId }, 'read', 'test-token'),
  ).rejects.toThrow();
});
it.each(['begin', 'resume'] as const)(
  'meldet einen gesperrten Wechsel bei %s getrennt vom IP-Prüffehler',
  async (action) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ code: 'cloud_switch_blocked' }, { status: 409 }))
        .mockResolvedValueOnce(
          Response.json({ code: 'subscription_change_blocks_setup' }, { status: 409 }),
        )
        .mockResolvedValueOnce(Response.json({ code: 'other' }, { status: 409 })),
    );
    await expect(api[action](request, 'test-token')).rejects.toThrow(CLOUD_SWITCH_BLOCKED_MESSAGE);
    await expect(api[action](request, 'test-token')).rejects.toThrow(
      CLOUD_SUBSCRIPTION_CHANGE_MESSAGE,
    );
    await expect(api[action](request, 'test-token')).rejects.toThrow(CLOUD_CHECK_MESSAGE);
  },
);
