import { OPENAI_BACKGROUND_MODEL, OpenAiBackgroundError } from './background-edit.ts';
import { decodeBase64, hasPngSignature, parseImageDataUri } from './provider.ts';

const OPENAI_IMAGE_EDIT_URL = 'https://api.openai.com/v1/images/edits';
const SUPPORTED_TRYON_SIZES = ['1024x1536', '1024x1024', '1536x1024'] as const;
const MAX_TRYON_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_CUSTOM_PROMPT_CHARS = 300;

export type TryonImageSize = (typeof SUPPORTED_TRYON_SIZES)[number];
export type TryonGarmentSlot =
  'scarf' | 'top' | 'jacket' | 'pants' | 'dress' | 'bag' | 'shoes' | 'accessory' | 'other';
export type TryonFraming = 'full_body' | 'upper_body' | 'closeup' | 'flatlay';
export type TryonStyle = 'headless' | 'female' | 'male' | 'unisex';
export type TryonSetting = 'daylight_studio' | 'minimal_outdoor' | 'mirror_home' | 'neutral_wall';

const GARMENT_SLOT_DESCRIPTIONS: Readonly<Record<TryonGarmentSlot, string>> = {
  scarf: 'scarf or neckwear worn naturally around the neck',
  top: 'top, sweater, shirt, or knitwear worn on the upper body',
  jacket: 'jacket, coat, or outerwear worn over simple neutral clothing',
  pants: 'pants, trousers, jeans, or skirt worn on the lower body',
  dress: 'dress or jumpsuit worn naturally',
  bag: 'handbag, crossbody bag, or backpack carried naturally',
  shoes: 'pair of shoes or boots worn on the feet',
  accessory: 'fashion accessory worn or held naturally',
  other: 'second-hand fashion item worn or styled naturally',
};

const FRAMING_DESCRIPTIONS: Readonly<Record<TryonFraming, string>> = {
  full_body: 'Full-body vertical framing showing the complete outfit from shoulders to shoes.',
  upper_body:
    'Upper-body waist-up framing focused clearly on the garment, drape, neckline, and fabric texture.',
  closeup:
    'Close-up worn detail framing showing the item prominently with its original fabric weave, pattern, and trims.',
  flatlay:
    'Natural styled outfit flatlay arranged cleanly on a calm matte surface with minimal complementary basics.',
};

const STYLE_DESCRIPTIONS: Readonly<Record<TryonStyle, string>> = {
  headless:
    'Crop naturally below the chin/mouth or turn slightly away so no recognizable face is shown, keeping focus purely on the item.',
  female: 'Worn naturally by an ordinary everyday adult woman in relaxed, unposed posture.',
  male: 'Worn naturally by an ordinary everyday adult man in relaxed, unposed posture.',
  unisex:
    'Worn naturally with neutral, understated unisex everyday basics so the featured item stands out clearly.',
};

const SETTING_DESCRIPTIONS: Readonly<Record<TryonSetting, string>> = {
  daylight_studio:
    'Soft natural window daylight in a bright, calm neutral interior with realistic soft shadows.',
  minimal_outdoor:
    'Natural overcast outdoor daylight against a calm, uncluttered urban stone or neutral street background.',
  mirror_home:
    'Authentic tidy home daylight atmosphere, like a clean private seller try-on photo without clutter.',
  neutral_wall:
    'Plain matte off-white or warm light-grey wall with even soft natural daylight and subtle shadow.',
};

const PRODUCT_FIDELITY_RULES = [
  'Product fidelity is mandatory and takes precedence over lighting, styling, and aesthetic preferences. Reproduce the same individual second-hand item from the product photograph, including its cut, dimensions, fabric thickness, exact pattern and stripe placement, seams, trims, fasteners, labels, and genuine markings.',
  'Preserve the exact hue, saturation, and relative tones of every part of the item, including muted colors, faded areas, mottling, and variations in the yarn. Light the scene naturally while keeping the item color-accurate. Never recolor, color-grade, or retouch the item, including through white-balance, contrast, whitening, or saturation adjustments.',
  'Preserve the actual weave or knit and all visible details of the fabric and edges: wool fuzz, loose fibers, pilling, irregular hems, worn seams, fringe, stains, repairs, and other signs of wear. No smoothing, denoising, or beautifying of the item. Do not remove or add visible wear or make the item look newer.',
  'Adjust only the drape, folds, occlusion, and local contact shadows needed to show the item being worn naturally. Do not invent markings or add text or watermarks.',
];

export interface TryonEditInput {
  readonly productImage: Uint8Array;
  readonly productMimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly templateImage?: Uint8Array;
  readonly templateMimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly garmentSlot: TryonGarmentSlot;
  readonly framing: TryonFraming;
  readonly style: TryonStyle;
  readonly setting: TryonSetting;
  readonly customPrompt: string;
  readonly size: TryonImageSize;
}

function pngSize(bytes: Uint8Array): string | null {
  if (
    bytes.length < 33 ||
    !hasPngSignature(bytes) ||
    new TextDecoder().decode(bytes.subarray(12, 16)) !== 'IHDR'
  ) {
    return null;
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${header.getUint32(16)}x${header.getUint32(20)}`;
}

function isOneOf<T extends string>(
  value: unknown,
  allowed: Readonly<Record<T, string>>,
): value is T {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(allowed, value);
}

export function parseTryonEditInput(body: Record<string, unknown>): TryonEditInput {
  const imageDataUrl = body['imageDataUrl'];
  const templateDataUrl = body['templateImageDataUrl'];
  const garmentSlot = body['garmentSlot'];
  const framing = body['framing'] ?? 'upper_body';
  const style = body['style'] ?? 'headless';
  const setting = body['setting'] ?? 'daylight_studio';
  const requestedSize = body['size'] ?? '1024x1536';
  const rawPrompt = body['customPrompt'] ?? '';

  if (
    typeof imageDataUrl !== 'string' ||
    !isOneOf(garmentSlot, GARMENT_SLOT_DESCRIPTIONS) ||
    !isOneOf(framing, FRAMING_DESCRIPTIONS) ||
    !isOneOf(style, STYLE_DESCRIPTIONS) ||
    !isOneOf(setting, SETTING_DESCRIPTIONS) ||
    typeof rawPrompt !== 'string'
  ) {
    throw new Error('Ungültige Tragebild-Anfrage.');
  }

  const size = SUPPORTED_TRYON_SIZES.find((candidate) => candidate === requestedSize);
  const customPrompt = rawPrompt.trim();
  if (!size || customPrompt.length > MAX_CUSTOM_PROMPT_CHARS) {
    throw new Error('Ungültige Tragebild-Optionen.');
  }

  const product = parseImageDataUri(imageDataUrl);
  if (product.bytes.length > MAX_TRYON_IMAGE_BYTES) {
    throw new Error('Das Produktfoto ist zu groß.');
  }

  let templateImage: Uint8Array | undefined;
  let templateMimeType: 'image/png' | 'image/jpeg' | 'image/webp' | undefined;
  if (templateDataUrl !== undefined && templateDataUrl !== null && templateDataUrl !== '') {
    if (typeof templateDataUrl !== 'string') {
      throw new Error('Ungültige Tragebild-Vorlage.');
    }
    const parsedTemplate = parseImageDataUri(templateDataUrl);
    if (parsedTemplate.bytes.length > MAX_TRYON_IMAGE_BYTES) {
      throw new Error('Das Vorlagenbild ist zu groß.');
    }
    templateImage = parsedTemplate.bytes;
    templateMimeType = parsedTemplate.mimeType;
  }

  return {
    productImage: product.bytes,
    productMimeType: product.mimeType,
    ...(templateImage && templateMimeType ? { templateImage, templateMimeType } : {}),
    garmentSlot,
    framing,
    style,
    setting,
    customPrompt,
    size,
  };
}

export function tryonEditParameters(input: TryonEditInput) {
  const slotDescription = GARMENT_SLOT_DESCRIPTIONS[input.garmentSlot];
  const promptLines = input.templateImage
    ? [
        'Edit ONLY the first photograph (the reusable scene template). The second photograph is the sole reference for the item being sold, including its color, material, and condition.',
        `Replace ONLY the ${slotDescription} in the first photograph with the exact real item from the second photograph.`,
        'Preserve the person, pose, body proportions, camera framing, lighting, background, and every other garment or accessory in the first photograph unchanged (for example, keep any coat, jacket, top, or background exactly as in image 1).',
        'Blend the replaced item naturally onto the body with realistic folds, gravity, occlusion behind hair or collars, and contact shadows matching the light direction of the first photograph.',
        'The final image must look like an authentic, natural private second-hand listing try-on photo, never like a glossy CGI advertisement.',
      ]
    : [
        `Create one realistic, natural second-hand marketplace try-on photograph featuring the exact real item shown in the supplied photograph (${slotDescription}).`,
        FRAMING_DESCRIPTIONS[input.framing],
        STYLE_DESCRIPTIONS[input.style],
        SETTING_DESCRIPTIONS[input.setting],
        'Pair the featured item only with understated, plain neutral everyday basics that never distract from or cover the item being sold.',
        'Match natural smartphone daylight photography suitable for a private Vinted listing.',
      ];

  return {
    model: OPENAI_BACKGROUND_MODEL,
    size: input.size,
    quality: 'high',
    output_format: 'png',
    background: 'opaque',
    prompt: [
      ...promptLines,
      ...PRODUCT_FIDELITY_RULES,
      ...(input.customPrompt
        ? [
            `The styling note applies only to the scene and how the item is worn. Follow it only where it preserves the item's original appearance: ${JSON.stringify(input.customPrompt)}`,
          ]
        : []),
    ].join('\n'),
  };
}

export function isTryonEditResult(bytes: Uint8Array, input: TryonEditInput): boolean {
  return pngSize(bytes) === input.size;
}

export async function generateTryonImage(
  apiKey: string,
  input: TryonEditInput,
  request: typeof fetch = fetch,
  reportUsage?: (response: Response, usage?: Record<string, unknown>) => Promise<void>,
): Promise<Uint8Array> {
  const form = new FormData();
  for (const [name, value] of Object.entries(tryonEditParameters(input))) {
    form.set(name, value);
  }
  const productExt = input.productMimeType.slice('image/'.length);
  if (input.templateImage && input.templateMimeType) {
    const templateExt = input.templateMimeType.slice('image/'.length);
    form.append(
      'image[]',
      new Blob([new Uint8Array(input.templateImage)], { type: input.templateMimeType }),
      `template.${templateExt}`,
    );
    form.append(
      'image[]',
      new Blob([new Uint8Array(input.productImage)], { type: input.productMimeType }),
      `product.${productExt}`,
    );
  } else {
    form.set(
      'image[]',
      new Blob([new Uint8Array(input.productImage)], { type: input.productMimeType }),
      `product.${productExt}`,
    );
  }

  const response = await request(OPENAI_IMAGE_EDIT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    await reportUsage?.(response);
    await response.body?.cancel().catch(() => undefined);
    throw new OpenAiBackgroundError(response.status);
  }
  const payload = (await response.json()) as {
    data?: { b64_json?: unknown }[];
    usage?: Record<string, unknown>;
  };
  await reportUsage?.(response, payload.usage);
  const encoded = payload.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 20 * 1024 * 1024) {
    throw new Error('OpenAI hat keine verwendbaren Bilddaten geliefert.');
  }
  const output = decodeBase64(encoded);
  if (!isTryonEditResult(output, input)) {
    throw new Error('OpenAI hat kein passendes PNG geliefert.');
  }
  return output;
}
