import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  BrowserTestSessionBusyError,
  BrowserTestSessionEndedError,
  CloudNetworkUnavailableError,
  CloudSetupPresenceRequiredError,
  GoLoginApiLimitError,
  MarketplaceBrowserTestApiService,
  MarketplaceCloudAccountBusyError,
  VintedAccountBusyError,
  VintedInteractionRequiredError,
  VintedListingChangedError,
  VintedListingNotSavedError,
  VintedEditUnconfirmedError,
} from './marketplace-browser-test-api.service';
import { listingCurrentContentFixture } from '../../../../../services/marketplace-worker/test/fixtures/vinted-listing-current-content';
import { vintedAccountActionKind } from './vinted-account-action-transport';
import type { VintedAccountAction } from '../models/vinted-account-action';

/** Ergebnisfälle laufen durch denselben Annahmevertrag; explizite Protokollfehler bleiben unverändert. */
function mockWorkerFetch(
  implementation: (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response>,
): void {
  const receipts = new Map<string, VintedAccountAction>();
  const payloads = new Map<string, string>();
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    if (path === '/marketplace-browser/healthz')
      return Response.json({
        ok: true,
        apiVersion: 2,
        readOnly: false,
        accountActionsEnabled: true,
      });
    const kind = vintedAccountActionKind(path);
    if (!kind || !init?.body || typeof init.body !== 'string') return implementation(input, init);
    const requested: unknown = JSON.parse(init.body);
    if (
      !requested ||
      typeof requested !== 'object' ||
      !('requestId' in requested) ||
      typeof requested.requestId !== 'string'
    )
      return implementation(input, init);
    if (
      !('workspaceId' in requested) ||
      typeof requested.workspaceId !== 'string' ||
      !('connectionId' in requested) ||
      typeof requested.connectionId !== 'string'
    )
      throw new Error('Der Testauftrag hat keinen Kontobezug.');
    const previous = receipts.get(requested.requestId);
    if (previous) {
      if (payloads.get(requested.requestId) !== init.body || previous.kind !== kind)
        throw new Error('Die Testanfragekennung wurde verändert.');
      return Response.json({ action: previous }, { status: 202 });
    }
    const response = await implementation(input, init);
    if (response.status !== 200) return response;
    const result: unknown = await response.json().catch(() => null);
    const status =
      result && typeof result === 'object' && 'status' in result ? result.status : null;
    const action: VintedAccountAction = {
      workspaceId: requested.workspaceId,
      connectionId: requested.connectionId,
      id: `eeeeeeee-eeee-4eee-8eee-${String(receipts.size + 1).padStart(12, '0')}`,
      requestId: requested.requestId,
      kind,
      entryId:
        'entryId' in requested && typeof requested.entryId === 'string' ? requested.entryId : null,
      title: null,
      state:
        status === 'unconfirmed' || status === 'outcome_unknown'
          ? 'outcome_unknown'
          : status === 'conflict' ||
              status === 'failed' ||
              (result &&
                typeof result === 'object' &&
                'outcome' in result &&
                result.outcome === 'failed') ||
              result === null
            ? 'failed'
            : 'succeeded',
      version: 1,
      waitReason: null,
      errorCode: null,
      result,
      blockedByActionId: null,
      historyPurged: false,
      resultExpired: false,
      createdAt: '2026-11-14T12:00:00Z',
      updatedAt: '2026-11-14T12:00:00Z',
      startedAt: null,
      finishedAt: null,
    };
    receipts.set(requested.requestId, action);
    payloads.set(requested.requestId, init.body);
    return Response.json({ action }, { status: 202 });
  });
}

const scope = {
  workspaceId: '25600000-0000-4000-8000-000000000011',
  connectionId: '25600000-0000-4000-8000-000000000021',
};
const id = '25600000-0000-4000-8000-000000000031';
let api: MarketplaceBrowserTestApiService;
beforeEach(() => {
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: {} }] });
  api = TestBed.inject(MarketplaceBrowserTestApiService);
});
it('verbindet die Setup-Präsenz vor dem Start und liest geteilte SSE-Nachrichten kontogebunden', async () => {
  const setup = {
    ...scope,
    setupId: id,
    state: 'reserved',
    sessionId: null,
    startActionId: '70000000-0000-4000-8000-000000000001',
    startState: 'queued',
    waitReason: 'pool_busy',
    version: 2,
  };
  const controller = new AbortController();
  const encoded = new TextEncoder().encode(
    `event: setup_changed\r\ndata: ${JSON.stringify(setup)}\r\n\r\n`,
  );
  const stream = new ReadableStream<Uint8Array>({
    start(output) {
      output.enqueue(encoded.slice(0, 19));
      output.enqueue(encoded.slice(19));
      output.close();
    },
  });
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
    );
  mockWorkerFetch(request);
  const changed = vi.fn(() => controller.abort());
  await api.listenCloudSetup(
    { ...scope, cloudSetupId: id },
    id,
    'token',
    changed,
    controller.signal,
  );
  expect(changed).toHaveBeenCalledWith(setup);
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ ...scope, dialogId: id });
  expect(request.mock.calls[0][0]).toBe(`/marketplace-browser/cloud-setups/${id}/presence`);
});
it('liest vollständige Profildaten und verwirft unbestätigte oder abweichende Speicherantworten', async () => {
  const profile = {
    about: 'Shop',
    city: 'Berlin',
    showCity: true,
    language: 'de-DE',
    country: 'Deutschland',
    imageUrl: null,
    languages: [{ id: 'de-DE', label: 'Deutsch' }],
    canUploadPhoto: true,
  };
  const changes = { about: 'Neu', city: 'Berlin', showCity: true, language: 'de-DE' };
  const request = vi.fn().mockResolvedValueOnce(Response.json({ profile }));
  mockWorkerFetch(request);
  expect(await api.readProfileDetails(scope, 'token')).toEqual(profile);
  request.mockResolvedValueOnce(
    Response.json({ status: 'confirmed', profile: { ...profile, about: 'Neu' }, cache: 'pending' }),
  );
  expect(await api.saveProfileDetails(scope, changes, profile, 'token')).toEqual({
    profile: { ...profile, about: 'Neu' },
    cachePending: true,
  });
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    changes,
    expected: profile,
  });
  request.mockResolvedValueOnce(new Response('ungueltige Antwort', { status: 200 }));
  await expect(api.saveProfileDetails(scope, changes, profile, 'token')).rejects.toBeInstanceOf(
    VintedEditUnconfirmedError,
  );
  request.mockResolvedValueOnce(
    Response.json({
      status: 'confirmed',
      profile: { ...profile, imageUrl: 'https://other.invalid/photo' },
    }),
  );
  await expect(api.saveProfileDetails(scope, changes, profile, 'token')).rejects.toBeInstanceOf(
    VintedEditUnconfirmedError,
  );
  request.mockResolvedValueOnce(Response.json({ status: 'unconfirmed' }));
  await expect(api.saveProfileDetails(scope, changes, profile, 'token')).rejects.toThrow();
  request.mockResolvedValueOnce(Response.json({ status: 'confirmed', profile }));
  await expect(api.saveProfileDetails(scope, changes, profile, 'token')).rejects.toThrow();
  request.mockResolvedValueOnce(
    Response.json({ profile: { ...profile, imageUrl: 'https://other.invalid/photo' } }),
  );
  await expect(api.readProfileDetails(scope, 'token')).rejects.toThrow();
});
it('sendet nur bisherigen und neuen Centpreis und wertet Konflikte sowie unbestätigte Antworten aus', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ status: 'confirmed' }));
  mockWorkerFetch(request);
  await api.saveListingPrice(scope, id, 2050, 1000, 'token');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    entryId: id,
    expectedPriceCents: 2050,
    priceCents: 1000,
  });
  expect(request.mock.calls[0][0]).toBe('/marketplace-browser/listings/price/save');
  request.mockResolvedValueOnce(Response.json({ status: 'conflict', priceCents: 1500 }));
  await expect(api.saveListingPrice(scope, id, 2050, 1000, 'token')).rejects.toBeInstanceOf(
    VintedListingChangedError,
  );
  request.mockResolvedValueOnce(Response.json({ status: 'unconfirmed' }));
  await expect(api.saveListingPrice(scope, id, 2050, 1000, 'token')).rejects.toThrow('bestätigt');
  // Die automatische Nachprüfung fand weiter den Ausgangspreis: ein neuer Versuch ist sicher.
  request.mockResolvedValueOnce(Response.json({ status: 'failed' }, { status: 409 }));
  await expect(api.saveListingPrice(scope, id, 2050, 1000, 'token')).rejects.toBeInstanceOf(
    VintedListingNotSavedError,
  );
});
it('ordnet die bestätigte Relist-Sperre allen Inserat-Schreibaktionen mit derselben festen Meldung zu', async () => {
  const request = vi
    .fn()
    .mockImplementation(() =>
      Response.json(
        { code: 'vinted_listing_relisting_locked', error: 'private server detail' },
        { status: 409 },
      ),
    );
  mockWorkerFetch(request);
  const content = listingCurrentContentFixture().content;
  for (const action of [
    () => api.saveListingPrice(scope, id, 1200, 1300, 'token'),
    () =>
      api.saveListingEdit(
        scope,
        id,
        { title: 'Jacke', description: 'Text', price: '12,00' },
        'token',
      ),
    () => api.saveListingContent(scope, id, content, content, 'token'),
    () => api.deleteListing(scope, id, 'token'),
  ])
    await expect(action()).rejects.toThrow(
      'Dieses Inserat wird gerade relistet. Warte, bis der Auftrag abgeschlossen ist.',
    );
  request.mockImplementation(() =>
    Response.json({ code: 'vinted_listing_relisting_locked' }, { status: 500 }),
  );
  await expect(api.saveListingPrice(scope, id, 1200, 1300, 'token')).rejects.toBeInstanceOf(
    VintedEditUnconfirmedError,
  );
});
it('treats publication as unavailable on old, disabled or read-only runtimes', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  for (const [body, expected] of [
    [{ ok: true, apiVersion: 2, readOnly: false }, undefined],
    [{ ok: true, apiVersion: 2, readOnly: false, listingPublishingEnabled: false }, false],
    [{ ok: true, apiVersion: 2, readOnly: false, listingPublishingEnabled: true }, true],
    [{ ok: true, apiVersion: 2, readOnly: true, listingPublishingEnabled: true }, false],
    [{ ok: true, apiVersion: 2, readOnly: false, listingPublishingEnabled: 'true' }, false],
    [{ ok: true, apiVersion: 1, readOnly: false, listingPublishingEnabled: true }, undefined],
  ]) {
    request.mockResolvedValueOnce(Response.json(body));
    expect((await api.available()).listingPublishingEnabled).toBe(expected);
  }
});
const categoryFields = {
  categoryId: 1223,
  fields: [
    {
      field: 'size',
      sizeGroupId: 14,
      choices: [{ id: 208, label: 'M', selected: false, disabled: false, sizeGroupId: 14 }],
    },
  ],
  unknownFields: [],
  acceptedPhotoMimeTypes: ['image/jpeg'],
  titleMaxLength: 100,
  descriptionMaxLength: 2000,
  aiPhoto: false,
  bump: false,
};
it('liest ausschließlich Werte für die angeforderte Kategorie und das gebundene Konto', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ fields: categoryFields }));
  mockWorkerFetch(request);
  expect(await api.readListingCategory(scope, 1223, 'token')).toEqual(categoryFields);
  expect(request.mock.calls[0][0]).toBe('/marketplace-browser/listings/category/read');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    categoryId: 1223,
  });
  request.mockResolvedValueOnce(Response.json({ fields: { ...categoryFields, categoryId: 2738 } }));
  await expect(api.readListingCategory(scope, 1223, 'token')).rejects.toThrow();
  request.mockResolvedValueOnce(Response.json({ fields: categoryFields, token: 'forbidden' }));
  await expect(api.readListingCategory(scope, 1223, 'token')).rejects.toThrow();
});
it('verweigert eine ungültige Kategorie vor dem Abruf und meldet einen veralteten Leser', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  mockWorkerFetch(request);
  await expect(api.readListingCategory(scope, 0, 'token')).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  await expect(api.readListingCategory(scope, 1223, 'token')).rejects.toThrow('aktualisiert');
});
it('liest den Iststand eines bestehenden Inserats nur für das erwartete Konto', async () => {
  const listing = listingCurrentContentFixture();
  const expected = '123';
  const request = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ listing })));
  mockWorkerFetch(request);
  expect(await api.readListingContent(scope, id, expected, 'token')).toEqual(listing);
  expect(request.mock.calls[0][0]).toBe('/marketplace-browser/listings/content/read');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    entryId: id,
  });
  await expect(api.readListingContent(scope, id, '124', 'token')).rejects.toThrow('ungültige');
  request.mockResolvedValueOnce(Response.json({ listing: { ...listing, externalId: 'abc' } }));
  await expect(api.readListingContent(scope, id, expected, 'token')).rejects.toThrow('ungültige');
  request.mockResolvedValueOnce(Response.json({ listing: { ...listing, externalId: 98765 } }));
  await expect(api.readListingContent(scope, id, expected, 'token')).rejects.toThrow('ungültige');
  request.mockResolvedValueOnce(Response.json({ listing, token: 'forbidden' }));
  await expect(api.readListingContent(scope, id, expected, 'token')).rejects.toThrow('ungültige');
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(api.readListingContent(scope, id, expected, 'token')).rejects.toThrow(
    'aktualisiert',
  );
  request.mockResolvedValueOnce(Response.json({ error: 'private detail' }, { status: 409 }));
  await expect(api.readListingContent(scope, id, expected, 'token')).rejects.toThrow(
    'konnte nicht gelesen werden',
  );
});
it('meldet geänderte Inseratangaben nur nach Anbieterbestätigung als gespeichert', async () => {
  const base = listingCurrentContentFixture().content;
  const content = { ...base, priceCents: 1800 };
  const request = vi.fn().mockResolvedValue(Response.json({ status: 'confirmed' }));
  mockWorkerFetch(request);
  await expect(api.saveListingContent(scope, id, base, content, 'token')).resolves.toBeUndefined();
  expect(request.mock.calls[0][0]).toBe('/marketplace-browser/listings/content/save');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    entryId: id,
    base,
    content,
  });
  request.mockResolvedValueOnce(Response.json({ status: 'conflict' }));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toBeInstanceOf(
    VintedListingChangedError,
  );
  request.mockResolvedValueOnce(Response.json({ status: 'unconfirmed' }));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toThrow(
    'nicht eindeutig bestätigt',
  );
  request.mockRejectedValueOnce(new Error('private connection details'));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toThrow(
    'nicht eindeutig bestätigt',
  );
  request.mockResolvedValueOnce(new Response(null, { status: 400 }));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toThrow(
    'unvollständig',
  );
  // Ein Abbruch vor dem Speichern und ein besetztes Konto heißen eindeutig: nichts geändert.
  request.mockResolvedValueOnce(
    Response.json({ code: 'vinted_listing_not_saved' }, { status: 409 }),
  );
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toBeInstanceOf(
    VintedListingNotSavedError,
  );
  request.mockResolvedValueOnce(Response.json({ code: 'browser_session_busy' }, { status: 409 }));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toBeInstanceOf(
    VintedAccountBusyError,
  );
  request.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toThrow(
    'Es wurde nichts gespeichert',
  );
  // Jede andere Ablehnung lässt offen, ob Vinted gespeichert hat.
  request.mockResolvedValueOnce(Response.json({ error: 'beendet' }, { status: 410 }));
  await expect(api.saveListingContent(scope, id, base, content, 'token')).rejects.toThrow(
    'nicht eindeutig bestätigt',
  );
});
it('überträgt eine geänderte Fotoreihenfolge nur, wenn sie angegeben ist', async () => {
  const base = listingCurrentContentFixture().content;
  const [first, second] = listingCurrentContentFixture().photoUrls;
  const request = vi.fn().mockImplementation(async () => Response.json({ status: 'confirmed' }));
  mockWorkerFetch(request);
  await api.saveListingContent(scope, id, base, base, 'token', {
    base: [first!, second!],
    desired: [second!],
  });
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    entryId: id,
    base,
    content: base,
    photos: { base: [first, second], desired: [second] },
  });
  await api.saveListingContent(scope, id, base, base, 'token');
  expect(JSON.parse(request.mock.calls[1][1].body)).not.toHaveProperty('photos');
});
it('unterscheidet eine abgelehnte Inseratbearbeitung von einer fehlenden Vinted-Bestätigung', async () => {
  const fields = {
    title: 'Schuhe',
    description: 'Beschreibung',
    price: '10,00',
    brand: '',
    size: '',
    condition: '',
    package: '',
    color: '',
    material: '',
  };
  const intent = {
    base: null,
    fields,
    initialFields: null,
    categoryEdit: null,
    extras: null,
    photos: null,
  };
  mockWorkerFetch(vi.fn().mockResolvedValue(Response.json({}, { status: 400 })));
  await expect(api.saveListingIntent(scope, id, intent, 'token')).rejects.toThrow(
    'Es wurde kein Auftrag gestartet',
  );
  mockWorkerFetch(vi.fn().mockResolvedValue(Response.json({}, { status: 502 })));
  await expect(api.saveListingIntent(scope, id, intent, 'token')).rejects.toThrow(
    'Vinted hat die Änderung nicht eindeutig bestätigt',
  );
});
it('sendet beim Bearbeiten einer Anzeige keine KI-Foto-Kennzeichnung', async () => {
  const listing = listingCurrentContentFixture();
  const base = {
    ...listing,
    aiPhoto: true,
    content: { ...listing.content, aiPhoto: true },
    schema: { ...listing.schema, aiPhoto: true },
  };
  const fields = {
    title: listing.content.title,
    description: listing.content.description,
    price: '20,50',
    brand: '',
    size: '',
    condition: '',
    package: '',
    color: '',
    material: '',
  };
  const photos = { base: listing.photoUrls, desired: listing.photoUrls.slice(1) };
  const request = vi.fn().mockImplementation(async () => Response.json({ status: 'confirmed' }));
  mockWorkerFetch(request);
  const intent = {
    aiPhoto: true,
    base,
    fields,
    initialFields: fields,
    categoryEdit: base,
    extras: null,
    photos,
  };
  await api.saveListingIntent(scope, id, intent, 'token');
  const body = request.mock.calls[0][1].body;
  expect(body).not.toContain('"aiPhoto"');
  expect(JSON.parse(body).intent).toMatchObject({
    base: { photoUrls: listing.photoUrls, content: listing.content },
    categoryEdit: { photoUrls: listing.photoUrls, content: listing.content },
    photos,
  });
});
it('bestätigt einen Gesprächsabruf nur mit passender ID und gültigem Prüfzeitpunkt', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(Response.json({ conversationId: id, observedAt: '2026-10-07T21:00:00Z' }));
  mockWorkerFetch(fetchMock);
  expect(await api.readConversation(scope, id, 'token')).toBe('2026-10-07T21:00:00Z');
  expect(fetchMock.mock.calls[0][0]).toBe('/marketplace-browser/conversations/read');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    conversationId: id,
  });
});
it.each([
  { conversationId: 'another-conversation', observedAt: '2026-10-07T21:00:00Z' },
  { conversationId: id, observedAt: 'invalid' },
  { conversationId: id },
])('verwirft eine unbestätigte Cloud-Gesprächsantwort (%j)', async (body) => {
  mockWorkerFetch(vi.fn().mockResolvedValue(Response.json(body)));
  await expect(api.readConversation(scope, id, 'token')).rejects.toThrow();
});
it('meldet nur eine bestätigte Browserbelegung als beschäftigtes Cloud-Konto', async () => {
  mockWorkerFetch(
    vi.fn().mockResolvedValue(Response.json({ code: 'browser_session_busy' }, { status: 409 })),
  );
  await expect(api.readConversation(scope, id, 'token')).rejects.toThrow('gerade verwendet');
  mockWorkerFetch(
    vi.fn().mockResolvedValue(Response.json({ error: 'private server error' }, { status: 409 })),
  );
  await expect(api.readConversation(scope, id, 'token')).rejects.toThrow('Gesprächsverlaufs');
});
it('zeigt keine privaten Transportfehler beim Gesprächsabruf an', async () => {
  mockWorkerFetch(vi.fn().mockRejectedValue(new Error('private connection details')));
  await expect(api.readConversation(scope, id, 'token')).rejects.toThrow('Gesprächsverlaufs');
});

it('liest nach verlorener Abschlussantwort den bestätigten Zustand, ohne erneut zu schreiben', async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new Error('lost ACK'))
    .mockResolvedValueOnce(
      Response.json({
        ...scope,
        setupId: id,
        state: 'completed',
        sessionId: null,
        startActionId: '70000000-0000-4000-8000-000000000001',
        startState: 'idle',
        waitReason: null,
        version: 1,
      }),
    );
  mockWorkerFetch(fetchMock);
  expect((await api.completeCloud({ ...scope, cloudSetupId: id }, 'token')).state).toBe(
    'completed',
  );
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
    `/marketplace-browser/cloud-setups/${id}/complete`,
    `/marketplace-browser/cloud-setups/${id}/read`,
  ]);
});

it('öffnet und beendet Einrichtungen ausschließlich über ihren Setup-Pfad', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        {
          ...scope,
          setupId: id,
          state: 'reserved',
          sessionId: null,
          startActionId: '70000000-0000-4000-8000-000000000001',
          startState: 'queued',
          waitReason: 'pool_busy',
          version: 1,
        },
        { status: 202 },
      ),
    )
    .mockResolvedValueOnce(
      Response.json({
        ...scope,
        setupId: id,
        state: 'cleanup_pending',
        sessionId: null,
        startActionId: '70000000-0000-4000-8000-000000000001',
        startState: 'idle',
        waitReason: null,
        version: 1,
      }),
    );
  mockWorkerFetch(fetchMock);
  const setupScope = { ...scope, cloudSetupId: id };
  await api.openCloud(setupScope, id, 'token');
  await api.close(setupScope, id, 'token');
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
    `/marketplace-browser/cloud-setups/${id}/open`,
    `/marketplace-browser/cloud-setups/${id}/cancel`,
  ]);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ...scope, dialogId: id });
});

it.each([false, true])(
  'unterscheidet Mensch-Prüfungen auch beim Hintergrundabruf (%s)',
  async (allowPending) => {
    mockWorkerFetch(
      vi
        .fn()
        .mockResolvedValue(Response.json({ code: 'vinted_interaction_required' }, { status: 422 })),
    );
    await expect(api.identify(scope, id, 'token', allowPending)).rejects.toBeInstanceOf(
      VintedInteractionRequiredError,
    );
  },
);

it('akzeptiert die Mensch-Prüfung nach einer Codebestätigung', async () => {
  mockWorkerFetch(vi.fn().mockResolvedValue(Response.json({ status: 'interaction_required' })));
  await expect(api.verify(scope, id, '123456', 'token')).resolves.toBe('interaction_required');
});

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const sourceResults = () => ({
  profile: { status: 'complete' },
  publications: { status: 'complete' },
  conversations: { status: 'complete' },
  messages: { status: 'partial' },
  sales: { status: 'complete' },
  feedback: { status: 'failed', failure: 'rate_limited' },
});

it('übernimmt getrennte Bereichsergebnisse eines erfolgreichen Auftrags', async () => {
  vi.useFakeTimers();
  mockWorkerFetch(
    vi
      .fn()
      .mockImplementation(async (path: string) =>
        path.endsWith('/start')
          ? Response.json({ id }, { status: 202 })
          : Response.json({ id, state: 'succeeded', sourceResults: sourceResults() }),
      ),
  );
  const onProgress = vi.fn();
  const result = api.syncConnection(scope, 'token', onProgress);
  await vi.runAllTimersAsync();
  await result;
  expect(onProgress).toHaveBeenLastCalledWith({
    id,
    state: 'succeeded',
    stage: null,
    errorCode: null,
    sourceResults: sourceResults(),
  });
});

it('akzeptiert einen älteren Worker ohne Bereichsergebnisse', async () => {
  vi.useFakeTimers();
  mockWorkerFetch(
    vi
      .fn()
      .mockImplementation(async (path: string) =>
        path.endsWith('/start')
          ? Response.json({ id }, { status: 202 })
          : Response.json({ id, state: 'succeeded' }),
      ),
  );
  const result = api.syncConnection(scope, 'token');
  await vi.runAllTimersAsync();
  await expect(result).resolves.toBeUndefined();
});

it.each(
  [
    { ...sourceResults(), unexpected: { status: 'complete' } },
    { ...sourceResults(), profile: { status: 'pretend_complete' } },
    { ...sourceResults(), feedback: { status: 'failed', failure: 'secret-server-detail' } },
    { profile: { status: 'complete' } },
    null,
    [],
  ].map((results) => ({ results })),
)('weist beschädigte oder unbekannte Bereichsergebnisse zurück: %j', async ({ results }) => {
  vi.useFakeTimers();
  mockWorkerFetch(
    vi
      .fn()
      .mockImplementation(async (path: string) =>
        path.endsWith('/start')
          ? Response.json({ id }, { status: 202 })
          : Response.json({ id, state: 'succeeded', sourceResults: results }),
      ),
  );
  const result = api.syncConnection(scope, 'token').then(
    () => null,
    (error: unknown) => error,
  );
  await vi.runAllTimersAsync();
  const error = await result;
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('nicht vollständig aktualisiert');
});

describe('Browser-Test-API', () => {
  it('erkennt Ziehbewegungen nur bei ausdrücklicher Unterstützung im schreibenden Browserdienst', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ ok: true, readOnly: false, apiVersion: 2, dragSupported: true }),
        ),
    );
    expect(await api.available()).toEqual({
      available: true,
      readOnly: false,
      dragSupported: true,
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ ok: true, readOnly: true, apiVersion: 2, dragSupported: true }),
        ),
    );
    expect(await api.available()).toEqual({ available: true, readOnly: true });
  });

  it('überträgt die manuelle Bewegung mit unverändertem Kontobezug und Zeitwerten', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ accepted: true }));
    mockWorkerFetch(request);
    const input = {
      kind: 'drag' as const,
      points: [
        { x: 0.1, y: 0.2, elapsedMs: 0 },
        { x: 0.8, y: 0.2, elapsedMs: 150 },
      ],
    };
    await api.input(scope, id, input, 'user-test-token');
    const [path, options] = request.mock.calls[0] as [string, RequestInit];
    expect(path).toBe(`/marketplace-browser/sessions/${id}/input`);
    expect(JSON.parse(String(options.body))).toEqual({ ...scope, input });
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer user-test-token');
  });
  it('erkennt die SPA-Antwort nicht als aktiven Browserdienst', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<html>App</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );
    expect(await api.available()).toEqual({ available: false, readOnly: true });
  });

  it('übernimmt den lesenden Modus nur aus einer gültigen Dienstantwort', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ ok: true, readOnly: true, apiVersion: 2 })),
    );
    expect(await api.available()).toEqual({ available: true, readOnly: true });
  });

  it('erkennt einen laufenden Worker mit veralteter API-Version', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ok: true, readOnly: false })));
    expect(await api.available()).toEqual({ available: false, readOnly: true, outdated: true });
  });

  it('sendet nur den angemeldeten Token und den gewählten Kontobezug', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ id }, { status: 201 }));
    mockWorkerFetch(request);
    expect(await api.open(scope, 'user-test-token')).toBe(id);
    const [path, options] = request.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/marketplace-browser/sessions');
    expect(options.method).toBe('POST');
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer user-test-token');
    expect(JSON.parse(String(options.body))).toEqual(scope);
  });

  it('erkennt den festen Code für das erreichte GoLogin-API-Limit', async () => {
    mockWorkerFetch(
      vi
        .fn()
        .mockResolvedValue(Response.json({ code: 'gologin_api_limit_reached' }, { status: 503 })),
    );
    await expect(api.open(scope, 'user-test-token')).rejects.toBeInstanceOf(GoLoginApiLimitError);
  });

  it.each([
    ['browser_session_busy', BrowserTestSessionBusyError],
    ['cloud_network_unavailable', CloudNetworkUnavailableError],
  ])('erkennt %s ohne interne Serverdetails zu übernehmen', async (code, errorType) => {
    const request = vi
      .fn()
      .mockResolvedValue(Response.json({ code, error: 'secret-server-detail' }, { status: 409 }));
    mockWorkerFetch(request);
    await expect(api.open(scope, 'user-test-token')).rejects.toBeInstanceOf(errorType);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('verwendet bei einem unbekannten Konflikt weiterhin den neutralen Fehler', async () => {
    mockWorkerFetch(
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ code: 'unknown', error: 'secret-server-detail' }, { status: 409 }),
        ),
    );
    await expect(api.open(scope, 'user-test-token')).rejects.toThrow(
      'Browsersitzung nicht verfügbar',
    );
  });

  it('nennt die erreichte GoLogin-Profilgrenze beim Browserstart', async () => {
    mockWorkerFetch(
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ code: 'gologin_profile_limit_reached' }, { status: 503 }),
        ),
    );
    await expect(api.open(scope, 'user-test-token')).rejects.toThrow('GoLogin-Profile');
  });

  it('verwirft eine übergroße Bildantwort', async () => {
    const bytes = new Uint8Array(512 * 1024 + 1);
    bytes[0] = 0xff;
    bytes[1] = 0xd8;
    mockWorkerFetch(
      vi.fn().mockResolvedValue(new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } })),
    );
    await expect(api.frame(scope, id, 'user-test-token')).rejects.toThrow('ungültig');
  });

  it('erkennt eine serverseitig bestätigte beendete Sitzung', async () => {
    mockWorkerFetch(vi.fn().mockResolvedValue(new Response(null, { status: 410 })));
    await expect(api.frame(scope, id, 'user-test-token')).rejects.toBeInstanceOf(
      BrowserTestSessionEndedError,
    );
  });

  it('akzeptiert eine Identität nur für den angeforderten Workspace und das Konto', async () => {
    const request = vi.fn().mockResolvedValue(
      Response.json({
        workspaceId: scope.workspaceId,
        connectionId: scope.connectionId,
        externalAccountId: '12345',
        username: 'my-vinted',
      }),
    );
    mockWorkerFetch(request);
    await expect(api.identify(scope, id, 'user-test-token')).resolves.toEqual({
      externalAccountId: '12345',
      username: 'my-vinted',
    });
    const [path] = request.mock.calls[0] as [string];
    expect(path).toBe(`/marketplace-browser/sessions/${id}/identify`);
    request.mockResolvedValueOnce(
      Response.json({
        workspaceId: scope.workspaceId,
        connectionId: '25600000-0000-4000-8000-000000000022',
        externalAccountId: '12345',
        username: 'my-vinted',
      }),
    );
    await expect(api.identify(scope, id, 'user-test-token')).rejects.toThrow();
  });
});

it('sendet Zugangsdaten nur im begrenzten Loginauftrag und behandelt Ablauf getrennt', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ status: 'submitted' }));
  mockWorkerFetch(request);
  await expect(
    api.login(scope, id, { username: 'synthetic', password: 'synthetic' }, 'token'),
  ).resolves.toBe('submitted');
  expect(request.mock.calls[0][0]).toBe(`/marketplace-browser/sessions/${id}/login`);
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    ...scope,
    credentials: { username: 'synthetic', password: 'synthetic' },
  });
  request.mockResolvedValueOnce(Response.json({ status: 'already_authenticated' }));
  await expect(
    api.login(scope, id, { username: 'synthetic', password: 'synthetic' }, 'token'),
  ).resolves.toBe('already_authenticated');
  request.mockResolvedValueOnce(Response.json({ status: 'verification_required' }));
  await expect(
    api.login(scope, id, { username: 'synthetic', password: 'synthetic' }, 'token'),
  ).resolves.toBe('verification_required');
  request.mockResolvedValueOnce(new Response(null, { status: 410 }));
  await expect(
    api.login(scope, id, { username: 'synthetic', password: 'synthetic' }, 'token'),
  ).rejects.toBeInstanceOf(BrowserTestSessionEndedError);
  request.mockResolvedValueOnce(Response.json({ status: 'unknown' }));
  await expect(
    api.login(scope, id, { username: 'synthetic', password: 'synthetic' }, 'token'),
  ).rejects.toThrow('Ungültige');
});

it('unterscheidet eine noch offene Anmeldung von einer bestätigten Identität', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 422 }));
  mockWorkerFetch(request);
  await expect(api.identify(scope, id, 'token', true)).resolves.toBeNull();
  await expect(api.identify(scope, id, 'token')).rejects.toThrow();
});

it('meldet ein weiterhin sichtbares Vinted-Anmeldeformular gesondert', async () => {
  mockWorkerFetch(
    vi.fn().mockResolvedValue(Response.json({ code: 'vinted_login_pending' }, { status: 422 })),
  );
  await expect(api.identify(scope, id, 'synthetic', true)).rejects.toThrow('Anmeldeformular');
});

it('zeigt abgelehnte Zugangsdaten statt eines endlosen Prüfstatus', async () => {
  mockWorkerFetch(
    vi.fn().mockResolvedValue(Response.json({ code: 'vinted_login_rejected' }, { status: 422 })),
  );
  await expect(api.identify(scope, id, 'synthetic', true)).rejects.toThrow('Zugangsdaten');
});

it('meldet einen angeforderten Vinted-Code und sendet ihn an die gebundene Sitzung', async () => {
  const request = vi
    .fn()
    .mockResolvedValue(Response.json({ code: 'vinted_verification_required' }, { status: 422 }));
  mockWorkerFetch(request);
  await expect(api.identify(scope, id, 'token', true)).rejects.toThrow('Bestätigungscode');
  request.mockResolvedValueOnce(Response.json({ status: 'submitted' }));
  await expect(api.verify(scope, id, '123456', 'token')).resolves.toBe('submitted');
  expect(request.mock.calls[1][0]).toBe(`/marketplace-browser/sessions/${id}/verify`);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ ...scope, code: '123456' });
});
it.each(['verify', 'identify'] as const)(
  'meldet fehlende Cloud-Präsenz für %s getrennt vom Sitzungsende',
  async (action) => {
    const request = vi
      .fn()
      .mockResolvedValue(Response.json({ code: 'cloud_setup_presence_required' }, { status: 409 }));
    mockWorkerFetch(request);
    const result =
      action === 'verify'
        ? api.verify({ ...scope, cloudSetupId: id }, id, '123456', 'token')
        : api.identify({ ...scope, cloudSetupId: id }, id, 'token', true);
    await expect(result).rejects.toBeInstanceOf(CloudSetupPresenceRequiredError);
    expect(request).toHaveBeenCalledOnce();
  },
);

it('meldet eine unbestätigte Kontolöschung gesondert', async () => {
  mockWorkerFetch(vi.fn().mockResolvedValue(new Response(null, { status: 409 })));
  await expect(api.deleteConnection(scope, 'token')).rejects.toThrow(
    'noch nicht vollständig gelöscht',
  );
});

it('verweigert das Löschen über einen veralteten Worker vor einer Schreibanfrage', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ ok: true, readOnly: false }));
  vi.stubGlobal('fetch', request);
  await expect(api.deleteConnection(scope, 'token')).rejects.toThrow('aktualisiert');
  expect(request).toHaveBeenCalledOnce();
});

it('behandelt nur nachgelesene Vinted-Änderungen als gespeichert', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ status: 'unconfirmed' }));
  mockWorkerFetch(request);
  const fields = { title: 'Jacke', description: 'Beschreibung', price: '12,50' };
  await expect(api.saveListingEdit(scope, id, fields, 'token')).rejects.toThrow(
    'nicht eindeutig bestätigt',
  );
  expect(request.mock.calls[0][0]).toBe('/marketplace-browser/listings/edit/save');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    entryId: id,
    fields,
  });
  request.mockResolvedValueOnce(Response.json({ status: 'confirmed' }));
  await expect(api.saveListingEdit(scope, id, fields, 'token')).resolves.toBeUndefined();
  request.mockResolvedValueOnce(Response.json({ status: 'unconfirmed' }));
  await expect(api.saveProfileAbout(scope, 'Neuer Text', 'token')).rejects.toThrow(
    'nicht eindeutig bestätigt',
  );
});

it('bewahrt eine ausstehende Textspeicherung und bestätigt alte Antworten nicht', async () => {
  const fields = { title: 'Jacke', description: '', price: '12,50' };
  const request = vi.fn().mockResolvedValue(Response.json({ fields, cache: 'pending' }));
  mockWorkerFetch(request);
  expect(await api.readListingData(scope, id, 'token')).toEqual({ fields, cacheState: 'pending' });
  request.mockResolvedValueOnce(Response.json({ fields }));
  expect(await api.readListingData(scope, id, 'token')).toEqual({
    fields,
    cacheState: 'unconfirmed',
  });
  request.mockResolvedValueOnce(Response.json({ fields: { ...fields, description: null } }));
  await expect(api.readListingData(scope, id, 'token')).rejects.toThrow('ungültige');
});

it('akzeptiert nur die eindeutige Löschbestätigung und wiederholt weder unklare Antworten noch Netzfehler', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ status: 'confirmed' }));
  mockWorkerFetch(request);
  await api.deleteListing(scope, id, 'token');
  expect(request.mock.calls[0][0]).toBe('/marketplace-browser/listings/delete');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    entryId: id,
  });
  for (const response of [
    Response.json({ status: 'outcome_unknown' }),
    Response.json({ status: 'confirmed', unexpected: true }),
  ]) {
    request.mockResolvedValueOnce(response);
    await expect(api.deleteListing(scope, id, 'token')).rejects.toThrow(
      'Die Löschung wurde nicht bestätigt.',
    );
  }
  request.mockResolvedValueOnce(Response.json({ status: 'failed' }));
  await expect(api.deleteListing(scope, id, 'token')).rejects.toThrow(
    'Das Inserat konnte nicht gelöscht werden.',
  );
  request.mockResolvedValueOnce(new Response('private invalid payload'));
  await expect(api.deleteListing(scope, id, 'token')).rejects.toThrow(
    'Das Inserat konnte nicht gelöscht werden.',
  );
  request.mockRejectedValueOnce(new Error('private network detail'));
  await expect(api.deleteListing(scope, id, 'token')).rejects.toThrow(
    'Die Löschung wurde nicht bestätigt.',
  );
  expect(request).toHaveBeenCalledTimes(6);
});
it('akzeptiert eine nachgewiesene Löschung ohne erneuten Anbieter-Schreibschritt', async () => {
  mockWorkerFetch(
    vi.fn().mockResolvedValue(Response.json({ status: 'confirmed', noWriteNeeded: true })),
  );
  await expect(api.deleteListing(scope, id, 'token')).resolves.toBeUndefined();
});
it('fordert einen Versandschein für den Verkauf an und übernimmt nur bekannte Ergebnisse', async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ outcome: 'ready', requested: true }));
  mockWorkerFetch(fetchMock);
  expect(await api.requestShippingLabel(scope, id, 'token')).toEqual({
    outcome: 'ready',
    requested: true,
  });
  expect(fetchMock.mock.calls[0][0]).toBe('/marketplace-browser/shipping-labels/request');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
    requestId: expect.any(String),
    ...scope,
    saleId: id,
  });
  mockWorkerFetch(
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ outcome: 'failed', requested: false, errorCode: 'phone_required' }),
      ),
  );
  expect(await api.requestShippingLabel(scope, id, 'token')).toEqual({
    outcome: 'failed',
    requested: false,
    errorCode: 'phone_required',
  });
  mockWorkerFetch(vi.fn().mockResolvedValue(Response.json({ outcome: 'unknown' })));
  await expect(api.requestShippingLabel(scope, id, 'token')).rejects.toThrow('Versandschein');
});
it('meldet ein belegtes Cloud-Konto beim Versandschein als wiederholbar', async () => {
  mockWorkerFetch(
    vi.fn().mockResolvedValue(Response.json({ code: 'browser_session_busy' }, { status: 409 })),
  );
  await expect(api.requestShippingLabel(scope, id, 'token')).rejects.toBeInstanceOf(
    MarketplaceCloudAccountBusyError,
  );
  mockWorkerFetch(vi.fn().mockResolvedValue(Response.json({}, { status: 403 })));
  await expect(api.requestShippingLabel(scope, id, 'token')).rejects.toThrow(
    'gewählten Cloud-Konto',
  );
});

it('bindet den vollständigen Verkaufsabruf und Bildbeleg an Konto, Verkauf und Artikel', async () => {
  const source = {
    externalAccountId: '123',
    externalId: '789',
    title: 'Schuhe',
    description: 'Vollständig',
    priceCents: 2000,
    currency: 'EUR',
    photoReferences: ['https://images1.vinted.net/one.jpg'],
    attributeHints: { category_id: '1453', category: 'Laufschuhe' },
  };
  const request = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ source })));
  mockWorkerFetch(request);
  const result = await api.readSoldListingSource(scope, id, '789', '123', 'token');
  expect(result.source).toEqual(source);
  expect(result.actionId).toMatch(/^[a-f0-9-]{36}$/);
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    ...scope,
    entryId: id,
    saleItemId: '789',
  });
  await expect(api.readSoldListingSource(scope, id, '789', '124', 'token')).rejects.toThrow(
    'Lesebeleg',
  );
  await expect(api.readSoldListingSource(scope, id, '790', '123', 'token')).rejects.toThrow(
    'Lesebeleg',
  );
});
