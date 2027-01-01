import { listingPayment, listingShipping } from '../_shared/ai-system-prompts.ts';
import {
  certainValue,
  contradictsColor,
  hasSizeComparison,
  naturalListingText,
} from './listing-text-rules.ts';

const attributeFields = ['category', 'brand', 'size', 'color', 'material'] as const;
// Kurzfassung des Titels für Käufer aus anderen Ländern; die Größe ergänzt Flipbase.
const translations = [
  ['titleEn', 'EN', 'size'],
  ['titleFr', 'FR', 'taille'],
  ['titleIt', 'IT', 'taglia'],
  ['titleNl', 'NL', 'maat'],
] as const;
const translationLimit = 100;
const textFields = [
  ...attributeFields,
  'articleType',
  'audience',
  'intro',
  'condition',
  'titleEn',
  'titleFr',
  'titleIt',
  'titleNl',
] as const;
const minTags = 5;
const maxTags = 10;
const titleLimit = 100;
const descriptionLimit = 2000;

export const listingCopySchema = {
  type: 'object',
  additionalProperties: false,
  required: [...textFields, 'keywords', 'hashtags'],
  properties: {
    ...Object.fromEntries(textFields.map((field) => [field, { type: 'string' }])),
    keywords: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    hashtags: { type: 'array', items: { type: 'string' }, minItems: minTags, maxItems: maxTags },
  },
};

type Copy = Record<(typeof textFields)[number], string> & {
  keywords: string[];
  hashtags: string[];
};
type Facts = Record<
  (typeof attributeFields)[number] | 'title' | 'description' | 'condition',
  string
>;
export type ListingCopyMode = 'rewrite' | 'details' | 'optimize' | 'complete';
export interface ListingCopyEvidence {
  readonly hasPhotos: boolean;
  readonly reviewDetails: boolean;
  readonly articleNotes: string;
}

const isOptimizing = (mode: ListingCopyMode) => mode === 'optimize' || mode === 'rewrite';

const fitNote =
  /\b(?:etikett\w*|labelgr[öo]ße|ausgeschildert|ausfallend|fällt|faellt|fallen|passt\s+(?:wie|eher)|sitzt\s+(?:wie|eher)|entspricht|wie\s+(?:gr(?:öße)?\.?\s*)?[xsml]+|eher\s+(?:wie|größe|[xsml]+)|runs\s+(?:small|large)|fits\s+like|tagged\s+size)\b/iu;

const coreDetailLine =
  /^([^\p{L}\p{N}#]{0,20})(Größe|Grösse|Farbe|Material|Zustand)\s*:\s*(\S.*)$/iu;
const iconDetailLine =
  /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s+(.+)$/u;

// Etikettangaben können auch aus alten Detailzeilen und Hashtags zurückkommen.
// Ohne Bezeichnung nur typische Codeformen entfernen, keine Größen oder Modellnamen.
const labelledCode =
  /\b(?:(?:die|der|mit|laut)[ \t]+)?(?:(?:produktions|hersteller|modell|artikel|style|farb|chargen|serien)[ -]?(?:kennzeichnung|nummer|code|nr\.?)|sku|ean|art\.-?nr\.?)[ \t]*(?::|#|ist|lautet)?[ \t]*(?:\d+er[ \t]+\d{4}|(?=[a-z./_-]*\d)[a-z0-9]+(?:[./_-][a-z0-9]+)*)\b/giu;
const fabricAndColorCode = /\b[a-z]{2}\d{2}[a-z][ \t]+\d{4}\b/giu;
const labelCode =
  /(?<![\p{L}\p{N}])#?(?:\d{1,2}[a-z]{2,}\d+[a-z0-9]*|\d[nm]p[a-z]*|8n|[a-z]{2}\d{2,}[a-z]\d*)(?:[-_/][a-z0-9]+)*(?![\p{L}\p{N}])/giu;

const translationLine = /^(?:EN|FR|IT|NL)\s*:\s/u;

function withoutLabelCodes(text: string): string {
  const cleaned = text
    .replace(labelledCode, '')
    .replace(fabricAndColorCode, '')
    .replace(labelCode, '');
  if (cleaned === text) return text;
  return cleaned
    .replace(/\([ \t]*\)/gu, '')
    .replace(/^[^\p{L}\p{N}\r\n]*$/gmu, '')
    .replace(/[ \t]+([.,;])/gu, '$1')
    .replace(/([.!?])[,.;]+/gu, '$1')
    .replace(/^[ \t.,;·–-]+|[ \t,;·–-]+$/gmu, '')
    .replace(/[ \t]{2,}/gu, ' ')
    .trim();
}

function readCopy(value: unknown): Copy {
  if (!value || typeof value !== 'object') throw new Error('Ungültiger Inseratsvorschlag.');
  const copy = value as Record<string, unknown>;
  if (textFields.some((field) => typeof copy[field] !== 'string'))
    throw new Error('Ungültige Textangabe.');
  for (const field of ['keywords', 'hashtags']) {
    const list = copy[field];
    if (!Array.isArray(list) || !list.every((item) => typeof item === 'string'))
      throw new Error('Ungültige Schlagwörter.');
  }
  const result = value as Copy;
  return {
    ...result,
    ...Object.fromEntries(textFields.map((field) => [field, withoutLabelCodes(result[field])])),
    keywords: result.keywords.map(withoutLabelCodes).filter(Boolean),
    hashtags: result.hashtags.map(withoutLabelCodes).filter(Boolean),
  };
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');
}

const withoutSize = /^(?:einheitsgr(?:ö|oe)(?:ß|ss)e|one size|os|keine)$/iu;

function titleSize(copy: Copy, facts: Facts): string {
  if (withoutSize.test(copy.size.trim())) return '';
  if (facts.size.trim()) return copy.size.trim();
  const size = copy.size.trim();
  if (!fitNote.test(facts.description) && !fitNote.test(facts.title)) return size;
  // Ohne Inseratsfeld darf bei widersprüchlichen Größen nur die bereits im Titel gewählte Größe bleiben.
  const sourceSizes = facts.title.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return !fitNote.test(facts.title) && sourceSizes.includes(size.toLowerCase()) ? size : '';
}

function assembleTitle(sequence: readonly string[]): string {
  let title = '';
  for (const part of sequence) {
    const word = part.trim().replace(/\s+/gu, ' ');
    if (!word || fitNote.test(word) || word.includes('#')) continue;
    if ((' ' + title.toLowerCase() + ' ').includes(' ' + word.toLowerCase() + ' ')) continue;
    const candidate = [title, word].filter(Boolean).join(' ');
    if (candidate.length <= titleLimit && !fitNote.test(candidate)) title = candidate;
  }
  return title;
}

function titleFromParts(copy: Copy, facts: Facts, mode: ListingCopyMode) {
  const brand = copy.brand;
  const fullColor = copy.color.trim();
  // Die Details behalten die vollständige Farbe. Im Titel folgt ein Farbzusatz
  // wie „Slate Blue“ erst nach dem Material bei den weiteren Suchbegriffen.
  const shade = /^([^()]+?)\s*\(([\p{L}][\p{L} -]*)\)$/u.exec(fullColor);
  const color = (shade?.[1] ?? fullColor).replace(/\s*,\s*/gu, ' ');
  // Nur das Hauptmaterial in den Titel; Mischangaben bleiben im Detailblock.
  // „Wolle“ entfällt beim „Wollpullover“, sonst stünde es doppelt im Titel.
  const mainMaterial = copy.material.split(/[,/]/u)[0]?.trim() ?? '';
  const materialStem = mainMaterial.toLowerCase().replace(/e$/u, '');
  const material =
    materialStem && !copy.articleType.toLowerCase().includes(materialStem) ? mainMaterial : '';
  const size = titleSize(copy, facts).replace(/^(?:gr(?:öße|össe|oesse)?\.?|size)\s*:?\s+/iu, '');
  // Belegte Begriffe aus dem alten Titel (z. B. „Golf“ in #NikeGolf) auch dann
  // erhalten, wenn das Modell sie nur für den Hashtagblock geliefert hat.
  const tagKeys = new Set(copy.hashtags.map((tag) => tag.replace(/[#\s-]/gu, '').toLowerCase()));
  const brandKey = brand.replace(/\s+/gu, '').toLowerCase();
  const originalWords = facts.title.split(fitNote, 1)[0].match(/[\p{L}\p{N}]+/gu) ?? [];
  const retained = originalWords.filter((word) => {
    const key = word.toLowerCase();
    return (
      !contradictsColor(word, copy.color, copy.brand) &&
      key.length >= 3 &&
      /\p{L}/u.test(word) &&
      !copy.articleType.toLowerCase().includes(key) &&
      (tagKeys.has(key) || tagKeys.has(brandKey + key))
    );
  });
  const keywords = [shade?.[2] ?? '', ...copy.keywords, ...retained].filter(
    (word) => word && !/(?:^|\s)(?:x*[ls]|m|gr\.?|größe)(?:\s|$)/iu.test(word),
  );
  const parts = [
    brand,
    copy.articleType,
    size ? 'Gr. ' + size : '',
    copy.audience,
    color,
    material,
  ];
  let title = assembleTitle([...parts, ...keywords]);
  const isOptimize = isOptimizing(mode);
  if (isOptimize && keywords.length > 1 && normalizeText(title) === normalizeText(facts.title)) {
    // Beim Relist nur die Suchbegriffe am Ende variieren.
    title = assembleTitle([...parts, ...keywords.slice(1), keywords[0]]);
  }
  if (!title) throw new Error('Der Inseratstitel fehlt.');
  return title;
}

function normalizeTag(value: string): string | null {
  const tag = value
    .normalize('NFC')
    .trim()
    .replace(/^#/u, '')
    .replace(/[\s-]+/gu, '');
  if (!/^[\p{L}\p{N}_]+$/u.test(tag) || tag.length > 64) return null;
  return '#' + tag;
}

function extractSourceHashtags(description: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of description.matchAll(/#([\p{L}\p{N}_]{1,64})/gu)) {
    const normalized = normalizeTag(match[0]);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      found.push(normalized);
    }
  }
  return found;
}

function reorderTagsDeterministically(tags: readonly string[]): string[] {
  if (tags.length < 2) return [...tags];
  const shift = Math.max(1, Math.min(tags.length - 1, Math.floor(tags.length / 3)));
  const rotated = [...tags.slice(shift), ...tags.slice(0, shift)];
  const evens = rotated.filter((_, index) => index % 2 === 0);
  const odds = rotated.filter((_, index) => index % 2 === 1);
  return [...odds, ...evens];
}

function listingHashtags(copy: Copy, facts: Facts, mode: ListingCopyMode) {
  const unique = new Map<string, string>();
  const add = (value: string) => {
    const tag = normalizeTag(value);
    if (!tag) return;
    const key = tag.toLowerCase();
    if (!unique.has(key)) unique.set(key, tag);
  };
  const sourceTags = extractSourceHashtags(facts.description).filter(
    (tag) => !contradictsColor(tag, copy.color, copy.brand),
  );
  const isOptimize = isOptimizing(mode);

  if (isOptimize && sourceTags.length) {
    // Vorhandene relevante Verkäufer-Hashtags im Optimierungsmodus vollständig bewahren.
    for (const tag of copy.hashtags) add(tag);
    for (const tag of sourceTags) add(tag);
  } else {
    for (const tag of sourceTags) add(tag);
    for (const tag of copy.hashtags) add(tag);
  }

  // Nach dem Entfernen doppelter Schreibweisen mit belegten Suchbegriffen auffüllen.
  for (const qualifier of [
    copy.brand,
    copy.material,
    copy.audience,
    copy.color,
    ...copy.keywords,
  ]) {
    if (unique.size >= minTags) break;
    if (qualifier.trim() && !fitNote.test(qualifier) && copy.articleType.trim())
      add(qualifier + copy.articleType);
  }
  let tags = Array.from(unique.values()).slice(0, maxTags);
  if (isOptimize && sourceTags.length >= 2) {
    const sourceOrder = sourceTags.map((tag) => tag.toLowerCase());
    const resultSourceOrder = tags
      .map((tag) => tag.toLowerCase())
      .filter((key) => sourceOrder.includes(key));
    const sameOrder =
      resultSourceOrder.length === sourceOrder.length &&
      resultSourceOrder.every((key, index) => key === sourceOrder[index]);
    if (sameOrder) tags = reorderTagsDeterministically(tags);
  }
  return tags;
}

function saleDetail(line: string) {
  const text = line.replace(/^[^\p{L}\p{N}#]+/u, '');
  if (/^(?:versand\b|kein versand\b|nur abholung\b)/iu.test(text)) return 'shipping';
  if (/^(?:(?:be)?zahlung|zahlungs(?:art|weise|möglichkeiten))\b/iu.test(text)) return 'payment';
  return null;
}

function extractUserDetailLines(description: string, optimize: boolean) {
  const core = new Map<string, { icon: string; value: string }>();
  const extra: string[] = [];
  const extraSeen = new Set<string>();
  const terms = new Map<string, string>();
  for (const rawLine of description.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const term = optimize && !line.includes('#') && saleDetail(line);
    if (term) {
      if (!terms.has(term)) terms.set(term, line);
      continue;
    }
    const coreMatch = coreDetailLine.exec(line);
    if (coreMatch) {
      const [, prefix, label, value] = coreMatch;
      core.set(label.toLowerCase().replace('grösse', 'größe'), {
        icon: /\p{Extended_Pictographic}/u.test(prefix) ? prefix.trim() : '',
        value: value.trim(),
      });
      continue;
    }
    const iconMatch = iconDetailLine.exec(line);
    if (iconMatch && !line.includes('#')) {
      const key = normalizeText(line);
      if (!extraSeen.has(key)) {
        extraSeen.add(key);
        extra.push(line);
      }
    }
  }
  return { core, extra, terms };
}

/**
 * Die Artikelangaben gelten vor alten Zeilen der Beschreibung. Eine alte Zeile bleibt nur,
 * wenn sie dieselbe Angabe genauer macht (Materialanteile, Mängel hinter dem Zustand).
 */
function detailValue(label: string, value: string, saved: string): string {
  if (!value) return hasSizeComparison(saved) ? '' : certainValue(saved);
  const savedText = normalizeText(saved);
  if (label === 'Material' && /\d\s*%/u.test(saved)) {
    const materials = value.split(',').map(normalizeText);
    if (materials.every((material) => savedText.includes(material))) return saved;
  }
  if (label === 'Zustand' && savedText.startsWith(normalizeText(value))) {
    const addition = savedText.slice(normalizeText(value).length);
    if (/^\s*[,;.(–-]/u.test(addition)) return saved;
  }
  return value;
}

function descriptionDetails(copy: Copy, facts: Facts, mode: ListingCopyMode) {
  const optimize = isOptimizing(mode);
  const {
    core: original,
    extra: savedLines,
    terms,
  } = extractUserDetailLines(facts.description, optimize);
  // Auch alte Symbolzeilen können Etikettvergleiche oder KI-Kommentare enthalten.
  const extra = savedLines.filter((line) => naturalListingText(line, facts.description, false));
  const fields = [
    ['📏', 'Größe', copy.size],
    ['🎨', 'Farbe', copy.color],
    ['🧵', 'Material', copy.material],
    ['✨', 'Zustand', copy.condition],
  ];
  const lines: string[] = [];
  for (const [icon, label, value] of fields) {
    const saved = original.get(label.toLowerCase());
    const text = detailValue(label, value.trim(), saved?.value ?? '');
    if (text) lines.push((saved?.icon || icon) + ' ' + label + ': ' + text);
  }
  lines.push(...extra);
  let intro = stripDuplicateDetailLines(copy.intro, extra);
  if (optimize) {
    intro = intro
      .replace(/(?:^|(?<=[.!?])[ \t]+)(?:📦[ \t]*)?Versand innerhalb eines Tages(?:[.!]|$)/gimu, '')
      .replace(
        /(?:^|(?<=[.!?])[ \t]+)(?:💳[ \t]*)?Zahlung per Überweisung oder PayPal(?:[.!]|$)/gimu,
        '',
      )
      .split(/\r?\n/u)
      .filter((line) => {
        const term = saleDetail(line);
        if (!term) return true;
        if (!terms.has(term)) terms.set(term, line.trim());
        return false;
      })
      .join('\n')
      .replace(/\n{3,}/gu, '\n\n')
      .trim();
    lines.push(terms.get('shipping') ?? listingShipping, terms.get('payment') ?? listingPayment);
  }
  return { text: lines.join('\n'), intro };
}

function stripDuplicateDetailLines(intro: string, extraIconLines: readonly string[]): string {
  const extraKeys = new Set(extraIconLines.map(normalizeText));
  return intro
    .replace(/^\s*(?:#[\p{L}\p{N}_]+[ \t]*)+$/gmu, '')
    .split(/\r?\n/u)
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (coreDetailLine.test(trimmed) || translationLine.test(trimmed)) return false;
      if (extraKeys.has(normalizeText(trimmed))) return false;
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

// „Daunenjacke“ allein belegt kein Material „Daunen“, ein „M“ im Wort keine Größe.
function mentionsValue(source: string, value: string) {
  const words = (text: string) =>
    ' ' +
    normalizeText(text)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() +
    ' ';
  return words(source).includes(words(value));
}

/** Nur bei der erneuten Detailprüfung dürfen belegte Korrekturen bestehende Werte ersetzen. */
function withArticleFacts(
  copy: Copy,
  facts: Facts,
  mode: ListingCopyMode,
  evidence: ListingCopyEvidence,
): Copy {
  const source = normalizeText([facts.title, facts.description, evidence.articleNotes].join(' '));
  const notes = normalizeText(evidence.articleNotes);
  const result = { ...copy };
  for (const field of [...attributeFields, 'condition'] as const) {
    const suggested = certainValue(copy[field]);
    const supported = !isOptimizing(mode) || evidence.hasPhotos || mentionsValue(source, suggested);
    // Kategorien sind Katalogpfade. Der Hinweis nennt meist nur die Artikelart im Singular.
    const fromNotes = notes && (field === 'category' || mentionsValue(notes, suggested));
    const correction =
      evidence.reviewDetails &&
      (evidence.hasPhotos || fromNotes) &&
      !(field === 'size' && hasSizeComparison(suggested));
    result[field] =
      (correction && suggested) || facts[field].trim() || (supported ? suggested : '');
  }
  if (hasSizeComparison(result.size)) result.size = '';
  // Eine erkannte Grundfarbe ist genauer als „Bunt“.
  const colors = result.color.split(',').map((color) => color.trim());
  const plainColors = colors.filter((color) => !/^(?:bunt|mehrfarbig)$/iu.test(color));
  if ((!facts.color.trim() || facts.color !== result.color) && plainColors.length)
    result.color = plainColors.join(', ');
  const usable = (term: string) =>
    Boolean(certainValue(term)) &&
    !hasSizeComparison(term) &&
    !contradictsColor(term, result.color, result.brand);
  return {
    ...result,
    articleType: certainValue(copy.articleType),
    audience: certainValue(copy.audience),
    keywords: copy.keywords.filter(usable),
    hashtags: copy.hashtags.filter(usable),
  };
}

function translatedTitles(copy: Copy): string {
  return translations
    .flatMap(([field, language, sizeWord]) => {
      const title = certainValue(copy[field]);
      if (
        !title ||
        title.length > translationLimit ||
        title.includes('#') ||
        contradictsColor(title, copy.color, copy.brand)
      )
        return [];
      return [`${language}: ${title}${copy.size ? `, ${sizeWord} ${copy.size}` : ''}`];
    })
    .join('\n');
}

export function formatListingCopy(
  value: unknown,
  source: Facts,
  mode: ListingCopyMode,
  evidence: ListingCopyEvidence,
) {
  const facts = {
    ...source,
    title: withoutLabelCodes(source.title),
    description: withoutLabelCodes(source.description),
  };
  const copy = withArticleFacts(readCopy(value), facts, mode, evidence);
  copy.intro = naturalListingText(
    copy.intro,
    [facts.title, facts.description, evidence.articleNotes].join('\n'),
    hasSizeComparison(evidence.articleNotes),
  );
  const details = descriptionDetails(copy, facts, mode);
  const name = [copy.brand, copy.articleType].filter(Boolean).join(' ');
  const intro =
    details.intro ||
    (name && `Ich verkaufe hier: ${name}${copy.color ? ' in ' + copy.color : ''}.`);
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');
  const body = join(intro, details.text);
  // Alte Tags wie #Steppjacke nach einer Korrektur nicht wieder in den Vorschlag einfügen.
  const corrected =
    evidence.reviewDetails &&
    attributeFields.some((field) => facts[field] && copy[field] !== facts[field]);
  const tags = listingHashtags(copy, corrected ? { ...facts, description: '' } : facts, mode);
  while (tags.length > minTags && body.length + 2 + tags.join(' ').length > descriptionLimit)
    tags.pop();
  let description = join(body, translatedTitles(copy), tags.join(' '));
  if (description.length > descriptionLimit) description = join(body, tags.join(' '));
  if (tags.length < minTags || description.length > descriptionLimit)
    throw new Error('Der Beschreibungsaufbau ist unvollständig.');
  const includeAttributes = mode !== 'rewrite';
  return {
    title: titleFromParts(copy, facts, mode),
    description,
    condition: includeAttributes ? copy.condition.trim() : '',
    audience: includeAttributes ? copy.audience.trim() : '',
    ...Object.fromEntries(
      attributeFields.map((field) => [field, includeAttributes ? copy[field].trim() : '']),
    ),
  };
}
