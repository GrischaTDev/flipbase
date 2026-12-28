import type { VintedAccountRestrictionProbe } from './vinted-account-restriction-probe.ts';
import { recordOrNull } from './vinted-response-values.ts';

export type VintedImportStage =
  | 'navigation'
  | 'identity'
  | 'profile'
  | 'publications'
  | 'conversations'
  | 'messages'
  | 'transaction'
  | 'parse';

export class VintedImportReadError extends Error {
  readonly stage: VintedImportStage;

  constructor(stage: VintedImportStage, cause?: unknown) {
    super('Vinted-Datenabruf fehlgeschlagen', { cause });
    this.stage = stage;
  }
}

export type VintedRequestFailure =
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'invalid_response'
  | 'timeout'
  | 'network'
  | 'browser_context';

export type VintedBrowserReadFailure =
  | 'navigation'
  | 'navigation_interrupted'
  | 'navigation_aborted'
  | 'timeout'
  | 'network'
  | 'closed'
  | 'script'
  | 'unknown';

export interface VintedSourceReadFailure {
  area: 'messages' | 'sales' | 'inbox';
  issue:
    | 'http_status'
    | 'response_origin'
    | 'content_type'
    | 'invalid_json'
    | 'inbox_shape'
    | 'conversation_shape'
    | 'inbox_changed'
    | 'detail_read'
    | 'partner_changed'
    | 'transaction_shape';
  status?: number;
}

/** Nur feste Fehlermerkmale dürfen die isolierte Browsersitzung verlassen. */
export function isVintedSourceReadFailure(value: unknown): value is VintedSourceReadFailure {
  const item = recordOrNull(value);
  return (
    !!item &&
    Object.keys(item).every((key) => ['area', 'issue', 'status'].includes(key)) &&
    typeof item['area'] === 'string' &&
    ['messages', 'sales', 'inbox'].includes(item['area']) &&
    typeof item['issue'] === 'string' &&
    [
      'http_status',
      'response_origin',
      'content_type',
      'invalid_json',
      'inbox_shape',
      'conversation_shape',
      'inbox_changed',
      'detail_read',
      'partner_changed',
      'transaction_shape',
    ].includes(item['issue']) &&
    (item['status'] === undefined ||
      (typeof item['status'] === 'number' &&
        Number.isInteger(item['status']) &&
        item['status'] >= 100 &&
        item['status'] <= 599))
  );
}

export function classifyBrowserReadFailure(error: unknown): VintedBrowserReadFailure {
  const message = error instanceof Error ? error.message : '';
  if (
    message.includes('Execution context was destroyed') ||
    message.includes('Cannot find context with specified id')
  )
    return 'navigation';
  if (message.includes('Target page, context or browser has been closed')) return 'closed';
  if (message.includes('interrupted by another navigation')) return 'navigation_interrupted';
  if (message.includes('net::ERR_ABORTED') || message.includes('NS_ERROR_ABORT'))
    return 'navigation_aborted';
  if (message.includes('net::ERR_')) return 'network';
  if (/Timeout(?:Error| \d+ms exceeded)/.test(message)) return 'timeout';
  if (message.includes('ReferenceError') || message.includes('TypeError')) return 'script';
  return 'unknown';
}

export class VintedImportRequestError extends Error {
  readonly reason: VintedRequestFailure;
  readonly retryAfter?: string;
  readonly browserReadFailure?: VintedBrowserReadFailure;
  readonly sourceReadFailure?: VintedSourceReadFailure;
  /** Messwert aus einer von Vinted abgelehnten Profilabfrage; fürs Protokoll und die Sperrmeldung. */
  readonly restrictionProbe?: VintedAccountRestrictionProbe;

  constructor(
    reason: VintedRequestFailure,
    retryAfter?: string,
    browserFailure?: VintedBrowserReadFailure,
    sourceFailure?: VintedSourceReadFailure,
    restrictionProbe?: VintedAccountRestrictionProbe,
  ) {
    super('Vinted-Datenantwort nicht verfügbar');
    this.reason = reason;
    this.retryAfter = retryAfter;
    this.browserReadFailure = browserFailure;
    this.sourceReadFailure = sourceFailure;
    this.restrictionProbe = restrictionProbe;
  }
}

export async function atImportStage<T>(
  stage: VintedImportStage,
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw new VintedImportReadError(stage, error);
  }
}
