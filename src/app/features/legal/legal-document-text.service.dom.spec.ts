import { afterEach, describe, expect, it, vi } from 'vitest';
import { flipbaseLegalDocuments } from '../../core/models/flipbase-legal-documents';
import { LegalDocumentTextService } from './legal-document-text.service';

const [document] = flipbaseLegalDocuments;

describe('Vorgeladene Rechtstexte', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('hält einen gelesenen Text bereit und lädt ihn nur einmal', async () => {
    const fetch = vi.fn(async () => new Response('<main><h1>Impressum</h1></main>'));
    vi.stubGlobal('fetch', fetch);
    const service = new LegalDocumentTextService();
    expect(service.known(document.slug)).toBeNull();
    const text = await service.load(document);
    expect(service.known(document.slug)).toBe(text);
    await service.load(document);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('merkt sich keinen fehlgeschlagenen Abruf', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    const service = new LegalDocumentTextService();
    await expect(service.load(document)).rejects.toThrow('nicht verfügbar');
    expect(service.known(document.slug)).toBeNull();
  });
});
