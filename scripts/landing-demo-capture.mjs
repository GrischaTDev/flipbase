// Erst nach einem aktuellen Anwendungsbau ausführen. Alle Antworten sind lokale
// Fixtures; weder eine Anmeldung noch ein Anbieter- oder Datenbankzugriff erfolgt.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, mkdir, stat, mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  DEMO_CAPTURE_TIME,
  demoCaptureViewport,
  inspectDemoCapture,
} from './landing-demo-capture-audit.mjs';

const root = process.cwd();
const require = createRequire(join(root, 'package.json'));
const { chromium, expect } = require('@playwright/test');
const output = join(root, 'landing/images/product-demo');
const app = join(root, 'dist/flipbase/browser');
const selected = process.argv.slice(2);
const temporary = await mkdtemp(join(tmpdir(), 'flipbase-demo-capture-'));
const fixtureFile = join(temporary, 'fixture.cjs');
await require('esbuild').build({
  stdin: {
    contents: ['kleinanzeigen-fixture', 'dashboard-overview-fixture']
      .map((name) => `export * from './${name}';`)
      .join(''),
    resolveDir: join(root, 'e2e/support'),
  },
  outfile: fixtureFile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
});
const { answerDashboardOverview, mockKleinanzeigen } = await import(pathToFileURL(fixtureFile));
const workspaceId = '25000000-0000-4000-8000-000000000011';
const date = '2026-12-20';
const shirt = await readFile(join(root, 'landing/images/sweatshirt.svg'), 'utf8');
const photoFiles = {
  'feed-1.webp': join(root, 'landing/images/feed/feed-1.webp'),
  'feed-2.webp': join(root, 'landing/images/feed/feed-2.webp'),
  'feed-3.webp': join(root, 'landing/images/feed/feed-3.webp'),
  'feed-4.webp': join(root, 'landing/images/feed/feed-4.webp'),
  'studio-before.webp': join(root, 'landing/images/studio-before.webp'),
};
const demoPhotoNames = [
  'feed-1.webp',
  'feed-2.webp',
  'feed-3.webp',
  'feed-4.webp',
  'studio-before.webp',
];
const demoPhotoUrl = (index) =>
  'https://images1.vinted.net/flipbase-demo/' + demoPhotoNames[index % demoPhotoNames.length];
const pad2 = (n) => String(n).padStart(2, '0');
const monthCounts = [16, 18, 21, 20, 23, 25, 22, 24, 27, 29, 31, 29];
const purchaseSellers = [
  'Vintage Großhandel',
  'Secondhand Markt',
  'Privatankauf',
  'Flohmarkt Paket',
  'Bale Mix · 12 Teile',
  'Depot Vintage',
];
const purchaseTitles = [
  'Vintage Mix · 8 Teile',
  'Nike & Adidas Paket',
  'Fleece & Jacken · 5 Teile',
  'Denim Auswahl · 6 Teile',
  'Sweatshirts · 7 Teile',
  'Privatankauf Konvolut',
];
const purchases = [];
for (let m = 0; m < 12; m += 1) {
  for (let j = 0; j < 3; j += 1) {
    const idx = m * 3 + j;
    const day = m === 11 ? 2 + j * 6 : 4 + j * 9;
    const purchaseDate = `2026-${pad2(m + 1)}-${pad2(day)}`;
    const amount = 72 + ((m * 11 + j * 27) % 88);
    const title = purchaseTitles[idx % purchaseTitles.length];
    const seller = purchaseSellers[idx % purchaseSellers.length];
    const num = 101 + idx;
    purchases.push({
      id: `35000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
      workspace_id: workspaceId,
      title,
      notes: title,
      record_number: String(num),
      type: 'single',
      purchase_date: purchaseDate,
      purchase_price: amount,
      purchase_type: 'single',
      entry_status: 'finalized',
      status: 'received',
      seller_type: 'private',
      seller_name: seller,
      supplier: null,
      source: null,
      costs: [],
      items: [],
      purchase_lines: [
        {
          id: 'line-' + idx,
          ordered_quantity: 1,
          title_snapshot: title,
          unit_purchase_price: amount,
          line_total: amount,
          line_kind: 'single',
          position_kind: 'free',
          received_quantity: 1,
        },
      ],
      discount_amount: 0,
      created_at: purchaseDate + 'T10:00:00Z',
      updated_at: purchaseDate + 'T10:00:00Z',
    });
  }
}
const saleCatalog = [
  ['Nike Vintage Windbreaker', 'Nike', 'L', 'Jacken', 48, 16],
  ['Adidas Retro Track Jacket', 'Adidas', 'M', 'Jacken', 44, 15],
  ['Carhartt Work Jacket', 'Carhartt', 'L', 'Jacken', 79, 28],
  ['Levi’s 501 Straight Jeans', 'Levi’s', '32/32', 'Jeans', 42, 13],
  ['Ralph Lauren Half-Zip Knit', 'Ralph Lauren', 'M', 'Strick', 52, 18],
  ['Heavy Boxy Hoodie', 'Vintage', 'L', 'Hoodies', 36, 11],
  ['Vintage Crewneck Sweatshirt', 'Vintage', 'M', 'Sweatshirts', 39, 12],
  ['Patagonia Synchilla Fleece', 'Patagonia', 'M', 'Jacken', 69, 24],
  ['Champion Reverse Weave', 'Champion', 'L', 'Sweatshirts', 45, 14],
  ['Fleece Half-Zip Pullover', 'Vintage', 'M', 'Sweatshirts', 34, 10],
];
const saleTitles = saleCatalog.map(([t]) => t);
const sales = [];
let saleSeq = 0;
for (let m = 0; m < 12; m += 1) {
  const count = monthCounts[m];
  for (let i = 0; i < count; i += 1) {
    saleSeq += 1;
    const item = saleCatalog[(saleSeq + m) % saleCatalog.length];
    const [title, brand, size, category, basePrice, baseCost] = item;
    const maxDay = m === 11 ? 19 : 27;
    const day = 1 + ((i * 3 + m) % maxDay);
    const saleDate = `2026-${pad2(m + 1)}-${pad2(day)}`;
    const platformCycle = ['vinted', 'vinted', 'ebay', 'vinted', 'kleinanzeigen'];
    const platform = platformCycle[saleSeq % platformCycle.length];
    const price = basePrice + ((saleSeq * 3) % 7) - 2;
    const cost = baseCost;
    const fee = platform === 'ebay' ? Math.round(price * 0.08 * 100) / 100 : 0;
    const shipping = platform === 'kleinanzeigen' ? 0 : 2.5;
    const profit = Math.round((price - cost - fee - shipping) * 100) / 100;
    const holdingDays = 3 + (saleSeq % 12);
    const purchaseDateObj = new Date(saleDate + 'T10:00:00Z');
    purchaseDateObj.setUTCDate(purchaseDateObj.getUTCDate() - holdingDays);
    const itemPurchaseDate = purchaseDateObj.toISOString().slice(0, 10);
    const purchaseRef = purchases[(m * 3 + (i % 3)) % purchases.length];
    sales.push({
      id: `45000000-0000-4000-8000-${String(saleSeq).padStart(12, '0')}`,
      workspace_id: workspaceId,
      inventory_item_id: `55000000-0000-4000-8000-${String(saleSeq).padStart(12, '0')}`,
      platform,
      sale_price: price,
      sale_date: saleDate,
      platform_fee: fee,
      shipping_cost: shipping,
      packaging_cost: 0,
      other_costs: 0,
      net_profit: profit,
      roi: Math.round((profit / cost) * 100),
      holding_duration_days: holdingDays,
      cost_basis_status: 'known',
      cost_basis_amount: cost,
      inventory_item: {
        id: `55000000-0000-4000-8000-${String(saleSeq).padStart(12, '0')}`,
        workspace_id: workspaceId,
        title,
        brand,
        size,
        category,
        condition: 'used',
        allocated_purchase_cost: cost,
        tax_purchase_cost: cost,
        purchase: {
          id: purchaseRef.id,
          workspace_id: workspaceId,
          entry_status: 'finalized',
          purchase_price: purchaseRef.purchase_price,
          purchase_date: itemPurchaseDate,
        },
        media: [],
        costs: [],
      },
      sale_lines: [],
      returned_at: null,
      voided_at: null,
      created_at: saleDate + 'T12:00:00Z',
    });
  }
}
sales.reverse();
// Sorge dafür, dass die Top-5-Gewinnliste in Auswertungen fünf verschiedene Artikel zeigt.
const distinctTopShowcase = [
  ['Carhartt Work Jacket', 109, 28, 5, 'vinted'],
  ['Patagonia Synchilla Fleece', 96, 24, 6, 'vinted'],
  ['Ralph Lauren Half-Zip Knit', 85, 18, 4, 'ebay'],
  ['Nike Vintage Windbreaker', 79, 16, 3, 'vinted'],
  ['Adidas Retro Track Jacket', 72, 15, 7, 'kleinanzeigen'],
];
distinctTopShowcase.forEach(([title, price, cost, holdingDays, platform], idx) => {
  const target = sales.find(
    (s) => s.inventory_item.title === title && s.sale_date.startsWith('2026-12'),
  );
  if (!target) return;
  const fee = platform === 'ebay' ? Math.round(price * 0.08 * 100) / 100 : 0;
  const shipping = platform === 'kleinanzeigen' ? 0 : 2.5;
  const profit = Math.round((price - cost - fee - shipping) * 100) / 100;
  const purchaseDateObj = new Date(target.sale_date + 'T10:00:00Z');
  purchaseDateObj.setUTCDate(purchaseDateObj.getUTCDate() - holdingDays);
  target.platform = platform;
  target.sale_price = price;
  target.platform_fee = fee;
  target.shipping_cost = shipping;
  target.net_profit = profit;
  target.roi = Math.round((profit / cost) * 100);
  target.holding_duration_days = holdingDays;
  target.cost_basis_amount = cost;
  target.inventory_item.allocated_purchase_cost = cost;
  target.inventory_item.tax_purchase_cost = cost;
  target.inventory_item.purchase.purchase_date = purchaseDateObj.toISOString().slice(0, 10);
});
purchases.reverse();
const expenses = [];
for (let m = 0; m < 12; m += 1) {
  const expenseDate = `2026-${pad2(m + 1)}-${pad2(m === 11 ? 14 : 18)}`;
  const items = [
    ['Versandmaterial', 'Papier & Paket', 28 + (m % 4) * 5],
    ['Software', 'Software-Abonnement', 35.99],
  ];
  items.forEach(([title, vendor, amount], idx) => {
    const idNum = m * 2 + idx + 1;
    expenses.push({
      id: `expense-${idNum}`,
      workspace_id: workspaceId,
      deleted_at: null,
      title,
      vendor_name: vendor,
      category_id: 'demo-category',
      quantity: 1,
      gross_amount: amount,
      vat_rate: 19,
      expense_date: expenseDate,
      due_date: expenseDate,
      payment_date: m === 11 && idx === 0 ? null : expenseDate,
      status: m === 11 && idx === 0 ? 'open' : 'paid',
      recurring_rule_id: null,
      notes: '',
      created_at: expenseDate,
      updated_at: expenseDate,
    });
  });
}

const bankTransactions = [39, -31].map((amount, index) => ({
  id: '75000000-0000-4000-8000-00000000000' + (index + 1),
  workspace_id: workspaceId,
  booking_date: date,
  value_date: date,
  counterparty_name: index === 0 ? 'Vinted Auszahlung' : 'Papier & Paket',
  counterparty_iban: null,
  purpose: index === 0 ? 'Vintage Sweatshirt' : 'Versandmaterial',
  amount,
  currency: 'EUR',
  source_format: 'csv',
  status: 'pending',
  match_json: null,
  booked_at: null,
}));
let vintedConn1Id = null;
let vintedConn2Id = null;
function prepareResponse(route, options) {
  const url = new URL(route.request().url());
  const name = url.pathname.split('/').at(-1);
  if (
    name === 'marketplace_account_entries' &&
    options.headers?.['content-range'] &&
    !options.headers['content-range'].endsWith('/0')
  )
    options = { ...options, headers: { ...options.headers, 'content-range': '0-2/3' } };
  if (!('json' in options)) return options;
  let json = structuredClone(options.json);
  if (name === 'ebay-account') {
    const request = route.request().postDataJSON();
    const scope = { workspaceId, connectionId: request.connectionId };
    if (request.action === 'inbox')
      return {
        ...options,
        status: 200,
        json: {
          ...scope,
          conversations: [],
          total: 1,
          offset: 0,
          hasMore: false,
          nextOffset: null,
        },
      };
    if (request.action === 'listing_settings')
      return {
        ...options,
        status: 200,
        json: {
          ...scope,
          payment: [{ id: '1', name: 'Standard' }],
          fulfillment: [{ id: '2', name: 'DHL Paket' }],
          returns: [{ id: '3', name: 'Standard' }],
        },
      };
    if (request.action === 'listing_traffic')
      return {
        ...options,
        status: 200,
        json: {
          ...scope,
          startDate: '2026-11-01',
          endDate: date,
          lastUpdatedDate: date,
          items: request.listingIds.map((listingId, index) => ({
            listingId,
            views: 38 + index * 9,
            transactions: 0,
            conversionRate: 0,
          })),
        },
      };
  }
  if (name === 'bank_transactions') json = bankTransactions;
  if (name === 'profiles') json = { ...json, full_name: 'Anna Berger' };
  if (name === 'workspaces')
    json = json.map((row) => ({
      ...row,
      name: 'Vintage Studio',
      shop_enabled: false,
      shop_entitled: false,
      shop_version: 0,
    }));
  if (name === 'get_workspace_shop_state')
    json = {
      workspace_id: workspaceId,
      shop_enabled: false,
      shop_entitled: false,
      shop_version: 0,
    };
  if (name === 'purchases')
    json = url.searchParams.has('id')
      ? purchases.find((p) => 'eq.' + p.id === url.searchParams.get('id'))
      : purchases.map((p, idx) =>
          idx < 2 ? { ...p, entry_status: 'draft', receiving_status: 'pending' } : p,
        );
  if (name === 'sales') json = sales;
  if (name === 'read_dashboard_overview')
    json = answerDashboardOverview(route.request().postDataJSON(), { sales, purchases });
  if (name === 'list_used_sale_platforms') json = [...new Set(sales.map((row) => row.platform))];
  if (name === 'expenses') json = expenses;
  if (name === 'expense_categories')
    json = [
      {
        id: 'demo-category',
        workspace_id: workspaceId,
        name: 'Betriebsausgaben',
        is_default: true,
        is_archived: false,
        created_at: date,
      },
    ];
  if (name === 'expense_recurring_rules') json = [];
  if (name === 'get_workspace_company_settings')
    json = {
      can_edit: true,
      tax_mode: 'diff_25a',
      profile: {
        workspace_id: workspaceId,
        company_name: 'Vintage Studio',
        legal_name: 'Anna Berger',
        street: 'Beispielstraße',
        house_number: '1',
        postal_code: '10115',
        city: 'Berlin',
        country_code: 'DE',
        created_at: date,
        updated_at: date,
      },
    };
  if (name === 'marketplace_read_sync_schedule')
    json = {
      workspaceId,
      connectionId: route.request().postDataJSON().p_connection_id,
      enabled: true,
      intervalMinutes: 15,
      nextDueAt: date + 'T10:05:00Z',
      lastAttemptAt: date + 'T10:00:00Z',
      lastSuccessAt: date + 'T10:00:00Z',
      pausedReason: null,
      retryAfter: null,
      authorizationVersion: 1,
    };
  if (
    [
      'marketplace_read_listing_jobs',
      'marketplace_read_relisting_plans',
      'marketplace_read_vinted_relisting_plans',
    ].includes(name)
  )
    json = { items: [] };
  if (name === 'marketplace_read_action_overview')
    json = {
      ok: true,
      workspaceId,
      connectionId: route.request().postDataJSON().p_connection_id,
      actions: [],
    };
  if (name === 'marketplace_list_connections') {
    const base = json.connections[0];
    if (base) {
      vintedConn1Id = base.connectionId;
      vintedConn2Id =
        base.connectionId.slice(0, -1) + (base.connectionId.endsWith('2') ? '3' : '2');
      json.connections = [
        {
          ...base,
          connectionId: vintedConn1Id,
          displayName: 'vintage.studio',
          accountKey: 'vintage.studio',
          status: 'connected',
          lastSyncedAt: date + 'T10:00:00Z',
        },
        {
          ...base,
          connectionId: vintedConn2Id,
          displayName: 'streetwear.de',
          accountKey: 'streetwear.de',
          status: 'connected',
          lastSyncedAt: date + 'T10:00:00Z',
        },
      ];
    }
  }
  if (name === 'marketplace_read_snapshot') {
    const requestedConnId = route.request().postDataJSON()?.p_connection_id;
    const isSecond = vintedConn2Id && requestedConnId === vintedConn2Id;
    json.profile = {
      ...json.profile,
      displayName: isSecond ? 'streetwear.de' : 'Vintage Studio',
      username: isSecond ? 'streetwear.de' : 'vintage.studio',
      bio: 'Vintage & Secondhand',
      location: 'Deutschland',
    };
    const templateItem = json.publications.items[0];
    const indices = isSecond ? [1, 3, 5] : [0, 2, 4];
    json.publications.items = indices.map((i) => {
      const [title, brand, size] = saleCatalog[i];
      return {
        ...templateItem,
        connectionId: requestedConnId ?? templateItem.connectionId,
        id: 'publication-' + i,
        externalId: String(4800000000 + i),
        title,
        brand,
        size,
        price: [48, 44, 79, 42, 52, 36][i],
        currency: 'EUR',
        publicationState: 'active',
        imageUrl: demoPhotoUrl(i),
        imageUrls: [demoPhotoUrl(i)],
        publicationAge: { value: 1 + i, unit: 'day', observedAt: date + 'T10:00:00Z' },
        metrics: { views: 42 + i * 17, favorites: 6 + i * 3, observedAt: date + 'T10:00:00Z' },
      };
    });
    json.publications.total = 3;
  }
  if (name === 'marketplace_account_entries' && Array.isArray(json))
    json = json.slice(0, 6).map((item, i) => ({
      ...item,
      body: {
        ...item.body,
        title: saleTitles[i % saleTitles.length],
        imageUrl: demoPhotoUrl(i),
        imageUrls: [demoPhotoUrl(i)],
        price: [48, 44, 79, 42, 52, 36][i % 6],
      },
    }));
  if (name === 'get_label_library_availability') json = { visible: true, operator: false };
  if (name === 'list_label_reader_brands')
    json = [{ slug: 'beispielmarke', name: 'Beispielmarke' }];
  if (name === 'list_label_references')
    json = {
      items: [1, 2, 3].map((i) => ({
        referenceId: i,
        revisionId: 100 + i,
        brandSlug: 'beispielmarke',
        labelSlug: 'beispiel-' + i,
        title: ['Nackenlabel', 'Pflegeetikett', 'Gewebtes Label'][i - 1],
        timeSummary: 'Referenzbeispiel',
        shortFeature: 'Form, Schrift und Material vergleichen',
        coverAssetId: 200 + i,
      })),
      hasMore: false,
      catalogVersion: '1',
    };
  if (name === 'sniper_favorites_page') json = { items: [], next_cursor: null };
  if (name === 'sniper_supported_brands')
    json = [{ brand: 'Vintage' }, { brand: 'Nike' }, { brand: 'Levi’s' }];
  if (name === 'sniper_feed_search')
    json = {
      items: [
        {
          id: '65000000-0000-4000-8000-000000000001',
          title: 'Nike Vintage Windbreaker Half-Zip',
          url: 'https://www.vinted.de/items/1',
          image_urls: [demoPhotoUrl(0)],
          item_price: 22,
          total_price: 25,
          currency: 'EUR',
          brand: 'Nike',
          size: 'L',
          condition: 'Sehr gut',
          is_hidden: false,
          first_seen_at: date + 'T10:00:26Z',
          catalog_id: 1049,
          category_path: 'Jacken',
        },
        {
          id: '65000000-0000-4000-8000-000000000002',
          title: 'Retro Colorblock Fleece Jacket',
          url: 'https://www.vinted.de/items/2',
          image_urls: [demoPhotoUrl(1)],
          item_price: 26,
          total_price: 29,
          currency: 'EUR',
          brand: 'Adidas',
          size: 'M',
          condition: 'Gut',
          is_hidden: false,
          first_seen_at: date + 'T10:00:19Z',
          catalog_id: 1049,
          category_path: 'Jacken',
        },
        {
          id: '65000000-0000-4000-8000-000000000003',
          title: 'Heavy Boxy Pullover Hoodie',
          url: 'https://www.vinted.de/items/3',
          image_urls: [demoPhotoUrl(2)],
          item_price: 18,
          total_price: 20,
          currency: 'EUR',
          brand: 'Carhartt',
          size: 'L',
          condition: 'Sehr gut',
          is_hidden: false,
          first_seen_at: date + 'T10:00:11Z',
          catalog_id: 1049,
          category_path: 'Sweatshirts',
        },
        {
          id: '65000000-0000-4000-8000-000000000004',
          title: 'Levi’s 501 Straight Vintage Jeans',
          url: 'https://www.vinted.de/items/4',
          image_urls: [demoPhotoUrl(3)],
          item_price: 24,
          total_price: 27,
          currency: 'EUR',
          brand: 'Levi’s',
          size: '32/32',
          condition: 'Sehr gut',
          is_hidden: false,
          first_seen_at: date + 'T10:00:02Z',
          catalog_id: 1049,
          category_path: 'Jeans',
        },
        {
          id: '65000000-0000-4000-8000-000000000005',
          title: 'Vintage Crewneck Sweatshirt Forest',
          url: 'https://www.vinted.de/items/5',
          image_urls: [demoPhotoUrl(4)],
          item_price: 16,
          total_price: 19,
          currency: 'EUR',
          brand: 'Champion',
          size: 'M',
          condition: 'Sehr gut',
          is_hidden: false,
          first_seen_at: date + 'T09:59:51Z',
          catalog_id: 1049,
          category_path: 'Sweatshirts',
        },
        {
          id: '65000000-0000-4000-8000-000000000006',
          title: 'Nike Nylon Anorak Track Jacket',
          url: 'https://www.vinted.de/items/6',
          image_urls: [demoPhotoUrl(0)],
          item_price: 29,
          total_price: 32,
          currency: 'EUR',
          brand: 'Nike',
          size: 'XL',
          condition: 'Neu mit Etikett',
          is_hidden: false,
          first_seen_at: date + 'T09:59:38Z',
          catalog_id: 1049,
          category_path: 'Jacken',
        },
        {
          id: '65000000-0000-4000-8000-000000000007',
          title: 'Patagonia Retro Fleece Zip-Up',
          url: 'https://www.vinted.de/items/7',
          image_urls: [demoPhotoUrl(1)],
          item_price: 34,
          total_price: 37,
          currency: 'EUR',
          brand: 'Patagonia',
          size: 'M',
          condition: 'Sehr gut',
          is_hidden: false,
          first_seen_at: date + 'T09:59:24Z',
          catalog_id: 1049,
          category_path: 'Jacken',
        },
        {
          id: '65000000-0000-4000-8000-000000000008',
          title: 'Carhartt Heavyweight Logo Hoodie',
          url: 'https://www.vinted.de/items/8',
          image_urls: [demoPhotoUrl(2)],
          item_price: 25,
          total_price: 28,
          currency: 'EUR',
          brand: 'Carhartt',
          size: 'L',
          condition: 'Gut',
          is_hidden: false,
          first_seen_at: date + 'T09:59:11Z',
          catalog_id: 1049,
          category_path: 'Sweatshirts',
        },
      ],
      covered: true,
      reported_at: date + 'T10:00:28Z',
    };
  if (name === 'ebay-account' && json && typeof json === 'object') {
    if (Array.isArray(json.items))
      json.items = json.items.slice(0, 5).map((item, i) => ({
        ...item,
        title: saleTitles[i],
        imageUrl: demoPhotoUrl(i),
        price: [48, 44, 79, 42, 52][i],
      }));
    if (json.connection)
      json.connection = {
        ...json.connection,
        username: 'vintage.studio',
        lastReadAt: date + 'T10:00:00Z',
      };
  }
  if (name === 'kleinanzeigen-account' && json && typeof json === 'object') {
    if (Array.isArray(json.accounts))
      json.accounts = json.accounts.slice(0, 1).map((a) => ({
        ...a,
        displayName: 'Vintage Studio',
        listingCount: 4,
        lastSyncedAt: date + 'T10:00:00Z',
      }));
    if (Array.isArray(json.items)) {
      json.items = json.items.slice(0, 4).map((item, i) => ({
        ...item,
        title: saleTitles[i],
        state: 'active',
        priceCents: [4800, 4400, 7900, 4200][i],
        currency: 'EUR',
        publishedAt: '2026-12-18T10:00:00Z',
        observedAt: date + 'T10:00:00Z',
      }));
      json.total = json.items.length;
      json.nextId = null;
    }
  }
  return { ...options, json };
}
const pages = [
  ['overview', '/dashboard', 'src/app/features/dashboard/dashboard.component.html'],
  ['purchases', '/purchases', 'src/app/features/purchases/purchases.component.html'],
  ['sales', '/sales', 'src/app/features/sales/sales.component.html'],
  [
    'marketplaces',
    '/marketplaces/overview',
    'src/app/features/marketplaces/overview/components/marketplace-overview/marketplace-overview.component.html',
  ],
  [
    'vinted',
    '/marketplaces/vinted/listings',
    'src/app/features/marketplaces/vinted/vinted-workspace.component.html',
  ],
  [
    'ebay',
    '/marketplaces/ebay',
    'src/app/features/marketplaces/ebay/ebay-workspace.component.html',
  ],
  [
    'kleinanzeigen',
    '/marketplaces/kleinanzeigen',
    'src/app/features/marketplaces/kleinanzeigen/components/kleinanzeigen-workspace/kleinanzeigen-workspace.component.html',
  ],
  ['expenses', '/expenses', 'src/app/features/expenses/expenses.component.html'],
  ['accounting', '/accounting', 'src/app/features/accounting/accounting.component.html'],
  ['reports', '/analytics', 'src/app/features/analytics/analytics.component.html'],
  ['feed', '/vinted-bot', 'src/app/features/deal-monitor/deal-monitor.component.html'],
  [
    'brands',
    '/tools/brand-labels',
    'src/app/features/brand-labels/pages/label-library/label-library.component.html',
  ],
  ['photos', '/image-optimizer', 'src/app/features/image-optimizer/image-optimizer.component.html'],
];
const contentTypes = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
const server = createServer(async (request, response) => {
  try {
    let file = resolve(app, '.' + new URL(request.url, 'http://localhost').pathname);
    if (
      !file.startsWith(resolve(app) + '/'.replace('/', process.platform === 'win32' ? '\\' : '/'))
    )
      throw new Error('Invalid path');
    if (!(await stat(file).catch(() => null))?.isFile()) file = join(app, 'index.html');
    response.setHeader('Content-Type', contentTypes[extname(file)] ?? 'text/html');
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const manifest = selected.length
  ? JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'))
  : { sourceCommit, capture: 'actual-angular-pages', syntheticData: true, pages: {} };
if (selected.some((key) => !pages.some(([page]) => page === key)))
  throw new Error('Unknown capture page');
await mkdir(output, { recursive: true });
const pendingCaptures = new Map();
try {
  const garmentPage = await browser.newPage();
  await garmentPage.setContent(
    '<img width="1600" height="2000" src="data:image/svg+xml;base64,' +
      Buffer.from(shirt).toString('base64') +
      '">',
  );
  const garment = await garmentPage.locator('img').screenshot();
  await garmentPage.close();
  for (const mode of ['desktop', 'mobile'])
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width: mode === 'desktop' ? 1280 : 390, height: 1100 },
        deviceScaleFactor: 1,
        hasTouch: mode === 'mobile',
        colorScheme: theme,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(DEMO_CAPTURE_TIME));
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      const proxy = new Proxy(page, {
        get(target, key) {
          if (key === 'route')
            return async (pattern, handler) =>
              target.route(pattern, (route) =>
                handler(
                  new Proxy(route, {
                    get(r, k) {
                      if (k === 'fulfill')
                        return (options) => r.fulfill(prepareResponse(r, options));
                      const value = Reflect.get(r, k);
                      return typeof value === 'function' ? value.bind(r) : value;
                    },
                  }),
                ),
              );
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      await mockKleinanzeigen(proxy);
      await page.route('**/marketplace-browser/healthz', (route) =>
        route.fulfill({
          json: {
            ok: true,
            readOnly: false,
            apiVersion: 2,
            scheduledSync: {
              enabled: true,
              allowedIntervals: [3, 5, 10, 15, 30, 60],
              authorizationVersion: 2,
            },
          },
        }),
      );
      await page.route('**/demo-garment.svg', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: shirt }),
      );
      await page.route('https://images1.vinted.net/flipbase-demo/*', async (route) => {
        const fileName = new URL(route.request().url()).pathname.split('/').at(-1);
        const filePath = photoFiles[fileName];
        if (filePath) {
          route.fulfill({ contentType: 'image/webp', body: await readFile(filePath) });
        } else {
          route.fulfill({ contentType: 'image/svg+xml', body: shirt });
        }
      });
      await page.route(
        'https://img.kleinanzeigen.de/api/v1/prod-ads/images/preview-test',
        async (route) =>
          route.fulfill({
            contentType: 'image/webp',
            body: await readFile(photoFiles['feed-1.webp']),
          }),
      );
      await page.route('**/functions/v1/brand-label-media', (route) =>
        route.fulfill({
          json: {
            signedUrl:
              'http://127.0.0.1:54351/storage/v1/object/sign/label-images/' +
              route.request().postDataJSON().assetId +
              '.png?token=demo',
          },
        }),
      );
      await page.route('**/storage/v1/object/sign/label-images/**', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="#e5e5e0"/><rect x="50" y="45" width="260" height="150" rx="4" fill="#f8f8f0" stroke="#555"/><text x="180" y="109" text-anchor="middle" fill="#333" font-family="serif" font-size="23">BEISPIELMARKE</text><text x="180" y="147" text-anchor="middle" fill="#555" font-family="sans-serif" font-size="17">M \u00b7 COTTON</text></svg>',
        }),
      );
      await page.route('**/rest/v1/rpc/marketplace_read_vinted_automation', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          json: {
            workspaceId,
            legacy: false,
            legacyEnabledConnectionIds: [],
            enabled: true,
            active: true,
            version: 1,
            lastCheckedAt: date + 'T10:00:00Z',
            config: null,
            events: [],
          },
        }),
      );
      await page.route('**/rest/v1/rpc/marketplace_read_vinted_relisting_plans', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          json: { items: [] },
        }),
      );
      await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (route) => {
        const body = route.request().postDataJSON() ?? {};
        if (body.p_kind === 'publication' && vintedConn1Id && vintedConn2Id) {
          const items = saleCatalog.slice(0, 6).map(([title, brand, size], i) => {
            const connectionId = i % 2 === 0 ? vintedConn1Id : vintedConn2Id;
            return {
              workspaceId,
              connectionId,
              id: 'publication-' + i,
              externalId: String(4800000000 + i),
              title,
              brand,
              size,
              price: [48, 44, 79, 42, 52, 36][i],
              currency: 'EUR',
              publicationState: 'active',
              status: 'Aktiv',
              imageUrl: demoPhotoUrl(i),
              imageUrls: [demoPhotoUrl(i)],
              publicationAge: { value: 1 + i, unit: 'day', observedAt: date + 'T10:00:00Z' },
              metrics: {
                views: 42 + i * 17,
                favorites: 6 + i * 3,
                observedAt: date + 'T10:00:00Z',
              },
            };
          });
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            json: {
              items,
              total: 6,
              nextCursor: null,
              filterCounts: { all: 6, unread: 0, negotiating: 0 },
            },
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          json: {
            items: [],
            total: 6,
            nextCursor: null,
            filterCounts: { all: 12, unread: 4, negotiating: 2 },
          },
        });
      });
      await page.route('**/rest/v1/rpc/marketplace_list_listing_drafts*', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          json: { items: [], nextCursor: null },
        }),
      );
      await page.route('**/rest/v1/vinted_shipments*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', json: [] }),
      );
      await page.route('**/rest/v1/rpc/sniper_feed_access_status', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '"allowed"' }),
      );
      await page.route('**/rest/v1/sniper_watchlists*', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          json: [
            {
              id: '85000000-0000-4000-8000-000000000001',
              workspace_id: workspaceId,
              title: 'Nike & Adidas Vintage',
              catalog_id: 1049,
              brand: 'Nike',
              brand_id: null,
              search_text: 'Windbreaker Fleece Hoodie',
              price_from: 8,
              price_to: 40,
              condition: 'Sehr gut',
              audience: null,
              sizes: ['m', 'l'],
              is_active: true,
              started_at: date + 'T09:50:00Z',
            },
            {
              id: '85000000-0000-4000-8000-000000000002',
              workspace_id: workspaceId,
              title: 'Carhartt & Workwear',
              catalog_id: 1049,
              brand: 'Carhartt',
              brand_id: null,
              search_text: 'Work Jacket Detroit',
              price_from: 20,
              price_to: 75,
              condition: null,
              audience: null,
              sizes: ['l', 'xl'],
              is_active: true,
              started_at: date + 'T09:52:00Z',
            },
            {
              id: '85000000-0000-4000-8000-000000000003',
              workspace_id: workspaceId,
              title: 'Ralph Lauren & Knit',
              catalog_id: 1049,
              brand: 'Ralph Lauren',
              brand_id: null,
              search_text: 'Half-Zip Knit',
              price_from: 12,
              price_to: 45,
              condition: null,
              audience: null,
              sizes: ['m', 'l'],
              is_active: true,
              started_at: date + 'T09:54:00Z',
            },
          ],
        }),
      );
      await page.addInitScript(
        ({ design, wsId }) => {
          localStorage.setItem('flipbase_theme', design);
          localStorage.setItem(
            'flipbase:vinted-feed:visible:' + wsId,
            JSON.stringify(['85000000-0000-4000-8000-000000000001']),
          );
        },
        { design: theme, wsId: workspaceId },
      );
      for (const [key, path, component] of pages) {
        if (selected.length && !selected.includes(key)) continue;
        const viewport = demoCaptureViewport(key, mode);
        await page.setViewportSize(viewport);
        await page.goto(origin + path);
        await expect(page.locator('[data-page-content] h1').first()).toBeVisible();
        if (key === 'overview') await expect(page.locator('app-dashboard-trend')).toBeVisible();
        if (key === 'vinted') {
          const accountChip = page.locator('[data-account-chip] button').first();
          await expect(accountChip).toBeVisible();
          if (!(await accountChip.innerText()).includes('Alle Konten')) {
            await accountChip.click();
            await page.getByRole('option', { name: /Alle Konten/u }).click();
          }
          await expect(page.locator('[data-wardrobe-summary]')).toContainText('6 Artikel');
          await expect(page.getByText('streetwear.de').first()).toBeVisible();
        }
        if (key === 'reports') {
          await page.getByRole('button', { name: '1 Jahr', exact: true }).click();
          await page.waitForTimeout(250);
        }
        if (key === 'accounting')
          await page.getByRole('button', { name: 'Bankabgleich', exact: true }).click();
        if (key === 'photos') {
          await page.locator('input[type=file]').first().setInputFiles({
            name: 'Vintage-Sweatshirt.png',
            mimeType: 'image/png',
            buffer: garment,
          });
          await page
            .locator('app-marketplace-platform-picker button[aria-pressed]')
            .first()
            .click();
          await expect(page.locator('app-crop-editor')).toBeVisible();
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const panel = page.locator('[data-page-content]');
        const text = await panel.innerText();
        const cardPositions =
          key === 'feed'
            ? await panel.locator('app-deal-card').evaluateAll((elements) =>
                elements.map((element) => {
                  const { left, top, width } = element.getBoundingClientRect();
                  return { left, top, width };
                }),
              )
            : [];
        const audit = inspectDemoCapture(key, mode, text, cardPositions);
        await page.mouse.move(0, 0);
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        const maxCaptureHeight =
          mode === 'desktop'
            ? key === 'sales' || key === 'purchases' || key === 'expenses'
              ? 880
              : key === 'vinted' || key === 'feed'
                ? 960
                : 1600
            : key === 'sales' || key === 'purchases' || key === 'expenses'
              ? 820
              : key === 'vinted' || key === 'feed'
                ? 1020
                : 1600;
        const box = await panel.boundingBox();
        const clip =
          box && box.height > maxCaptureHeight
            ? {
                x: Math.max(0, box.x),
                y: Math.max(0, box.y),
                width: box.width,
                height: maxCaptureHeight,
              }
            : undefined;
        if (key === 'overview') {
          await page.waitForTimeout(700);
          await page.evaluate(() => {
            for (const card of document.querySelectorAll('app-card, section')) {
              const heading = card.querySelector('h2');
              if (heading && heading.textContent.trim() === 'Letzte Verkäufe') {
                card.style.setProperty('display', 'none', 'important');
              }
            }
          });
        }
        const style =
          'app-header, app-header *, app-sidebar, app-sidebar *, app-bottom-nav, app-bottom-nav *, [aria-label="Updateprüfung"], [aria-label="Benachrichtigungen"], [data-design-toggle] { visibility: hidden !important; }';
        const png = clip
          ? await page.screenshot({ clip, style })
          : await panel.screenshot({ style });
        const webp = await page.evaluate(async (encoded) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + encoded;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          canvas.getContext('2d').drawImage(image, 0, 0);
          return canvas.toDataURL('image/webp', 0.96).split(',')[1];
        }, png.toString('base64'));
        const filename = `${key}-${mode}-${theme}.webp`;
        const bytes = Buffer.from(webp, 'base64');
        pendingCaptures.set(filename, bytes);
        manifest.pages[key] ??= { route: path, component, captures: {} };
        if (key === 'overview')
          manifest.pages[key].figures = await panel.evaluate((element) => ({
            metrics: Array.from(element.querySelectorAll('[data-kpi] strong')).map((e) =>
              e.textContent.trim(),
            ),
            recentSales: element.querySelectorAll('app-dashboard-sales a').length,
          }));
        if (key === 'overview') manifest.themeColors ??= {};
        if (key === 'overview')
          manifest.themeColors[theme] = await panel.evaluate((element) =>
            Object.fromEntries(
              [
                '--fb-bg-app',
                '--fb-bg-sidebar',
                '--fb-bg-header',
                '--fb-bg-surface',
                '--fb-border-subtle',
                '--fb-text-primary',
                '--fb-text-secondary',
                '--fb-text-muted',
              ].map((name) => [
                name,
                getComputedStyle(element.closest('app-shell')).getPropertyValue(name).trim(),
              ]),
            ),
          );
        manifest.pages[key].captures[mode + '-' + theme] = {
          file: filename,
          viewport,
          audit,
          width: png.readUInt32BE(16),
          height: png.readUInt32BE(20),
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
        console.log(
          'Captured',
          key,
          mode,
          theme,
          png.readUInt32BE(16) + 'x' + png.readUInt32BE(20),
          bytes.length,
        );
      }
      if (errors.length) throw new Error(errors.join('\n'));
      await context.close();
    }
  for (const [filename, bytes] of pendingCaptures) await writeFile(join(output, filename), bytes);
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await unlink(fixtureFile);
  await rmdir(temporary);
}
