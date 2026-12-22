import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import type { BrowserConnection } from '../src/cloud-browser-contracts.ts';
import { vintedBrowserActions } from '../src/vinted-browser-actions.ts';
import { waitForVintedSessionRenewal } from '../src/vinted-session-renewal.ts';

const renewalUrl = 'https://www.vinted.de/session-refresh?ref_url=%2F';

function renewingPage(pollsUntilRenewed: number, events: string[]): Page {
  let polls = 0;
  return {
    url: () => (polls++ < pollsUntilRenewed ? renewalUrl : 'https://www.vinted.de/'),
    waitForLoadState: async () => {
      events.push('renewed');
    },
    goto: async () => {
      events.push('navigate');
      throw new Error('Ende des Tests');
    },
  } as unknown as Page;
}

test('Aktionen beginnen erst nach Vinteds Erneuerung der Anmeldung', async () => {
  const events: string[] = [];
  const page = renewingPage(3, events);
  const connection = {
    close: async () => undefined,
    version: () => 'test',
    contexts: () => [{ pages: () => [page] }],
  } as unknown as BrowserConnection;
  await assert.rejects(
    Promise.resolve(vintedBrowserActions(connection).readListingEdit?.('1', '2')),
  );
  // Die Aktion selbst scheitert an der Testseite; entscheidend ist, dass vorher gewartet wurde.
  assert.equal(events[0], 'renewed');
});

test('eine unfertige Erneuerung wird nach der Wartezeit gemeldet, ohne neu zu laden', async () => {
  const events: string[] = [];
  const page = renewingPage(Number.POSITIVE_INFINITY, events);
  assert.equal(await waitForVintedSessionRenewal(page, async () => undefined, 600), false);
  assert.deepEqual(events, []);
});

test('ohne Erneuerungsseite wird nicht gewartet', async () => {
  const events: string[] = [];
  const startedAt = Date.now();
  assert.equal(
    await waitForVintedSessionRenewal(renewingPage(0, events), async () => undefined),
    true,
  );
  assert.ok(Date.now() - startedAt < 200);
  assert.deepEqual(events, []);
});

test('protokolliert fehlgeschlagene Token-Erneuerung und expire-cookies datenfrei und entfernt Listener', async () => {
  let polls = 0;
  const listeners = new Set<(response: { url(): string; status(): number }) => void>();
  const page = {
    url: () => (polls++ < 1 ? renewalUrl : 'https://www.vinted.de/'),
    on: (event: string, listener: (response: { url(): string; status(): number }) => void) => {
      if (event === 'response') {
        listeners.add(listener);
        listener({ url: () => 'https://www.vinted.de/web/api/auth/refresh', status: () => 401 });
        listener({
          url: () => 'https://www.vinted.de/web/api/auth/expire-cookies',
          status: () => 302,
        });
      }
    },
    off: (event: string, listener: (response: { url(): string; status(): number }) => void) => {
      if (event === 'response') listeners.delete(listener);
    },
    waitForLoadState: async () => undefined,
  } as unknown as Page;

  const lines: string[] = [];
  const originalWrite = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    assert.equal(await waitForVintedSessionRenewal(page, async () => undefined, 2_000), true);
  } finally {
    process.stderr.write = originalWrite;
  }
  assert.equal(listeners.size, 0);
  assert.equal(lines.length, 1);
  const logged = JSON.parse(lines[0]!);
  assert.equal(logged.event, 'vinted_session_refresh_outcome');
  assert.deepEqual(logged.refreshStatuses, [401]);
  assert.equal(logged.expiredCookies, true);
  assert.equal(typeof logged.elapsedMs, 'number');
});
