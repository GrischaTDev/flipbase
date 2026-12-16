import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../src/isolated-browser-actions.ts';
import {
  MarketplaceBrowserSessionBroker,
  MarketplaceBrowserSessionEndedError,
} from '../src/marketplace-browser-session-broker.ts';
import { CloudSetupPresenceRequiredError } from '../src/marketplace-cloud-setup.ts';
import { submitVintedVerificationCode } from '../src/vinted-browser-verification.ts';

async function verificationFixture(
  cancelChannel: 'connected' | 'destroyed' | 'legacy' = 'connected',
) {
  let releaseDiagnosis!: () => void;
  let diagnosisStarted!: () => void;
  const diagnosis = new Promise<void>((resolve) => {
    releaseDiagnosis = resolve;
  });
  const diagnosing = new Promise<void>((resolve) => {
    diagnosisStarted = resolve;
  });
  const counts = { fills: 0, submissions: 0, stopped: 0, released: 0 };
  let evaluations = 0;
  const submit = {
    count: async () => 1,
    isVisible: async () => true,
    isEnabled: async () => true,
    click: async () => {
      counts.submissions++;
    },
  };
  const form = {
    count: async () => 1,
    locator: (selector: string) =>
      selector.startsWith('button[type="submit"]') ? submit : { count: async () => 1 },
  };
  const page = {
    url: () => 'https://www.vinted.de/member/login/2fa',
    evaluate: async () => {
      if (++evaluations === 3) {
        diagnosisStarted();
        await diagnosis;
      }
      return false;
    },
    locator: () => ({
      count: async () => 1,
      first: () => ({ locator: () => form }),
      nth: () => ({
        isVisible: async () => true,
        fill: async () => {
          counts.fills++;
        },
      }),
    }),
  } as unknown as Page;
  const identity = { id: '123', username: 'fixture' };
  const commands = new BrowserSessionCommands({
    version: () => 'fixture',
    verify: (code, authorize) => submitVintedVerificationCode(page, code, authorize),
    identify: async () => identity,
  });
  const starts: unknown[] = [];
  const browser = isolatedBrowserActions({
    request: async (input) => {
      if (input.action === 'start') starts.push(input.operation);
      const request = commands.request(JSON.parse(JSON.stringify(input)));
      if (input.action === 'cancel' && cancelChannel !== 'connected') {
        void request.catch(() => undefined);
        if (cancelChannel === 'legacy') return {};
        throw new Error('Sitzungskanal beendet');
      }
      // Der echte Sessionserver überträgt Fehler ohne private Meldungen.
      return request.then(
        (value) => JSON.parse(JSON.stringify(value)),
        () => ({ kind: 'error', code: 'failed' }),
      );
    },
  });
  const scope = {
    workspaceId: 'fixture-workspace',
    connectionId: 'fixture-connection',
    userId: 'fixture-user',
    userAccessToken: 'fixture-token',
  };
  const broker = new MarketplaceBrowserSessionBroker({
    recovery: { recover: async () => undefined },
    leases: {
      acquire: async (scope) => ({
        id: 'fixture-session',
        scope,
        expiresAt: Date.now() + 90_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => {
        counts.released++;
      },
    },
    profiles: { resolve: async () => 'fixture-profile' },
    browsers: {
      open: async () => ({
        run: async (operation) => operation(browser),
        close: async () => {
          counts.stopped++;
          releaseDiagnosis();
        },
      }),
      stop: async () => {
        throw new Error('Der geöffnete Browser muss über sein Handle enden');
      },
    },
  });
  const sessionId = await broker.open(scope);
  let authorizations = 0;
  const presenceError = new CloudSetupPresenceRequiredError();
  const verify = () =>
    broker.run(scope, sessionId, async (browser) => {
      try {
        return await browser.verify!('123456', async () => {
          if (++authorizations === 5) throw presenceError;
        });
      } catch (error) {
        // Nur dieser lokale Fehler darf wie beim HTTP-Guard die Sitzung pausieren.
        if (error === presenceError) return 'submission_unconfirmed';
        throw error;
      }
    });
  return {
    broker,
    commands,
    counts,
    diagnosing,
    identity,
    releaseDiagnosis,
    scope,
    sessionId,
    starts,
    verify,
  };
}

test('isolated SMS cancellation waits for the real verification helper before reusing its session', async () => {
  const fixture = await verificationFixture();
  let settled = false;
  const outcome = fixture.verify().finally(() => {
    settled = true;
  });
  try {
    await fixture.diagnosing;
    await setImmediate();
    assert.equal(settled, false, 'Der Controller darf den laufenden Abbruch nicht quittieren');
    assert.equal(fixture.counts.stopped, 0);
    fixture.releaseDiagnosis();
    assert.equal(await outcome, 'submission_unconfirmed');
    assert.deepEqual(
      await fixture.broker.run(fixture.scope, fixture.sessionId, (browser) => browser.identify!()),
      fixture.identity,
    );
    assert.deepEqual(fixture.starts, [
      { name: 'verify', arguments: ['123456'] },
      { name: 'identify', arguments: [] },
    ]);
    assert.deepEqual(fixture.counts, { fills: 1, submissions: 0, stopped: 0, released: 0 });
  } finally {
    fixture.releaseDiagnosis();
    await outcome.catch(() => undefined);
    await fixture.broker.shutdown();
  }
});

test('an unfinished SMS cancellation expires after five seconds and physically stops its browser', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const fixture = await verificationFixture();
  let settled = false;
  const outcome = fixture.verify().then(
    (value) => {
      settled = true;
      return value;
    },
    (error: unknown) => {
      settled = true;
      return error;
    },
  );
  try {
    await fixture.diagnosing;
    await setImmediate();
    context.mock.timers.tick(4_999);
    await setImmediate();
    assert.equal(settled, false);
    assert.equal(fixture.counts.stopped, 0);
    await assert.rejects(
      fixture.commands.request({ action: 'start', operation: { name: 'identify', arguments: [] } }),
      /Browseraktion läuft bereits/,
    );
    context.mock.timers.tick(1);
    assert.ok((await outcome) instanceof MarketplaceBrowserSessionEndedError);
    assert.equal(fixture.starts.length, 1);
    assert.deepEqual(fixture.counts, { fills: 1, submissions: 0, stopped: 1, released: 1 });
  } finally {
    fixture.releaseDiagnosis();
    await outcome;
    await fixture.broker.shutdown();
  }
});

for (const channel of ['destroyed', 'legacy'] as const) {
  test(`a ${channel} cancellation channel cannot masquerade as a resumable SMS presence loss`, async () => {
    const fixture = await verificationFixture(channel);
    try {
      await assert.rejects(fixture.verify(), MarketplaceBrowserSessionEndedError);
      assert.equal(fixture.starts.length, 1);
      assert.deepEqual(fixture.counts, { fills: 1, submissions: 0, stopped: 1, released: 1 });
    } finally {
      fixture.releaseDiagnosis();
      await fixture.broker.shutdown();
    }
  });
}
