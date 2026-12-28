import { MarketplaceBrowserSessionEndedError } from './marketplace-browser-session-broker.ts';
import { VintedImportReadError, VintedImportRequestError } from './vinted-account-import-errors.ts';
import { BrowserActionFailedError, VintedListingReadError } from './vinted-listing-read-error.ts';

export function accountActionFailureCode(error: unknown): string {
  if (error instanceof MarketplaceBrowserSessionEndedError) return 'browser_unavailable';
  const request = error instanceof VintedImportReadError ? error.cause : error;
  if (
    request instanceof VintedImportRequestError &&
    (request.reason === 'network' || request.reason === 'timeout')
  )
    return request.reason;
  return 'provider_failed';
}

export function logAccountActionFailure(
  kind: string,
  errorCode: string | null,
  error: unknown,
): void {
  // Nur Fehlerart, feste Schrittnamen und geprüfte Kurzbeschreibungen, keine Inhalte oder Kontodaten.
  const stage = error instanceof VintedImportReadError ? error.stage : undefined;
  const step = error instanceof VintedListingReadError ? error.step : undefined;
  const detail = error instanceof BrowserActionFailedError ? error.detail : undefined;
  const reason =
    error instanceof VintedImportRequestError
      ? error.reason
      : error instanceof VintedImportReadError && error.cause instanceof VintedImportRequestError
        ? error.cause.reason
        : undefined;
  process.stdout.write(
    `${JSON.stringify({
      event: 'marketplace_account_action_failed',
      kind,
      errorCode,
      errorName: error instanceof Error ? error.name : typeof error,
      ...(error instanceof Error && !(error instanceof VintedImportReadError)
        ? { message: error.message.slice(0, 200) }
        : {}),
      ...(stage ? { stage } : {}),
      ...(step ? { step } : {}),
      ...(detail ? { detail } : {}),
      ...(reason ? { reason } : {}),
    })}
`,
  );
}

/** Schreibt den gemessenen Anfrageaufbau ins Worker-Protokoll und entfernt ihn aus dem Ergebnis. */
export function logWriteRequestShapes(kind: string, result: Record<string, unknown>): void {
  const shapes = result['requestShapes'];
  delete result['requestShapes'];
  const via = result['via'];
  delete result['via'];
  if (via === 'direct' || via === 'form')
    process.stdout.write(
      `${JSON.stringify({ event: 'marketplace_vinted_write_path', kind, via, status: result['status'] })}
`,
    );
  if (!Array.isArray(shapes)) return;
  for (const shape of shapes)
    process.stdout.write(
      `${JSON.stringify({ event: 'marketplace_vinted_write_request_shape', kind, ...shape })}
`,
    );
}

export function logAccountActionUnconfirmed(kind: string, reason: unknown): void {
  // Nur feste Gründe; ohne Inhalte, Preise oder Kontodaten.
  const known = ['save_click', 'save_rejected', 'item_unreadable', 'price_pending'];
  process.stdout.write(
    `${JSON.stringify({
      event: 'marketplace_account_action_unconfirmed',
      kind,
      reason: typeof reason === 'string' && known.includes(reason) ? reason : 'unknown',
    })}
`,
  );
}
