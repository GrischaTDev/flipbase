import type {
  VintedListingCategoryFields,
  VintedListingChoiceField,
} from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import type { VintedListingContent } from './vinted-listing-content';

export type VintedListingHealthSeverity = 'required' | 'recommended' | 'done';
export type VintedListingHealthTone = 'critical' | 'caution' | 'success';

export interface VintedListingHealthInput {
  readonly content: VintedListingContent;
  readonly photoCount: number;
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly accountIssue: string | null;
  readonly schema: VintedListingCategoryFields | null;
  readonly brandAvailable: boolean;
  readonly relisting?: boolean;
}

export interface VintedListingHealthItem {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly severity: VintedListingHealthSeverity;
  readonly field: string | null;
  readonly weight: number;
}

export interface VintedListingHealthSummary {
  readonly score: number;
  readonly requiredMissingCount: number;
  readonly recommendedMissingCount: number;
  readonly doneCount: number;
  readonly items: readonly VintedListingHealthItem[];
  readonly tone: VintedListingHealthTone;
  readonly headline: string;
}

const RECOMMENDED_PHOTOS = 4;
const RECOMMENDED_HASHTAGS = 5;
const RECOMMENDED_DESCRIPTION_CHARS = 60;

const SEVERITY_ORDER: Readonly<Record<VintedListingHealthSeverity, number>> = {
  required: 0,
  recommended: 1,
  done: 2,
};

function schemaHasField(
  schema: VintedListingCategoryFields | null,
  field: VintedListingChoiceField,
): boolean {
  return schema ? schema.fields.some((entry) => entry.field === field) : true;
}

function descriptionBodyLength(description: string): number {
  return description
    .replace(/#[\p{L}\p{N}_]{1,64}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim().length;
}

function hashtagCount(description: string): number {
  const tags = new Set<string>();
  for (const match of description.matchAll(/#([\p{L}\p{N}_]{1,64})/gu)) {
    tags.add(match[1].toLowerCase());
  }
  return tags.size;
}

export function evaluateVintedListingHealth(
  input: VintedListingHealthInput,
): VintedListingHealthSummary {
  const { content, photoCount, fieldErrors, accountIssue, schema, brandAvailable, relisting } =
    input;
  const items: VintedListingHealthItem[] = [];

  const push = (
    id: string,
    label: string,
    detail: string,
    severity: VintedListingHealthSeverity,
    field: string | null,
    weight: number,
  ) => {
    items.push({ id, label, detail, severity, field, weight });
  };

  // Pflichtfelder (rot, wenn fehlend oder ungültig)
  push(
    'account',
    'Zielkonto',
    accountIssue ?? 'Verbundenes Vinted-Konto ausgewählt.',
    accountIssue ? 'required' : 'done',
    'account',
    8,
  );

  const photosMissing = photoCount < 1 || Boolean(fieldErrors['photos']);
  push(
    'photos-required',
    'Artikelfotos',
    photosMissing
      ? (fieldErrors['photos'] ?? 'Füge mindestens ein Artikelfoto hinzu.')
      : `${photoCount} ${photoCount === 1 ? 'Foto' : 'Fotos'} hinzugefügt.`,
    photosMissing ? 'required' : 'done',
    'photos',
    12,
  );

  const titleMissing = !content.title.trim() || Boolean(fieldErrors['title']);
  push(
    'title',
    'Titel',
    titleMissing
      ? (fieldErrors['title'] ?? 'Ergänze einen aussagekräftigen Titel.')
      : 'Titel ausgefüllt.',
    titleMissing ? 'required' : 'done',
    'title',
    12,
  );

  const descriptionMissing = !content.description.trim() || Boolean(fieldErrors['description']);
  push(
    'description',
    'Beschreibung',
    descriptionMissing
      ? (fieldErrors['description'] ?? 'Beschreibe den Artikel und seinen Zustand.')
      : 'Beschreibung vorhanden.',
    descriptionMissing ? 'required' : 'done',
    'description',
    12,
  );

  if (!relisting) {
    const priceMissing =
      content.priceCents === null || content.priceCents <= 0 || Boolean(fieldErrors['price']);
    push(
      'price',
      'Verkaufspreis',
      priceMissing
        ? (fieldErrors['price'] ?? 'Lege einen Verkaufspreis über 0 € fest.')
        : 'Verkaufspreis festgelegt.',
      priceMissing ? 'required' : 'done',
      'price',
      10,
    );

    const categoryMissing = content.categoryId === null || Boolean(fieldErrors['category']);
    push(
      'category',
      'Kategorie',
      categoryMissing
        ? (fieldErrors['category'] ?? 'Wähle eine passende Vinted-Kategorie aus.')
        : 'Kategorie ausgewählt.',
      categoryMissing ? 'required' : 'done',
      'category',
      8,
    );

    if (schemaHasField(schema, 'package') || fieldErrors['package']) {
      const packageMissing = content.packageSizeId === null || Boolean(fieldErrors['package']);
      push(
        'package',
        'Paketgröße',
        packageMissing
          ? (fieldErrors['package'] ?? 'Wähle eine Paketgröße für den Versand.')
          : 'Paketgröße ausgewählt.',
        packageMissing ? 'required' : 'done',
        'package',
        8,
      );
    }

    if (schemaHasField(schema, 'condition') || fieldErrors['condition']) {
      const conditionMissing = content.conditionId === null || Boolean(fieldErrors['condition']);
      push(
        'condition',
        'Zustand',
        conditionMissing
          ? (fieldErrors['condition'] ?? 'Wähle den Artikelzustand aus.')
          : 'Zustand angegeben.',
        conditionMissing ? 'required' : 'done',
        'condition',
        6,
      );
    }

    if ((schema && schemaHasField(schema, 'size')) || fieldErrors['size']) {
      const sizeFilled = content.sizeId !== null || Boolean(content.sizeLabel.trim());
      const sizeMissing = !sizeFilled || Boolean(fieldErrors['size']);
      push(
        'size',
        'Größe',
        sizeMissing ? (fieldErrors['size'] ?? 'Wähle eine Größe aus.') : 'Größe angegeben.',
        sizeMissing ? 'required' : 'done',
        'size',
        6,
      );
    }

    if (fieldErrors['accessory_department']) {
      push(
        'accessory_department',
        'Zielgruppe',
        fieldErrors['accessory_department'],
        'required',
        'accessory_department',
        4,
      );
    }
  }

  // Empfohlene Qualitätskriterien (orange/gelb, wenn offen)
  const hasEnoughPhotos = photoCount >= RECOMMENDED_PHOTOS;
  push(
    'photos-recommended',
    `Mindestens ${RECOMMENDED_PHOTOS} Fotos`,
    hasEnoughPhotos
      ? `${photoCount} Fotos – gute Produktansicht aus mehreren Perspektiven.`
      : photoCount === 0
        ? `Empfohlen: mindestens ${RECOMMENDED_PHOTOS} Fotos (Vorderseite, Rückseite, Etikett, Details).`
        : `${photoCount} von ${RECOMMENDED_PHOTOS} empfohlenen Fotos – weitere Perspektiven steigern Verkaufschancen.`,
    hasEnoughPhotos ? 'done' : 'recommended',
    'photos',
    8,
  );

  if (!relisting && (brandAvailable || fieldErrors['brand'])) {
    const brandFilled = content.brandId !== null || Boolean(content.brandLabel.trim());
    const brandError = fieldErrors['brand'];
    push(
      'brand',
      'Marke',
      brandError
        ? brandError
        : brandFilled
          ? 'Marke angegeben.'
          : 'Marke ergänzen – Käufer filtern gezielt danach.',
      brandError ? 'required' : brandFilled ? 'done' : 'recommended',
      'brand',
      6,
    );
  }

  if (!relisting && (schemaHasField(schema, 'color') || fieldErrors['color'])) {
    const colorFilled = content.colorIds.length > 0 || content.colorLabels.length > 0;
    const colorError = fieldErrors['color'];
    push(
      'color',
      'Farbe',
      colorError
        ? colorError
        : colorFilled
          ? 'Farbe angegeben.'
          : 'Mindestens eine Hauptfarbe angeben.',
      colorError ? 'required' : colorFilled ? 'done' : 'recommended',
      'color',
      4,
    );
  }

  if (!relisting && (schemaHasField(schema, 'material') || fieldErrors['material'])) {
    const materialFilled = content.materialIds.length > 0 || content.materialLabels.length > 0;
    const materialError = fieldErrors['material'];
    push(
      'material',
      'Material',
      materialError
        ? materialError
        : materialFilled
          ? 'Material angegeben.'
          : 'Material angeben (z. B. Baumwolle, Wolle, Kaschmir).',
      materialError ? 'required' : materialFilled ? 'done' : 'recommended',
      'material',
      5,
    );
  }

  const bodyChars = descriptionBodyLength(content.description);
  const hasGoodDescription = !descriptionMissing && bodyChars >= RECOMMENDED_DESCRIPTION_CHARS;
  push(
    'description-detail',
    'Ausführliche Beschreibung',
    hasGoodDescription
      ? 'Beschreibung enthält ausreichend Artikeldetails.'
      : 'Ergänze Details wie Maße, Passform oder Zustandshinweise.',
    hasGoodDescription ? 'done' : 'recommended',
    'description',
    4,
  );

  const tags = hashtagCount(content.description);
  const hasHashtags = tags >= RECOMMENDED_HASHTAGS;
  push(
    'description-hashtags',
    'Hashtags für Reichweite',
    hasHashtags
      ? `${tags} Hashtags vorhanden.`
      : `Empfohlen: mindestens ${RECOMMENDED_HASHTAGS} passende Hashtags am Ende der Beschreibung.`,
    hasHashtags ? 'done' : 'recommended',
    'description',
    3,
  );

  const sorted = [...items].sort(
    (left, right) => SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity],
  );
  const requiredMissingCount = sorted.filter((item) => item.severity === 'required').length;
  const recommendedMissingCount = sorted.filter((item) => item.severity === 'recommended').length;
  const doneCount = sorted.filter((item) => item.severity === 'done').length;

  const totalWeight = sorted.reduce((sum, item) => sum + item.weight, 0);
  const earnedWeight = sorted.reduce(
    (sum, item) => sum + (item.severity === 'done' ? item.weight : 0),
    0,
  );
  const rawScore = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;
  const score =
    requiredMissingCount > 0
      ? Math.min(rawScore, 95)
      : recommendedMissingCount === 0
        ? 100
        : Math.min(rawScore, 99);

  const tone: VintedListingHealthTone =
    requiredMissingCount > 0 ? 'critical' : recommendedMissingCount > 0 ? 'caution' : 'success';

  const headline =
    requiredMissingCount > 0
      ? `${requiredMissingCount} ${requiredMissingCount === 1 ? 'Pflichtangabe fehlt' : 'Pflichtangaben fehlen'}`
      : recommendedMissingCount > 0
        ? `Bereit · ${recommendedMissingCount} ${recommendedMissingCount === 1 ? 'Empfehlung' : 'Empfehlungen'}`
        : 'Vollständig ausgefüllt';

  return {
    score,
    requiredMissingCount,
    recommendedMissingCount,
    doneCount,
    items: sorted,
    tone,
    headline,
  };
}
