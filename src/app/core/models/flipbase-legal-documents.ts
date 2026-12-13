export const legalVersion = '2026-12-12';

export const flipbaseLegalDocuments = [
  { label: 'Impressum', slug: 'impressum' },
  { label: 'Datenschutzerklärung', slug: 'datenschutz' },
  { label: 'AGB', slug: 'agb' },
  {
    label: 'Widerrufsbelehrung und Musterformular',
    slug: 'widerrufsbelehrung',
  },
].map((document) => ({ ...document, url: `https://flipbase.de/${document.slug}/` }));
