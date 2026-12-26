// Vergleicht `read_dashboard_overview` mit den Kostenregeln der App. Beide Seiten rechnen an
// denselben zufälligen Datensätzen und müssen auf den Cent übereinstimmen.
// Legt alles in einer Transaktion an und verwirft sie am Ende.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const container = process.env.DASHBOARD_TEST_DB_CONTAINER;
if (!container || !/^supabase_db_[a-zA-Z0-9_-]+$/.test(container))
  throw new Error('DASHBOARD_TEST_DB_CONTAINER muss einen getrennten Testcontainer benennen.');

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Die Regeln der App stammen aus dem echten Quelltext, nicht aus einer Kopie. */
async function loadApplicationRules() {
  // Innerhalb des Projekts, damit die Ausgabe dessen Abhängigkeiten findet.
  const directory = await mkdtemp(join(root, 'node_modules', '.dashboard-parity-'));
  try {
    const outfile = join(directory, 'rules.mjs');
    await build({
      stdin: {
        contents: `
          import '@angular/compiler';
          export { SalesService } from './src/app/core/services/sales.service';
          export { purchaseWithTotals } from './src/app/core/models/purchase-record';
          export * from './src/app/features/dashboard/models/dashboard-overview-data';
          export * from './src/app/features/dashboard/testing/dashboard-overview-from-records';
        `,
        resolveDir: root,
        loader: 'ts',
      },
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      tsconfig: resolve(root, 'tsconfig.json'),
      logLevel: 'error',
    });
    return await import(pathToFileURL(outfile));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const TODAY = [
  [2026, 11, 24],
  [2027, 0, 3],
  [2026, 2, 31],
  [2028, 1, 29],
];
const RANGES = ['today', 'last_7_days', 'month', 'year'];
const PLATFORMS = ['all', 'vinted', 'eBay', 'Flohmarkt'];

/** Fester Startwert: Ein Fehler lässt sich mit demselben Datensatz wiederholen. */
function createRandom(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const integer = (low, high) => low + Math.floor(next() * (high - low + 1));
  return {
    integer,
    chance: (probability) => next() < probability,
    pick: (values) => values[integer(0, values.length - 1)],
    euro: (low, high) => integer(low * 100, high * 100) / 100,
    id: () =>
      [8, 4, 4, 4, 12]
        .map((length) => Array.from({ length }, () => integer(0, 15).toString(16)).join(''))
        .join('-'),
  };
}

const cents = (value) => Math.round(value * 100) / 100;
const day = (date) => date.toISOString().slice(0, 10);

function createRecords(seed, { unknownCosts, saleCount }) {
  const random = createRandom(seed);
  const workspaceId = random.id();
  const userId = random.id();
  const rows = {
    catalog_products: [],
    catalog_product_media: [],
    purchases: [],
    purchase_lines: [],
    purchase_costs: [],
    inventory_items: [],
    item_costs: [],
    item_media: [],
    stock_lots: [],
    sales: [],
    sale_lines: [],
    sale_line_lot_allocations: [],
    sale_cost_entries: [],
    returns: [],
    shipping_orders: [],
  };
  let sequence = 0;
  /** Eindeutige Zeitpunkte, damit beide Seiten gleich sortieren. */
  const timestamp = (date, hour = random.integer(0, 23)) => {
    sequence += 1;
    return `${date}T${String(hour).padStart(2, '0')}:${String(Math.floor(sequence / 60) % 60).padStart(2, '0')}:${String(sequence % 60).padStart(2, '0')}.${String(sequence % 1000).padStart(3, '0')}Z`;
  };
  // Dicht um die geprüften Stichtage, sonst blieben kurze Zeiträume leer.
  const date = () => {
    const [year, month, date] = random.pick(TODAY);
    const span = random.pick([2, 14, 65, 400]);
    return day(new Date(Date.UTC(year, month, date + 1 - random.integer(0, span))));
  };
  const laterThan = (start, days) =>
    day(new Date(Date.parse(start) + random.integer(0, days) * 86_400_000));

  const products = Array.from({ length: 6 }, () => {
    const id = random.id();
    rows.catalog_products.push({ id, workspace_id: workspaceId, title: 'Katalogartikel' });
    for (let index = random.integer(0, 2); index > 0; index -= 1)
      rows.catalog_product_media.push({
        id: random.id(),
        workspace_id: workspaceId,
        catalog_product_id: id,
        storage_path: `catalog-products/${workspaceId}/${id}/${random.id()}.webp`,
        is_primary: index === 1,
        sort_order: index,
        created_at: timestamp('2025-01-01'),
      });
    return id;
  });

  const items = [];
  const lots = [];
  for (let index = 0; index < 40; index += 1) {
    const id = random.id();
    const known = !random.chance(unknownCosts);
    const price = !known && random.chance(0.5) ? null : random.euro(0, 300);
    const finalized = known || (price === null && random.chance(0.5));
    const purchaseDate = date();
    rows.purchases.push({
      id,
      workspace_id: workspaceId,
      title: 'Einkauf',
      type: 'lot',
      purchase_date: purchaseDate,
      purchase_price: price,
      discount_amount: random.chance(0.2) ? random.euro(0, 5) : 0,
      entry_status: finalized ? 'finalized' : random.pick(['draft', 'capturing']),
      finalized_at: finalized ? timestamp(purchaseDate) : null,
      finalized_by: finalized ? userId : null,
      receiving_status: random.pick(['received', 'ordered', 'archived']),
    });
    for (let count = random.pick([0, 0, 1, 2]); count > 0; count -= 1)
      rows.purchase_costs.push({
        id: random.id(),
        workspace_id: workspaceId,
        purchase_id: id,
        type: 'shipping',
        amount: random.euro(1, 9),
      });
    const lineId = random.id();
    rows.purchase_lines.push({
      id: lineId,
      workspace_id: workspaceId,
      purchase_id: id,
      catalog_product_id: random.pick(products),
      title_snapshot: 'Position',
      line_kind: 'quantity',
      ordered_quantity: 20,
      received_quantity: 20,
      price_mode: 'open',
    });
    for (let count = 0; count < 8; count += 1) {
      const packaged = random.chance(unknownCosts);
      const item = {
        id: random.id(),
        workspace_id: workspaceId,
        purchase_id: random.chance(unknownCosts) ? null : id,
        purchase_line_id: packaged ? null : lineId,
        source_package_line_id: packaged ? lineId : null,
        title: `Artikel ${items.length + 1}`,
        allocated_purchase_cost: packaged ? null : random.integer(0, 600_000) / 10_000,
        status: random.pick(['received', 'ready', 'listed', 'reserved', 'archived', 'defective']),
        created_at: timestamp(date()),
      };
      if (packaged) item.purchase_id = id;
      items.push(item);
      rows.inventory_items.push(item);
      if (random.chance(0.15))
        rows.item_costs.push({
          id: random.id(),
          inventory_item_id: item.id,
          type: 'cleaning',
          amount: random.euro(0, 12),
        });
      for (let media = random.pick([0, 0, 1, 3]); media > 0; media -= 1)
        rows.item_media.push({
          id: random.id(),
          inventory_item_id: item.id,
          storage_path: `${workspaceId}/${item.id}/${media}.webp`,
          mime_type: random.pick([null, 'image/webp', 'application/pdf']),
          is_primary: media === 2,
          created_at: timestamp('2025-01-02', 3 - media),
        });
    }
    const received = random.integer(1, 12);
    const lot = {
      id: random.id(),
      workspace_id: workspaceId,
      purchase_id: id,
      purchase_line_id: lineId,
      catalog_product_id: random.pick(products),
      received_quantity: received,
      remaining_quantity: received,
      unit_cost: random.chance(unknownCosts) ? null : random.integer(0, 500_000_000) / 10_000_000,
      received_at: timestamp(date()),
    };
    lots.push(lot);
    rows.stock_lots.push(lot);
  }

  const freeItems = [...items];
  for (let index = 0; index < saleCount; index += 1) {
    const id = random.id();
    const saleDate = date();
    const kind = random.pick(['lines', 'lines', 'lines', 'lines', 'legacy', 'bare']);
    const voided = random.chance(0.06);
    const price = random.euro(0, 180);
    const sale = {
      id,
      workspace_id: workspaceId,
      platform: random.pick(['vinted', 'vinted', 'eBay', 'ebay', 'Flohmarkt']),
      sale_date: saleDate,
      created_at: timestamp(saleDate),
      sale_price: price,
      sale_price_total: random.chance(0.3) ? null : price,
      shipping_revenue: random.chance(0.4) ? random.euro(0, 8) : 0,
      platform_fee: random.chance(0.6) ? random.euro(0, 12) : 0,
      shipping_cost: random.euro(0, 7),
      packaging_cost: random.euro(0, 2),
      other_costs: random.euro(0, 2),
      refund_amount: null,
      returned_at: null,
      inventory_item_id: null,
      voided_at: voided ? timestamp(saleDate) : null,
      voided_by: voided ? userId : null,
      void_reason: voided ? 'Test' : null,
    };
    rows.sales.push(sale);
    let itemRevenue = price;
    if (kind === 'legacy' || (kind === 'bare' && unknownCosts > 0)) {
      const item = kind === 'legacy' ? freeItems.pop() : null;
      if (item) {
        sale.inventory_item_id = item.id;
        item.status = 'sold';
      }
    } else {
      itemRevenue = 0;
      for (let position = random.pick([1, 1, 2, 3]); position > 0; position -= 1) {
        const lot = random.chance(0.4)
          ? random.pick(lots.filter((candidate) => candidate.remaining_quantity > 0))
          : null;
        const item = lot ? null : freeItems.pop();
        if (!lot && !item) continue;
        const quantity = lot ? random.integer(1, lot.remaining_quantity) : 1;
        const unitPrice = random.euro(0, 90);
        const lineId = random.id();
        const cost = lot
          ? cents((lot.unit_cost ?? 0) * quantity)
          : cents(item.allocated_purchase_cost ?? 0);
        rows.sale_lines.push({
          id: lineId,
          workspace_id: workspaceId,
          sale_id: id,
          catalog_product_id: lot ? lot.catalog_product_id : null,
          inventory_item_id: item?.id ?? null,
          title_snapshot: `Position ${rows.sale_lines.length + 1}`,
          quantity,
          unit_sale_price: unitPrice,
          line_total: cents(unitPrice * quantity),
          cost_of_goods_sold: random.chance(unknownCosts) ? null : cost,
          tax_mode: 'diff_25a',
          created_at: timestamp(saleDate, 24 - 1),
        });
        itemRevenue += cents(unitPrice * quantity);
        if (item) {
          item.status = 'sold';
          if (position === 1) sale.inventory_item_id = item.id;
        }
        if (lot) {
          const second =
            quantity > 1 && random.chance(0.3)
              ? lots.find((candidate) => candidate !== lot && candidate.remaining_quantity > 0)
              : undefined;
          const parts = second
            ? [
                [lot, quantity - 1],
                [second, 1],
              ]
            : [[lot, quantity]];
          for (const [source, part] of parts) {
            source.remaining_quantity -= part;
            if (random.chance(unknownCosts)) continue;
            const allocated = cents((source.unit_cost ?? 0) * part);
            rows.sale_line_lot_allocations.push({
              id: random.id(),
              workspace_id: workspaceId,
              sale_line_id: lineId,
              stock_lot_id: source.id,
              quantity: random.chance(unknownCosts) ? part + 1 : part,
              unit_cost: source.unit_cost ?? 0,
              allocated_cost: allocated,
              active_allocated_cost: random.chance(unknownCosts) ? null : allocated,
            });
          }
        }
      }
    }
    if (random.chance(0.3))
      for (let count = random.integer(1, 2); count > 0; count -= 1)
        rows.sale_cost_entries.push({
          id: random.id(),
          workspace_id: workspaceId,
          sale_id: id,
          category: 'other',
          amount: random.euro(0, 6),
        });

    const gross = cents(itemRevenue + (kind === 'lines' ? sale.shipping_revenue : 0));
    const refund = random.pick(['', '', '', '', '', 'credits', 'full', 'legacy', 'stored']);
    if (refund === 'credits' || refund === 'full') {
      const amounts = Array.from({ length: random.integer(1, 3) }, () => cents(gross / 5));
      for (const [position, amount] of amounts.entries())
        rows.returns.push({
          id: random.id(),
          workspace_id: workspaceId,
          sale_id: id,
          credit_note_number: `G-${rows.returns.length + 1}`,
          reason: 'other',
          return_date: laterThan(saleDate, 60),
          refund_amount: amount,
          is_full_refund: refund === 'full' && position === 0,
        });
      // Ältere Teilgutschriften stehen nur im Gesamtbetrag des Verkaufs.
      sale.refund_amount = cents(
        amounts.reduce((sum, amount) => sum + amount, 0) + (random.chance(0.3) ? gross / 10 : 0),
      );
      if (refund === 'full') sale.returned_at = timestamp(laterThan(saleDate, 60));
    } else if (refund === 'legacy') {
      sale.returned_at = timestamp(laterThan(saleDate, 60));
      sale.refund_amount = random.pick([null, 0, cents(gross / 4), gross]);
    } else if (refund === 'stored') sale.refund_amount = cents(gross / 4);

    for (let count = random.pick([0, 0, 1, 2]); count > 0; count -= 1)
      rows.shipping_orders.push({
        id: random.id(),
        workspace_id: workspaceId,
        sale_id: id,
        order_number: `V-${rows.shipping_orders.length + 1}`,
        platform: sale.platform,
        item_title: 'Paket',
        package_type: 'Paket',
        status: random.pick(['ready_to_pack', 'label_printed', 'shipped', 'delivered']),
        created_at: timestamp(saleDate),
      });
  }
  return { workspaceId, userId, rows };
}

const literal = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'`;
const argument = (value) => (value === null ? 'null' : `'${String(value).replaceAll("'", "''")}'`);
const call = (name, values) =>
  `public.${name}(${Object.entries(values)
    .map(([key, value]) => `${key} => ${argument(value)}`)
    .join(', ')})`;

/** Eingebettete Datensätze wie in den bisherigen Abfragen von Verkauf, Lager und Einkauf. */
const readRecords = (workspaceId) => {
  const nested = (table, alias, condition, extra = '', order = 'created_at') =>
    `(select coalesce(jsonb_agg(to_jsonb(${alias}) ${extra} order by ${alias}.${order}), '[]'::jsonb)
      from public.${table} ${alias} where ${condition})`;
  const productMedia = (id) =>
    `jsonb_build_object('catalog_product_media', ${nested('catalog_product_media', 'cm', `cm.catalog_product_id = ${id}`)})`;
  const purchase = (id) => `(select to_jsonb(p) from public.purchases p where p.id = ${id})`;
  const item = (id) => `(select to_jsonb(i) || jsonb_build_object(
      'purchase', ${purchase('i.purchase_id')},
      'costs', ${nested('item_costs', 'ic', 'ic.inventory_item_id = i.id', '', 'id')},
      'media', ${nested('item_media', 'im', 'im.inventory_item_id = i.id')},
      'purchase_line', (select jsonb_build_object('purchase_id', pl.purchase_id,
        'catalog_product', ${productMedia('pl.catalog_product_id')})
        from public.purchase_lines pl where pl.id = i.purchase_line_id))
    from public.inventory_items i where i.id = ${id})`;
  const allocation = `|| jsonb_build_object('stock_lot',
      (select to_jsonb(l) || jsonb_build_object('purchase', ${purchase('l.purchase_id')})
        from public.stock_lots l where l.id = a.stock_lot_id))`;
  const line = `|| jsonb_build_object(
      'inventory_item', ${item('sl.inventory_item_id')},
      'catalog_product', ${productMedia('sl.catalog_product_id')},
      'stock_movements', '[]'::jsonb,
      'lot_allocations', ${nested('sale_line_lot_allocations', 'a', 'a.sale_line_id = sl.id', allocation, 'id')})`;
  const own = (alias) => `${alias}.workspace_id = '${workspaceId}'`;
  return `select jsonb_build_object(
    'sales', ${nested(
      'sales',
      's',
      own('s'),
      `|| jsonb_build_object(
        'inventory_item', ${item('s.inventory_item_id')},
        'sale_lines', ${nested('sale_lines', 'sl', 'sl.sale_id = s.id', line)},
        'refunds', ${nested('returns', 'r', 'r.sale_id = s.id', '', 'id')},
        'cost_entries', ${nested('sale_cost_entries', 'c', 'c.sale_id = s.id', '', 'id')})`,
      'sale_date desc, s.created_at desc',
    )},
    'purchases', ${nested('purchases', 'p', own('p'), `|| jsonb_build_object('costs', ${nested('purchase_costs', 'pc', 'pc.purchase_id = p.id', '', 'id')})`, 'id')},
    'shippingOrders', ${nested('shipping_orders', 'o', own('o'), '', 'created_at desc')});`;
};

const rules = await loadApplicationRules();
const { DASHBOARD_ROW_CHUNK: CHUNK } = rules;
const salesService = Object.assign(Object.create(rules.SalesService.prototype), {
  profitEngine: { calculateHoldingDurationDays: () => 0 },
});

const requests = TODAY.flatMap(([year, month, date]) =>
  RANGES.flatMap((range) =>
    PLATFORMS.map((platform) => ({
      range,
      platform,
      today: new Date(year, month, date),
    })),
  ),
);

const ownRights = requests.findIndex(
  (request) => request.range === 'year' && request.platform === 'all',
);

const datasets = [
  [11, { unknownCosts: 0, saleCount: 160 }],
  [12, { unknownCosts: 0, saleCount: 160 }],
  [13, { unknownCosts: 0.02, saleCount: 160 }],
  [14, { unknownCosts: 0.08, saleCount: 160 }],
  [15, { unknownCosts: 0.3, saleCount: 40 }],
];
const seen = { sales: 0, known: 0, unknown: 0, laterPages: 0 };

for (const [seed, options] of datasets) {
  const { workspaceId, userId, rows } = createRecords(seed, options);
  const answersFor = (request) => [
    `select ${call('read_dashboard_overview', rules.dashboardOverviewArguments(workspaceId, request))};`,
    `select ${call('dashboard_sale_page', { ...rules.dashboardSelectionArguments(workspaceId, request), p_page: 2, p_page_size: CHUNK })};`,
  ];
  const script = [
    'begin;',
    // Zustände älterer Buchungen lassen sich über die heutigen Buchungswege nicht mehr erzeugen.
    'set local session_replication_role = replica;',
    `insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
      values ('${userId}', 'authenticated', 'authenticated', '${userId}@example.test', '{}', '{}');`,
    `insert into public.workspaces(id, name) values ('${workspaceId}', 'Vergleich');`,
    `insert into public.workspace_members(workspace_id, user_id, role) values ('${workspaceId}', '${userId}', 'owner');`,
    ...Object.entries(rows)
      .filter(([, entries]) => entries.length)
      .map(([table, entries]) => {
        const columns = Object.keys(entries[0]).join(', ');
        return `insert into public.${table}(${columns}) select ${columns}
          from jsonb_populate_recordset(null::public.${table}, ${literal(entries)}::jsonb);`;
      }),
    'set local session_replication_role = origin;',
    // Ohne Statistik über die eben angelegten Zeilen wählt PostgreSQL ungünstige Pläne.
    ...Object.keys(rows).map((table) => `analyze public.${table};`),
    readRecords(workspaceId),
    // Die Prüfung der Zeilenrechte kostet ein Vielfaches der Rechnung. Darum läuft sie je
    // Datensatz nur für den größten Zeitraum, dessen Ergebnis gleich sein muss.
    ...requests.flatMap(answersFor),
    'set local role authenticated;',
    `select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, role: 'authenticated' })}', true) \\g /dev/null`,
    ...answersFor(requests[ownRights]),
    'rollback;',
  ].join('\n');
  const output = execFileSync(
    'docker',
    ['exec', '-i', container, 'psql', '-XAtq', '-U', 'postgres', '-d', 'postgres'].concat([
      '-v',
      'ON_ERROR_STOP=1',
    ]),
    { input: script, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024 },
  );
  const [stored, ...answers] = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const records = {
    ...stored,
    sales: stored.sales.map((sale) => salesService.mapLoadedSale(sale)),
    purchases: stored.purchases.map((purchase) => rules.purchaseWithTotals(purchase)),
  };
  assert.equal(records.sales.length, options.saleCount);
  assert.deepEqual(answers.slice(-2), answers.slice(2 * ownRights, 2 * ownRights + 2));
  for (const [index, request] of requests.entries()) {
    const expected = rules.dashboardOverviewFromRecords(request, records, 2 * CHUNK);
    const label = `Datensatz ${seed}, ${request.range}, ${request.platform}, ${request.today.toDateString()}`;
    assert.deepEqual(
      answers[2 * index],
      { ...expected, rows: expected.rows.slice(0, CHUNK) },
      label,
    );
    // Ohne zweite Seite antwortet die Datenbank mit der letzten vorhandenen.
    if (expected.rows.length > CHUNK)
      assert.deepEqual(answers[2 * index + 1], expected.rows.slice(CHUNK), `${label}, Folgeseite`);
    seen.sales += expected.current.sales;
    if (expected.current.sales) seen[expected.current.grossProfit === null ? 'unknown' : 'known']++;
    seen.laterPages += expected.rows.length > CHUNK ? 1 : 0;
  }
}
// Ein leerer Vergleich wäre ebenfalls gleich.
for (const [name, count] of Object.entries(seen)) assert.ok(count > 10, `Zu wenige Fälle: ${name}`);
console.log(
  `Übersicht stimmt in ${datasets.length * requests.length} Vergleichen überein: ${JSON.stringify(seen)}`,
);
