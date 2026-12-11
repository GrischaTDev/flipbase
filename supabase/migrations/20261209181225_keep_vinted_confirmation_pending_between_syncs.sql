-- Zweck: Veröffentlichungen mit Beleg zwischen geplanten Kontoabgleichen als laufende Prüfung anzeigen.
-- Betroffen: Statusdokumente für public.marketplace_listing_jobs.

-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

create or replace function public.marketplace_listing_job_document (
  p_job public.marketplace_listing_jobs
)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $function$
  select jsonb_build_object('id',p_job.id::text,'workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'draftId',p_job.draft_id::text,
    'draftRevision',p_job.draft_revision,'executionMode',p_job.execution_mode,'externalAccountId',p_job.external_account_id,'action',p_job.action,
    'state',p_job.state,'version',p_job.version,'scheduledAt',coalesce(p_job.relist_publish_at,p_job.scheduled_at),'timeZone',case when coalesce(p_job.relist_publish_at,p_job.scheduled_at) is not null then coalesce(p_job.time_zone,'Europe/Berlin') else null end,'latePolicy',p_job.late_policy,
    'errorCode',p_job.error_code,'stage',p_job.stage,'externalId',p_job.external_id,'providerState',p_job.provider_state,'verifiedAt',p_job.verified_at,'createdAt',p_job.created_at,'updatedAt',p_job.updated_at,'replacesJobId',p_job.replaces_job_id::text,
    'relistEntryId',p_job.relist_entry_id,'relistDeletedAt',(select relist_deleted_at from public.marketplace_listing_drafts where id=p_job.draft_id),'relistDelaySeconds',p_job.relist_delay_seconds,'relistExternalId',p_job.snapshot->>'relistExternalId','itemTitle',p_job.snapshot->'content'->>'title',
    -- Vorschaubild für die Aktionsübersicht: bestätigtes oder bisheriges Vinted-Inserat, sonst erstes Entwurfsfoto.
    'imageUrl',coalesce(
      (select entry.body->>'imageUrl' from public.marketplace_account_entries entry where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id),
      (select entry.body->>'imageUrl' from public.marketplace_account_entries entry where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.snapshot->>'relistExternalId')),
    'coverStoragePath',p_job.snapshot->'images'->0->>'storagePath',
    'confirmationPending',case when p_job.state='outcome_unknown' and p_job.action='publish' and p_job.execution_mode='cloud'
      and p_job.provider_result->>'externalAccountId'=p_job.external_account_id
      and (not (p_job.snapshot ? 'relistExternalId') or (p_job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(p_job)))
      and ((p_job.external_id is not null and p_job.external_id is distinct from p_job.snapshot->>'relistExternalId'
        and p_job.external_id=p_job.provider_result->>'externalId' and p_job.error_code in (
          'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
          'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
        or (p_job.external_id is null and p_job.error_code='provider_unconfirmed_save_response'
          and p_job.provider_result ? 'uploadedPhotoFolders'))
      then exists(select 1 from public.marketplace_connections account
        where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
          and account.status='connected' and account.external_account_id=p_job.external_account_id
          and (
            exists(select 1 from public.marketplace_operations op
              where op.workspace_id=account.workspace_id and op.connection_id=account.id and op.state in ('queued','running'))
            -- Vinted kann ein gerade veröffentlichtes Inserat im ersten Abruf noch auslassen.
            -- Bei aktivem Zeitplan den nächsten vollständigen Abgleich abwarten.
            or exists(select 1 from public.marketplace_sync_schedules schedule
              where schedule.workspace_id=account.workspace_id and schedule.connection_id=account.id
                and schedule.enabled and schedule.paused_reason is null
                and schedule.next_due_at <= p_job.finished_at + make_interval(mins=>schedule.interval_minutes+2)
                and statement_timestamp() <= p_job.finished_at + make_interval(mins=>schedule.interval_minutes+2)
                and not exists(select 1 from public.marketplace_operations op
                  where op.workspace_id=account.workspace_id and op.connection_id=account.id
                    and op.state='succeeded' and op.observed_at>p_job.finished_at
                    and op.source_results->'publications'->>'status'='complete'
                  limit 1 offset 1))
          ))
      else false end)
    || (select jsonb_build_object('waitReason',case when blocker.id is not null then 'dependency_unresolved' end,'blockedByActionId',blocker.id)
      from (select public.marketplace_listing_job_blocker(p_job) as id) blocker);
$function$;
