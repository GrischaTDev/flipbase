import axe from 'axe-core';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import {
  accountIds,
  emptyPage,
  mockMarketplace,
  workspaceId,
} from './support/marketplace-account-fixture';
import { validateAccountActionPayload } from '../services/marketplace-worker/src/marketplace-account-action-payload';
import { listingCurrentContentFixture } from '../services/marketplace-worker/test/fixtures/vinted-listing-current-content';
import { emptyVintedListingContent } from '../src/app/features/marketplaces/vinted/listings/models/vinted-listing-content';
import type { VintedListingDraft } from '../src/app/features/marketplaces/vinted/listings/models/vinted-listing-draft';
import type { VintedListingJob } from '../src/app/features/marketplaces/vinted/listings/models/vinted-listing-job';
import type { VintedAccountAction } from '../src/app/features/marketplaces/vinted/actions/models/vinted-account-action';
import {
  putMarketplaceAction,
  setMarketplaceActionTitle,
} from './support/marketplace-account-action-fixture';
import {
  resolveVintedListingBasicEditIntent,
  resolveVintedListingEditIntent,
  type VintedListingEditIntent,
} from '../supabase/functions/_shared/vinted-listing-edit-intent.mjs';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block', hasTouch: true });

const entryId = '25000000-0000-4000-8000-000000000091';
const images = [
  'https://images.example.test/listing-portrait.svg',
  'https://images.example.test/listing-landscape.svg',
  'https://images.example.test/listing-broken.svg',
];
const detailPath = `/marketplaces/vinted/listings/${accountIds[0]}/${entryId}`;

function browserStartFailure(
  page: Page,
  kind: 'price_save' | 'listing_delete',
  body: Record<string, unknown>,
  title: string,
): VintedAccountAction {
  const requestId = body['requestId'];
  if (typeof requestId !== 'string') throw new Error('Die Testanfragekennung fehlt.');
  const at = new Date().toISOString();
  const action: VintedAccountAction = {
    workspaceId,
    connectionId: accountIds[0],
    id: randomUUID(),
    requestId,
    kind,
    entryId,
    title,
    state: 'failed',
    version: 1,
    waitReason: null,
    errorCode: 'browser_unavailable',
    result: null,
    blockedByActionId: null,
    historyPurged: false,
    resultExpired: false,
    createdAt: at,
    updatedAt: at,
    startedAt: null,
    finishedAt: at,
  };
  putMarketplaceAction(page, action, body);
  return action;
}

test('Kleiderschrank übernimmt ein neu veröffentlichtes Inserat aus dem gespeicherten Kontoabgleich @marketplace-preview', async ({
  page,
}) => {
  const title = 'Neu veröffentlichtes Inserat';
  const scope = { workspaceId, connectionId: accountIds[0] };
  await prepareListing(page, { title, text: 'Beschreibung', textState: 'loaded', imageUrls: [] });
  await page.clock.install();
  let imported = false;
  await page.route('**/rest/v1/rpc/marketplace_list_connections', (route) =>
    route.fulfill({
      json: {
        canManage: true,
        connections: [
          {
            ...scope,
            marketplace: 'vinted',
            executionMode: 'cloud',
            displayName: 'Testkonto A',
            externalAccountId: '100',
            status: 'connected',
            capabilities: {},
            allowedActions: [],
            lastSyncedAt: imported ? '2026-11-25T10:00:10Z' : '2026-11-25T10:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) =>
    route.fulfill({
      json: {
        ...scope,
        profile: null,
        publications: imported
          ? {
              items: [
                { ...scope, id: entryId, externalId: '98765', title, publicationState: 'active' },
              ],
              total: 1,
              nextCursor: null,
            }
          : emptyPage(),
        conversations: emptyPage(),
        sales: emptyPage(),
        activity: emptyPage(),
      },
    }),
  );

  await page.goto('/marketplaces/vinted/listings');
  await expect(page.getByRole('heading', { name: 'Kleiderschrank', exact: true })).toBeVisible();
  await expect(
    page.getByText('Noch keine Artikel im Kleiderschrank', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-action-overview-trigger]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  imported = true;
  await page.clock.fastForward('00:31');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

test('Relisting übernimmt Karte und Alter vor genau einem Erfolgstoast @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const title = 'EA7 Emporio Armani Jogginganzug';
  const runtimeErrors = await prepareListing(page, {
    title,
    text: 'Originalbeschreibung',
    textState: 'loaded',
    imageUrls: [images[0]],
  });
  await page.route('**/auth/v1/user', (route) =>
    route.fulfill({
      json: {
        id: '25000000-0000-4000-8000-000000000001',
        email: 'marketplace@example.test',
        aud: 'authenticated',
        role: 'authenticated',
        app_metadata: {},
        user_metadata: { flipbase_action_overview: true },
        created_at: '2026-09-26T00:00:00Z',
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_action_overview', (route) =>
    route.fulfill({
      json: {
        ok: true,
        workspaceId,
        connectionId: route.request().postDataJSON().p_connection_id,
        actions: [],
      },
    }),
  );
  await page.clock.install();
  const createdAt = new Date().toISOString();
  const originalEntryId = '25000000-0000-4000-8000-000000000099';
  const draft: VintedListingDraft = {
    id: '20',
    workspaceId,
    connectionId: accountIds[0],
    relistExternalId: '98765',
    revision: 1,
    content: {
      ...emptyVintedListingContent(),
      title,
      description: 'Originalbeschreibung',
      priceCents: 6490,
    },
    images: [],
    inventoryItemId: null,
    createdAt,
    updatedAt: createdAt,
  };
  let job: VintedListingJob = {
    id: '30',
    workspaceId,
    connectionId: accountIds[0],
    draftId: '20',
    draftRevision: 1,
    externalAccountId: '100',
    executionMode: 'cloud',
    action: 'publish',
    state: 'writing',
    version: 1,
    relistEntryId: originalEntryId,
    relistExternalId: '98765',
    relistDeletedAt: createdAt,
    relistDelaySeconds: 0,
    itemTitle: title,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: null,
    externalId: null,
    providerState: null,
    verifiedAt: null,
    replacesJobId: null,
    createdAt,
    updatedAt: createdAt,
  };
  let planVisible = true;
  let holdSnapshot = false;
  let snapshotReads = 0;
  let publicationTime: string | null = null;
  let releaseSnapshot: () => void = () => undefined;
  const snapshotReady = new Promise<void>((resolve) => {
    releaseSnapshot = resolve;
  });
  await page.route('**/rest/v1/rpc/marketplace_read_relisting_plans', (route) =>
    route.fulfill({ json: { items: planVisible ? [{ job, draft }] : [] } }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_listing_jobs', (route) =>
    route.fulfill({ json: { items: [job] } }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', async (route) => {
    snapshotReads++;
    if (holdSnapshot) await snapshotReady;
    const scope = { workspaceId, connectionId: route.request().postDataJSON().p_connection_id };
    return route.fulfill({
      json: {
        ...scope,
        profile: null,
        publications: {
          items: [
            {
              ...scope,
              id: originalEntryId,
              externalId: publicationTime ? '45678' : '98765',
              title,
              text: 'Originalbeschreibung',
              textState: 'loaded',
              price: 64.9,
              currency: 'EUR',
              publicationState: 'active',
              occurredAt: publicationTime,
              imageUrl: images[0],
              imageUrls: [images[0]],
            },
          ],
          total: 1,
          nextCursor: null,
        },
        conversations: emptyPage(),
        sales: emptyPage(),
        activity: emptyPage(),
      },
    });
  });
  await page.goto('/marketplaces/vinted/listings');
  const wardrobe = page.locator('app-vinted-listings');
  const plan = wardrobe.locator('[data-relisting-plan]');
  await expect(plan).toContainText('Wird inseriert');
  job = {
    ...job,
    state: 'outcome_unknown',
    version: 2,
    externalId: null,
    confirmationPending: true,
    errorCode: 'provider_unconfirmed_save_response',
    updatedAt: await page.evaluate(() => new Date().toISOString()),
  };
  await page.clock.fastForward(6000);
  await expect(plan).toContainText('Veröffentlichung wird geprüft');
  await page.clock.fastForward(125_000);
  await expect(plan).toContainText('Veröffentlichung wird geprüft');
  await expect(plan).toHaveAttribute('aria-busy', 'true');
  await expect(wardrobe).not.toContainText('Ergebnis unklar');
  await expect(page.locator('[data-action-overview-error]')).toHaveCount(0);
  await expect(page.locator('[data-action-overview-spinner]')).toHaveCount(1);
  await page.evaluate(() => {
    const observed: { title: string; wardrobe: string; cards: number }[] = [];
    (window as unknown as { relistingToasts: typeof observed }).relistingToasts = observed;
    const seen = new Set<Element>();
    new MutationObserver(() => {
      for (const toast of document.querySelectorAll('app-toast-container [role="status"]')) {
        if (!toast.textContent?.includes('Veröffentlicht') || seen.has(toast)) continue;
        seen.add(toast);
        const wardrobe = document.querySelector('app-vinted-listings');
        observed.push({
          title: toast.textContent,
          wardrobe: wardrobe?.textContent ?? '',
          cards:
            wardrobe?.querySelectorAll('[data-listing-row], [data-relisting-plan]').length ?? 0,
        });
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
  holdSnapshot = true;
  const readsBeforeConfirmation = snapshotReads;
  publicationTime = await page.evaluate(() => new Date().toISOString());
  job = {
    ...job,
    state: 'confirmed',
    version: 3,
    confirmationPending: false,
    externalId: '45678',
    errorCode: null,
    providerState: 'active',
    verifiedAt: publicationTime,
    updatedAt: publicationTime,
  };
  planVisible = false;
  await page.clock.fastForward(6000);
  await expect.poll(() => snapshotReads).toBeGreaterThan(readsBeforeConfirmation);
  await expect(plan).toContainText('Veröffentlichung wird geprüft');
  await expect(page.locator('app-toast-container')).not.toContainText('Veröffentlicht');
  releaseSnapshot();
  // Kleine kontrollierte Takte lassen auch einen schon vor dem nächsten Abruf
  // erschienenen Vier-Sekunden-Toast bis zu seiner Prüfung sichtbar bleiben.
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return page.evaluate(
        () => (window as unknown as { relistingToasts: unknown[] }).relistingToasts.length,
      );
    })
    .toBe(1);
  await expect(wardrobe.locator('[data-listing-row], [data-relisting-plan]')).toHaveCount(1);
  await expect(wardrobe.locator('app-vinted-listing-age')).toHaveText(/^\d+ (Sek|Min)\.$/);
  await expect(wardrobe).not.toContainText('Alter unbekannt');
  await expect(page.locator('app-toast-container')).toContainText('Veröffentlicht');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { relistingToasts: unknown[] }).relistingToasts.length,
      ),
    )
    .toBe(1);
  const observed = await page.evaluate(
    () =>
      (window as unknown as { relistingToasts: { wardrobe: string; cards: number }[] })
        .relistingToasts,
  );
  expect(observed[0].cards).toBe(1);
  expect(observed[0].wardrobe).toMatch(/\d+ (Sek|Min)\./);
  expect(observed[0].wardrobe).not.toContain('Alter unbekannt');
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return wardrobe.locator('[data-listing-row]').count();
    })
    .toBe(1);
  await expect(plan).toHaveCount(0);
  await expect(wardrobe.locator(`a[href*="${originalEntryId}"]`).first()).toBeVisible();
  await page.clock.fastForward(10000);
  expect(
    await page.evaluate(
      () => (window as unknown as { relistingToasts: unknown[] }).relistingToasts.length,
    ),
  ).toBe(1);
  await screenshot(page, 'vinted-relisting-confirmed-together', wardrobe);
  await checkPage(page, runtimeErrors);
});

test('Bildbearbeitung liest bereits angezeigte private Originalfotos mit echtem Browsercache @marketplace-preview', async ({
  page,
}) => {
  const servers: Server[] = [];
  const listen = async (server: Server) => {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Bildserver fehlt.');
    return `http://127.0.0.1:${address.port}`;
  };
  try {
    const original = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 80;
      canvas.height = 120;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas fehlt.');
      context.fillStyle = '#b6d5e8';
      context.fillRect(0, 0, 80, 120);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    const requests: (string | undefined)[] = [];
    const photoOrigin = await listen(
      createServer((request, response) => {
        requests.push(request.headers.origin);
        // Der produktive Speicher unterscheidet nach Origin, setzt aber kein Vary.
        response.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'private, max-age=3600',
          ...(request.headers.origin
            ? { 'Access-Control-Allow-Origin': request.headers.origin }
            : {}),
        });
        response.end(Buffer.from(original, 'base64'));
      }),
    );
    const bundle = await build({
      entryPoints: ['e2e/support/vinted-photo-source-browser.ts'],
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'photoSourceFixture',
    });
    const photoUrl = photoOrigin + '/storage/v1/object/sign/private/original.jpg?token=fixture';
    const appOrigin = await listen(
      createServer((request, response) => {
        if (request.url === '/fixture.js') {
          response.writeHead(200, { 'Content-Type': 'text/javascript' });
          response.end(bundle.outputFiles[0].text);
        } else {
          response.writeHead(200, { 'Content-Type': 'text/html' });
          response.end(`<img src="${photoUrl}" alt="Original"><script src="/fixture.js"></script>`);
        }
      }),
    );
    // Keine Route-Mocks: Sie deaktivieren den HTTP-Cache und verdecken diese Regression.
    await page.goto(appOrigin);
    await expect(page.getByRole('img', { name: 'Original' })).toHaveJSProperty(
      'naturalHeight',
      120,
    );
    expect(requests).toEqual([undefined]);
    const result = await page.evaluate(async (source) => {
      const fixture = (
        window as unknown as {
          photoSourceFixture: typeof import('./support/vinted-photo-source-browser');
        }
      ).photoSourceFixture;
      const original = await fixture.readOriginal(source);
      const previews = [];
      for (const options of [
        { resize: 1200, filter: 'none', border: 'none' },
        { resize: null, filter: 'darker', border: 'none' },
        { resize: 1600, filter: 'lighter', border: 'small' },
      ] as const) {
        const base64 = await fixture.renderVintedListingPhoto({
          ...original,
          ...options,
          crop: null,
        });
        const image = new Image();
        image.src = 'data:image/jpeg;base64,' + base64;
        await image.decode();
        previews.push({ height: image.naturalHeight, changed: base64 !== original.base64 });
      }
      return { original, previews };
    }, photoUrl);
    expect(result.original).toEqual({ base64: original, mimeType: 'image/jpeg' });
    expect(result.previews).toEqual([
      { height: 1200, changed: true },
      { height: 120, changed: true },
      { height: 1600, changed: true },
    ]);
    expect(requests).toEqual([undefined, appOrigin]);
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
});

for (const width of [390, 1440])
  for (const theme of ['light', 'dark'] as const) {
    test(`Unvollständigen Vinted-Entwurf direkt im Formular ergänzen bei ${width}px ${theme} @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await prepareListing(page, {
        title: 'Unvollständiger Entwurf',
        text: '',
        textState: 'loaded',
        publicationState: 'draft',
      });
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.route('**/marketplace-browser/listings/content/read', (route) =>
        route.fulfill({ json: { listing: null } }),
      );
      await page.route('**/marketplace-browser/listings/edit/read', (route) =>
        route.fulfill({
          json: { fields: { title: 'Unvollständiger Entwurf', description: '', price: '' } },
        }),
      );
      const saves: Record<string, unknown>[] = [];
      await page.route('**/marketplace-browser/listings/edit/intent', (route) => {
        const request = route.request().postDataJSON() as {
          workspaceId: string;
          connectionId: string;
          entryId: string;
          requestId: string;
          intent: VintedListingEditIntent;
        };
        expect(request.requestId).toMatch(/^[a-f0-9-]{36}$/i);
        const fields = resolveVintedListingBasicEditIntent(request.intent, {
          title: 'Unvollständiger Entwurf',
          description: '',
          price: '',
        });
        saves.push({
          workspaceId: request.workspaceId,
          connectionId: request.connectionId,
          entryId: request.entryId,
          fields,
        });
        return route.fulfill({ json: { status: 'confirmed' } });
      });
      await page.goto(detailPath);
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      const detail = page.locator('app-vinted-listing-detail');
      await expect(detail.locator('app-vinted-listing-age')).toHaveCount(0);
      await expect(
        detail.getByRole('heading', { name: 'Vinted-Entwurf bearbeiten', exact: true }),
      ).toBeVisible();
      await expect(
        detail.getByRole('button', { name: 'Daten übernehmen', exact: true }),
      ).toHaveCount(0);
      await detail.getByRole('textbox', { name: 'Verkaufspreis', exact: true }).fill('18,00');
      expect(saves).toEqual([]);
      await detail.getByRole('button', { name: 'Speichern', exact: true }).click();
      // Die Bearbeitung schließt sofort; ein Entwurf kehrt zu den Entwürfen zurück.
      await expect(page).toHaveURL(/\/marketplaces\/vinted\/listing-drafts$/);
      await expect(page.locator('app-toast-container')).toContainText(
        'Inserat erfolgreich aktualisiert',
      );
      expect(saves).toEqual([
        {
          workspaceId,
          connectionId: accountIds[0],
          entryId,
          fields: { title: 'Unvollständiger Entwurf', description: '', price: '18,00' },
        },
      ]);
      await screenshot(page, `vinted-native-draft-${width}-${theme}`);
    });
  }

interface ListingFixture {
  storedContent?: VintedListingDraft['content'];
  listingContent?: VintedListingDraft['content'];
  title: string;
  text: string | null;
  textState: 'loaded' | 'not_loaded';
  occurredAt?: string | null;
  createdAt?: string | null;
  publicationState?: 'active' | 'reserved' | 'draft' | 'hidden' | 'ended' | 'unknown';
  imageUrls?: readonly string[];
  price?: number | null;
  /** Lokal ausgeführte Konten öffnen weiter die Leseansicht statt der Bearbeiten-Maske. */
  localAccount?: boolean;
}

async function prepareListing(page: Page, listing: ListingFixture) {
  // Diese Fälle prüfen die Oberfläche ohne Service Worker; PWA-Lebenszyklen haben eigene Tests.
  await page.addInitScript(() =>
    Reflect.deleteProperty(Object.getPrototypeOf(navigator), 'serviceWorker'),
  );
  await mockMarketplace(
    page,
    true,
    false,
    false,
    false,
    [],
    undefined,
    listing.localAccount ?? false,
  );
  setMarketplaceActionTitle(page, entryId, listing.title);
  await page.route('**/rest/v1/rpc/marketplace_read_relisting_plans', (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  if (listing.storedContent) {
    const source: VintedListingDraft = {
      id: '5',
      workspaceId,
      connectionId: accountIds[0],
      revision: 1,
      content: listing.storedContent,
      images: (listing.imageUrls ?? images).map((_, index) => ({
        id: String(index + 1),
        storagePath: workspaceId + '/5/' + (index + 1) + '.jpg',
        fileName: 'Original.jpg',
        mimeType: 'image/jpeg',
        byteSize: 123,
      })),
      inventoryItemId: null,
      createdAt: '2026-11-04T00:00:00Z',
      updatedAt: '2026-11-04T00:00:00Z',
    };
    await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
      route.fulfill({ json: { items: [{ externalId: '98765', draft: source }] } }),
    );
    await page.route('**/storage/v1/**', (route) => {
      if (route.request().method() === 'POST')
        return route.fulfill({
          json: (route.request().postDataJSON().paths as string[]).map((path) => ({
            path,
            signedURL: '/object/sign/marketplace-listing-media/' + path + '?token=fixture',
            error: null,
          })),
        });
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#fcc601"/></svg>',
      });
    });
  }
  const storedEntry = () => ({
    id: entryId,
    externalId: '98765',
    publicationState: 'active',
    ...listing,
    price: listing.price === undefined ? 29.9 : listing.price,
    currency: 'EUR',
    imageUrl: listing.imageUrls ? (listing.imageUrls[0] ?? null) : images[0],
    imageUrls: listing.imageUrls ?? images,
  });
  const runtimeErrors: string[] = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (
      (message.type() === 'error' || message.type() === 'warning') &&
      !message.text().includes('WebSocket') &&
      !message.location().url.endsWith('listing-broken.svg')
    )
      runtimeErrors.push(message.text());
  });
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) => {
    const connectionId = route.request().postDataJSON()['p_connection_id'];
    const scope = { workspaceId, connectionId };
    return route.fulfill({
      json: {
        ...scope,
        profile: null,
        publications: {
          items: [{ ...scope, ...storedEntry() }],
          total: 1,
          nextCursor: null,
        },
        conversations: emptyPage(),
        sales: emptyPage(),
        activity: emptyPage(),
      },
    });
  });
  await page.route('**/rest/v1/marketplace_*account_entries**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('workspace_id')).toBe(`eq.${workspaceId}`);
    expect(query.get('connection_id')).toBe(`eq.${accountIds[0]}`);
    expect(query.get('kind')).toBe('eq.publication');
    if (!query.has('id')) {
      expect(query.get('body->>publicationState')).toBe('eq.draft');
      return route.fulfill({
        headers: { 'content-range': '0-0/0', 'access-control-expose-headers': 'content-range' },
        ...(route.request().method() === 'HEAD' ? { body: '' } : { json: [] }),
      });
    }
    expect(query.get('id')).toBe(`eq.${entryId}`);
    const entry = storedEntry();
    return route.fulfill({ json: { id: entryId, external_id: entry.externalId, body: entry } });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_sync_schedule', (route) =>
    route.fulfill({
      json: {
        workspaceId,
        connectionId: route.request().postDataJSON()['p_connection_id'],
        enabled: false,
        intervalMinutes: 15,
        nextDueAt: null,
        lastAttemptAt: null,
        lastSuccessAt: null,
        pausedReason: null,
        retryAfter: null,
        authorizationVersion: 1,
      },
    }),
  );
  // Die Bearbeitung zeigt die Fotos, die Vinted beim Lesen der Maske geliefert hat.
  await page.route('https://*.vinted.net/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#fcc601"/></svg>',
    }),
  );
  await page.route('https://images.example.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('listing-broken.svg'))
      return route.fulfill({ status: 404, body: 'Künstlicher Bildfehler' });
    const portrait = path.endsWith('listing-portrait.svg');
    const width = portrait ? 300 : 1200;
    const height = portrait ? 1200 : 300;
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#344b46"/><rect x="10" y="10" width="${width - 20}" height="${height - 20}" fill="#fcc601"/></svg>`,
    });
  });
  return runtimeErrors;
}

function relistAction(title: string) {
  return { name: `${title} neu einstellen`, label: 'Neu einstellen' };
}

/**
 * Löst eine Inseratsaktion aus. In der Liste liegt sie im Drei-Punkte-Menü der Zeile,
 * im Raster unter 640 px im Aktionsfenster der Kachel.
 */
async function runListingAction(
  page: Page,
  title: string,
  action: { name: string; label: string },
  tap = false,
) {
  const press = (target: Locator) => (tap ? target.tap() : target.click());
  const table = page.locator('app-vinted-listings-table');
  if (await table.count()) {
    await press(table.getByRole('button', { name: `Aktionen für ${title}`, exact: true }));
    return press(
      table
        .getByRole('dialog', { name: `Aktionen für ${title}` })
        .getByRole('button', { name: action.label, exact: true }),
    );
  }
  if ((page.viewportSize()?.width ?? 1280) >= 640)
    return press(page.getByRole('button', { name: action.name, exact: true }));
  await press(page.getByRole('button', { name: `Aktionen für ${title}`, exact: true }));
  await press(
    page
      .getByRole('dialog', { name: title, exact: true })
      .getByRole('button', { name: action.label, exact: true }),
  );
}

async function screenshot(page: Page, name: string, surface?: Locator) {
  const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  if (surface) await surface.screenshot({ path: join(directory, `${name}.png`) });
  else await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
}

async function checkPage(page: Page, runtimeErrors: string[]) {
  await expect(page).toHaveTitle(/Flipbase/);
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(runtimeErrors).toEqual([]);
}

test('Großansicht behält den Tastaturfokus an beiden Galeriegrenzen @marketplace-preview @core-smoke', async ({
  page,
}) => {
  // Die Galerie gibt es nur noch in der Leseansicht nicht bearbeitbarer Konten.
  await prepareListing(page, {
    title: 'Galeriegrenzen',
    text: 'Test',
    textState: 'loaded',
    localAccount: true,
  });
  await page.goto(detailPath);
  await page.getByRole('button', { name: 'Foto 1 von 3 öffnen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Artikelfotos' });
  await dialog.getByRole('button', { name: 'Nächstes Foto' }).click();
  await dialog.getByRole('button', { name: 'Nächstes Foto' }).click();
  await expect(dialog.getByRole('button', { name: 'Nächstes Foto' })).toBeDisabled();
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('img')).toHaveAttribute('src', images[1]);
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('button', { name: 'Vorheriges Foto' })).toBeDisabled();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('img')).toHaveAttribute('src', images[1]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Foto 1 von 3 öffnen' })).toBeFocused();
});

test('Kleiderschrank hat gleichmäßige Kachelabstände in Normal und Volle Breite @marketplace-preview', async ({
  page,
}) => {
  const scope = { workspaceId, connectionId: accountIds[0] };
  const title = 'Jacke im Test-Kleiderschrank';
  await page.setViewportSize({ width: 1664, height: 1000 });
  await prepareListing(page, { title, text: '', textState: 'loaded', imageUrls: [] });
  const items = Array.from({ length: 13 }, (_, index) => ({
    ...scope,
    id: `wardrobe-spacing-${index}`,
    title: `${title} ${index + 1}`,
    publicationState: 'active',
    price: 20,
    currency: 'EUR',
  }));
  let listingCount = items.length;
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) =>
    route.fulfill({
      json: {
        ...scope,
        profile: null,
        publications: {
          items: items.slice(0, listingCount),
          total: listingCount,
          nextCursor: null,
        },
        conversations: emptyPage(),
        sales: emptyPage(),
        activity: emptyPage(),
      },
    }),
  );

  await page.goto('/marketplaces/vinted/listings');
  const grid = page.locator('[data-wardrobe-grid]');
  const cards = grid.locator('> article');
  const controls = page.getByRole('group', { name: 'Kleiderschrankansicht' });
  await expect(cards).toHaveCount(items.length);

  const measure = () =>
    cards.evaluateAll((nodes) => {
      const bounds = nodes.map((node) => node.getBoundingClientRect());
      const first = bounds[0];
      const firstRow = bounds.filter((box) => Math.abs(box.top - first.top) < 1);
      const nextRow = bounds[firstRow.length];
      return {
        columns: firstRow.length,
        gaps: firstRow.slice(1).map((box, index) => box.left - firstRow[index].right),
        rowGap: nextRow ? nextRow.top - first.bottom : null,
        widths: bounds.map((box) => box.width),
        firstRowRight: firstRow.at(-1)!.right,
      };
    });
  const checkGrid = async (alignControls = true) => {
    const layout = await measure();
    expect(layout.columns).toBeGreaterThan(1);
    expect(layout.rowGap).toBeCloseTo(12, 1);
    for (const gap of layout.gaps) expect(gap).toBeCloseTo(12, 1);
    for (const width of layout.widths) expect(width).toBeCloseTo(layout.widths[0], 1);
    const edge = await (alignControls ? controls : grid).evaluate(
      (element) => element.getBoundingClientRect().right,
    );
    expect(edge - layout.firstRowRight).toBeCloseTo(0, 0);
    return layout;
  };

  const normal = await checkGrid();
  expect(normal.columns).toBe(4);

  listingCount = 1;
  await page.reload();
  await expect(cards).toHaveCount(1);
  // Ein einzelnes Inserat soll keine ganze Reihe breit werden.
  expect((await measure()).widths[0]).toBeCloseTo(normal.widths[0], 1);

  listingCount = items.length;
  await page.reload();
  await expect(cards).toHaveCount(items.length);
  await page.setViewportSize({ width: 2560, height: 1000 });
  // Mit Touch fehlt die Layoutwahl im Menü; eine gespeicherte Breite gilt weiter.
  await page.evaluate(() => localStorage.setItem('flipbase_page_width', 'full'));
  await page.reload();
  await expect(cards).toHaveCount(items.length);
  expect((await checkGrid()).columns).toBeGreaterThan(normal.columns);

  await page.setViewportSize({ width: 390, height: 1000 });
  expect((await checkGrid(false)).columns).toBe(2);
});

test.describe('Kleiderschrank-Kontofilter', () => {
  // Schmale Desktopfenster zeigen das Popover statt des Touch-Sheets.
  test.use({ hasTouch: false });

  for (const width of [390, 1440]) {
    test(`zeigt die aktive Kontoumrandung auf allen Seiten bei ${width}px @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const errors = await prepareListing(page, {
        title: 'Jacke im Test-Kleiderschrank',
        text: '',
        textState: 'loaded',
        imageUrls: [],
      });
      await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (route) =>
        route.fulfill({ json: { ...emptyPage(), filterCounts: {} } }),
      );
      let hasBannedAccount = width === 1440;
      await page.route('**/rest/v1/rpc/marketplace_list_connections', (route) =>
        route.fulfill({
          json: {
            canManage: true,
            connections: accountIds.map((connectionId, index) => ({
              workspaceId,
              connectionId,
              marketplace: 'vinted',
              executionMode: 'cloud',
              displayName: `Testkonto ${index + 1}`,
              externalAccountId: String(100 + index),
              status: 'connected',
              accountBanned: index === 1 && hasBannedAccount,
              capabilities: {},
              allowedActions: [],
            })),
          },
        }),
      );
      await page.goto('/marketplaces/vinted/listings');
      const filters = page.getByRole('group', { name: 'Kleiderschrank filtern' });
      const select = filters.getByRole('combobox', { name: 'Vinted-Konto auswählen' });
      const banned = page.getByRole('button', { name: 'Gesperrte Konten anzeigen' });
      const controls = filters
        .getByRole('combobox')
        .or(filters.getByRole('button', { name: 'Gesperrte Konten anzeigen' }));
      await select.click();
      await page.getByRole('option', { name: 'Alle Konten', exact: true }).click();
      await expect(select).toHaveText('Alle Konten');

      const contentBounds = () =>
        filters.evaluate((row) => {
          const box = row.getBoundingClientRect();
          const css = getComputedStyle(row);
          return {
            left: box.left + parseFloat(css.paddingLeft),
            right: box.right - parseFloat(css.paddingRight),
          };
        });
      const measureControls = () =>
        controls.evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect()),
        );
      const checkEvenWidths = async (count: number) => {
        await expect(controls).toHaveCount(count);
        const row = await contentBounds();
        const boxes = await measureControls();
        expect(boxes[0].left).toBeCloseTo(row.left, 0);
        expect(boxes.at(-1)!.right).toBeCloseTo(row.right, 0);
        for (const [index, box] of boxes.entries()) {
          expect(box.width).toBeCloseTo(boxes[0].width, 0);
          expect(box.top).toBeCloseTo(boxes[0].top, 0);
          if (index > 0) expect(box.left - boxes[index - 1].right).toBeCloseTo(8, 0);
        }
      };

      if (width === 390) {
        await expect(banned).toHaveCount(0);
        for (const mobileWidth of [390, 600, 700]) {
          await page.setViewportSize({ width: mobileWidth, height: 900 });
          await checkEvenWidths(2);
        }
        hasBannedAccount = true;
        await page.reload();
        await expect(select).toHaveText('Alle Konten');
        await expect(banned).toBeVisible();
        const viewToggle = page.getByRole('group', { name: 'Kleiderschrankansicht' });
        for (const mobileWidth of [320, 390, 700]) {
          await page.setViewportSize({ width: mobileWidth, height: 900 });
          // Auf Handys steht der Sperrfilter neben der Ansicht; Konto und Zeitraum teilen die Reihe.
          await checkEvenWidths(2);
          await expect(banned.locator(':scope > svg')).toBeVisible();
          const toggleBox = (await viewToggle.boundingBox())!;
          const bannedBox = (await banned.boundingBox())!;
          expect(bannedBox.y + bannedBox.height / 2).toBeCloseTo(
            toggleBox.y + toggleBox.height / 2,
            0,
          );
          expect(bannedBox.x).toBeGreaterThan(toggleBox.x + toggleBox.width);
          const label = banned.locator(':scope > span');
          expect(await label.evaluate((span) => span.scrollWidth <= span.clientWidth)).toBe(true);
        }
        await page.setViewportSize({ width, height: 900 });
        await banned.click();
        await expect(banned).toHaveAttribute('aria-pressed', 'true');
      } else {
        await expect(controls).toHaveCount(3);
        const row = await contentBounds();
        const boxes = await measureControls();
        expect(boxes.at(-1)!.right).toBeLessThan((row.left + row.right) / 2);
      }

      await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await select.click();
      await expect(select).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('option', { name: 'Alle Konten', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );

      const bounds = (await select.boundingBox())!;
      const safeX = Math.max(0, Math.floor(bounds.x) - 3);
      const safeY = Math.max(0, Math.floor(bounds.y) - 3);
      const shot = await page.screenshot({
        scale: 'css',
        animations: 'disabled',
        clip: {
          x: safeX,
          y: safeY,
          width: Math.ceil(bounds.x + bounds.width) - safeX + 3,
          height: Math.ceil(bounds.y + bounds.height) - safeY + 3,
        },
      });
      const sides = await select.evaluate(
        async (button, { png, bounds, safeX, safeY }) => {
          const bytes = Uint8Array.from(atob(png), (value) => value.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d', { willReadFrequently: true })!;
          context.fillStyle = getComputedStyle(button).getPropertyValue('--fb-color-brand').trim();
          context.fillRect(0, 0, 1, 1);
          const yellow = context.getImageData(0, 0, 1, 1).data;
          context.drawImage(image, 0, 0);
          const left = Math.round(bounds.x - safeX);
          const top = Math.round(bounds.y - safeY);
          const right = Math.round(bounds.x + bounds.width - safeX);
          const bottom = Math.round(bounds.y + bounds.height - safeY);
          const midX = Math.floor((left + right) / 2);
          const midY = Math.floor((top + bottom) / 2);
          const hasYellow = (x: number, y: number, horizontal: boolean) =>
            [-2, -1, 0, 1, 2].some((offset) => {
              const pixel = context.getImageData(
                x + (horizontal ? offset : 0),
                y + (horizontal ? 0 : offset),
                1,
                1,
              ).data;
              // Der Schatten des offenen Menüs dunkelt den unteren Rand leicht ab.
              return [0, 1, 2].every((channel) => Math.abs(pixel[channel] - yellow[channel]) <= 12);
            });
          return {
            top: hasYellow(midX, top, false),
            right: hasYellow(right, midY, true),
            bottom: hasYellow(midX, bottom, false),
            left: hasYellow(left, midY, true),
          };
        },
        { png: shot.toString('base64'), bounds, safeX, safeY },
      );
      expect(sides).toEqual({ top: true, right: true, bottom: true, left: true });
      await page.keyboard.press('Escape');
      await expect(select).toHaveAttribute('aria-expanded', 'false');
      await expect(select).toBeFocused();
      await checkPage(page, errors);
    });
  }
});

for (const width of [320, 390, 834, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`Vinted-Mosaik und Zeit-Badges bei ${width}px ${theme} @marketplace-preview @core-smoke`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 1000 });
      if (width < 1024) await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.clock.install({ time: new Date('2026-10-15T12:00:00Z') });
      const photos = Array.from(
        { length: 20 },
        (_, index) => `https://images.example.test/photo-${index}.svg`,
      );
      const title = 'Jacke mit zwanzig Fotos';
      const listing = {
        title,
        text: 'Vollständige Beschreibung der Jacke.',
        textState: 'loaded' as const,
        imageUrls: photos,
        occurredAt: '2026-10-12T00:00:00Z',
        createdAt: '2026-10-01T12:00:00Z',
      };
      const errors = await prepareListing(page, listing);
      await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
      const entries = [84, 36, 120, 168, null].map((hours, index) => ({
        workspaceId,
        connectionId: accountIds[0],
        id: index === 0 ? entryId : `publication-${index + 1}`,
        title: index === 0 ? title : `Altersfall ${index}`,
        text: index === 0 ? listing.text : 'Beschreibung',
        textState: 'loaded',
        imageUrl: photos[0],
        imageUrls: photos,
        price: 29.9,
        currency: 'EUR',
        brand: index === 0 ? 'Eine besonders lange Testmarke ohne Zeilenumbruch' : null,
        size: index === 0 ? 'M' : null,
        status: index === 0 ? 'Sehr gut' : null,
        publicationState: 'active',
        createdAt: hours === null ? null : listing.createdAt,
        promoted: index === 0,
        metrics: {
          views: index === 0 ? 1234 : null,
          favorites: index === 0 ? 123 : null,
          observedAt: '2026-10-15T12:00:00Z',
        },
        occurredAt:
          hours === null
            ? null
            : new Date(Date.parse('2026-10-15T12:00:00Z') - hours * 3_600_000).toISOString(),
      }));
      const stateCases = [
        { state: 'reserved', title: 'Reservierter Testschal', label: 'Reserviert' },
        { state: 'draft', title: 'Vinted-Entwurf', label: 'Entwurf' },
        { state: 'hidden', title: 'Versteckter Testschal', label: 'Versteckt' },
        { state: 'unknown', title: 'Testschal ohne Status', label: 'Status unbekannt' },
        { state: 'ended', title: 'Beendeter Testschal', label: 'Beendet' },
      ];
      entries.push(
        ...stateCases.map(({ state, title }, index) => ({
          ...entries[0],
          id: `publication-state-${index + 1}`,
          title,
          publicationState: state,
          promoted: false,
          brand: null,
          size: null,
          status: null,
          createdAt: '2026-10-10T12:00:00Z',
          // Ein alter Importzeitpunkt darf bei Entwürfen kein Online-Alter vortäuschen.
          occurredAt: '2026-10-12T12:00:00Z',
        })),
      );
      const wardrobeEntries = entries.filter((entry) => entry.publicationState !== 'draft');
      wardrobeEntries.push({
        ...entries[0],
        id: 'publication-new',
        title: 'Neu eingestellter Schal',
        publicationState: 'active',
        occurredAt: '2026-10-15T11:59:00Z',
      });
      await page.route('**/rest/v1/marketplace_*account_entries**', (route) => {
        const query = new URL(route.request().url()).searchParams;
        const id = query.get('id')?.replace('eq.', '');
        if (!id) return route.fallback();
        expect(query.get('workspace_id')).toBe(`eq.${workspaceId}`);
        expect(query.get('connection_id')).toBe(`eq.${accountIds[0]}`);
        expect(query.get('kind')).toBe('eq.publication');
        const entry = entries.find((candidate) => candidate.id === id);
        expect(entry).toBeDefined();
        return route.fulfill({ json: { id, external_id: entry?.externalId, body: entry } });
      });
      await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) =>
        route.fulfill({
          json: {
            workspaceId,
            connectionId: accountIds[0],
            profile: null,
            publications: {
              items: wardrobeEntries,
              total: wardrobeEntries.length,
              nextCursor: null,
            },
            conversations: emptyPage(),
            sales: emptyPage(),
            activity: emptyPage(),
          },
        }),
      );
      const comparisons = [
        { minutes: 5, label: 'Letzter Abruf', views: 12, favorites: 3 },
        { minutes: 60, label: 'Stunde', views: 20, favorites: 4 },
        { minutes: 1440, label: 'Tag', views: 35, favorites: 6 },
        { minutes: 10080, label: 'Woche', views: 55, favorites: 9 },
      ];
      await page.route('**/rest/v1/rpc/marketplace_read_listing_metric_changes', (route) => {
        const request = route.request().postDataJSON() as { p_period_minutes: number };
        const comparison = comparisons.find(
          (period) => period.minutes === request.p_period_minutes,
        );
        if (!comparison) throw new Error('Unexpected statistics period');
        return route.fulfill({
          json: {
            workspaceId,
            connectionId: accountIds[0],
            periodMinutes: comparison.minutes,
            items: [
              {
                entryId,
                observedAt: '2026-10-15T12:00:00Z',
                baselineAt: new Date(
                  Date.parse('2026-10-15T12:00:00Z') - comparison.minutes * 60_000,
                ).toISOString(),
                views: comparison.views,
                favorites: comparison.favorites,
              },
            ],
          },
        });
      });
      if ((width === 1440 && theme === 'light') || (width === 390 && theme === 'dark')) {
        // Eine lokale Kopie mit gleichem Titel ändert den Anbieterstatus des Originals nicht.
        await page.route(/\/rest\/v1\/rpc\/marketplace_list_listing_drafts(?:_scoped)?$/, (route) =>
          route.fulfill({
            json: {
              items: [
                {
                  id: '9007199254740999',
                  workspaceId,
                  connectionId: accountIds[0],
                  revision: 1,
                  content: { ...emptyVintedListingContent(), title },
                  images: [],
                  inventoryItemId: null,
                  createdAt: '2026-10-14T12:00:00Z',
                  updatedAt: '2026-10-14T12:00:00Z',
                },
              ],
              nextCursor: null,
            },
          }),
        );
        await page.goto('/marketplaces/vinted/listing-drafts');
        await expect(
          page.locator('app-vinted-listing-drafts').getByText(title, { exact: true }),
        ).toBeVisible();
      }
      await page.goto('/marketplaces/vinted/listings');
      const gridView = page.getByRole('button', { name: 'Rasteransicht', exact: true });
      const listView = page.getByRole('button', { name: 'Listenansicht', exact: true });
      await expect(gridView).toHaveAttribute('aria-pressed', 'true');
      await expect(listView).toHaveAttribute('aria-pressed', 'false');
      const cards = page.locator('app-vinted-listings [data-listing-row]');
      const firstThumbnail = cards.first().locator('app-product-thumbnail');
      const gridWidth = (await firstThumbnail.boundingBox())!.width;
      if (width === 1440 && theme === 'light') {
        const grid = page.locator('[data-wardrobe-grid]');
        const columns = () =>
          grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
        await page.setViewportSize({ width: 2560, height: 1000 });
        const normalColumns = await columns();
        const normalCardWidth = (await cards.first().boundingBox())!.width;
        // Mit Touch fehlt die Layoutwahl im Menü; eine gespeicherte Breite gilt weiter.
        const applyStoredLayout = async (pageWidth: 'medium' | 'full', widescreen: boolean) => {
          await page.evaluate(
            ([storedWidth, storedWidescreen]) => {
              localStorage.setItem('flipbase_page_width', storedWidth);
              localStorage.setItem('flipbase_widescreen', storedWidescreen);
            },
            [pageWidth, String(widescreen)] as const,
          );
          await page.reload();
          await expect(cards.first()).toBeVisible();
        };
        await applyStoredLayout('full', false);
        await expect.poll(columns).toBeGreaterThan(normalColumns);
        expect((await cards.first().boundingBox())!.width).toBeLessThanOrEqual(
          normalCardWidth + 32,
        );
        await applyStoredLayout('full', true);
        await expect.poll(columns).toBeGreaterThan(normalColumns);
        expect((await cards.first().boundingBox())!.width).toBeLessThanOrEqual(
          normalCardWidth + 32,
        );
        await applyStoredLayout('medium', false);
        await page.setViewportSize({ width, height: 1000 });
      }
      await listView.click();
      await expect(listView).toHaveAttribute('aria-pressed', 'true');
      await expect(gridView).toHaveAttribute('aria-pressed', 'false');
      await expect(cards).toHaveCount(wardrobeEntries.length);
      const checkPublicationStates = async () => {
        await expect(
          page
            .locator('[data-listing-row]')
            .filter({
              has: page.getByRole('link', {
                name: 'Inserat Neu eingestellter Schal öffnen',
              }),
            })
            .locator('app-vinted-listing-age'),
        ).toHaveText(/^\d+ (Sek|Min|Std)\.$/);
        for (const stateCase of stateCases.filter((stateCase) => stateCase.state !== 'draft')) {
          const card = page.locator('[data-listing-row]').filter({
            has: page.getByRole('link', {
              name: `Inserat ${stateCase.title} öffnen`,
            }),
          });
          await expect(card.getByText(stateCase.label, { exact: true })).toBeVisible();
          if (stateCase.state !== 'reserved')
            await expect(card.locator('app-vinted-listing-age')).toHaveText('5 T · erstellt');
        }
        const original = cards.first();
        for (const label of [
          'Entwurf',
          'Versteckt',
          'Status unbekannt',
          'Reserviert',
          'Beendet',
          'Online',
          'Aktiv',
        ])
          await expect(original.getByText(label, { exact: true })).toHaveCount(0);
        await expect(original.locator('app-vinted-listing-age')).toHaveText('3 T 12 Std.');
        const publicationTooltip = original.locator('app-vinted-listing-age [title]');
        await expect(publicationTooltip).toHaveAttribute('title', /Veröffentlicht:/);
        await expect(publicationTooltip).toHaveAttribute('title', /Erstellt:/);
        await expect(page.getByRole('link', { name: 'Inserat Vinted-Entwurf öffnen' })).toHaveCount(
          0,
        );
      };
      await checkPublicationStates();
      await expect(cards.first()).toContainText(
        'Eine besonders lange Testmarke ohne Zeilenumbruch',
      );
      await expect(cards.first()).toContainText('29,90');
      await expect(cards.first().locator('app-vinted-listing-metrics').first()).toBeVisible();
      await expect(cards.first().getByText('Gepusht', { exact: true })).toBeVisible();
      await expect(cards.first().locator('[data-metric-increase="favorites"]')).toContainText('+6');
      const periodSelect = page.getByRole('combobox', { name: 'Zeitraum für Inseratänderungen' });
      await expect(periodSelect).toHaveText('Tag');
      for (const comparison of [...comparisons.slice(1), ...comparisons.slice(0, 1)]) {
        await periodSelect.click();
        await page.getByRole('option', { name: new RegExp('^' + comparison.label) }).click();
        await expect(cards.first().locator('[data-metric-increase="views"]')).toContainText(
          '+' + comparison.views,
        );
        await expect(cards.first().locator('[data-metric-increase="favorites"]')).toContainText(
          '+' + comparison.favorites,
        );
      }
      await expect(cards.first().locator('[data-metric-increase="views"]')).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(134, 223, 187)' : 'rgb(8, 103, 77)',
      );
      const listBounds = (await cards.first().boundingBox())!;
      const statusBounds = (await cards.first().locator('[title*="Sehr gut"]').boundingBox())!;
      expect(statusBounds.width).toBeGreaterThan(1);
      const metricBounds = await cards
        .first()
        .locator('[data-views], [data-favorites], [data-metric-increase]')
        .evaluateAll((elements) =>
          elements.map((element) => {
            const bounds = element.getBoundingClientRect();
            return { left: bounds.left, right: bounds.right };
          }),
        );
      for (const bounds of metricBounds) {
        expect(bounds.left).toBeGreaterThanOrEqual(listBounds.x);
        expect(bounds.right).toBeLessThanOrEqual(listBounds.x + listBounds.width);
      }
      expect((await firstThumbnail.boundingBox())!.width).toBeLessThan(gridWidth);
      expect(listBounds.width).toBeGreaterThan(width / 2);
      expect(listBounds.height).toBeLessThan(130);
      await page.evaluate(axe.source);
      expect(
        (
          await page.evaluate(() =>
            (window as unknown as { axe: typeof axe }).axe.run('app-vinted-listings'),
          )
        ).violations,
      ).toEqual([]);
      await checkPage(page, errors);
      await screenshot(page, `vinted-list-view-${width}-${theme}`);
      await gridView.focus();
      await page.keyboard.press('Enter');
      await expect(gridView).toHaveAttribute('aria-pressed', 'true');
      await expect
        .poll(async () => (await firstThumbnail.boundingBox())!.width)
        .toBeCloseTo(gridWidth, 0);
      await expect(page.locator('app-vinted-listing-age')).toHaveCount(wardrobeEntries.length);
      await checkPublicationStates();
      await expect(cards.first().locator('[data-metric-increase="views"]')).toContainText('+12');
      await expect(cards.first().locator('[data-metric-increase="favorites"]')).toContainText('+3');
      await expect(
        page.locator('app-vinted-listings').getByText('Wochenziel überschritten', { exact: true }),
      ).toHaveCount(0);
      for (const [index, text] of [
        '3 T 12 Std.',
        '1 T 12 Std.',
        '5 T',
        '7 T',
        'Alter unbekannt',
      ].entries())
        await expect(cards.nth(index).getByText(text, { exact: true })).toBeVisible();
      await page.evaluate(axe.source);
      expect(
        (
          await page.evaluate(() =>
            (window as unknown as { axe: typeof axe }).axe.run('app-vinted-listings'),
          )
        ).violations,
      ).toEqual([]);
      await page.goto(`/marketplaces/vinted/listings/${accountIds[0]}/publication-state-2`);
      const draftDetail = page.locator('app-vinted-listing-detail');
      await expect(
        draftDetail.getByRole('heading', { name: 'Vinted-Entwurf bearbeiten', exact: true }),
      ).toBeVisible();
      await expect(draftDetail.locator('app-vinted-listing-age')).toHaveCount(0);
      await page.goBack();
      await expect(cards).toHaveCount(wardrobeEntries.length);
      await listView.focus();
      await page.keyboard.press('Space');
      await expect(listView).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('link', { name: `Inserat ${title} öffnen` }).click();
      // Ein Inserat öffnet direkt die Bearbeiten-Maske; eine eigene Detailansicht gibt es nicht mehr.
      const detail = page.locator('app-vinted-listing-detail');
      await expect(
        detail.getByRole('heading', { name: 'Inserat bearbeiten', exact: true }),
      ).toBeVisible();
      await expect(detail.locator('app-product-gallery')).toHaveCount(0);
      await expect(detail.locator('app-product-media-editor li')).toHaveCount(20);
      await expect(detail.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveValue(
        listing.text,
      );
      await checkPage(page, errors);
      await screenshot(page, `vinted-mosaic-${width}-${theme}`);
    });
  }
}

for (const photoCount of [0, 1, 2, 3, 4, 5]) {
  test(`Bearbeiten-Maske erhält alle Originalfotos bei ${photoCount} Fotos @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'light'));
    const photos = Array.from(
      { length: photoCount },
      (_, index) => `https://images.example.test/photo-${index}.svg`,
    );
    const errors = await prepareListing(page, {
      title: 'Jacke mit vollständiger Galerie',
      text: 'Vollständige Beschreibung der Jacke.',
      textState: 'loaded',
      imageUrls: photos,
    });
    await page.goto(detailPath);
    const photoEditor = page.locator('app-vinted-listing-detail app-product-media-editor');
    await expect(
      page.getByRole('heading', { name: 'Inserat bearbeiten', exact: true }),
    ).toBeVisible();
    await expect(photoEditor.locator('li')).toHaveCount(photoCount);
    await checkPage(page, errors);
  });
}

for (const width of [1440, 390]) {
  test(`Inseratgalerie erhält Hoch-/Querformat, Bildfehlerrahmen und langen Titel bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const title = `Langer Inserattitel ${'ExtraLangesUngetrenntesTitelwort'.repeat(8)} mit vollständigem Schluss`;
    const errors = await prepareListing(page, {
      title,
      text: 'Bereits gespeicherte Beschreibung.',
      textState: 'loaded',
      // Die Galerie gibt es nur noch in der Leseansicht nicht bearbeitbarer Konten.
      localAccount: true,
    });
    await page.goto(detailPath);
    await expect(page).toHaveURL(detailPath);
    const detail = page.locator('app-vinted-listing-detail');
    await expect(detail.getByRole('heading', { name: title, exact: true })).toBeVisible();
    for (const [number, expectedWidth, expectedHeight] of [
      [1, 300, 1200],
      [2, 1200, 300],
    ]) {
      const opener = detail.getByRole('button', {
        name: `Foto ${number} von 3 öffnen`,
        exact: true,
      });
      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'Artikelfotos' });
      const image = dialog.getByRole('img');
      await expect(image).toHaveAttribute('src', images[number - 1]);
      await expect
        .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
        .toBe(expectedWidth);
      expect(await image.evaluate((node) => (node as HTMLImageElement).naturalHeight)).toBe(
        expectedHeight,
      );
      // Die Großansicht zeigt das gesamte Original innerhalb der verfügbaren Fläche.
      expect(await image.evaluate((node) => getComputedStyle(node).objectFit)).toBe('contain');
      await checkPage(page, errors);
      await screenshot(page, `vinted-listing-${width}-${number === 1 ? 'portrait' : 'landscape'}`);
      await page.keyboard.press('Escape');
      await expect(opener).toBeFocused();
    }
    await detail.getByRole('button', { name: 'Foto 3 von 3 öffnen', exact: true }).click();
    const failedPhoto = page.getByRole('dialog').locator('[data-product-placeholder]');
    await expect(failedPhoto).toHaveAttribute('aria-label', title + ' – Foto 3');
    const failedBounds = await failedPhoto.boundingBox();
    expect(failedBounds!.height).toBeGreaterThan(0);
    await checkPage(page, errors);
    await screenshot(page, `vinted-listing-${width}-image-fallback`);
    await page.keyboard.press('Escape');
    await detail.getByRole('link', { name: 'Zurück zu Inseraten', exact: true }).click();
    await expect(page).toHaveURL('/marketplaces/vinted/listings');
    await expect(page.getByRole('link', { name: `Inserat ${title} öffnen` })).toBeVisible();
    await checkPage(page, errors);
  });
}

test('Bekannte leere Beschreibung startet auch beim Wiederöffnen keinen Browserabruf @marketplace-preview @core-smoke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const title = 'Inserat ohne Beschreibung';
  const errors = await prepareListing(page, { title, text: '', textState: 'loaded' });
  let browserReads = 0;
  await page.route('**/marketplace-browser/listings/edit/read', (route) => {
    browserReads++;
    return route.fulfill({
      json: { fields: { title, description: 'Unerwarteter Abruf', price: '29.90' } },
    });
  });
  await page.goto(detailPath);
  const detail = page.locator('app-vinted-listing-detail');
  const description = detail.getByRole('textbox', { name: 'Beschreibung', exact: true });
  await expect(description).toHaveValue('');
  await expect(detail).not.toContainText('Beschreibung wird von Vinted geladen');
  await detail.getByRole('button', { name: 'Zurück zum Kleiderschrank', exact: true }).click();
  await page.getByRole('link', { name: `Inserat ${title} öffnen` }).click();
  await expect(description).toHaveValue('');
  expect(browserReads).toBe(0);
  await checkPage(page, errors);
  await screenshot(page, 'vinted-listing-empty-loaded');
});

test('Beschreibungen stammen beim Öffnen und Relisten aus dem gespeicherten Hintergrundstand @marketplace-preview @core-smoke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const title = 'Inserat mit gespeicherter Beschreibung';
  const listing: ListingFixture = { title, text: null, textState: 'not_loaded' };
  const errors = await prepareListing(page, listing);
  const reads: Record<string, unknown>[] = [];
  await page.route('**/marketplace-browser/listings/edit/read', async (route) => {
    reads.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      json: {
        fields: { title, description: 'Gezielt geladener Beschreibungstext.', price: '29.90' },
        cache: 'pending',
      },
    });
  });
  const imported = page.waitForResponse(
    (response) =>
      response.url().endsWith('/rpc/marketplace_read_snapshot') &&
      response.request().postDataJSON().p_connection_id === accountIds[0],
  );
  await page.goto(detailPath);
  await imported;
  const detail = page.locator('app-vinted-listing-detail');
  await expect(detail).not.toContainText('Beschreibung wird von Vinted geladen');
  await expect(
    detail.getByRole('heading', { name: 'Inserat bearbeiten', exact: true }),
  ).toBeVisible();
  await expect(detail.locator('app-listing-transfer-action')).toHaveCount(0);
  expect(reads).toEqual([]);
  const description = detail.getByRole('textbox', { name: 'Beschreibung', exact: true });
  await expect(description).toHaveValue('');

  // Liste und Einzelabruf lesen nach dem Neuladen denselben gespeicherten Stand.
  listing.text = 'Im Hintergrund gespeicherter Beschreibungstext.';
  listing.textState = 'loaded';
  await page.reload();
  await expect(description).toHaveValue('Im Hintergrund gespeicherter Beschreibungstext.');
  await detail.getByRole('button', { name: 'Zurück zum Kleiderschrank', exact: true }).click();
  await page.getByRole('link', { name: `Inserat ${title} öffnen` }).click();
  await expect(description).toHaveValue('Im Hintergrund gespeicherter Beschreibungstext.');
  await expect(detail).not.toContainText('Beschreibung wird von Vinted geladen');
  await detail.getByRole('button', { name: 'Zurück zum Kleiderschrank', exact: true }).click();
  await runListingAction(page, title, relistAction(title));
  await expect(
    page
      .locator('app-vinted-listing-editor')
      .getByRole('textbox', { name: 'Beschreibung', exact: true }),
  ).toHaveValue('Im Hintergrund gespeicherter Beschreibungstext.');
  expect(reads).toHaveLength(0);
  await checkPage(page, errors);
  await screenshot(page, 'vinted-listing-description-cache-mobile');
});

for (const width of [390, 1440])
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`Preisdialog ${width} ${theme}`, () => {
      test.use({ hasTouch: width < 1024 });
      test(`Preis direkt ändern und nach einem Fehler erneut speichern bei ${width}px ${theme} @marketplace-preview @core-smoke`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        const errors = await prepareListing(page, {
          title: 'Jacke für Preisänderung',
          text: 'Vorhandener Text',
          textState: 'loaded',
        });
        await page.route('**/auth/v1/user', (route) =>
          route.fulfill({
            json: {
              id: '25000000-0000-4000-8000-000000000001',
              email: 'marketplace@example.test',
              aud: 'authenticated',
              role: 'authenticated',
              app_metadata: {},
              user_metadata: { flipbase_action_overview: true },
              created_at: '2026-09-26T00:00:00Z',
            },
          }),
        );
        await page.route('**/rest/v1/rpc/marketplace_read_action_overview', (route) =>
          route.fulfill({
            json: {
              ok: true,
              workspaceId,
              connectionId: route.request().postDataJSON().p_connection_id,
              actions: [],
            },
          }),
        );
        await page.route('**/rest/v1/rpc/marketplace_read_listing_jobs', (route) =>
          route.fulfill({ json: { items: [] } }),
        );
        await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
        let reads = 0;
        for (const route of ['edit/read', 'content/read'])
          await page.route('**/marketplace-browser/listings/' + route, (request) => {
            reads++;
            return request.fulfill({ status: 503 });
          });
        const saves: unknown[] = [];
        let finishSave!: () => void;
        await page.route('**/marketplace-browser/listings/price/save', async (route) => {
          const body = route.request().postDataJSON() as Record<string, unknown>;
          saves.push(body);
          if (saves.length === 1)
            return route.fulfill({
              status: 202,
              json: {
                action: browserStartFailure(page, 'price_save', body, 'Jacke für Preisänderung'),
              },
            });
          if (saves.length > 3) return route.fulfill({ json: { status: 'confirmed' } });
          await new Promise<void>((resolve) => {
            finishSave = resolve;
          });
          return route.fulfill({ json: { status: 'confirmed' } });
        });
        await page.goto('/marketplaces/vinted/listings');
        const wardrobe = page.locator('app-vinted-listings');
        const card = page.getByRole('link', { name: 'Inserat Jacke für Preisänderung öffnen' });
        const quickPrice = wardrobe.getByRole('button', {
          name: 'Preis für Jacke für Preisänderung ändern',
          exact: true,
        });
        // Auf dem Handy liegen die Kachelaktionen gesammelt hinter einem Aktionen-Knopf.
        const mobileActions = wardrobe.getByRole('button', {
          name: 'Aktionen für Jacke für Preisänderung',
          exact: true,
        });
        const narrow = width < 640;
        const opener = narrow ? mobileActions : quickPrice;
        const openPrice = async () => {
          if (!narrow) return quickPrice.click();
          await mobileActions.click();
          const sheet = page.getByRole('dialog', { name: 'Jacke für Preisänderung' });
          await expect(
            sheet.getByRole('button', { name: 'Neu einstellen', exact: true }),
          ).toBeVisible();
          await sheet.getByRole('button', { name: 'Preis ändern', exact: true }).click();
          await expect(sheet).toHaveCount(0);
        };
        await expect(quickPrice).toBeVisible({ visible: !narrow });
        await openPrice();
        const dialog = page.getByRole('dialog', { name: 'Preis ändern', exact: true });
        const input = dialog.getByRole('spinbutton', { name: 'Neuer Verkaufspreis', exact: true });
        await expect(input).toHaveValue('29,90');
        await expect(input).toBeEnabled();
        expect(reads).toBe(0);
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeVisible();
        await expect(opener).toBeFocused();
        await openPrice();
        await input.fill('24.5');
        await screenshot(page, `vinted-price-dialog-${width}-${theme}`);
        await input.press('Enter');
        await expect(dialog).not.toBeVisible();
        await expect(card).toContainText('29,90');
        const runningActions = page.getByRole('button', { name: /Laufende Aktionen/ });
        await runningActions.click();
        const failed = page
          .locator('[data-account-action-state="failed"]')
          .filter({ hasText: 'Jacke für Preisänderung' });
        await expect(failed).toContainText('Preisänderung');
        await expect(failed).toContainText('Der Cloud-Browser konnte nicht gestartet werden.');
        await page.keyboard.press('Escape');
        await openPrice();
        await input.fill('24.50');
        await expect(input).toHaveValue('24,50');
        for (const key of ['Tab', 'Shift+Tab']) {
          for (let step = 0; step < 5; step++) {
            await page.keyboard.press(key);
            await expect(dialog.locator(':focus')).toHaveCount(1);
          }
        }
        await page.evaluate(axe.source);
        expect(
          (
            await page.evaluate(() =>
              (window as unknown as { axe: typeof axe }).axe.run('app-modal-shell'),
            )
          ).violations,
        ).toEqual([]);
        await dialog.getByRole('button', { name: 'Preis speichern', exact: true }).click();
        await expect(dialog).not.toBeVisible();
        await expect.poll(() => saves.length).toBe(2);
        await runningActions.click();
        await expect(page.getByText('Preis wird geändert …', { exact: true })).toBeVisible();
        await page.keyboard.press('Escape');
        finishSave();
        await expect(card).toContainText('24,50');
        await expect(page.locator('app-toast-container')).toContainText(
          'Preis erfolgreich geändert',
        );
        await expect(wardrobe).not.toContainText('Der neue Preis wurde bei Vinted bestätigt.');
        expect(saves).toEqual(
          [1, 2].map(() => ({
            requestId: expect.any(String),
            workspaceId,
            connectionId: accountIds[0],
            entryId,
            expectedPriceCents: 2990,
            priceCents: 2450,
          })),
        );
        expect(reads).toBe(0);
        await openPrice();
        await expect(input).toHaveValue('24,50');
        await page.keyboard.press('Escape');
        await expect(opener).toBeFocused();
        await wardrobe.getByRole('button', { name: 'Listenansicht', exact: true }).click();
        await expect(wardrobe.getByRole('columnheader')).toHaveText([
          'Artikel',
          'Alter',
          'Aufrufe',
          'Favoriten',
          'Preis',
          'Aktionen',
        ]);
        // In der Liste liegen die Aktionen beschriftet hinter dem Drei-Punkte-Menü der Zeile.
        const listMenu = wardrobe
          .locator('[data-listing-row] td')
          .last()
          .getByRole('button', { name: 'Aktionen für Jacke für Preisänderung', exact: true });
        await listMenu.click();
        const listMenuPanel = wardrobe.getByRole('dialog', {
          name: 'Aktionen für Jacke für Preisänderung',
        });
        await expect(
          listMenuPanel.getByRole('link', { name: 'Auf Vinted ansehen', exact: true }),
        ).toHaveAttribute('href', /^https:\/\/www\.vinted\.de\/items\//);
        await listMenuPanel.getByRole('button', { name: 'Preis ändern', exact: true }).click();
        await input.fill('22');
        await input.press('Enter');
        await expect(dialog).not.toBeVisible();
        await expect(wardrobe.locator('[data-listing-row][aria-busy="true"]')).toHaveCount(1);
        await expect(
          wardrobe.getByRole('status').filter({ hasText: 'Preis wird übertragen' }),
        ).toBeVisible();
        // Der neue Preis steht schon während der Übertragung in der Zeile.
        await expect(wardrobe.locator('[data-listing-row][aria-busy="true"]')).toContainText(
          '22,00',
        );
        await expect(wardrobe.locator('[data-listing-row][aria-busy="true"]')).toContainText(
          'wird übertragen',
        );
        await screenshot(page, `vinted-price-running-list-${width}-${theme}`, wardrobe);
        await wardrobe.getByRole('button', { name: 'Rasteransicht', exact: true }).click();
        // Die Tabellenzeile bleibt bis zum Rendern der Rasterkarte kurz im DOM.
        const busyCard = wardrobe.locator('article[data-listing-row][aria-busy="true"]');
        await expect(busyCard.locator('app-product-thumbnail')).toBeVisible();
        await expect(busyCard.getByRole('status')).toBeVisible();
        const imageBox = await busyCard.locator('app-product-thumbnail').boundingBox();
        const statusBox = await busyCard.getByRole('status').boundingBox();
        expect(imageBox).not.toBeNull();
        expect(statusBox).not.toBeNull();
        expect(
          Math.abs(statusBox!.y + statusBox!.height / 2 - (imageBox!.y + imageBox!.height / 2)),
        ).toBeLessThan(2);
        await screenshot(page, `vinted-price-running-grid-${width}-${theme}`, wardrobe);
        await wardrobe.getByRole('button', { name: 'Listenansicht', exact: true }).click();
        finishSave();
        await expect(wardrobe.locator('[data-listing-row][aria-busy="true"]')).toHaveCount(0);
        await expect(wardrobe).toContainText('22,00');
        await expect(page).toHaveURL(/\/vinted\/listings$/);
        expect(saves[2]).toEqual({
          requestId: expect.any(String),
          workspaceId,
          connectionId: accountIds[0],
          entryId,
          expectedPriceCents: 2450,
          priceCents: 2200,
        });
        expect(reads).toBe(0);
        const pendingBody = {
          requestId: randomUUID(),
          workspaceId,
          connectionId: accountIds[0],
          entryId,
          expectedPriceCents: 2200,
          priceCents: 1900,
        };
        const pending = {
          ...browserStartFailure(page, 'price_save', pendingBody, 'Jacke für Preisänderung'),
          state: 'queued' as const,
          errorCode: null,
          finishedAt: null,
        };
        putMarketplaceAction(page, pending, pendingBody);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(wardrobe.getByText('Preisänderung wartet', { exact: true })).toBeVisible();
        await page.reload();
        await expect(wardrobe.getByText('Preisänderung wartet', { exact: true })).toBeVisible();
        putMarketplaceAction(page, { ...pending, state: 'running', version: 2 }, pendingBody);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(wardrobe.getByText('Preis wird geändert', { exact: true })).toBeVisible();
        await wardrobe.getByRole('button', { name: 'Rasteransicht', exact: true }).click();
        await expect(wardrobe.locator('article[data-listing-row][aria-busy="true"]')).toHaveCount(
          1,
        );
        await expect(wardrobe.getByText('Preis wird geändert', { exact: true })).toBeVisible();
        putMarketplaceAction(
          page,
          { ...pending, state: 'succeeded', version: 3, result: { status: 'confirmed' } },
          pendingBody,
        );
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(wardrobe.locator('[data-listing-row][aria-busy="true"]')).toHaveCount(0);
        await page.evaluate(axe.source);
        expect(
          (
            await page.evaluate(() =>
              (window as unknown as { axe: typeof axe }).axe.run('app-vinted-listings'),
            )
          ).violations,
        ).toEqual([]);
        await checkPage(page, errors);
      });
    });
  }

async function squarePhoto(page: Page) {
  return Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 300;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#2563eb';
      context.fillRect(0, 0, 300, 300);
      return canvas.toDataURL('image/jpeg').split(',')[1]!;
    }),
    'base64',
  );
}

test('Flipbase-Fotos vor dem ersten Abgleich bearbeiten und erst beim Speichern übertragen @marketplace-preview', async ({
  page,
}) => {
  const { content } = listingCurrentContentFixture();
  const errors = await prepareListing(page, {
    title: content.title,
    text: content.description,
    textState: 'loaded',
    price: 20.5,
    listingContent: content,
    imageUrls: [],
  });
  const photo = await squarePhoto(page);
  const localImage = (id: string) => ({
    id,
    storagePath: workspaceId + '/5/' + id + '.jpg',
    fileName: 'Foto.jpg',
    mimeType: 'image/jpeg' as const,
    byteSize: photo.length,
  });
  const draft: VintedListingDraft = {
    id: '5',
    workspaceId,
    connectionId: accountIds[0],
    revision: 1,
    content,
    images: ['1', '2', '3', '4'].map(localImage),
    photoOptions: {
      resize: null,
      crops: { '1': { x: 0.25, y: 0.125, width: 0.5, height: 0.75, rotation: 0 } },
    },
    inventoryItemId: null,
    createdAt: '2026-11-04T00:00:00Z',
    updatedAt: '2026-11-04T00:00:00Z',
  };
  const writes: string[] = [];
  const reads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.hostname.endsWith('.vinted.net') ||
      /\/marketplace-browser\/listings\/.*read$/.test(url.pathname)
    )
      reads.push(url.pathname);
  });
  let confirmed = false;
  let replacementPhoto: Buffer | undefined;
  const openedPhotos: string[] = [];
  await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            externalId: '98765',
            draft: confirmed ? { ...draft, images: ['1', '5', '3', '4'].map(localImage) } : draft,
            currentPhotoOptions: draft.photoOptions,
            currentImages: confirmed ? ['1', '5', '3', '4'].map(localImage) : null,
          },
        ],
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_reserve_listing_edit_image', (route) => {
    const savedCrop = route.request().postDataJSON().p_crop;
    expect(savedCrop).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
    expect(route.request().postDataJSON()).toMatchObject({
      p_workspace_id: workspaceId,
      p_connection_id: accountIds[0],
      p_entry_id: entryId,
      p_mime_type: 'image/jpeg',
    });
    writes.push('reserve');
    return route.fulfill({ json: { id: '5', storagePath: localImage('5').storagePath } });
  });
  await page.route('**/storage/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') {
      openedPhotos.push(path);
      return route.fulfill({
        contentType: 'image/jpeg',
        body: path.endsWith('/5/5.jpg') ? replacementPhoto! : photo,
      });
    }
    if (path.includes('/object/sign/'))
      return route.fulfill({
        json: (request.postDataJSON().paths as string[]).map((path) => ({
          path,
          signedURL: '/object/sign/marketplace-listing-media/' + path + '?token=fixture',
          error: null,
        })),
      });
    expect(path).toBe(
      '/storage/v1/object/marketplace-listing-media/' + localImage('5').storagePath,
    );
    const form = await new Request('http://fixture.test/upload', {
      method: 'POST',
      headers: { 'content-type': request.headers()['content-type'] },
      body: new Uint8Array(request.postDataBuffer()!),
    }).formData();
    const file = Array.from(form.values()).find((value) => typeof value !== 'string');
    if (!file || typeof file === 'string') throw new Error('Zugeschnittenes Foto fehlt.');
    replacementPhoto = Buffer.from(await file.arrayBuffer());
    expect(replacementPhoto).not.toEqual(photo);
    writes.push('upload');
    return route.fulfill({
      json: { Key: 'marketplace-listing-media/' + localImage('5').storagePath },
    });
  });
  await page.route('**/marketplace-browser/listings/edit/intent', (route) => {
    const { entryId, intent } = route.request().postDataJSON();
    validateAccountActionPayload('listing_edit_intent', { entryId, intent });
    expect(JSON.stringify(intent)).not.toContain('token=');
    const base = ['fb:1', 'fb:2', 'fb:3', 'fb:4'];
    expect(intent.photos).toEqual({ base, desired: base, replacements: { 'fb:2': 'fb:5' } });
    writes.push('save');
    confirmed = true;
    return route.fulfill({ json: { status: 'confirmed' } });
  });
  await page.goto(detailPath);
  const detail = page.locator('app-vinted-listing-detail');
  const photos = detail.locator('app-product-media-editor');
  const save = detail.getByRole('button', { name: 'Speichern', exact: true });
  await expect(photos.locator('li img')).toHaveCount(4);
  await expect(photos.locator('li img').nth(1)).toHaveAttribute('src', /\/5\/2\.jpg/);
  const firstPhoto = photos.locator('li img').first();
  await expect(firstPhoto).toHaveAttribute('src', /^blob:/);
  await expect(firstPhoto).toHaveJSProperty('naturalWidth', 150);
  await expect(firstPhoto).toHaveJSProperty('naturalHeight', 225);
  await expect(save).toBeDisabled();
  await photos.getByRole('button', { name: 'Foto 2 zuschneiden', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Bild für Vinted zuschneiden' })
    .getByRole('button', { name: 'Bild zuschneiden' })
    .click();
  await expect(save).toBeEnabled();
  expect(writes).toEqual([]);
  await save.click();
  await expect(page.locator('app-toast-container')).toContainText(
    'Inserat erfolgreich aktualisiert',
  );
  expect(writes).toEqual(['reserve', 'upload', 'save']);
  openedPhotos.length = 0;
  await page.goto(detailPath);
  await expect(photos.locator('li img')).toHaveCount(4);
  await expect(photos.locator('li img').nth(1)).toHaveAttribute('src', /\/5\/5\.jpg/);
  await expect(firstPhoto).toHaveAttribute('src', /^blob:/);
  const replacement = photos.locator('li img').nth(1);
  await expect(replacement).toHaveCSS('transform', 'none');
  await expect
    .poll(() =>
      replacement.evaluate((image: HTMLImageElement) =>
        Math.round((100 * image.naturalWidth) / image.naturalHeight),
      ),
    )
    .toBe(67);
  await photos.getByRole('button', { name: 'Foto 2 zuschneiden', exact: true }).click();
  const nextCrop = page.getByRole('dialog', { name: 'Bild für Vinted zuschneiden' });
  await expect(nextCrop.getByAltText('Produktbild zum Zuschneiden')).toBeVisible();
  expect(openedPhotos.some((path) => path.endsWith('/5/2.jpg'))).toBe(false);
  await nextCrop.getByRole('button', { name: 'Abbrechen' }).click();
  await photos.getByRole('button', { name: 'Foto 1 zuschneiden', exact: true }).click();
  const cropper = page.getByRole('dialog', { name: 'Bild für Vinted zuschneiden' });
  const frame = cropper.locator('image-cropper [aria-label^="Bildausschnitt"]');
  const original = cropper.getByAltText('Produktbild zum Zuschneiden');
  await expect(frame).toBeVisible();
  await expect
    .poll(async () => {
      const bounds = await original.boundingBox();
      const selection = await frame.boundingBox();
      return bounds && selection
        ? [selection.width / bounds.width, selection.height / bounds.height].map((n) =>
            Math.round(n * 100),
          )
        : null;
    })
    .toEqual([50, 75]);
  await cropper.getByRole('button', { name: 'Bild zuschneiden' }).click();
  await expect(cropper).toBeHidden();
  await expect(save).toBeDisabled();
  expect(writes).toEqual(['reserve', 'upload', 'save']);
  expect(reads).toEqual([]);
  await checkPage(page, errors);
});

/** Artikel auf Holz; der Farbstich ahmt den automatischen Weißabgleich eines Handys nach. */
async function shirtPhoto(page: Page, cast: readonly [number, number, number], size: number) {
  return Buffer.from(
    await page.evaluate(
      ({ cast, size }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 300;
        canvas.height = 400;
        const context = canvas.getContext('2d')!;
        const pixels = context.createImageData(300, 400);
        for (let y = 0; y < 400; y++)
          for (let x = 0; x < 300; x++) {
            const shirt = Math.abs(x - 150) < size && Math.abs(y - 200) < size * 1.2;
            const light = 0.9 + (x + y) / 5000 + (shirt ? 0.1 * Math.sin(x / 9 + y / 21) : 0);
            const color = shirt ? [62, 84, 128] : [176, 150, 122];
            pixels.data.set(
              [...color.map((value, channel) => value * light * cast[channel]!), 255],
              (y * 300 + x) * 4,
            );
          }
        context.putImageData(pixels, 0, 0);
        return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
      },
      { cast, size },
    ),
    'base64',
  );
}

/** PNG im Hochformat der Bild-KI, auf Wunsch gleichmäßig heller. */
async function asPng(page: Page, source: string, brightness = 1): Promise<string> {
  return page.evaluate(
    async ({ source, brightness }) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1536;
      const context = canvas.getContext('2d')!;
      context.filter = `brightness(${brightness})`;
      context.drawImage(image, 0, 0, 1024, 1536);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { source, brightness },
  );
}

test('Studiolicht und Tragebild ergänzen ein veröffentlichtes Inserat @marketplace-preview', async ({
  page,
}) => {
  const { content } = listingCurrentContentFixture();
  const errors = await prepareListing(page, {
    title: content.title,
    text: content.description,
    textState: 'loaded',
    price: 20.5,
    listingContent: content,
    imageUrls: [],
  });
  const photos = [
    await shirtPhoto(page, [1, 1, 1], 80),
    await shirtPhoto(page, [1.07, 1, 0.84], 100),
    await shirtPhoto(page, [0.82, 0.88, 0.84], 90),
  ];
  const localImage = (id: string) => ({
    id,
    storagePath: workspaceId + '/5/' + id + '.jpg',
    fileName: 'Foto.jpg',
    mimeType: 'image/jpeg' as const,
    byteSize: photos[0]!.length,
  });
  const draft: VintedListingDraft = {
    id: '5',
    workspaceId,
    connectionId: accountIds[0],
    revision: 1,
    content,
    images: ['1', '2', '3'].map(localImage),
    photoOptions: { resize: null, crops: {} },
    inventoryItemId: null,
    createdAt: '2026-11-04T00:00:00Z',
    updatedAt: '2026-11-04T00:00:00Z',
  };
  await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            externalId: '98765',
            draft,
            currentPhotoOptions: draft.photoOptions,
            currentImages: null,
          },
        ],
      },
    }),
  );
  // Die Bild-KI liefert dasselbe Motiv heller; das Tragebild ist ein eigenes Foto.
  const worn = await asPng(
    page,
    'data:image/jpeg;base64,' + (await shirtPhoto(page, [0.4, 1, 0.4], 60)).toString('base64'),
  );
  const requests: Record<string, string>[] = [];
  await page.route('**/functions/v1/vinted-photo-background-mask', async (route) => {
    const request = route.request().postDataJSON() as Record<string, string>;
    requests.push(request);
    const light = request['action'] === 'studio-light';
    return route.fulfill({
      json: {
        imageMimeType: 'image/png',
        imageBase64: light ? await asPng(page, request['imageDataUrl']!, 1.3) : worn,
      },
    });
  });
  const reservations: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/marketplace_reserve_listing_edit_image', (route) => {
    reservations.push(route.request().postDataJSON());
    const id = String(7 + reservations.length);
    return route.fulfill({ json: { id, storagePath: localImage(id).storagePath } });
  });
  const media: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/vinted_media_library*', (route) => {
    if (route.request().method() === 'POST') media.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: [] });
  });
  const uploads = new Map<string, Buffer>();
  await page.route('**/storage/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET')
      return route.fulfill({
        contentType: 'image/jpeg',
        body: photos[Number(/\/5\/(\d)\.jpg/.exec(path)![1]) - 1]!,
      });
    if (path.includes('/object/sign/'))
      return route.fulfill({
        json: (request.postDataJSON().paths as string[]).map((path) => ({
          path,
          signedURL: '/object/sign/marketplace-listing-media/' + path + '?token=fixture',
          error: null,
        })),
      });
    const form = await new Request('http://fixture.test/upload', {
      method: 'POST',
      headers: { 'content-type': request.headers()['content-type'] },
      body: new Uint8Array(request.postDataBuffer()!),
    }).formData();
    const file = Array.from(form.values()).find((value) => typeof value !== 'string');
    if (!file || typeof file === 'string') throw new Error('Hochgeladenes Foto fehlt.');
    uploads.set(path.split('/object/').at(-1)!, Buffer.from(await file.arrayBuffer()));
    return route.fulfill({ json: { Key: path.split('/object/').at(-1) } });
  });
  const intents: VintedListingEditIntent[] = [];
  await page.route('**/marketplace-browser/listings/edit/intent', (route) => {
    const { entryId, intent } = route.request().postDataJSON();
    validateAccountActionPayload('listing_edit_intent', { entryId, intent });
    intents.push(intent);
    return route.fulfill({ json: { status: 'confirmed' } });
  });
  await page.goto(detailPath);
  const detail = page.locator('app-vinted-listing-detail');
  const save = detail.getByRole('button', { name: 'Speichern', exact: true });
  await expect(save).toBeDisabled();
  await detail.getByRole('button', { name: 'KI-Bild erstellen & bearbeiten', exact: true }).click();
  const areas = detail.getByRole('tablist', { name: 'Bereiche im KI-Fotostudio', exact: true });
  await areas.getByRole('tab', { name: 'KI-Studiolicht', exact: true }).click();
  const light = detail.getByRole('region', { name: 'KI-Studiolicht', exact: true });
  await expect(light.getByText('30 Credits · 3 Fotos', { exact: true })).toBeVisible();
  const studio = detail.locator('app-vinted-photo-studio');
  const checkStudio = async () => {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await areas.scrollIntoViewIfNeeded();
      for (const tab of await areas.getByRole('tab').all()) await expect(tab).toBeInViewport();
      await page.evaluate(axe.source);
      expect(
        await studio.evaluate(
          async (element) =>
            (await (window as unknown as { axe: typeof axe }).axe.run(element as HTMLElement))
              .violations,
        ),
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  };
  await checkStudio();
  await light.getByRole('button', { name: 'Studiolicht anwenden', exact: true }).click();
  await expect(light.getByText('3 Fotos fertig', { exact: true })).toBeVisible();
  // Ohne Referenz gibt das erste Ergebnis das Licht der übrigen Fotos vor.
  expect(
    requests.map(({ action, lightReferenceDataUrl }) => [action, !!lightReferenceDataUrl]),
  ).toEqual([
    ['studio-light', false],
    ['studio-light', true],
    ['studio-light', true],
  ]);
  await expect.poll(() => media.length).toBe(3);
  await checkStudio();
  await light
    .getByRole('button', { name: 'Foto 3 von der Übernahme ausschließen', exact: true })
    .click();

  const back = detail.getByRole('button', { name: 'Fertig & zurück', exact: true });
  await areas.getByRole('tab', { name: 'Optik', exact: true }).click();
  await back.click();
  const dialog = page.getByRole('dialog', { name: 'KI-Bilder nicht übernommen' });
  await dialog.getByRole('button', { name: 'Ergebnis ansehen', exact: true }).click();
  await light.getByRole('button', { name: '2 Bilder übernehmen', exact: true }).click();
  await expect(
    light.getByText('Studiolicht für 2 Fotos übernommen.', { exact: true }),
  ).toBeVisible();

  await expect(studio.getByRole('button', { name: 'KI-Bearbeitung entfernen' })).toHaveCount(0);
  await areas.getByRole('tab', { name: 'KI-Tragebild', exact: true }).click();
  await detail.getByRole('checkbox', { name: 'Spiegelselfie' }).click();
  await checkStudio();
  await detail.locator('[data-tryon-generate] button').click();
  await expect.poll(() => requests.at(-1)?.['mirrorSelfie']).toBe(true);
  await detail
    .getByRole('button', { name: 'Als zusätzliches Foto übernehmen', exact: true })
    .click();
  await expect.poll(() => media.length).toBe(4);
  await back.click();
  await expect(studio).toHaveCount(0);
  await save.click();
  await expect(page.locator('app-toast-container')).toContainText(
    'Inserat erfolgreich aktualisiert',
  );
  const base = ['fb:1', 'fb:2', 'fb:3'];
  const photosIntent = intents[0]!.photos!;
  expect(photosIntent.base).toEqual(base);
  expect(photosIntent.desired).toHaveLength(4);
  const added = photosIntent.desired[3]!;
  expect(photosIntent.desired.slice(0, 3)).toEqual(base);
  expect(Object.keys(photosIntent.replacements ?? {}).sort()).toEqual(['fb:1', 'fb:2']);
  expect([...Object.values(photosIntent.replacements!), added].sort()).toEqual([
    'fb:10',
    'fb:8',
    'fb:9',
  ]);
  const color = (photo: Buffer, x: number, y: number) =>
    page.evaluate(
      async ({ base64, x, y }) => {
        const image = new Image();
        image.src = 'data:image/jpeg;base64,' + base64;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
      },
      { base64: photo.toString('base64'), x, y },
    );
  const uploaded = (key: string) => {
    const upload = uploads.get('marketplace-listing-media/' + localImage(key.slice(3)).storagePath);
    if (!upload) throw new Error('Kein Upload zu ' + key);
    return upload;
  };
  // Foto 2 wird überall heller, der Artikel behält seine Farbe.
  const relit = uploaded(photosIntent.replacements!['fb:2']!);
  for (const [x, y] of [
    [20, 20],
    [280, 380],
    [150, 200],
  ] as const) {
    const before = await color(photos[1]!, x, y);
    const after = await color(relit, x, y);
    for (const channel of [0, 1, 2]) {
      const gain = after[channel]! / before[channel]!;
      expect(gain).toBeGreaterThan(1.1);
      expect(gain).toBeLessThan(1.45);
    }
  }
  const tryon = await color(uploaded(added), 20, 20);
  expect(tryon[1]! - tryon[0]!).toBeGreaterThan(40);
  await checkPage(page, errors);
});

for (const width of [1440, 390]) {
  test.describe('Inseratbearbeitung', () => {
    test.use({ hasTouch: width === 390 });
    test(`Kategoriewechsel übernimmt passende Angaben und nennt die fehlende Größe bei ${width}px @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
      const listing = listingCurrentContentFixture();
      const errors = await prepareListing(page, {
        title: listing.content.title,
        text: listing.content.description,
        textState: 'loaded',
        listingContent: listing.content,
      });
      await page.route('**/rest/v1/vinted_listing_categories?*', (route) =>
        route.fulfill({
          json: [
            {
              id: 582,
              parent_id: null,
              title: 'Trainingsanzüge',
              path: '',
              tree_observed_at: '2026-12-01T10:00:00Z',
            },
          ],
        }),
      );
      await page.route('**/rest/v1/vinted_listing_brands?*', (route) =>
        route.fulfill({ json: [{ is_hvf: true }] }),
      );
      await page.route('**/functions/v1/vinted-brand-search', (route) =>
        route.fulfill({
          json: {
            brands: [
              { id: 254956, name: 'Jako', isHvf: true },
              { id: 317425, name: 'Jako-o', isHvf: false },
            ],
          },
        }),
      );
      const schema = {
        ...listing.schema,
        categoryId: 582,
        fields: listing.schema.fields.map((group) =>
          group.field === 'size'
            ? {
                ...group,
                choices: ['XXXS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'].map(
                  (label, index) => ({
                    id: 204 + index,
                    label,
                    selected: false,
                    disabled: false,
                    sizeGroupId: 31,
                  }),
                ),
              }
            : group,
        ),
      };
      await page.route('**/rest/v1/vinted_listing_category_fields?*', (route) =>
        route.fulfill({ json: [] }),
      );
      await page.route('**/rest/v1/vinted_category_field_snapshots?*', (route) =>
        route.fulfill({
          json: {
            fields:
              new URL(route.request().url()).searchParams.get('category_id') === 'eq.582'
                ? schema
                : listing.schema,
          },
        }),
      );
      await page.goto(detailPath);
      const detail = page.locator('app-vinted-listing-detail');
      const save = detail.getByRole('button', { name: 'Speichern', exact: true });
      await expect(save).toBeDisabled();
      const brand = detail.getByRole('combobox', { name: 'Marke', exact: true });
      await expect(brand).toHaveAccessibleDescription(/neu einstellen/);
      await detail.getByRole('button', { name: 'Kategorie Fußballschuhe' }).click();
      await expect(detail.getByRole('note').filter({ hasText: 'Jako' })).toBeVisible();
      await page.getByRole('combobox', { name: 'Kategorie suchen' }).fill('Trainingsanzüge');
      await page.getByRole('option', { name: /Trainingsanzüge/ }).click();
      const size = detail.getByRole('combobox', { name: 'Größe', exact: true });
      await expect(size).toHaveAccessibleDescription(/Größe/);
      await expect(save).toBeDisabled();
      await expect(detail.getByRole('button', { name: 'Blau entfernen' })).toBeVisible();
      await size.click();
      await detail.getByRole('option', { name: 'L', exact: true }).click();
      await size.fill('nicht angebotene Größe');
      await size.press('Escape');
      await expect(size).toHaveValue('L');
      await expect(size).not.toHaveAttribute('aria-invalid', 'true');
      await expect(save).toBeDisabled();
      await expect(brand).toHaveAccessibleDescription(/andere passende Marke/);
      await brand.fill('Jak');
      await expect(
        detail.getByRole('option', { name: /Jako eingeschränkte Änderung/i }),
      ).toHaveAttribute('aria-disabled', 'true');
      await detail.getByRole('option', { name: 'Jako-o', exact: true }).click();
      await expect(save).toBeEnabled();
      await checkPage(page, errors);
    });
    test(`Bestehendes Inserat vollständig bearbeiten und nur nach Vinted-Bestätigung übernehmen bei ${width}px @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const theme = width === 390 ? 'dark' : 'light';
      await page.emulateMedia({ colorScheme: theme });
      const listing = { ...listingCurrentContentFixture(), externalAccountId: '100' };
      const displayedPhotos = [...listing.photoUrls];
      const errors = await prepareListing(page, {
        title: 'Meine Schuhe',
        text: 'Sehr gut erhalten.',
        textState: 'loaded',
        price: 20.5,
        listingContent: { ...listing.content, aiPhoto: true },
        imageUrls: displayedPhotos,
      });
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      const reads: unknown[] = [],
        saves: Record<string, unknown>[] = [];
      let storedListingReads = 0;
      let providerSyncs = 0;
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (
          url.pathname.endsWith('/marketplace_account_entries') &&
          url.searchParams.get('select') === 'id,external_id,body' &&
          url.searchParams.get('id') === `eq.${entryId}`
        )
          storedListingReads++;
        if (url.pathname.endsWith('/marketplace-browser/connections/sync/start')) providerSyncs++;
      });
      let confirmPhotoRemoval!: () => void;
      await page.route('**/marketplace-browser/listings/content/read', (route) => {
        reads.push(route.request().postDataJSON());
        return route.fulfill({ json: { listing } });
      });
      await page.route('**/marketplace-browser/listings/edit/intent', (route) => {
        const request = route.request().postDataJSON() as {
          workspaceId: string;
          connectionId: string;
          entryId: string;
          requestId: string;
          intent: VintedListingEditIntent;
        };
        expect(request.requestId).toMatch(/^[a-f0-9-]{36}$/i);
        expect(JSON.stringify(request)).not.toContain('"aiPhoto":');
        const admitted = validateAccountActionPayload('listing_edit_intent', {
          entryId: request.entryId,
          intent: request.intent,
        });
        // Die Serverfixture liest und vereint innerhalb genau einer gespeicherten Kontoaktion.
        reads.push({
          workspaceId: request.workspaceId,
          connectionId: request.connectionId,
          entryId: request.entryId,
        });
        const resolved = resolveVintedListingEditIntent(
          admitted['intent'] as VintedListingEditIntent,
          listing,
        );
        saves.push({
          workspaceId: request.workspaceId,
          connectionId: request.connectionId,
          entryId: request.entryId,
          base: resolved.base,
          content: resolved.content,
          ...(resolved.photos ? { photos: resolved.photos } : {}),
        });
        if (saves.length === 2) {
          const at = new Date().toISOString();
          const action: VintedAccountAction = {
            workspaceId,
            connectionId: accountIds[0],
            id: randomUUID(),
            requestId: request.requestId,
            kind: 'listing_edit_intent',
            entryId,
            title: listing.content.title,
            state: 'running',
            version: 1,
            waitReason: null,
            errorCode: null,
            result: null,
            blockedByActionId: null,
            historyPurged: false,
            resultExpired: false,
            createdAt: at,
            updatedAt: at,
            startedAt: at,
            finishedAt: null,
          };
          putMarketplaceAction(page, action, request);
          confirmPhotoRemoval = () => {
            displayedPhotos.splice(1);
            const finishedAt = new Date().toISOString();
            putMarketplaceAction(
              page,
              {
                ...action,
                state: 'succeeded',
                version: 2,
                result: { status: 'confirmed' },
                updatedAt: finishedAt,
                finishedAt,
              },
              request,
            );
          };
          return route.fulfill({ status: 202, json: { action } });
        }
        return route.fulfill({ json: { status: saves.length === 3 ? 'conflict' : 'confirmed' } });
      });
      await page.goto('/marketplaces/vinted/listings');
      const wardrobe = page.locator('app-vinted-listings');
      // Ein Klick auf das Inserat öffnet die Bearbeiten-Maske; einen eigenen Knopf gibt es nicht.
      const editFromWardrobe = wardrobe.getByRole('link', { name: 'Inserat Meine Schuhe öffnen' });
      await expect(
        wardrobe.getByRole('button', { name: 'Meine Schuhe bearbeiten', exact: true }),
      ).toHaveCount(0);
      const detail = page.locator('app-vinted-listing-detail');
      const editorHeading = detail.getByRole('heading', {
        name: 'Inserat bearbeiten',
        exact: true,
      });
      await editFromWardrobe.click();
      await expect(editorHeading).toBeVisible();
      await detail.getByRole('button', { name: 'Zurück zum Kleiderschrank', exact: true }).click();
      await expect(page).toHaveURL('/marketplaces/vinted/listings');
      await expect(
        page.getByRole('heading', { name: 'Kleiderschrank', exact: true }),
      ).toBeVisible();

      await editFromWardrobe.click();
      await expect(editorHeading).toBeVisible();
      expect(reads).toEqual([]);
      await expect(detail.getByRole('textbox', { name: 'Titel' })).toHaveValue('Meine Schuhe');
      const sidebar = detail.locator('[sidebar]');
      const textAi = sidebar.getByRole('button', {
        name: 'Inserat mit KI optimieren',
        exact: true,
      });
      const photoAi = sidebar.getByRole('button', {
        name: 'KI-Bild erstellen & bearbeiten',
        exact: true,
      });
      const health = sidebar.getByRole('button', { name: /Inserats-Check/ });
      await expect(textAi).toBeVisible();
      await expect(photoAi).toBeVisible();
      await expect(health).toBeVisible();
      expect((await textAi.boundingBox())!.y).toBeLessThan((await photoAi.boundingBox())!.y);
      expect((await photoAi.boundingBox())!.y).toBeLessThan((await health.boundingBox())!.y);
      if (width === 390) await photoAi.tap();
      else await photoAi.click();
      const studio = detail.locator('app-vinted-photo-studio');
      await expect(studio).toBeVisible();
      await expect(studio.getByRole('tab', { name: 'KI-Hintergrund', exact: true })).toBeVisible();
      await expect(studio.getByRole('tab', { name: 'KI-Tragebild', exact: true })).toBeVisible();
      await expect(
        studio.getByRole('button', { name: 'In Mediathek speichern', exact: true }),
      ).toHaveCount(0);
      await studio.getByRole('button', { name: 'Fertig & zurück', exact: true }).click();
      await expect(photoAi).toBeFocused();
      await expect(detail.getByRole('textbox', { name: 'Titel' })).toHaveValue('Meine Schuhe');
      expect(saves).toEqual([]);

      await expect(detail.getByLabel('Verkaufspreis')).toHaveValue('20,50');
      await expect(
        detail.getByRole('button', { name: 'Kategorie Fußballschuhe', exact: true }),
      ).toBeVisible();
      for (const name of ['Marke', 'Größe', 'Zustand', 'Paketgröße'])
        await expect(detail.getByRole('combobox', { name, exact: true })).toBeVisible();
      await expect(detail.getByRole('combobox', { name: 'Material (höchstens 3)' })).toBeVisible();
      const brand = detail.getByRole('combobox', { name: 'Marke', exact: true });
      await page.route('**/functions/v1/vinted-brand-search', (route) => {
        const { keyword } = route.request().postDataJSON() as { keyword: string };
        const brands = [
          { id: 254956, name: 'Jako' },
          { id: 317425, name: 'Jako-o' },
          { id: 53, name: 'Nike' },
        ].filter((item) => item.name.toLowerCase().includes(keyword.toLowerCase()));
        return route.fulfill({ json: { brands } });
      });
      const press = (item: Locator) => (width === 390 ? item.tap() : item.click());
      await press(brand);
      await expect(detail.getByRole('option', { name: 'Jako', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(detail.getByRole('option', { name: 'Jako-o' })).toBeVisible();
      await expect(detail.getByRole('option', { name: 'Keine Marke' })).toHaveCount(0);
      await brand.press('ArrowDown');
      await brand.press('Enter');
      await expect(brand).toHaveValue('Jako-o');
      await press(detail.getByRole('button', { name: 'Marke entfernen' }));
      await expect(brand).toHaveValue('');
      await expect(brand).toBeFocused();
      await expect(detail.getByRole('option', { name: 'Keine Marke' })).toBeVisible();
      await expect(detail.getByRole('option', { name: 'Nike' })).toBeVisible();
      await press(detail.getByRole('option', { name: 'Jako', exact: true }));
      // Farben sind eine Auswahlbox wie bei der Artikel-Erstellung, keine Checkbox-Liste.
      const colors = detail.getByRole('combobox', { name: 'Farben (höchstens 2)' });
      await expect(detail.getByRole('button', { name: 'Blau entfernen' })).toBeVisible();
      await expect(detail.getByRole('checkbox')).toHaveCount(0);
      await colors.click();
      await expect(colors.locator('..')).toHaveCSS('box-shadow', /rgb\(252, 198, 1\)/);
      const blueChip = detail.getByRole('button', { name: 'Blau entfernen' }).locator('..');
      const blueOption = detail.getByRole('option', { name: 'Blau', exact: true });
      await expect(blueChip.locator('span.rounded-full')).toHaveCSS(
        'background-color',
        'rgb(62, 128, 196)',
      );
      await expect(blueOption.locator('span.rounded-full')).toHaveCSS(
        'background-color',
        'rgb(62, 128, 196)',
      );
      // Zwei Farben sind bereits gewählt; eine dritte lässt Vinted nicht zu.
      await expect(detail.getByRole('option', { name: 'Rot', exact: true })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await detail.getByRole('button', { name: 'Gelb entfernen' }).click();
      await detail.getByRole('option', { name: 'Rot', exact: true }).click();
      await expect(detail.getByRole('button', { name: 'Rot entfernen' })).toBeVisible();
      await page.keyboard.press('Escape');
      // Ausgewählte Werte heben sich in beiden Farbschemata sichtbar vom Eingabefeld ab.
      const chipContrast = await detail
        .getByRole('button', { name: 'Blau entfernen' })
        .evaluate((button) => {
          const luminance = (element: Element) => {
            const [r, g, b] = (getComputedStyle(element).backgroundColor.match(/\d+/g) ?? [])
              .slice(0, 3)
              .map((channel) => {
                const value = Number(channel) / 255;
                return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
              });
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          const chip = luminance(button.parentElement!);
          const field = luminance(button.closest('.linear-input')!);
          return (Math.max(chip, field) + 0.05) / (Math.min(chip, field) + 0.05);
        });
      expect(chipContrast).toBeGreaterThan(1.2);
      // Die Beschreibung ist ohne Scrollen im Feld vollständig sichtbar.
      const description = detail.getByRole('textbox', { name: 'Beschreibung', exact: true });
      const hiddenDescription = () =>
        description.evaluate((area) => area.scrollHeight - area.clientHeight);
      expect(await hiddenDescription()).toBeLessThanOrEqual(1);
      const shortHeight = (await description.boundingBox())!.height;
      const originalDescription = await description.inputValue();
      await description.fill(Array(25).fill('Ausführlich beschriebener Zustand.').join('\n'));
      await expect.poll(hiddenDescription).toBeLessThanOrEqual(1);
      expect((await description.boundingBox())!.height).toBeGreaterThan(shortHeight * 2);
      await description.fill(originalDescription);
      await expect.poll(async () => (await description.boundingBox())!.height).toBe(shortHeight);
      // Das zweite Foto wird Titelbild; gespeichert wird die neue Reihenfolge der vorhandenen Fotos.
      // Derselbe Bild-Baustein wie auf der Produktseite; nur das Hinzufügen entfällt.
      const photos = detail.locator('app-product-media-editor');
      await expect(photos.locator('li')).toHaveCount(2);
      await expect(photos.locator('[data-add-media]')).toHaveCount(0);
      await expect(photos.locator('[data-crop-media]')).toHaveCount(2);
      const reorderSecond = photos.getByRole('button', { name: 'Bild 2: Foto 2 verschieben' });
      await reorderSecond.focus();
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(photos.getByRole('img', { name: 'Hauptbild: Foto 1' })).toHaveAttribute(
        'src',
        /1788288107/,
      );
      // Zugeschnitten wird die bei Vinted gespeicherte Fassung des neuen Titelbilds.
      const storedPhoto = await squarePhoto(page);
      const cropReads: unknown[] = [];
      await page.route('**/marketplace-browser/listings/photo/read', (route) => {
        cropReads.push(route.request().postDataJSON());
        return route.fulfill({ contentType: 'image/jpeg', body: storedPhoto });
      });
      await photos.getByRole('button', { name: 'Foto 1 zuschneiden', exact: true }).click();
      const cropper = page.getByRole('dialog', { name: 'Bild für Vinted zuschneiden' });
      await expect(cropper).toBeVisible();
      // Das quadratische Foto wird auf das Vinted-Format 2:3 zugeschnitten.
      await cropper.getByRole('button', { name: 'Bild zuschneiden' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(photos.locator('li img').first()).toHaveAttribute('src', /^data:image\//);
      expect(cropReads).toEqual([
        {
          workspaceId,
          connectionId: accountIds[0],
          entryId,
          photoUrl: listingCurrentContentFixture().photoUrls[1],
        },
      ]);
      await page.unroute('**/marketplace-browser/listings/photo/read');
      await detail.getByRole('textbox', { name: 'Titel' }).fill('Neue Schuhe');
      await detail.getByLabel('Verkaufspreis').fill('18');
      // Nach dem Schließen des Bilddialogs startet die vorhandene Formular-Einblendung neu.
      // Kontraste am vollständig eingeblendeten Formular messen, ohne die Animation abzuschalten.
      await expect(detail.locator('app-entry-page-layout > div')).toHaveCSS('opacity', '1');
      await page.evaluate(axe.source);
      const violations = await page.evaluate(async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('app-vinted-listing-detail')!,
          )
        ).violations.map((violation) => ({
          id: violation.id,
          nodes: violation.nodes.map((node) => ({
            target: node.target,
            summary: node.failureSummary,
          })),
        })),
      );
      expect(violations).toEqual([]);
      await screenshot(page, `vinted-listing-edit-${width}`);
      const save = detail.getByRole('button', { name: 'Speichern', exact: true });
      expect(reads).toEqual([]);
      await save.click();
      // Die Bearbeitung schließt sofort; gespeichert wird als Aktion in der Übersicht.
      await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
      await expect(page.locator('app-toast-container')).toContainText(
        'Inserat erfolgreich aktualisiert',
      );
      expect(reads).toEqual([{ workspaceId, connectionId: accountIds[0], entryId }]);
      const base = listingCurrentContentFixture().content;
      expect(saves).toHaveLength(1);
      expect(saves[0]).toEqual({
        workspaceId,
        connectionId: accountIds[0],
        entryId,
        base,
        content: {
          ...base,
          title: 'Neue Schuhe',
          priceCents: 1800,
          colorIds: [1, 3],
          colorLabels: ['Blau', 'Rot'],
        },
        photos: {
          base: listingCurrentContentFixture().photoUrls,
          desired: [...listingCurrentContentFixture().photoUrls].reverse(),
          crops: {
            [listingCurrentContentFixture().photoUrls[1]!]: {
              x: expect.any(Number),
              y: expect.any(Number),
              width: expect.closeTo(2 / 3, 1),
              height: expect.closeTo(1, 1),
              rotation: 0,
            },
          },
        },
      });
      await page.goto(detailPath);
      await photos.getByRole('button', { name: 'Foto 2 entfernen', exact: true }).click();
      await expect(photos.locator('li')).toHaveCount(1);
      await save.click();
      await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
      const spinner = page.locator('[data-action-overview-spinner]');
      await expect(spinner).toBeVisible();
      await expect.poll(() => saves.length).toBe(2);
      expect(saves[1]).toEqual({
        workspaceId,
        connectionId: accountIds[0],
        entryId,
        base,
        content: base,
        photos: { base: listing.photoUrls, desired: listing.photoUrls.slice(0, 1) },
      });
      const previousStoredListingReads = storedListingReads;
      confirmPhotoRemoval();
      await expect.poll(() => storedListingReads).toBeGreaterThan(previousStoredListingReads);
      await expect(spinner).toHaveCount(0);
      await expect(page.locator('[data-action-overview-error]')).toHaveCount(0);
      // Ein Konflikt erscheint in der Aktionsübersicht; die Bearbeitung ist dann schon geschlossen.
      await wardrobe.getByRole('link', { name: /Inserat Meine Schuhe öffnen/ }).click();
      await expect(photos.locator('li')).toHaveCount(1);
      await detail.getByRole('textbox', { name: 'Titel' }).fill('Andere Schuhe');
      await detail.getByRole('button', { name: 'Speichern', exact: true }).click();
      await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
      await expect(page.locator('[data-action-overview-error]')).toBeVisible();
      await page.locator('[data-action-overview-trigger]').click();
      await expect(page.locator('#header-action-overview')).toContainText(
        'inzwischen bei Vinted geändert',
      );
      expect(saves).toHaveLength(3);
      expect(providerSyncs).toBe(0);
      await checkPage(page, errors);
    });
  });
}

for (const width of [390, 1440])
  for (const theme of ['light', 'dark'] as const)
    test.describe(`Relist-Editor ${width} ${theme}`, () => {
      test.use({ hasTouch: width === 390 });
      test.use({ hasTouch: width < 1024 });
      test(`Relisten und Vorlage bewahren Originale und übernehmen vollständige Daten bei ${width}px ${theme} @marketplace-preview`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        const errors = await prepareListing(page, {
          title: 'Meine Schuhe',
          text: 'Sehr gut erhalten.',
          textState: 'loaded',
          imageUrls: ['https://images1.vinted.net/tc/relistTest/f800/1788288106.jpg'],
          price: null,
        });
        await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
        const original = Buffer.from(
          await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 200;
            const context = canvas.getContext('2d')!;
            context.fillStyle = '#b6d5e8';
            context.fillRect(0, 0, 160, 200);
            return canvas.toDataURL('image/jpeg').split(',')[1];
          }),
          'base64',
        );
        const metadata = Buffer.from('Exif\0\0Flipbase-Metadaten-Test', 'utf8');
        const segment = Buffer.alloc(metadata.length + 4);
        segment[0] = 255;
        segment[1] = 225;
        segment.writeUInt16BE(metadata.length + 2, 2);
        metadata.copy(segment, 4);
        const photo = Buffer.concat([original.subarray(0, 2), segment, original.subarray(2)]);
        const listing = {
          ...listingCurrentContentFixture(),
          externalAccountId: '100',
          photoUrls: ['https://images1.vinted.net/tc/relistTest/f800/1788288106.jpg'],
        };
        let providerReads = 0;
        let originalPhotoReads = 0;
        // Die volle Maske übernimmt die gespeicherte Lesekopie und fragt Vinted nicht erneut.
        await page.route('**/marketplace-browser/listings/content/read', (route) => {
          providerReads++;
          return route.fulfill({ json: { listing } });
        });
        await page.route('https://images1.vinted.net/tc/relistTest/f800/1788288106.jpg', (route) =>
          route.fulfill({
            contentType: 'image/jpeg',
            body: photo,
          }),
        );
        await page.route('**/marketplace-browser/listings/photo/read', (route) => {
          originalPhotoReads++;
          expect(route.request().postDataJSON()).toEqual({
            workspaceId,
            connectionId: accountIds[0],
            entryId,
            photoUrl: listing.photoUrls[0],
          });
          return route.fulfill({ contentType: 'image/jpeg', body: photo });
        });
        await page.route('**/rest/v1/vinted_selling_category_snapshots*', (route) =>
          route.fulfill({ status: 503, json: { message: 'Keine Baumkopie für dieses Konto' } }),
        );
        await page.route('**/rest/v1/vinted_listing_categories?*', (route) =>
          route.fulfill({
            json: [
              {
                id: 2738,
                parent_id: null,
                title: 'Fußballschuhe',
                path: 'Fußballschuhe',
                tree_observed_at: '2026-11-04T12:00:00Z',
              },
            ],
          }),
        );
        await page.goto('/marketplaces/vinted/listings');
        const wardrobe = page.locator('app-vinted-listings');
        if (width < 640) {
          // Auf dem Handy liegen die Kachelaktionen gesammelt im Aktionsfenster.
          await wardrobe
            .getByRole('button', { name: 'Aktionen für Meine Schuhe', exact: true })
            .click();
          const sheet = page.getByRole('dialog', { name: 'Meine Schuhe', exact: true });
          await expect(
            sheet.getByRole('button', { name: 'Preis ändern', exact: true }),
          ).toBeDisabled();
          await screenshot(page, `vinted-wardrobe-actions-sheet-${width}-${theme}`);
          await page.keyboard.press('Escape');
          await expect(sheet).toHaveCount(0);
        } else {
          await expect(
            wardrobe.getByRole('button', { name: 'Preis für Meine Schuhe ändern', exact: true }),
          ).toBeDisabled();
        }
        const gridActionsBefore = await wardrobe
          .locator('[data-listing-actions]')
          .evaluate((bar) => {
            const card = bar.closest('article')!.getBoundingClientRect();
            const bounds = bar.getBoundingClientRect();
            return { height: bounds.height, offset: bounds.y - card.y, cardHeight: card.height };
          });
        if (width === 1440) {
          await wardrobe
            .getByRole('button', { name: 'Preis für Meine Schuhe ändern', exact: true })
            .hover();
          await screenshot(
            page,
            `vinted-wardrobe-card-${width}-${theme}`,
            wardrobe.locator('article').first(),
          );
        }
        await screenshot(page, `vinted-wardrobe-grid-${width}-${theme}`, wardrobe);
        await wardrobe.getByRole('button', { name: 'Listenansicht', exact: true }).click();
        const sourceActions = wardrobe.locator('[data-listing-row] td').last();
        await expect(sourceActions.getByRole('button')).toHaveCount(1);
        const listActionsBefore = await sourceActions
          .locator('[data-listing-actions]')
          .boundingBox();
        const listRowBefore = await wardrobe.locator('[data-listing-row]').boundingBox();
        const actionBounds = await sourceActions.boundingBox();
        for (const button of await sourceActions.getByRole('button').all()) {
          const bounds = await button.boundingBox();
          expect(bounds!.x).toBeGreaterThanOrEqual(actionBounds!.x);
          expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(
            actionBounds!.x + actionBounds!.width,
          );
        }
        const listMenuTrigger = sourceActions.getByRole('button', {
          name: 'Aktionen für Meine Schuhe',
          exact: true,
        });
        await listMenuTrigger.click();
        // Das Menü öffnet direkt unter seinem Knopf und bleibt im Bildschirm.
        const triggerBox = (await listMenuTrigger.boundingBox())!;
        const listMenuBox = () =>
          wardrobe.getByRole('dialog', { name: 'Aktionen für Meine Schuhe' }).boundingBox();
        await expect
          .poll(async () => (await listMenuBox())!.y)
          .toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
        const openedMenu = (await listMenuBox())!;
        expect(openedMenu.x + openedMenu.width).toBeLessThanOrEqual(
          triggerBox.x + triggerBox.width + 1,
        );
        await screenshot(page, `vinted-wardrobe-actions-${width}-${theme}`);
        await wardrobe
          .getByRole('dialog', { name: 'Aktionen für Meine Schuhe' })
          .getByRole('button', { name: 'Neu einstellen', exact: true })
          .click();
        const editor = page.locator('app-vinted-listing-editor');
        const aiPhoto = editor.getByRole('checkbox', {
          name: 'Meine Fotos wurden mit KI erstellt oder verändert',
        });
        const readsBeforeTemplate = { providerReads, originalPhotoReads };
        // „Neu einstellen“ öffnet immer die volle Inseratmaske mit dem Artikel als Vorlage.
        await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings\/new\?.*templateListingId=/);
        await expect(
          editor.getByRole('heading', { name: 'Inserat neu einstellen', exact: true }),
        ).toBeVisible();
        await expect(
          editor.getByRole('combobox', { name: 'Wartezeit nach dem Löschen', exact: true }),
        ).toBeVisible();
        await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
          'Meine Schuhe',
        );
        await expect(
          editor.getByRole('textbox', { name: 'Beschreibung', exact: true }),
        ).toHaveValue('Sehr gut erhalten.');
        await expect(aiPhoto).toHaveAttribute('aria-checked', 'false');
        await expect(editor.locator('app-product-media-editor img').first()).toHaveJSProperty(
          'naturalHeight',
          200,
        );
        await expect(
          editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }),
        ).toBeVisible();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect({ providerReads, originalPhotoReads }).toEqual(readsBeforeTemplate);
        await editor.getByRole('button', { name: /^Kategorie (?!entfernen)/ }).click();
        await expect(
          page.getByRole('option', { name: 'Fußballschuhe', exact: true }),
        ).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.evaluate(axe.source);
        expect(
          (
            await page.evaluate(() =>
              (window as unknown as { axe: typeof axe }).axe.run('app-vinted-listing-editor'),
            )
          ).violations,
        ).toEqual([]);
        await screenshot(page, `vinted-template-${width}-${theme}`, editor);
        await editor.getByRole('button', { name: 'Zum Kleiderschrank', exact: true }).click();
        await page.getByRole('button', { name: 'Entwurf verwerfen', exact: true }).click();
        await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
        // „Entwurf aus Inserat erstellen“ öffnet dieselbe Maske, ohne das bisherige zu ersetzen.
        await runListingAction(page, 'Meine Schuhe', {
          name: 'Entwurf aus Meine Schuhe erstellen',
          label: 'Entwurf aus Inserat erstellen',
        });
        await expect(
          editor.getByRole('heading', { name: 'Entwurf aus Inserat erstellen', exact: true }),
        ).toBeVisible();
        await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
          'Meine Schuhe',
        );
        await expect(
          editor.getByRole('combobox', { name: 'Wartezeit nach dem Löschen', exact: true }),
        ).toHaveCount(0);
        await screenshot(page, `vinted-draft-from-listing-${width}-${theme}`, editor);
        await editor.getByRole('button', { name: 'Zum Kleiderschrank', exact: true }).click();
        await page.getByRole('button', { name: 'Entwurf verwerfen', exact: true }).click();
        await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
        const originalSource = {
          id: '40',
          workspaceId,
          connectionId: accountIds[0],
          revision: 1,
          content: listing.content,
          images: [
            {
              id: '41',
              storagePath: `${workspaceId}/40/25000000-0000-4000-8000-000000000041.jpg`,
              fileName: 'camera-original.jpg',
              mimeType: 'image/jpeg',
              byteSize: photo.length,
            },
          ],
          inventoryItemId: null,
          createdAt: '2026-11-02T00:00:00Z',
          updatedAt: '2026-11-02T00:00:00Z',
        };
        await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
          route.fulfill({
            json: {
              items: route.request().postDataJSON().p_external_ids.includes('98765')
                ? [{ externalId: '98765', draft: originalSource }]
                : [],
            },
          }),
        );
        await page.route('**/storage/v1/**', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                json: (route.request().postDataJSON().paths as string[]).map((path) => ({
                  path,
                  signedURL: `/object/sign/marketplace-listing-media/${path}?token=original`,
                  error: null,
                })),
              })
            : route.fulfill({ contentType: 'image/jpeg', body: photo }),
        );
        // Vinted liefert inzwischen eine bearbeitete Ausgabe; Flipbase muss die private Quelle laden.
        await page.route('https://images1.vinted.net/tc/relistTest/f800/1788288106.jpg', (route) =>
          route.fulfill({
            contentType: 'image/jpeg',
            body: original,
          }),
        );
        // Der reguläre Flipbase-Abgleich legt Originaladressen und vollständige Details lokal ab.
        await page.reload();
        const readsBeforeCachedRelist = providerReads;
        await runListingAction(page, 'Meine Schuhe', relistAction('Meine Schuhe'));
        await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
          'Meine Schuhe',
        );
        expect(providerReads).toBe(readsBeforeCachedRelist);
        // Die Maske beginnt mit dem privaten Original statt der von Vinted bearbeiteten Ausgabe.
        const templatePhoto = editor.locator('app-product-media-editor img').first();
        await expect(templatePhoto).toHaveAttribute(
          'src',
          /storage\/v1\/object\/sign\/marketplace-listing-media\//,
        );
        await expect(templatePhoto).toHaveJSProperty('naturalHeight', 200);
        await editor.getByRole('button', { name: 'Zum Kleiderschrank', exact: true }).click();
        await page.getByRole('button', { name: 'Entwurf verwerfen', exact: true }).click();
        await expect(editor).toHaveCount(0);
        const createdAt = new Date().toISOString();
        let plannedDraft = {
          id: '20',
          workspaceId,
          connectionId: accountIds[0],
          relistExternalId: '98765',
          revision: 1,
          content: { ...listing.content, aiPhoto: false },
          photoOptions: { resize: null, crops: {}, filter: 'darker', border: 'small' },
          images: [
            {
              id: '21',
              storagePath: `${workspaceId}/20/25000000-0000-4000-8000-000000000041.jpg`,
              fileName: 'foto.jpg',
              mimeType: 'image/jpeg',
              byteSize: photo.length,
            },
          ],
          inventoryItemId: null,
          createdAt,
          updatedAt: createdAt,
        };
        let plannedJob = {
          id: '30',
          workspaceId,
          connectionId: accountIds[0],
          draftId: '20',
          draftRevision: 1,
          relistExternalId: '98765',
          relistDeletedAt: createdAt,
          relistDelaySeconds: 0,
          itemTitle: listing.content.title,
          externalAccountId: '100',
          executionMode: 'cloud',
          action: 'publish',
          state: 'queued',
          version: 1,
          scheduledAt: new Date(Date.now() + 300000).toISOString(),
          timeZone: 'Europe/Berlin',
          latePolicy: 'pause_after_30_minutes',
          errorCode: null as string | null,
          externalId: null as string | null,
          providerState: null as 'active' | 'processing' | null,
          verifiedAt: null as string | null,
          createdAt,
          updatedAt: createdAt,
          replacesJobId: null as string | null,
        };
        const edits: boolean[] = [];
        const enqueues: Record<string, unknown>[] = [];
        let acceptedDraft = plannedDraft;
        let planVisible = true;
        await page.route('**/rest/v1/rpc/marketplace_read_relisting_plans', (route) =>
          route.fulfill({
            json: { items: planVisible ? [{ job: plannedJob, draft: acceptedDraft }] : [] },
          }),
        );
        await page.route('**/rest/v1/rpc/marketplace_read_listing_jobs', (route) =>
          route.fulfill({ json: { items: [plannedJob] } }),
        );
        await page.route('**/rest/v1/rpc/marketplace_read_listing_draft', (route) =>
          route.fulfill({ json: plannedDraft }),
        );
        await page.route('**/rest/v1/rpc/marketplace_save_listing_draft', (route) => {
          const body = route.request().postDataJSON();
          plannedDraft = {
            ...plannedDraft,
            content: body.p_content,
            revision: plannedDraft.revision + 1,
          };
          return route.fulfill({ json: plannedDraft });
        });
        await page.route('**/rest/v1/rpc/marketplace_set_listing_photo_options', (route) => {
          plannedDraft = {
            ...plannedDraft,
            photoOptions: route.request().postDataJSON().p_options,
            revision: plannedDraft.revision + 1,
          };
          return route.fulfill({ json: plannedDraft });
        });
        await page.route('**/rest/v1/rpc/marketplace_edit_relisting_plan', (route) => {
          const body = route.request().postDataJSON();
          edits.push(body.p_editing);
          plannedJob = {
            ...plannedJob,
            state: body.p_editing ? 'paused' : 'queued',
            errorCode: body.p_editing ? 'editing' : null,
            version: plannedJob.version + 1,
          };
          return route.fulfill({ json: plannedJob });
        });
        await page.route('**/rest/v1/rpc/marketplace_enqueue_relisting', (route) => {
          const body = route.request().postDataJSON();
          enqueues.push(body);
          acceptedDraft = plannedDraft;
          plannedJob = {
            ...plannedJob,
            id: '31',
            state: 'queued',
            errorCode: null,
            draftRevision: plannedDraft.revision,
            itemTitle: plannedDraft.content.title,
            scheduledAt: body.p_scheduled_at,
            timeZone: body.p_time_zone,
            version: 1,
            replacesJobId: '30',
          };
          return route.fulfill({ json: plannedJob });
        });
        await page.route('**/rest/v1/rpc/marketplace_read_listing_permission', (route) =>
          route.fulfill({
            json: { allowed: true, authorizationVersion: 1, executionMode: 'cloud' },
          }),
        );
        await page.route('**/functions/v1/vinted-brand-search', (route) =>
          route.fulfill({ json: { brands: [{ id: 254956, name: 'Jako' }] } }),
        );
        await page.route('**/marketplace-browser/healthz', (route) =>
          route.fulfill({
            json: {
              ok: true,
              readOnly: false,
              apiVersion: 2,
              accountActionsEnabled: true,
              listingPublishingEnabled: true,
            },
          }),
        );
        await page.route('**/storage/v1/**', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                json: (route.request().postDataJSON().paths as string[]).map((path) => ({
                  path,
                  signedURL: `/object/sign/marketplace-listing-media/${path}?token=fixture`,
                  error: null,
                })),
              })
            : route.fulfill({ contentType: 'image/jpeg', body: photo }),
        );
        await page.clock.install();
        const importedResponse = page.waitForResponse(
          (response) =>
            response.url().endsWith('/rpc/marketplace_read_snapshot') &&
            response.request().postDataJSON()?.p_connection_id === accountIds[0],
        );
        await page.goto('/marketplaces/vinted/listings');
        const imported = await (await importedResponse).json();
        const plan = wardrobe
          .locator('[data-relisting-plan]')
          .filter({ hasText: /Meine Schuhe|Neu geprüfte Schuhe/ });
        await expect(plan).toContainText('Wird in 5 Minuten relistet');
        // Auf dem Handy bündelt ein einzelner Knopf alle Kachelaktionen.
        await expect(plan.getByRole('button')).toHaveCount(width < 640 ? 1 : 3);
        const planImageBox = await plan.locator('app-product-thumbnail').boundingBox();
        const planStatusBox = await plan.getByRole('status').boundingBox();
        expect(planImageBox).not.toBeNull();
        expect(planStatusBox).not.toBeNull();
        if (!planImageBox || !planStatusBox) throw new Error('Das Relist-Badge fehlt.');
        expect(
          Math.abs(
            planStatusBox.x + planStatusBox.width / 2 - planImageBox.x - planImageBox.width / 2,
          ),
        ).toBeLessThan(2);
        expect(
          Math.abs(
            planStatusBox.y + planStatusBox.height / 2 - planImageBox.y - planImageBox.height / 2,
          ),
        ).toBeLessThan(2);
        await expect(plan.getByRole('status')).toHaveCSS('text-align', 'center');
        const plannedGridActions = await plan.locator('[data-listing-actions]').evaluate((bar) => {
          const card = bar.closest('article')!.getBoundingClientRect();
          const bounds = bar.getBoundingClientRect();
          return { height: bounds.height, offset: bounds.y - card.y, cardHeight: card.height };
        });
        expect(plannedGridActions).toEqual(gridActionsBefore);
        await expect(plan.locator('app-loading-indicator')).toHaveCount(0);
        await screenshot(page, `vinted-relist-countdown-${width}-${theme}`, wardrobe);
        await page.clock.fastForward(180000);
        await expect(plan).toContainText('Wird in 2 Minuten relistet');
        await page.clock.fastForward(61_000);
        const timer = plan.getByRole('timer');
        await expect(timer).toHaveText(/Relist in \d+ s/);
        const readSeconds = async () => Number((await timer.textContent())?.match(/\d+/)?.[0]);
        const initialSeconds = await readSeconds();
        expect(initialSeconds).toBeGreaterThan(1);
        expect(initialSeconds).toBeLessThan(60);
        await expect.poll(readSeconds, { timeout: 3000 }).toBeLessThan(initialSeconds);
        await page.clock.fastForward(58_000);
        await expect(plan).toContainText('Wartet auf den Start');
        await expect(plan.locator('app-loading-indicator')).toHaveCount(0);
        plannedJob = { ...plannedJob, state: 'writing' };
        await page.clock.fastForward(5000);
        await expect(plan).toContainText('Wird inseriert');
        await expect(plan.locator('app-loading-indicator')).toBeVisible();
        if (width >= 640)
          for (const button of await plan.getByRole('button').all())
            await expect(button).toBeDisabled();
        expect((await plan.locator('[data-listing-actions]').boundingBox())!.height).toBe(
          gridActionsBefore.height,
        );
        await screenshot(page, `vinted-relist-running-${width}-${theme}`, wardrobe);
        plannedJob = {
          ...plannedJob,
          state: 'queued',
          scheduledAt: new Date((await page.evaluate(() => Date.now())) + 300000).toISOString(),
        };
        await page.clock.fastForward(5000);
        await expect(plan).toContainText('Wird in 5 Minuten relistet');
        await expect(
          wardrobe.getByRole('heading', {
            name: 'Noch keine Artikel im Kleiderschrank',
            exact: true,
          }),
        ).toHaveCount(0);
        await expect(
          wardrobe.getByRole('button', { name: 'Meine Schuhe neu einstellen', exact: true }),
        ).toHaveCount(0);
        await wardrobe.getByRole('button', { name: 'Listenansicht', exact: true }).click();
        await expect(plan).toContainText('Wird in 5 Minuten relistet');
        await expect(wardrobe.locator('app-vinted-listings-table')).toBeVisible();
        await expect(plan.locator('[data-listing-actions]')).toBeVisible();
        expect((await plan.locator('[data-listing-actions]').boundingBox())!.height).toBe(
          listActionsBefore!.height,
        );
        expect((await plan.boundingBox())!.height).toBe(listRowBefore!.height);
        await test.info().attach('relist-action-layout', {
          contentType: 'application/json',
          body: JSON.stringify({
            width,
            theme,
            gridBefore: gridActionsBefore,
            gridPlanned: plannedGridActions,
            listActionHeightBefore: listActionsBefore!.height,
            listActionHeightPlanned: (await plan.locator('[data-listing-actions]').boundingBox())!
              .height,
            listRowHeightBefore: listRowBefore!.height,
            listRowHeightPlanned: (await plan.boundingBox())!.height,
          }),
        });
        await expect(
          wardrobe.getByRole('heading', {
            name: 'Noch keine Artikel im Kleiderschrank',
            exact: true,
          }),
        ).toHaveCount(0);
        // In der Liste liegt „Planung bearbeiten“ im Drei-Punkte-Menü der Planungszeile.
        const editPlanFromList = async () => {
          await wardrobe.getByRole('button', { name: 'Listenansicht', exact: true }).click();
          await plan
            .getByRole('button', { name: `Aktionen für ${listing.content.title}`, exact: true })
            .click();
          await plan
            .getByRole('dialog', { name: `Aktionen für ${listing.content.title}` })
            .getByRole('button', { name: 'Planung bearbeiten', exact: true })
            .click();
        };
        await editPlanFromList();
        await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings\/relist-plan\/30/);
        await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
          listing.content.title,
        );
        await editor.getByRole('button', { name: 'Zum Kleiderschrank', exact: true }).click();
        await expect(editor).toHaveCount(0);
        expect(edits).toEqual([true, false]);
        await editPlanFromList();
        await editor
          .getByRole('textbox', { name: 'Titel', exact: true })
          .fill('Neu geprüfte Schuhe');
        await editor
          .getByRole('button', { name: 'KI-Bild erstellen & bearbeiten', exact: true })
          .click();
        await editor.getByRole('tab', { name: 'Optik', exact: true }).click();
        await expect(editor.getByRole('combobox', { name: 'Filter', exact: true })).toContainText(
          'Dunkler',
        );
        await expect(
          editor.getByRole('combobox', { name: 'Weißer Rahmen', exact: true }),
        ).toContainText('Klein');
        await editor.getByRole('combobox', { name: 'Filter', exact: true }).click();
        await page.getByRole('option', { name: 'Weicher', exact: true }).click();
        await editor.getByRole('combobox', { name: 'Weißer Rahmen', exact: true }).click();
        await page.getByRole('option', { name: 'Groß', exact: true }).click();
        await editor.getByRole('button', { name: 'Fertig & zurück', exact: true }).click();
        await expect(aiPhoto).toHaveAttribute('aria-checked', 'false');
        await aiPhoto.click();
        await editor.getByRole('button', { name: 'Änderungen speichern', exact: true }).click();
        await expect(editor).toHaveCount(0);
        expect(plannedDraft.content.priceCents).toBe(listing.content.priceCents);
        expect(plannedDraft.content.title).toBe('Neu geprüfte Schuhe');
        expect(plannedDraft.photoOptions).toMatchObject({ filter: 'soft', border: 'large' });
        expect(enqueues).toHaveLength(1);
        expect(enqueues[0]).toMatchObject({
          p_draft_id: '20',
          p_replaces_job_id: '30',
          p_ai_photo: true,
          p_delay_seconds: 0,
          p_time_zone: await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
        });
        await screenshot(page, `vinted-relist-planned-${width}-${theme}`, wardrobe);
        await checkPage(page, errors);
        plannedJob = {
          ...plannedJob,
          state: 'confirmed',
          externalId: '45678',
          providerState: 'active',
          verifiedAt: new Date().toISOString(),
        };
        await expect(plan).toContainText('Veröffentlicht', { timeout: 15000 });
        await expect(
          wardrobe.getByRole('button', { name: 'Meine Schuhe neu einstellen', exact: true }),
        ).toHaveCount(0);
        let releaseImport!: () => void;
        const importReady = new Promise<void>((resolve) => {
          releaseImport = resolve;
        });
        await page.route('**/rest/v1/rpc/marketplace_read_snapshot', async (route) => {
          await importReady;
          return route.fulfill({
            json: {
              ...imported,
              publications: {
                items: [
                  {
                    ...imported.publications.items[0],
                    id: 'publication-new',
                    externalId: '45678',
                    title: 'Neu veröffentlicht',
                    price: 25.9,
                  },
                ],
                total: 1,
                nextCursor: null,
              },
            },
          });
        });
        const pendingImport = page.waitForRequest(
          (request) =>
            request.url().endsWith('/rpc/marketplace_read_snapshot') &&
            request.postDataJSON()?.p_connection_id === accountIds[0],
        );
        planVisible = false;
        await pendingImport;
        await expect(plan).toContainText('Veröffentlicht');
        await expect(
          wardrobe.getByRole('button', { name: 'Meine Schuhe neu einstellen', exact: true }),
        ).toHaveCount(0);
        releaseImport();
        await expect(
          wardrobe.getByRole('button', { name: 'Aktionen für Neu veröffentlicht', exact: true }),
        ).toBeVisible();
        await expect(plan).toHaveCount(0);
        await checkPage(page, errors);
      });
    });

for (const width of [390, 1440])
  for (const theme of ['light', 'dark'] as const) {
    test(`Inserat löschen wahrt Bestätigung und zeigt den Fortschritt bei ${width}px ${theme} @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const errors = await prepareListing(page, {
        title: 'Meine Schuhe',
        text: 'Sehr gut erhalten.',
        textState: 'loaded',
      });
      await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
      let calls = 0;
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route('**/marketplace-browser/listings/delete', async (route) => {
        calls++;
        expect(route.request().postDataJSON()).toEqual({
          requestId: expect.any(String),
          workspaceId,
          connectionId: accountIds[0],
          entryId,
        });
        if (calls === 1)
          return route.fulfill({
            status: 202,
            json: {
              action: browserStartFailure(
                page,
                'listing_delete',
                route.request().postDataJSON() as Record<string, unknown>,
                'Meine Schuhe',
              ),
            },
          });
        await gate;
        return route.fulfill({ json: { status: 'confirmed' } });
      });
      await page.goto('/marketplaces/vinted/listings');
      const wardrobe = page.locator('app-vinted-listings');
      await expect(wardrobe.locator('app-listing-transfer-action')).toHaveCount(0);
      const deleteAction = { name: 'Meine Schuhe löschen', label: 'Inserat löschen' };
      // Auf dem Handy steht statt der Symbolleiste nur der Aktionen-Knopf in der Kachel.
      const remove = wardrobe.getByRole('button', {
        name: width < 640 ? 'Aktionen für Meine Schuhe' : deleteAction.name,
        exact: true,
      });
      await runListingAction(page, 'Meine Schuhe', deleteAction);
      const dialog = page.getByRole('dialog', { name: 'Inserat löschen?', exact: true });
      await screenshot(page, `vinted-delete-confirm-${width}-${theme}`, dialog);
      await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      expect(calls).toBe(0);
      await runListingAction(page, 'Meine Schuhe', deleteAction);
      await dialog.getByRole('button', { name: 'Löschen', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(remove).toBeVisible();
      await expect.poll(() => calls).toBe(1);
      const overview = page.locator('app-vinted-action-overview-menu');
      await expect(overview.getByRole('button', { name: /Laufende Aktionen/ })).toBeVisible();
      await expect(overview.locator('[data-action-overview-error]')).toHaveCount(1);
      await overview.getByRole('button', { name: /Laufende Aktionen/ }).click();
      const failed = page
        .locator('[data-account-action-state="failed"]')
        .filter({ hasText: 'Meine Schuhe' });
      await expect(failed).toContainText('Inserat löschen');
      await expect(failed).toContainText('Der Cloud-Browser konnte nicht gestartet werden.');
      await page.keyboard.press('Escape');
      await runListingAction(page, 'Meine Schuhe', deleteAction);
      await dialog.getByRole('button', { name: 'Löschen', exact: true }).click();
      await expect(
        wardrobe.getByRole('status').filter({ hasText: 'Inserat wird gelöscht' }),
      ).toBeVisible();
      await screenshot(page, `vinted-delete-running-${width}-${theme}`, wardrobe);
      finish();
      await expect(remove).toHaveCount(0);
      expect(calls).toBe(2);
      await checkPage(page, errors);
    });
  }

for (const [width, theme] of [
  [320, 'dark'],
  [390, 'light'],
  [834, 'dark'],
  [1280, 'light'],
  [1440, 'light'],
] as const) {
  test.describe(`KI-Hintergrund ${width}px ${theme}`, () => {
    test.use({ hasTouch: width < 1024 });
    test('Relist-Fotos erkennen den Artikel automatisch und behalten Ausschnitt und Originalpixel @marketplace-preview', async ({
      page,
    }) => {
      const distortedCutout = width === 1280;
      const title = distortedCutout ? 'Stoff mit zwei Fotos' : 'Schuhe mit zwei Fotos';
      const photoUrls = [
        'https://images1.vinted.net/tc/ki-relist/cover.png',
        'https://images1.vinted.net/tc/ki-relist/detail.png',
      ];
      const retriesRecognition = width === 320;
      let failRecognition = retriesRecognition;
      const photoIndex = width <= 390 ? 1 : 0;
      const checkNativeBackground = width === 1440 || distortedCutout;
      const [photoWidth, photoHeight] = checkNativeBackground
        ? [1024, 1280]
        : photoIndex === 0
          ? [400, 500]
          : [480, 320];
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await prepareListing(page, {
        title,
        text: 'Zwei Fotos',
        textState: 'loaded',
        imageUrls: photoUrls,
      });
      await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
      const fixtures = await page.evaluate(
        ({ photoWidth, photoHeight, checkNativeBackground, distortedCutout }) => {
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d')!;
          const encode = (image = canvas) => image.toDataURL('image/png').split(',')[1];
          const product = document.createElement('canvas');
          product.width = photoWidth;
          product.height = photoHeight;
          const productContext = product.getContext('2d')!;
          productContext.translate(photoWidth * 0.25, photoHeight * 0.25);
          productContext.scale(photoWidth * 0.5, photoHeight * 0.5);
          productContext.fillStyle = '#b3412c';
          productContext.fillRect(0, 0, 1, 1);
          // Asymmetrische Artikeldetails erlauben der produktiven Bildregistrierung
          // eine eindeutige Zuordnung. Die Mitte bleibt für den Pixelfarbvergleich frei.
          for (const [x, y, w, h, color] of [
            [0.05, 0.06, 0.13, 0.11, '#fce589'],
            [0.33, 0.09, 0.08, 0.21, '#263857'],
            [0.52, 0.14, 0.14, 0.08, '#358075'],
            [0.79, 0.08, 0.13, 0.15, '#feedd4'],
            [0.12, 0.27, 0.09, 0.11, '#313a29'],
            [0.06, 0.49, 0.14, 0.23, '#dbf6ff'],
            [0.25, 0.58, 0.08, 0.11, '#ffd135'],
            [0.66, 0.31, 0.19, 0.1, '#382169'],
            [0.76, 0.49, 0.12, 0.12, '#c4dcf4'],
            [0.47, 0.7, 0.13, 0.12, '#e39de5'],
            [0.16, 0.83, 0.15, 0.11, '#303b29'],
            [0.68, 0.78, 0.23, 0.15, '#fee7a2'],
          ] as const) {
            productContext.fillStyle = color;
            productContext.fillRect(x, y, w, h);
          }
          if (distortedCutout) {
            // Verteilte, unterscheidbare Stiche belegen die Zuordnung zwischen Szene und Original.
            const threadColors = ['#564b91', '#375b6c', '#93786e', '#6c4637'];
            for (let row = 0; row < 4; row++) {
              for (let col = 0; col < 4; col++) {
                const x = 0.09 + col * 0.23 + 0.013 * (row % 2);
                const y = 0.11 + row * 0.225 + 0.015 * (col % 2);
                productContext.fillStyle = threadColors[(row * 3 + col) % threadColors.length]!;
                productContext.fillRect(x, y, 0.028 + row * 0.004, 0.015 + col * 0.003);
                productContext.fillRect(x, y, 0.009, 0.04 + col * 0.003);
              }
            }
          }
          productContext.beginPath();
          productContext.moveTo(0.4, 0.95);
          productContext.lineTo(0.45, 0.87);
          productContext.lineTo(0.55, 0.94);
          productContext.fillStyle = '#59bd98';
          productContext.fill();
          // Die abgedunkelten Vorsprünge des Originals schließen an diesen Materialstreifen an.
          productContext.fillStyle = '#27806b';
          productContext.fillRect(0.46, 0.95, 0.38, 0.05);
          productContext.fillStyle = '#b4aa71';
          productContext.fillRect(0.46, 0.988, 0.38, 0.012);

          function drawProjections(xPositions: number[], color: string): void {
            if (distortedCutout) return;
            context.fillStyle = color;
            // Am Titelbild ragt dieser flache Vorsprung nur drei Originalpixel unter der Sohle hervor.
            context.fillRect(0.645, 0.746, 0.021, 0.01);
            for (const x of xPositions) {
              context.beginPath();
              context.moveTo(x, 0.745);
              context.lineTo(x + 0.019, 0.745);
              context.lineTo(x + 0.014, 0.77);
              context.lineTo(x + 0.004, 0.772);
              context.closePath();
              context.fill();
            }
          }
          canvas.width = photoWidth;
          canvas.height = photoHeight;
          context.fillStyle = '#324560';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.save();
          context.scale(photoWidth, photoHeight);
          const originalShadow = context.createLinearGradient(0, 0.75, 0, 0.795);
          originalShadow.addColorStop(0, '#071608');
          originalShadow.addColorStop(1, '#434940');
          context.fillStyle = originalShadow;
          context.fillRect(0.49, 0.74, 0.2, 0.055);
          drawProjections([0.52, 0.6], '#053109');
          context.restore();
          context.drawImage(product, 0, 0);
          const original = encode();
          canvas.width = photoHeight;
          canvas.height = photoWidth;
          context.fillStyle = '#bf5a10';
          context.fillRect(0, 0, canvas.width, canvas.height);
          const alternate = encode();
          canvas.width = photoWidth > photoHeight ? 1536 : 1024;
          canvas.height = photoWidth > photoHeight ? 1024 : 1536;
          const emptyForeground = encode();
          const scale = Math.min(canvas.width / photoWidth, canvas.height / photoHeight);
          const fittedWidth = Math.round(photoWidth * scale);
          const fittedHeight = Math.round(photoHeight * scale);
          const left = Math.floor((canvas.width - fittedWidth) / 2);
          const top = Math.floor((canvas.height - fittedHeight) / 2);
          context.imageSmoothingQuality = 'high';
          context.drawImage(product, left, top, fittedWidth, fittedHeight);
          context.save();
          context.translate(left, top);
          context.scale(fittedWidth, fittedHeight);
          // Im Freisteller sind die beiden Spitzen heller. Eine dritte Spitze
          // ragt fälschlich in die Lücke, in der das Original nur Schatten zeigt.
          drawProjections([0.52, 0.562, 0.6], '#04700f');
          context.restore();
          let cutout = canvas;
          if (distortedCutout) {
            // Der Freisteller verbreitert den oberen und unteren Artikelteil unterschiedlich.
            // Original und neue Szene behalten dieselbe Form.
            cutout = document.createElement('canvas');
            cutout.width = canvas.width;
            cutout.height = canvas.height;
            const cutoutContext = cutout.getContext('2d')!;
            cutoutContext.imageSmoothingQuality = 'high';
            const half = canvas.height / 2;
            for (const [y, stretch] of [
              [0, 1.01],
              [half, 1.05],
            ] as const) {
              const width = canvas.width * stretch;
              cutoutContext.drawImage(
                canvas,
                0,
                y,
                canvas.width,
                half,
                (canvas.width - width) / 2,
                y,
                width,
                half,
              );
            }
          }
          const foreground = encode(cutout);
          context.fillStyle = '#75bb58';
          context.fillRect(0, 0, canvas.width, canvas.height);
          // Das Szenenbild zeigt zwei aufgehellte Spitzen und den neuen Kontaktschatten.
          context.fillStyle = '#263322';
          context.fillRect(
            left + 0.49 * fittedWidth,
            top + 0.74 * fittedHeight,
            0.2 * fittedWidth,
            0.055 * fittedHeight,
          );
          context.drawImage(product, left, top, fittedWidth, fittedHeight);
          context.save();
          context.translate(left, top);
          context.scale(fittedWidth, fittedHeight);
          drawProjections([0.52, 0.6], '#0c430f');
          context.restore();
          // Die Szene malt selbst einen Teil des Artikels um. Nur die Komposition
          // mit dem Original darf den echten Farbwert in der Mitte zurückliefern.
          context.fillStyle = '#db5738';
          context.fillRect(
            left + fittedWidth * 0.47,
            top + fittedHeight * 0.47,
            fittedWidth * 0.06,
            fittedHeight * 0.06,
          );
          if (checkNativeBackground) {
            // Feine Streifen liegen weit außerhalb des Artikels im nativen Modellbild.
            for (let y = 104; y < 168; y++) {
              context.fillStyle = y % 2 === 0 ? '#151515' : '#ebebeb';
              context.fillRect(112, top + y, 48, 1);
            }
          }
          const automaticBackground = encode();
          if (distortedCutout) {
            // Die Gegenprobe behält die Bildposition bei, entfernt aber einen ganzen Abschnitt des Artikels.
            context.fillStyle = '#75bb58';
            context.fillRect(
              left + 0.64 * fittedWidth,
              top + 0.59 * fittedHeight,
              0.12 * fittedWidth,
              0.13 * fittedHeight,
            );
          }
          return {
            original,
            alternate,
            foreground,
            emptyForeground,
            automaticBackground,
            incompleteBackground: distortedCutout ? encode() : automaticBackground,
            size: `${canvas.width}x${canvas.height}`,
          };
        },
        { photoWidth, photoHeight, checkNativeBackground, distortedCutout },
      );
      const imageBytes = (url: string) =>
        Buffer.from(
          url === photoUrls[photoIndex] ? fixtures.original : fixtures.alternate,
          'base64',
        );
      await page.route('https://images1.vinted.net/tc/ki-relist/**', (route) =>
        route.fulfill({ contentType: 'image/png', body: imageBytes(route.request().url()) }),
      );
      const sourceReads: string[] = [];
      await page.route('**/marketplace-browser/listings/photo/read', (route) => {
        const url = route.request().postDataJSON().photoUrl;
        sourceReads.push(url);
        return route.fulfill({ contentType: 'image/png', body: imageBytes(url) });
      });
      const actions: string[] = [];
      let generatedScene = fixtures.automaticBackground;
      let automaticSource: string | undefined;
      let uploadCount = 0;
      let editedBytes = Buffer.alloc(0);
      let finishRecognition!: () => void;
      let finishGeneration!: () => void;
      const recognition = new Promise<void>((resolve) => {
        finishRecognition = resolve;
      });
      const generation = new Promise<void>((resolve) => {
        finishGeneration = resolve;
      });
      await page.route('**/functions/v1/vinted-photo-background-mask', async (route) => {
        const request = route.request().postDataJSON() as {
          action: string;
          workspaceId: string;
          size?: string;
          imageDataUrl: string;
          backgroundPrompt?: string;
          editMaskDataUrl?: string;
        };
        expect(request.workspaceId).toBe(workspaceId);
        expect(request.imageDataUrl).toMatch(/^data:image\/png;base64,/);
        actions.push(request.action);
        if (request.action === 'extract-foreground') {
          expect(request.size).toBe(fixtures.size);
          automaticSource = request.imageDataUrl;
          if (photoIndex === 0) {
            const frame = await page.evaluate(async (imageDataUrl) => {
              const bytes = Uint8Array.from(atob(imageDataUrl.split(',')[1]), (char) =>
                char.charCodeAt(0),
              );
              const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
              const canvas = document.createElement('canvas');
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
              const context = canvas.getContext('2d')!;
              context.drawImage(bitmap, 0, 0);
              bitmap.close();
              const rgb = (x: number, y: number) => [
                ...context.getImageData(x, y, 1, 1).data.slice(0, 3),
              ];
              return {
                dimensions: [canvas.width, canvas.height],
                outer: rgb(0, 127),
                inner: rgb(0, 128),
                lowerInner: rgb(0, 1407),
                lowerOuter: rgb(0, 1408),
                foreground: rgb(512, 768),
              };
            }, request.imageDataUrl);
            expect(frame).toEqual({
              dimensions: [1024, 1536],
              outer: [245, 244, 241],
              inner: [50, 69, 96],
              lowerInner: [50, 69, 96],
              lowerOuter: [245, 244, 241],
              foreground: [179, 65, 44],
            });
          } else {
            expect(request.imageDataUrl).toBe('data:image/png;base64,' + fixtures.original);
          }
          expect(request.editMaskDataUrl).toBeUndefined();
          await recognition;
          return route.fulfill({
            json: {
              imageBase64: failRecognition ? fixtures.emptyForeground : fixtures.foreground,
              imageMimeType: 'image/png',
            },
          });
        }
        expect(request.backgroundPrompt).toBe('Mattgrüne Studiofläche');
        expect(request.action).toBe('generate-background');
        expect(request.size).toBe(fixtures.size);
        expect(request.imageDataUrl).toBe(automaticSource);
        expect(request.editMaskDataUrl).toBeUndefined();
        await generation;
        return route.fulfill({
          json: {
            imageBase64: generatedScene,
            imageMimeType: 'image/png',
          },
        });
      });
      await page.route(
        /\/storage\/v1\/object\/(?:authenticated\/)?marketplace-listing-backgrounds\//,
        (route) => {
          if (route.request().method() === 'GET')
            return route.fulfill({ contentType: 'image/png', body: editedBytes });
          if (route.request().method() === 'OPTIONS')
            return route.fulfill({
              status: 204,
              headers: {
                'access-control-allow-origin': '*',
                'access-control-allow-methods': 'POST',
                'access-control-allow-headers': route.request().headers()[
                  'access-control-request-headers'
                ],
              },
            });
          expect(route.request().method()).toBe('POST');
          uploadCount++;
          expect(route.request().postDataBuffer()?.includes(editedBytes)).toBe(true);
          return route.fulfill({ json: { Key: route.request().url().split('/object/')[1] } });
        },
      );
      await page.goto('/marketplaces/vinted/listings');
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      await runListingAction(page, title, relistAction(title));
      const editor = page.locator('app-vinted-listing-editor');
      await editor
        .getByRole('button', { name: 'KI-Bild erstellen & bearbeiten', exact: true })
        .click();
      if (width === 1440) {
        const order = editor.getByRole('region', { name: 'Bildreihenfolge' });
        const tiles = order.locator('[data-photo-key]');
        await tiles.nth(1).scrollIntoViewIfNeeded();
        const [from, to] = await Promise.all([
          tiles.nth(1).boundingBox(),
          tiles.first().boundingBox(),
        ]);
        const x = from!.x + from!.width / 2;
        await page.mouse.move(x, from!.y + from!.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, to!.y + to!.height / 2, { steps: 12 });
        await page.mouse.up();
        await expect(tiles.first().locator('img')).toHaveAttribute('src', photoUrls[1]!);
        await expect(tiles.nth(1).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
        await tiles.nth(1).getByRole('button').press('Shift+ArrowUp');
        await expect(tiles.first().locator('img')).toHaveAttribute('src', photoUrls[0]!);
        await editor.getByRole('tab', { name: 'KI-Hintergrund', exact: true }).press('ArrowRight');
        const tryonTab = editor.getByRole('tab', { name: 'KI-Tragebild', exact: true });
        await expect(tryonTab).toBeFocused();
        await tryonTab.press('ArrowRight');
        const lightTab = editor.getByRole('tab', { name: 'KI-Studiolicht', exact: true });
        await expect(lightTab).toBeFocused();
        await lightTab.press('ArrowRight');
        const opticsTab = editor.getByRole('tab', { name: 'Optik', exact: true });
        await expect(opticsTab).toBeFocused();
        const opticsPreview = editor.getByRole('img', { name: /^Vorschau für / });
        await expect(opticsPreview).toHaveAttribute('src', photoUrls[0]!);
        await editor.getByRole('slider', { name: 'Belichtung', exact: true }).press('End');
        await expect(opticsPreview).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
        await editor.getByRole('button', { name: 'Original', exact: true }).click();
        await expect(opticsPreview).toHaveAttribute('src', photoUrls[0]!);
        await editor.getByRole('button', { name: 'Vorschau', exact: true }).click();
        await expect(opticsPreview).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
        await editor.getByRole('button', { name: 'Zurücksetzen', exact: true }).click();
        await expect(editor.getByText('Untergrund glätten', { exact: true })).toHaveCount(0);
        await editor.getByRole('button', { name: 'Zuschneiden', exact: true }).click();
        const crop = editor.getByRole('region', { name: 'Foto zuschneiden', exact: true });
        await expect(crop).toBeVisible();
        await expect(crop.getByRole('button', { name: 'Bild zuschneiden' })).toBeEnabled();
        const cropImage = crop.getByRole('img', { name: 'Produktbild zum Zuschneiden' });
        expect((await cropImage.boundingBox())!.height).toBeLessThanOrEqual(450);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.evaluate(axe.source);
        expect(
          (
            await page.evaluate(() =>
              (window as unknown as { axe: typeof axe }).axe.run('app-vinted-photo-studio'),
            )
          ).violations,
        ).toEqual([]);
        await crop.getByRole('group', { name: /^Bildausschnitt/ }).press('Alt+Shift+ArrowLeft');
        await screenshot(
          page,
          'vinted-photo-studio-crop-1440',
          editor.locator('app-vinted-photo-studio'),
        );
        await crop.getByRole('button', { name: 'Bild zuschneiden' }).click();
        await expect(crop).toHaveCount(0);
        const cropped = editor.getByRole('img', { name: /^Vorschau für / });
        await expect
          .poll(() => cropped.evaluate((image: HTMLImageElement) => image.naturalWidth))
          .toBeLessThan(photoWidth);
        await editor.getByRole('button', { name: 'Zurücksetzen', exact: true }).click();
        await editor.getByRole('tab', { name: 'KI-Hintergrund', exact: true }).click();
      }
      if (photoIndex !== 0) {
        await editor.getByRole('button', { name: 'Foto 2 auswählen', exact: true }).click();
      }
      const studio = editor.locator('app-vinted-photo-studio');
      const photoPreview = studio.locator('app-vinted-listing-photo-preview');
      const backgroundEditor = studio.getByRole('region', { name: 'KI-Hintergrund', exact: true });
      const preview = photoPreview.getByRole('img', { name: /^Vorschau für / });
      const generate = backgroundEditor.getByRole('button', { name: 'KI-Hintergrund erstellen' });
      const apply = backgroundEditor.getByRole('button', { name: 'Hintergrund übernehmen' });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(preview).toBeVisible();
      await backgroundEditor.getByRole('button', { name: 'Dieses Foto', exact: true }).click();
      await expect(apply).toHaveCount(0);
      const actionsGroup = backgroundEditor.getByRole('group', { name: 'Hintergrundaktionen' });
      await expect(actionsGroup).toHaveAccessibleDescription('20 Credits · 1 Foto');
      await expect(backgroundEditor.getByRole('button', { name: 'Markieren' })).toHaveCount(0);
      expect(actions).toEqual([]);
      if (width !== 1440) expect(sourceReads).toEqual([]);
      await backgroundEditor.getByRole('combobox', { name: 'Hintergrundstil' }).click();
      await page.getByRole('option', { name: 'Eigene Beschreibung', exact: true }).click();
      await expect(generate).toBeDisabled();
      const background = backgroundEditor.getByRole('textbox', { name: 'Beschreibung' });
      await background.fill('Mattgrüne Studiofläche');
      await expect(generate).toBeEnabled();

      await generate.click();
      await expect(backgroundEditor.getByRole('status')).toHaveText('Artikel wird erkannt …');
      await expect(generate).toHaveCount(0);
      await expect(
        backgroundEditor.getByRole('button', { name: 'Abbrechen', exact: true }),
      ).toBeVisible();
      expect(sourceReads).toContain(photoUrls[photoIndex]);
      finishRecognition();

      if (retriesRecognition) {
        await expect(backgroundEditor.getByRole('alert')).toHaveText(
          'Der Artikel konnte nicht eindeutig erkannt werden.',
        );
        expect(uploadCount).toBe(0);
        failRecognition = false;
        await generate.tap();
      }
      await expect(backgroundEditor.getByRole('status')).toHaveText('Hintergrund wird erstellt …');
      await expect(generate).toHaveCount(0);
      finishGeneration();
      await expect(
        backgroundEditor.getByRole('button', { name: 'KI-Ergebnis', exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(preview).toHaveJSProperty('naturalWidth', Number(fixtures.size.split('x')[0]));
      await backgroundEditor.getByRole('button', { name: 'Originalgetreu', exact: true }).click();
      await expect(preview).toHaveAttribute('src', /^blob:/);
      await expect(preview).toHaveJSProperty('naturalWidth', photoWidth);
      await expect(preview).toHaveJSProperty('naturalHeight', photoHeight);
      if (width === 1440) {
        const order = studio.getByRole('region', { name: 'Bildreihenfolge' });
        const photos = order.locator('[data-photo-key]');
        const editedUrl = await preview.getAttribute('src');
        await photos.first().getByRole('button').press('Shift+ArrowDown');
        await expect(photos.nth(1).getByRole('button')).toBeFocused();
        await expect(preview).toHaveAttribute('src', editedUrl!);
        await expect(apply).toBeEnabled();
        await photos.nth(1).getByRole('button').press('Shift+ArrowUp');
      }
      const previewData = await preview.evaluate(async (element) => {
        const source = element as HTMLImageElement;
        const blob = await (await fetch(source.src)).blob();
        const image = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        image.close();
        const read = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
        const png = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        return {
          foreground: read(canvas.width / 2, canvas.height / 2),
          background: read(0, 0),
          projections: [0.529, 0.609].map((x) => read(x * canvas.width, 0.763 * canvas.height)),
          shallowProjection: read(0.655 * canvas.width, 0.752 * canvas.height),
          gap: read(0.571 * canvas.width, 0.763 * canvas.height),
          shadow: read(0.64 * canvas.width, 0.766 * canvas.height),
          png,
        };
      });
      expect(previewData.foreground).toEqual([179, 65, 44, 255]);
      expect(previewData.background).toEqual([117, 187, 88, 255]);
      if (!distortedCutout) {
        expect(previewData.gap).toEqual([38, 51, 34, 255]);
        expect(previewData.shadow).toEqual([38, 51, 34, 255]);
        expect(previewData.projections).toEqual([
          [5, 49, 9, 255],
          [5, 49, 9, 255],
        ]);
      }
      if (photoHeight === 500) {
        expect(previewData.shallowProjection).toEqual([5, 49, 9, 255]);
      }
      if (checkNativeBackground) {
        const stripeContrast = await preview.evaluate((element) => {
          const image = element as HTMLImageElement;
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          const stripe = context.getImageData(128, 120, 1, 32).data;
          let contrast = 0;
          for (let offset = 4; offset < stripe.length; offset += 4) {
            contrast += Math.abs(stripe[offset] - stripe[offset - 4]);
          }
          return contrast / 31;
        });
        expect(stripeContrast).toBeGreaterThan(120);
      }
      expect(actions).toEqual([
        'extract-foreground',
        ...(retriesRecognition ? ['extract-foreground'] : []),
        'generate-background',
      ]);
      expect(uploadCount).toBe(0);
      editedBytes = Buffer.from(previewData.png, 'base64');
      const originalTab = photoPreview.getByRole('button', { name: 'Original', exact: true });
      await originalTab.click();
      await expect(preview).toHaveAttribute('src', photoUrls[photoIndex]!);
      await photoPreview.getByRole('button', { name: 'Vergleich', exact: true }).click();
      await expect(photoPreview.getByRole('slider', { name: 'Vorher / Nachher' })).toBeVisible();
      await photoPreview.getByRole('button', { name: 'Vorschau', exact: true }).click();
      await expect(preview).toHaveAttribute('src', /^blob:/);
      await page.evaluate(axe.source);
      expect(
        (
          await page.evaluate(() =>
            (window as unknown as { axe: typeof axe }).axe.run(
              'app-relist-photo-background-editor',
            ),
          )
        ).violations,
      ).toEqual([]);
      expect(
        await backgroundEditor.evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await screenshot(page, `vinted-relist-background-${width}-${theme}`, studio);
      if (width >= 640) {
        expect(
          await apply
            .locator('span')
            .evaluate((element) => element.scrollWidth <= element.clientWidth),
        ).toBe(true);
      }
      await apply.click();
      await expect(apply).toHaveCount(0);
      await expect(backgroundEditor).toBeVisible();
      expect(uploadCount).toBe(0);
      const remove = editor.getByRole('button', { name: 'KI-Bearbeitung entfernen', exact: true });
      const galleryPhoto = editor.getByRole('img', { name: /^Vorschau für / });
      await expect(remove).toBeEnabled();
      await expect(galleryPhoto).toHaveAttribute('src', /^blob:/);
      await expect(galleryPhoto).toHaveJSProperty('naturalWidth', photoWidth);
      if (distortedCutout) {
        generatedScene = fixtures.incompleteBackground;
        await generate.click();
        await expect(backgroundEditor.getByRole('alert')).toHaveText(
          'Der Artikel konnte auf diesem Foto nicht sicher zugeordnet werden.',
        );
        await expect(apply).toHaveCount(0);
        expect(uploadCount).toBe(0);
      }
      await editor
        .getByRole('button', { name: `Foto ${photoIndex === 0 ? 2 : 1} auswählen`, exact: true })
        .click();
      await expect(remove).toBeHidden();
      await expect(galleryPhoto).toHaveJSProperty('naturalWidth', photoHeight);
      await expect(galleryPhoto).toHaveJSProperty('naturalHeight', photoWidth);
    });
  });
}

test('KI-Hintergrundvorlagen speichern Stil, Muster und Beschreibung für das nächste Öffnen @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const title = 'Schal mit Hintergrundvorlage';
  await prepareListing(page, { title, text: 'Wollschal', textState: 'loaded' });
  const input = {
    workspace_id: workspaceId,
    name: 'Bettwäsche mit Blumen',
    style: 'bedding',
    pattern: 'flowers',
    description: 'Matte Oberfläche',
  };
  const stored: (typeof input & { id: number })[] = [];
  let listRequests = 0;
  let imageRequests = 0;
  await page.route(/\/rest\/v1\/vinted_photo_background_templates(?:\?|$)/, (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      expect(request.postDataJSON()).toEqual(input);
      stored.push({ ...input, id: 21 });
      return route.fulfill({ json: { id: 21 }, status: 201 });
    }
    expect(new URL(request.url()).searchParams.get('workspace_id')).toBe('eq.' + workspaceId);
    listRequests++;
    return route.fulfill({ json: stored });
  });
  await page.route('**/functions/v1/vinted-photo-background-mask', (route) => {
    imageRequests++;
    return route.fulfill({ status: 500, json: {} });
  });

  await page.goto('/marketplaces/vinted/listings');
  await runListingAction(page, title, relistAction(title));
  const editor = page.locator('app-vinted-listing-editor');
  const open = editor.getByRole('button', { name: 'KI-Bild erstellen & bearbeiten', exact: true });
  await open.click();

  const background = editor.getByRole('region', { name: 'KI-Hintergrund', exact: true });
  const template = background.getByRole('combobox', { name: 'Hintergrundvorlage' });
  const style = background.getByRole('combobox', { name: 'Hintergrundstil' });
  const pattern = background.getByRole('combobox', { name: 'Muster' });
  const description = background.getByRole('textbox', { name: 'Beschreibung' });
  await expect(template).toBeDisabled();
  await style.click();
  await page.getByRole('option', { name: 'Bettwäsche', exact: true }).click();
  await pattern.click();
  await page.getByRole('option', { name: 'Blumen', exact: true }).click();
  await description.fill(input.description);
  await background.getByRole('button', { name: 'Als Vorlage speichern', exact: true }).click();
  const form = background.getByRole('form', { name: 'Hintergrundvorlage speichern' });
  const save = form.getByRole('button', { name: 'Vorlage speichern', exact: true });
  await expect(save).toBeDisabled();
  await form.getByRole('textbox', { name: 'Vorlagenname', exact: true }).fill(input.name);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(form).toHaveCount(0);
  await expect(template).toHaveText(input.name);
  expect(stored).toHaveLength(1);

  await editor.getByRole('button', { name: 'Fertig & zurück', exact: true }).click();
  await open.click();
  await expect(template).toBeEnabled();
  await expect(style).toHaveText('Natürlich');
  await template.click();
  await page.getByRole('option', { name: input.name, exact: true }).click();
  await expect(style).toHaveText('Bettwäsche');
  await expect(pattern).toHaveText('Blumen');
  await expect(description).toHaveValue(input.description);
  expect(listRequests).toBe(2);
  expect(imageRequests).toBe(0);
});

test('KI-Hintergrundserie verwendet das Titelbild für weitere Fotos und wiederholt nur das fehlgeschlagene Foto bei 390px @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const title = 'Schuhe mit Sohlen- und Detailfoto';
  const photoUrls = ['titel', 'sohle', 'detail'].map(
    (name) => `https://images1.vinted.net/tc/hintergrundserie/${name}.png`,
  );
  const errors = await prepareListing(page, {
    title,
    text: 'Drei Blickwinkel',
    textState: 'loaded',
    imageUrls: photoUrls,
  });
  const fixtures = await page.evaluate(() =>
    [
      { width: 480, height: 320, product: [157, 63, 46] },
      { width: 320, height: 480, product: [41, 89, 137] },
      { width: 360, height: 360, product: [120, 76, 112] },
    ].map(({ width, height, product }) => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      const capture = (w: number, h: number, background?: string, repaint = false): string => {
        canvas.width = w;
        canvas.height = h;
        context.scale(w / 480, h / 320);
        if (background) {
          context.fillStyle = background;
          context.fillRect(0, 0, 480, 320);
        }
        context.fillStyle = `rgb(${product.join(',')})`;
        context.fillRect(105, 68, 270, 184);
        // Unterschiedliche Nähte liefern echte Merkmale für die Registrierung im Bildworker.
        for (let i = 0; i < 35; i++) {
          const x = 115 + ((i * 71) % 232);
          const y = 79 + ((i * 29) % 148);
          if (Math.abs(x - 240) < 30 && Math.abs(y - 160) < 30) continue;
          context.fillStyle = ['#e7b573', '#293123', '#a9d3cf', '#7251a6'][i % 4]!;
          context.fillRect(x, y, 3 + (i % 8), 12 + (i % 9));
          context.fillRect(x, y, 14 + (i % 11), 3);
        }
        if (repaint) {
          context.fillStyle = '#fbda70';
          context.fillRect(232, 152, 16, 16);
        }
        return canvas.toDataURL('image/png').split(',')[1]!;
      };
      const w = width > height ? 1536 : 1024;
      const h = height > width ? 1536 : 1024;
      return {
        width,
        height,
        product,
        original: capture(width, height, '#324560'),
        foreground: capture(w, h),
        scene: capture(w, h, '#b9b29d', true),
      };
    }),
  );
  const source = (url: string) => Buffer.from(fixtures[photoUrls.indexOf(url)]!.original, 'base64');
  await page.route('https://images1.vinted.net/tc/hintergrundserie/**', (route) =>
    route.fulfill({
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: source(route.request().url()),
    }),
  );
  await page.route('**/marketplace-browser/listings/photo/read', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: source(route.request().postDataJSON().photoUrl),
    }),
  );
  const scenes: { index: number; reference?: string; prompt: string }[] = [];
  const recognized: number[] = [];
  let closeUp = false;
  await page.route('**/functions/v1/vinted-photo-background-mask', (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'generate-tryon') {
      return route.fulfill({
        json: { imageMimeType: 'image/png', imageBase64: fixtures[1]!.scene },
      });
    }
    const index = fixtures.findIndex(
      ({ original }) => request.imageDataUrl === 'data:image/png;base64,' + original,
    );
    expect(index, 'Jede Bearbeitung beginnt mit dem zugehörigen Original').toBeGreaterThanOrEqual(
      0,
    );
    expect(request.editMaskDataUrl).toBeUndefined();
    if (request.action === 'extract-foreground') {
      expect(request.backgroundReferenceDataUrl).toBeUndefined();
      recognized.push(index);
      if (closeUp && index === 1) return route.fulfill({ json: { skipped: 'no_background' } });
      return route.fulfill({
        json: { imageMimeType: 'image/png', imageBase64: fixtures[index]!.foreground },
      });
    }
    expect(request.action).toBe(index === 0 ? 'generate-background' : 'generate-series-background');
    const failOnce = index === 1 && !scenes.some((scene) => scene.index === index);
    scenes.push({
      index,
      reference: request.backgroundReferenceDataUrl,
      prompt: request.backgroundPrompt,
    });
    return route.fulfill({
      json: { imageMimeType: 'image/png', imageBase64: failOnce ? '' : fixtures[index]!.scene },
    });
  });

  const previews = new Map<number, Buffer>();
  const saved = new Map<string, Buffer>();
  await page.route(
    /\/storage\/v1\/object\/(?:authenticated\/)?marketplace-listing-backgrounds\//,
    (route) => {
      const request = route.request();
      const id = new URL(request.url()).pathname.split('/').at(-1)!;
      if (request.method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'POST, GET',
            'access-control-allow-headers': request.headers()['access-control-request-headers'],
          },
        });
      if (request.method() === 'GET')
        return route.fulfill({ contentType: 'image/png', body: saved.get(id)! });
      expect(request.method()).toBe('POST');
      const bytes = [...previews.values()].find((value) =>
        request.postDataBuffer()?.includes(value),
      );
      expect(bytes, 'Nur geprüfte Vorschauen werden gespeichert').toBeDefined();
      expect(saved.has(id)).toBe(false);
      saved.set(id, bytes!);
      return route.fulfill({ json: { Key: request.url().split('/object/')[1] } });
    },
  );
  await page.goto('/marketplaces/vinted/listings');
  await runListingAction(page, title, relistAction(title), true);
  const editor = page.locator('app-vinted-listing-editor');
  await editor.getByRole('button', { name: 'KI-Bild erstellen & bearbeiten', exact: true }).tap();
  const galleryButton = (index: number) =>
    editor.getByRole('button', { name: `Foto ${index + 1} auswählen`, exact: true });
  await editor.getByRole('tab', { name: 'KI-Tragebild', exact: true }).tap();
  await editor.getByRole('button', { name: 'KI-Tragebild erstellen', exact: true }).tap();
  await expect(
    editor.getByRole('img', { name: 'Vorschau des erzeugten KI-Tragebilds' }),
  ).toBeVisible();
  await editor.getByRole('button', { name: 'Als zusätzliches Foto übernehmen', exact: true }).tap();
  await expect(galleryButton(3)).toBeVisible();
  const order = editor.getByRole('region', { name: 'Bildreihenfolge' });
  const tiles = order.locator('[data-photo-key]');
  await tiles.first().scrollIntoViewIfNeeded();
  await tiles.last().scrollIntoViewIfNeeded();
  const [first, last] = await Promise.all([
    tiles.first().boundingBox(),
    tiles.last().boundingBox(),
  ]);
  const touch = await page.context().newCDPSession(page);
  try {
    const y = Math.round(last!.y + last!.height / 2);
    const start = Math.round(last!.x + last!.width / 2);
    const end = Math.round(first!.x + first!.width / 2);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: start, y }],
    });
    // Das Gedrückthalten unterscheidet das Ziehen vom horizontalen Scrollen der Fotoleiste.
    await page.waitForTimeout(210);
    for (let step = 1; step <= 8; step++)
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: Math.round(start + ((end - start) * step) / 8), y }],
      });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await touch.detach();
  }
  await expect(tiles.first()).toContainText('KI-Tragebild');
  await expect(tiles.first()).toContainText('Titelbild');
  await expect(galleryButton(0)).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(axe.source);
  expect(
    (
      await page.evaluate(() =>
        (window as unknown as { axe: typeof axe }).axe.run('app-vinted-photo-studio'),
      )
    ).violations,
  ).toEqual([]);
  await screenshot(
    page,
    'vinted-photo-studio-order-390',
    editor.locator('app-vinted-photo-studio'),
  );
  for (let move = 0; move < 3; move++) {
    await galleryButton(move).press('Shift+ArrowRight');
    await expect(tiles.nth(move + 1)).toContainText('KI-Tragebild');
  }
  await expect(tiles.last()).toContainText('KI-Tragebild');
  await editor.getByRole('tab', { name: 'KI-Hintergrund', exact: true }).tap();
  await galleryButton(1).tap();
  const backgroundEditor = page.getByRole('region', { name: 'KI-Hintergrund', exact: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const allPhotos = backgroundEditor.getByRole('button', {
    name: 'Alle',
    exact: true,
  });
  const thisPhoto = backgroundEditor.getByRole('button', { name: 'Dieses Foto', exact: true });
  await expect(thisPhoto).toHaveAttribute('aria-pressed', 'false');
  await expect(allPhotos).toHaveAttribute('aria-pressed', 'true');
  const actionsGroup = backgroundEditor.getByRole('group', { name: 'Hintergrundaktionen' });
  await expect(actionsGroup).toHaveAccessibleDescription('60 Credits · 3 Fotos');
  const selectionMode = backgroundEditor.getByRole('button', {
    name: 'Auswählen',
    exact: true,
  });
  const selectForBackground = (index: number) =>
    order.getByRole('checkbox', {
      name: `Foto ${index + 1} für den Hintergrund auswählen`,
      exact: true,
    });
  await selectionMode.tap();
  await expect(selectForBackground(1)).toBeChecked();
  await expect(selectForBackground(3)).toHaveCount(0);
  await expect(actionsGroup).toHaveAccessibleDescription('20 Credits · 1 Foto');
  await selectForBackground(1).tap();
  await expect(actionsGroup).toHaveAccessibleDescription('0 Credits · 0 Fotos');
  await expect(
    backgroundEditor.getByRole('button', { name: 'KI-Hintergrund erstellen' }),
  ).toBeDisabled();
  await selectForBackground(0).tap();
  await selectForBackground(2).press('Space');
  await expect(actionsGroup).toHaveAccessibleDescription('40 Credits · 2 Fotos');
  await expect(
    editor
      .locator('app-vinted-listing-photo-preview')
      .getByText('40 Credits · 2 Fotos', { exact: true }),
  ).toBeVisible();
  await expect(galleryButton(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(selectForBackground(0)).toBeChecked();
  await expect(selectForBackground(2)).toBeChecked();
  await page.evaluate(axe.source);
  expect(
    (
      await page.evaluate(() =>
        (window as unknown as { axe: typeof axe }).axe.run('app-vinted-photo-order'),
      )
    ).violations,
  ).toEqual([]);
  await allPhotos.tap();
  await expect(thisPhoto).toHaveAttribute('aria-pressed', 'false');
  await expect(allPhotos).toHaveAttribute('aria-pressed', 'true');
  await expect(selectForBackground(0)).toHaveCount(0);
  await expect(actionsGroup).toHaveAccessibleDescription('60 Credits · 3 Fotos');
  await expect(
    backgroundEditor.getByText('1 KI-Tragebild von der Serie ausgenommen'),
  ).toBeVisible();
  const style = backgroundEditor.getByRole('combobox', { name: 'Hintergrundstil' });
  await style.tap();
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
    'Natürlich',
    'Beige',
    'Steinboden',
    'Betonboden',
    'Marmor',
    'Bettwäsche',
    'Teppich',
    'Eigene Beschreibung',
  ]);
  const pattern = backgroundEditor.getByRole('combobox', { name: 'Muster', exact: true });
  await page.getByRole('option', { name: 'Betonboden', exact: true }).tap();
  await expect(pattern).toHaveText('Ohne Muster');
  await expect(pattern).toBeDisabled();
  await style.tap();
  await page.getByRole('option', { name: 'Bettwäsche', exact: true }).tap();
  await pattern.tap();
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
    'Ohne Muster',
    'Karo',
    'Blumen',
    'Streifen',
  ]);
  await page.getByRole('option', { name: 'Karo', exact: true }).tap();
  await style.tap();
  await page.getByRole('option', { name: 'Marmor', exact: true }).tap();
  await expect(pattern).toHaveText('Ohne Muster');
  await pattern.tap();
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
    'Ohne Muster',
    'Feine Adern',
    'Markante Adern',
    'Marmorfliesen',
  ]);
  await page.getByRole('option', { name: 'Markante Adern', exact: true }).tap();
  const generate = backgroundEditor.getByRole('button', {
    name: 'KI-Hintergrund erstellen',
    exact: true,
  });
  await generate.press('Enter');
  const retry = backgroundEditor.getByRole('button', { name: 'Foto 2 wiederholen', exact: true });
  await expect(retry).toBeEnabled();
  await expect(actionsGroup).toHaveAccessibleDescription('20 Credits · 1 Foto');
  const warning = backgroundEditor.getByRole('alert');
  await expect(warning).toContainText('Foto 2');
  const apply = backgroundEditor.getByRole('button', {
    name: '2 Bilder übernehmen',
    exact: true,
  });
  await expect(apply).toBeEnabled();
  expect(scenes.map(({ index }) => index)).toEqual([0, 1, 2]);
  expect(saved.size).toBe(0);
  await retry.tap();
  await expect(backgroundEditor.getByRole('status')).toHaveText('3 von 3 Hintergründen erstellt');
  const applyAll = backgroundEditor.getByRole('button', {
    name: '3 Bilder übernehmen',
    exact: true,
  });
  await expect(applyAll).toBeEnabled();
  expect(scenes.map(({ index }) => index)).toEqual([0, 1, 2, 1]);
  expect(recognized).toEqual([0, 1, 2, 1]);
  expect(scenes[0]!.prompt).toMatch(/marmor/i);
  expect(scenes[0]!.prompt).toContain(
    'Muster auf dem Hintergrund: deutlich sichtbare, verzweigte Marmoradern',
  );
  expect(scenes[0]!.prompt).not.toMatch(/karo/i);
  expect(new Set(scenes.map(({ prompt }) => prompt)).size).toBe(1);
  expect(scenes[0]!.reference).toBeUndefined();
  const references = new Set(scenes.slice(1).map(({ reference }) => reference));
  expect(references.size).toBe(1);
  const reference = scenes[1]!.reference!;
  expect(reference.startsWith('data:image/')).toBe(true);

  const sample = (url: string) =>
    page.evaluate(async (url) => {
      const image = await createImageBitmap(await (await fetch(url)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      image.close();
      const rgb = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
      return { article: rgb(canvas.width / 2, canvas.height / 2), surface: rgb(8, 8) };
    }, url);
  const surface = [185, 178, 157];
  const decoded = await sample(reference);
  const generatedColor = [251, 218, 112];
  // Die JPEG-Referenz stammt aus der KI-Szene des Titelbilds.
  for (const [actual, expected] of [
    [decoded.article, generatedColor],
    [decoded.surface, surface],
  ] as const)
    expect(actual.every((value, i) => Math.abs(value - expected[i]!) < 5)).toBe(true);
  const resultImage = editor.getByRole('img', { name: /^Vorschau für / });
  const aiResult = backgroundEditor.getByRole('button', { name: 'KI-Ergebnis', exact: true });
  await expect(aiResult).toHaveAttribute('aria-pressed', 'true');
  await galleryButton(0).tap();
  await expect(resultImage).toHaveAttribute('src', /^blob:/);
  expect(await sample((await resultImage.getAttribute('src'))!)).toEqual({
    article: generatedColor,
    surface,
  });
  await backgroundEditor.getByRole('button', { name: 'Originalgetreu', exact: true }).tap();
  for (const [index, photo] of fixtures.entries()) {
    await galleryButton(index).tap();
    await expect(resultImage).toHaveAttribute('src', /^blob:/);
    await expect(resultImage).toHaveJSProperty('naturalWidth', photo.width);
    await expect(resultImage).toHaveJSProperty('naturalHeight', photo.height);
    const url = (await resultImage.getAttribute('src'))!;
    expect(await sample(url)).toEqual({ article: photo.product, surface });
    const png = await page.evaluate(
      async (url) => [...new Uint8Array(await (await fetch(url)).arrayBuffer())],
      url,
    );
    previews.set(index, Buffer.from(png));
  }
  expect(saved.size).toBe(0);
  expect(
    await backgroundEditor.evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.evaluate(axe.source);
  const audit = await page.evaluate(() =>
    (window as unknown as { axe: typeof axe }).axe.run('app-relist-photo-background-editor'),
  );
  expect(audit.violations).toEqual([]);
  await screenshot(page, 'vinted-relist-background-series-390', backgroundEditor);
  await applyAll.tap();
  await expect(applyAll).toHaveCount(0);
  await expect(backgroundEditor.getByRole('status')).toHaveText(
    'KI-Hintergrund für alle 3 Fotos übernommen.',
  );
  expect(saved.size).toBe(0);

  const galleryPhoto = editor.getByRole('img', { name: /^Vorschau für / });
  const remove = editor.getByRole('button', { name: 'KI-Bearbeitung entfernen', exact: true });
  for (const [index, photo] of fixtures.entries()) {
    await galleryButton(index).tap();
    await expect(galleryPhoto).toHaveAttribute('src', /^blob:/);
    await expect(galleryPhoto).toHaveJSProperty('naturalWidth', photo.width);
    expect(await sample((await galleryPhoto.getAttribute('src'))!)).toEqual({
      article: photo.product,
      surface,
    });
    await remove.tap();
    await expect(remove).toBeHidden();
    await expect(galleryPhoto).toHaveAttribute('src', photoUrls[index]!);
    expect(await sample((await galleryPhoto.getAttribute('src'))!)).toEqual({
      article: photo.product,
      surface: [50, 69, 96],
    });
  }
  // Ein bildfüllendes Detail bleibt ohne Fehler, zweite KI-Anfrage oder Übernahme.
  closeUp = true;
  recognized.length = 0;
  scenes.length = 0;
  await generate.tap();
  await expect(backgroundEditor.getByRole('status')).toHaveText('2 erstellt · 1 übersprungen');
  await expect(backgroundEditor.getByText('Übersprungen', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            'app-relist-photo-background-editor',
          )
        ).violations,
    ),
  ).toEqual([]);
  await expect(warning).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  expect(recognized).toEqual([0, 1, 2]);
  expect(scenes.map(({ index }) => index)).toEqual([0, 2]);
  await apply.tap();
  await expect(apply).toHaveCount(0);
  await galleryButton(1).tap();
  await expect(galleryPhoto).toHaveAttribute('src', photoUrls[1]!);
  await expect(remove).toBeHidden();
  for (const index of [0, 2]) {
    await galleryButton(index).tap();
    await remove.tap();
    await expect(remove).toBeHidden();
  }
  closeUp = false;
  // Bei der ausdrücklichen Teilübernahme bleibt das fehlgeschlagene Foto auf seinem Original.
  scenes.length = 0;
  await generate.tap();
  await expect(apply).toBeEnabled();
  await expect(aiResult).toHaveAttribute('aria-pressed', 'true');
  expect(saved.size).toBe(0);
  await apply.tap();
  await expect(apply).toHaveCount(0);
  await expect(backgroundEditor.getByRole('status')).toHaveText(
    'KI-Hintergrund für 2 von 3 Fotos übernommen.',
  );
  expect(scenes.map(({ index }) => index)).toEqual([0, 1, 2]);
  expect(saved.size).toBe(0);
  for (const [index, photo] of fixtures.entries()) {
    await galleryButton(index).tap();
    await expect(galleryPhoto).toHaveAttribute('src', index === 1 ? photoUrls[index]! : /^blob:/);
    await expect(galleryPhoto).toHaveJSProperty(
      'naturalWidth',
      index === 1 ? photo.width : photo.width > photo.height ? 1536 : 1024,
    );
    expect(await sample((await galleryPhoto.getAttribute('src'))!)).toEqual({
      article: index === 1 ? photo.product : generatedColor,
      surface: index === 1 ? [50, 69, 96] : surface,
    });
  }
  // Die Teilserie verwendet die weiterhin ausgewählten Fotos 1 und 3, auch wenn Foto 2 in der Vorschau aktiv ist.
  await galleryButton(1).tap();
  await selectionMode.tap();
  await expect(selectForBackground(0)).toBeChecked();
  await expect(selectForBackground(2)).toBeChecked();
  await expect(actionsGroup).toHaveAccessibleDescription('40 Credits · 2 Fotos');
  scenes.length = 0;
  recognized.length = 0;
  await generate.tap();
  await expect(backgroundEditor.getByRole('status')).toHaveText('2 von 2 Hintergründen erstellt');
  expect(recognized).toEqual([0, 2]);
  expect(scenes.map(({ index }) => index)).toEqual([0, 2]);
  await apply.tap();
  await expect(backgroundEditor.getByRole('status')).toContainText('2 Fotos übernommen');
  expect(saved.size).toBe(0);
  await expect(galleryPhoto).toHaveAttribute('src', photoUrls[1]!);
  await checkPage(page, errors);
});

for (const [width, theme] of [
  [390, 'dark'],
  [1440, 'light'],
] as const) {
  test.describe(`KI-Verbrauch im Relist ${width}px`, () => {
    test.use({ hasTouch: width < 1024 });
    test(`schließt nur den KI-Verbrauch und erhält die Eingabe (${theme}) @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'no-preference' });
      const title = 'Jacke mit Kragen';
      const errors = await prepareListing(page, { title, text: 'Getragen', textState: 'loaded' });
      await page.route('**/functions/v1/vinted-listing-ai', (route) => {
        expect(route.request().postDataJSON().action).toBe('usage');
        return route.fulfill({
          json: {
            used: 0,
            limit: 1000,
            unknown: 0,
            estimatedUsd: 0,
            prices: { rewrite: 1, details: 2, 'replace-background': 20 },
            recent: [],
          },
        });
      });
      await page.goto('/marketplaces/vinted/listings');
      await runListingAction(page, title, relistAction(title));
      const relist = page.locator('app-vinted-listing-editor');
      const titleField = relist.getByRole('textbox', { name: 'Titel', exact: true });
      await titleField.fill('Mein geänderter Titel');
      const opener = relist.getByRole('button', { name: 'KI-Verbrauch' });
      if (width < 1024) await opener.tap();
      else await opener.click();
      const usage = page.getByRole('dialog', { name: 'KI-Verbrauch', exact: true });
      await expect(usage.getByText('0 von 1000 Credits')).toBeVisible();
      await expect(usage).toContainText('KI-Hintergrund 20 Credits pro ausgewähltem Foto');
      if (width < 1024) await usage.getByRole('button', { name: 'Dialog schließen' }).tap();
      else await page.keyboard.press('Escape');
      await expect(usage).toHaveCount(0);
      await expect(opener).toBeFocused();
      await expect(titleField).toHaveValue('Mein geänderter Titel');
      await checkPage(page, errors);
    });
  });
}

for (const [width, theme, hasTouch] of [
  [390, 'dark', true],
  [1440, 'light', false],
] as const) {
  test.describe(`KI-Textvorschlag im Relist bei ${width}px`, () => {
    test.use({ hasTouch });
    test(`übernimmt einen KI-Textvorschlag beim Neu-Einstellen ohne Veröffentlichung (${theme}) @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const title = 'Jacke mit Gebrauchsspuren';
      const description = 'Kleines Loch am linken Ärmel.';
      const articleNotes = hasTouch ? 'Kleiner Fleck am Saum.' : undefined;
      const suggestion = ['Der linke Ärmel hat ein kleines Loch.', articleNotes]
        .filter(Boolean)
        .join(' ');
      const errors = await prepareListing(page, {
        title,
        text: description,
        textState: 'loaded',
        imageUrls: [],
      });
      let calls = 0;
      const reply = Promise.withResolvers<void>();
      await page.route('**/functions/v1/vinted-listing-ai', async (route) => {
        const body = route.request().postDataJSON();
        expect(body.action).toBe('optimize');
        expect(body.photos).toEqual([]);
        expect(body.facts.description).toBe(description);
        expect(body.articleNotes).toBe(articleNotes);
        calls++;
        await reply.promise;
        await route.fulfill({
          json: {
            suggestion: {
              title: 'Getragene Jacke',
              description: suggestion,
              category: '',
              brand: '',
              size: '',
              color: '',
              material: '',
            },
          },
        });
      });
      await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
      await page.goto('/marketplaces/vinted/listings');
      await expect
        .poll(() => page.locator('html').evaluate((html) => html.classList.contains('dark')))
        .toBe(theme === 'dark');
      await runListingAction(page, title, relistAction(title));
      const editor = page.locator('app-vinted-listing-editor');
      const action = editor.getByRole('button', { name: 'Inserat mit KI optimieren' });
      const press = (button: Locator) => (hasTouch ? button.tap() : button.click());
      await press(action);
      const preview = page.getByRole('dialog', { name: 'Inserat mit KI optimieren' });
      const notes = preview.getByRole('textbox', { name: 'Artikelhinweis (optional)' });
      await expect(notes).toBeFocused();
      await expect(notes).toHaveAttribute('rows', '6');
      await notes.fill('Verworfener Hinweis');
      await press(preview.getByRole('button', { name: 'Dialog schließen' }));
      await expect(action).toBeFocused();
      await press(action);
      await expect(notes).toHaveValue('');
      expect(calls).toBe(0);

      if (articleNotes) await notes.fill(`  ${articleNotes}  `);
      await page.evaluate(axe.source);
      const violations = await preview.evaluate(async (dialog) =>
        (await (window as unknown as { axe: typeof axe }).axe.run(dialog)).violations.map(
          ({ id }) => id,
        ),
      );
      expect(violations).toEqual([]);
      await screenshot(page, `listing-ai-article-notes-${width}-${theme}`, preview);
      const optimize = preview.getByRole('button', { name: 'Optimieren', exact: true });
      const position = await optimize.boundingBox();
      const notesPosition = await notes.boundingBox();
      expect(position!.y).toBeGreaterThan(notesPosition!.y + notesPosition!.height);
      expect(position!.x).toBeGreaterThan(notesPosition!.x + notesPosition!.width / 2);
      try {
        await press(optimize);
        await expect(optimize).toBeDisabled();
        await expect(preview.getByRole('status')).toHaveText('KI erstellt deinen Vorschlag …');
        await expect.poll(() => calls).toBe(1);
        expect(await optimize.boundingBox()).toEqual(position);
        await expect(notes).toBeDisabled();
      } finally {
        reply.resolve();
      }

      await expect(preview.getByText('Getragene Jacke')).toBeVisible();
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(title);
      await press(preview.getByRole('button', { name: 'Übernehmen' }));
      await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveValue(
        suggestion,
      );
      expect(calls).toBe(1);
      await checkPage(page, errors);
    });
  });
}

test('Relist-Auftrag schließt das Modal und übernimmt Originale bis zur verzögerten Veröffentlichung @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const errors = await prepareListing(page, {
    title: 'Meine Schuhe',
    text: 'Sehr gut erhalten.',
    textState: 'loaded',
    imageUrls: ['https://images1.vinted.net/tc/relistTest/f800/1788288106.jpg'],
  });
  await page.route('**/auth/v1/user', (route) =>
    route.fulfill({
      json: {
        id: '25000000-0000-4000-8000-000000000001',
        email: 'marketplace@example.test',
        aud: 'authenticated',
        role: 'authenticated',
        app_metadata: {},
        user_metadata: { flipbase_action_overview: true },
        created_at: '2026-09-26T00:00:00Z',
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_action_overview', (route) =>
    route.fulfill({
      json: {
        ok: true,
        workspaceId,
        connectionId: route.request().postDataJSON().p_connection_id,
        actions: [],
      },
    }),
  );
  const original = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 200;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#b6d5e8';
      context.fillRect(0, 0, 160, 200);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }),
    'base64',
  );
  const metadata = Buffer.from('Exif\0\0Flipbase-Relist-Original-Bytes', 'utf8');
  const segment = Buffer.alloc(metadata.length + 4);
  segment[0] = 255;
  segment[1] = 225;
  segment.writeUInt16BE(metadata.length + 2, 2);
  metadata.copy(segment, 4);
  const photo = Buffer.concat([original.subarray(0, 2), segment, original.subarray(2)]);
  const previewPaths: string[] = [];
  const originalPath = `${workspaceId}/40/25000000-0000-4000-8000-000000000041.jpg`;
  const uploadPath = `${workspaceId}/70/25000000-0000-4000-8000-000000000071.jpg`;
  const createdAt = new Date().toISOString();
  const source: VintedListingDraft = {
    id: '40',
    workspaceId,
    connectionId: accountIds[0],
    revision: 1,
    content: { ...listingCurrentContentFixture().content, aiPhoto: false },
    images: [
      {
        id: '41',
        storagePath: originalPath,
        fileName: 'camera-original.jpg',
        mimeType: 'image/jpeg',
        byteSize: photo.length,
      },
    ],
    inventoryItemId: null,
    createdAt,
    updatedAt: createdAt,
  };
  let draft: VintedListingDraft = { ...source, id: '70', relistExternalId: '98765', images: [] };
  let job: VintedListingJob | null = null;
  const providerCalls: string[] = [];
  const uploadedPhotos: Buffer[] = [];
  const creations: Record<string, unknown>[] = [];
  const enqueues: Record<string, unknown>[] = [];
  const currentListing = listingCurrentContentFixture();
  await page.route('**/marketplace-browser/listings/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    providerCalls.push(path);
    if (path.endsWith('/content/read'))
      return route.fulfill({
        json: {
          listing: {
            ...currentListing,
            externalAccountId: '100',
            content: {
              ...currentListing.content,
              attributes: {
                accessory_department: '575',
                accessory_department_label: 'Herren',
              },
            },
            schema: {
              ...currentListing.schema,
              fields: [
                ...currentListing.schema.fields,
                {
                  field: 'accessory_department',
                  sizeGroupId: null,
                  choices: [
                    {
                      id: 575,
                      label: 'Herren',
                      selected: true,
                      disabled: false,
                      sizeGroupId: null,
                    },
                  ],
                },
              ],
            },
          },
        },
      });
    return route.fulfill({ status: 500, json: { error: 'Ungeplanter Anbieterzugriff im Test' } });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) => {
    const body = route.request().postDataJSON();
    expect(body.p_workspace_id).toBe(workspaceId);
    return route.fulfill({
      json: {
        items:
          body.p_connection_id === accountIds[0] && body.p_external_ids.includes('98765')
            ? [{ externalId: '98765', draft: source }]
            : [],
      },
    });
  });
  await page.route('**/storage/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*' };
    if (request.method() === 'POST' && path.includes('/object/sign/'))
      return route.fulfill({
        headers,
        json: (request.postDataJSON().paths as string[]).map((path) => ({
          path,
          signedURL: `/object/sign/marketplace-listing-media/${path}?token=original`,
          error: null,
        })),
      });
    if (request.method() === 'GET') {
      if (path.includes('/render/image/')) previewPaths.push(path);
      return route.fulfill({ headers, contentType: 'image/jpeg', body: photo });
    }
    expect(request.method()).toBe('POST');
    expect(path).toBe(`/storage/v1/object/marketplace-listing-media/${uploadPath}`);
    const bytes = request.postDataBuffer();
    expect(bytes).not.toBeNull();
    const upload = new Request('http://fixture.test/upload', {
      method: 'POST',
      headers: { 'content-type': request.headers()['content-type'] },
      body: new Uint8Array(bytes!),
    });
    const form = await upload.formData();
    const file = Array.from(form.values()).find((value) => typeof value !== 'string');
    if (!file || typeof file === 'string') throw new Error('Privates Original fehlt im Upload.');
    const uploaded = Buffer.from(await file.arrayBuffer());
    expect(uploaded).toEqual(photo);
    uploadedPhotos.push(uploaded);
    return route.fulfill({ headers, json: { Key: `marketplace-listing-media/${uploadPath}` } });
  });
  await page.route('**/rest/v1/rpc/marketplace_create_relisting_draft', async (route) => {
    const body = route.request().postDataJSON();
    creations.push(body);
    expect(body).toMatchObject({
      p_workspace_id: workspaceId,
      p_connection_id: accountIds[0],
      p_external_id: '98765',
    });
    draft = { ...draft, content: body.p_content };
    return route.fulfill({ json: draft });
  });
  await page.route('**/rest/v1/rpc/marketplace_reserve_listing_image', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      p_draft_id: '70',
      p_file_name: 'camera-original.jpg',
      p_mime_type: 'image/jpeg',
      p_byte_size: photo.length,
    });
    return route.fulfill({ json: { id: '71', storagePath: uploadPath } });
  });
  await page.route('**/rest/v1/rpc/marketplace_commit_listing_image', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      p_draft_id: '70',
      p_expected_revision: 1,
      p_image_id: '71',
    });
    draft = {
      ...draft,
      images: [{ ...source.images[0], id: '71', storagePath: uploadPath }],
      revision: 2,
    };
    return route.fulfill({ json: draft });
  });
  await page.route('**/rest/v1/rpc/marketplace_set_listing_photo_options', (route) => {
    const body = route.request().postDataJSON();
    expect(body).toEqual({
      p_draft_id: '70',
      p_expected_revision: 2,
      p_options: { resize: 1200, crops: {}, filter: 'soft', border: 'small' },
    });
    draft = { ...draft, photoOptions: body.p_options, revision: 3 };
    return route.fulfill({ json: draft });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_listing_permission', (route) =>
    route.fulfill({ json: { allowed: true, authorizationVersion: 1, executionMode: 'cloud' } }),
  );
  await page.route('**/functions/v1/vinted-brand-search', (route) =>
    route.fulfill({ json: { brands: [{ id: 254956, name: 'Jako' }] } }),
  );
  await page.route('**/rest/v1/vinted_selling_category_snapshots*', (route) =>
    route.fulfill({ status: 503, json: { message: 'Keine Baumkopie für dieses Konto' } }),
  );
  await page.route('**/rest/v1/vinted_listing_categories?*', (route) =>
    route.fulfill({
      json: [
        {
          id: 2738,
          parent_id: null,
          title: 'Fußballschuhe',
          path: 'Fußballschuhe',
          tree_observed_at: '2026-11-04T12:00:00Z',
        },
      ],
    }),
  );
  await page.route('**/marketplace-browser/healthz', (route) =>
    route.fulfill({
      json: {
        ok: true,
        readOnly: false,
        apiVersion: 2,
        accountActionsEnabled: true,
        listingPublishingEnabled: true,
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_listing_jobs', (route) =>
    route.fulfill({ json: { items: job ? [job] : [] } }),
  );
  await page.route('**/rest/v1/rpc/marketplace_enqueue_relisting', (route) => {
    const body = route.request().postDataJSON();
    enqueues.push(body);
    expect(body).toEqual({
      p_draft_id: '70',
      p_expected_revision: 3,
      p_request_id: expect.any(String),
      p_ai_photo: false,
      p_delay_seconds: 300,
    });
    job = {
      id: '80',
      workspaceId,
      connectionId: accountIds[0],
      draftId: '70',
      draftRevision: draft.revision,
      relistExternalId: '98765',
      relistDeletedAt: null,
      relistDelaySeconds: 300,
      itemTitle: draft.content.title,
      externalAccountId: '100',
      executionMode: 'cloud',
      action: 'publish',
      state: 'queued',
      version: 1,
      scheduledAt: null,
      timeZone: null,
      latePolicy: 'pause_after_30_minutes',
      errorCode: null,
      externalId: null,
      providerState: null,
      verifiedAt: null,
      createdAt,
      updatedAt: createdAt,
      replacesJobId: null,
    };
    return route.fulfill({ json: job });
  });
  await page.goto('/marketplaces/vinted/listings');
  const wardrobe = page.locator('app-vinted-listings');
  const cover = wardrobe.locator('app-product-thumbnail img');
  await expect(cover).toHaveAttribute('src', /^blob:/);
  expect(previewPaths).toEqual([
    `/storage/v1/render/image/authenticated/marketplace-listing-media/${originalPath}`,
  ]);
  await wardrobe.getByRole('button', { name: 'Meine Schuhe neu einstellen', exact: true }).click();
  const editor = page.locator('app-vinted-listing-editor');
  await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveValue(
    'Sehr gut erhalten.',
  );
  expect(providerCalls).toEqual([]);
  expect(creations).toEqual([]);
  await editor.getByRole('textbox', { name: 'Titel', exact: true }).fill('Neu geprüfte Schuhe');
  await editor
    .getByRole('textbox', { name: 'Beschreibung', exact: true })
    .fill('Vor dem Relisten angepasster Text.');
  await editor.getByRole('button', { name: 'KI-Bild erstellen & bearbeiten', exact: true }).click();
  await editor.getByRole('tab', { name: 'Optik', exact: true }).click();
  for (const [label, option] of [
    ['Auflösung', '1200 Pixel'],
    ['Filter', 'Weicher'],
    ['Weißer Rahmen', 'Klein'],
  ]) {
    await editor.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
  const photoPreview = editor.getByRole('img', {
    name: 'Vorschau für camera-original.jpg',
    exact: true,
  });
  await expect(photoPreview).toHaveJSProperty('naturalHeight', 1200);
  await editor.getByRole('button', { name: 'Fertig & zurück', exact: true }).click();
  await editor.getByRole('combobox', { name: 'Wartezeit nach dem Löschen', exact: true }).click();
  await page.getByRole('option', { name: '5 Min.', exact: true }).click();
  await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  // Der Relist-Entwurf entsteht beim Veröffentlichen; danach löscht der Auftrag das alte Inserat.
  await expect.poll(() => enqueues.length).toBe(1);
  expect(creations).toHaveLength(1);
  await expect(editor).toHaveCount(0);
  await expect(
    wardrobe.locator('article').filter({ hasText: 'Neu geprüfte Schuhe' }),
  ).toContainText('Wird vorbereitet');
  await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
  expect(draft.content).toMatchObject({
    title: 'Neu geprüfte Schuhe',
    description: 'Vor dem Relisten angepasster Text.',
  });
  expect(uploadedPhotos).toHaveLength(1);
  expect(uploadedPhotos[0]).toEqual(photo);
  expect(uploadedPhotos[0].includes(metadata)).toBe(true);
  expect(source.images[0].storagePath).toBe(originalPath);
  await expect(cover).toHaveAttribute('src', /^blob:/);
  // Die volle Maske arbeitet mit der gespeicherten Lesekopie, ohne Vinted erneut zu lesen.
  expect(providerCalls).toEqual([]);
  await checkPage(page, errors);
});
