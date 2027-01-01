import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  runVintedAccountAction,
  VintedAccountActionRejectedError,
  VintedPhotoEditRejectedError,
  VintedAccountActionSupersededError,
} from './vinted-account-action-transport';
import type { VintedAccountAction } from '../models/vinted-account-action';
import { releaseVintedAccountActionRequest } from './vinted-account-action-transport';

function mockActionFetch(
  implementation: (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response>,
): void {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    input === '/marketplace-browser/healthz'
      ? Promise.resolve(Response.json({ ok: true, accountActionsEnabled: true }))
      : implementation(input, init),
  );
}

const scope = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  connectionId: '22222222-2222-4222-8222-222222222222',
};
const entryId = '33333333-3333-4333-8333-333333333333';
const path = '/marketplace-browser/listings/price/save';
it.each(['failed', 'outcome_unknown'] as const)(
  'erlaubt die Wiederherstellung nur bei bestätigtem Abbruch vor dem Schreiben (%s)',
  async (state) => {
    mockActionFetch((_input, init) => {
      const body = JSON.parse(String(init?.body));
      return Response.json(
        {
          action: {
            ...action(body.requestId, state),
            kind: 'listing_edit_intent',
            canRetryPhotoEdit: true,
          },
        },
        { status: 202 },
      );
    });
    const pending = runVintedAccountAction(
      '/marketplace-browser/listings/edit/intent',
      { ...scope, entryId, intent: {} },
      token,
    );
    if (state === 'failed')
      await expect(pending).rejects.toBeInstanceOf(VintedPhotoEditRejectedError);
    else expect((await pending).status).toBe(502);
  },
);
const request = { ...scope, entryId, expectedPriceCents: 1000, priceCents: 1200 };
const token = `header.${btoa(JSON.stringify({ sub: 'user-a' }))}.signature`;
function action(
  requestId: string,
  state: VintedAccountAction['state'] = 'queued',
  version = 1,
): VintedAccountAction {
  return {
    ...scope,
    id: '44444444-4444-4444-8444-444444444444',
    requestId,
    kind: 'price_save',
    state,
    version,
    entryId,
    title: 'Hose',
    waitReason: state === 'queued' ? 'pool_busy' : null,
    errorCode: null,
    result: state === 'succeeded' ? { status: 'confirmed' } : null,
    blockedByActionId: null,
    historyPurged: false,
    resultExpired: false,
    createdAt: '2026-11-14T12:00:00Z',
    updatedAt: '2026-11-14T12:00:00Z',
    startedAt: null,
    finishedAt: null,
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('holt eine bereite Direktvorschau vor der üblichen Wartezeit ab', async () => {
  const dialogId = crypto.randomUUID();
  let calls = 0;
  mockActionFetch((_input, init) => {
    const data = JSON.parse(String(init?.body));
    calls++;
    const open = !!data.dialogId;
    const value = {
      ...action(dialogId, open ? 'queued' : 'succeeded', calls),
      kind: 'cloud_session_open',
      entryId: null,
      result: open ? null : { id: entryId },
    };
    return Response.json({ action: value }, { status: open ? 202 : 200 });
  });
  const result = runVintedAccountAction(
    '/marketplace-browser/sessions',
    { ...scope, dialogId, target: 'vinted_preview:42:7' },
    token,
  );
  await vi.waitFor(() => expect(calls).toBe(1));
  await vi.advanceTimersByTimeAsync(200);
  expect(calls).toBe(2);
  expect(await (await result).json()).toEqual({ id: entryId });
});

it('nimmt kurz an, beobachtet gespeicherten Status und gibt erst bestätigtes Ergebnis zurück', async () => {
  let requestId = '';
  const fetchMock = vi.fn(async (_path: unknown, options: RequestInit = {}) => {
    const body: unknown = JSON.parse(String(options.body));
    if (
      _path === path &&
      body &&
      typeof body === 'object' &&
      'requestId' in body &&
      typeof body.requestId === 'string'
    ) {
      requestId = body.requestId;
      return Response.json({ action: action(requestId) }, { status: 202 });
    }
    return Response.json({ action: action(requestId, 'succeeded', 2) });
  });
  mockActionFetch(fetchMock);
  const result = runVintedAccountAction(path, request, token);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(1500);
  expect(await (await result).json()).toEqual({ status: 'confirmed' });
  expect(fetchMock.mock.calls[1][0]).toBe('/marketplace-browser/actions/status');
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
    ...scope,
    actionId: action(requestId).id,
  });
  expect(localStorage.length).toBe(0);
});

it('behält nach Antwortverlust dieselbe Anfragekennung ohne private Nutzdaten im Browserspeicher', async () => {
  const ids: string[] = [];
  mockActionFetch(
    vi.fn(async (_path: unknown, options: RequestInit = {}) => {
      const body: unknown = JSON.parse(String(options.body));
      if (
        !body ||
        typeof body !== 'object' ||
        !('requestId' in body) ||
        typeof body.requestId !== 'string'
      )
        throw new Error('Testanfrage ungültig');
      ids.push(body.requestId);
      if (ids.length === 1) throw new Error('Antwort verloren');
      return Response.json({ action: action(body.requestId, 'succeeded') }, { status: 202 });
    }),
  );
  await expect(runVintedAccountAction(path, request, token)).rejects.toThrow('Antwort verloren');
  expect(localStorage.length).toBe(1);
  expect(localStorage.key(0)).not.toContain('1200');
  expect(localStorage.getItem(localStorage.key(0)!)).toBe(ids[0]);
  await runVintedAccountAction(path, request, token);
  expect(ids[0]).toBe(ids[1]);
});

it('zeigt eine nicht angenommene 51. Aktion ausdrücklich an und startet keinen Statusabruf', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(Response.json({ code: 'account_action_queue_full' }, { status: 409 }));
  mockActionFetch(fetchMock);
  await expect(runVintedAccountAction(path, request, token)).rejects.toBeInstanceOf(
    VintedAccountActionRejectedError,
  );
  await expect(runVintedAccountAction(path, request, token)).rejects.toThrow(
    'Diese Aktion wurde nicht angenommen',
  );
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('wiederholt eine unklare Wirkung nicht und behält ihren Anfragebeleg', async () => {
  let id = '';
  mockActionFetch(
    vi.fn(async (_path: unknown, options: RequestInit = {}) => {
      const body = JSON.parse(String(options.body)) as { requestId: string };
      id = body.requestId;
      return Response.json({ action: action(id, 'outcome_unknown') }, { status: 202 });
    }),
  );
  expect((await runVintedAccountAction(path, request, token)).status).toBe(502);
  expect(localStorage.length).toBe(1);
});
it('wartet auf die automatische Nachprüfung und liefert deren Bestätigung', async () => {
  let requestId = '';
  const fetchMock = vi.fn(async (_path: unknown, options: RequestInit = {}) => {
    const body = JSON.parse(String(options.body)) as { requestId?: string };
    if (_path === path && body.requestId) {
      requestId = body.requestId;
      return Response.json(
        { action: { ...action(requestId, 'outcome_unknown'), reconciling: true } },
        { status: 202 },
      );
    }
    return Response.json({
      action: {
        ...action(requestId, 'succeeded', 3),
        result: { status: 'confirmed' },
        reconciling: false,
      },
    });
  });
  mockActionFetch(fetchMock);
  const result = runVintedAccountAction(path, request, token);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(1500);
  const response = await result;
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'confirmed' });
  expect(localStorage.length).toBe(0);
});
it('bricht das Warten auf eine hängende Nachprüfung begrenzt ab', async () => {
  let requestId = '';
  const fetchMock = vi.fn(async (_path: unknown, options: RequestInit = {}) => {
    const body = JSON.parse(String(options.body)) as { requestId?: string };
    if (_path === path && body.requestId) requestId = body.requestId;
    return Response.json(
      { action: { ...action(requestId, 'outcome_unknown'), reconciling: true } },
      { status: _path === path ? 202 : 200 },
    );
  });
  mockActionFetch(fetchMock);
  const result = runVintedAccountAction(path, request, token);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(155_000);
  expect((await result).status).toBe(502);
  expect(localStorage.length).toBe(1);
});
it('wartet nach einem einzelnen fehlgeschlagenen Statusabruf weiter', async () => {
  let requestId = '';
  let polls = 0;
  const fetchMock = vi.fn(async (_path: unknown, options: RequestInit = {}) => {
    const body = JSON.parse(String(options.body)) as { requestId?: string };
    if (_path === path && body.requestId) {
      requestId = body.requestId;
      return Response.json({ action: action(requestId, 'running') }, { status: 202 });
    }
    polls++;
    if (polls === 1) return new Response(null, { status: 503 });
    return Response.json({
      action: { ...action(requestId, 'succeeded', 3), result: { status: 'confirmed' } },
    });
  });
  mockActionFetch(fetchMock);
  const result = runVintedAccountAction(path, request, token);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(1500);
  await vi.advanceTimersByTimeAsync(3000);
  const response = await result;
  expect(polls).toBe(2);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'confirmed' });
});
it.each(['user-a', 'user-b', null])(
  'liest einen wartenden Auftrag nach Tokenablauf nur als ursprünglicher Nutzer weiter (%s)',
  async (nextUser) => {
    const refreshed =
      nextUser && `header.${btoa(JSON.stringify({ sub: nextUser, exp: 999 }))}.signature`;
    const sessionToken = vi.fn().mockResolvedValue(refreshed);
    let requestId = '';
    const submitted = vi.fn();
    const pollTokens: string[] = [];
    mockActionFetch(async (url, init) => {
      if (url === path) {
        submitted();
        requestId = JSON.parse(String(init?.body)).requestId;
        return Response.json({ action: action(requestId) }, { status: 202 });
      }
      const bearer = new Headers(init?.headers).get('Authorization')!;
      pollTokens.push(bearer);
      if (bearer === 'Bearer ' + token) return new Response(null, { status: 401 });
      return Response.json({ action: action(requestId, 'succeeded', 2) });
    });
    const result = runVintedAccountAction(path, request, token, undefined, sessionToken);
    const assertion =
      nextUser === 'user-a'
        ? expect(result.then((response) => response.status)).resolves.toBe(200)
        : expect(result).rejects.toThrow('Anmeldung');
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
    expect(sessionToken).toHaveBeenCalledOnce();
    expect(submitted).toHaveBeenCalledOnce();
    expect(pollTokens).toEqual(
      nextUser === 'user-a' ? ['Bearer ' + token, 'Bearer ' + refreshed] : ['Bearer ' + token],
    );
    expect(localStorage.length).toBe(nextUser === 'user-a' ? 0 : 1);
  },
);
it('bindet eine erneute Cloud-Anmeldung an die vorher angelegte Dialogkennung', async () => {
  const dialogId = '77777777-7777-4777-8777-777777777777';
  const request = vi.fn().mockResolvedValue(
    Response.json(
      {
        action: {
          ...action(dialogId, 'succeeded'),
          kind: 'cloud_session_open',
          entryId: null,
          title: null,
          result: { id: '88888888-8888-4888-8888-888888888888' },
        },
      },
      { status: 202 },
    ),
  );
  mockActionFetch(request);
  const result = await runVintedAccountAction(
    '/marketplace-browser/sessions',
    { ...scope, dialogId },
    token,
  );
  expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({
    ...scope,
    dialogId,
    requestId: dialogId,
  });
  expect(await result.json()).toEqual({ id: '88888888-8888-4888-8888-888888888888' });
  expect(localStorage.length).toBe(0);
});

it('sendet an einen alten Browserdienst keinen Auftrag mit möglichen Anbieterwirkungen', async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true, apiVersion: 2 }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(runVintedAccountAction(path, request, token)).rejects.toThrow('noch nicht');
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls[0][0]).toBe('/marketplace-browser/healthz');
});
it('erhält die fachliche Versandschein-Ablehnung für den bestehenden Ergebnisparser', async () => {
  mockActionFetch(async (_input, init) => {
    const body: unknown = JSON.parse(String(init?.body));
    if (
      !body ||
      typeof body !== 'object' ||
      !('requestId' in body) ||
      typeof body.requestId !== 'string'
    )
      throw new Error('Testanfrage ungültig');
    return Response.json(
      {
        action: {
          ...action(body.requestId, 'failed'),
          kind: 'shipping_label_request',
          result: { outcome: 'failed', requested: false, errorCode: 'phone_required' },
        },
      },
      { status: 202 },
    );
  });
  const response = await runVintedAccountAction(
    '/marketplace-browser/shipping-labels/request',
    { ...scope, saleId: entryId },
    token,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    outcome: 'failed',
    requested: false,
    errorCode: 'phone_required',
  });
});
it('behandelt eine unerwartete Sofortantwort nicht als gespeicherten Auftrag', async () => {
  mockActionFetch(vi.fn().mockResolvedValue(Response.json({ status: 'confirmed' })));
  await expect(runVintedAccountAction(path, request, token)).rejects.toThrow(
    'keinen gespeicherten Auftrag',
  );
});
it('behält den unklaren Beleg bis eine serverseitige Nachprüfung eine eindeutige Auflösung zeigt', async () => {
  let receipt: VintedAccountAction | null = null;
  mockActionFetch(
    vi.fn(async (_input, init) => {
      const body: unknown = JSON.parse(String(init?.body));
      if (
        !body ||
        typeof body !== 'object' ||
        !('requestId' in body) ||
        typeof body.requestId !== 'string'
      )
        throw new Error('Testanfrage ungültig');
      receipt = action(body.requestId, 'outcome_unknown');
      return Response.json({ action: receipt }, { status: 202 });
    }),
  );
  await runVintedAccountAction(path, request, token);
  const saved = receipt as VintedAccountAction | null;
  if (!saved) throw new Error('Testbeleg fehlt.');
  releaseVintedAccountActionRequest(saved, 'user-a');
  expect(localStorage.length).toBe(1);
  releaseVintedAccountActionRequest({ ...saved, state: 'failed', version: 2 }, 'user-a');
  expect(localStorage.length).toBe(0);
});

const readPath = '/marketplace-browser/conversations/read';
const readRequest = { ...scope, conversationId: entryId };
function conversationRead(
  requestId: string,
  state: VintedAccountAction['state'] = 'queued',
  errorCode: string | null = null,
): VintedAccountAction {
  return {
    ...action(requestId, state, state === 'queued' ? 1 : 2),
    kind: 'conversations_read',
    errorCode,
  };
}
function mockConversationReads(state: () => VintedAccountAction['state'], errorCode?: string) {
  const requestIds: string[] = [];
  const status = vi.fn();
  mockActionFetch((url, options = {}) => {
    const body = JSON.parse(String(options.body)) as { requestId?: string };
    if (url === readPath) {
      requestIds.push(body.requestId!);
      return Response.json({ action: conversationRead(body.requestId!) }, { status: 202 });
    }
    status();
    return Response.json({
      action: conversationRead(requestIds.at(-1)!, state(), errorCode ?? null),
    });
  });
  return { requestIds, status };
}

it('beendet das Warten auf einen verlassenen Chat und liest ihn beim nächsten Öffnen neu', async () => {
  const { requestIds, status } = mockConversationReads(() => 'queued');
  let abandoned = false;
  const read = () =>
    runVintedAccountAction(readPath, readRequest, token, undefined, undefined, () => abandoned);
  const first = read();
  const stopped = expect(first).rejects.toBeInstanceOf(VintedAccountActionSupersededError);
  await vi.waitFor(() => expect(requestIds).toHaveLength(1));
  abandoned = true;
  await vi.advanceTimersByTimeAsync(10_000);
  await stopped;
  expect(status).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);

  abandoned = false;
  const second = read();
  second.catch(() => undefined);
  await vi.waitFor(() => expect(requestIds).toHaveLength(2));
  expect(requestIds[1]).not.toBe(requestIds[0]);
  abandoned = true;
  await vi.advanceTimersByTimeAsync(1_000);
});

it('liest beim schnellen Zurückwechseln neu, solange der erste Abruf noch wartet', async () => {
  const { requestIds } = mockConversationReads(() => 'queued');
  let abandoned = false;
  const read = () =>
    runVintedAccountAction(readPath, readRequest, token, undefined, undefined, () => abandoned);
  const stopped = [1, 2].map(() =>
    expect(read()).rejects.toBeInstanceOf(VintedAccountActionSupersededError),
  );
  await vi.waitFor(() => expect(requestIds).toHaveLength(2));
  expect(new Set(requestIds).size).toBe(2);
  abandoned = true;
  await vi.advanceTimersByTimeAsync(1_000);
  await Promise.all(stopped);
});

it('schickt für einen bereits verlassenen Chat keinen Auftrag ab', async () => {
  const { requestIds } = mockConversationReads(() => 'queued');
  await expect(
    runVintedAccountAction(readPath, readRequest, token, undefined, undefined, () => true),
  ).rejects.toBeInstanceOf(VintedAccountActionSupersededError);
  expect(requestIds).toHaveLength(0);
});

it('erkennt einen auf dem Server ersetzten Abruf', async () => {
  const { requestIds } = mockConversationReads(() => 'cancelled', 'superseded');
  const read = runVintedAccountAction(readPath, readRequest, token);
  const replaced = expect(read).rejects.toBeInstanceOf(VintedAccountActionSupersededError);
  await vi.waitFor(() => expect(requestIds).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(1_000);
  await replaced;
});
