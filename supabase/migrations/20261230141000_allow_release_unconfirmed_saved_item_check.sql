-- Nach eigener Kontrolle auf Vinted kann ein Auftrag mit ungeklärter Sofortprüfung auch dann
-- freigegeben werden, wenn Vinted bereits eine neue Artikelkennung vergeben, das Inserat aber
-- danach nicht bestätigt oder entfernt hat. Der vollständige Kleiderschrankabgleich schließt
-- sowohl die bekannte Kennung als auch ein gleichnamiges Inserat aus.
create or replace function public.marketplace_release_uncertain_listing_draft(
  p_workspace_id uuid, p_id text, p_expected_revision bigint, p_job_id text, p_expected_job_version bigint
)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  v_draft public.marketplace_listing_drafts;
  v_job public.marketplace_listing_jobs;
  v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
  if coalesce(p_id,'') !~ '^[1-9][0-9]{0,17}$' or coalesce(p_job_id,'') !~ '^[1-9][0-9]{0,17}$'
    or p_expected_revision is null or p_expected_job_version is null then
    raise exception 'Ungültige Auftragszuordnung.' using errcode='22023';
  end if;
  v_draft:=public.marketplace_lock_listing_draft(p_id);
  if v_draft.workspace_id<>p_workspace_id then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  select * into v_job from public.marketplace_listing_jobs
    where workspace_id=p_workspace_id and draft_id=v_draft.id and id=p_job_id::bigint
    for update;
  if not found or v_draft.revision<>p_expected_revision or v_job.version<>p_expected_job_version
    or v_job.state<>'outcome_unknown' or v_job.action<>'publish' or v_job.execution_mode<>'cloud'
    or (v_job.external_id is not null and v_job.error_code is distinct from 'provider_unconfirmed_saved_item_check')
    -- Ein Relist bleibt nach bestätigter Löschung als wiederaufnehmbarer Arbeitsstand bestehen.
    or (v_job.snapshot ? 'relistExternalId' and v_draft.relist_deleted_at is null)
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
      and (
        (v_job.external_id is not null and entry.external_id=v_job.external_id)
        or (entry.external_id is distinct from v_job.snapshot->>'relistExternalId'
          and lower(btrim(regexp_replace(entry.body->>'title','[[:space:]]+',' ','g')))=v_title)
      )
  ) then
    raise exception 'Im Vinted-Kleiderschrank könnte bereits ein passendes Inserat stehen. Prüfe den Auftrag erneut.' using errcode='55000';
  end if;
  update public.marketplace_listing_jobs
    -- Ein Relist gilt als gescheitert, damit er über „Relist fortsetzen“ mit demselben Arbeitsstand weiterläuft.
    set state=case when v_job.snapshot ? 'relistExternalId' then 'failed' else 'cancelled' end,
      error_code='publish_released_after_review', lease_expires_at=null, claim_token=null, cloud_worker_id=null, cloud_worker_epoch=null
    where id=v_job.id;
end;
$$;
revoke all on function public.marketplace_release_uncertain_listing_draft(uuid,text,bigint,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_release_uncertain_listing_draft(uuid,text,bigint,text,bigint) to authenticated;
