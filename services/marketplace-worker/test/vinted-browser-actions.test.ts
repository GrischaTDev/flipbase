import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { replayBrowserDrag, vintedBrowserActions } from '../src/vinted-browser-actions.ts';
import { listingClaimFixture } from './fixtures/marketplace-listing-claim.ts';
import { VintedListingReadError } from '../src/vinted-listing-read-error.ts';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../src/isolated-browser-actions.ts';
import type { VintedLoginDiagnosticEvent } from '../src/vinted-browser-login.ts';

function buyerBrowser(
  accountIds = ['123', '123'],
  destination = 'https://www.vinted.de/items/456-jacke',
  rateLimitedAt?: 'item' | 'options' | 'inquiry',
) {
  const actions: string[] = [];
  let url = 'https://www.vinted.de/';
  type Listener = (response: { status(): number; url(): string }) => void;
  let onResponse: Listener | undefined;
  const page = {
    url: () => url,
    on: (_name: string, handler: Listener) => {
      onResponse = handler;
    },
    off: (_name: string, handler: Listener) => {
      if (onResponse === handler) onResponse = undefined;
    },
    evaluate: async (_fn: unknown, purpose: unknown) =>
      purpose === 'identify' ? { user: { id: accountIds.shift(), login: 'test' } } : false,
    goto: async (address: string) => {
      actions.push(address);
      url = destination;
      return { ok: () => rateLimitedAt !== 'item' };
    },
    getByTestId: (name: string) => ({
      and: (locator: unknown) => {
        assert.equal(name, 'item-buy-button');
        return locator;
      },
    }),
    getByRole: (role: string, options: { name: string; exact: boolean }) => ({
      waitFor: async () => {
        if (rateLimitedAt === 'options')
          onResponse?.({
            status: () => 429,
            url: () => 'https://core.vinted.de/api/v2/offers/request_options',
          });
      },
      click: async () => actions.push([role, options.name, options.exact].join(':')),
    }),
    getByText: (text: string) => ({
      isVisible: async () => text.replace(/\s/g, ' ') === 'Artikelpreis: 12,00 €',
    }),
    locator: (selector: string) => ({
      waitFor: async () => {
        if (rateLimitedAt === 'inquiry')
          onResponse?.({
            status: () => 429,
            url: () => 'https://api.vinted.de/messaging/main/inquiries',
          });
      },
      fill: async (value: string) => actions.push([selector, value].join(':')),
    }),
  };
  const browser = vintedBrowserActions({
    version: () => 'fixture',
    close: async () => undefined,
    contexts: () => [{ pages: () => [page] }],
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserConnection);
  return { actions, browser: isolatedBrowserActions(new BrowserSessionCommands(browser)) };
}

test('öffnet nur die Kasse oder den Angebotsentwurf, ohne zu zahlen oder zu senden', async () => {
  const article = 'https://www.vinted.de/items/456';
  const buy = buyerBrowser();
  await buy.browser.openBuyerItem!('vinted_buy:123:456', async () => undefined);
  assert.deepEqual(buy.actions, [article, 'button:Kaufen:true']);
  const offer = buyerBrowser();
  await offer.browser.openBuyerItem!('vinted_offer:123:456:890:1200', async () => undefined);
  assert.deepEqual(offer.actions, [
    article,
    'button:Verhandeln:true',
    'input#offer[type="number"]:8.90',
  ]);
  const changed = buyerBrowser();
  await changed.browser.openBuyerItem!('vinted_offer:123:456:890:1300', async () => undefined);
  assert.deepEqual(changed.actions, [article, 'button:Verhandeln:true']);
});

test('öffnet die Kasse nur mit passendem Konto und Artikel und erneuter Freigabe', async () => {
  for (const { browser, actions } of [
    buyerBrowser(['123', '999']),
    buyerBrowser(undefined, 'https://www.vinted.de/items/4567-falsch'),
    buyerBrowser(undefined, undefined, 'options'),
  ]) {
    await assert.rejects(browser.openBuyerItem!('vinted_buy:123:456', async () => undefined));
    assert.deepEqual(actions, ['https://www.vinted.de/items/456']);
  }
  const denied = buyerBrowser();
  let allowed = true;
  await assert.rejects(
    denied.browser.openBuyerItem!('vinted_buy:123:456', async () => {
      if (!allowed) throw new Error('Freigabe entzogen');
      allowed = false;
    }),
  );
  assert.ok(!denied.actions.includes('button:Kaufen:true'));
});

test('hält bei 429 an, ohne Folgeklick, Vorbelegung oder zweiten Versuch', async () => {
  for (const stage of ['item', 'options', 'inquiry'] as const) {
    const { browser, actions } = buyerBrowser(undefined, undefined, stage);
    await assert.rejects(
      browser.openBuyerItem!('vinted_offer:123:456:890:1200', async () => undefined),
    );
    assert.deepEqual(actions, [
      'https://www.vinted.de/items/456',
      ...(stage === 'inquiry' ? ['button:Verhandeln:true'] : []),
    ]);
  }
});

test('verweigert fremde Konten, Adressen und Artikel vor dem Öffnen des Verhandlungsdialogs', async () => {
  const invalid = buyerBrowser();
  await assert.rejects(
    invalid.browser.openBuyerItem!('vinted_offer:123:456/checkout', async () => undefined),
  );
  assert.deepEqual(invalid.actions, []);
  for (const { browser, actions } of [
    buyerBrowser(['999']),
    buyerBrowser(['123', '999']),
    buyerBrowser(undefined, 'https://www.vinted.de/items/4561-jacke'),
    buyerBrowser(undefined, 'https://www.vinted.de.example.org/items/456-jacke'),
  ]) {
    await assert.rejects(
      browser.openBuyerItem!('vinted_offer:123:456:890:1200', async () => undefined),
    );
    assert.ok(actions.every((action) => action === 'https://www.vinted.de/items/456'));
  }
});

test('öffnet bei entzogener Freigabe nach dem Laden des Artikels kein Gespräch', async () => {
  const { browser, actions } = buyerBrowser();
  await assert.rejects(
    browser.openBuyerItem!('vinted_offer:123:456', async () => {
      if (actions.length) throw new Error('Dialog geschlossen');
    }),
    /Dialog geschlossen/,
  );
  assert.deepEqual(actions, ['https://www.vinted.de/items/456']);
});

test('direct and isolated login actions preserve the helper attempt and relative elapsed time', async () => {
  for (const isolated of [false, true]) {
    const page = {
      url: () => 'https://www.vinted.de/member/login/2fa',
      goto: async () => undefined,
      locator: () => ({}),
      evaluate: async () => false,
    };
    const actions = vintedBrowserActions({
      version: () => 'fixture',
      close: async () => undefined,
      contexts: () => [{ pages: () => [page] }],
    } as unknown as import('../src/cloud-browser-contracts.ts').BrowserConnection);
    const browser = isolated
      ? isolatedBrowserActions(new BrowserSessionCommands(actions))
      : actions;
    const context = { attemptId: '00000000-0000-0000-0000-000000000001', elapsedMs: 250 };
    const diagnostics: VintedLoginDiagnosticEvent[] = [];
    assert.equal(
      await browser.login!(
        { username: 'private-member', password: 'private-password' },
        async () => undefined,
        context,
        (event) => {
          diagnostics.push(event);
        },
      ),
      'verification_required',
    );
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0]?.attemptId, context.attemptId);
    assert.ok((diagnostics[0]?.elapsedMs ?? 0) >= context.elapsedMs);
    assert.equal(diagnostics[0]?.submissionStarted, false);
    assert.equal(diagnostics[0]?.submissionAttempts, 0);
    assert.doesNotMatch(JSON.stringify(diagnostics), /private-member|private-password/);
  }
});

test('login actions keep a supplied desktop mandatory instead of silently using Playwright input', async () => {
  const diagnostics: VintedLoginDiagnosticEvent[] = [];
  const page = {
    url: () => 'https://www.vinted.de/member/login/email',
    locator: () => ({}),
    evaluate: async () => false,
    waitForURL: async () => undefined,
  };
  const desktop = {
    capture: async () => Buffer.alloc(0),
    click: async () => assert.fail('Manual clicks must not replace missing native login controls'),
    drag: async () => undefined,
    type: async () => assert.fail('Text must not be sent without verified native focus'),
    press: async () => undefined,
  };
  const browser = vintedBrowserActions(
    {
      version: () => 'fixture',
      close: async () => undefined,
      contexts: () => [{ pages: () => [page] }],
    } as unknown as import('../src/cloud-browser-contracts.ts').BrowserConnection,
    desktop,
  );
  assert.equal(
    await browser.login!(
      { username: 'private-member', password: 'private-password' },
      async () => undefined,
      undefined,
      (event) => diagnostics.push(event),
    ),
    'form_unavailable',
  );
  assert.equal(diagnostics.at(-1)?.submissionStarted, false);
  assert.doesNotMatch(JSON.stringify(diagnostics), /private-member|private-password/);
});

test('reading new category choices requires one context and authority before reserving a page', async () => {
  let pages = 0;
  const context = {
    pages: () => [],
    newPage: () => {
      pages++;
      throw new Error('page reserved');
    },
  };
  const actions = vintedBrowserActions({
    version: () => 'fixture',
    close: () => Promise.resolve(),
    contexts: () => [context],
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserConnection);
  const stoppedAt = (step: string) => (error: unknown) =>
    error instanceof VintedListingReadError && error.step === step;
  await assert.rejects(
    actions.readListingCategory!('123', 1223, [5], () => Promise.reject(new Error('revoked'))),
    stoppedAt('authorize'),
  );
  assert.equal(pages, 0);
  const ambiguous = vintedBrowserActions({
    version: () => 'fixture',
    close: () => Promise.resolve(),
    contexts: () => [context, context],
  } as unknown as import('../src/cloud-browser-contracts.ts').BrowserConnection);
  await assert.rejects(
    ambiguous.readListingCategory!('123', 1223, [5], () => Promise.resolve()),
    stoppedAt('reserve'),
  );
  assert.equal(pages, 0);
  await assert.rejects(
    actions.readListingCategory!('123', 1223, [5], () => Promise.resolve()),
    stoppedAt('reserve'),
  );
  assert.equal(pages, 1);
});

test('reading an existing listing requires one context and authority before reserving a page', async () => {
  let pages = 0;
  const context = {
    pages: () => [],
    newPage: () => {
      pages++;
      throw new Error('page reserved');
    },
  };
  const connection = (contexts: unknown[]) =>
    ({
      version: () => 'fixture',
      close: () => Promise.resolve(),
      contexts: () => contexts,
    }) as unknown as import('../src/cloud-browser-contracts.ts').BrowserConnection;
  const actions = vintedBrowserActions(connection([context]));
  const stoppedAt = (step: string) => (error: unknown) =>
    error instanceof VintedListingReadError && error.step === step;
  await assert.rejects(
    actions.readListingContent!('123', '98765', () => Promise.reject(new Error('revoked'))),
    stoppedAt('authorize'),
  );
  await assert.rejects(
    vintedBrowserActions(connection([context, context])).readListingContent!('123', '98765', () =>
      Promise.resolve(),
    ),
    stoppedAt('reserve'),
  );
  assert.equal(pages, 0);
  await assert.rejects(
    actions.readListingContent!('123', '98765', () => Promise.resolve()),
    stoppedAt('reserve'),
  );
  assert.equal(pages, 1);
});

test('manual desktop controls do not use Playwright page input or screenshot', async () => {
  const calls: string[] = [];
  const connection = {
    version: () => 'fixture',
    close: async () => undefined,
    contexts: () => {
      throw new Error('Playwright page controls must not be used');
    },
  };
  const actions = vintedBrowserActions(connection, {
    capture: async () => {
      calls.push('capture');
      return new Uint8Array([1]);
    },
    click: async () => {
      calls.push('click');
    },
    drag: async () => {
      calls.push('drag');
    },
    type: async () => {
      calls.push('type');
    },
    press: async () => {
      calls.push('press');
    },
  });
  await actions.capture?.();
  await actions.click?.(0.5, 0.5);
  await actions.drag?.([
    { x: 0, y: 0, elapsedMs: 0 },
    { x: 1, y: 1, elapsedMs: 100 },
  ]);
  await actions.type?.('fixture');
  await actions.press?.('Enter');
  assert.deepEqual(calls, ['capture', 'click', 'drag', 'type', 'press']);
});

function dragPage(failure?: 'down' | 'move') {
  const events: { name: string; elapsedMs: number }[] = [];
  let startedAt = performance.now();
  let moves = 0;
  const page = {
    viewportSize: () => ({ width: 1000, height: 500 }),
    mouse: {
      move: async (x: number, y: number) => {
        events.push({ name: `move:${x}:${y}`, elapsedMs: performance.now() - startedAt });
        moves++;
        if (moves > 1 && failure === 'move') throw new Error('Synthetic move failure');
      },
      down: async () => {
        startedAt = performance.now();
        events.push({ name: 'down', elapsedMs: 0 });
        if (failure === 'down') throw new Error('Synthetic down failure');
      },
      up: async () => {
        events.push({ name: 'up', elapsedMs: performance.now() - startedAt });
      },
    },
  } as unknown as Page;
  return { page, events };
}

test('replays only supplied mouse positions at their recorded relative times', async () => {
  const { page, events } = dragPage();
  await replayBrowserDrag(page, [
    { x: 0.1, y: 0.2, elapsedMs: 0 },
    { x: 0.5, y: 0.3, elapsedMs: 40 },
    { x: 0.8, y: 0.4, elapsedMs: 120 },
  ]);
  assert.deepEqual(
    events.map((event) => event.name),
    ['move:100:100', 'down', 'move:500:150', 'move:800:200', 'up'],
  );
  assert.ok((events.at(2)?.elapsedMs ?? 0) >= 35);
  assert.ok((events.at(3)?.elapsedMs ?? 0) >= 115);
});

test('releases the mouse and preserves a replay failure', async () => {
  for (const failure of ['down', 'move'] as const) {
    const { page, events } = dragPage(failure);
    await assert.rejects(
      replayBrowserDrag(page, [
        { x: 0.1, y: 0.2, elapsedMs: 0 },
        { x: 0.5, y: 0.2, elapsedMs: 1 },
      ]),
      new RegExp(`Synthetic ${failure} failure`),
    );
    assert.equal(events.at(-1)?.name, 'up');
    assert.equal(events.filter((event) => event.name === 'up').length, 1);
  }
});

test('listing publication requires exactly one reserved browser context and current authority', async () => {
  const context = {
    pages: () => [],
    newPage: () => {
      throw new Error('must not open');
    },
  };
  for (const contexts of [[], [context, context]]) {
    const actions = vintedBrowserActions({
      version: () => 'fixture',
      close: () => Promise.resolve(),
      contexts: () => contexts,
    } as unknown as Parameters<typeof vintedBrowserActions>[0]);
    await assert.rejects(
      actions.submitListing!(
        '123',
        'publish',
        listingClaimFixture.snapshot,
        () => Promise.resolve(),
        () => Promise.resolve(),
        () => Promise.reject(),
        [5],
        { recordSourceDeletion: () => Promise.reject() },
      ),
    );
  }
  const actions = vintedBrowserActions({
    version: () => 'fixture',
    close: () => Promise.resolve(),
    contexts: () => [context],
  } as unknown as Parameters<typeof vintedBrowserActions>[0]);
  await assert.rejects(
    actions.submitListing!(
      '123',
      'publish',
      listingClaimFixture.snapshot,
      () => Promise.resolve(),
      () => Promise.reject(new Error('revoked')),
      () => Promise.reject(),
      [5],
      { recordSourceDeletion: () => Promise.reject() },
    ),
    /revoked/,
  );
  assert.deepEqual(
    await actions.submitListing!(
      '123',
      'vinted_draft',
      listingClaimFixture.snapshot,
      () => Promise.reject(),
      () => Promise.reject(),
      () => Promise.reject(),
      [5],
      { recordSourceDeletion: () => Promise.reject() },
    ),
    { outcome: 'failed', errorCode: 'unsupported' },
  );
});
