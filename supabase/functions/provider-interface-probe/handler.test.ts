import { assertEquals, assertExists } from 'jsr:@std/assert@1.0.14';
import { canProbeVintedInterface, vintedInterfaces } from '../_shared/vinted-interfaces.ts';
import {
  createProviderInterfaceProbeHandler,
  PROBE_LIMIT_PER_MINUTE,
  type ProviderInterfaceProbeDependencies,
} from './handler.ts';

function request(body: unknown, authorization = 'Bearer operator-token'): Request {
  return new Request('https://api.flipbase.de/functions/v1/provider-interface-probe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://app.flipbase.de',
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify(body),
  });
}

function setup(overrides: Partial<ProviderInterfaceProbeDependencies> = {}) {
  let time = 1_765_800_000_000;
  const calls: { url: string; method: string }[] = [];
  const handler = createProviderInterfaceProbeHandler({
    authenticate: async () => ({ id: 'operator-1' }),
    isOperator: async () => true,
    now: () => time,
    fetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (url.startsWith('https://api.vinted.de/messaging/main/')) {
        return new Response(null, {
          status: 200,
          headers: {
            'access-control-allow-origin': 'https://www.vinted.de',
            'access-control-allow-credentials': 'true',
            'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
            'access-control-allow-headers':
              'content-type,locale,x-csrf-token,read-after-write-token',
          },
        });
      }
      if (url === 'https://www.vinted.de/') {
        return new Response(
          '<html><script src="https://www.vinted.de/_next/static/chunks/app-123.js"></script></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      if (url.endsWith('/app-123.js')) {
        return new Response(
          'const a="https://api.vinted.de/messaging/main/inquiries";const b="https://api.vinted.de/messaging/main/offers";',
          { status: 200, headers: { 'content-type': 'application/javascript' } },
        );
      }
      return new Response(null, { status: 401 });
    },
    ...overrides,
  });
  return {
    handler,
    calls,
    advanceTime: (ms: number) => {
      time += ms;
    },
  };
}

Deno.test('weist fehlende Authentifizierung mit 401 ab', async () => {
  const { handler } = setup();
  const response = await handler(request({ action: 'probe', endpointIds: ['current-user'] }, ''));
  assertEquals(response.status, 401);
});

Deno.test('weist Nicht-Betreiber mit 403 ab', async () => {
  const { handler } = setup({ isOperator: async () => false });
  const response = await handler(request({ action: 'probe', endpointIds: ['current-user'] }));
  assertEquals(response.status, 403);
});

Deno.test('weist unbekannte Endpunkt-IDs mit 400 ab', async () => {
  const { handler, calls } = setup();
  const response = await handler(request({ action: 'probe', endpointIds: ['unknown-id'] }));
  assertEquals(response.status, 400);
  assertEquals(calls.length, 0);
});

Deno.test('prüft Nachrichtendienste, veraltete Felder, 404 und CORS-Abweichungen', async () => {
  const { handler } = setup();
  const response = await handler(
    request({
      action: 'probe',
      endpointIds: ['favorite-inquiry', 'messaging-conversation', 'current-user'],
    }),
  );
  assertEquals(response.status, 200);
  const payload = await response.json();
  assertExists(payload.checkedAt);
  assertEquals(
    payload.results.map((r: { id: string; status: string }) => [r.id, r.status]),
    [
      ['favorite-inquiry', 'ok'],
      ['messaging-conversation', 'warn'],
      ['current-user', 'ok'],
    ],
  );

  const missingHeader = setup({
    fetchImpl: async () =>
      new Response(null, {
        status: 200,
        headers: {
          'access-control-allow-origin': 'https://www.vinted.de',
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'POST,OPTIONS',
          'access-control-allow-headers': 'content-type',
        },
      }),
  });
  const badCors = await missingHeader.handler(
    request({ action: 'probe', endpointIds: ['favorite-inquiry'] }),
  );
  const badPayload = await badCors.json();
  assertEquals(badPayload.results[0].status, 'error');

  const notFound = setup({
    fetchImpl: async () => new Response(null, { status: 404 }),
  });
  const missingRoute = await notFound.handler(
    request({ action: 'probe', endpointIds: ['transaction'] }),
  );
  const missingPayload = await missingRoute.json();
  assertEquals(missingPayload.results[0].status, 'error');
});

Deno.test('löst schreibende Aufrufe auf der Webseite niemals aus', async () => {
  const { handler, calls } = setup();
  for (const id of [
    'listing-delete',
    'transaction-offer',
    'shipping-label-order',
    'photo-upload',
  ]) {
    const response = await handler(request({ action: 'probe', endpointIds: [id] }));
    assertEquals(response.status, 400);
  }
  assertEquals(calls, []);
});

Deno.test('prüft alle freigegebenen Schnittstellen in einem Aufruf', async () => {
  const { handler, calls } = setup();
  const endpointIds = vintedInterfaces.filter(canProbeVintedInterface).map(({ id }) => id);
  const response = await handler(request({ action: 'probe', endpointIds }));
  assertEquals(response.status, 200);
  assertEquals((await response.json()).results.length, endpointIds.length);
  assertEquals(
    calls.filter(({ method }) => method !== 'GET' && method !== 'OPTIONS'),
    [],
  );
});

Deno.test('scannt Vinted-Web-Skripte nach bekannten und neuen Pfaden', async () => {
  const { handler } = setup();
  const response = await handler(request({ action: 'scan_web_bundles' }));
  assertEquals(response.status, 200);
  const payload = await response.json();
  assertEquals(payload.status, 'ok');
  assertEquals(payload.scannedScripts, 1);
  assertEquals(payload.knownPathsFound, ['/messaging/main/inquiries']);
  assertEquals(payload.unknownPaths, ['/messaging/main/offers']);
});

Deno.test('begrenzt die Abrufrate je Betreiber', async () => {
  const { handler } = setup();
  for (let i = 0; i < PROBE_LIMIT_PER_MINUTE; i++) {
    const res = await handler(request({ action: 'probe', endpointIds: ['current-user'] }));
    assertEquals(res.status, 200);
  }
  const blocked = await handler(request({ action: 'probe', endpointIds: ['current-user'] }));
  assertEquals(blocked.status, 429);
});
