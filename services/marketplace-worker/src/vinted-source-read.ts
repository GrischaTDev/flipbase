import type { Page } from 'playwright';
import type {
  VintedImportAreaResult,
  VintedStageProgress,
} from './vinted-account-import-contracts.ts';
import {
  atImportStage,
  classifyBrowserReadFailure,
  isVintedSourceReadFailure,
  type VintedBrowserReadFailure,
  VintedImportReadError,
  VintedImportRequestError,
  type VintedImportStage,
  type VintedRequestFailure,
  type VintedSourceReadFailure,
} from './vinted-account-import-errors.ts';
import { readVintedForbiddenProfileResponse } from './vinted-account-restriction-probe.ts';
import { VintedDirectReader } from './vinted-direct-reader.ts';
import { isMessagingId } from './vinted-inbox-events.ts';
import { countOrNull, identifierOrNull, recordOrNull } from './vinted-response-values.ts';

export interface SourceReadContext {
  count: number;
  blocked?: VintedImportRequestError;
  authorize: () => Promise<void>;
  browserFailures: VintedBrowserReadFailure[];
  sourceFailures: VintedSourceReadFailure[];
}

/** Angemeldete Vinted-Seite im Browser oder direkter Abruf ohne Browser. */
export type VintedReadSource = Page | VintedDirectReader;

/** Übersetzt eine direkte Antwort in dieselbe Fehlerform wie der Abruf in der Vinted-Seite. */
async function readDirectJson(source: VintedDirectReader, path: string): Promise<unknown> {
  const response = await source.read(path, { optional: /^\/api\/v2\/users\/[1-9]\d*$/.test(path) });
  const area = /\/messaging\/main\/inbox/.test(path)
    ? 'inbox'
    : /\/conversations\//.test(path)
      ? 'messages'
      : path.startsWith('/api/v2/transactions/')
        ? 'sales'
        : undefined;
  const failure = (
    reason: VintedRequestFailure,
    issue?: VintedSourceReadFailure['issue'],
    retryAfter?: string,
  ) => ({
    flipbaseRequestFailure: reason,
    ...(retryAfter ? { retryAfter } : {}),
    ...(area && issue ? { sourceReadFailure: { area, issue, status: response.status } } : {}),
  });
  if (response.failure) return failure(response.failure);
  if (response.status === 429) {
    const raw = response.retryAfter?.trim() ?? '';
    const requested = /^\d{1,6}$/.test(raw) ? Date.now() + Number(raw) * 1000 : Date.parse(raw);
    return failure(
      'rate_limited',
      undefined,
      Number.isFinite(requested) ? new Date(requested).toISOString() : undefined,
    );
  }
  if (response.status >= 500) return failure('provider_unavailable');
  // Weiterleitungen folgt der direkte Abruf nicht; sie gelten wie jede andere Absage.
  if (response.status < 200 || response.status >= 300)
    return failure('invalid_response', 'http_status');
  if (!response.isJson) return failure('invalid_response', 'content_type');
  try {
    return JSON.parse(response.body);
  } catch {
    return failure('invalid_response', 'invalid_json');
  }
}

export async function readVintedJson(
  page: VintedReadSource,
  path: string,
  context?: SourceReadContext,
  hasRetriedNavigation = false,
): Promise<unknown> {
  if (context?.blocked) throw context.blocked;
  if (context) context.count++;
  if (page instanceof VintedDirectReader)
    return checkedVintedJson(await readDirectJson(page, path), context);
  let result: unknown;
  let failure: VintedBrowserReadFailure | undefined;
  try {
    result = await page.evaluate(async (requestPath) => {
      const failure = (
        reason: VintedRequestFailure,
        issue?: VintedSourceReadFailure['issue'],
        status?: number,
      ) => {
        const area = requestPath.startsWith('https://api.vinted.de/messaging/main/inbox')
          ? 'inbox'
          : requestPath.startsWith('https://api.vinted.de/messaging/main/conversations/')
            ? 'messages'
            : requestPath.startsWith('/api/v2/transactions/')
              ? 'sales'
              : undefined;
        return {
          flipbaseRequestFailure: reason,
          ...(area && issue
            ? { sourceReadFailure: { area, issue, ...(status === undefined ? {} : { status }) } }
            : {}),
        };
      };
      let response: Response;
      try {
        response = await fetch(requestPath, {
          method: 'GET',
          credentials: 'include',
          ...(requestPath.startsWith('https://api.vinted.de/')
            ? { redirect: 'error' as const }
            : {}),
          headers: { Accept: requestPath.startsWith('/items/') ? 'text/html' : 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(requestPath.startsWith('/api/v2/shipments/') ? 2500 : 12_000),
        });
      } catch (error) {
        return failure(
          error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'network',
        );
      }
      if (response.status === 401) return failure('unauthorized');
      if (response.status === 403) {
        // Messpunkt: Bei der Profilabfrage festhalten, womit Vinted die Ablehnung begründet.
        if (requestPath !== '/api/v2/users/current') return failure('forbidden');
        let body: string;
        try {
          body = (await response.text()).slice(0, 65_536);
        } catch {
          body = '';
        }
        return {
          ...failure('forbidden'),
          forbiddenProfileResponse: { contentType: response.headers.get('content-type'), body },
        };
      }
      if (response.status === 429) {
        const raw = response.headers.get('Retry-After');
        const now = Date.now();
        const requested =
          raw && /^\d{1,6}$/.test(raw.trim())
            ? now + Number(raw) * 1000
            : raw
              ? Date.parse(raw)
              : NaN;
        const retryAfter =
          Number.isFinite(requested) &&
          requested > now &&
          requested <= now + 7 * 24 * 60 * 60 * 1000
            ? new Date(requested).toISOString()
            : undefined;
        return { ...failure('rate_limited'), ...(retryAfter ? { retryAfter } : {}) };
      }
      if (response.status >= 500) return failure('provider_unavailable');
      let origin: string;
      try {
        origin = new URL(response.url).origin;
      } catch {
        return failure('invalid_response', 'response_origin', response.status);
      }
      if (!response.ok) return failure('invalid_response', 'http_status', response.status);
      if (
        origin !==
        (requestPath.startsWith('https://api.vinted.de/messaging/main/') ||
        requestPath.startsWith('https://api.vinted.de/escrow-orders/api/v2/')
          ? 'https://api.vinted.de'
          : 'https://www.vinted.de')
      )
        return failure('invalid_response', 'response_origin', response.status);
      if (
        !response.headers
          .get('content-type')
          ?.includes(requestPath.startsWith('/items/') ? 'text/html' : 'json')
      )
        return failure('invalid_response', 'content_type', response.status);
      try {
        if (requestPath.startsWith('/items/')) {
          const html = await response.text();
          if (html.length > 4 * 1024 * 1024) return failure('invalid_response');
          const document = new DOMParser().parseFromString(html, 'text/html');
          const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
          const expectedId = requestPath.slice('/items/'.length);
          const matchesItem = (url: string) => {
            const address = new URL(url, 'https://www.vinted.de');
            return (
              address.origin === 'https://www.vinted.de' &&
              new RegExp('^/items/' + expectedId + '(?:-|$)').test(address.pathname)
            );
          };
          if (!matchesItem(response.url) || !canonical || !matchesItem(canonical))
            return failure('invalid_response');
          const labels = document.querySelectorAll(
            '[data-testid="item-attributes-upload_date"] [itemprop="upload_date"]',
          );
          return {
            publicationAgeLabel: labels.length === 1 ? labels[0]?.textContent?.trim() : null,
          };
        }
        return await response.json();
      } catch {
        return failure('invalid_response', 'invalid_json', response.status);
      }
    }, path);
  } catch (error) {
    failure = classifyBrowserReadFailure(error);
  }
  // Firefox kann beim Dokumentwechsel den GET bereits als Netzwerkfehler melden,
  // bevor der alte Kontext endet. Nur ein tatsächlicher Wechsel erlaubt den zweiten Abruf.
  if (!hasRetriedNavigation && recordOrNull(result)?.['flipbaseRequestFailure'] === 'network') {
    const navigation = await page
      .waitForEvent?.('framenavigated', {
        predicate: (frame) => frame === page.mainFrame(),
        timeout: 500,
      })
      .catch(() => undefined);
    if (navigation) failure = 'navigation';
  }
  if (failure) {
    if (context && context.browserFailures.length < 8) context.browserFailures.push(failure);
    // Nur unterbrochene GETs im selben angemeldeten Dokument einmal wiederholen.
    if (failure === 'navigation' && !hasRetriedNavigation && !page.isClosed()) {
      await context?.authorize();
      try {
        // Der alte Ladezustand kann vor dem neuen Navigations-Commit noch "geladen" sein.
        const documentReady = await page.waitForFunction(
          () => document.readyState !== 'loading',
          undefined,
          { timeout: 12_000 },
        );
        await documentReady.dispose();
      } catch (loadError) {
        throw new VintedImportRequestError(
          'browser_context',
          undefined,
          classifyBrowserReadFailure(loadError),
        );
      }
      const address = new URL(page.url());
      if (
        address.origin === 'https://www.vinted.de' &&
        !address.pathname.startsWith('/member/login')
      ) {
        await context?.authorize();
        return readVintedJson(page, path, context, true);
      }
    }
    throw new VintedImportRequestError('browser_context', undefined, failure);
  }
  return checkedVintedJson(result, context);
}

/** Gibt eine gültige Antwort zurück oder wirft die festgehaltene Abrufstörung. */
function checkedVintedJson(result: unknown, context?: SourceReadContext): unknown {
  const reason = recordOrNull(result)?.['flipbaseRequestFailure'];
  if (
    reason === 'unauthorized' ||
    reason === 'forbidden' ||
    reason === 'rate_limited' ||
    reason === 'provider_unavailable' ||
    reason === 'invalid_response' ||
    reason === 'timeout' ||
    reason === 'network' ||
    reason === 'browser_context'
  ) {
    const requested = recordOrNull(result)?.['retryAfter'];
    const retryAfter =
      typeof requested === 'string' &&
      Number.isFinite(Date.parse(requested)) &&
      Date.parse(requested) > Date.now() &&
      Date.parse(requested) <= Date.now() + 7 * 24 * 60 * 60 * 1000
        ? new Date(requested).toISOString()
        : undefined;
    const sourceReadFailure = recordOrNull(result)?.['sourceReadFailure'];
    const forbiddenResponse = recordOrNull(recordOrNull(result)?.['forbiddenProfileResponse']);
    const error = new VintedImportRequestError(
      reason,
      retryAfter,
      undefined,
      isVintedSourceReadFailure(sourceReadFailure) ? sourceReadFailure : undefined,
      reason === 'forbidden' && forbiddenResponse
        ? readVintedForbiddenProfileResponse(
            typeof forbiddenResponse['contentType'] === 'string'
              ? forbiddenResponse['contentType']
              : null,
            typeof forbiddenResponse['body'] === 'string' ? forbiddenResponse['body'] : '',
          )
        : undefined,
    );
    if (
      context &&
      context.sourceFailures.length < 8 &&
      isVintedSourceReadFailure(sourceReadFailure)
    )
      context.sourceFailures.push(sourceReadFailure);
    if (context && (reason === 'rate_limited' || reason === 'forbidden')) context.blocked = error;
    throw error;
  }
  return result;
}

/** Gelesene Zeilen einer Vinted-Liste und wie vollständig sie sind. */
export interface VintedListRead {
  values: unknown[];
  result: VintedImportAreaResult;
}

export async function readListPages(
  page: VintedReadSource,
  path: (number: number) => string | Promise<Record<string, unknown> | null>,
  key: string,
  authorize: () => Promise<void>,
  stage: VintedImportStage,
  context?: SourceReadContext,
  untilMessagingId?: string,
  options?: {
    maxPages?: number;
    treatLimitAsPartial?: boolean;
    onProgress?: (progress: VintedStageProgress) => Promise<void>;
  },
): Promise<VintedListRead> {
  const values: unknown[] = [];
  const limit = options?.maxPages ?? 20;
  for (let number = 1; number <= limit; number++) {
    await atImportStage(stage, authorize);
    try {
      const request = path(number);
      const response = recordOrNull(
        typeof request === 'string' ? await readVintedJson(page, request, context) : await request,
      );
      const items = response?.[key];
      const pagination = recordOrNull(response?.['pagination']);
      const totalPages = countOrNull(pagination?.['total_pages']);
      const totalEntries = countOrNull(pagination?.['total_entries']);
      if (!Array.isArray(items) || items.length > 100 || totalPages === null)
        throw new VintedImportRequestError('invalid_response');
      if (totalPages < number) {
        // Beim Löschen kann die letzte Seite entfallen; ohne stabilen Listenabschluss nichts bereinigen.
        if (key === 'conversations' && items.length === 0)
          return {
            values,
            result: { status: number === 1 && totalPages === 0 ? 'complete' : 'partial' },
          };
        throw new VintedImportRequestError('invalid_response');
      }
      values.push(...items);
      await options?.onProgress?.({ current: values.length, total: totalEntries });
      // Unbekannte Zeilen bleiben ein Teilstand, selbst wenn die Pagination vollständig ist.
      if (
        items.some(
          (item) =>
            !(key === 'conversations' ? isMessagingId : identifierOrNull)(
              recordOrNull(item)?.['id'],
            ),
        )
      )
        return { values, result: { status: 'partial', failure: 'invalid_response' } };
      // Vinteds Postfach kündigt bei vollen Seiten fortlaufend eine weitere Seite an,
      // auch nach dem Listenende. Eine gültige leere Gesprächsseite beendet den Abruf.
      if (key === 'conversations' && items.length === 0)
        return { values, result: { status: 'complete' } };
      if (number >= totalPages) return { values, result: { status: 'complete' } };
      if (untilMessagingId && items.some((item) => recordOrNull(item)?.['id'] === untilMessagingId))
        return { values, result: { status: 'partial' } };
    } catch (error) {
      return { values, result: areaReadFailure(stage, error, number > 1) };
    }
  }
  return {
    values,
    result: options?.treatLimitAsPartial
      ? { status: 'partial' }
      : { status: 'partial', failure: 'invalid_response' },
  };
}

export function areaReadFailure(
  stage: VintedImportStage,
  error: unknown,
  partial: boolean,
): VintedImportAreaResult {
  if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
    throw new VintedImportReadError(stage, error);
  return {
    status: partial ? 'partial' : 'failed',
    failure: error.reason,
    ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
  };
}
