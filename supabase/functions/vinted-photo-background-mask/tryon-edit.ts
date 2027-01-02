import { OPENAI_BACKGROUND_MODEL } from './background-edit.ts';
import { defaultAiSystemPrompts, type AiSystemPromptTexts } from '../_shared/ai-system-prompts.ts';
import {
  IMAGE_EDIT_SIZES,
  type ImageEditSize,
  type ImageEditSource,
  type ReportImageUsage,
  requestImageEdit,
} from './image-edit-request.ts';
import { parseImageDataUri } from './provider.ts';

const MAX_TRYON_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_CUSTOM_PROMPT_CHARS = 300;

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
    'Frame from just below the chin down, with the entire face outside the frame and no recognizable face in reflections, keeping focus purely on the item.',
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
    'Everyday home in window light with subtle signs of use, such as a worn door frame or a coat hook.',
  neutral_wall:
    'Plain matte off-white or warm light-grey wall with even soft natural daylight and subtle shadow.',
};

export interface TryonEditInput {
  readonly productImage: Uint8Array;
  readonly productMimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly templateImage?: Uint8Array;
  readonly templateMimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly garmentSlot: TryonGarmentSlot;
  readonly framing: TryonFraming;
  readonly style: TryonStyle;
  readonly mirrorSelfie?: boolean;
  readonly setting: TryonSetting;
  readonly customPrompt: string;
  readonly size: ImageEditSize;
  /** Betreibertexte aus der Administration; ohne Angabe gelten die Standardtexte. */
  readonly prompts?: AiSystemPromptTexts;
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
  const mirrorSelfie = body['mirrorSelfie'] ?? false;
  const rawPrompt = body['customPrompt'] ?? '';

  if (
    typeof imageDataUrl !== 'string' ||
    !isOneOf(garmentSlot, GARMENT_SLOT_DESCRIPTIONS) ||
    !isOneOf(framing, FRAMING_DESCRIPTIONS) ||
    !isOneOf(style, STYLE_DESCRIPTIONS) ||
    typeof mirrorSelfie !== 'boolean' ||
    (mirrorSelfie && (framing === 'flatlay' || !!templateDataUrl)) ||
    !isOneOf(setting, SETTING_DESCRIPTIONS) ||
    typeof rawPrompt !== 'string'
  ) {
    throw new Error('Ungültige Tragebild-Anfrage.');
  }

  const size = IMAGE_EDIT_SIZES.find((candidate) => candidate === requestedSize);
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
    mirrorSelfie,
    framing,
    style,
    setting,
    customPrompt,
    size,
  };
}

export function tryonEditParameters(input: TryonEditInput) {
  const slotDescription = GARMENT_SLOT_DESCRIPTIONS[input.garmentSlot];
  const interiors = [
    'a narrow entrance hall',
    'a window by a stair landing',
    'an ordinary living room doorway',
    'a sloping attic wall',
  ];
  const location =
    !input.templateImage &&
    input.framing !== 'flatlay' &&
    (input.setting === 'mirror_home' || input.setting === 'daylight_studio')
      ? ['Location: ' + interiors[Math.floor(Math.random() * interiors.length)]]
      : [];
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
        ...(input.framing === 'flatlay'
          ? ['Overhead shot, no person, phone or mirror.']
          : [
              STYLE_DESCRIPTIONS[input.style],
              input.mirrorSelfie
                ? 'A natural mirror selfie with one phone held to the side, away from the product. Keep the requested crop, even in the reflection. Use a street window reflection outdoors. Use even front light from behind the mirror, no window visible behind the wearer. Expose for the scarf or garment, not the room.'
                : 'Direct camera photo taken by another person. No phone, selfie pose or mirror reflection.',
            ]),
        SETTING_DESCRIPTIONS[input.setting],
        'Use a candid, slightly off-centre composition. No staged bedroom, bed, bedside table, plants or catalogue decor.',
        ...location,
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
      (input.prompts ?? defaultAiSystemPrompts).photo_tryon_fidelity,
      'Match the visible product colors side by side with the source, not a generic version of this garment. Sample the largest evenly lit fabric area, then the narrow accent lines and darkest threads separately. Keep their midtone chroma, brightness, undertone and contrast. Adapt the scene exposure to the item, with soft neutral frontal fill. No pastel haze, lifted blacks, warm filter or extra saturation. Match stitch spacing, zipper teeth, buttons and edge widths at the same scale relative to the garment.',
      ...(input.garmentSlot === 'scarf' && !input.templateImage && input.framing !== 'flatlay'
        ? [
            'Drape the scarf naturally around the neck. A loose wrap with both ends hanging on either side of the chest at slightly different heights is preferred. Keep a realistic length relative to the wearer; do not extend the fabric to fill the frame.',
          ]
        : []),
      ...(input.garmentSlot === 'scarf'
        ? [
            'Let the fabric fold, overlap and hang naturally. Match the fabric details, not the pose or outline of the product photo. Preserve the label size and distance to the edge without duplicating it. Keep a plain hem plain.',
            'For fringe, measure individual strand thickness and length as fractions of the flat hem width in the source. At both ends reproduce the same number and spacing of fine strands per stripe, in the matching yarn color. For short fine fringe aim for tips about one quarter of a hem width below the woven edge, never more than one third, with individual threads about 1/60 of the width. Leave small irregular gaps. Do not group threads into thick cords, braids or tassels. Only keep longer or heavier fringe if clearly present on the actual item.',
          ]
        : []),
      ...(input.customPrompt
        ? [
            `The styling note applies only to the scene and how the item is worn. Follow it only where it preserves the item's original appearance: ${JSON.stringify(input.customPrompt)}`,
          ]
        : []),
    ].join('\n'),
  };
}

export function generateTryonImage(
  apiKey: string,
  input: TryonEditInput,
  request: typeof fetch = fetch,
  reportUsage?: ReportImageUsage,
): Promise<Uint8Array> {
  const product: ImageEditSource = {
    name: 'product',
    bytes: input.productImage,
    mimeType: input.productMimeType,
  };
  return requestImageEdit(
    apiKey,
    tryonEditParameters(input),
    input.templateImage && input.templateMimeType
      ? [
          { name: 'template', bytes: input.templateImage, mimeType: input.templateMimeType },
          product,
        ]
      : [product],
    request,
    reportUsage,
  );
}
