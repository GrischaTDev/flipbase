import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import type { Json } from '../../../../../core/models/supabase.types';
import type { VintedListingContent } from '../models/vinted-listing-content';
import {
  listingReadResponse,
  listingResponse,
  parseVintedListingDraft,
  listingIdentifier,
  VintedListingStorageError,
  type VintedListingDraft,
} from '../models/vinted-listing-draft';
import { parseVintedListingJob, type VintedListingJob } from '../models/vinted-listing-job';

export interface VintedListingDraftCursor {
  readonly id: string;
  readonly createdAt: string;
}
/** Entwurf in der Übersicht mit seinem jüngsten Veröffentlichungsauftrag. */
export interface VintedListingDraftOverview extends VintedListingDraft {
  readonly publication: VintedListingJob | null;
}
export interface VintedListingDraftPage {
  readonly items: readonly VintedListingDraftOverview[];
  readonly nextCursor: VintedListingDraftCursor | null;
}

function serializeDraftContent(
  content: VintedListingContent,
  favoriteDiscountPercent: number | null | undefined,
): Json {
  return JSON.parse(JSON.stringify({ ...content, favoriteDiscountPercent })) as Json;
}

@Injectable({ providedIn: 'root' })
export class VintedListingDraftService {
  private readonly client = inject(SupabaseService).client;
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  list(
    workspaceId: string,
    query = '',
    cursor?: VintedListingDraftCursor,
    connectionId?: string,
  ): Promise<VintedListingDraftPage> {
    return this.workspaceCache.readOnce(['drafts', workspaceId, query, cursor, connectionId], () =>
      this.fetchPage(workspaceId, query, cursor, connectionId),
    );
  }
  private async fetchPage(
    workspaceId: string,
    query = '',
    cursor?: VintedListingDraftCursor,
    connectionId?: string,
  ): Promise<VintedListingDraftPage> {
    const cursorValue = cursor ? (JSON.parse(JSON.stringify(cursor)) as Json) : null;
    const result = listingReadResponse(
      connectionId
        ? await this.client.rpc('marketplace_list_listing_drafts_scoped', {
            p_workspace_id: workspaceId,
            p_query: query,
            p_cursor: cursorValue,
            p_limit: 50,
            p_connection_id: connectionId,
          })
        : await this.client.rpc('marketplace_list_listing_drafts', {
            p_workspace_id: workspaceId,
            p_query: query,
            ...(cursor ? { p_cursor: cursorValue } : {}),
          }),
      'Die Entwürfe konnten nicht geladen werden. Bitte versuche es erneut.',
    );
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw new Error('Die Entwurfsübersicht konnte nicht gelesen werden.');
    const page = result as Record<string, unknown>;
    if (!Array.isArray(page['items']))
      throw new Error('Die Entwurfsübersicht konnte nicht gelesen werden.');
    let nextCursor: VintedListingDraftCursor | null = null;
    if (page['nextCursor'] !== null) {
      const candidate = page['nextCursor'];
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
        throw new Error('Der Seitenzeiger ist ungültig.');
      const value = candidate as Record<string, unknown>;
      const createdAt = value['createdAt'];
      if (
        typeof createdAt !== 'string' ||
        !/^\d{4}-\d\d-\d\dT/.test(createdAt) ||
        !Number.isFinite(Date.parse(createdAt))
      )
        throw new Error('Der Seitenzeiger ist ungültig.');
      nextCursor = { id: listingIdentifier(value['id']), createdAt };
    }
    return {
      items: page['items'].map((value) => {
        const draft = parseVintedListingDraft(value, workspaceId);
        const publication = (value as Record<string, unknown>)['publication'];
        return {
          ...draft,
          publication:
            publication == null ? null : parseVintedListingJob(publication, workspaceId, draft.id),
        };
      }),
      nextCursor,
    };
  }
  async load(workspaceId: string, id: string): Promise<VintedListingDraft> {
    return parseVintedListingDraft(
      listingReadResponse(
        await this.client.rpc('marketplace_read_listing_draft', { p_id: id }),
        'Der Entwurf konnte nicht geladen werden. Bitte versuche es erneut.',
      ),
      workspaceId,
      id,
    );
  }
  async create(
    workspaceId: string,
    content: VintedListingContent,
    connectionId: string | null,
    requestId: string,
    inventoryItemId?: string,
    favoriteDiscountPercent?: number | null,
  ): Promise<VintedListingDraft> {
    return parseVintedListingDraft(
      listingResponse(
        await this.client.rpc('marketplace_create_listing_draft', {
          // Der Typengenerator markiert nullable RPC-Parameter als nicht-null; die API benötigt explizites null.
          p_workspace_id: workspaceId,
          p_connection_id: connectionId!,
          p_content: serializeDraftContent(content, favoriteDiscountPercent),
          p_request_id: requestId,
          ...(inventoryItemId ? { p_inventory_item_id: inventoryItemId } : {}),
        }),
      ),
      workspaceId,
    );
  }
  async createRelisting(
    workspaceId: string,
    content: VintedListingContent,
    connectionId: string,
    requestId: string,
    externalId: string,
    favoriteDiscountPercent?: number | null,
  ): Promise<VintedListingDraft> {
    return parseVintedListingDraft(
      listingResponse(
        await this.client.rpc('marketplace_create_relisting_draft', {
          p_workspace_id: workspaceId,
          p_connection_id: connectionId,
          p_content: serializeDraftContent(content, favoriteDiscountPercent),
          p_request_id: requestId,
          p_external_id: externalId,
        }),
      ),
      workspaceId,
    );
  }
  async save(
    draft: VintedListingDraft,
    content: VintedListingContent,
    connectionId: string | null,
    favoriteDiscountPercent = draft.favoriteDiscountPercent,
  ): Promise<VintedListingDraft> {
    if (draft.relistExternalId && draft.connectionId !== connectionId)
      throw new Error('Relisten ist nur im ursprünglichen Konto möglich.');
    return parseVintedListingDraft(
      listingResponse(
        await this.client.rpc('marketplace_save_listing_draft', {
          p_id: draft.id,
          p_expected_revision: draft.revision,
          p_content: serializeDraftContent(content, favoriteDiscountPercent),
          p_connection_id: connectionId!,
        }),
      ),
      draft.workspaceId,
      draft.id,
    );
  }
  async discardUncertain(draft: VintedListingDraftOverview, job: VintedListingJob): Promise<void> {
    if (draft.id !== job.draftId || draft.workspaceId !== job.workspaceId)
      throw new VintedListingStorageError(
        'request_failed',
        'Der Auftrag gehört nicht zum Entwurf.',
      );
    listingResponse(
      await this.client.rpc('marketplace_discard_uncertain_listing_draft', {
        p_workspace_id: draft.workspaceId,
        p_id: listingIdentifier(draft.id),
        p_expected_revision: draft.revision,
        p_job_id: listingIdentifier(job.id),
        p_expected_job_version: job.version,
      }),
    );
  }
  async releaseUncertain(
    draft: Pick<VintedListingDraft, 'id' | 'workspaceId' | 'connectionId' | 'revision'>,
    job: VintedListingJob,
  ): Promise<void> {
    if (
      draft.id !== job.draftId ||
      draft.workspaceId !== job.workspaceId ||
      draft.connectionId !== job.connectionId
    )
      throw new VintedListingStorageError(
        'request_failed',
        'Der Auftrag gehört nicht zum Entwurf.',
      );
    const result = await this.client.rpc('marketplace_release_uncertain_listing_draft', {
      p_workspace_id: draft.workspaceId,
      p_id: listingIdentifier(draft.id),
      p_expected_revision: draft.revision,
      p_job_id: listingIdentifier(job.id),
      p_expected_job_version: job.version,
    });
    if (result.error?.code === '55000') {
      // Dieselbe SQL-Kennung schützt auch vor einem bereits vorhandenen Inserat.
      const stale =
        result.error.message ===
        'Gleiche deinen Vinted-Kleiderschrank vollständig ab und versuche es danach erneut.';
      throw new VintedListingStorageError(
        stale ? 'sync_required' : 'request_failed',
        result.error.message,
      );
    }
    listingResponse(result);
  }
  async remove(draft: VintedListingDraft): Promise<void> {
    const result = await this.client.rpc('marketplace_delete_listing_draft', {
      p_workspace_id: draft.workspaceId,
      p_id: draft.id,
      p_expected_revision: draft.revision,
    });
    if (result.error?.code === '55000')
      throw new VintedListingStorageError(
        'request_failed',
        'Dieser Entwurf hat noch eine geplante, laufende oder ungeklärte Veröffentlichung. Kläre den Auftrag, bevor du den Entwurf löschst.',
      );
    listingResponse(result);
  }
}
