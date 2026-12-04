const attributeFields = ['category', 'brand', 'size', 'color', 'material'] as const;
const textFields = [
  ...attributeFields,
  'articleType',
  'audience',
  'intro',
  'condition',
  'sizeNote',
] as const;
const minTags = 20;
const maxTags = 30;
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
const fitNote =
  /\b(?:etikett\w*|labelgr[öo]ße|ausgeschildert|ausfallend|fällt|faellt|fallen|passt\s+(?:wie|eher)|sitzt\s+(?:wie|eher)|entspricht|wie\s+(?:gr(?:öße)?\.?\s*)?[xsml]+|eher\s+(?:wie|größe|[xsml]+)|runs\s+(?:small|large)|fits\s+like|tagged\s+size)\b/iu;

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

function titleSize(copy: Copy, facts: Facts): string {
  if (facts.size.trim()) return facts.size.trim();
  const size = copy.size.trim();
  if (!copy.sizeNote.trim() && !fitNote.test(facts.description) && !fitNote.test(facts.title))
    return size;
  // Ohne Inseratsfeld darf bei widersprüchlichen Größen nur die bereits im Titel gewählte Größe bleiben.
  const sourceSizes = facts.title.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return !fitNote.test(facts.title) && sourceSizes.includes(size.toLowerCase()) ? size : '';
}

function titleFromParts(copy: Copy, facts: Facts) {
  const brand = facts.brand || copy.brand;
  const parts = [
    brand,
    copy.articleType,
    copy.audience,
    facts.color || copy.color,
    titleSize(copy, facts),
  ];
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
  let title = '';
  for (const part of [...parts, ...keywords]) {
    const word = part.trim().replace(/\s+/gu, ' ');
    if (!word || fitNote.test(word) || word.includes('#')) continue;
    if ((' ' + title.toLowerCase() + ' ').includes(' ' + word.toLowerCase() + ' ')) continue;
    const candidate = [title, word].filter(Boolean).join(' ');
    if (candidate.length <= titleLimit && !fitNote.test(candidate)) title = candidate;
  }
  if (!title) throw new Error('Der Inseratstitel fehlt.');
  return title;
}

function listingHashtags(copy: Copy, facts: Facts) {
  const unique = new Map<string, string>();
  function add(value: string) {
    const tag = value
      .normalize('NFC')
      .trim()
      .replace(/^#/u, '')
      .replace(/[\s-]+/gu, '');
    if (!/^[\p{L}\p{N}_]+$/u.test(tag) || tag.length > 64) return;
    const key = tag.toLowerCase();
    if (!unique.has(key)) unique.set(key, '#' + tag);
  }
  for (const value of copy.hashtags) add(value);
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
  return Array.from(unique.values()).slice(0, maxTags);
}

function descriptionDetails(copy: Copy, facts: Facts) {
  const original = new Map<string, { icon: string; value: string }>();
  for (const line of facts.description.split(/\r?\n/u)) {
    const match =
      /^([^\p{L}\p{N}#]{0,20})(Größe|Grösse|Farbe|Material|Zustand)\s*:\s*(\S.*)$/iu.exec(
        line.trim(),
      );
    if (!match) continue;
    const [, prefix, label, value] = match;
    original.set(label.toLowerCase().replace('grösse', 'größe'), {
      icon: /\p{Extended_Pictographic}/u.test(prefix) ? prefix.trim() : '',
      value: value.trim(),
    });
  }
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
  return lines.join('\n');
}

export function formatListingCopy(value: unknown, facts: Facts, mode: 'rewrite' | 'details') {
  const copy = readCopy(value);
  const intro = copy.intro.replace(/^\s*(?:#[\p{L}\p{N}_]+[ \t]*)+$/gmu, '').trim();
  const body = [intro, descriptionDetails(copy, facts)].filter(Boolean).join('\n\n');
  const tags = listingHashtags(copy, facts);
  while (tags.length > minTags && body.length + 2 + tags.join(' ').length > descriptionLimit)
    tags.pop();
  const description = [body, tags.join(' ')].filter(Boolean).join('\n\n');
  if (tags.length < minTags || description.length > descriptionLimit)
    throw new Error('Der Beschreibungsaufbau ist unvollständig.');
  return {
    title: titleFromParts(copy, facts),
    description,
    ...Object.fromEntries(
      attributeFields.map((field) => [field, mode === 'details' ? copy[field].trim() : '']),
    ),
  };
}
