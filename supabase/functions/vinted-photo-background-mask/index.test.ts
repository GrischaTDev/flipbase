import { assertEquals, assertNotEquals } from 'jsr:@std/assert@1';
import {
  backgroundEditParameters,
  OPENAI_BACKGROUND_MODEL,
  OpenAiBackgroundError,
  parseAutomaticEditInput,
  UncertainForegroundError,
} from './background-edit.ts';
import { createMaskHandler, type MaskDependencies } from './index.ts';
import { encodeBase64, resolvePhotoMaskProvider } from './provider.ts';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const MASK_ID = '33333333-3333-4333-8333-333333333333';
const SAMPLE_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
]);
const SAMPLE_JPEG_DATA_URI = `data:image/jpeg;base64,${encodeBase64(
  new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1]),
)}`;

function createDeps(overrides: Partial<MaskDependencies> = {}): MaskDependencies {
  return {
    authenticate: async (token) => (token === 'valid-jwt' ? USER_ID : null),
    authorize: async (_token, workspaceId) => workspaceId === WORKSPACE_ID,
    provider: () =>
      resolvePhotoMaskProvider({ get: (k) => (k === 'FAL_KEY' ? 'fal-test' : undefined) }),
    openAiKey: () => 'test-image-key',
    reserve: async () => ({
      id: MASK_ID,
      storagePath: `${WORKSPACE_ID}/${MASK_ID}.png`,
      cached: false,
    }),
    save: async () => undefined,
    uploadMask: async () => undefined,
    downloadStoredMask: async () => SAMPLE_PNG,
    generateMask: async () => SAMPLE_PNG,
    editBackground: async () => SAMPLE_PNG,
    ...overrides,
  };
}

function makeRequest(body: unknown, token = 'valid-jwt', origin = 'https://app.flipbase.de') {
  return new Request('https://api.flipbase.de/functions/v1/vinted-photo-background-mask', {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

Deno.test('weist fremden Origin, fehlende Auth und unberechtigte Workspaces ab', async () => {
  const handler = createMaskHandler(createDeps());
  const badOrigin = await handler(
    makeRequest(
      { workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI },
      'valid-jwt',
      'https://evil.test',
    ),
  );
  assertEquals(badOrigin.status, 403);

  const unauth = await handler(
    makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI }, ''),
  );
  assertEquals(unauth.status, 401);

  const forbiddenWs = await handler(
    makeRequest({
      workspaceId: '99999999-9999-4999-8999-999999999999',
      imageDataUrl: SAMPLE_JPEG_DATA_URI,
    }),
  );
  assertEquals(forbiddenWs.status, 403);
});

Deno.test('meldet not_configured ohne Key und mask_busy/mask_limit korrekt', async () => {
  const unconfigured = createMaskHandler(createDeps({ provider: () => null }));
  assertEquals(
    (
      await unconfigured(
        makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI }),
      )
    ).status,
    503,
  );

  const busy = createMaskHandler(
    createDeps({
      reserve: async () => ({ id: '', storagePath: '', cached: false, error: 'mask_busy' }),
    }),
  );
  assertEquals(
    (await busy(makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI })))
      .status,
    409,
  );

  const limited = createMaskHandler(
    createDeps({
      reserve: async () => ({ id: '', storagePath: '', cached: false, error: 'mask_limit' }),
    }),
  );
  assertEquals(
    (await limited(makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI })))
      .status,
    429,
  );
});

Deno.test(
  'nutzt gespeicherte Cache-Maske ohne Provider-Aufruf und speichert neue Masken privat',
  async () => {
    let generateCalls = 0;
    let uploadedPath = '';
    let savedValues: Record<string, unknown> | null = null;

    const cachedHandler = createMaskHandler(
      createDeps({
        reserve: async () => ({
          id: MASK_ID,
          storagePath: `${WORKSPACE_ID}/${MASK_ID}.png`,
          cached: true,
        }),
        generateMask: async () => {
          generateCalls++;
          return SAMPLE_PNG;
        },
      }),
    );
    const cachedRes = await cachedHandler(
      makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI }),
    );
    assertEquals(cachedRes.status, 200);
    const cachedJson = await cachedRes.json();
    assertEquals(cachedJson.cached, true);
    assertEquals(cachedJson.maskId, MASK_ID);
    assertEquals(generateCalls, 0);

    const freshHandler = createMaskHandler(
      createDeps({
        uploadMask: async (path) => {
          uploadedPath = path;
        },
        save: async (_id, values) => {
          savedValues = values;
        },
        generateMask: async () => {
          generateCalls++;
          return SAMPLE_PNG;
        },
      }),
    );
    const freshRes = await freshHandler(
      makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI }),
    );
    assertEquals(freshRes.status, 200);
    const freshJson = await freshRes.json();
    assertEquals(freshJson.cached, false);
    assertEquals(freshJson.maskMimeType, 'image/png');
    assertEquals(freshJson.maskBase64, encodeBase64(SAMPLE_PNG));
    assertEquals(uploadedPath, `${WORKSPACE_ID}/${MASK_ID}.png`);
    assertEquals(savedValues?.['status'], 'completed');
    assertEquals(generateCalls, 1);
  },
);

function editPng(width: number, height: number): Uint8Array {
  const png = new Uint8Array(33);
  png.set(SAMPLE_PNG);
  const header = new DataView(png.buffer);
  header.setUint32(16, width);
  header.setUint32(20, height);
  png[24] = 8;
  png[25] = 6;
  return png;
}

const editSource = editPng(1024, 1536);
const editDataUrl = `data:image/png;base64,${encodeBase64(editSource)}`;
const editBody = {
  action: 'replace-background',
  workspaceId: WORKSPACE_ID,
  imageDataUrl: editDataUrl,
  editMaskDataUrl: editDataUrl,
  backgroundPrompt: 'Helle, matte Wand',
};

Deno.test('reserviert OpenAI nach Workspace-Prüfung und liefert das Ergebnis-PNG', async () => {
  const hashes: string[] = [];
  let maskCalls = 0;
  let editCalls = 0;
  const handler = createMaskHandler(
    createDeps({
      reserve: async (user, workspace, hash, provider, model) => {
        assertEquals(
          [user, workspace, provider, model],
          [USER_ID, WORKSPACE_ID, 'openai', OPENAI_BACKGROUND_MODEL],
        );
        hashes.push(hash);
        return {
          id: MASK_ID,
          storagePath: `${WORKSPACE_ID}/${MASK_ID}.png`,
          cached: hashes.length === 3,
        };
      },
      generateMask: async () => {
        maskCalls++;
        return SAMPLE_PNG;
      },
      editBackground: async (key, input) => {
        editCalls++;
        assertEquals(key, 'test-image-key');
        assertEquals(input.size, '1024x1536');
        assertEquals(input.image, editSource);
        assertEquals(input.mask, editSource);
        return editSource;
      },
      downloadStoredMask: async () => editSource,
    }),
  );
  const forbidden = await handler(
    makeRequest({ ...editBody, workspaceId: '99999999-9999-4999-8999-999999999999' }),
  );
  assertEquals(forbidden.status, 403);
  const invalid = await handler(
    makeRequest({ ...editBody, editMaskDataUrl: SAMPLE_JPEG_DATA_URI }),
  );
  assertEquals(invalid.status, 400);
  assertEquals(hashes, []);

  const first = await handler(makeRequest(editBody));
  assertEquals(first.status, 200);
  assertEquals(await first.json(), {
    imageBase64: encodeBase64(editSource),
    imageMimeType: 'image/png',
    cached: false,
  });
  await handler(makeRequest({ ...editBody, backgroundPrompt: 'Holzwand' }));
  const cached = await handler(makeRequest(editBody));
  assertEquals((await cached.json()).cached, true);
  const originalHash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new Uint8Array(editSource)),
  ).toHex();
  const previousKey = new TextEncoder().encode(
    JSON.stringify([originalHash, originalHash, editBody.backgroundPrompt]),
  );
  const previousHash = new Uint8Array(await crypto.subtle.digest('SHA-256', previousKey)).toHex();
  assertNotEquals(hashes[0], previousHash);
  assertNotEquals(hashes[0], hashes[1]);
  assertEquals(hashes[0], hashes[2]);
  assertEquals(maskCalls, 0);
  assertEquals(editCalls, 2);
});

Deno.test('meldet fehlenden OpenAI-Zugriff und Provider-Timeout getrennt', async () => {
  const unconfigured = createMaskHandler(
    createDeps({
      openAiKey: () => '',
      reserve: async () => {
        throw new Error('Ohne API-Schlüssel darf kein Auftrag reserviert werden.');
      },
    }),
  );
  const unavailable = await unconfigured(makeRequest(editBody));
  assertEquals(unavailable.status, 503);
  assertEquals(await unavailable.json(), { error: 'not_configured' });

  for (const [error, code, status, storedStatus] of [
    [new OpenAiBackgroundError(403), 'provider_access_denied', 503, 'failed'],
    [new OpenAiBackgroundError(429), 'provider_rate_limited', 429, 'failed'],
    [new UncertainForegroundError(), 'foreground_uncertain', 422, 'failed'],
    [new DOMException('', 'TimeoutError'), 'provider_timeout', 504, 'unknown'],
  ] as const) {
    let savedStatus: unknown;
    const handler = createMaskHandler(
      createDeps({
        editBackground: async () => {
          throw error;
        },
        save: async (_id, values) => {
          savedStatus = values['status'];
          assertEquals(values['error_code'], code);
        },
      }),
    );
    const body =
      error instanceof UncertainForegroundError
        ? { ...editBody, action: 'extract-foreground', size: '1024x1536' }
        : editBody;
    const response = await handler(makeRequest(body));
    assertEquals(response.status, status);
    assertEquals(await response.json(), { error: code });
    assertEquals(savedStatus, storedStatus);
  }
});

Deno.test('trennt Freisteller, Szene und manuellen Auftrag im privaten OpenAI-Cache', async () => {
  const hashes: string[] = [];
  const cache = new Set<string>();
  const calls: string[] = [];
  const handler = createMaskHandler(
    createDeps({
      provider: () => {
        throw new Error('Automatische Relists brauchen nur OpenAI.');
      },
      reserve: async (_user, _workspace, hash, provider, model) => {
        assertEquals([provider, model], ['openai', OPENAI_BACKGROUND_MODEL]);
        hashes.push(hash);
        return { id: MASK_ID, storagePath: 'private.png', cached: cache.has(hash) };
      },
      editBackground: async (_key, input) => {
        calls.push(input.action);
        cache.add(hashes.at(-1)!);
        return editSource;
      },
      downloadStoredMask: async () => editSource,
    }),
  );
  const input = { workspaceId: WORKSPACE_ID, size: '1024x1536', imageDataUrl: editDataUrl };
  for (const [action, backgroundPrompt, expectedCached] of [
    ['extract-foreground', undefined, false],
    ['generate-background', 'Granit', false],
    ['extract-foreground', 'Holz', true],
    ['generate-background', 'Holz', false],
    ['generate-background', 'Granit', true],
  ] as const) {
    const response = await handler(makeRequest({ ...input, action, backgroundPrompt }));
    assertEquals(response.status, 200);
    assertEquals(await response.json(), {
      imageBase64: encodeBase64(editSource),
      imageMimeType: 'image/png',
      cached: expectedCached,
    });
  }
  await handler(makeRequest(editBody));
  assertEquals(calls, [
    'extract-foreground',
    'generate-background',
    'generate-background',
    'replace-background',
  ]);
  assertEquals(new Set(hashes).size, 4);
  for (const invalid of [
    { action: 'extract-foreground', size: 'auto' },
    { action: 'generate-background', backgroundPrompt: '  ' },
    { action: 'generate-background', backgroundPrompt: 'x'.repeat(501) },
  ]) {
    const response = await handler(makeRequest({ ...input, ...invalid }));
    assertEquals([response.status, await response.json()], [400, { error: 'invalid_image' }]);
  }
  assertEquals(hashes.length, 6);
});

Deno.test(
  'trennt Titelbildreferenzen im Cache und erhält den bisherigen Schlüssel für Einzelfotos',
  async () => {
    const hashes = new Set<string>();
    const submitted: string[] = [];
    const handler = createMaskHandler(
      createDeps({
        reserve: async (_user, _workspace, hash) => {
          submitted.push(hash);
          const cached = hashes.has(hash);
          hashes.add(hash);
          return { id: MASK_ID, storagePath: 'scene.png', cached };
        },
        editBackground: async () => editSource,
        downloadStoredMask: async () => editSource,
      }),
    );
    const scene = { ...editBody, action: 'generate-background', size: '1024x1536' };
    const otherPhoto = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 2,
    ]);
    for (const [backgroundReferenceDataUrl, cached] of [
      [undefined, false],
      [SAMPLE_JPEG_DATA_URI, false],
      [`data:image/jpeg;base64,${encodeBase64(otherPhoto)}`, false],
      [SAMPLE_JPEG_DATA_URI, true],
      [undefined, true],
    ] as const) {
      const action = backgroundReferenceDataUrl
        ? 'generate-series-background'
        : 'generate-background';
      const response = await handler(makeRequest({ ...scene, action, backgroundReferenceDataUrl }));
      assertEquals(response.status, 200);
      assertEquals((await response.json()).cached, cached);
    }
    const digest = async (bytes: Uint8Array<ArrayBuffer>) =>
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
    const imageHash = await digest(new Uint8Array(editSource));
    const parameters = backgroundEditParameters(
      parseAutomaticEditInput(
        'generate-background',
        editDataUrl,
        scene.size,
        scene.backgroundPrompt,
      ),
    );
    assertEquals(
      submitted[0],
      await digest(new TextEncoder().encode(JSON.stringify([imageHash, null, parameters]))),
    );

    const oversized = new Uint8Array(640 * 1024 + 1);
    oversized.set(otherPhoto);
    for (const invalid of [
      { backgroundReferenceDataUrl: undefined },
      { backgroundReferenceDataUrl: false },
      { backgroundReferenceDataUrl: null },
      { backgroundReferenceDataUrl: 'https://example.test/reference.jpg' },
      { backgroundReferenceDataUrl: editDataUrl },
      { backgroundReferenceDataUrl: `data:image/jpeg;base64,${encodeBase64(editSource)}` },
      { backgroundReferenceDataUrl: `data:image/jpeg;base64,${encodeBase64(oversized)}` },
      ...[undefined, 'extract-foreground', 'replace-background', 'generate-background'].map(
        (action) => ({
          action,
          backgroundReferenceDataUrl: SAMPLE_JPEG_DATA_URI,
        }),
      ),
    ]) {
      const rejected = await handler(
        makeRequest({ ...scene, action: 'generate-series-background', ...invalid }),
      );
      assertEquals(rejected.status, 400);
    }
    assertEquals(submitted.length, 5);
  },
);

Deno.test(
  'markiert fehlgeschlagene Provider-Antwort als failed statt haengendes pending zu lassen',
  async () => {
    let savedStatus = '';
    const failing = createMaskHandler(
      createDeps({
        generateMask: async () => {
          throw new Error('upstream boom');
        },
        save: async (_id, values) => {
          savedStatus = String(values['status'] ?? '');
        },
      }),
    );
    const res = await failing(
      makeRequest({ workspaceId: WORKSPACE_ID, imageDataUrl: SAMPLE_JPEG_DATA_URI }),
    );
    assertEquals(res.status, 502);
    assertEquals(savedStatus, 'failed');
  },
);
