import { assertEquals, assertMatch, assertThrows } from 'jsr:@std/assert@1';
import { createMaskHandler, type MaskDependencies } from './index.ts';
import { encodeBase64 } from './provider.ts';
import { generateTryonImage, parseTryonEditInput, tryonEditParameters } from './tryon-edit.ts';

function fakePng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

const sampleProductDataUrl = `data:image/png;base64,${encodeBase64(fakePng(400, 600))}`;
const sampleTemplateDataUrl = `data:image/png;base64,${encodeBase64(fakePng(800, 1200))}`;

Deno.test(
  'Modus A (Vorlage): schickt Vorlage als image[0] und Produkt als image[1] mit strengem Produkt-Treue-Prompt',
  async () => {
    const parsed = parseTryonEditInput({
      imageDataUrl: sampleProductDataUrl,
      templateImageDataUrl: sampleTemplateDataUrl,
      garmentSlot: 'scarf',
      framing: 'upper_body',
      style: 'female',
      setting: 'minimal_outdoor',
      customPrompt: 'Fransen locker nach vorne legen',
    });

    const params = tryonEditParameters(parsed);
    assertMatch(params.prompt, /Edit ONLY the first photograph/i);
    assertMatch(params.prompt, /individual strand thickness/);
    assertEquals(params.prompt.includes('both ends hanging'), false);
    assertEquals(params.prompt.includes('Location:'), false);
    assertMatch(params.prompt, /Replace ONLY the scarf or neckwear/i);
    assertMatch(params.prompt, /Product fidelity is mandatory/i);
    assertMatch(params.prompt, /second photograph is the sole reference for the item/i);
    assertMatch(params.prompt, /never recolor, color.grade, or retouch the item/i);
    assertMatch(params.prompt, /wool fuzz, loose fibers/i);
    assertMatch(params.prompt, /stains, repairs, and other signs of wear/i);
    assertMatch(params.prompt, /styling note applies only to the scene and how the item is worn/i);
    assertMatch(params.prompt, /Fransen locker nach vorne legen/);

    const outputPng = fakePng(1024, 1536);
    let capturedImages: File[] = [];
    const result = await generateTryonImage('test-key', parsed, async (_url, init) => {
      const form = init?.body as FormData;
      capturedImages = form.getAll('image[]') as File[];
      return new Response(
        JSON.stringify({ data: [{ b64_json: encodeBase64(outputPng) }], usage: {} }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    assertEquals(capturedImages.length, 2);
    assertEquals(capturedImages[0]?.name, 'template.png');
    assertEquals(capturedImages[1]?.name, 'product.png');
    assertEquals(result, outputPng);
  },
);

Deno.test(
  'Modus B (Optionen): erzeugt neuen Tragebild-Prompt ohne Gesicht und mit Produkt-Treue',
  async () => {
    const parsed = parseTryonEditInput({
      imageDataUrl: sampleProductDataUrl,
      garmentSlot: 'jacket',
      framing: 'upper_body',
      style: 'headless',
      setting: 'daylight_studio',
      size: '1024x1536',
    });

    const params = tryonEditParameters(parsed);
    assertMatch(params.prompt, /Direct camera photo/);
    assertMatch(params.prompt, /No staged bedroom/);
    assertMatch(params.prompt, /zipper teeth/);
    assertEquals(params.prompt.includes('flat hem width'), false);
    assertMatch(params.prompt, /jacket, coat, or outerwear/i);
    assertMatch(params.prompt, /no recognizable face/i);
    assertMatch(params.prompt, /Product fidelity is mandatory/i);
    assertMatch(params.prompt, /exact hue, saturation, and relative tones/i);
    assertMatch(params.prompt, /no smoothing, denoising, or beautifying/i);

    const outputPng = fakePng(1024, 1536);
    let capturedImages: File[] = [];
    await generateTryonImage('test-key', parsed, async (_url, init) => {
      const form = init?.body as FormData;
      capturedImages = form.getAll('image[]') as File[];
      return new Response(JSON.stringify({ data: [{ b64_json: encodeBase64(outputPng) }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    assertEquals(capturedImages.length, 1);
    assertEquals(capturedImages[0]?.name, 'product.png');
  },
);

Deno.test('Spiegelselfie respektiert den Bildausschnitt und bewahrt Fransen und Farbstärke', () => {
  const body = { imageDataUrl: sampleProductDataUrl, garmentSlot: 'scarf', mirrorSelfie: true };
  const { prompt } = tryonEditParameters(parseTryonEditInput(body));
  assertMatch(prompt, /natural mirror selfie/);
  assertMatch(prompt, /even front light/);
  assertMatch(prompt, /label size and distance/);
  assertMatch(prompt, /both ends hanging/);
  assertMatch(prompt, /realistic length relative to the wearer/);
  assertEquals(prompt.includes('full hem facing'), false);
  assertMatch(prompt, /entire face outside/);
  assertMatch(prompt, /individual strand thickness/);
  assertMatch(prompt, /midtone chroma/);
  assertMatch(prompt, /fractions of the flat hem width/);
  assertMatch(prompt, /short fine fringe.*one quarter.*one third.*1\/60/);
  assertMatch(prompt, /Keep a plain hem plain/);
  assertMatch(prompt, /matching yarn color/);
  assertMatch(prompt, /narrow accent lines and darkest threads separately/);
  for (const patch of [
    { mirrorSelfie: 'false' },
    { framing: 'flatlay' },
    { templateImageDataUrl: sampleTemplateDataUrl },
  ]) {
    assertThrows(() => parseTryonEditInput({ ...body, ...patch }));
  }
});

Deno.test('parseTryonEditInput weist unbekannte Artikeltypen und zu lange Hinweise ab', () => {
  assertThrows(() =>
    parseTryonEditInput({
      imageDataUrl: sampleProductDataUrl,
      garmentSlot: 'unknown_slot',
    }),
  );
  assertThrows(() =>
    parseTryonEditInput({
      imageDataUrl: sampleProductDataUrl,
      garmentSlot: 'scarf',
      customPrompt: 'x'.repeat(301),
    }),
  );
});

Deno.test(
  'HTTP-Handler verarbeitet action=generate-tryon mit Auth, Workspace-Check und PNG-Antwort',
  async () => {
    const outputPng = fakePng(1024, 1536);
    let calledWithTemplate = false;
    const deps: MaskDependencies = {
      authenticate: async () => '11111111-1111-4111-8111-111111111111',
      authorize: async () => true,
      openAiKey: () => 'test-key',
      reserve: async () => {
        throw new Error('should not reserve mask for tryon');
      },
      save: async () => undefined,
      uploadMask: async () => undefined,
      downloadStoredMask: async () => new Uint8Array(),
      reservePhoto: async () => {
        throw new Error('Unerwartete Fotobuchung');
      },
      editBackground: async () => new Uint8Array(),
      generateTryon: async (_key, input) => {
        calledWithTemplate = Boolean(input.templateImage);
        return outputPng;
      },
    };

    const handler = createMaskHandler(deps);
    const response = await handler(
      new Request('https://example.test/vinted-photo-background-mask', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'generate-tryon',
          workspaceId: '22222222-2222-4222-8222-222222222222',
          imageDataUrl: sampleProductDataUrl,
          templateImageDataUrl: sampleTemplateDataUrl,
          garmentSlot: 'scarf',
          framing: 'upper_body',
          style: 'female',
          setting: 'minimal_outdoor',
        }),
      }),
    );

    assertEquals(response.status, 200);
    const json = (await response.json()) as { imageBase64?: string; imageMimeType?: string };
    assertEquals(calledWithTemplate, true);
    assertEquals(json.imageMimeType, 'image/png');
    assertEquals(json.imageBase64, encodeBase64(outputPng));
  },
);
