import { assertEquals, assertMatch, assertNotMatch, assertThrows } from 'jsr:@std/assert@1';
import { ListingCreditError } from '../_shared/listing-ai-credits.ts';
import { createMaskHandler, type MaskDependencies } from './index.ts';
import { encodeBase64 } from './provider.ts';
import {
  generateStudioLight,
  parseStudioLightInput,
  studioLightParameters,
} from './studio-light-edit.ts';

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
const photo = `data:image/png;base64,${encodeBase64(png(400, 600))}`;
const reference = `data:image/png;base64,${encodeBase64(png(300, 300))}`;

Deno.test(
  'Studiolicht ohne Referenz schickt nur das Foto und verlangt eine reine Lichtänderung',
  async () => {
    const input = parseStudioLightInput({ imageDataUrl: photo, size: '1024x1536' });
    const { prompt } = studioLightParameters(input);
    assertMatch(prompt, /Change the lighting only/);
    assertMatch(prompt, /must stay exactly as it is/);
    assertNotMatch(prompt, /second photograph/);

    let names: string[] = [];
    const output = png(1024, 1536);
    const result = await generateStudioLight('key', input, (_url, init) => {
      names = ((init?.body as FormData).getAll('image[]') as File[]).map(({ name }) => name);
      return Promise.resolve(Response.json({ data: [{ b64_json: encodeBase64(output) }] }));
    });
    assertEquals(names, ['photo.png']);
    assertEquals(result, output);
  },
);

Deno.test('Studiolicht mit Referenz übernimmt daraus nur Licht und Weißabgleich', async () => {
  const input = parseStudioLightInput({
    imageDataUrl: photo,
    lightReferenceDataUrl: reference,
    size: '1024x1024',
  });
  assertMatch(studioLightParameters(input).prompt, /reference for brightness, white balance/);
  let names: string[] = [];
  await generateStudioLight('key', input, (_url, init) => {
    names = ((init?.body as FormData).getAll('image[]') as File[]).map(({ name }) => name);
    return Promise.resolve(Response.json({ data: [{ b64_json: encodeBase64(png(1024, 1024)) }] }));
  });
  assertEquals(names, ['photo.png', 'light-reference.png']);
});

Deno.test('Studiolicht weist unbekannte Formate und ungültige Referenzen ab', () => {
  assertThrows(() => parseStudioLightInput({ imageDataUrl: photo, size: '512x512' }));
  assertThrows(() =>
    parseStudioLightInput({ imageDataUrl: photo, size: '1024x1024', lightReferenceDataUrl: 4 }),
  );
});

function request(body: Record<string, unknown>): Request {
  return new Request('https://example.test/vinted-photo-background-mask', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'studio-light',
      workspaceId: '22222222-2222-4222-8222-222222222222',
      imageDataUrl: photo,
      size: '1024x1536',
      ...body,
    }),
  });
}

function dependencies(
  generateLight: NonNullable<MaskDependencies['generateStudioLight']>,
): MaskDependencies {
  const unused = () => Promise.reject(new Error('Nicht für Studiolicht'));
  return {
    authenticate: () => Promise.resolve('11111111-1111-4111-8111-111111111111'),
    authorize: () => Promise.resolve(true),
    openAiKey: () => 'key',
    reserve: unused,
    reservePhoto: unused,
    save: unused,
    uploadMask: unused,
    downloadStoredMask: unused,
    editBackground: unused,
    generateTryon: unused,
    generateStudioLight: generateLight,
  };
}

Deno.test(
  'HTTP-Handler bucht Studiolicht unter der Anfragekennung und liefert das PNG',
  async () => {
    const requestId = '33333333-3333-4333-8333-333333333333';
    let chargeId = '';
    const response = await createMaskHandler(
      dependencies((_key, _input, charge) => {
        chargeId = charge.id;
        return Promise.resolve(png(1024, 1536));
      }),
    )(request({ requestId }));
    assertEquals(response.status, 200);
    assertEquals((await response.json()).imageBase64, encodeBase64(png(1024, 1536)));
    assertEquals(chargeId, requestId);
  },
);

Deno.test('HTTP-Handler meldet fehlende Credits und falsche Bildmaße verständlich', async () => {
  const noCredits = await createMaskHandler(
    dependencies(() => Promise.reject(new ListingCreditError('credit_limit'))),
  )(request({}));
  assertEquals([noCredits.status, await noCredits.json()], [429, { error: 'credit_limit' }]);

  const wrongSize = await createMaskHandler(dependencies(() => Promise.resolve(png(1024, 1024))))(
    request({}),
  );
  assertEquals([wrongSize.status, await wrongSize.json()], [502, { error: 'provider_failed' }]);
});
