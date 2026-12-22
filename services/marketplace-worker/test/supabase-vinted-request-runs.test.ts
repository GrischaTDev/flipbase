import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SupabaseVintedRequestRuns } from '../src/supabase-vinted-request-runs.ts';

test('measured syncs are reported with the account name and without account data', async () => {
  const calls: { url: string; body?: string }[] = [];
  const runs = new SupabaseVintedRequestRuns({
    url: 'https://db.example',
    serviceRoleKey: 'key',
    fetch: (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body as string | undefined });
      return Response.json(init?.method === 'POST' ? 1 : [{ display_name: 'Testkonto' }]);
    }) as typeof fetch,
  });
  await runs.record('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', [
    {
      method: 'direct',
      result: 'ok',
      startedAt: Date.parse('2026-12-18T16:00:00Z'),
      durationMs: 1499.6,
      steps: [{ label: 'konto', status: 200, ms: 300 }],
    },
  ]);
  const { p_runs } = JSON.parse(calls[1]?.body ?? '{}') as { p_runs: Record<string, unknown>[] };
  const { run_key, ...run } = p_runs[0] ?? {};
  assert.match(String(run_key), /^worker:/);
  assert.deepEqual(run, {
    started_at: '2026-12-18T16:00:00.000Z',
    account_label: 'Testkonto',
    method: 'direct',
    result: 'ok',
    duration_ms: 1500,
    requests: [{ label: 'konto', status: 200, ms: 300 }],
  });
});

test('an opened chat is marked so it does not distort the sync comparison', async () => {
  let body = '';
  const runs = new SupabaseVintedRequestRuns({
    url: 'https://db.example',
    serviceRoleKey: 'key',
    fetch: (async (_url: string | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') body = init.body;
      return Response.json(init?.method === 'POST' ? 1 : []);
    }) as typeof fetch,
  });
  const attempt = {
    method: 'direct',
    result: 'ok',
    startedAt: 0,
    durationMs: 1,
    steps: [],
  } as const;
  await runs.record('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', [attempt], 'conversation');
  const { p_runs } = JSON.parse(body) as { p_runs: Record<string, unknown>[] };
  assert.deepEqual(p_runs[0]?.['detail'], { anlass: 'Chat geöffnet' });
  await runs.record('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', [attempt], 'shipping');
  assert.deepEqual(JSON.parse(body).p_runs[0].detail, { anlass: 'Versandschein' });
});
