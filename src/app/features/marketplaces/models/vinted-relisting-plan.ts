import { parseVintedListingDraft, type VintedListingDraft } from './vinted-listing-draft';
import { parseVintedListingJob, type VintedListingJob } from './vinted-listing-job';

export interface VintedRelistingPlanRecord {
  readonly job: VintedListingJob;
  readonly draft: VintedListingDraft;
}

export function parseVintedRelistingPlan(
  value: unknown,
  workspaceId: string,
  connectionId: string | undefined,
  publishing = false,
): VintedRelistingPlanRecord {
  const invalid = (): never => {
    throw new Error('Die geplanten Inseratangaben konnten nicht sicher zugeordnet werden.');
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const data = value as Record<string, unknown>;
  const job = parseVintedListingJob(data['job'], workspaceId);
  const draft = parseVintedListingDraft(data['draft'], workspaceId, job.draftId);
  if (
    !job.connectionId ||
    (connectionId !== undefined && job.connectionId !== connectionId) ||
    draft.connectionId !== job.connectionId ||
    draft.revision !== job.draftRevision ||
    (publishing
      ? job.action !== 'publish' ||
        job.executionMode !== 'cloud' ||
        !!job.scheduledAt ||
        !!job.relistExternalId ||
        !!job.relistEntryId ||
        !!draft.relistExternalId ||
        !['queued', 'claimed', 'writing', 'outcome_unknown'].includes(job.state)
      : !job.relistExternalId || draft.relistExternalId !== job.relistExternalId) ||
    (job.itemTitle !== undefined && draft.content.title !== job.itemTitle)
  )
    return invalid();
  return { job, draft };
}
