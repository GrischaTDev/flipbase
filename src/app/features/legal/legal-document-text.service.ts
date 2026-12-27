import { Injectable } from '@angular/core';
import type { flipbaseLegalDocuments } from '../../core/models/flipbase-legal-documents';
import { type LegalDocumentText, readLegalDocument } from './models/legal-document';

/** Die Texte gehören zur ausgelieferten Version und bleiben bis zum Neuladen gleich. */
@Injectable({ providedIn: 'root' })
export class LegalDocumentTextService {
  private readonly texts = new Map<string, LegalDocumentText>();

  known(slug: string): LegalDocumentText | null {
    return this.texts.get(slug) ?? null;
  }

  async load(
    { slug, url }: (typeof flipbaseLegalDocuments)[number],
    signal?: AbortSignal,
  ): Promise<LegalDocumentText> {
    const known = this.known(slug);
    if (known) return known;
    const response = await fetch(`/legal/${slug}/index.html`, { signal, redirect: 'error' });
    if (!response.ok) throw new Error('Dokument nicht verfügbar.');
    const text = readLegalDocument(await response.text(), url);
    this.texts.set(slug, text);
    return text;
  }
}
