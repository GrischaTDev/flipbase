-- Bewusstes Verwerfen eines bereits beendeten, ungeklärten Flipbase-Entwurfs.
-- Keine Aktion auf Vinted: eine dort vorhandene Anzeige bleibt unverändert.
create or replace function public.marketplace_discard_uncertain_listing_draft(
  p_workspace_id uuid, p_id text, p_expected_revision bigint, p_job_id text, p_expected_job_version bigint
)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  v_draft public.marketplace_listing_drafts;
  v_job public.marketplace_listing_jobs;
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
    or v_job.state<>'outcome_unknown' or v_job.action<>'publish' or v_job.snapshot ? 'relistExternalId'
    or v_job.finished_at is null or coalesce(v_job.lease_expires_at>clock_timestamp(),false)
    or coalesce((public.marketplace_listing_job_document(v_job)->>'confirmationPending')::boolean,false)
    or exists(select 1 from public.marketplace_listing_jobs other
      where other.workspace_id=p_workspace_id and other.draft_id=v_draft.id and other.id<>v_job.id
        and (other.state in ('queued','paused','claimed','writing','outcome_unknown','confirmed')
          or (other.action='publish' and other.id>v_job.id))) then
    raise exception 'Entwurf oder Auftragsstatus haben sich geändert. Aktualisiere die Übersicht.' using errcode='40001';
  end if;
  update public.marketplace_listing_jobs
    set state='cancelled', error_code='draft_discarded_after_unconfirmed_publish'
    where id=v_job.id;
  perform public.marketplace_delete_listing_draft(p_workspace_id,p_id,p_expected_revision);
end;
$$;
revoke all on function public.marketplace_discard_uncertain_listing_draft(uuid,text,bigint,text,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_discard_uncertain_listing_draft(uuid,text,bigint,text,bigint) to authenticated;
