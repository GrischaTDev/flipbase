import type { EbayConnection, EbayConnectionStatus } from '../_shared/ebay-contracts.ts';
import {
  authorizationUrl,
  exchangeCode,
  readIdentity,
  readRecord,
  EbayError,
} from '../_shared/ebay-api.ts';
import type { EbayConfig } from '../_shared/ebay-api.ts';
import {
  readEbayTraffic,
  requireEbayListingId,
  uploadEbayImage,
  validateEbayUpdate,
} from '../_shared/ebay-listing-management.ts';
import { readModernEbayListing, reviseModernEbayListing } from '../_shared/ebay-listing-api.ts';
import {
  createEbayListing,
  findCreatedEbayListing,
  validateEbayDraft,
} from '../_shared/ebay-listing-creation.ts';
import {
  readEbayCategoryDetails,
  readEbayListingSettings,
  searchEbayCategories,
} from '../_shared/ebay-listing-metadata.ts';
import {
  markEbayConversationRead,
  readEbayConversation,
  readEbayInbox,
  requireConversationId,
  requireConversationType,
  requireMessageOffset,
  sendEbayReply,
} from '../_shared/ebay-messages.ts';
import { encryptTokens, hashState } from '../_shared/ebay-token-encryption.ts';
import {
  readEbayTrafficOverview,
  requireEbayTrafficDays,
} from '../_shared/ebay-traffic-overview.ts';
import { readEbayListingPerformance } from '../_shared/ebay-listing-performance.ts';
import { readEbayAdvertisingReport } from '../_shared/ebay-advertising-report.ts';

import { withEbayConnection, EbayConnectionError } from './connection-read.ts';
import { createEbayOrderImportHandler } from './order-import.ts';
import type { EbayOrderImportStore } from './order-import.ts';
import type { EbayCacheKind, EbayCacheRead } from '../_shared/ebay-cache-contracts.ts';
import type { AccountScope } from '../_shared/marketplace-contracts.ts';

export interface StoredEbayConnection {
  id: string;
  workspace_id: string;
  user_id: string;
  environment: 'production' | 'sandbox';
  status: 'connected' | 'needs_login' | 'disconnected';
  username: string | null;
  external_account_id: string | null;
  last_read_at: string | null;
  authorization_version: number;
}
export interface EbayAccountStore {
  cacheRead?: EbayCacheRead;
  cacheRefresh?(bearer: string, scope: AccountScope, kind: EbayCacheKind): Promise<void>;
  importAvailable?(): Promise<boolean>;
  authenticate(bearer: string): Promise<string | null>;
  capturePublication?(actor: string, connectionId: string, listingId: string): Promise<void>;
  sellerId?(bearer: string, workspaceId: string): Promise<string | null>;
  canConnect(bearer: string, workspaceId: string): Promise<boolean>;
  status(
    userId: string,
    workspaceId: string,
    environment: string,
  ): Promise<StoredEbayConnection | null>;
  begin(
    userId: string,
    workspaceId: string,
    environment: string,
    stateHash: string,
  ): Promise<StoredEbayConnection>;
  consume(stateHash: string): Promise<StoredEbayConnection | null>;
  complete(
    connection: StoredEbayConnection,
    accountId: string,
    username: string | null,
    encryptedTokens: string,
  ): Promise<boolean>;
  claim(
    userId: string,
    workspaceId: string,
    connectionId: string,
    operationId: string,
  ): Promise<{ connection: StoredEbayConnection; encryptedTokens: string } | null>;
  finish(
    connection: StoredEbayConnection,
    operationId: string,
    encryptedTokens: string | null,
    needsLogin: boolean,
    observed: boolean,
  ): Promise<boolean>;
  disconnect(bearer: string, workspaceId: string, connectionId: string): Promise<void>;
}
export function mapPublicConnection(connection: StoredEbayConnection): EbayConnection {
  return {
    authorizationVersion: connection.authorization_version,
    connectionId: connection.id,
    workspaceId: connection.workspace_id,
    environment: connection.environment,
    status: connection.status,
    username: connection.username,
    lastReadAt: connection.last_read_at,
  };
}
function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}
export function createEbayAccountHandler(
  store: EbayAccountStore,
  config: EbayConfig | null,
  origins: readonly string[],
  fetcher = fetch,
) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      ...(origin && origins.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    };
    const respond = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers });
    if (request.method === 'GET' && new URL(request.url).pathname.endsWith('/callback')) {
      if (!config) return respond({ error: 'not_configured' }, 503);
      const redirect = (result: string, workspaceId?: string) => {
        const target = new URL('/marketplaces/ebay', config.appUrl);
        target.searchParams.set('ebay_result', result);
        if (workspaceId) target.searchParams.set('workspace', workspaceId);
        return new Response(null, {
          status: 303,
          headers: {
            Location: target.href,
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
          },
        });
      };
      let workspaceId: string | undefined;
      try {
        const params = new URL(request.url).searchParams;
        const state = params.get('state');
        if (!state || !/^[0-9a-f]{64}$/.test(state)) return redirect('failed');
        const connection = await store.consume(await hashState(state));
        if (!connection || connection.environment !== config.environment) return redirect('failed');
        workspaceId = connection.workspace_id;
        if (params.has('error')) return redirect('denied', workspaceId);
        const code = params.get('code');
        if (!code || code.length > 10_000) return redirect('failed', workspaceId);
        const tokens = await exchangeCode(config, code, fetcher);
        const identity = await readIdentity(config, tokens.accessToken, fetcher);
        const saved = await store.complete(
          connection,
          identity.id,
          identity.username,
          await encryptTokens(tokens, config.encryptionKey, connection.id),
        );
        return redirect(saved ? 'connected' : 'failed', workspaceId);
      } catch {
        // OAuth-Codes, Tokens und fremde Fehlermeldungen gelangen weder in URL noch Log.
        return redirect('failed', workspaceId);
      }
    }
    if (origin && !origins.includes(origin)) return respond({ error: 'forbidden' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return respond({ error: 'method_not_allowed' }, 405);
    try {
      const bearer = request.headers.get('authorization') ?? '';
      if (!bearer.startsWith('Bearer ')) return respond({ error: 'unauthorized' }, 401);
      const userId = await store.authenticate(bearer);
      if (!userId) return respond({ error: 'unauthorized' }, 401);
      let raw = '';
      let body: Record<string, unknown>;
      let image: File | null = null;
      try {
        if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
          if (Number(request.headers.get('content-length')) > 13 * 1024 * 1024)
            return respond({ error: 'invalid_request' }, 400);
          let receivedBytes = 0;
          const limitedBody = request.body?.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                receivedBytes += chunk.byteLength;
                if (receivedBytes > 13 * 1024 * 1024) throw new Error('Image request too large');
                controller.enqueue(chunk);
              },
            }),
          );
          if (!limitedBody) return respond({ error: 'invalid_request' }, 400);
          const form = await new Response(limitedBody, { headers: request.headers }).formData();
          const file = form.get('image');
          if (!(file instanceof File) || file.size < 1 || file.size > 12 * 1024 * 1024)
            return respond({ error: 'invalid_request' }, 400);
          image = file;
          body = {
            action: form.get('action') === 'draft_image' ? 'draft_image' : 'listing_image',
            workspaceId: form.get('workspaceId'),
            connectionId: form.get('connectionId'),
            listingId: form.get('listingId'),
          };
        } else {
          raw = await request.text();
          if (new TextEncoder().encode(raw).byteLength > 65536)
            return respond({ error: 'invalid_request' }, 400);
          body = readRecord(JSON.parse(raw));
        }
      } catch {
        return respond({ error: 'invalid_request' }, 400);
      }
      if (typeof body.action === 'string' && body.action.startsWith('order_')) {
        if (!config || !('storeSnapshot' in store))
          return respond({ error: 'import_unavailable' }, 503);
        return createEbayOrderImportHandler(
          store as EbayOrderImportStore,
          config,
          fetcher,
        )(new Request(request.url, { method: 'POST', headers: request.headers, body: raw }));
      }
      const workspaceId = body.workspaceId;
      if (!isUuid(workspaceId)) return respond({ error: 'invalid_request' }, 400);
      const manages = await store.canConnect(bearer, workspaceId);
      const seller = manages ? userId : await store.sellerId?.(bearer, workspaceId);
      if (!seller || (!manages && (body.action === 'connect' || body.action === 'disconnect')))
        return respond({ error: 'forbidden' }, 403);
      const stillAllowed = async () =>
        manages
          ? store.canConnect(bearer, workspaceId)
          : (await store.sellerId?.(bearer, workspaceId)) === seller;
      if (body.action === 'status') {
        const connection = await store.status(
          seller,
          workspaceId,
          config?.environment ?? 'production',
        );
        const result: EbayConnectionStatus = {
          configured: config !== null,
          listingManagementAvailable: config !== null,
          listingCreationAvailable: config !== null,
          messagingAvailable: config !== null,
          importAvailable: manages && config !== null && (await store.importAvailable?.()) === true,
          connection: connection ? mapPublicConnection(connection) : null,
        };
        return respond(result);
      }
      if (body.action === 'disconnect') {
        if (!isUuid(body.connectionId)) return respond({ error: 'invalid_request' }, 400);
        await store.disconnect(bearer, workspaceId, body.connectionId);
        return respond({ ok: true });
      }
      if (!config) return respond({ error: 'not_configured' }, 503);
      if (body.action === 'connect') {
        const state = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        await store.begin(userId, workspaceId, config.environment, await hashState(state));
        return respond({ authorizationUrl: authorizationUrl(config, state) });
      }
      if (body.action === 'refresh') {
        if (!isUuid(body.connectionId) || (body.kind !== 'orders' && body.kind !== 'listings'))
          return respond({ error: 'invalid_request' }, 400);
        if (!store.cacheRefresh) return respond({ error: 'cache_unavailable' }, 503);
        await store.cacheRefresh(
          bearer,
          { workspaceId, connectionId: body.connectionId },
          body.kind,
        );
        return respond({ requested: true, workspaceId, connectionId: body.connectionId });
      }
      if (
        [
          'listing_settings',
          'listing_categories',
          'listing_category',
          'listing_validate',
          'listing_create',
          'listing_created',
          'draft_image',
        ].includes(String(body.action))
      ) {
        if (!isUuid(body.connectionId)) return respond({ error: 'invalid_request' }, 400);
        const scope = { workspaceId, connectionId: body.connectionId };
        const draft = ['listing_validate', 'listing_create'].includes(String(body.action))
          ? validateEbayDraft(body.draft)
          : null;
        const result = await withEbayConnection(
          scope,
          bearer,
          store,
          config,
          async ({ accessToken, connection }) => {
            if (body.action === 'listing_settings')
              return readEbayListingSettings(config, accessToken, fetcher);
            if (body.action === 'listing_categories')
              return searchEbayCategories(config, accessToken, body.query, fetcher);
            if (body.action === 'listing_category')
              return readEbayCategoryDetails(config, accessToken, body.categoryId, fetcher);
            if (body.action === 'listing_created')
              return findCreatedEbayListing(config, accessToken, String(body.key), fetcher);
            const current = await store.status(connection.user_id, workspaceId, config.environment);
            if (
              !current ||
              current.id !== connection.id ||
              current.status !== 'connected' ||
              current.authorization_version !== connection.authorization_version ||
              !(await stillAllowed())
            )
              throw new EbayConnectionError('connection_changed');
            if (body.action === 'draft_image' && image)
              return { imageUrl: await uploadEbayImage(config, accessToken, image, fetcher) };
            if (!draft) throw new EbayError('invalid_request');
            const check = await createEbayListing(config, accessToken, draft, false, fetcher);
            const reviewHash = await hashState(
              JSON.stringify([
                connection.id,
                connection.authorization_version,
                draft,
                check.fees,
                check.warnings,
              ]),
            );
            if (!check.valid || body.action === 'listing_validate') return { ...check, reviewHash };
            if (body.reviewHash !== reviewHash) throw new EbayError('listing_review_changed');
            // Nach der erneuten Anbieterprüfung unmittelbar vor dem Veröffentlichen erneut prüfen.
            const latest = await store.status(connection.user_id, workspaceId, config.environment);
            if (
              !latest ||
              latest.id !== connection.id ||
              latest.status !== 'connected' ||
              latest.authorization_version !== connection.authorization_version ||
              !(await stillAllowed())
            )
              throw new EbayConnectionError('connection_changed');
            let created = await createEbayListing(config, accessToken, draft, true, fetcher);
            if (!manages && created.listingId && config.environment === 'production') {
              try {
                await store.capturePublication!(userId, connection.id, created.listingId);
              } catch {
                // Der Anbieter hat veröffentlicht. Ein erneuter Versuch würde doppelt inserieren.
                created = {
                  ...created,
                  warnings: [
                    ...created.warnings,
                    'Inserat veröffentlicht. Die Zuordnung der Provision muss geprüft werden.',
                  ],
                };
              }
            }
            await store.cacheRefresh?.(bearer, scope, 'listings').catch(() => {});
            return { ...created, reviewHash };
          },
          fetcher,
          seller,
        );
        return respond({ ...result, ...scope });
      }
      if (
        ['inbox', 'conversation', 'message_send', 'conversation_read'].includes(String(body.action))
      ) {
        if (!isUuid(body.connectionId)) return respond({ error: 'invalid_request' }, 400);
        const scope = { workspaceId, connectionId: body.connectionId };
        const type = requireConversationType(body.type);
        const offset = requireMessageOffset(body.offset ?? 0);
        const conversationId =
          body.action === 'inbox' ? null : requireConversationId(body.conversationId);
        if (body.action === 'message_send' && type !== 'FROM_MEMBERS')
          return respond({ error: 'invalid_request' }, 400);
        if (body.unreadOnly !== undefined && typeof body.unreadOnly !== 'boolean')
          return respond({ error: 'invalid_request' }, 400);
        const result = await withEbayConnection(
          scope,
          bearer,
          store,
          config,
          async ({ accessToken, connection }) => {
            if (body.action === 'inbox')
              return readEbayInbox(
                config,
                accessToken,
                type,
                offset,
                body.unreadOnly === true,
                fetcher,
              );
            if (body.action === 'conversation')
              return readEbayConversation(
                config,
                accessToken,
                conversationId!,
                type,
                offset,
                fetcher,
              );
            // Vor jeder Schreibwirkung dieselbe aktuelle Kontobindung und Mitgliedschaft prüfen.
            const current = await store.status(connection.user_id, workspaceId, config.environment);
            if (
              !current ||
              current.id !== connection.id ||
              current.status !== 'connected' ||
              current.authorization_version !== connection.authorization_version ||
              !(await stillAllowed())
            )
              throw new EbayConnectionError('connection_changed');
            if (body.action === 'message_send') {
              // Der persönliche Anbieterzugriff bestätigt das Gespräch; kein frei übergebener Empfänger.
              await readEbayConversation(config, accessToken, conversationId!, type, 0, fetcher);
              const latest = await store.status(
                connection.user_id,
                workspaceId,
                config.environment,
              );
              if (
                !latest ||
                latest.id !== connection.id ||
                latest.status !== 'connected' ||
                latest.authorization_version !== connection.authorization_version ||
                !(await stillAllowed())
              )
                throw new EbayConnectionError('connection_changed');
              return sendEbayReply(config, accessToken, conversationId!, body.text, fetcher);
            }
            return markEbayConversationRead(config, accessToken, conversationId!, type, fetcher);
          },
          fetcher,
          seller,
        );
        return respond({ ...result, ...scope });
      }
      if (
        [
          'listing_detail',
          'listing_update',
          'listing_image',
          'listing_traffic',
          'traffic_overview',
          'listing_performance',
          'advertising_report',
        ].includes(String(body.action))
      ) {
        if (!isUuid(body.connectionId)) return respond({ error: 'invalid_request' }, 400);
        const scope = { workspaceId, connectionId: body.connectionId };
        const listingId = [
          'listing_traffic',
          'traffic_overview',
          'listing_performance',
          'advertising_report',
        ].includes(String(body.action))
          ? null
          : requireEbayListingId(body.listingId);
        const trafficDays = [
          'traffic_overview',
          'listing_performance',
          'advertising_report',
        ].includes(String(body.action))
          ? requireEbayTrafficDays(body.days)
          : null;
        const update = body.action === 'listing_update' ? validateEbayUpdate(body.update) : null;
        if (body.action === 'listing_image' && !image)
          return respond({ error: 'invalid_request' }, 400);
        const result = await withEbayConnection(
          scope,
          bearer,
          store,
          config,
          async ({ accessToken, connection }) => {
            if (trafficDays) {
              if (body.action === 'listing_performance')
                return readEbayListingPerformance(config, accessToken, trafficDays, fetcher);
              if (body.action === 'advertising_report')
                return readEbayAdvertisingReport(config, accessToken, trafficDays, fetcher);
              return readEbayTrafficOverview(config, accessToken, trafficDays, fetcher);
            }
            if (body.action === 'listing_traffic') {
              if (
                !Array.isArray(body.listingIds) ||
                !body.listingIds.every((id) => typeof id === 'string')
              )
                throw new EbayError('invalid_request');
              return readEbayTraffic(config, accessToken, body.listingIds, fetcher);
            }
            const listing = await readModernEbayListing(
              config,
              accessToken,
              listingId ?? '',
              fetcher,
            );
            if (update || image) {
              const current = await store.status(
                connection.user_id,
                workspaceId,
                config.environment,
              );
              if (
                !current ||
                current.id !== connection.id ||
                current.authorization_version !== connection.authorization_version ||
                current.status !== 'connected' ||
                !(await stillAllowed())
              )
                throw new EbayConnectionError('connection_changed');
            }
            if (update)
              return reviseModernEbayListing(config, accessToken, listing, update, fetcher);
            if (image)
              return { imageUrl: await uploadEbayImage(config, accessToken, image, fetcher) };
            return listing;
          },
          fetcher,
          seller,
        );
        if (body.action === 'listing_update') {
          // Eine bestätigte Anbieteränderung bleibt erfolgreich, selbst wenn die spätere Aktualisierung warten muss.
          await store.cacheRefresh?.(bearer, scope, 'listings').catch(() => {});
        }
        return respond({ ...result, ...scope });
      }
      if (body.action !== 'listings' && body.action !== 'orders')
        return respond({ error: 'invalid_request' }, 400);
      const page = body.page ?? 1;
      if (
        !isUuid(body.connectionId) ||
        typeof page !== 'number' ||
        !Number.isInteger(page) ||
        page < 1 ||
        page > 100000
      )
        return respond({ error: 'invalid_request' }, 400);
      if (!store.cacheRead) return respond({ error: 'cache_unavailable' }, 503);
      const result = await store.cacheRead(
        bearer,
        { workspaceId, connectionId: body.connectionId },
        body.action,
        page,
      );
      return respond({ ...readRecord(result), workspaceId, connectionId: body.connectionId });
    } catch (error) {
      if (error instanceof EbayConnectionError)
        return respond(
          { error: error.code },
          error.code === 'unauthorized' ? 401 : error.code === 'forbidden' ? 403 : 409,
        );
      if (error instanceof EbayError)
        return respond(
          { error: error.code },
          error.code === 'invalid_request'
            ? 400
            : error.code === 'listing_not_owned'
              ? 403
              : [
                    'needs_login',
                    'listing_changed',
                    'listing_review_changed',
                    'listing_not_editable',
                    'revision_rejected',
                  ].includes(error.code)
                ? 409
                : 502,
        );
      return respond({ error: 'request_failed' }, 503);
    }
  };
}
