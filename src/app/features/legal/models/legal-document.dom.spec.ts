import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { flipbaseLegalDocuments } from '../../../core/models/flipbase-legal-documents';
import { readLegalDocument } from './legal-document';

describe('Rechtstexte in den Einstellungen', () => {
  it.each(flipbaseLegalDocuments)(
    'übernimmt $label samt Text, Links und Sprungzielen vollständig',
    async ({ slug, url }) => {
      const html = await readFile(`landing/${slug}/index.html`, 'utf8');
      const main = new DOMParser().parseFromString(html, 'text/html').querySelector('main')!;
      const blocks = readLegalDocument(html, url);
      const content = blocks.flatMap((block) => block.content);
      const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim();
      expect(
        normalize(blocks.map((block) => block.content.map((part) => part.text).join('')).join(' ')),
      ).toBe(normalize(main.textContent));
      expect(
        content.filter((part) => ['link', 'route', 'download'].includes(part.kind)),
      ).toHaveLength(main.querySelectorAll('a[href]').length);
      for (const element of main.querySelectorAll('[id]')) {
        expect(blocks.some((block) => block.id === element.id)).toBe(true);
      }
    },
  );

  it('übernimmt nur sichere Linkziele und bewahrt interne Abschnitte', () => {
    const blocks = readLegalDocument(
      '<main><h1>Test</h1><section id="test"><h2>Abschnitt</h2><p><a href="#test">Springen</a><a href="javascript:alert(1)">Text</a></p></section></main>',
      'https://flipbase.de/datenschutz/',
    );
    expect(blocks[1].id).toBe('test');
    expect(blocks[2].content).toEqual([
      {
        kind: 'route',
        path: '.',
        document: 'datenschutz',
        fragment: 'test',
        text: 'Springen',
      },
      { kind: 'text', text: 'Text' },
    ]);
  });
});
