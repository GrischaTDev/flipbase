import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Impit } from 'impit';
import { profileId, profileRoot } from '../test-support/vinted-direct-profile.ts';
import {
  chromiumHostOperations,
  dispatchChromiumHostCommand,
} from '../src/chromium-host-broker.ts';
import type { ChromiumContainerLauncher } from '../src/chromium-container-launcher.ts';
import type { CloudBrowserHandle } from '../src/cloud-browser-contracts.ts';
import { CloudBrowserStopUncertainError } from '../src/cloud-browser-contracts.ts';
import { IsolatedChromiumBrowser } from '../src/isolated-chromium-browser.ts';
import { checkoutSession } from '../src/marketplace-browser-checkout.ts';
import { checkoutDraftFromResponse, parseCheckoutDraft } from '../src/vinted-checkout-draft.ts';
import { isVintedDirectReadPath } from '../src/vinted-direct-allowed-addresses.ts';

const proxy = { server: 'http://proxy.example:8080' };
const open = { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' } as const;
const target = { accountId: '123', command: open };
const eur = (amount: string) => ({ amount, currency_code: 'EUR' });
const line = (title: string, value: string) => ({ title, price: eur(value) });
const purchaseId = 'example_1234567890123';
const inquiry = 'https://api.vinted.de/messaging/main/inquiries';
const build = 'https://core.vinted.de/api/v2/purchases/checkout/build';
function example() {
  return {
    code: 0,
    checkout: {
      id: purchaseId,
      components: {
        order_summary_v2: {
          order_items: [{ id: 88 }],
          fees_and_discounts: [
            line('Artikel', '55.00'),
            line('Vinted-Gebühr', '3.45'),
            line('Versand', '5.19'),
          ],
          subtotal: line('Zwischensumme', '63.64'),
          deductions: [line('Aus deinem Geldbeutel', '-24.00')],
        },
        pay_button_v2: { total: line('Gesamtpreis', '39.64') },
        shipping_address: {
          address: {
            user_id: 123,
            is_complete: true,
            line1: 'Testweg 1',
            postal_code: '12345',
            city: 'Teststadt',
          },
        },
        shipping_pickup_options: {
          address_is_missing: false,
          selected_pickup_option: 2,
          pickup_options: {
            home: { price: eur('6.19') },
            pickup: { price: eur('5.19'), contains_different_prices: true },
          },
        },
        payment_method: {
          selected_payment_method: { pay_in_method: { translated_name: 'PayPal' } },
        },
      },
    },
  };
}

async function fixture(t: TestContext) {
  const root = await profileRoot(Date.now() + 3600000);
  t.after(() => rm(root, { recursive: true, force: true }));
  const operations = chromiumHostOperations(
    { inspectProfileProcesses: async () => [] } as unknown as ChromiumContainerLauncher,
    root,
  );
  const host = async (action: string, params: Record<string, unknown> = {}) =>
    (await dispatchChromiumHostCommand({ action, profileId, ...params }, operations)) as Record<
      string,
      unknown
    >;
  const events: string[] = [];
  const posts: string[] = [];
  const config = {
    buyer: 123,
    seller: 4,
    canBuy: true,
    inquiryStatus: 200,
    buildStatus: 200,
    profileStatus: 200,
    uncertain: false,
  };
  t.mock.method(Impit.prototype, 'fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://www.vinted.de/api/v2/users/current')
      return Response.json(
        { user: { id: config.buyer, login: 'fixture' } },
        { status: config.profileStatus },
      );
    if (url === 'https://www.vinted.de/items/88') {
      const listing = {
        id: 88,
        catalog_id: 2,
        seller_id: config.seller,
        title: 'Jacke',
        price: eur('55.00'),
        photos: [],
        plugins: [],
        can_buy: config.canBuy,
      };
      return new Response(
        '<meta name="csrf-token" content="fixture"><script>self.__next_f.push(' +
          JSON.stringify([1, '0:' + JSON.stringify(listing) + '\n']) +
          ')</script>',
        { headers: { 'Content-Type': 'text/html' } },
      );
    }
    posts.push(url);
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('X-CSRF-Token'), 'fixture');
    assert.doesNotMatch(headers.get('Cookie') ?? '', /anon_id|-secret/);
    if (url === inquiry) {
      assert.deepEqual(JSON.parse(String(init.body)), { item_ids: ['88'], receiver_id: '4' });
      return Response.json({ transaction_id: 22 }, { status: config.inquiryStatus });
    }
    assert.equal(url, build);
    assert.deepEqual(JSON.parse(String(init.body)), {
      purchase_items: [{ id: '22', type: 'transaction' }],
    });
    return Response.json(example(), { status: config.buildStatus });
  });
  const provider = new IsolatedChromiumBrowser({
    profiles: {
      acquire: async () => ({
        directory: join(root, profileId),
        confirmStopped: async () => {
          events.push('release');
        },
      }),
      prepareStopped: async () => join(root, profileId),
      recoverStopped: async () => undefined,
    },
    network: { resolve: async () => ({ kind: 'proxy', ...proxy }) },
    launcher: {
      recover: async () => {
        events.push('recover');
      },
      openDirectRead: async (_dir, route, shipping, checkout) => {
        assert.equal(shipping, undefined);
        const { session, accessExpiresAt } = await host('openDirectRead', {
          proxy: route,
          checkout,
        });
        return {
          accessExpiresAt: Number(accessExpiresAt),
          read: async () => assert.fail(),
          prepareCheckout: async (step) => host('prepareCheckout', { session, step }),
          close: async () => {
            await host('closeDirectRead');
            events.push('close-direct');
          },
        };
      },
      launch: async () => {
        events.push('browser');
        if (config.uncertain) throw new CloudBrowserStopUncertainError();
        return {
          close: async () => {
            events.push('close-browser');
          },
          run: async (operation) =>
            operation({
              version: () => 'fixture',
              checkout: async (_account, command, _authorize, draft) => {
                events.push(command.kind);
                if (command.kind === 'open') {
                  if (config.profileStatus === 403) assert.equal(draft, undefined);
                  else
                    assert.deepEqual(draft, {
                      transactionId: '22',
                      purchaseId: config.buildStatus === 403 ? null : purchaseId,
                    });
                }
                return checkoutDraftFromResponse(example(), '22', target).review!;
              },
            }),
        };
      },
    },
  });
  const connect = async () =>
    checkoutSession(await provider.open(profileId, 'checkout'), 'vinted_checkout:123:88');
  const prepare = (handle: CloudBrowserHandle, authorize = async (): Promise<void> => undefined) =>
    handle.run((browser) => browser.checkout!('123', open, authorize));
  return { connect, prepare, events, posts, config, host };
}

test('erste Übersicht ohne Browser, identischer Entwurf erst zur Auswahl, keine Freigabe mit der Vorschau', async (t) => {
  const { connect, prepare, events, posts } = await fixture(t);
  const handle = await connect();
  let approvals = 0;
  const preview = await prepare(handle, async () => {
    approvals++;
  });
  assert.equal(approvals, 2);
  assert.deepEqual(posts, [inquiry, build]);
  assert.deepEqual(events, ['close-direct']);
  assert.equal(preview.canPay, false);
  assert.equal(preview.delivery, 'pickup');
  assert.equal(preview.shipping, null);
  assert.equal(preview.totalCents, 3964);
  assert.equal(preview.balanceCents, 2400);
  assert.equal(preview.payment, 'PayPal');
  assert.match(preview.pickupLabel!, /5,19/);
  assert.equal(Object.hasOwn(preview, 'purchaseId'), false);
  await assert.rejects(prepare(handle));
  await assert.rejects(
    handle.run((browser) =>
      browser.checkout!('123', { kind: 'pay', quote: preview.quote }, async () => undefined),
    ),
  );
  await assert.rejects(
    handle.run((browser) => browser.checkout!('124', { kind: 'shipping' }, async () => undefined)),
  );
  assert.deepEqual(events, ['close-direct']);
  for (const kind of ['shipping', 'payment'] as const)
    await handle.run((browser) => browser.checkout!('123', { kind }, async () => undefined));
  await handle.close();
  assert.deepEqual(events, [
    'close-direct',
    'browser',
    'open',
    'shipping',
    'payment',
    'close-browser',
    'release',
  ]);
  assert.deepEqual(posts, [inquiry, build]);
});

test('bei Kontowechsel, nicht verfügbarem Artikel, anderem Verkäufer und Limit kein Schreibversuch', async (t) => {
  const { connect, prepare, config, events, posts } = await fixture(t);
  for (const change of [
    { buyer: 999 },
    { buyer: 123, canBuy: false },
    { canBuy: true, seller: 7 },
    { seller: 4, profileStatus: 429 },
  ]) {
    Object.assign(config, change);
    const handle = await connect();
    await assert.rejects(prepare(handle));
    await handle.close();
  }
  assert.deepEqual(posts, []);
  assert.equal(events.filter((x) => x === 'release').length, 4);
  assert.ok(!events.includes('browser'));
});

test('bei widerrufener Freigabe und unklarem Ausgang nach dem Schreiben niemals automatisch wiederholen', async (t) => {
  const { connect, prepare, config, events, posts } = await fixture(t);
  for (const phase of ['inquiry', 'build', 'unknown', 'limited', 'failed']) {
    config.inquiryStatus = phase === 'unknown' ? 502 : phase === 'limited' ? 429 : 200;
    config.buildStatus = phase === 'failed' ? 500 : 200;
    const handle = await connect();
    let calls = 0;
    await assert.rejects(
      prepare(handle, async () => {
        if ((++calls === 1 ? 'inquiry' : 'build') === phase) throw new Error('Zugriff widerrufen');
      }),
    );
    await handle.close();
  }
  assert.deepEqual(posts, [inquiry, inquiry, inquiry, inquiry, build]);
  assert.ok(!events.includes('browser'));
});

test('bei abgelehntem Aufbau nur die bekannte Transaktion fortsetzen, vor dem ersten Schreiben reguläre Kasse öffnen', async (t) => {
  const { connect, prepare, config, events, posts } = await fixture(t);
  config.buildStatus = 403;
  const handle = await connect();
  await prepare(handle);
  await handle.close();
  config.profileStatus = 403;
  const next = await connect();
  await prepare(next);
  await next.close();
  assert.deepEqual(posts, [inquiry, build]);
  assert.equal(events.filter((x) => x === 'browser').length, 2);
});

test('Host trennt Kasse, Lesen, Versand und Wiederholungen und nimmt keine freien Adressen an', async (t) => {
  const { host, posts } = await fixture(t);
  for (const url of [inquiry, build, '/api/v2/purchases/checkout/build'])
    assert.equal(isVintedDirectReadPath(url), false);
  await assert.rejects(
    host('openDirectRead', {
      checkout: target,
      proxy,
      shipping: { transactionId: '22', readOnly: false },
    }),
  );
  await assert.rejects(
    host('openDirectRead', { checkout: { ...target, transactionId: '22' }, proxy }),
  );
  const normal = await host('openDirectRead', { proxy });
  await assert.rejects(host('prepareCheckout', { session: normal['session'], step: 'verify' }));
  const { session } = await host('openDirectRead', { proxy, checkout: target });
  const step = (step: string) => host('prepareCheckout', { session, step });
  await assert.rejects(host('directRead', { session, path: '/api/v2/users/current' }));
  await assert.rejects(host('prepareCheckout', { session, step: 'verify', url: build }));
  await assert.rejects(step('pay'));
  await assert.rejects(step('build'));
  await step('verify');
  await step('inquiry');
  await assert.rejects(step('inquiry'));
  await step('build');
  await assert.rejects(step('build'));
  assert.deepEqual(posts, [inquiry, build]);
});

test('Schließen verhindert einen ausstehenden Schreibversuch und räumt einen unklaren Browserstart auf', async (t) => {
  const { connect, prepare, events, posts, config } = await fixture(t);
  const first = await connect();
  await assert.rejects(
    prepare(first, async () => {
      void first.close();
    }),
  );
  await first.close();
  assert.deepEqual(posts, []);
  assert.deepEqual(events, ['close-direct', 'release']);
  config.uncertain = true;
  const second = await connect();
  await prepare(second);
  await assert.rejects(
    second.run((browser) => browser.checkout!('123', { kind: 'payment' }, async () => undefined)),
  );
  await second.close();
  assert.deepEqual(events.slice(-3), ['browser', 'recover', 'release']);
});

test('falscher Artikel oder Kontobezug stoppt, ungeprüfte Summen liefern keine Vorschau', () => {
  const read = (data: ReturnType<typeof example>) =>
    checkoutDraftFromResponse(data, '22', target).review;
  const data = example();
  const {
    order_summary_v2: summary,
    pay_button_v2: pay,
    shipping_address: address,
  } = data.checkout.components;
  summary.order_items[0]!.id = 99;
  assert.throws(() => read(data));
  summary.order_items[0]!.id = 88;
  address.address.user_id = 999;
  assert.throws(() => read(data));
  address.address.user_id = 123;
  summary.fees_and_discounts[0]!.price.amount = '55.01';
  assert.throws(() => read(data));
  summary.fees_and_discounts[0]!.price.amount = '55.00';
  pay.total.price.amount = '39.65';
  assert.equal(read(data), null);
  pay.total.price.amount = '0.00';
  summary.deductions[0]!.price.amount = '-63.64';
  assert.equal(read(data)?.canPay, false);
  summary.subtotal.price.currency_code = 'USD';
  assert.equal(read(data), null);
  assert.throws(() => parseCheckoutDraft({ purchaseId: '../wrong?pay=true', transactionId: '22' }));
});
