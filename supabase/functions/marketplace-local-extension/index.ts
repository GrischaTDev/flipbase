import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import { createLocalExtensionHandler, LocalExtensionStoreError } from './handler.ts';
import { loadLocalListingPhoto } from './listing-photo.ts';

const service = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }),
    },
  },
);
Deno.serve(
  createLocalExtensionHandler({
    async sourceDetails(tokenHash, input) {
      const { data, error } = await service.rpc('kleinanzeigen_local_transfer_source', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_entry_id: input.entryId,
        p_external_id: input.externalId,
        ...(input.action === 'source_details_import'
          ? { p_generation: input.generation, p_source: input.source }
          : {}),
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async listingPhoto(tokenHash, input) {
      const scope = {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_job_id: input.jobId,
        p_claim_token: input.claimToken,
      };
      return await loadLocalListingPhoto(input, {
        async authorize() {
          const { data, error } = await service.rpc('marketplace_local_listing_check', scope);
          if (error) throw mapStoreError(error.code);
          const lease = data as Record<string, unknown> | null;
          const expiresAt =
            typeof lease?.['expiresAt'] === 'string' ? Date.parse(lease['expiresAt']) : NaN;
          const absoluteExpiresAt =
            typeof lease?.['absoluteExpiresAt'] === 'string'
              ? Date.parse(lease['absoluteExpiresAt'])
              : NaN;
          return (
            lease?.['active'] === true &&
            Number.isFinite(expiresAt) &&
            Number.isFinite(absoluteExpiresAt) &&
            expiresAt > Date.now() &&
            absoluteExpiresAt >= expiresAt
          );
        },
        async loadSnapshot() {
          const { data, error } = await service
            .schema('public')
            .from('marketplace_listing_jobs')
            .select('snapshot')
            .eq('workspace_id', input.workspaceId)
            .eq('connection_id', input.connectionId)
            .eq('id', input.jobId)
            .eq('claim_token', input.claimToken)
            .eq('claim_local_token_hash', tokenHash)
            .eq('execution_mode', 'local')
            .in('state', ['claimed', 'writing'])
            .maybeSingle();
          if (error) throw mapStoreError(error.code);
          if (!data) throw new LocalExtensionStoreError('access');
          return data.snapshot;
        },
        download(storagePath) {
          const url = new URL(
            '/storage/v1/object/marketplace-listing-media/' +
              storagePath.split('/').map(encodeURIComponent).join('/'),
            Deno.env.get('SUPABASE_URL'),
          );
          const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
          return fetch(url, {
            method: 'GET',
            headers: { apikey: key, Authorization: 'Bearer ' + key },
            redirect: 'error',
            signal: AbortSignal.timeout(20_000),
          });
        },
      });
    },
    async listings(tokenHash, input) {
      const name =
        input.action === 'listing_claim'
          ? 'marketplace_local_listing_claim'
          : input.action === 'listing_check'
            ? 'marketplace_local_listing_check'
            : input.action === 'listing_begin'
              ? 'marketplace_local_listing_begin'
              : 'marketplace_local_listing_finish';
      const { data, error } = await service.rpc(name, {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        ...('jobId' in input ? { p_job_id: input.jobId, p_claim_token: input.claimToken } : {}),
        ...(input.action === 'listing_finish' ? { p_result: input.result } : {}),
      });
      if (error)
        throw error.code === '40001'
          ? new LocalExtensionStoreError('conflict')
          : mapStoreError(error.code);
      return data;
    },
    async negotiation(tokenHash, input) {
      const scope = {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
      };
      const rpc =
        input.action === 'negotiation_claim'
          ? 'marketplace_local_negotiation_claim'
          : input.action === 'negotiation_check'
            ? 'marketplace_local_negotiation_check'
            : input.action === 'negotiation_start'
              ? 'marketplace_local_negotiation_begin'
              : input.action === 'negotiation_finish'
                ? 'marketplace_local_negotiation_finish'
                : null;
      if (!rpc) throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc(rpc, {
        ...scope,
        ...('id' in input ? { p_job_id: input.id, p_claim_token: input.claimToken } : {}),
        ...(input.action === 'negotiation_finish'
          ? {
              p_outcome: input.outcome,
              p_external_id: input.externalId ?? null,
              p_error_code: input.errorCode ?? null,
            }
          : {}),
      });
      if (error)
        throw new LocalExtensionStoreError(
          error.code === '42501' ? 'access' : error.code === '40001' ? 'conflict' : 'invalid',
        );
      return data;
    },
    async favorites(tokenHash, input) {
      const scope = {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
      };
      const result =
        input.action === 'favorites_state'
          ? await service.rpc('marketplace_local_favorites_state', scope)
          : input.action === 'favorites_import'
            ? await service.rpc(
                input.notificationOnly
                  ? 'marketplace_import_local_native_favorites'
                  : 'marketplace_import_local_favorites',
                {
                  ...scope,
                  p_events: input.events,
                },
              )
            : input.action === 'favorite_claim'
              ? await service.rpc('marketplace_local_favorite_claim', {
                  ...scope,
                  p_offer_supported: input.offerSupported ?? false,
                })
              : input.action === 'favorite_start'
                ? await service.rpc('marketplace_local_favorite_start', {
                    ...scope,
                    p_event_id: input.id,
                    p_claim_token: input.claimToken,
                  })
                : input.action === 'favorite_finish'
                  ? await service.rpc('marketplace_local_favorite_finish', {
                      ...scope,
                      p_event_id: input.id,
                      p_claim_token: input.claimToken,
                      p_outcome: input.outcome,
                      p_external_message_id: input.externalMessageId ?? null,
                      p_error_code: input.errorCode ?? null,
                    })
                  : input.action === 'favorite_message_sent'
                    ? await service.rpc('marketplace_local_favorite_message_sent', {
                        ...scope,
                        p_event_id: input.id,
                        p_claim_token: input.claimToken,
                        p_external_message_id: input.externalMessageId,
                        p_conversation_id: input.conversationId,
                        p_transaction_id: input.transactionId ?? null,
                      })
                    : input.action === 'favorite_offer_start'
                      ? await service.rpc('marketplace_local_favorite_offer_start', {
                          ...scope,
                          p_event_id: input.id,
                          p_claim_token: input.claimToken,
                          p_original_price_cents: input.originalPriceCents,
                          p_offer_price_cents: input.offerPriceCents,
                        })
                      : input.action === 'favorite_offer_finish'
                        ? await service.rpc('marketplace_local_favorite_offer_finish', {
                            ...scope,
                            p_event_id: input.id,
                            p_claim_token: input.claimToken,
                            p_outcome: input.outcome,
                            p_external_offer_id: input.externalOfferId ?? null,
                            p_error_code: input.errorCode ?? null,
                          })
                        : null;
      if (!result) throw new LocalExtensionStoreError('invalid');
      if (result.error) throw mapStoreError(result.error.code);
      return result.data;
    },
    async inboxState(tokenHash, input) {
      if (input.action !== 'inbox_state') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_local_inbox_state', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async inboxImport(tokenHash, input) {
      if (input.action !== 'inbox_import') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_import_local_inbox', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_batch: { ...input.batch, mode: input.mode ?? 'backfill' },
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async inboxDetailState(tokenHash, input) {
      if (input.action !== 'inbox_detail_state') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_local_inbox_detail_state', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_conversation_id: input.conversationId,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async inboxDetailImport(tokenHash, input) {
      if (input.action !== 'inbox_detail_import') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_local_inbox_detail_import', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_conversation_id: input.conversationId,
        p_batch: input.batch,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async messageClaim(tokenHash, input) {
      if (input.action !== 'message_claim') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_local_message_claim', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async messageStart(tokenHash, input) {
      if (input.action !== 'message_start') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_local_message_start', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_message_id: input.id,
        p_claim_token: input.claimToken,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async messageFinish(tokenHash, input) {
      if (input.action !== 'message_finish') throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_local_message_finish', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_message_id: input.id,
        p_claim_token: input.claimToken,
        p_outcome: input.outcome,
        p_external_message_id: input.externalMessageId ?? null,
        p_error_code: input.errorCode ?? null,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
    async ingest(tokenHash, input) {
      if (input.action !== 'heartbeat' && input.action !== 'import')
        throw new LocalExtensionStoreError('invalid');
      const { data, error } = await service.rpc('marketplace_ingest_local_extension', {
        p_workspace_id: input.workspaceId,
        p_connection_id: input.connectionId,
        p_token_hash: tokenHash,
        p_snapshot: input.action === 'import' ? input.snapshot : null,
      });
      if (error) throw mapStoreError(error.code);
      return data;
    },
  }),
);
function mapStoreError(code: string) {
  if (code === '42501') return new LocalExtensionStoreError('access');
  if (code === '22023') return new LocalExtensionStoreError('invalid');
  if (code === '23505' || code === '55P03') return new LocalExtensionStoreError('conflict');
  return new Error('Database unavailable');
}
