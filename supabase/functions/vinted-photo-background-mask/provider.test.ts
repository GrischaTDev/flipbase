import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import { Image } from 'jsr:@matmen/imagescript@3.20.3';
import {
  generateEditedBackground,
  OPENAI_BACKGROUND_MODEL,
  parseAutomaticEditInput,
  parseBackgroundEditInput,
  UncertainForegroundError,
  MissingBackgroundError,
} from './background-edit.ts';
import { encodeBase64, hasPngSignature, parseImageDataUri } from './provider.ts';

const SAMPLE_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
]);
const SAMPLE_JPEG_DATA_URI = `data:image/jpeg;base64,${encodeBase64(
  new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1]),
)}`;

Deno.test(
  'sendet echte Originalformate ohne vorgegebene Maske und prüft die OpenAI-Ausgabefläche',
  async () => {
    const image = new Image(1536, 1024);
    image.bitmap.fill(255, 0, 1536 * 512 * 4);
    const png = await image.encodePNG();
    for (const action of ['extract-foreground', 'generate-background'] as const) {
      const input = parseAutomaticEditInput(
        action,
        SAMPLE_JPEG_DATA_URI,
        '1536x1024',
        'Matter Stein',
      );
      const respond: typeof fetch = async (_target, options) => {
        const form = options?.body as FormData;
        assertEquals(form.has('mask'), false);
        assertEquals(form.get('model'), OPENAI_BACKGROUND_MODEL);
        assertEquals(form.get('size'), '1536x1024');
        assertEquals(
          form.get('background'),
          action === 'extract-foreground' ? 'transparent' : 'opaque',
        );
        assertEquals(form.getAll('image[]').length, 1);
        const photo = form.get('image[]') as File;
        assertEquals(photo.type, 'image/jpeg');
        assertEquals(new Uint8Array(await photo.arrayBuffer()), input.image);
        return Response.json({ data: [{ b64_json: encodeBase64(png) }] });
      };
      assertEquals(await generateEditedBackground('test', input, respond), png);
      const wrongSize = { ...input, size: '1024x1024' as const };
      await assertRejects(() =>
        generateEditedBackground('test', wrongSize, async () =>
          Response.json({ data: [{ b64_json: encodeBase64(png) }] }),
        ),
      );
    }
  },
);

Deno.test(
  'sendet das Original zuerst und das Titelbild ausschließlich als zweite Oberflächenreferenz',
  async () => {
    const photo = await new Image(1024, 1024).encodePNG();
    const input = parseAutomaticEditInput(
      'generate-background',
      `data:image/png;base64,${encodeBase64(photo)}`,
      '1024x1024',
      'Marmor',
      SAMPLE_JPEG_DATA_URI,
    );
    await generateEditedBackground('test', input, async (_url, request) => {
      const form = request?.body as FormData;
      const images = form.getAll('image[]') as File[];
      assertEquals(
        images.map((image) => [image.name, image.type]),
        [
          ['photo.png', 'image/png'],
          ['background-reference.jpeg', 'image/jpeg'],
        ],
      );
      assertEquals(new Uint8Array(await images[0]!.arrayBuffer()), photo);
      assertEquals(
        new Uint8Array(await images[1]!.arrayBuffer()),
        parseImageDataUri(SAMPLE_JPEG_DATA_URI).bytes,
      );
      assertStringIncludes(String(form.get('prompt')), 'Edit only the first photograph');
      assertStringIncludes(String(form.get('prompt')), 'background surface only');
      assertEquals(form.has('mask'), false);
      return Response.json({ data: [{ b64_json: encodeBase64(photo) }] });
    });
  },
);

Deno.test(
  'verwirft leere, deckende und fast leere Freisteller vor dem privaten Cache',
  async () => {
    const input = parseAutomaticEditInput(
      'extract-foreground',
      SAMPLE_JPEG_DATA_URI,
      '1024x1024',
      '',
    );
    const image = new Image(1024, 1024);
    for (const opaqueRows of [0, 1024, 2, 1010]) {
      image.bitmap.fill(0);
      image.bitmap.fill(255, 0, opaqueRows * 1024 * 4);
      const encoded = encodeBase64(await image.encodePNG());
      const reason = await assertRejects(
        () =>
          generateEditedBackground('test', input, async () =>
            Response.json({ data: [{ b64_json: encoded }] }),
          ),
        UncertainForegroundError,
      );
      assertEquals(reason instanceof MissingBackgroundError, opaqueRows >= 1010);
    }
  },
);

Deno.test('parseImageDataUri und hasPngSignature pruefen Bildkoepfe strikt', () => {
  assertEquals(hasPngSignature(SAMPLE_PNG), true);
  assertEquals(hasPngSignature(new Uint8Array([1, 2, 3])), false);
  const parsed = parseImageDataUri(SAMPLE_JPEG_DATA_URI);
  assertEquals(parsed.mimeType, 'image/jpeg');
  assertEquals(parsed.bytes[0], 0xff);
});

Deno.test(
  'OpenAI erhält Foto und Alphamaske auf derselben Fläche und liefert das passende PNG',
  async () => {
    const photo = new Uint8Array(33);
    photo.set(SAMPLE_PNG);
    const header = new DataView(photo.buffer);
    header.setUint32(16, 1536);
    header.setUint32(20, 1024);
    photo[24] = 8;
    photo[25] = 2;
    const mask = new Uint8Array(photo);
    mask[25] = 6;
    const edit = parseBackgroundEditInput(
      `data:image/png;base64,${encodeBase64(photo)}`,
      `data:image/png;base64,${encodeBase64(mask)}`,
      'Graue Wand',
    );
    const result = await generateEditedBackground('test-image-key', edit, async (url, request) => {
      assertEquals(String(url), 'https://api.openai.com/v1/images/edits');
      const sent = new Request(String(url), request as RequestInit);
      assertEquals(sent.method, 'POST');
      assertEquals(sent.headers.get('Authorization'), 'Bearer test-image-key');
      const form = await sent.formData();
      assertEquals(form.get('model'), OPENAI_BACKGROUND_MODEL);
      assertEquals(form.get('size'), '1536x1024');
      assertEquals(form.get('quality'), 'high');
      assertEquals(form.get('background'), 'opaque');
      assertEquals(form.get('output_format'), 'png');
      assertEquals(form.get('input_fidelity'), null);
      const prompt = String(form.get('prompt'));
      assertStringIncludes(prompt, 'where the separate mask is transparent');
      assertStringIncludes(prompt, 'extend the same scene seamlessly');
      assertStringIncludes(prompt, 'contact shadows only where the item meets a surface');
      assertStringIncludes(prompt, 'Desired background: "Graue Wand"');
      assertEquals(new Uint8Array(await (form.get('image[]') as Blob).arrayBuffer()), photo);
      assertEquals(new Uint8Array(await (form.get('mask') as Blob).arrayBuffer()), mask);
      return Response.json({ data: [{ b64_json: encodeBase64(photo) }] });
    });
    assertEquals(result, photo);

    await assertRejects(() =>
      generateEditedBackground('test-image-key', edit, async () =>
        Response.json({ data: [{ b64_json: encodeBase64(SAMPLE_PNG) }] }),
      ),
    );
  },
);
