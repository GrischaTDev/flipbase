-- Nachbestätigung für Aufträge mit bekannter Vinted-Artikelnummer nach unsicherer Sofortprüfung
-- (provider_unconfirmed_saved_item_check): Kontoabgleich und manuelle Zuordnung schließen sie ab,
-- sobald das Inserat aktiv oder in Prüfung mit passendem Titel, Preis, Währung und Text vorliegt.
-- Betroffen: marketplace_listing_job_document, marketplace_request_relisting_import,
-- marketplace_import_new_publication_after_sync, marketplace_accept_relisting_import,
-- marketplace_reconcile_existing_publication sowie bereits betroffene hängende Aufträge.

create or replace function public.marketplace_listing_job_document(p_job public.marketplace_listing_jobs)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_cover jsonb;
begin
  -- Der Auftrag bleibt als Nachweis unverändert. Sein damaliges Titelbild kann
  -- aber durch einen inzwischen bestätigten Zuschnitt bereits ersetzt sein.
  if p_job.state='confirmed' and p_job.action='publish' then
    select coalesce(s.current_images,s.images)->0 into v_cover
    from public.marketplace_listing_photo_sources s where s.workspace_id=p_job.workspace_id
      and s.draft_id=p_job.draft_id and s.connection_id=p_job.connection_id
      and s.external_account_id=p_job.external_account_id and s.external_id=p_job.external_id;
  end if;
  v_cover:=coalesce(v_cover,p_job.snapshot#>'{images,0}');
  return jsonb_build_object('id',p_job.id::text,'workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'draftId',p_job.draft_id::text,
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
    'coverStoragePath',v_cover->>'storagePath',
    'coverCrop',p_job.snapshot->'photoOptions'->'crops'->(v_cover->>'id'),
    'confirmationPending',case when p_job.state='outcome_unknown' and p_job.action='publish' and p_job.execution_mode='cloud'
      and p_job.provider_result->>'externalAccountId'=p_job.external_account_id
      and (not (p_job.snapshot ? 'relistExternalId') or (p_job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(p_job)))
      and ((p_job.external_id is not null and p_job.external_id is distinct from p_job.snapshot->>'relistExternalId'
        and p_job.external_id=p_job.provider_result->>'externalId' and p_job.error_code in (
          'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
          'provider_unconfirmed_saved_item_check',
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
end;
$$;
revoke all on function public.marketplace_listing_job_document(public.marketplace_listing_jobs) from public,anon,authenticated;

create or replace function public.marketplace_request_relisting_import (p_job public.marketplace_listing_jobs) returns void language plpgsql set search_path to '' as $function$
declare v_owner uuid:=public.marketplace_account_owner(p_job.workspace_id);
begin
  if p_job.state not in ('confirmed','outcome_unknown') or (p_job.external_id is null and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false))
    or (p_job.provider_result ? 'uploadedPhotoFolders' and p_job.error_code is distinct from 'provider_unconfirmed_save_response')
    or (p_job.state='outcome_unknown' and (p_job.provider_result->>'externalId' is distinct from p_job.external_id
      or p_job.provider_result->>'externalAccountId' is distinct from p_job.external_account_id))
    or p_job.action<>'publish' or p_job.execution_mode<>'cloud'
    or (not (p_job.snapshot ? 'relistExternalId') and p_job.state='outcome_unknown' and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false) and coalesce(p_job.error_code,'') not in (
      'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
      'provider_unconfirmed_saved_item_check',
      'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
    or ((p_job.snapshot ? 'relistExternalId') and (not public.marketplace_relisting_job_is_latest(p_job) or p_job.relist_imported_at is not null))
    or not exists(select 1 from public.marketplace_connections where id=p_job.connection_id and workspace_id=p_job.workspace_id
      and external_account_id=p_job.external_account_id and execution_mode='cloud' and status='connected') then return; end if;
  if p_job.state='confirmed' and not (p_job.snapshot ? 'relistExternalId')
    and exists(select 1 from public.marketplace_account_entries entry
      where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id
        and entry.observed_at>=p_job.started_at
        and entry.body->>'publicationState' in ('active','reserved','hidden','processing','ended')) then return; end if;
  if exists(select 1 from public.marketplace_operations where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id
    and created_at>=p_job.finished_at and (state in ('queued','running') or finished_at>clock_timestamp()-interval '1 minute')) then return; end if;
  -- Ohne gültige Berechtigung des Inhabers entsteht kein Auftrag, den der Worker nie übernehmen dürfte.
  if v_owner is null or not public.marketplace_sync_authorization_valid(p_job.workspace_id,v_owner) then return; end if;
  insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,created_at)
    values(p_job.workspace_id,p_job.connection_id,v_owner,'manual_read',1,clock_timestamp())
    on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
end;
$function$;
revoke all on function public.marketplace_request_relisting_import(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_request_relisting_import(public.marketplace_listing_jobs) to service_role;

create or replace function public.marketplace_import_new_publication_after_sync()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  if new.state='failed' and (
    coalesce(new.error_code,'') not in ('publications','conversations','messages','sales','persist','transaction','parse','interrupted')
    or exists(select 1 from jsonb_each(coalesce(new.source_results,'{}')) source
      where source.value->>'failure' in ('unauthorized','forbidden','rate_limited','challenge'))
  ) then return new; end if;
  for v_job in select job.* from public.marketplace_listing_jobs job
    where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id
      and job.action='publish' and job.execution_mode='cloud' and job.finished_at>coalesce(new.started_at,new.created_at)
      and ((job.state='confirmed' and job.external_id is not null and not (job.snapshot ? 'relistExternalId'))
        or (job.state='outcome_unknown' and job.error_code='provider_unconfirmed_save_response' and job.provider_result ? 'uploadedPhotoFolders')
        or (job.state='outcome_unknown' and job.external_id is not null and job.error_code='provider_unconfirmed_saved_item_check'))
    order by job.finished_at desc
  loop
    perform public.marketplace_request_relisting_import(v_job);
    if exists(select 1 from public.marketplace_operations operation
      where operation.workspace_id=v_job.workspace_id and operation.connection_id=v_job.connection_id
        and operation.state in ('queued','running')) then exit; end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.marketplace_import_new_publication_after_sync() from public,anon,authenticated;
grant execute on function public.marketplace_import_new_publication_after_sync() to service_role;

create or replace function public.marketplace_accept_relisting_import(p_workspace_id uuid,p_connection_id uuid,p_external_id text,p_observed_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs; v_entry public.marketplace_account_entries; v_entry_id uuid;
begin
  perform public.marketplace_accept_imported_listing_price(p_workspace_id,p_connection_id,p_external_id,p_observed_at);
  select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id
    and kind='publication' and external_id=p_external_id and observed_at=p_observed_at;
  if not found or p_observed_at>clock_timestamp()+interval '5 minutes' then return; end if;
  for v_job in select job.* from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id and account.external_account_id=job.external_account_id
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_id=p_external_id
      and p_observed_at>job.finished_at
      and (
        (job.state='confirmed' and job.snapshot ? 'relistExternalId' and job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(job))
        or (job.state='outcome_unknown' and job.action='publish' and (not (job.snapshot ? 'relistExternalId') or public.marketplace_relisting_job_is_latest(job)))
      ) for update of job loop
    if v_job.state='outcome_unknown' then
      if v_job.provider_result->>'externalId' is distinct from p_external_id
        or v_job.provider_result->>'externalAccountId' is distinct from v_job.external_account_id
        or ((v_job.snapshot ? 'relistExternalId') and not exists(select 1 from public.marketplace_listing_drafts draft where draft.id=v_job.draft_id and draft.workspace_id=v_job.workspace_id
          and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=v_job.external_account_id)) then continue; end if;
      -- Die neue Kennung stammt aus der echten Erstellungsantwort, der Aktivbeleg aus dem eigenen Konto.
      -- Bei unsicherem Direktabgleich (saved_item_check) zählen zusätzlich Titel, Preis, Währung
      -- und (sobald geladen) Beschreibung. Inhalts- oder Fotowidersprüche bleiben weiter ungeklärt.
      if v_entry.body->>'publicationState' in ('active','processing') and (
        v_job.error_code in (
          'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
          'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence')
        or (v_job.error_code='provider_unconfirmed_saved_item_check'
          and v_entry.body->>'title'=v_job.snapshot#>>'{content,title}'
          and v_entry.body->'price'=to_jsonb((v_job.snapshot#>>'{content,priceCents}')::numeric/100)
          and v_entry.body->>'currency'=v_job.snapshot#>>'{content,currency}'
          and (v_entry.body->>'textState' is distinct from 'loaded'
            or v_entry.body->>'text'=v_job.snapshot#>>'{content,description}'))
      ) then
        perform public.marketplace_listing_finish_job(v_job,jsonb_build_object('outcome','confirmed','action','publish','externalId',p_external_id,
          'externalAccountId',v_job.external_account_id,'providerState',v_entry.body->>'publicationState','verifiedAt',
          to_char(coalesce(case when v_job.relist_imported_at is not null and v_job.relist_imported_at>=v_job.started_at then least(v_job.relist_imported_at,p_observed_at) end,p_observed_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
        select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
      end if;
    end if;
    if v_job.snapshot ? 'relistExternalId' and v_job.relist_imported_at is null then
      v_entry_id:=public.marketplace_relink_relisting_entry(v_job);
      if v_entry_id is not null and (v_job.state='confirmed' or v_entry.body->>'publicationState' in ('active','processing')) then
        update public.marketplace_listing_jobs set relist_imported_at=p_observed_at where id=v_job.id;
      end if;
    end if;
  end loop;
  perform public.marketplace_settle_published_listing_job(p_workspace_id,p_connection_id,p_external_id);
end;
$$;
revoke all on function public.marketplace_accept_relisting_import(uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_accept_relisting_import(uuid,uuid,text,timestamptz) to service_role;

create or replace function public.marketplace_reconcile_existing_publication(
  p_workspace_id uuid, p_job_id text, p_expected_version bigint, p_external_id text default null
)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_job public.marketplace_listing_jobs;
  v_candidates uuid[];
  v_entry public.marketplace_account_entries;
  v_content jsonb;
  v_observed timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
  if coalesce(p_job_id,'') !~ '^[1-9][0-9]{0,17}$' or p_expected_version is null
    or (p_external_id is not null and p_external_id !~ '^[1-9][0-9]{0,31}$') then
    raise exception 'Ungültige Artikelzuordnung.' using errcode='22023';
  end if;
  select job.* into v_job
    from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id
      and account.marketplace='vinted' and account.execution_mode='cloud' and account.status='connected'
      and account.external_account_id=job.external_account_id
    where job.workspace_id=p_workspace_id and job.id=p_job_id::bigint
    for update of account,job;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  if v_job.version<>p_expected_version or v_job.execution_mode<>'cloud' or v_job.action<>'publish'
    or v_job.state<>'outcome_unknown'
    or coalesce(v_job.error_code,'') not in ('provider_unconfirmed_save_response','provider_unconfirmed_saved_item_check')
    or (v_job.external_id is not null and (
      v_job.error_code is distinct from 'provider_unconfirmed_saved_item_check'
      or v_job.external_id=v_job.snapshot->>'relistExternalId'
      or v_job.provider_result->>'externalId' is distinct from v_job.external_id
      or v_job.provider_result->>'externalAccountId' is distinct from v_job.external_account_id))
    or v_job.started_at is null or v_job.finished_at is null
    or coalesce(v_job.provider_result ? 'uploadedPhotoFolders',false)
    -- Ohne belegte Löschung kann ein gleiches Inserat noch das Original sein.
    or (v_job.snapshot ? 'relistExternalId' and not exists(select 1 from public.marketplace_listing_drafts draft
      where draft.id=v_job.draft_id and draft.relist_deleted_at is not null)) then
    return jsonb_build_object('status','unavailable');
  end if;
  v_content:=v_job.snapshot->'content';
  select array_agg(candidate.id) into v_candidates from (
    select entry.id from public.marketplace_account_entries entry
    join public.marketplace_listing_statistic_items item on item.workspace_id=entry.workspace_id
      and item.connection_id=entry.connection_id and item.external_id=entry.external_id
    where entry.workspace_id=p_workspace_id and entry.connection_id=v_job.connection_id
      and entry.kind='publication' and entry.external_id ~ '^[1-9][0-9]{0,31}$'
      and (v_job.external_id is null or entry.external_id=v_job.external_id)
      and entry.body->>'publicationState' in ('active','processing')
      and entry.observed_at between greatest(v_job.finished_at,clock_timestamp()-interval '1 day') and clock_timestamp()+interval '5 minutes'
      and item.first_seen_at between v_job.started_at and v_job.finished_at+interval '30 minutes'
      and entry.body->>'title'=v_content->>'title' and entry.body->>'textState'='loaded'
      and entry.body->>'text'=v_content->>'description'
      and entry.body->'price'=to_jsonb((v_content->>'priceCents')::numeric/100)
      and entry.body->>'currency'=v_content->>'currency'
      -- Vinted liefert die Detailangaben erst nach der Kleiderschrankkarte und nicht für jeden Artikel.
      -- Vorhandene IDs entscheiden; ohne sie gelten die auf der Karte angezeigte Marke und Größe.
      and coalesce(entry.body#>'{listingContent,categoryId}'=v_content->'categoryId',true)
      and case when v_content->>'brandId' is null then true
        when jsonb_typeof(entry.body#>'{listingContent,brandId}')='number' then entry.body#>'{listingContent,brandId}'=v_content->'brandId'
        else coalesce(entry.body->>'brand'=v_content->>'brandLabel',false) end
      and case when v_content->>'sizeId' is null then true
        when jsonb_typeof(entry.body#>'{listingContent,sizeId}')='number' then entry.body#>'{listingContent,sizeId}'=v_content->'sizeId'
        else coalesce(v_content->>'sizeLabel'=entry.body->>'size'
          or v_content->>'sizeLabel'=any(regexp_split_to_array(entry.body->>'size','\s*/\s*')),false) end
      and case when jsonb_typeof(entry.body->'imageUrls')='array'
        then jsonb_array_length(entry.body->'imageUrls')=jsonb_array_length(v_job.snapshot->'images') else false end
      and not exists(select 1 from public.marketplace_listing_jobs other
        where other.workspace_id=p_workspace_id and other.connection_id=v_job.connection_id and other.id<>v_job.id
        and (other.external_id=entry.external_id or other.snapshot->>'relistExternalId'=entry.external_id
          or other.relist_entry_id=entry.id
          or (other.state in ('writing','outcome_unknown') and other.action='publish'
            and other.started_at between v_job.started_at-interval '30 minutes' and v_job.finished_at+interval '30 minutes'
            and other.snapshot->'content'=v_content)))
    limit 2
  ) candidate;
  if cardinality(v_candidates) is distinct from 1 then return jsonb_build_object('status','unavailable'); end if;
  select * into strict v_entry from public.marketplace_account_entries where id=v_candidates[1] for update;
  if p_external_id is null then
    return jsonb_build_object('status','candidate','title',v_entry.body->>'title','externalId',v_entry.external_id);
  end if;
  if p_external_id is distinct from v_entry.external_id then return jsonb_build_object('status','unavailable'); end if;
  v_observed:=coalesce(case when v_job.relist_imported_at is not null and v_job.relist_imported_at>=v_job.started_at then least(v_job.relist_imported_at,v_entry.observed_at) end,v_entry.observed_at);
  perform public.marketplace_listing_finish_job(v_job,jsonb_build_object(
    'outcome','confirmed','action','publish','externalId',v_entry.external_id,'externalAccountId',v_job.external_account_id,
    'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(v_observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  if v_job.snapshot ? 'relistExternalId' and v_job.relist_imported_at is null then
    update public.marketplace_listing_jobs set relist_imported_at=v_observed where id=v_job.id;
  end if;
  select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
  return jsonb_build_object('status','confirmed','job',public.marketplace_listing_job_document(v_job));
end;
$$;
revoke all on function public.marketplace_reconcile_existing_publication(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.marketplace_reconcile_existing_publication(uuid,text,bigint,text) to authenticated;

-- Bereits importierte, eindeutig passende Aufträge mit bekannter Artikelnummer nachbestätigen.
do $$
declare
  v_row record;
begin
  for v_row in
    select job.workspace_id, job.connection_id, job.external_id, entry.observed_at
    from public.marketplace_listing_jobs job
    join public.marketplace_account_entries entry
      on entry.workspace_id=job.workspace_id
      and entry.connection_id=job.connection_id
      and entry.kind='publication'
      and entry.external_id=job.external_id
    where job.state='outcome_unknown'
      and job.action='publish'
      and job.execution_mode='cloud'
      and job.error_code='provider_unconfirmed_saved_item_check'
      and job.external_id is not null
      and job.finished_at is not null
      and entry.observed_at>job.finished_at
      and entry.body->>'publicationState' in ('active','processing')
  loop
    perform public.marketplace_accept_relisting_import(
      v_row.workspace_id, v_row.connection_id, v_row.external_id, v_row.observed_at
    );
  end loop;
end;
$$;
