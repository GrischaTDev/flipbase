import { parseVintedAccountImport } from '../src/vinted-account-import.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SupabaseVintedImportWriter } from '../src/supabase-vinted-import-writer.ts';

const scope = {
  workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  connectionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  userAccessToken: 'user-token',
};

test('liest Gesprächsversionen nur für die aktive Sitzung und das gebundene Konto', async () => {
  const calls: URL[] = [];
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async (input) => {
      const url = new URL(String(input));
      calls.push(url);
      if (url.pathname.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      return Response.json([
        {
          external_id: '51',
          body: {
            sourceUpdatedAt: '2026-09-28T09:00:00Z',
            detailCheckedAt: '2026-09-28T09:30:00Z',
            saleTrackingVersion: 1,
            shippingCarrier: { shipmentId: '987', name: 'DHL' },
            text: 'Letzte Nachricht',
            occurredAt: '2026-09-28T09:20:00Z',
            itemId: '81',
            buyerConversationId: '51',
            partnerId: '91',
            itemTitle: 'Saved article',
            itemImageUrl: 'https://images.example.test/article.jpg',
            itemPrice: 24,
            itemCurrency: 'EUR',
            transactionStatus: 'Offer received',
          },
        },
      ]);
    },
  });
  const versions = await writer.conversationVersions(scope, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
  assert.equal(versions.length, 1);
  assert.equal(versions[0]?.text, 'Letzte Nachricht');
  assert.equal(versions[0]?.itemTitle, 'Saved article');
  assert.equal(versions[0]?.itemPrice, 24);
  assert.equal(versions[0]?.buyerConversationId, '51');
  assert.equal(versions[0]?.partnerId, '91');
  assert.equal(versions[0]?.saleTrackingVersion, 1);
  assert.deepEqual(versions[0]?.shippingCarrier, { shipmentId: '987', name: 'DHL' });
  assert.equal(calls[1]?.searchParams.get('workspace_id'), `eq.${scope.workspaceId}`);
  assert.equal(calls[1]?.searchParams.get('connection_id'), `eq.${scope.connectionId}`);
  assert.equal(calls[1]?.searchParams.get('kind'), 'eq.conversation');
});

const sessionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const snapshot = {
  identity: { id: '123', username: 'testkonto' },
  observedAt: '2026-09-28T10:00:00Z',
  entries: [],
  areas: {
    profile: { status: 'complete' },
    publications: { status: 'complete' },
    conversations: { status: 'complete' },
    messages: { status: 'partial' },
    sales: { status: 'partial' },
    feedback: { status: 'failed', failure: 'network' },
  },
} satisfies import('../src/vinted-account-import-contracts.ts').VintedAccountImport;
const counts = { profile: 1, publication: 0, conversation: 0, message: 0, sale: 0 };

test('ergänzt den bestätigten Versanddienst nur an einem passenden vorhandenen Schein', async () => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const absoluteExpiresAt = new Date(Date.now() + 600_000).toISOString();
  const accountAction = {
    sessionId,
    actionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    claimToken: '11111111-1111-4111-8111-111111111111',
    workerId: '22222222-2222-4222-8222-222222222222',
    workerEpoch: 2,
    runnerId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    expiresAt,
    absoluteExpiresAt,
  };
  const patch: URL[] = [];
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('marketplace_account_action_check'))
        return Response.json({
          active: true,
          sessionId,
          expiresAt,
          absoluteExpiresAt,
          target: {
            accountId: '123',
            externalId: '51',
            entryId: null,
            entryKind: 'conversation',
            body: null,
          },
        });
      if (url.pathname.endsWith('marketplace_apply_vinted_import'))
        return Response.json({ ...counts, sale: 1 });
      assert.equal(init?.method, 'PATCH');
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer server-token');
      assert.deepEqual(JSON.parse(String(init.body)), { carrier_name: 'DHL' });
      patch.push(url);
      return new Response(null, { status: 204 });
    },
  });
  await writer.write({ ...scope, userAccessToken: '', accountAction }, sessionId, {
    ...snapshot,
    entries: [
      {
        kind: 'sale',
        externalId: '71',
        sortAt: snapshot.observedAt,
        body: { sellerId: '123', shipmentId: '987', shippingCarrierName: 'DHL' },
      },
    ],
  });
  assert.equal(patch.length, 1);
  assert.equal(patch[0]?.pathname, '/rest/v1/marketplace_shipping_labels');
  assert.deepEqual(Object.fromEntries(patch[0]!.searchParams), {
    workspace_id: `eq.${scope.workspaceId}`,
    connection_id: `eq.${scope.connectionId}`,
    external_transaction_id: 'eq.71',
    external_shipment_id: 'eq.987',
    carrier_name: 'is.null',
  });
});

test('imports a durable read only through the bound operation and fenced server RPC', async () => {
  const readScope = {
    ...scope,
    userAccessToken: '',
    syncRead: {
      operationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      runnerId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      workerEpoch: 2,
      sessionId,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  };
  const paths: string[] = [];
  let importBody: unknown;
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer server-token');
      if (path.endsWith('marketplace_sync_check'))
        return Response.json({
          active: true,
          sessionId,
          expiresAt: readScope.syncRead.expiresAt,
          absoluteExpiresAt: readScope.syncRead.absoluteExpiresAt,
        });
      importBody = JSON.parse(String(init?.body));
      return Response.json(counts);
    },
  });
  assert.deepEqual(await writer.write(readScope, sessionId, snapshot), counts);
  assert.deepEqual(paths, [
    '/rest/v1/rpc/marketplace_sync_check',
    '/rest/v1/rpc/marketplace_apply_vinted_sync_import',
  ]);
  assert.deepEqual(importBody, {
    p_operation_id: readScope.syncRead.operationId,
    p_runner_id: readScope.syncRead.runnerId,
    p_worker_epoch: 2,
    p_session_id: sessionId,
    p_snapshot: snapshot,
  });
});
function writerWithRpc(
  rpc: (init?: RequestInit) => Response | Promise<Response>,
  calls: string[] = [],
) {
  return new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      if (path.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      if (path.endsWith('marketplace_apply_vinted_import')) return rpc(init);
      throw new Error('Unabhängige Tabellen-Schreiboperation ist nicht erlaubt');
    },
  });
}
test('übernimmt Daten, Bereichsergebnisse und Eigentümer in genau einer Worker-Transaktion', async () => {
  const calls: string[] = [];
  const writer = writerWithRpc((init) => {
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer server-token');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_session_id: sessionId,
      p_user_id: scope.userId,
      p_snapshot: snapshot,
    });
    assert.equal(String(init?.body).includes(scope.userAccessToken), false);
    return Response.json(counts);
  }, calls);
  assert.deepEqual(await writer.write(scope, sessionId, snapshot), counts);
  assert.deepEqual(calls, [
    '/rest/v1/rpc/marketplace_browser_session_check',
    '/rest/v1/rpc/marketplace_apply_vinted_import',
  ]);
});
test('RPC-Ablehnung führt zu keinem nachfolgenden Teil-Schreibversuch', async () => {
  const calls: string[] = [];
  const writer = writerWithRpc(
    () => Response.json({ message: 'private-database-response' }, { status: 403 }),
    calls,
  );
  await assert.rejects(writer.write(scope, sessionId, snapshot));
  assert.equal(calls.length, 2);
});

test('fehlerhafte oder fehlende RPC-Zähler bestätigen keine Speicherung', async () => {
  for (const result of [
    { profile: 1 },
    { ...counts, message: -1 },
    { ...counts, sale: 0.5 },
    { ...counts, publication: '1' },
  ]) {
    await assert.rejects(
      writerWithRpc(() => Response.json(result)).write(scope, sessionId, snapshot),
    );
  }
});
test('abgelaufener Zugriff verhindert den Transaktionsaufruf', async () => {
  let requests = 0;
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async () => {
      requests++;
      return Response.json({ active: false });
    },
  });
  await assert.rejects(writer.write(scope, sessionId, snapshot), /Kontozugriff abgelaufen/);
  assert.equal(requests, 1);
});

test('publication cache remains bound to the active account and keeps exact and approximate dates separate', async () => {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  const age = { value: 2, unit: 'day', observedAt: '2026-10-15T10:00:00Z' };
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, init });
      if (url.pathname.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      return Response.json([
        {
          external_id: '41',
          body: {
            publicationState: 'active',
            createdAt: '2026-10-01T10:00:00Z',
            occurredAt: null,
            publicationAge: age,
            publicationAgeCheckedAt: age.observedAt,
            textState: 'loaded',
            text: 'Gespeicherte Beschreibung',
            descriptionReadAt: '2026-11-02T10:00:00Z',
            descriptionSourceUpdatedAt: '2026-11-01T10:00:00Z',
            listingContent: listingCurrentContentFixture().content,
            listingDetailsReadAt: '2026-11-02T10:00:00Z',
            listingDetailsSourceUpdatedAt: '2026-11-01T10:00:00Z',
          },
        },
      ]);
    },
  });
  assert.deepEqual(await writer.publicationVersions(scope, sessionId), [
    {
      externalId: '41',
      publicationState: 'active',
      createdAt: '2026-10-01T10:00:00Z',
      occurredAt: null,
      publicationAge: age,
      checkedAt: age.observedAt,
      description: 'Gespeicherte Beschreibung',
      descriptionReadAt: '2026-11-02T10:00:00Z',
      descriptionSourceUpdatedAt: '2026-11-01T10:00:00Z',
      listingContent: listingCurrentContentFixture().content,
      listingDetailsReadAt: '2026-11-02T10:00:00Z',
      listingDetailsSourceUpdatedAt: '2026-11-01T10:00:00Z',
    },
  ]);
  assert.equal(calls[1]?.url.pathname, '/rest/v1/rpc/marketplace_publication_versions');
  assert.equal(calls[1]?.init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), {
    p_workspace_id: scope.workspaceId,
    p_connection_id: scope.connectionId,
    p_session_id: sessionId,
  });
  assert.equal(new Headers(calls[1]?.init?.headers).get('Authorization'), 'Bearer server');
});

test('publication versions prefer confirmed Flipbase times and include publications without an existing cache', async () => {
  const publishedAt = '2026-10-01T10:00:00.000Z';
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input) => {
      if (String(input).endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      return Response.json([
        {
          external_id: '41',
          body: { occurredAt: '2026-10-02T10:00:00Z' },
          flipbase_published_at: publishedAt,
        },
        { external_id: '42', body: {}, flipbase_published_at: publishedAt },
      ]);
    },
  });
  assert.deepEqual(
    await writer.publicationVersions(scope, sessionId),
    ['41', '42'].map((externalId) => ({
      externalId,
      publicationState: 'unknown',
      createdAt: null,
      occurredAt: publishedAt,
      publicationAge: null,
      checkedAt: null,
    })),
  );
});

test('publication cache never promotes legacy creation timestamps or invalid states to confirmed publication evidence', async () => {
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input) => {
      if (String(input).endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      return Response.json([
        {
          external_id: '41',
          body: {
            occurredAt: '2026-10-01T10:00:00Z',
            createdAt: '2026-10-01T10:00:00Z',
            publicationState: 'draft',
          },
        },
        {
          external_id: '42',
          body: {
            occurredAt: '2026-10-01T10:00:00Z',
            createdAt: false,
            publicationState: 'published',
          },
        },
      ]);
    },
  });
  assert.deepEqual(await writer.publicationVersions(scope, sessionId), [
    {
      externalId: '41',
      publicationState: 'draft',
      createdAt: '2026-10-01T10:00:00Z',
      occurredAt: null,
      publicationAge: null,
      checkedAt: null,
    },
    {
      externalId: '42',
      publicationState: 'unknown',
      createdAt: null,
      occurredAt: null,
      publicationAge: null,
      checkedAt: null,
    },
  ]);
});

test('publication versions reject an inactive session before accessing publication history', async () => {
  const calls: string[] = [];
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input) => {
      calls.push(String(input));
      return Response.json({ active: false });
    },
  });
  await assert.rejects(writer.publicationVersions(scope, sessionId), /Kontozugriff abgelaufen/);
  assert.equal(calls.length, 1);
});

test('pending unavailable revisions retain prior chat activity across the persisted cloud cache', async () => {
  const activityAt = '2026-10-03T08:00:00.000Z';
  const sourceUpdatedAt = '2026-10-04T09:45:00.000Z';
  const conversation = {
    id: 51,
    updated_at: sourceUpdatedAt,
    description: 'Dieser Artikel ist nicht mehr verfügbar.',
  };
  const parse = (
    versions: import('../src/vinted-account-import-contracts.ts').VintedConversationVersion[],
  ) =>
    parseVintedAccountImport(
      { id: '123', username: 'testkonto' },
      { user: { id: 123 } },
      [],
      [conversation],
      [],
      '2026-10-04T10:00:00.000Z',
      versions,
    ).entries.find((entry) => entry.kind === 'conversation');
  const first = parse([
    {
      externalId: '51',
      sourceUpdatedAt: activityAt,
      detailCheckedAt: '2026-10-03T08:30:00.000Z',
      occurredAt: activityAt,
      text: 'Passt, danke!',
    },
  ]);
  assert.equal(first?.body['detailCheckedAt'], null);
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async (input) =>
      new URL(String(input)).pathname.endsWith('marketplace_browser_session_check')
        ? Response.json({
            active: true,
            id: sessionId,
            workspaceId: scope.workspaceId,
            connectionId: scope.connectionId,
          })
        : Response.json([{ external_id: '51', body: first?.body }]),
  });
  const versions = await writer.conversationVersions(scope, sessionId);
  assert.equal(versions.length, 1);
  assert.equal(versions[0]?.detailCheckedAt, null);
  const second = parse(versions);
  assert.equal(second?.body['text'], 'Passt, danke!');
  assert.equal(second?.body['occurredAt'], activityAt);
  assert.equal(second?.sortAt, activityAt);
  assert.equal(second?.body['detailCheckedAt'], null);
});

test('keeps the account restriction probe out of the database import', async () => {
  const writes: Record<string, unknown>[] = [];
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      writes.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json(counts);
    },
  });
  await writer.write(scope, sessionId, {
    ...snapshot,
    accountRestrictionProbe: { source: 'profile', fields: { is_account_banned: false } },
  });
  assert.deepEqual(writes[0]?.['p_snapshot'], snapshot);
});

test('persists a selling tree only after the authorized account import and keeps it out of the import contract', async () => {
  const categories = [
    { id: 5496, parentId: null, title: 'Modeaccessoires', path: 'Modeaccessoires', isLeaf: false },
    { id: 5555, parentId: 5496, title: 'Schals', path: 'Modeaccessoires > Schals', isLeaf: true },
  ];
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      writes.push({ path, body });
      return path.endsWith('marketplace_save_vinted_selling_tree')
        ? new Response(null, { status: 204 })
        : Response.json(counts);
    },
  });
  assert.deepEqual(
    await writer.write(scope, sessionId, { ...snapshot, sellingCategories: categories }),
    counts,
  );
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0]?.body.p_snapshot, snapshot);
  assert.deepEqual(writes[1]?.body, {
    p_workspace_id: scope.workspaceId,
    p_connection_id: scope.connectionId,
    p_external_account_id: '123',
    p_observed_at: snapshot.observedAt,
    p_categories: categories,
  });
});

test('stores collected category choices after the account import without changing its contract', async () => {
  const schema = listingCurrentContentFixture().schema;
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      writes.push({ path, body });
      if (path.endsWith('marketplace_save_vinted_category_fields'))
        return new Response('nope', { status: 500 });
      return Response.json(counts);
    },
  });
  assert.deepEqual(
    await writer.write(scope, sessionId, {
      ...snapshot,
      listingReadFailures: ['accessory_department_parse'],
      categoryFields: [
        {
          ...schema,
          fields: [
            ...schema.fields,
            {
              field: 'accessory_department' as const,
              sizeGroupId: null,
              choices: [
                { id: 576, label: 'Damen', selected: true, disabled: false, sizeGroupId: null },
              ],
            },
          ],
        },
        schema,
      ],
    }),
    counts,
    'a failed choice cache keeps the confirmed import',
  );
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0]?.body.p_snapshot, snapshot);
  assert.equal(writes[1]?.body.p_external_account_id, '123');
  assert.equal((writes[1]?.body.p_fields as typeof schema).categoryId, schema.categoryId);
});

test('freshSellingTreeAccountId returns the confirmed account id only when the selling tree snapshot is younger than 24 hours', async () => {
  const now = Date.parse('2026-11-15T12:00:00.000Z');
  for (const [observedAt, accountId, expected] of [
    ['2026-11-15T06:00:00.000Z', '123', '123'],
    ['2026-11-14T12:00:00.000Z', '123', null],
    ['2026-11-14T11:59:59.000Z', '123', null],
    ['2026-11-15T12:05:00.000Z', '123', null],
    ['2026-11-15T06:00:00.000Z', 'invalid', null],
  ] as const) {
    const writer = new SupabaseVintedImportWriter({
      url: 'https://db.example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('marketplace_browser_session_check'))
          return Response.json({
            active: true,
            id: sessionId,
            workspaceId: scope.workspaceId,
            connectionId: scope.connectionId,
          });
        assert.equal(url.pathname, '/rest/v1/vinted_selling_category_snapshots');
        assert.equal(url.searchParams.get('workspace_id'), `eq.${scope.workspaceId}`);
        assert.equal(url.searchParams.get('connection_id'), `eq.${scope.connectionId}`);
        return Response.json([
          {
            workspace_id: scope.workspaceId,
            connection_id: scope.connectionId,
            external_account_id: accountId,
            observed_at: observedAt,
          },
        ]);
      },
    });
    assert.equal(await writer.freshSellingTreeAccountId(scope, sessionId, now), expected);
  }
});

test('stores the wallet beside the account import and never inside its contract', async () => {
  const wallet = {
    availableCents: 1250,
    pendingCents: 11500,
    currency: 'EUR',
    hasBankAccount: true,
    observedAt: snapshot.observedAt,
  };
  for (const walletStatus of [204, 500]) {
    const writes: { path: string; body: Record<string, unknown> }[] = [];
    const writer = new SupabaseVintedImportWriter({
      url: 'https://db.example.test',
      publishableKey: 'public',
      serviceRoleKey: 'server',
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('marketplace_browser_session_check'))
          return Response.json({
            active: true,
            id: sessionId,
            workspaceId: scope.workspaceId,
            connectionId: scope.connectionId,
          });
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        writes.push({ path, body });
        return path.endsWith('marketplace_save_vinted_wallet_balance')
          ? new Response(null, { status: walletStatus })
          : Response.json(counts);
      },
    });
    // Ein Speicherfehler beim Geldbeutel nimmt den bestätigten Abgleich nicht zurück.
    assert.deepEqual(await writer.write(scope, sessionId, { ...snapshot, wallet }), counts);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[0]?.body.p_snapshot, snapshot);
    assert.equal(writes[1]?.path.endsWith('marketplace_save_vinted_wallet_balance'), true);
    assert.deepEqual(writes[1]?.body, {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_external_account_id: '123',
      p_observed_at: snapshot.observedAt,
      p_available_cents: 1250,
      p_pending_cents: 11500,
      p_currency: 'EUR',
      p_has_bank_account: true,
    });
  }
});

test('erhält bei einem Teilabruf ausschließlich die Einstellungen des gebundenen Mitglieds', async () => {
  const details = { city: 'Hannover', showCity: false };
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public-token',
    serviceRoleKey: 'server-token',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      if (url.pathname.endsWith('marketplace_account_entries')) {
        assert.equal(url.searchParams.get('external_id'), 'eq.123');
        assert.equal(url.searchParams.get('workspace_id'), 'eq.' + scope.workspaceId);
        assert.equal(url.searchParams.get('connection_id'), 'eq.' + scope.connectionId);
        return Response.json([{ details }]);
      }
      assert.equal(url.pathname, '/rest/v1/rpc/marketplace_apply_vinted_import');
      assert.deepEqual(JSON.parse(String(init?.body)).p_snapshot.entries[0].body, {
        bio: 'Neu',
        profileDetails: details,
      });
      return Response.json(counts);
    },
  });
  assert.deepEqual(
    await writer.write(scope, sessionId, {
      ...snapshot,
      entries: [
        { kind: 'profile', externalId: '123', sortAt: snapshot.observedAt, body: { bio: 'Neu' } },
      ],
    }),
    counts,
  );
});

test('publication version reads retain the second page and keep attempted times for missing text', async () => {
  const calls: string[] = [];
  const attemptedAt = '2026-12-16T10:00:00Z';
  const writer = new SupabaseVintedImportWriter({
    url: 'https://db.example.test',
    publishableKey: 'public',
    serviceRoleKey: 'server',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('marketplace_browser_session_check'))
        return Response.json({
          active: true,
          id: sessionId,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
        });
      const offset = Number(JSON.parse(String(init?.body)).p_offset ?? 0);
      calls.push(String(offset));
      return Response.json(
        offset === 0
          ? Array.from({ length: 1000 }, (_, i) => ({ external_id: String(i + 1), body: {} }))
          : [
              {
                external_id: '1001',
                body: { descriptionAttemptedAt: attemptedAt, textState: 'unloaded' },
              },
            ],
      );
    },
  });
  const result = await writer.publicationVersions(scope, sessionId);
  assert.deepEqual(calls, ['0', '1000']);
  assert.equal(result.length, 1001);
  assert.equal(result.at(-1)?.descriptionAttemptedAt, attemptedAt);
  assert.equal(result.at(-1)?.descriptionReadAt, undefined);
});
