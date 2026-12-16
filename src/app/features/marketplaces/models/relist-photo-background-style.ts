export interface RelistBackgroundPhoto {
  key: string;
  label: string;
  loadOriginal: () => Promise<Blob>;
}

export interface RelistBackgroundReplacement {
  key: string;
  source: Blob;
  file: Blob;
}

export const relistBackgroundStyles = [
  {
    value: 'natural',
    label: 'Natürlich',
    description: 'Schlichter, matter Untergrund passend zum vorhandenen Licht',
  },
  {
    value: 'beige',
    label: 'Beige',
    description: 'Warmer, matter beigefarbener Untergrund mit feiner, unregelmäßiger Struktur',
  },
  {
    value: 'stone',
    label: 'Steinboden',
    description: 'Hellgrauer, matter Natursteinboden mit dezenter Körnung',
    unpatternedDescription:
      'Hellgrauer, matter Natursteinboden als durchgehende, fugenlose Fläche mit dezenter Körnung, ohne Fliesen, Plattenstöße oder Raster',
  },
  {
    value: 'concrete',
    label: 'Betonboden',
    description:
      'Hellgrauer, matter, fugenloser Betonboden aus einer durchgehenden Fläche mit leichter, unregelmäßiger Oberflächenstruktur und feinen Poren, ohne Fliesen, Plattenstöße oder Raster',
  },
  {
    value: 'marble',
    label: 'Marmor',
    description: 'Heller, seidenmatter Marmor mit feinen, unregelmäßigen grauen Adern',
  },
  {
    value: 'bedding',
    label: 'Bettwäsche',
    description: 'Naturweiße Baumwollbettwäsche mit lockeren, flachen Falten',
  },
  {
    value: 'carpet',
    label: 'Teppich',
    description: 'Sandfarbener Kurzflorteppich mit feinen, unregelmäßig liegenden Fasern',
  },
  { value: 'custom', label: 'Eigene Beschreibung', description: '' },
] as const;

export type RelistBackgroundStyle = (typeof relistBackgroundStyles)[number]['value'];

export interface RelistBackgroundTemplateSettings {
  readonly style: RelistBackgroundStyle;
  readonly pattern: string;
  readonly description: string;
}

export interface RelistBackgroundTemplateInput extends RelistBackgroundTemplateSettings {
  readonly name: string;
}

export interface RelistBackgroundTemplate extends RelistBackgroundTemplateInput {
  readonly id: number;
}

interface RelistBackgroundPattern {
  readonly value: string;
  readonly label: string;
  readonly description: string;
}

export const noRelistBackgroundPattern = { value: 'none', label: 'Ohne Muster', description: '' };

export function isRelistBackgroundStyle(value: string): value is RelistBackgroundStyle {
  return relistBackgroundStyles.some((style) => style.value === value);
}

export function isRelistBackgroundPattern(style: RelistBackgroundStyle, value: string): boolean {
  return (
    value === noRelistBackgroundPattern.value ||
    relistBackgroundPatterns[style].some((pattern) => pattern.value === value)
  );
}

export const relistBackgroundPatterns: Readonly<
  Record<RelistBackgroundStyle, readonly RelistBackgroundPattern[]>
> = {
  natural: [
    { value: 'fine-grain', label: 'Feine Körnung', description: 'feine, gleichmäßige Körnung' },
    { value: 'linen', label: 'Leinenstruktur', description: 'dezente gewebte Leinenstruktur' },
  ],
  beige: [
    { value: 'linen', label: 'Leinenstruktur', description: 'dezente gewebte Leinenstruktur' },
    { value: 'stripes', label: 'Feine Streifen', description: 'feine, tonale Streifen' },
  ],
  stone: [
    { value: 'tiles', label: 'Kacheln', description: 'quadratische Steinfliesen mit feinen Fugen' },
    {
      value: 'checkerboard',
      label: 'Schachbrett',
      description: 'Schachbrett aus hellen und dunklen Steinfliesen',
    },
    {
      value: 'slabs',
      label: 'Große Platten',
      description: 'große Steinplatten mit versetzten Fugen',
    },
  ],
  concrete: [],
  marble: [
    { value: 'fine-veins', label: 'Feine Adern', description: 'feine, sparsame Marmoradern' },
    {
      value: 'bold-veins',
      label: 'Markante Adern',
      description: 'deutlich sichtbare, verzweigte Marmoradern',
    },
    {
      value: 'marble-tiles',
      label: 'Marmorfliesen',
      description: 'große Marmorfliesen mit schmalen Fugen',
    },
  ],
  bedding: [
    { value: 'checks', label: 'Karo', description: 'kleines Karomuster auf der Bettwäsche' },
    { value: 'flowers', label: 'Blumen', description: 'dezenter Blumenprint auf der Bettwäsche' },
    { value: 'stripes', label: 'Streifen', description: 'schmale, eingewebte Streifen' },
  ],
  carpet: [
    { value: 'diamonds', label: 'Rauten', description: 'webtypisches Rautenmuster im Teppich' },
    {
      value: 'geometric',
      label: 'Geometrisch',
      description: 'ruhiges Muster aus Linien und geometrischen Formen',
    },
    {
      value: 'loops',
      label: 'Schlingenstruktur',
      description: 'gleichmäßige, sichtbare Webschlingen',
    },
  ],
  custom: [
    { value: 'checks', label: 'Karo', description: 'regelmäßiges Karomuster' },
    { value: 'flowers', label: 'Blumen', description: 'dezentes Blumenmuster' },
    { value: 'geometric', label: 'Geometrisch', description: 'ruhiges geometrisches Muster' },
  ],
};
