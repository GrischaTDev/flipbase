import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeSupersededListingImages } from '../src/superseded-listing-images.ts';

const url = 'https://db.example';
const key = 'fixture-service-key';
const workspace = '20000000-0000-4000-8000-000000000001';
const photoId = '20000000-0000-4000-8000-000000000002';
const photo = photoId + '.jpg';
const path = `${workspace}/12/${photo}`;

test('entfernt nur vorgemerkte Inseratfotos in einer begrenzten Storage-Anfrage', async () => {
  const paths = Array.from(
    { length: 20 },
    (_, index) =>
      `${workspace}/${index + 1}/${photoId}.${['jpg', 'jpeg', 'png', 'webp'][index % 4]}`,
  );
  const calls: unknown[] = [];
  await removeSupersededListingImages(url, key, async (input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('apikey'), key);
    assert.equal(headers.get('Authorization'), 'Bearer ' + key);
    assert.equal(headers.get('Content-Type'), 'application/json');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.signal?.aborted, false);
    calls.push([String(input), init?.method, JSON.parse(String(init?.body))]);
    return Response.json(init?.method === 'POST' ? paths : []);
  });
  assert.deepEqual(calls, [
    [url + '/rest/v1/rpc/marketplace_take_superseded_listing_images', 'POST', { p_limit: 20 }],
    [url + '/storage/v1/object/marketplace-listing-media', 'DELETE', { prefixes: paths }],
  ]);
});

test('eine leere oder nicht freigegebene Auswahl löst keinen Löschzugriff aus', async () => {
  const calls: (string | undefined)[] = [];
  for (const response of [
    Response.json([]),
    Response.json([path], { status: 403 }),
    Response.redirect('https://other.example'),
  ]) {
    const run = removeSupersededListingImages(url, key, async (_input, init) => {
      calls.push(init?.method);
      return response;
    });
    if (response.ok) await run;
    else await assert.rejects(run, /nicht freigegeben/);
  }
  assert.deepEqual(calls, ['POST', 'POST', 'POST']);
});

test('weist den gesamten Auftrag schon bei einem ungültigen oder mehrdeutigen Pfad ab', async () => {
  const invalid = [
    null,
    { paths: [path] },
    [path, path],
    [path, null],
    [path, 123],
    Array.from({ length: 21 }, (_, index) => `${workspace}/${index + 1}/${photo}`),
    ...[
      '',
      workspace,
      '../' + path,
      'item-media/' + path,
      'https://db.example/' + path,
      path + '/../x.jpg',
      path + '?temporary',
      path + '#x',
      path + '\n',
      path + '%2fother',
      path.replace('/12/', '/0/'),
      path.replace('/12/', '/9223372036854775808/'),
      path.replace(workspace, 'wrong'),
      path.replace(photo, 'file.jpg'),
      path.replace('.jpg', '.svg'),
    ].map((other) => [path, other]),
  ];
  for (const batch of invalid) {
    await assert.rejects(
      removeSupersededListingImages(url, key, async (_input, init) => {
        assert.equal(init?.method, 'POST');
        return Response.json(batch);
      }),
      /Ungültige Pfade/,
    );
  }
});

test('fragt nach einem Storage-Fehler erneut die verbliebenen gesperrten Pfade ab', async () => {
  const second = path.replace('.jpg', '.png');
  const batches = [[path, second], [second], []];
  const deletions: string[][] = [];
  const request: typeof fetch = async (_input, init) => {
    if (init?.method === 'POST') return Response.json(batches.shift());
    deletions.push(JSON.parse(String(init?.body)).prefixes);
    return deletions.length === 1
      ? new Response('Vertraulicher Fehler', { status: 503 })
      : new Response(null, { status: 204 });
  };
  await assert.rejects(removeSupersededListingImages(url, key, request), {
    message: 'Fotobereinigung ausstehend.',
  });
  await removeSupersededListingImages(url, key, request);
  await removeSupersededListingImages(url, key, request);
  assert.deepEqual(deletions, [[path, second], [second]]);
  assert.equal(batches.length, 0);
});
