import type { Injector } from '@angular/core';
import { flipbaseLegalDocuments } from '../../../../core/models/flipbase-legal-documents';
import { openingQueryParams } from '../../../../core/utils/opening-query-params';
import { LegalDocumentTextService } from '../../../legal/legal-document-text.service';

/** Ein Link kann direkt ein Dokument aufklappen; sein Text steht dann beim Öffnen bereit. */
export async function preloadLegalSettings(injector: Injector): Promise<void> {
  const slug = openingQueryParams(injector).get('document');
  const document = flipbaseLegalDocuments.find((item) => item.slug === slug);
  if (document) await injector.get(LegalDocumentTextService).load(document);
}
