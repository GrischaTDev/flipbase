import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVintedShippingLabelResult } from '../src/vinted-shipping-label-contracts.ts';
import {
  executeVintedShippingLabel,
  isVintedShippingLabelUrl,
  VintedShippingLabelError,
  type VintedShippingLabelAdapter,
} from '../src/vinted-browser-shipping-label.ts';

const labelUrl =
  'https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/9f7jte2ih25oazq13x9bc9130fai?X-Amz-Expires=604800&X-Amz-Signature=abc';

test('lesende Wiederherstellung bestellt auch bei verfügbarem Bestellknopf keinen Versandschein', async () => {
  const { adapter, calls } = vinted();
  const result = await executeVintedShippingLabel(
    adapter,
    '1',
    '500969788562',
    '24052549356',
    true,
  );
  assert.equal(result.outcome, 'pending');
  assert.equal(result.requested, false);
  assert.equal(
    calls.some((call) => call.method === 'PUT'),
    false,
  );
});

// Transaktion eines Bestellchats vom 20.12.2026, persönliche Angaben ersetzt.
function vinted(
  overrides: {
    actions?: readonly string[];
    options?: unknown;
    addresses?: unknown;
    labelUrls?: readonly unknown[];
    relation?: Record<string, unknown>;
  } = {},
) {
  const calls: { path: string; method: string; body?: unknown }[] = [];
  const labelUrls = [...(overrides.labelUrls ?? [labelUrl])];
  let authorized = 0;
  const adapter: VintedShippingLabelAdapter = {
    async read(path) {
      calls.push({ path, method: 'GET' });
      if (path === '/api/v2/transactions/24052549356')
        return {
          transaction: {
            id: 24052549356,
            user_side: 'seller',
            seller_id: 1,
            order: { transaction_id: 24052549356, user_msg_thread_id: 500969788562 },
            available_actions: overrides.actions ?? ['order_shipping_label', 'use_payments'],
            shipment: { id: 51458635363 },
            ...overrides.relation,
          },
        };
      if (path === '/api/v2/shipments/51458635363/label_options')
        return {
          label_options: overrides.options ?? {
            carrier: { name: 'DPD Shop2Shop' },
            sender: { phone_number: '+49000000000', phone_number_requirement: 'mandatory' },
            drop_offs: [
              {
                type: 'point',
                options: [{ type: 'parcel_shop', label_types: ['digital', 'printable'] }],
              },
            ],
          },
        };
      if (path === '/api/v2/user_addresses')
        return { user_addresses: overrides.addresses ?? [{ id: 777, entry_type: 2 }] };
      if (path === '/api/v2/shipments/51458635363/label_url')
        return { label_url: labelUrls.length > 1 ? labelUrls.shift() : labelUrls[0] };
      throw new Error('unerwarteter Abruf ' + path);
    },
    async write(path, method, body) {
      calls.push({ path, method, body });
      return { shipment: { id: 51458635363 } };
    },
    async authorize() {
      authorized += 1;
    },
    wait: () => Promise.resolve(),
  };
  return { adapter, calls, authorized: () => authorized };
}

test('fordert den druckfertigen Versandschein an und liefert den Vinted-Dateilink', async () => {
  const { adapter, calls, authorized } = vinted();
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.deepEqual(result, {
    outcome: 'ready',
    transactionId: '24052549356',
    shipmentId: '51458635363',
    labelType: 'printable',
    carrierName: 'DPD Shop2Shop',
    labelUrl,
    requested: true,
  });
  assert.deepEqual(
    calls.find((call) => call.method === 'PUT'),
    {
      path: '/api/v2/transactions/24052549356/shipment/order',
      method: 'PUT',
      body: { seller_address_id: 777, drop_off_type: null, label_type: 'printable' },
    },
  );
  assert.equal(authorized(), 1);
});

test('wählt für den vorgegebenen DPD-Dienst den Druckschein vor dem digitalen Schein', async () => {
  const { adapter, calls } = vinted({
    options: {
      carrier: { name: 'DPD Classic' },
      sender: { phone_number_requirement: 'optional' },
      drop_offs: [
        {
          type: 'point',
          options: [{ type: 'parcel_shop', label_types: ['digital', 'printable'] }],
        },
      ],
    },
    labelUrls: [null, labelUrl],
  });
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.equal(result.outcome, 'ready');
  assert.equal(result.carrierName, 'DPD Classic');
  assert.equal(result.labelType, 'printable');
  assert.equal(result.labelUrl, labelUrl);
  assert.deepEqual(
    calls.filter((call) => call.method === 'PUT'),
    [
      {
        path: '/api/v2/transactions/24052549356/shipment/order',
        method: 'PUT',
        body: { seller_address_id: 777, drop_off_type: null, label_type: 'printable' },
      },
    ],
  );
});

test('nimmt den digitalen Schein nur, wenn Vinted keinen druckfertigen anbietet', async () => {
  const { adapter, calls } = vinted({
    options: {
      carrier: { name: 'DHL' },
      sender: { phone_number_requirement: 'optional' },
      drop_offs: [{ options: [{ label_types: ['digital'] }] }],
    },
  });
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.equal(result.labelType, 'digital');
  assert.equal(
    (calls.find((call) => call.method === 'PUT')?.body as Record<string, unknown>)['label_type'],
    'digital',
  );
});

// Gemessene Antwortform eines DHL-Verkaufs vom 19.11.2026: ein Abgabeweg mit drei Abgabeorten.
test('fordert bei DHL den QR-Schein an, obwohl Vinted mehrere Abgabeorte nennt', async () => {
  const place = (type: string, name: string) => ({
    type,
    name,
    label_types: ['digital'],
    printer_requirement: 'printer_not_required',
  });
  const { adapter, calls } = vinted({
    options: {
      carrier: { name: 'DHL DE' },
      sender: { phone_number: '+49000000000', phone_number_requirement: 'optional' },
      drop_offs: [
        {
          type: 'point',
          provides_nearby_drop_off_points: true,
          options: [
            place('locker', 'Packstation and Paketbox'),
            place('parcel_shop', 'DHL Paketshop'),
            place('post_office', 'Postfiliale'),
          ],
        },
      ],
    },
  });
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.equal(result.outcome, 'ready');
  assert.equal(result.labelType, 'digital');
  assert.equal(result.carrierName, 'DHL DE');
  assert.deepEqual(
    calls.filter((call) => call.method === 'PUT').map((call) => call.body),
    [{ seller_address_id: 777, drop_off_type: null, label_type: 'digital' }],
  );
});

test('wählt den Druckschein, wenn ihn mindestens ein Abgabeort anbietet', async () => {
  const { adapter } = vinted({
    options: {
      sender: { phone_number_requirement: 'optional' },
      drop_offs: [
        {
          type: 'point',
          options: [{ label_types: ['digital'] }, { label_types: ['digital', 'printable'] }],
        },
      ],
    },
  });
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.equal(result.labelType, 'printable');
});

test('holt einen bereits angeforderten Schein ohne erneute Anforderung', async () => {
  const { adapter, calls, authorized } = vinted({
    actions: ['send_shipping_label', 'track_shipment'],
  });
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.equal(result.outcome, 'ready');
  assert.equal(result.requested, false);
  assert.equal(result.carrierName, 'DPD Shop2Shop');
  assert.equal(
    calls.some((call) => call.method === 'PUT'),
    false,
  );
  assert.equal(authorized(), 0);
});

test('holt den vorhandenen Versandschein auch ohne Antwort zu den Versandangaben', async () => {
  const { adapter } = vinted({ actions: ['send_shipping_label'] });
  const read = adapter.read;
  adapter.read = (path) =>
    path.endsWith('/label_options')
      ? Promise.reject(new VintedShippingLabelError('provider_unavailable'))
      : read(path);
  const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
  assert.equal(result.outcome, 'ready');
  assert.equal(result.carrierName, null);
});

test('wartet auf die Erstellung und meldet einen noch nicht fertigen Schein als ausstehend', async () => {
  const waiting = vinted({ labelUrls: [null, null, labelUrl] });
  assert.equal(
    (await executeVintedShippingLabel(waiting.adapter, '1', '500969788562', '24052549356')).outcome,
    'ready',
  );
  const never = vinted({ labelUrls: [null] });
  const pending = await executeVintedShippingLabel(
    never.adapter,
    '1',
    '500969788562',
    '24052549356',
  );
  assert.equal(pending.outcome, 'pending');
  assert.equal(pending.requested, true);
});

test('fordert nichts an, wenn Auswahl, Adresse oder Telefonnummer unklar sind', async () => {
  for (const [overrides, errorCode] of [
    [
      {
        options: {
          drop_offs: [
            { type: 'point', options: [{ label_types: ['printable'] }] },
            { type: 'home', options: [{ label_types: ['printable'] }] },
          ],
        },
      },
      'label_choice_required',
    ],
    [{ addresses: [] }, 'address_missing'],
    [{ addresses: {} }, 'provider_unavailable'],
    [{ addresses: [{}] }, 'provider_unavailable'],
    [
      {
        addresses: [
          { id: 1, entry_type: 1 },
          { id: 2, entry_type: 1 },
        ],
      },
      'address_choice_required',
    ],
    [
      {
        options: {
          sender: { phone_number_requirement: 'mandatory' },
          drop_offs: [{ options: [{ label_types: ['printable'] }] }],
        },
      },
      'phone_required',
    ],
    [{ actions: ['use_payments'] }, 'not_available'],
    [{ relation: { current_user_side: 'buyer' } }, 'not_seller'],
    [{ relation: { user_side: 'buyer' } }, 'not_seller'],
    [{ relation: { seller_id: 2 } }, 'not_seller'],
    [{ relation: { order: { transaction_id: 24052549356, user_msg_thread_id: 5 } } }, 'not_seller'],
    [
      { relation: { order: { transaction_id: 5, user_msg_thread_id: 500969788562 } } },
      'not_seller',
    ],
    [{ relation: { id: 1 } }, 'not_seller'],
  ] as const) {
    const { adapter, calls, authorized } = vinted(overrides);
    const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356');
    assert.equal(result.outcome, 'failed');
    assert.equal(parseVintedShippingLabelResult(result).errorCode, errorCode);
    assert.equal(result.requested, false);
    assert.equal(authorized(), 0);
    assert.equal(
      calls.some((call) => call.method === 'PUT'),
      false,
    );
  }
});

test('übernimmt Anmelde- und Sperrfehler von Vinted als Fehlercode', async () => {
  const { adapter } = vinted();
  adapter.read = async () => {
    throw new VintedShippingLabelError('challenge_required');
  };
  assert.equal(
    (await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356')).errorCode,
    'challenge_required',
  );
});

test('lädt ausschließlich Dateien aus Vinteds Versandschein-Ablage', () => {
  assert.equal(isVintedShippingLabelUrl(labelUrl), true);
  for (const url of [
    'http://svc-shipping-labels.s3.eu-central-1.amazonaws.com/x',
    'https://svc-shipping-labels.s3.eu-central-1.amazonaws.com.evil.test/x',
    'https://evil.test/svc-shipping-labels.s3.eu-central-1.amazonaws.com/x',
    'https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/x#frag',
    null,
  ])
    assert.equal(isVintedShippingLabelUrl(url), false, String(url));
});

test('Automatische Abholung bestellt nie und prüft die Versand-ID', async () => {
  for (const [shipmentId, outcome] of [
    ['51458635363', 'pending'],
    ['999', 'failed'],
  ] as const) {
    const { adapter, calls } = vinted();
    const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356', {
      mode: 'read',
      shipmentId,
    });
    assert.equal(result.outcome, outcome);
    assert.ok(calls.every((call) => call.method === 'GET'));
  }
});
test('Die Präferenz entscheidet nur, wenn beide Formate verfügbar sind', async () => {
  for (const [mode, types, expected] of [
    ['digital', ['printable', 'digital'], 'digital'],
    ['print', ['digital', 'printable'], 'printable'],
    ['print', ['digital'], 'digital'],
    ['digital', ['printable'], 'printable'],
  ] as const) {
    const { adapter, calls } = vinted({
      options: { drop_offs: [{ options: [{ label_types: types }] }] },
    });
    const result = await executeVintedShippingLabel(adapter, '1', '500969788562', '24052549356', {
      mode,
      shipmentId: '51458635363',
    });
    assert.equal(result.labelType, expected);
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
  }
});
