import { VintedImportRequestError } from './vinted-account-import-errors.ts';
import { recordOrNull } from './vinted-response-values.ts';

export function isPermanentlyUnavailableConversation(error: VintedImportRequestError): boolean {
  const failure = error.sourceReadFailure;
  return (
    failure?.area === 'messages' &&
    failure.issue === 'http_status' &&
    (failure.status === 404 || failure.status === 410)
  );
}

export function isVintedPortalConversation(relation: Record<string, unknown> | null): boolean {
  const messages = relation?.['messages'];
  return (
    Array.isArray(messages) &&
    messages.some((message) => recordOrNull(message)?.['entity_type'] === 'portal_message')
  );
}
