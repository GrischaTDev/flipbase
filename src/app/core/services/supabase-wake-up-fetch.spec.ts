import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWakeUpFetch, isRepeatableRead } from './supabase-wake-up-fetch';

const url = 'https://api.example.test';
const anonKey = 'anon-key';

function setup(options: { signedIn?: boolean; token?: string | null } = {}) {
  const base = vi.fn<typeof fetch>();
  const freshAccessToken = vi
    .fn()
    .mockResolvedValue('token' in options ? options.token : 'fresh-token');
  const wrapped = createWakeUpFetch({
    supabaseUrl: url,
    anonKey,
    hasSignedInUser: () => options.signedIn ?? true,
    freshAccessToken,
    fetch: base,
    readRetryDelaysMs: [0, 0],
  });
  return { base, freshAccessToken, wrapped };
}

function sentToken(call: Parameters<typeof fetch>): string | null {
  return new Headers(call[1]?.headers).get('Authorization');
}

describe('Datenanfragen nach dem Aufwecken', () => {
  it('wiederholt eine ohne Anmeldung gesendete Anfrage einmal mit frischem Token', async () => {
    const { base, wrapped } = setup();
    base.mockResolvedValueOnce(new Response('[]')).mockResolvedValueOnce(new Response('[1]'));
    const response = await wrapped(`${url}/rest/v1/rpc/marketplace_list_connections`, {
      method: 'POST',
      body: '{}',
      headers: { Authorization: `Bearer ${anonKey}` },
    });
    expect(await response.text()).toBe('[1]');
    expect(base).toHaveBeenCalledTimes(2);
    expect(sentToken(base.mock.calls[1])).toBe('Bearer fresh-token');
  });

  it('wiederholt eine Anfrage mit abgelaufenem Token einmal', async () => {
    const { base, wrapped } = setup();
    base
      .mockResolvedValueOnce(new Response('{"code":"PGRST301"}', { status: 401 }))
      .mockResolvedValueOnce(new Response('ok'));
    const response = await wrapped(`${url}/rest/v1/items`, {
      headers: { Authorization: 'Bearer old-token' },
    });
    expect(response.status).toBe(200);
    expect(sentToken(base.mock.calls[1])).toBe('Bearer fresh-token');
  });

  it('lässt gültige Anfragen und abgemeldete Gäste unverändert', async () => {
    const valid = setup();
    valid.base.mockResolvedValue(new Response('ok'));
    await valid.wrapped(`${url}/rest/v1/items`, { headers: { Authorization: 'Bearer user' } });
    expect(valid.base).toHaveBeenCalledOnce();
    expect(valid.freshAccessToken).not.toHaveBeenCalled();

    const guest = setup({ signedIn: false });
    guest.base.mockResolvedValue(new Response('[]'));
    await guest.wrapped(`${url}/rest/v1/items`, {
      headers: { Authorization: `Bearer ${anonKey}` },
    });
    expect(guest.base).toHaveBeenCalledOnce();
  });

  it('wiederholt nicht ohne neuen Token und fasst Anmeldeaufrufe nie an', async () => {
    const noToken = setup({ token: null });
    noToken.base.mockResolvedValue(new Response('', { status: 401 }));
    const response = await noToken.wrapped(`${url}/rest/v1/items`, {
      headers: { Authorization: 'Bearer old' },
    });
    expect(response.status).toBe(401);
    expect(noToken.base).toHaveBeenCalledOnce();

    const auth = setup();
    auth.base.mockResolvedValue(new Response('', { status: 401 }));
    await auth.wrapped(`${url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' });
    expect(auth.base).toHaveBeenCalledOnce();
    expect(auth.freshAccessToken).not.toHaveBeenCalled();
  });

  it('wiederholt keine Anfrage mit nicht erneut lesbarem Inhalt', async () => {
    const { base, wrapped } = setup();
    base.mockResolvedValue(new Response('', { status: 401 }));
    await wrapped(`${url}/storage/v1/object/photos/a.webp`, {
      method: 'POST',
      body: new Blob(['x']),
      headers: { Authorization: 'Bearer old' },
    });
    expect(base).toHaveBeenCalledOnce();
  });
});

describe('Verbindungsabbruch beim Aufwecken', () => {
  const interrupted = () => new TypeError('Failed to fetch');
  const user = { Authorization: 'Bearer user' };
  const messages = `${url}/rest/v1/rpc/marketplace_read_messages`;
  afterEach(() => vi.unstubAllGlobals());

  it('wiederholt eine abgebrochene Leseabfrage, bis die Verbindung wieder steht', async () => {
    const { base, wrapped } = setup();
    base
      .mockRejectedValueOnce(interrupted())
      .mockRejectedValueOnce(interrupted())
      .mockResolvedValueOnce(new Response('[1]'));
    const init = { method: 'POST', body: '{}', headers: user };
    expect(await (await wrapped(messages, init)).text()).toBe('[1]');
    expect(base.mock.calls).toEqual([
      [messages, init],
      [messages, init],
      [messages, init],
    ]);
  });

  it('meldet eine dauerhaft unterbrochene Leseabfrage nach zwei Wiederholungen', async () => {
    const { base, wrapped } = setup();
    base.mockRejectedValue(interrupted());
    await expect(wrapped(`${url}/rest/v1/items`, { headers: user })).rejects.toThrow(
      'Failed to fetch',
    );
    expect(base).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['marketplace_enqueue_message', 'POST'],
    ['marketplace_mark_conversation_read', 'POST'],
    ['marketplace_save_listing_draft', 'POST'],
    ['create_or_get_invoice', 'POST'],
  ])('wiederholt die schreibende Anfrage %s nie', async (rpc, method) => {
    const { base, wrapped } = setup();
    base.mockRejectedValue(interrupted());
    await expect(
      wrapped(`${url}/rest/v1/rpc/${rpc}`, { method, body: '{}', headers: user }),
    ).rejects.toThrow();
    expect(base).toHaveBeenCalledOnce();
  });

  it('wiederholt weder ohne Netz noch nach einem gewollten Abbruch', async () => {
    const aborted = setup();
    aborted.base.mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    await expect(
      aborted.wrapped(`${url}/rest/v1/items`, { headers: user, signal: AbortSignal.abort() }),
    ).rejects.toThrow('Aborted');
    expect(aborted.base).toHaveBeenCalledOnce();

    vi.stubGlobal('navigator', { onLine: false });
    const offline = setup();
    offline.base.mockRejectedValue(interrupted());
    await expect(offline.wrapped(`${url}/rest/v1/items`, { headers: user })).rejects.toThrow();
    expect(offline.base).toHaveBeenCalledOnce();
  });

  it('erkennt Leseabfragen am Namen und an der HTTP-Methode', () => {
    const rpc = (name: string) => isRepeatableRead(`${url}/rest/v1/rpc/${name}`, 'POST');
    expect(
      [
        'marketplace_read_vinted_relisting_plans',
        'marketplace_list_connections',
        'marketplace_account_actions_read',
        'platform_error_events_list',
        'list_my_workspace_access',
        'get_team_overview',
      ].map(rpc),
    ).toEqual(Array(6).fill(true));
    expect(isRepeatableRead(`${url}/rest/v1/items`)).toBe(true);
    expect(isRepeatableRead(`${url}/rest/v1/items`, 'POST')).toBe(false);
    expect(isRepeatableRead(`${url}/rest/v1/items`, 'PATCH')).toBe(false);
    expect(isRepeatableRead(`${url}/rest/v1/items`, 'DELETE')).toBe(false);
  });
});
