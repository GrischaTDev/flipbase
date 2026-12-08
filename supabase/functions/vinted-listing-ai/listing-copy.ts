const attributeFields = ['category', 'brand', 'size', 'color', 'material'] as const;
const textFields = [
  ...attributeFields,
  'articleType',
  'audience',
  'intro',
  'condition',
  'sizeNote',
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

const fitNote =
  /\b(?:etikett\w*|labelgr[öo]ße|ausgeschildert|ausfallend|fällt|faellt|fallen|passt\s+(?:wie|eher)|sitzt\s+(?:wie|eher)|entspricht|wie\s+(?:gr(?:öße)?\.?\s*)?[xsml]+|eher\s+(?:wie|größe|[xsml]+)|runs\s+(?:small|large)|fits\s+like|tagged\s+size)\b/iu;

const coreDetailLine =
  /^([^\p{L}\p{N}#]{0,20})(Größe|Grösse|Farbe|Material|Zustand)\s*:\s*(\S.*)$/iu;
const iconDetailLine =
  /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s+(.+)$/u;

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
  return value as Copy;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');
}

function titleSize(copy: Copy, facts: Facts): string {
  if (facts.size.trim()) return facts.size.trim();
  const size = copy.size.trim();
  if (!copy.sizeNote.trim() && !fitNote.test(facts.description) && !fitNote.test(facts.title))
    return size;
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
  const brand = facts.brand || copy.brand;
  const color = facts.color || copy.color;
  // Nur das Hauptmaterial in den Titel; Mischangaben bleiben im Detailblock.
  // „Wolle“ entfällt beim „Wollpullover“, sonst stünde es doppelt im Titel.
  const mainMaterial = (facts.material || copy.material).split(/[,/]/u)[0]?.trim() ?? '';
  const materialStem = mainMaterial.toLowerCase().replace(/e$/u, '');
  const material =
    materialStem && !copy.articleType.toLowerCase().includes(materialStem) ? mainMaterial : '';
  const size = titleSize(copy, facts);
  const parts = [brand, copy.articleType, copy.audience, color, material, size];
  // Belegte Begriffe aus dem alten Titel (z. B. „Golf“ in #NikeGolf) auch dann
  // erhalten, wenn das Modell sie nur für den Hashtagblock geliefert hat.
  const tagKeys = new Set(copy.hashtags.map((tag) => tag.replace(/[#\s-]/gu, '').toLowerCase()));
  const brandKey = brand.replace(/\s+/gu, '').toLowerCase();
  const originalWords = facts.title.split(fitNote, 1)[0].match(/[\p{L}\p{N}]+/gu) ?? [];
  const retained = originalWords.filter((word) => {
    const key = word.toLowerCase();
    return (
      key.length >= 3 &&
      /\p{L}/u.test(word) &&
      !copy.articleType.toLowerCase().includes(key) &&
      (tagKeys.has(key) || tagKeys.has(brandKey + key))
    );
  });
  const keywords = [...copy.keywords, ...retained].filter(
    (word) => !/(?:^|\s)(?:x*[ls]|m|gr\.?|größe)(?:\s|$)/iu.test(word),
  );
  let title = assembleTitle([...parts, ...keywords]);
  const isOptimize = mode === 'optimize' || mode === 'rewrite';
  if (isOptimize && facts.title.trim() && normalizeText(title) === normalizeText(facts.title)) {
    const variants: string[][] = [
      [
        brand,
        ...keywords.slice(0, 1),
        copy.articleType,
        copy.audience,
        color,
        material,
        size,
        ...keywords.slice(1),
      ],
      [brand, copy.audience, copy.articleType, material, ...keywords, color, size],
      [
        brand,
        copy.articleType,
        color,
        material,
        copy.audience,
        size ? `Gr. ${size}` : '',
        ...keywords,
      ],
      [
        ...keywords.slice(0, 1),
        brand,
        copy.articleType,
        copy.audience,
        color,
        material,
        size,
        ...keywords.slice(1),
      ],
    ];
    for (const variant of variants) {
      const candidate = assembleTitle(variant);
      if (candidate && normalizeText(candidate) !== normalizeText(facts.title)) {
        title = candidate;
        break;
      }
    }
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
  const sourceTags = extractSourceHashtags(facts.description);
  const isOptimize = mode === 'optimize' || mode === 'rewrite';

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
    facts.brand || copy.brand,
    facts.material || copy.material,
    copy.audience,
    facts.color || copy.color,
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

function extractUserDetailLines(description: string) {
  const core = new Map<string, { icon: string; value: string }>();
  const extra: string[] = [];
  const extraSeen = new Set<string>();
  for (const rawLine of description.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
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
  return { core, extra };
}

function descriptionDetails(copy: Copy, facts: Facts) {
  const { core: original, extra } = extractUserDetailLines(facts.description);
  const fields = [
    ['📏', 'Größe', facts.size || copy.size],
    ['🎨', 'Farbe', facts.color || copy.color],
    ['🧵', 'Material', facts.material || copy.material],
    ['✨', 'Zustand', facts.condition || copy.condition],
  ];
  const lines: string[] = [];
  for (const [icon, label, fallback] of fields) {
    const saved = original.get(label.toLowerCase());
    let value = saved?.value || fallback.trim();
    const note = copy.sizeNote.trim();
    if (label === 'Größe' && note && !value.toLowerCase().includes(note.toLowerCase())) {
      value = [value, note].filter(Boolean).join(' · ');
    }
    if (value) lines.push((saved?.icon || icon) + ' ' + label + ': ' + value);
  }
  for (const line of extra) lines.push(line);
  return { text: lines.join('\n'), extra };
}

function stripDuplicateDetailLines(intro: string, extraIconLines: readonly string[]): string {
  const extraKeys = new Set(extraIconLines.map(normalizeText));
  return intro
    .replace(/^\s*(?:#[\p{L}\p{N}_]+[ \t]*)+$/gmu, '')
    .split(/\r?\n/u)
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (coreDetailLine.test(trimmed)) return false;
      if (extraKeys.has(normalizeText(trimmed))) return false;
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

export function formatListingCopy(value: unknown, facts: Facts, mode: ListingCopyMode) {
  const copy = readCopy(value);
  const details = descriptionDetails(copy, facts);
  const intro = stripDuplicateDetailLines(copy.intro, details.extra);
  const body = [intro, details.text].filter(Boolean).join('\n\n');
  const tags = listingHashtags(copy, facts, mode);
  while (tags.length > minTags && body.length + 2 + tags.join(' ').length > descriptionLimit)
    tags.pop();
  const description = [body, tags.join(' ')].filter(Boolean).join('\n\n');
  if (tags.length < minTags || description.length > descriptionLimit)
    throw new Error('Der Beschreibungsaufbau ist unvollständig.');
  const includeAttributes = mode !== 'rewrite';
  return {
    title: titleFromParts(copy, facts, mode),
    description,
    ...Object.fromEntries(
      attributeFields.map((field) => [field, includeAttributes ? copy[field].trim() : '']),
    ),
  };
}
