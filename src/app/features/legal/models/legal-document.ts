import { flipbaseLegalDocuments } from '../../../core/models/flipbase-legal-documents';

type InlineContent =
  | { kind: 'text' | 'strong' | 'code' | 'br'; text: string }
  | { kind: 'link' | 'download'; text: string; href: string }
  | { kind: 'route'; text: string; path: string; document?: string; fragment?: string };

export type LegalDocumentText = ReturnType<typeof readLegalDocument>;

function readInline(node: ChildNode, source: string): InlineContent {
  const text = node.textContent ?? '';
  if (!(node instanceof Element)) return { kind: 'text', text };
  const tag = node.localName;
  if (tag === 'br' || tag === 'strong' || tag === 'code') return { kind: tag, text };
  if (tag !== 'a') return { kind: 'text', text };

  const url = new URL(node.getAttribute('href') ?? '', source);
  if (url.origin === 'https://flipbase.de') {
    const document = flipbaseLegalDocuments.find((item) => item.url === url.origin + url.pathname);
    if (document) {
      return {
        kind: 'route',
        text,
        path: '.',
        document: document.slug,
        fragment: url.hash.slice(1) || undefined,
      };
    }
    if (url.pathname === '/widerrufsbelehrung/musterformular.txt') {
      return { kind: 'download', text, href: '/legal' + url.pathname };
    }
  }
  if (
    url.origin === 'https://app.flipbase.de' &&
    ['/kuendigen', '/widerrufen'].includes(url.pathname)
  ) {
    return { kind: 'route', text, path: url.pathname };
  }
  if (['https:', 'mailto:', 'tel:'].includes(url.protocol)) {
    return { kind: 'link', text, href: url.href };
  }
  return { kind: 'text', text };
}

// Nur Text und ausgewählte Strukturdaten übernehmen. Das Quell-HTML und seine
// Attribute gelangen nie direkt in die App.
export function readLegalDocument(html: string, source: string) {
  const main = new DOMParser().parseFromString(html, 'text/html').querySelector('main');
  if (!main?.querySelector('h1')) throw new Error('Das Dokument fehlt.');
  const blocks = main.querySelectorAll('h1, h2, p, address, main > a, div > a, section > a');
  return Array.from(blocks, (section) => {
    const block = section.querySelector(':scope > a.primary-link:only-child') ?? section;
    return {
      tag: block.localName,
      id:
        block.id || (block.matches('section > h2:first-child') && block.parentElement?.id) || null,
      content:
        block.localName === 'a'
          ? [readInline(block, source)]
          : Array.from(block.childNodes, (node) => readInline(node, source)),
    };
  });
}
