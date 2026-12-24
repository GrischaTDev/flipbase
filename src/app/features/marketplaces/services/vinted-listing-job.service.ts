import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  listingIdentifier,
  listingReadResponse,
  listingResponse,
  type VintedListingDraft,
} from '../models/vinted-listing-draft';
import {
  isVintedListingConfirmationPending,
  parseVintedListingJob,
  parseVintedListingPermission,
  type VintedListingJob,
  type VintedListingJobAction,
  type VintedListingPermission,
} from '../models/vinted-listing-job';
import type { VintedListingLatePolicy } from '../models/vinted-listing-schedule';
import {
  parseVintedRelistingPlan,
  type VintedRelistingPlanRecord,
} from '../models/vinted-relisting-plan';

export interface VintedListingJobIntent {
  /** Für denselben Versuch behalten, auch wenn die Antwort verloren geht. */
  readonly requestId: string;
  readonly relistDelaySeconds?: number;
  readonly action: VintedListingJobAction;
  readonly aiPhoto: boolean;
  readonly schedule: {
    readonly scheduledAt: string;
    readonly timeZone: string;
    readonly latePolicy: VintedListingLatePolicy;
  } | null;
}
function invalid(): never {
  throw new Error(
    'Der Inseratauftrag passt nicht zu Deinen aktuellen Angaben. Lade den Verlauf erneut.',
  );
}
function intentArguments(intent: VintedListingJobIntent) {
  if (!['publish', 'vinted_draft'].includes(intent.action) || typeof intent.aiPhoto !== 'boolean')
    return invalid();
  return {
    p_action: intent.action,
    p_request_id: requestIdentifier(intent.requestId),
    p_ai_photo: intent.aiPhoto,
    ...(intent.schedule
      ? {
          p_scheduled_at: intent.schedule.scheduledAt,
          p_time_zone: intent.schedule.timeZone,
          p_late_policy: intent.schedule.latePolicy,
        }
      : {}),
  };
}
function requestIdentifier(value: string): string {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) return invalid();
  return value;
}
function accepted(
  value: unknown,
  draft: VintedListingDraft,
  intent: Pick<VintedListingJobIntent, 'action' | 'schedule'>,
  replacesJobId: string | null,
): VintedListingJob {
  const result = parseVintedListingJob(value, draft.workspaceId, draft.id);
  if (
    result.draftRevision !== draft.revision ||
    result.action !== intent.action ||
    result.replacesJobId !== replacesJobId ||
    (result.connectionId !== null && result.connectionId !== draft.connectionId)
  )
    return invalid();
  if (
    intent.schedule
      ? result.scheduledAt === null ||
        Date.parse(result.scheduledAt) !== Date.parse(intent.schedule.scheduledAt) ||
        result.timeZone !== intent.schedule.timeZone ||
        result.latePolicy !== intent.schedule.latePolicy
      : result.scheduledAt !== null && !result.relistDeletedAt
  )
    return invalid();
  return result;
}

@Injectable({ providedIn: 'root' })
export class VintedListingJobService {
  private readonly client = inject(SupabaseService).client;
  listen(
    workspaceId: string,
    draftId: string,
    onChange: () => void,
    onReconnect: () => void,
  ): () => void {
    const workspace = requestIdentifier(workspaceId).toLowerCase();
    const draft = listingIdentifier(draftId);
    let active = true;
    const channel = this.client
      .channel(`workspace:${workspace}:marketplace_listing:${draft}`, { config: { private: true } })
      .on('broadcast', { event: 'listing_jobs_changed' }, (message: { payload: unknown }) => {
        const payload = message.payload;
        if (!active || !payload || typeof payload !== 'object' || Array.isArray(payload)) return;
        const hint = payload as Record<string, unknown>;
        const keys = Object.keys(hint);
        const eventId = hint['id'];
        if (
          keys.every((key) => ['workspaceId', 'draftId', 'id'].includes(key)) &&
          (keys.length === 2 ||
            (keys.length === 3 &&
              typeof eventId === 'string' &&
              /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(eventId))) &&
          hint['workspaceId'] === workspace &&
          hint['draftId'] === draft
        )
          onChange();
      })
      .subscribe((status) => {
        if (active && status === 'SUBSCRIBED') onReconnect();
      });
    return () => {
      if (!active) return;
      active = false;
      void this.client.removeChannel(channel).catch(() => undefined);
    };
  }
  authenticate(token: string): void {
    void this.client.realtime.setAuth(token).catch(() => undefined);
  }
  async readPermission(
    workspaceId: string,
    connectionId: string,
  ): Promise<VintedListingPermission> {
    return parseVintedListingPermission(
      listingReadResponse(
        await this.client.rpc('marketplace_read_listing_permission', {
          p_workspace_id: workspaceId,
          p_connection_id: connectionId,
        }),
        'Die Freigabe konnte nicht geladen werden. Bitte versuche es erneut.',
      ),
    );
  }
  async approve(
    workspaceId: string,
    connectionId: string,
    externalAccountId: string,
  ): Promise<VintedListingPermission> {
    return parseVintedListingPermission(
      listingResponse(
        await this.client.rpc('marketplace_approve_listings', {
          p_workspace_id: workspaceId,
          p_connection_id: connectionId,
          p_expected_external_account_id: externalAccountId,
        }),
      ),
    );
  }
  async revoke(
    workspaceId: string,
    connectionId: string,
    authorizationVersion: number,
  ): Promise<VintedListingPermission> {
    return parseVintedListingPermission(
      listingResponse(
        await this.client.rpc('marketplace_revoke_listings', {
          p_workspace_id: workspaceId,
          p_connection_id: connectionId,
          p_authorization_version: authorizationVersion,
        }),
      ),
    );
  }
  async list(workspaceId: string, draftId?: string): Promise<readonly VintedListingJob[]> {
    const result = listingReadResponse(
      await this.client.rpc('marketplace_read_listing_jobs', {
        p_workspace_id: workspaceId,
        ...(draftId ? { p_draft_id: listingIdentifier(draftId) } : {}),
      }),
      'Der Stand der Veröffentlichung konnte nicht geladen werden. Bitte versuche es erneut.',
    );
    if (!result || typeof result !== 'object' || Array.isArray(result)) return invalid();
    const items = (result as Record<string, unknown>)['items'];
    if (!Array.isArray(items) || items.length > 50) return invalid();
    const jobs = items.map((value) => parseVintedListingJob(value, workspaceId, draftId));
    if (new Set(jobs.map((job) => job.id)).size !== jobs.length) return invalid();
    return jobs;
  }
  async existingPublicationCandidate(
    job: VintedListingJob,
  ): Promise<{ externalId: string; title: string } | null> {
    const value = listingResponse(
      await this.client.rpc('marketplace_reconcile_existing_publication', {
        p_workspace_id: job.workspaceId,
        p_job_id: listingIdentifier(job.id),
        p_expected_version: job.version,
      }),
    );
    if (!value || typeof value !== 'object' || Array.isArray(value) || !('status' in value))
      return invalid();
    if (value.status === 'unavailable') return null;
    if (
      value.status !== 'candidate' ||
      !('externalId' in value) ||
      !('title' in value) ||
      typeof value.externalId !== 'string' ||
      !/^[1-9][0-9]{0,31}$/.test(value.externalId) ||
      typeof value.title !== 'string' ||
      !value.title.trim()
    )
      return invalid();
    return { externalId: value.externalId, title: value.title };
  }
  async confirmExistingPublication(
    job: VintedListingJob,
    externalId: string,
  ): Promise<VintedListingJob> {
    if (!/^[1-9][0-9]{0,31}$/.test(externalId)) return invalid();
    const value = listingResponse(
      await this.client.rpc('marketplace_reconcile_existing_publication', {
        p_workspace_id: job.workspaceId,
        p_job_id: listingIdentifier(job.id),
        p_expected_version: job.version,
        p_external_id: externalId,
      }),
    );
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('status' in value) ||
      value.status !== 'confirmed' ||
      !('job' in value)
    )
      return invalid();
    const confirmed = parseVintedListingJob(value.job, job.workspaceId, job.draftId);
    if (
      confirmed.id !== job.id ||
      confirmed.externalId !== externalId ||
      confirmed.state !== 'confirmed' ||
      confirmed.connectionId !== job.connectionId ||
      confirmed.externalAccountId !== job.externalAccountId ||
      confirmed.action !== 'publish'
    )
      return invalid();
    return confirmed;
  }
  async listPlans(
    workspaceId: string,
    connectionId: string,
  ): Promise<readonly VintedRelistingPlanRecord[]> {
    const result = listingReadResponse(
      await this.client.rpc('marketplace_read_relisting_plans', {
        p_workspace_id: workspaceId,
        p_connection_id: connectionId,
      }),
      'Die geplanten Inserate konnten nicht geladen werden. Bitte versuche es erneut.',
    );
    return this.wardrobePlans(result, workspaceId, connectionId);
  }
  async listWorkspaceRelistingPlans(
    workspaceId: string,
  ): Promise<readonly VintedRelistingPlanRecord[]> {
    const result = listingReadResponse(
      await this.client.rpc('marketplace_read_vinted_relisting_plans', {
        p_workspace_id: workspaceId,
      }),
      'Die geplanten Inserate konnten nicht geladen werden. Bitte versuche es erneut.',
    );
    return this.wardrobePlans(result, workspaceId);
  }
  private wardrobePlans(
    result: unknown,
    workspaceId: string,
    connectionId?: string,
  ): VintedRelistingPlanRecord[] {
    if (
      !result ||
      typeof result !== 'object' ||
      !('items' in result) ||
      !Array.isArray(result.items)
    )
      return invalid();
    const publishing = 'publishing' in result ? result.publishing : [];
    if (!Array.isArray(publishing)) return invalid();
    const plans = [
      ...publishing.map((value: unknown) =>
        parseVintedRelistingPlan(value, workspaceId, connectionId, true),
      ),
      ...result.items.map((value: unknown) =>
        parseVintedRelistingPlan(value, workspaceId, connectionId),
      ),
    ];
    if (new Set(plans.map((plan) => plan.job.id)).size !== plans.length) return invalid();
    return plans.filter(
      ({ job }) =>
        job.relistExternalId ||
        job.state !== 'outcome_unknown' ||
        isVintedListingConfirmationPending(job),
    );
  }
  async editPlan(job: VintedListingJob, editing: boolean): Promise<VintedListingJob> {
    return parseVintedListingJob(
      listingResponse(
        await this.client.rpc('marketplace_edit_relisting_plan', {
          p_job_id: job.id,
          p_expected_version: job.version,
          p_editing: editing,
        }),
      ),
      job.workspaceId,
      job.draftId,
      job.id,
    );
  }
  async relist(
    draft: VintedListingDraft,
    intent: VintedListingJobIntent,
    previous: VintedListingJob | null = null,
  ): Promise<VintedListingJob> {
    if (!draft.relistExternalId || !draft.connectionId) return invalid();
    const result = listingResponse(
      await this.client.rpc('marketplace_enqueue_relisting', {
        p_draft_id: draft.id,
        p_expected_revision: draft.revision,
        p_request_id: requestIdentifier(intent.requestId),
        p_ai_photo: intent.aiPhoto,
        p_scheduled_at: intent.schedule?.scheduledAt ?? undefined,
        p_time_zone: intent.schedule?.timeZone ?? undefined,
        p_delay_seconds: intent.relistDelaySeconds ?? 0,
        p_replaces_job_id: previous?.id,
        p_replaces_version: previous?.version,
      }),
    );
    return accepted(result, draft, intent, previous?.id ?? null);
  }
  async enqueue(
    draft: VintedListingDraft,
    intent: VintedListingJobIntent,
  ): Promise<VintedListingJob> {
    if (draft.relistExternalId) return this.relist(draft, intent);
    if (!draft.connectionId) return invalid();
    const result = listingResponse(
      await this.client.rpc('marketplace_enqueue_listing', {
        p_draft_id: listingIdentifier(draft.id),
        p_expected_revision: draft.revision,
        ...intentArguments(intent),
      }),
    );
    return accepted(result, draft, intent, null);
  }
  async replace(
    job: VintedListingJob,
    draft: VintedListingDraft,
    intent: VintedListingJobIntent,
  ): Promise<VintedListingJob> {
    if (
      !draft.connectionId ||
      !intent.schedule ||
      job.scheduledAt === null ||
      job.workspaceId !== draft.workspaceId ||
      job.draftId !== draft.id ||
      job.connectionId !== draft.connectionId ||
      !['queued', 'paused'].includes(job.state)
    )
      return invalid();
    const result = listingResponse(
      await this.client.rpc('marketplace_replace_planned_listing', {
        p_job_id: listingIdentifier(job.id),
        p_expected_version: job.version,
        p_expected_revision: draft.revision,
        ...intentArguments(intent),
        p_scheduled_at: intent.schedule.scheduledAt,
        p_time_zone: intent.schedule.timeZone,
      }),
    );
    return accepted(result, draft, intent, job.id);
  }
  async cancel(job: VintedListingJob): Promise<VintedListingJob> {
    const result = parseVintedListingJob(
      listingResponse(
        await this.client.rpc('marketplace_cancel_listing_job', {
          p_job_id: listingIdentifier(job.id),
          p_expected_version: job.version,
        }),
      ),
      job.workspaceId,
      job.draftId,
      job.id,
    );
    if (result.state !== 'cancelled') return invalid();
    return result;
  }
  async reschedule(
    job: VintedListingJob,
    draft: VintedListingDraft,
    requestId: string,
    schedule: NonNullable<VintedListingJobIntent['schedule']>,
  ): Promise<VintedListingJob> {
    if (
      !draft.connectionId ||
      job.connectionId !== draft.connectionId ||
      job.workspaceId !== draft.workspaceId ||
      job.draftId !== draft.id ||
      !job.scheduledAt ||
      !['queued', 'paused'].includes(job.state)
    )
      return invalid();
    const expectation = {
      action: job.action,
      schedule,
    };
    const result = listingResponse(
      await this.client.rpc('marketplace_reschedule_listing', {
        p_job_id: listingIdentifier(job.id),
        p_expected_version: job.version,
        p_expected_revision: draft.revision,
        p_request_id: requestIdentifier(requestId),
        p_scheduled_at: schedule.scheduledAt,
        p_time_zone: schedule.timeZone,
        p_late_policy: schedule.latePolicy,
      }),
    );
    const acceptedJob = accepted(result, draft, expectation, job.id);
    if (
      acceptedJob.externalAccountId !== job.externalAccountId ||
      acceptedJob.executionMode !== job.executionMode
    )
      return invalid();
    return acceptedJob;
  }
}
