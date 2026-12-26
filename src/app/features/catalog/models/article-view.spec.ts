import { describe, expect, it } from 'vitest';
import { parseArticleView } from './article-view';

describe('Artikelfilter', () => {
  it('fällt bei unbekannten URL-Werten auf Alle zurück', () => {
    expect(parseArticleView('other')).toBe('all');
    expect(parseArticleView(null)).toBe('all');
  });
});
