import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import {
  listingFailureContext,
  MarketplaceBrowserHttpApi,
} from '../src/marketplace-browser-http-api.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';
import type { BrowserSessionScope } from '../src/marketplace-browser-session-broker.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';
import { SupabaseVintedListingCache } from '../src/supabase-vinted-listing-cache.ts';
import { VintedListingPhotoSource } from '../src/vinted-listing-photo-source.ts';
import { MarketplaceBrowserSessionEndedError } from '../src/marketplace-browser-session-broker.ts';
import { VintedRelistingEntryLockedError } from '../src/vinted-edit-access.ts';
import {
  BrowserActionFailedError,
  plainFailureMessage,
  unexpectedFailureDetail,
  VintedListingReadError,
} from '../src/vinted-listing-read-error.ts';
import {
  vintedListingUpdateFailure,
  vintedListingUpdateSteps,
  vintedListingUpdateStoppedBeforeSaving,
  type VintedListingUpdateStep,
} from '../src/vinted-browser-listing-update.ts';

const workspaceId = '46700000-0000-4000-8000-000000000001',
  connectionId = '46700000-0000-4000-8000-000000000002',
  entryId = '46700000-0000-4000-8000-000000000005';

test('reicht Verkaufsartikel nur mit gültiger Artikelkennung an den geschützten Fotoleser weiter', async () => {
  let calls = 0;
  const photos = new VintedListingPhotoSource({
    url: 'https://database.example',
    publishableKey: 'public-key',
  });
  photos.read = async (scope, id, photoUrl, saleItemId) => {
    calls++;
    assert.equal(scope.workspaceId, workspaceId);
    assert.equal(scope.connectionId, connectionId);
    assert.equal(id, entryId);
    assert.equal(photoUrl, 'https://images1.vinted.net/sale.jpg');
    assert.equal(saleItemId, '777');
    return { bytes: Buffer.from([255, 216, 255, 1, 255, 217]), mimeType: 'image/jpeg' };
  };
  const f = await fixture({ listingPhotos: photos });
  try {
    assert.equal((await f.photo('https://images1.vinted.net/sale.jpg', '777')).status, 200);
    for (const invalid of ['', 'sale-a', '0'])
      assert.equal((await f.photo('https://images1.vinted.net/sale.jpg', invalid)).status, 400);
    assert.equal(calls, 1);
  } finally {
    await f.close();
  }
});

test('bestätigt eine neue Vollbildvariante vor dem Fotoabruf durch die gespeicherte vollständige Quelle', async () => {
  const cover = 'https://images1.vinted.net/tc/fixtureA/f310/1788288106.webp';
  const full = listingCurrentContentFixture().photoUrls[0]!;
  const storedBody: Record<string, unknown> = { imageUrls: [cover] };
  let downloads = 0;
  const bytes = new Uint8Array([255, 216, 255, 1, 255, 217]);
  const cache = new SupabaseVintedListingCache({
    url: 'https://database.example',
    serviceRoleKey: 'server-only',
    fetch: async (input, init) => {
      assert.equal(
        new URL(String(input)).pathname,
        '/rest/v1/rpc/kleinanzeigen_cache_transfer_source',
      );
      const body = JSON.parse(String(init?.body));
      assert.equal(body.p_workspace_id, workspaceId);
      assert.equal(body.p_connection_id, connectionId);
      assert.equal(body.p_entry_id, entryId);
      storedBody['transferSource'] = body.p_source;
      return Response.json({ entryId, fingerprint: 'a'.repeat(64) });
    },
  });
  const photos = new VintedListingPhotoSource({
    url: 'https://database.example',
    publishableKey: 'public-key',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.href === full) {
        downloads++;
        assert.equal(new Headers(init?.headers).get('authorization'), null);
        return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
      }
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer user-token');
      assert.equal(url.searchParams.get('workspace_id'), 'eq.' + workspaceId);
      if (url.pathname.endsWith('/marketplace_connections'))
        return Response.json([
          { external_account_id: '123', status: 'connected', execution_mode: 'cloud' },
        ]);
      assert.equal(url.searchParams.get('connection_id'), 'eq.' + connectionId);
      assert.equal(url.searchParams.get('id'), 'eq.' + entryId);
      return Response.json([
        {
          external_id: '98765',
          ...(url.searchParams.get('select')?.includes('body') ? { body: storedBody } : {}),
        },
      ]);
    },
  });
  const f = await fixture({ listingCache: cache, listingPhotos: photos });
  try {
    assert.equal(
      (await f.photo(full)).ok,
      false,
      'Nicht gespeicherte Variante wird noch nicht geladen',
    );
    assert.equal(downloads, 0);
    assert.equal((await f.request({ workspaceId, connectionId, entryId })).status, 200);
    assert.deepEqual(
      (storedBody['transferSource'] as { photoReferences: string[] }).photoReferences,
      listingCurrentContentFixture().photoUrls,
    );
    const loaded = await f.photo(full);
    assert.equal(loaded.status, 200);
    assert.deepEqual(new Uint8Array(await loaded.arrayBuffer()), bytes);
    assert.equal(downloads, 1);
    assert.deepEqual(
      storedBody['imageUrls'],
      [cover],
      'Cover und bestätigte Vollbildquelle bleiben getrennt',
    );
  } finally {
    await f.close();
  }
});

test('speichert einen einzelnen Preis mit serverseitig gebundenem Artikel und lehnt Zusatzfelder ab', async () => {
  const f = await fixture();
  try {
    const input = {
      workspaceId,
      connectionId,
      entryId,
      expectedPriceCents: 2050,
      priceCents: 1000,
    };
    const response = await f.price(input);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'confirmed');
    assert.equal(f.opened(), 1);
    assert.equal(f.closed(), 1);
    for (const body of [
      { ...input, priceCents: 0 },
      { ...input, priceCents: 10.5 },
      { ...input, externalId: 'foreign' },
    ]) {
      assert.equal((await f.price(body)).status, 400);
    }
    assert.equal(f.opened(), 1);
  } finally {
    await f.close();
  }
});

test('Preisänderung wahrt Schreibrechte, Kontozuordnung und Konfliktstatus', async () => {
  for (const options of [{ readOnly: true }, { reassign: true }, { foreignItem: true }]) {
    const f = await fixture(options);
    try {
      const response = await f.price({
        workspaceId,
        connectionId,
        entryId,
        expectedPriceCents: 2050,
        priceCents: 1000,
      });
      if (options.foreignItem) {
        assert.equal(response.status, 200);
        assert.equal((await response.json()).status, 'conflict');
      } else assert.equal(response.ok, false);
    } finally {
      await f.close();
    }
  }
});

async function fixture(
  options: {
    deleteStatus?: 'confirmed' | 'failed' | 'outcome_unknown';
    missing?: boolean;
    readAccessOnly?: boolean;
    cacheFailure?: boolean;
    listingCache?: Pick<SupabaseVintedListingCache, 'save' | 'remove' | 'saveTransferSource'> &
      Partial<Pick<SupabaseVintedListingCache, 'saveContent'>>;
    listingPhotos?: VintedListingPhotoSource;
    readOnly?: boolean;
    foreignItem?: boolean;
    reassign?: boolean;
    waitForRead?: () => Promise<void>;
    failAtStep?: 'form' | 'photos';
    failClose?: boolean;
    failConfirm?: boolean;
    /** Das Speichern bricht im getrennten Browser beim Verschieben der Fotos ab. */
    failSave?: boolean;
    failPriceStep?: 'verify' | 'confirm';
    relistingLocked?: boolean;
    relistingLockedAfterOpen?: boolean;
  } = {},
) {
  let terminated = false,
    opened = 0,
    closed = 0,
    finishedActions = 0,
    reads = 0,
    reassigned = false;
  const targets: unknown[] = [];
  const browser: BrowserInfo = {
    version: () => 'fixture',
    deleteListing: async (account, item, authorize) => {
      targets.push(['delete', account, item]);
      if (options.reassign) reassigned = true;
      await authorize();
      return { status: options.deleteStatus ?? 'confirmed', step: 'verify' };
    },
    updateListingPrice: async (item, account, expected, price, authorize) => {
      targets.push(['price', item, account, expected, price]);
      if (options.failPriceStep)
        throw new BrowserActionFailedError(
          unexpectedFailureDetail(vintedListingUpdateFailure(options.failPriceStep)),
        );
      if (options.reassign) reassigned = true;
      await authorize();
      return options.foreignItem
        ? { status: 'conflict', priceCents: 1800 }
        : {
            status: 'confirmed',
            fields: { title: 'Aktueller Titel', description: 'Aktueller Text', price: '10,00' },
          };
    },
    updateListingContent: async (account, item, base, desired, authorize, photos) => {
      reads++;
      targets.push([account, item, base.priceCents, desired.priceCents]);
      if (photos) targets.push(['photos', photos.base.length, photos.desired]);
      // So kommt der Abbruch aus dem getrennten Browser an: nur die geprüfte Kurzbeschreibung.
      if (options.failSave)
        throw new BrowserActionFailedError(
          unexpectedFailureDetail(vintedListingUpdateFailure('photoMove')),
        );
      if (options.reassign) reassigned = true;
      await authorize();
      return options.foreignItem ? 'conflict' : 'confirmed';
    },
    updateListing: async (item, account, fields, authorize) => {
      targets.push(['edit', item, account, fields]);
      await authorize();
      return 'confirmed';
    },
    readListingContent: async (account, item, authorize) => {
      reads++;
      targets.push([account, item]);
      await options.waitForRead?.();
      if (options.failAtStep) throw new VintedListingReadError(options.failAtStep);
      if (options.reassign) reassigned = true;
      await authorize();
      return {
        ...listingCurrentContentFixture(),
        ...(options.foreignItem ? { externalId: '98766' } : {}),
      };
    },
  };
  const api = new MarketplaceBrowserHttpApi({
    users: { userId: () => Promise.resolve('46700000-0000-4000-8000-000000000003') },
    readOnly: options.readOnly,
    listingReadAccess: options.readAccessOnly
      ? { entry: async () => ({ externalId: '98765', accountId: '123' }) }
      : undefined,
    listingPhotos: options.listingPhotos,
    listingCache: options.listingCache ?? {
      save: async () => true,
      saveContent: async (scope, id, externalId, content, photoUrls) => {
        targets.push([
          'cached-content',
          scope.workspaceId,
          scope.connectionId,
          id,
          externalId,
          content,
          ...(photoUrls ? [photoUrls] : []),
        ]);
        return true;
      },
      remove: async (scope, id, externalId) => {
        targets.push(['removed-cache', scope.workspaceId, scope.connectionId, id, externalId]);
        if (options.cacheFailure) throw new Error('private cache detail');
      },
      saveTransferSource: async (scope, id, listing) => {
        targets.push([
          'cached-source',
          scope.userId,
          id,
          listing.externalAccountId,
          listing.externalId,
        ]);
        if (options.cacheFailure) throw new Error('private cache detail');
      },
    },
    edits:
      options.missing || options.readAccessOnly
        ? undefined
        : ({
            entry: (
              scope: BrowserSessionScope,
              kind: string,
              id?: string,
              mode?: 'read' | 'write',
            ) => {
              if (
                mode === 'write' &&
                (options.relistingLocked || (options.relistingLockedAfterOpen && opened > 0))
              )
                return Promise.reject(new VintedRelistingEntryLockedError());
              targets.push([
                scope.workspaceId,
                scope.connectionId,
                scope.userAccessToken,
                kind,
                id,
              ]);
              // Der vierte Kontoabgleich ist die Bestätigung nach dem Lesen.
              if (options.failConfirm && reads === 1 && targets.length >= 4)
                return Promise.reject(new Error('Kontozugriff nicht bestätigt'));
              return Promise.resolve({
                externalId: '98765',
                accountId: reassigned ? '124' : '123',
              });
            },
          } as unknown as import('../src/vinted-edit-access.ts').VintedEditAccess),
    broker: {
      open: (scope) => {
        if (scope.workspaceId !== workspaceId || scope.connectionId !== connectionId)
          return Promise.reject(new Error('private denied detail'));
        terminated = false;
        opened++;
        return Promise.resolve('46700000-0000-4000-8000-000000000004');
      },
      // Wie der echte Broker: jeder Fehler der Aktion wird durch „Sitzung unterbrochen“ ersetzt.
      run: <T>(
        _scope: BrowserSessionScope,
        _id: string,
        operation: (browser: BrowserInfo) => Promise<T>,
      ) =>
        operation(browser).catch((error: unknown) => {
          if (options.failAtStep || options.failSave || options.relistingLockedAfterOpen) {
            terminated = true;
            throw new MarketplaceBrowserSessionEndedError('interrupted', {
              isSessionClosed: true,
            });
          }
          throw error;
        }),
      finishAction: () => {
        finishedActions++;
        closed++;
        if (terminated) return Promise.reject(new Error('Sitzungszugriff verweigert'));
        return options.failClose && closed === 1
          ? Promise.reject(new Error('private stop detail 42'))
          : Promise.resolve();
      },
      close: () => {
        closed++;
        if (terminated) return Promise.reject(new Error('Sitzungszugriff verweigert'));
        return options.failClose && closed === 1
          ? Promise.reject(new Error('private stop detail 42'))
          : Promise.resolve();
      },
    },
  });
  const server = api.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    finishedActions: () => finishedActions,
    photo: (photoUrl: string, saleItemId?: string) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/photo/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          connectionId,
          entryId,
          photoUrl,
          ...(saleItemId !== undefined ? { saleItemId } : {}),
        }),
      }),
    remove: (body: unknown) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/delete`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    price: (body: unknown) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/price/save`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    save: (body: unknown) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/content/save`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    edit: (body: unknown) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/edit/save`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    request: (body: unknown) =>
      fetch(`http://127.0.0.1:${address.port}/marketplace-browser/listings/content/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
    opened: () => opened,
    closed: () => closed,
    reads: () => reads,
    targets,
  };
}

test('relisting locks reject all listing writes before browser start and survive broker masking on renewed authorization', async () => {
  const base = listingCurrentContentFixture().content;
  for (const afterOpen of [false, true]) {
    for (const route of ['save', 'price', 'edit', 'remove'] as const) {
      const f = await fixture({ relistingLocked: !afterOpen, relistingLockedAfterOpen: afterOpen });
      try {
        const body = {
          workspaceId,
          connectionId,
          entryId,
          ...(route === 'save' ? { base, content: { ...base, title: 'Changed' } } : {}),
          ...(route === 'price' ? { expectedPriceCents: 2050, priceCents: 1000 } : {}),
          ...(route === 'edit'
            ? { fields: { title: 'Changed', description: 'Text', price: '10,00' } }
            : {}),
        };
        const response = await f[route](body);
        assert.equal(response.status, 409, `${route}: afterOpen=${afterOpen}`);
        assert.deepEqual(await response.json(), { code: 'vinted_listing_relisting_locked' });
        assert.equal(f.opened(), afterOpen ? 1 : 0);
        assert.equal(
          f.targets.some(
            (target) =>
              Array.isArray(target) && ['saved-cache', 'removed-cache'].includes(String(target[0])),
          ),
          false,
        );
        assert.equal((await f.request({ workspaceId, connectionId, entryId })).status, 200);
      } finally {
        await f.close();
      }
    }
  }
});

test('content HTTP read resolves account and item from the own entry and releases its browser', async () => {
  const f = await fixture();
  try {
    const response = await f.request({ workspaceId, connectionId, entryId });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { listing: listingCurrentContentFixture() });
    assert.deepEqual(f.targets[0], [
      workspaceId,
      connectionId,
      'user-token',
      'publication',
      entryId,
    ]);
    assert.ok(f.targets.some((target) => JSON.stringify(target) === '["123","98765"]'));
    assert.equal(f.opened(), 1);
    assert.equal(f.closed(), 1);
  } finally {
    await f.close();
  }
});

test('content HTTP read rejects client supplied targets, invalid entries and foreign scope before browser reads', async () => {
  const f = await fixture();
  try {
    for (const body of [
      { workspaceId, connectionId, entryId: '98765' },
      { workspaceId, connectionId, entryId: null },
      { workspaceId, connectionId, entryId, externalId: '98765' },
      { workspaceId, connectionId, entryId, accountId: '123' },
    ])
      assert.equal((await f.request(body)).status, 400);
    assert.equal(
      (
        await f.request({
          workspaceId: '46700000-0000-4000-8000-000000000009',
          connectionId,
          entryId,
        })
      ).status,
      409,
    );
    assert.equal(f.reads(), 0);
    assert.equal(f.opened(), 0);
  } finally {
    await f.close();
  }
});

test('content HTTP read cannot return a foreign item, a reassigned account or an unsupported reader', async () => {
  for (const options of [
    { foreignItem: true },
    { reassign: true },
    { missing: true },
    { readOnly: true },
  ]) {
    const f = await fixture(options);
    try {
      const response = await f.request({ workspaceId, connectionId, entryId });
      assert.equal(response.status, options.missing ? 503 : options.readOnly ? 403 : 409);
      assert.doesNotMatch(await response.text(), /private denied detail|user-token|Meine Schuhe/);
      assert.equal(f.closed(), options.missing || options.readOnly ? 0 : 1);
    } finally {
      await f.close();
    }
  }
});

test('content HTTP read rejects a concurrent request and permits another after cleanup', async () => {
  let release!: () => void, started!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reading = new Promise<void>((resolve) => {
    started = resolve;
  });
  const f = await fixture({
    waitForRead: () => {
      started();
      return waiting;
    },
  });
  const pending = f.request({ workspaceId, connectionId, entryId });
  try {
    await reading;
    assert.equal((await f.request({ workspaceId, connectionId, entryId })).status, 429);
    assert.equal(f.opened(), 1);
    release();
    assert.equal((await pending).status, 200);
    assert.equal((await f.request({ workspaceId, connectionId, entryId })).status, 200);
    assert.equal(f.closed(), 2);
  } finally {
    release();
    await pending;
    await f.close();
  }
});

test('content HTTP save writes only for the own entry and passes conflicts through unchanged', async () => {
  const base = listingCurrentContentFixture().content,
    content = { ...base, priceCents: 1800 };
  const f = await fixture();
  try {
    const response = await f.save({ workspaceId, connectionId, entryId, base, content });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'confirmed' });
    assert.ok(f.targets.some((target) => JSON.stringify(target) === '["123","98765",2050,1800]'));
    assert.deepEqual(
      f.targets.find((target) => Array.isArray(target) && target[0] === 'cached-content'),
      ['cached-content', workspaceId, connectionId, entryId, '98765', content],
    );
    assert.equal(f.closed(), 1);
    for (const body of [
      { workspaceId, connectionId, entryId, base },
      { workspaceId, connectionId, entryId, base, content, externalId: '98765' },
      { workspaceId, connectionId, entryId, base, content: { ...content, priceCents: 0 } },
      { workspaceId, connectionId, entryId, base, content: { ...content, token: 'private' } },
      { workspaceId, connectionId, entryId: '98765', base, content },
    ])
      assert.equal((await f.save(body)).status, 400);
    assert.equal(f.reads(), 1);
  } finally {
    await f.close();
  }
  const conflict = await fixture({ foreignItem: true });
  try {
    const response = await conflict.save({ workspaceId, connectionId, entryId, base, content });
    assert.deepEqual(await response.json(), { status: 'conflict' });
  } finally {
    await conflict.close();
  }
  for (const options of [{ reassign: true }, { missing: true }, { readOnly: true }]) {
    const rejected = await fixture(options);
    try {
      const response = await rejected.save({ workspaceId, connectionId, entryId, base, content });
      assert.equal(response.status, options.missing ? 503 : options.readOnly ? 403 : 409);
    } finally {
      await rejected.close();
    }
  }
});

test('content HTTP read names the failing step although the session broker replaces every error', async () => {
  for (const step of ['form', 'photos'] as const) {
    const f = await fixture({ failAtStep: step });
    try {
      const response = await f.request({ workspaceId, connectionId, entryId });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { code: 'vinted_listing_read_failed', step });
      assert.equal(f.closed(), 1);
    } finally {
      await f.close();
    }
  }
});

async function capturedListingFailures(
  action: () => Promise<void>,
  event = 'marketplace_listing_request_failed',
): Promise<unknown[]> {
  const original = process.stderr.write.bind(process.stderr);
  const lines: unknown[] = [];
  process.stderr.write = ((chunk: unknown) => {
    try {
      const value: unknown = JSON.parse(String(chunk));
      if (value && typeof value === 'object' && 'event' in value && value.event === event)
        lines.push(value);
    } catch {
      // Fremde Ausgaben bleiben unberührt.
    }
    return true;
  }) as typeof process.stderr.write;
  try {
    await action();
  } finally {
    process.stderr.write = original;
  }
  return lines;
}

test('content HTTP read logs the fixed phase of a failure outside the reader without private text', async () => {
  for (const [options, phase, detail] of [
    [{ failClose: true }, 'close', 'Error'],
    [{ failConfirm: true }, 'confirm', 'Error: Kontozugriff nicht bestätigt'],
  ] as const) {
    const f = await fixture(options);
    try {
      const lines = await capturedListingFailures(async () => {
        const response = await f.request({ workspaceId, connectionId, entryId });
        assert.equal(response.ok, false);
        await response.arrayBuffer();
      });
      assert.deepEqual(lines, [
        {
          event: 'marketplace_listing_request_failed',
          route: 'content/read',
          reason: 'failed',
          phase,
          kind: 'Error',
          detail,
        },
      ]);
      assert.equal(JSON.stringify(lines).includes('private'), false);
    } finally {
      await f.close();
    }
  }
});

test('content HTTP save logs the step of an aborted save before the broker replaces the error', async () => {
  const base = listingCurrentContentFixture().content;
  // Jede Abschnittsmeldung besteht nur aus gewöhnlichen Wörtern, sonst entfiele sie im Protokoll.
  for (const step of Object.keys(vintedListingUpdateSteps) as VintedListingUpdateStep[])
    assert.match(vintedListingUpdateFailure(step).message, plainFailureMessage);
  // Beim Gegenlesen kommt hinzu, woran es lag: ein Schritt des Lesens oder die Art der Abweichung.
  for (const detail of ['changed', 'values', 'inhalt', 'fotos', 'knopf'] as const)
    assert.match(vintedListingUpdateFailure('verify', detail).message, plainFailureMessage);
  assert.equal(
    vintedListingUpdateFailure('verify', 'changed').message,
    'Speichern abgebrochen bei gegenlesen changed',
  );
  // Nur ein Abschnitt vor dem Speichern belegt, dass bei Vinted nichts geändert wurde.
  const stopped = (error: Error) =>
    vintedListingUpdateStoppedBeforeSaving(unexpectedFailureDetail(error));
  assert.equal(stopped(vintedListingUpdateFailure('verify', 'changed')), true);
  assert.equal(stopped(vintedListingUpdateFailure('photoMove')), true);
  assert.equal(stopped(vintedListingUpdateFailure('save')), false);
  assert.equal(stopped(vintedListingUpdateFailure('confirm')), false);
  assert.equal(stopped(new Error('Browsersitzung unterbrochen')), false);
  const f = await fixture({ failSave: true });
  try {
    const lines = await capturedListingFailures(async () => {
      const response = await f.save({ workspaceId, connectionId, entryId, base, content: base });
      // Der Abbruch lag vor dem Speichern: Die Antwort sagt eindeutig, dass nichts geändert wurde.
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { code: 'vinted_listing_not_saved' });
    }, 'marketplace_listing_read_detail');
    assert.deepEqual(lines, [
      {
        event: 'marketplace_listing_read_detail',
        route: 'content/save',
        origin: 'browser',
        detail: 'Error: Speichern abgebrochen bei fotos verschieben',
      },
    ]);
    assert.equal(f.closed(), 1);
  } finally {
    await f.close();
  }
});

test('listing failure context names an ended session and keeps reader steps untouched', () => {
  assert.deepEqual(
    listingFailureContext(new MarketplaceBrowserSessionEndedError('interrupted'), 'read'),
    {
      phase: 'read',
      kind: 'MarketplaceBrowserSessionEndedError',
      sessionEnd: 'interrupted',
      detail: 'Error: Browsersitzung unterbrochen',
    },
  );
  assert.deepEqual(listingFailureContext(new VintedListingReadError('form'), 'read'), {
    phase: 'read',
  });
  assert.deepEqual(listingFailureContext('text', undefined), { detail: 'Unknown' });
});

test('content HTTP save passes a photo arrangement on and rejects anything but known photos', async () => {
  const base = listingCurrentContentFixture().content;
  const photoA = 'https://images1.vinted.net/tc/fixtureA/f800/1.webp',
    photoB = 'https://images1.vinted.net/tc/fixtureB/f800/2.webp';
  const f = await fixture();
  try {
    const response = await f.save({
      workspaceId,
      connectionId,
      entryId,
      base,
      content: base,
      photos: { base: [photoA, photoB], desired: [photoB] },
    });
    assert.equal(response.status, 200);
    assert.ok(
      f.targets.some(
        (target) => JSON.stringify(target) === JSON.stringify(['photos', 2, [photoB]]),
      ),
    );
    assert.deepEqual(
      f.targets.find((target) => Array.isArray(target) && target[0] === 'cached-content'),
      ['cached-content', workspaceId, connectionId, entryId, '98765', base, [photoB]],
    );
    for (const photos of [
      { base: [photoA], desired: [photoB] },
      { base: [photoA], desired: [] },
      { base: ['https://example.org/a.webp'], desired: ['https://example.org/a.webp'] },
      'text',
    ])
      assert.equal(
        (await f.save({ workspaceId, connectionId, entryId, base, content: base, photos })).status,
        400,
        JSON.stringify(photos),
      );
    assert.equal(f.reads(), 1);
  } finally {
    await f.close();
  }
});

test('vollständige Quellübernahme speichert nach Kontoprüfung und benötigt keine Vinted-Schreibfreigabe', async () => {
  const f = await fixture({ readAccessOnly: true });
  try {
    const response = await f.request({ workspaceId, connectionId, entryId });
    assert.equal(response.status, 200);
    assert.ok(
      f.targets.some(
        (target) =>
          JSON.stringify(target) ===
          JSON.stringify([
            'cached-source',
            '46700000-0000-4000-8000-000000000003',
            entryId,
            '123',
            '98765',
          ]),
      ),
    );
    const saved = await f.save({ workspaceId, connectionId, entryId });
    assert.equal(saved.status, 503);
  } finally {
    await f.close();
  }
});
test('fehlgeschlagene Quellablage meldet keine erfolgreiche gesicherte Übernahme', async () => {
  const f = await fixture({ cacheFailure: true });
  try {
    const response = await f.request({ workspaceId, connectionId, entryId });
    assert.notEqual(response.status, 200);
    assert.doesNotMatch(await response.text(), /private cache detail|user-token/);
    assert.equal(f.closed(), 1);
  } finally {
    await f.close();
  }
});

test('Preisdialog bewahrt den Abbruchschritt vor dem Sitzungsbroker und meldet nur belegte Abbrüche als nicht gespeichert', async () => {
  for (const step of ['verify', 'confirm'] as const) {
    const f = await fixture({ failPriceStep: step });
    try {
      const lines = await capturedListingFailures(async () => {
        const response = await f.price({
          workspaceId,
          connectionId,
          entryId,
          expectedPriceCents: 2050,
          priceCents: 1675,
        });
        assert.equal(response.ok, false);
        const body = await response.json();
        assert.equal(body.code === 'vinted_listing_not_saved', step === 'verify');
      }, 'marketplace_listing_read_detail');
      assert.deepEqual(lines, [
        {
          event: 'marketplace_listing_read_detail',
          route: 'price/save',
          origin: 'browser',
          detail: unexpectedFailureDetail(vintedListingUpdateFailure(step)),
        },
      ]);
    } finally {
      await f.close();
    }
  }
});

test('Löschen bindet das eigene Inserat serverseitig und entfernt den Cache nur nach Bestätigung', async () => {
  for (const status of ['confirmed', 'failed', 'outcome_unknown'] as const) {
    const f = await fixture({ deleteStatus: status });
    try {
      const response = await f.remove({ workspaceId, connectionId, entryId });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status });
      assert.deepEqual(
        f.targets.filter((t) => Array.isArray(t) && t[0] === 'delete'),
        [['delete', '123', '98765']],
      );
      assert.equal(
        f.targets.filter((t) => Array.isArray(t) && t[0] === 'removed-cache').length,
        status === 'confirmed' ? 1 : 0,
      );
      assert.equal(f.closed(), 1);
    } finally {
      await f.close();
    }
  }
});
test('Löschen lehnt fremde Ziele und fehlende Rechte ab und wiederholt keinen Anbieteraufruf', async () => {
  for (const options of [{ readOnly: true }, { reassign: true }]) {
    const f = await fixture(options);
    try {
      const response = await f.remove({ workspaceId, connectionId, entryId });
      assert.equal(response.ok, false);
      assert.equal(
        f.targets.some((t) => Array.isArray(t) && t[0] === 'removed-cache'),
        false,
      );
    } finally {
      await f.close();
    }
  }
  const f = await fixture();
  try {
    for (const body of [
      { workspaceId, connectionId, entryId, externalId: 'foreign' },
      { workspaceId, connectionId, entryId: '98765' },
    ])
      assert.equal((await f.remove(body)).status, 400);
    assert.equal(f.opened(), 0);
  } finally {
    await f.close();
  }
});
test('Bestätigte Löschung bleibt bei ausstehendem Cache oder Browserabbau bestätigt', async () => {
  const f = await fixture({ cacheFailure: true, failClose: true });
  try {
    const response = await f.remove({ workspaceId, connectionId, entryId });
    assert.deepEqual(await response.json(), {
      status: 'confirmed',
      cache: 'pending',
      cleanup: 'pending',
    });
    assert.equal(f.targets.filter((t) => Array.isArray(t) && t[0] === 'delete').length, 1);
  } finally {
    await f.close();
  }
});

test('Inseratabruf gibt die Aktionssitzung über finishAction für Folgeaktionen frei statt sie sofort zu schließen', async () => {
  const f = await fixture();
  try {
    const response = await f.request({ workspaceId, connectionId, entryId });
    assert.equal(response.status, 200);
    assert.equal(f.finishedActions(), 1);
    assert.equal(f.closed(), 1);
  } finally {
    await f.close();
  }
});
