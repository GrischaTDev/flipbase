-- Zweck: Vinted-Abbrüche in Auftragsdaten anzeigen und ungeklärte Neuveröffentlichungen freigeben.
-- Betroffen: public.marketplace_listing_jobs und der zugehörige Entwurf.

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
      then exists(select 1 from public.marketplace_operations op
        join public.marketplace_connections account on account.workspace_id=op.workspace_id and account.id=op.connection_id
        where op.workspace_id=p_job.workspace_id and op.connection_id=p_job.connection_id and op.state in ('queued','running')
          and account.status='connected' and account.external_account_id=p_job.external_account_id)
      else false end)
    || (select jsonb_build_object('waitReason',case when blocker.id is not null then 'dependency_unresolved' end,'blockedByActionId',blocker.id)
      from (select public.marketplace_listing_job_blocker(p_job) as id) blocker);
$function$;

create function public.marketplace_release_uncertain_listing_draft (
  p_workspace_id         uuid,
  p_id                   text,
  p_expected_revision    bigint,
  p_job_id               text,
  p_expected_job_version bigint
)
  returns void
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_draft public.marketplace_listing_drafts;
  v_job public.marketplace_listing_jobs;
  v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if coalesce(p_id,'') !~ '^[1-9][0-9]{0,17}$' or coalesce(p_job_id,'') !~ '^[1-9][0-9]{0,17}$'
    or p_expected_revision is null or p_expected_job_version is null then
    raise exception 'Ungültige Auftragszuordnung.' using errcode='22023';
  end if;
  v_draft:=public.marketplace_lock_listing_draft(p_id);
  if v_draft.workspace_id<>p_workspace_id or v_draft.relist_external_id is not null then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  select * into v_job from public.marketplace_listing_jobs
    where workspace_id=p_workspace_id and draft_id=v_draft.id and id=p_job_id::bigint
    for update;
  if not found or v_draft.revision<>p_expected_revision or v_job.version<>p_expected_job_version
    or v_job.state<>'outcome_unknown' or v_job.action<>'publish' or v_job.execution_mode<>'cloud'
    or v_job.snapshot ? 'relistExternalId' or v_job.external_id is not null
    or v_job.finished_at is null or coalesce(v_job.lease_expires_at>clock_timestamp(),false)
    or coalesce((public.marketplace_listing_job_document(v_job)->>'confirmationPending')::boolean,false)
    or exists(select 1 from public.marketplace_listing_jobs other
      where other.workspace_id=p_workspace_id and other.draft_id=v_draft.id and other.id<>v_job.id
        and (other.state in ('queued','paused','claimed','writing','outcome_unknown','confirmed')
          or (other.action='publish' and other.id>v_job.id))) then
    raise exception 'Entwurf oder Auftragsstatus haben sich geändert. Aktualisiere die Übersicht.' using errcode='40001';
  end if;
  if not exists(
    select 1 from public.marketplace_operations op
    join public.marketplace_connections account on account.workspace_id=op.workspace_id and account.id=op.connection_id
    where op.workspace_id=p_workspace_id and op.connection_id=v_job.connection_id
      and account.id=v_draft.connection_id and account.external_account_id=v_job.external_account_id
      and account.status='connected' and not account.account_banned
      and op.kind='sync' and op.state='succeeded' and op.source_results->'publications'->>'status'='complete'
      and op.observed_at>greatest(v_job.finished_at,clock_timestamp()-interval '15 minutes')
  ) then
    raise exception 'Gleiche deinen Vinted-Kleiderschrank vollständig ab und versuche es danach erneut.' using errcode='55000';
  end if;
  v_title:=lower(btrim(regexp_replace(v_job.snapshot->'content'->>'title','[[:space:]]+',' ','g')));
  if coalesce(v_title,'')='' or exists(
    select 1 from public.marketplace_account_entries entry
    where entry.workspace_id=p_workspace_id and entry.connection_id=v_job.connection_id and entry.kind='publication'
      and lower(btrim(regexp_replace(entry.body->>'title','[[:space:]]+',' ','g')))=v_title
  ) then
    raise exception 'Im Vinted-Kleiderschrank könnte bereits ein passendes Inserat stehen. Prüfe den Auftrag erneut.' using errcode='55000';
  end if;
  update public.marketplace_listing_jobs
    set state='cancelled', error_code='publish_released_after_review', lease_expires_at=null,
      claim_token=null, cloud_worker_id=null, cloud_worker_epoch=null
    where id=v_job.id;
end;
$function$;

revoke all on function public.marketplace_release_uncertain_listing_draft(uuid, text, bigint, text, bigint) from public, anon, authenticated, service_role;

grant execute on function public.marketplace_release_uncertain_listing_draft(uuid, text, bigint, text, bigint) to authenticated;

comment on column public.marketplace_listing_jobs.stage is 'Fester Prüfschritt, an dem ein Cloud-Versuch abbrach, einschließlich Fotoupload, Relist-Löschung und Bestätigung.';
