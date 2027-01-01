import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type { Page, Response } from 'playwright';
import type { VintedBuyerCommand } from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { sendVintedBuyerAction } from '../src/vinted-buyer-action.ts';

const messaging = 'https://api.vinted.de/messaging/main/';
const messagingId = '01a27931-53aa-7c31-89e1-a33a69f1a71f';
const replyId = '01a27931-53aa-7c31-89e1-a33a69f1a72a';
const eur = (amount: string) => ({ currency_code: 'EUR', amount });
const target = {
  itemId: '44',
  sellerId: '8',
  conversationId: null,
  originalPriceCents: 1200,
  currency: 'EUR',
} as const;
const message = { ...target, kind: 'message', text: 'Passt die Jacke bei 180 cm?' } as const;
const offer = { ...target, kind: 'offer', priceCents: 910 } as const;
const inquiry = { conversation_id: messagingId, transaction_id: 73 };
const receipt = {
  outcome: 'sent',
  conversationId: '55',
  messagingId,
  transactionId: '73',
  externalMessageId: '91',
};
const reply = {
  id: replyId,
  conversation_id: messagingId,
  sender_id: 9,
  message_type: 'reply_plain',
  data: { id: 91, content: message.text },
};
const offerEntity = {
  user_id: 9,
  price: eur('9.10'),
  original_price: eur('12'),
  currency: 'EUR',
  transaction_id: 73,
  offer_request_id: 91,
  status: 10,
  current: true,
};
function offerEntry(change: object = {}) {
  return {
    conversation_id: messagingId,
    message_type: 'legacy_offer_request',
    data: { id: 91, entity_type: 'offer_request_message', entity: { ...offerEntity, ...change } },
  };
}

function browser(
  settings: {
    identities?: number[];
    rejectWrite?: number;
    price?: string;
    seller?: number;
    available?: boolean;
    reserved?: boolean;
    missingOptions?: boolean;
    missingDialog?: boolean;
    missingChat?: boolean;
    missingField?: boolean;
    remaining?: number;
    wrongRecipient?: boolean;
    wrongDialogPrice?: boolean;
    changedInput?: boolean;
    limitAt?: 'options' | 'open' | 'submit' | 'read';
    itemPath?: string;
    detail?: object;
    transaction?: object;
    before?: unknown[];
    after?: unknown[];
    reply?: object;
    disconnect?: boolean;
  } = {},
) {
  const calls: string[] = [];
  let onResponse: ((response: Response) => void) | null = null;
  let entered = '';
  let sent = false;
  let accountChecks = 0;
  let authorizations = 0;
  const price = eur(settings.price ?? '12');
  const seller = settings.seller ?? 8;
  const listing = {
    id: 44,
    catalog_id: 2,
    seller_id: seller,
    can_buy: true,
    is_reserved: settings.reserved,
    price,
    title: 'Jacke',
    photos: [],
    plugins: [],
  };
  const chat = () => ({
    id: messagingId,
    core_id_deprecated: 55,
    conversation_type: 'inquiry',
    allow_reply: true,
    opposite_users: [{ type: 'member', data: { id: 8 } }],
    data: {
      transaction_id: 73,
      current_user_side: 'buyer',
      items: [{ inventory_item_id: 44, is_deleted: false }],
      ...settings.transaction,
    },
    messages: sent ? (settings.after ?? [offerEntry()]) : (settings.before ?? []),
    ...settings.detail,
  });
  const triggerLimit = () =>
    onResponse?.({
      status: () => 429,
      url: () => messaging + 'inquiries',
      headerValue: async () => '30',
    } as unknown as Response);
  const field = {
    waitFor: async () => {
      if (settings.missingField) throw new Error('Timeout');
    },
    fill: async (value: string) => {
      entered = value;
      calls.push('fill:' + value);
    },
    inputValue: async () => (settings.changedInput ? '12' : entered),
  };
  const dialog = {
    filter: () => dialog,
    locator: () => field,
    getByText: (text: string) => ({
      isVisible: async () =>
        !settings.wrongDialogPrice && text.replace(/\s+/g, ' ') === 'Artikelpreis: 12,00 €',
    }),
    getByRole: (role: string, { name }: { name: RegExp }) => {
      assert.equal(role, 'button');
      assert.ok(name.test('Bieten') && name.test('Angebot senden'));
      assert.ok(
        name.test('9,10\u00a0€ bieten') && name.test('9,10 € bieten') && name.test('Verhandeln'),
      );
      assert.ok(!name.test('9,11 € bieten') && !name.test('19,10 € bieten'));
      assert.ok(!name.test('Kaufen') && !name.test('Zahlen'));
      return {
        waitFor: async () => undefined,
        isVisible: async () => true,
        isEnabled: async () => true,
        click: async () => {
          calls.push('submit');
          sent = true;
          if (settings.limitAt === 'submit') triggerLimit();
          if (settings.disconnect) throw new Error('Verbindung verloren');
        },
      };
    },
    waitFor: async () => undefined,
  };
  const page = {
    url: () => 'https://www.vinted.de' + (settings.itemPath ?? '/items/44-jacke'),
    on: (_: string, listener: typeof onResponse) => {
      onResponse = listener;
    },
    off: () => {
      onResponse = null;
    },
    goto: async (url: string) => {
      assert.equal(url, 'https://www.vinted.de/items/44');
      calls.push('item');
      return { status: () => 200, ok: () => true };
    },
    locator: (selector: string) => ({
      waitFor: async () => undefined,
      allTextContents: async () =>
        selector === 'script:not([src])'
          ? [
              'self.__next_f.push(' +
                JSON.stringify([1, '0:' + JSON.stringify(listing) + '\n']) +
                ')',
            ]
          : [],
    }),
    getByText: () => ({ first: () => ({ textContent: async () => null }) }),
    getByRole: (role: string, options?: { name: string }) => {
      if (role === 'dialog') return dialog;
      if (options?.name === 'Kaufen') return { isEnabled: async () => settings.available ?? true };
      assert.equal(options?.name, 'Verhandeln');
      return {
        click: async () => {
          calls.push('open');
          if (settings.limitAt === 'open') triggerLimit();
        },
      };
    },
    waitForResponse: async (match: (response: unknown) => boolean) => {
      const response = (url: string, body: unknown, payload: unknown, status: number) => ({
        url: () => url,
        request: () => ({ method: () => 'POST', postDataJSON: () => body }),
        status: () => status,
        ok: () => status === 200,
        headerValue: async () => null,
        json: async () => payload,
      });
      const options = response(
        'https://core.vinted.de/api/v2/offers/request_options',
        { item_ids: [44], seller_id: seller, price },
        {
          request_options: {
            min_price: eur('7.20'),
            max_price: eur('50'),
            max_offer_count: 25,
            remaining_offer_count: settings.remaining ?? 25,
          },
        },
        settings.limitAt === 'options' ? 429 : 200,
      );
      if (match(options)) return settings.missingOptions ? null : options;
      const created = response(
        messaging + 'inquiries',
        { item_ids: [44], receiver_id: settings.wrongRecipient ? 7 : 8 },
        inquiry,
        200,
      );
      assert.ok(match(created));
      if (settings.missingDialog) throw new Error('Timeout');
      return created;
    },
    evaluate: async (fn: (...args: unknown[]) => unknown, arg: unknown) => {
      if (arg === 'identify') {
        calls.push('identity');
        return { user: { id: settings.identities?.[accountChecks++] ?? 9, login: 'test' } };
      }
      if (fn.toString().includes('csrf-token')) return 'csrf';
      if (!arg || typeof arg !== 'object' || !('url' in arg)) return false;
      return runInNewContext('(' + fn.toString() + ')(arg)', {
        arg,
        AbortSignal,
        location: { origin: 'https://www.vinted.de' },
        fetch: async (url: string, init: RequestInit) => {
          assert.equal(init.redirect, 'error');
          assert.equal(init.credentials, 'include');
          const chatUrl = messaging + 'conversations/' + messagingId;
          const response = (data: unknown, status = 200) => ({
            url,
            status,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => data,
          });
          if (url === chatUrl) {
            assert.equal(init.method, 'GET');
            calls.push('chat');
            if (settings.missingChat) return response({}, 503);
            return response(chat(), settings.limitAt === 'read' ? 429 : 200);
          }
          assert.equal(init.method, 'POST');
          assert.equal(new Headers(init.headers).get('X-CSRF-Token'), 'csrf');
          const data = JSON.parse(String(init.body));
          if (url === messaging + 'inquiries') {
            assert.deepEqual(data, { item_ids: ['44'], receiver_id: '8' });
            calls.push('open');
            return response(inquiry);
          }
          assert.equal(url, chatUrl + '/replies');
          assert.deepEqual(data, {
            content: message.text,
            is_personal_data_sharing_check_skipped: false,
            photo_temp_uuids: [],
          });
          calls.push('submit');
          sent = true;
          if (settings.disconnect) throw new Error('Verbindung verloren');
          return response(settings.reply ?? reply);
        },
      });
    },
  } as unknown as Page;
  return {
    calls,
    send: async (command: VintedBuyerCommand) => {
      const result = await sendVintedBuyerAction(page, '9', command, async () => {
        calls.push('authorize');
        if (++authorizations === settings.rejectWrite) throw new Error('Keine Freigabe');
      });
      assert.equal(onResponse, null);
      return result;
    },
  };
}

test('sendet genau eine Erstnachricht nach Freigabe und erhält Vinteds Gesprächskennungen', async () => {
  const { calls, send } = browser();
  assert.deepEqual(await send(message), receipt);
  assert.deepEqual(calls, [
    'identity',
    'item',
    'identity',
    'authorize',
    'open',
    'chat',
    'identity',
    'authorize',
    'submit',
    'identity',
  ]);
  const deferred = browser({ reply: { ...reply, conversation_id: undefined }, after: [reply] });
  assert.deepEqual(await deferred.send({ ...message, conversationId: '55' }), receipt);
  assert.equal(deferred.calls.filter((call) => call === 'submit').length, 1);
});

test('bestätigt das einmal über den Vinted-Dialog gesendete Angebot ausschließlich im zugehörigen Chat', async () => {
  const { calls, send } = browser({ before: [reply], after: [reply, offerEntry()] });
  // Die Nachrichtenkennung aus dem alten Chat darf keinen neuen Versand belegen.
  assert.equal((await send(offer)).outcome, 'unknown');
  assert.equal(calls.filter((call) => call === 'submit').length, 1);
  const fresh = browser({ before: [{ ...reply, data: { id: 45, content: 'Alt' } }] });
  assert.deepEqual(await fresh.send({ ...offer, conversationId: '55' }), receipt);
  assert.deepEqual(fresh.calls, [
    'identity',
    'item',
    'identity',
    'authorize',
    'open',
    'chat',
    'fill:9.10',
    'identity',
    'authorize',
    'submit',
    'chat',
    'identity',
  ]);
});

test('verhindert die Gesprächseröffnung bei falschem Konto, Preis, Verkäufer oder Limit', async () => {
  for (const settings of [
    { identities: [7] },
    { identities: [9, 7] },
    { rejectWrite: 1 },
    { seller: 11 },
    { price: '12.01' },
    { available: false },
    { remaining: 0 },
    { itemPath: '/items/45' },
    { limitAt: 'options' as const },
  ]) {
    const { calls, send } = browser(settings);
    assert.equal((await send(offer)).outcome, 'failed');
    assert.ok(!calls.includes('open'));
  }
  for (const command of [
    { ...offer, sellerId: '9' },
    { ...offer, priceCents: 719 },
    { ...offer, priceCents: 5001 },
    { ...message, text: '' },
    { ...offer, itemId: '../44' },
  ]) {
    const { calls, send } = browser();
    assert.equal((await send(command)).outcome, 'failed');
    assert.ok(!calls.includes('open'));
  }
});

test('trennt eine Reservierung von fehlenden Preisgrenzen und Formularfehlern vor dem Versand', async () => {
  const reserved = browser({ reserved: true });
  assert.deepEqual(await reserved.send(offer), {
    outcome: 'failed',
    errorCode: 'unavailable',
    retryAt: null,
  });
  assert.ok(!reserved.calls.includes('open'));
  for (const [settings, errorCode] of [
    [{ missingOptions: true }, 'offer_options'],
    [{ missingDialog: true }, 'offer_dialog'],
    [{ missingChat: true }, 'offer_chat'],
    [{ missingField: true }, 'offer_price'],
    [{ changedInput: true }, 'offer_price'],
  ] as const) {
    const { calls, send } = browser(settings);
    assert.deepEqual(await send(offer), {
      outcome: 'failed',
      errorCode,
      retryAt: null,
    });
    assert.ok(!calls.includes('submit'));
    if (errorCode === 'offer_options') assert.ok(!calls.includes('open'));
  }
});

test('sperrt den Versand bei Konflikten im Dialog, im Gespräch und bei entzogener Freigabe', async () => {
  for (const settings of [
    { wrongRecipient: true },
    { wrongDialogPrice: true },
    { changedInput: true },
    { identities: [9, 9, 7] },
    { rejectWrite: 2 },
    { detail: { allow_reply: false } },
    { detail: { opposite_users: [{ data: { id: 10 } }] } },
    { detail: { core_id_deprecated: 56 } },
    { transaction: { current_user_side: 'seller' } },
    { transaction: { items: [{ inventory_item_id: 45 }] } },
    { transaction: { items: [{ inventory_item_id: 44, price: eur('12.10') }] } },
    { transaction: { transaction_id: 42 } },
    { before: [{ ...reply, conversation_id: replyId }] },
  ]) {
    const { calls, send } = browser(settings);
    assert.equal((await send({ ...offer, conversationId: '55' })).outcome, 'failed');
    assert.ok(!calls.includes('submit'));
  }
  const mismatch = browser();
  assert.equal((await mismatch.send({ ...message, conversationId: '56' })).outcome, 'failed');
  assert.ok(!mismatch.calls.includes('submit'));
});

test('stoppt bei 429 ohne weitere Anbieterabfrage, nach dem Klick bleibt der Ausgang unklar', async () => {
  for (const limitAt of ['open', 'read', 'submit'] as const) {
    const { calls, send } = browser({ limitAt });
    const result = await send(offer);
    assert.notEqual(result.outcome, 'sent');
    if (result.outcome === 'sent') assert.fail();
    assert.equal(result.errorCode, 'rate_limited');
    if (limitAt !== 'read') assert.ok(result.retryAt);
    assert.equal(result.outcome, limitAt === 'submit' ? 'unknown' : 'failed');
    assert.equal(calls.at(-1), limitAt === 'read' ? 'chat' : limitAt);
  }
});

test('wertet fehlende, alte, widersprüchliche und doppelte Angebotsbelege als unbekannt', async () => {
  for (const settings of [
    { after: [] },
    { before: [offerEntry()] },
    { after: [offerEntry(), offerEntry()] },
    { after: [offerEntry({ user_id: 8 })] },
    { after: [offerEntry({ item_id: 34 })] },
    { after: [offerEntry({ transaction_id: 74 })] },
    { after: [offerEntry({ price: eur('9.11') })] },
    { after: [offerEntry({ currency: 'USD' })] },
    { after: [offerEntry({ original_price: eur('11.99') })] },
    { after: [offerEntry({ offer_request_id: null })] },
    { after: [{ ...offerEntry(), sender_id: 8 }] },
    { identities: [9, 9, 9, 8] },
    { disconnect: true },
  ]) {
    const { calls, send } = browser(settings);
    assert.equal((await send(offer)).outcome, 'unknown');
    assert.equal(calls.filter((call) => call === 'submit').length, 1);
  }
});

test('wiederholt keine verlorene oder widersprüchliche Nachricht', async () => {
  for (const settings of [
    { before: [reply] },
    { reply: { ...reply, sender_id: 8 } },
    { reply: { ...reply, conversation_id: replyId } },
    {
      reply: { ...reply, conversation_id: undefined, data: { id: 92, content: message.text } },
      after: [reply],
    },
    {
      reply: { ...reply, conversation_id: undefined, data: { id: 91, content: 'Anders' } },
      after: [reply],
    },
    { disconnect: true },
    { reply: { ...reply, data: { id: 91, content: 'Andere Nachricht' } } },
  ]) {
    const { calls, send } = browser(settings);
    assert.equal((await send(message)).outcome, 'unknown');
    assert.equal(calls.filter((call) => call === 'submit').length, 1);
  }
});
