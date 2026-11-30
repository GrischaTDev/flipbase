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
