import assert from 'node:assert/strict';
import test from 'node:test';
import { readConfig } from '../src/config.ts';
import { runPrivacyCleanup } from '../src/privacy-cleanup.ts';

const config = readConfig({
  WEB_PUSH_ENABLED: 'false',
  SUPABASE_URL: 'https://db.example.test/',
  SUPABASE_SERVICE_ROLE_KEY: 'test-key',
});

test('ohne vollständige Datenbankkonfiguration kein Lauf und kein Timer', async () => {
  for (const settings of [
    { ...config, serviceKey: '' },
    { ...config, supabaseUrl: ' ' },
  ]) {
    const shutdown = new AbortController();
    const calls: string[] = [];
    await runPrivacyCleanup(settings, shutdown.signal, {
      now: () => 0,
      fetch: async () => {
        calls.push('fetch');
        return Response.json({ ok: true });
      },
      wait: async () => {
        calls.push('wait');
        shutdown.abort();
      },
      log: (message) => calls.push(message),
    });
    assert.deepEqual(calls, []);
  }
});

test('sofortiger Lauf ohne Push, stündlicher Folgetermin und Abbruch beim Herunterfahren', async () => {
  const shutdown = new AbortController();
  const requests: { url: string; init?: RequestInit }[] = [];
  const waits: number[] = [];
  let elapsed = 0;
  await runPrivacyCleanup(config, shutdown.signal, {
    now: () => elapsed,
    fetch: async (url, init) => {
      requests.push({ url: String(url), init });
      elapsed += 125;
      return Response.json({ ok: true });
    },
    wait: async (ms, signal) => {
      assert.equal(signal, shutdown.signal);
      waits.push(ms);
      elapsed += ms;
      if (waits.length === 2) {
        shutdown.abort();
        signal.throwIfAborted();
      }
    },
    log: (message) => assert.fail(message),
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(waits, [3600000 - 125, 3600000 - 125]);
  const first = requests[0]!;
  assert.equal(first.url, 'https://db.example.test/rest/v1/rpc/run_privacy_cleanup');
  assert.equal(first.init?.method, 'POST');
  assert.equal(first.init?.body, '{}');
  assert.equal(first.init?.redirect, 'error');
  const headers = new Headers(first.init?.headers);
  assert.equal(headers.get('Authorization'), 'Bearer test-key');
  assert.equal(headers.get('apikey'), 'test-key');
  assert.ok(first.init?.signal?.aborted);
});

test('fehlende oder ungültige Bestätigung führt spätestens nach fünf Minuten zu einem neuen Versuch', async () => {
  const responses = [
    () => Response.json({ ok: false, error: 'Interne Details' }),
    () => Response.json({ ok: 'true' }),
    () => Response.json({}),
    () => Response.json(null),
    () => new Response(null, { status: 204 }),
    () => Response.json({ ok: true }, { status: 500 }),
    () => new Response('Kein JSON'),
    () => {
      throw new Error('Verbindungsfehler mit vertraulichen Angaben');
    },
  ];
  const shutdown = new AbortController();
  const logs: string[] = [];
  const waits: number[] = [];
  let elapsed = 0;
  await runPrivacyCleanup(config, shutdown.signal, {
    now: () => elapsed,
    fetch: async () => {
      elapsed += 3000;
      return responses[waits.length]?.() ?? Response.json({ ok: true });
    },
    wait: async (ms) => {
      waits.push(ms);
      elapsed += ms;
      if (waits.length > responses.length) shutdown.abort();
    },
    log: (message) => logs.push(message),
  });
  assert.deepEqual(waits, [...responses.map(() => 300000 - 3000), 3600000 - 3000]);
  assert.deepEqual(
    logs,
    responses.map(() => 'Datenschutzprüfung fehlgeschlagen.\n'),
  );
});

test('Abbruch während der Anfrage beendet den Lauf ohne Fehlermeldung', async () => {
  const shutdown = new AbortController();
  await runPrivacyCleanup(config, shutdown.signal, {
    now: () => 0,
    fetch: async () => {
      shutdown.abort();
      throw new Error('Abbruch');
    },
    wait: async () => assert.fail('Kein weiterer Lauf geplant'),
    log: (message) => assert.fail(message),
  });
});
