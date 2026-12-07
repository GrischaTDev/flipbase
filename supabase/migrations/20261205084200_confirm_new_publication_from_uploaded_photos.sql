-- Fotobeleg auch bei einer regulären Cloud-Neuveröffentlichung akzeptieren.

create or replace function public.marketplace_request_relisting_import(p_job public.marketplace_listing_jobs)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_job.state not in ('confirmed','outcome_unknown') or (p_job.external_id is null and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false))
    or (p_job.provider_result ? 'uploadedPhotoFolders' and p_job.error_code is distinct from 'provider_unconfirmed_save_response')
    or (p_job.state='outcome_unknown' and (p_job.provider_result->>'externalId' is distinct from p_job.external_id
      or p_job.provider_result->>'externalAccountId' is distinct from p_job.external_account_id))
    or p_job.action<>'publish' or p_job.execution_mode<>'cloud'
    or (not (p_job.snapshot ? 'relistExternalId') and p_job.state='outcome_unknown' and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false) and coalesce(p_job.error_code,'') not in (
      'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
      'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
    or ((p_job.snapshot ? 'relistExternalId') and (not public.marketplace_relisting_job_is_latest(p_job) or p_job.relist_imported_at is not null))
    or not public.marketplace_workspace_authorization_valid(p_job.workspace_id,p_job.requested_by)
    or not exists(select 1 from public.marketplace_connections where id=p_job.connection_id and workspace_id=p_job.workspace_id
      and external_account_id=p_job.external_account_id and execution_mode='cloud' and status='connected') then return; end if;
  if p_job.state='confirmed' and not (p_job.snapshot ? 'relistExternalId')
    and exists(select 1 from public.marketplace_account_entries entry
      where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id
        and entry.observed_at>=p_job.started_at
        and entry.body->>'publicationState' in ('active','reserved','hidden','ended')) then return; end if;
  if exists(select 1 from public.marketplace_operations where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id
    and created_at>=p_job.finished_at and (state in ('queued','running') or finished_at>clock_timestamp()-interval '1 minute')) then return; end if;
  insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,created_at)
    values(p_job.workspace_id,p_job.connection_id,p_job.requested_by,'manual_read',1,clock_timestamp())
    on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
end;
$$;

create or replace function public.marketplace_listing_finish_job(p_job public.marketplace_listing_jobs,p_result jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_outcome text; v_external_id text; v_provider_state text; v_verified_at timestamptz; v_error text; v_job public.marketplace_listing_jobs; v_result jsonb:=p_result;
begin
  if p_result is null or jsonb_typeof(p_result)<>'object' then raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
  v_outcome:=p_result->>'outcome';
  if v_outcome='confirmed' then
    if (select count(*) from jsonb_object_keys(p_result))<>6 or p_result->>'action' is distinct from p_job.action or p_result->>'externalAccountId' is distinct from p_job.external_account_id or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string'
      or jsonb_typeof(p_result->'externalId') is distinct from 'string' or coalesce(p_result->>'externalId','') !~ '^[1-9][0-9]{0,31}$'
      or (p_job.action='vinted_draft' and p_result->>'providerState' is distinct from 'draft')
      or (p_job.action='publish' and coalesce(p_result->>'providerState','') not in ('active','processing'))
      or coalesce(p_result->>'verifiedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' then raise exception 'Ungültige Anbieterbestätigung.' using errcode='22023'; end if;
    begin v_verified_at:=(p_result->>'verifiedAt')::timestamptz; exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Bestätigungszeit.' using errcode='22023'; end;
    if to_char(v_verified_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') is distinct from p_result->>'verifiedAt'
      or v_verified_at>clock_timestamp()+interval '5 minutes' or (p_job.started_at is not null and v_verified_at<p_job.started_at-interval '5 minutes') then raise exception 'Bestätigungszeit gehört nicht zum Versuch.' using errcode='22023'; end if;
    v_external_id:=p_result->>'externalId'; v_provider_state:=p_result->>'providerState';
  elsif v_outcome in ('failed','outcome_unknown') then
    if (select count(*) from jsonb_object_keys(p_result)) not in (2,4) or jsonb_typeof(p_result->'errorCode') is distinct from 'string' or coalesce(p_result->>'errorCode','') !~ '^[a-z_]{1,80}$' then raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
    v_error:=p_result->>'errorCode';
    if p_result ? 'uploadedPhotoFolders' then
      if (select count(*) from jsonb_object_keys(p_result))<>4 or v_outcome<>'outcome_unknown' or v_error<>'provider_unconfirmed_save_response'
        or p_job.execution_mode<>'cloud' or p_job.action<>'publish' or p_job.state not in ('writing','outcome_unknown') or p_job.started_at is null
        or p_job.external_id is not null
        or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string' or p_result->>'externalAccountId' is distinct from p_job.external_account_id
        or ((p_job.snapshot ? 'relistExternalId') and (p_job.relist_publish_at is null
          or not exists(select 1 from public.marketplace_listing_drafts draft where draft.id=p_job.draft_id and draft.workspace_id=p_job.workspace_id
            and draft.connection_id=p_job.connection_id and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=p_job.external_account_id)))
        or jsonb_typeof(p_result->'uploadedPhotoFolders') is distinct from 'array' then raise exception 'Ungültiger Inserat-Fotobeleg.' using errcode='22023'; end if;
      if jsonb_array_length(p_result->'uploadedPhotoFolders') not between 1 and 20
        or jsonb_array_length(p_result->'uploadedPhotoFolders') is distinct from jsonb_array_length(p_job.snapshot->'images')
        or exists(select 1 from jsonb_array_elements(p_result->'uploadedPhotoFolders') folder
          where jsonb_typeof(folder)<>'string' or (folder #>> '{}') !~ '^[A-Za-z0-9_-]{33}$')
        or (select count(distinct folder) from jsonb_array_elements(p_result->'uploadedPhotoFolders') folder)<>jsonb_array_length(p_result->'uploadedPhotoFolders')
        then raise exception 'Ungültige Relist-Fotofolge.' using errcode='22023'; end if;
    elsif (select count(*) from jsonb_object_keys(p_result))=4 then
      if v_outcome<>'outcome_unknown' or p_job.action<>'publish' or p_job.started_at is null or p_job.state not in ('writing','outcome_unknown')
        or jsonb_typeof(p_result->'externalId') is distinct from 'string' or coalesce(p_result->>'externalId','') !~ '^[1-9][0-9]{0,31}$'
        or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string' or p_result->>'externalAccountId' is distinct from p_job.external_account_id
        then raise exception 'Ungültiger Erstellungsbeleg.' using errcode='22023'; end if;
      v_external_id:=p_result->>'externalId';
    elsif v_outcome='outcome_unknown' and p_job.external_id is not null then
      v_external_id:=p_job.external_id;
      v_result:=p_result||jsonb_build_object('externalId',v_external_id,'externalAccountId',p_job.external_account_id);
    end if;
  else raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
  if v_external_id=p_job.snapshot->>'relistExternalId' then raise exception 'Das neue Inserat verwendet die alte Anbieterkennung.' using errcode='22023'; end if;
  if p_job.external_id is not null and v_external_id is distinct from p_job.external_id then raise exception 'Erstellungsbeleg darf nicht ersetzt werden.' using errcode='23505'; end if;
  if p_job.provider_result ? 'uploadedPhotoFolders' and v_outcome<>'confirmed' and p_job.provider_result<>v_result then
    raise exception 'Relist-Fotobeleg darf nicht ersetzt werden.' using errcode='23505';
  end if;
  if p_job.provider_result=v_result then return public.marketplace_listing_job_document(p_job); end if;
  if p_job.state='cancelled' and v_outcome='failed' and p_job.started_at is null then return public.marketplace_listing_job_document(p_job); end if;
  if p_job.state in ('confirmed','failed','cancelled') then raise exception 'Inseratergebnis bereits erfasst.' using errcode='23505'; end if;
  if v_outcome='confirmed' and (p_job.started_at is null or p_job.state not in ('writing','outcome_unknown')) then raise exception 'Inseratversuch wurde nicht begonnen.' using errcode='42501'; end if;
  if v_outcome<>'confirmed' and p_job.state not in ('claimed','writing','outcome_unknown') then raise exception 'Inseratversuch ungültig.' using errcode='42501'; end if;
  update public.marketplace_listing_jobs set state=v_outcome,external_id=v_external_id,provider_state=v_provider_state,verified_at=v_verified_at,error_code=v_error,
    provider_result=v_result,finished_at=clock_timestamp(),lease_expires_at=null where id=p_job.id returning * into v_job;
  if v_external_id is not null and v_job.snapshot ? 'relistExternalId' then
    perform public.marketplace_relink_relisting_entry(v_job);
    select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
  end if;
  if v_outcome='confirmed' and v_job.action='publish' then perform public.marketplace_remember_listing_photo_source(v_job,v_external_id); end if;
  if v_external_id is not null or v_result ? 'uploadedPhotoFolders' then perform public.marketplace_request_relisting_import(v_job); end if;
  return public.marketplace_listing_job_document(v_job);
end;
$$;

create or replace function public.marketplace_confirm_imported_relist_photos()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  v_job public.marketplace_listing_jobs;
  v_candidates uuid[];
  v_entry public.marketplace_account_entries;
begin
  if new.observed_at>clock_timestamp()+interval '5 minutes' then return new; end if;
  for v_job in
    select job.* from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id
      and account.external_account_id=job.external_account_id and account.marketplace='vinted' and account.execution_mode='cloud' and account.status='connected'
    where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.state='outcome_unknown'
      and job.execution_mode='cloud' and job.action='publish' and job.external_id is null and job.finished_at<new.observed_at
      and job.error_code='provider_unconfirmed_save_response' and job.provider_result ? 'uploadedPhotoFolders'
      and job.provider_result->>'externalAccountId'=job.external_account_id
      and (not (job.snapshot ? 'relistExternalId') or (public.marketplace_relisting_job_is_latest(job)
        and exists(select 1 from public.marketplace_listing_drafts draft where draft.id=job.draft_id and draft.workspace_id=job.workspace_id
          and draft.connection_id=job.connection_id and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=job.external_account_id)))
      and public.marketplace_workspace_authorization_valid(job.workspace_id,job.requested_by)
    for update of job
  loop
    select array_agg(candidate.id) into v_candidates from (
      select entry.id from public.marketplace_account_entries entry
      where entry.workspace_id=new.workspace_id and entry.connection_id=new.connection_id and entry.kind='publication'
        and entry.observed_at=new.observed_at and entry.external_id is distinct from (v_job.snapshot->>'relistExternalId')
        and entry.external_id ~ '^[1-9][0-9]{0,31}$'
        and (select jsonb_agg(substring(photo.url from
          '^https://images[1-9][0-9]*\.vinted\.net/tc?/([A-Za-z0-9_-]{33})/(?:f[1-9][0-9]{0,4}|[1-9][0-9]{0,4}x[1-9][0-9]{0,4})/(?:[0-9]{1,20}\.(?:webp|jpg|png)|[a-f0-9]{8}\.jpeg)(?:\?s=[0-9a-fA-F]{40,128})?$') order by photo.position)
          from jsonb_array_elements_text(case when jsonb_typeof(entry.body->'imageUrls')='array' then entry.body->'imageUrls' else '[]'::jsonb end)
            with ordinality photo(url,position))=v_job.provider_result->'uploadedPhotoFolders'
      limit 2
    ) candidate;
    if cardinality(v_candidates)>1 then
      -- Auch wenn eine der beiden Karten später verschwindet, bleibt die Zuordnung mehrdeutig.
      update public.marketplace_listing_jobs set error_code='provider_ambiguous_relist_photos' where id=v_job.id;
      continue;
    end if;
    if v_candidates is null then continue; end if;
    select * into strict v_entry from public.marketplace_account_entries where id=v_candidates[1] for update;
    if v_entry.body->>'publicationState' is distinct from 'active'
      or not exists(select 1 from public.marketplace_listing_statistic_items item where item.workspace_id=v_job.workspace_id
        and item.connection_id=v_job.connection_id and item.external_id=v_entry.external_id and item.first_seen_at>=v_job.started_at)
      or v_entry.body->>'title' is distinct from v_job.snapshot#>>'{content,title}'
      or v_entry.body->>'textState' is distinct from 'loaded' or v_entry.body->>'text' is distinct from v_job.snapshot#>>'{content,description}'
      or v_entry.body->'price' is distinct from to_jsonb((v_job.snapshot#>>'{content,priceCents}')::numeric/100)
      or v_entry.body->>'currency' is distinct from v_job.snapshot#>>'{content,currency}'
      or (nullif(v_job.snapshot#>>'{content,brandLabel}','') is not null and v_entry.body->>'brand' is distinct from v_job.snapshot#>>'{content,brandLabel}')
      -- Die Kleiderschrankkarte zeigt oft mehrere Ländergrößen (z. B. L / 40 / 12).
      -- Ist die gespeicherte Auswahl lesbar, entscheidet die Anbieter-ID statt dieses Anzeigetexts.
      or (case when jsonb_typeof(v_job.snapshot#>'{content,sizeId}')='number'
          and jsonb_typeof(v_entry.body#>'{listingContent,sizeId}')='number'
        then v_entry.body#>'{listingContent,sizeId}' is distinct from v_job.snapshot#>'{content,sizeId}'
        else nullif(v_job.snapshot#>>'{content,sizeLabel}','') is not null and v_entry.body->>'size' is distinct from v_job.snapshot#>>'{content,sizeLabel}' end)
      or exists(select 1 from public.marketplace_listing_jobs other where other.id<>v_job.id and other.workspace_id=v_job.workspace_id
        and other.connection_id=v_job.connection_id and (other.external_id=v_entry.external_id or other.relist_entry_id=v_entry.id
          or other.provider_result->'uploadedPhotoFolders'=v_job.provider_result->'uploadedPhotoFolders'))
      or exists(select 1 from public.marketplace_account_entries child where child.parent_id=v_entry.id) then continue; end if;
    perform public.marketplace_listing_finish_job(v_job,jsonb_build_object('outcome','confirmed','action','publish','externalId',v_entry.external_id,
      'externalAccountId',v_job.external_account_id,'providerState','active','verifiedAt',to_char(new.observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    if v_job.snapshot ? 'relistExternalId' then
      update public.marketplace_listing_jobs set relist_imported_at=new.observed_at where id=v_job.id;
    end if;
  end loop;
  return new;
end;
$$;

create or replace function public.marketplace_listing_job_document(p_job public.marketplace_listing_jobs)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',p_job.id::text,'workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'draftId',p_job.draft_id::text,
    'draftRevision',p_job.draft_revision,'executionMode',p_job.execution_mode,'externalAccountId',p_job.external_account_id,'action',p_job.action,
    'state',p_job.state,'version',p_job.version,'scheduledAt',coalesce(p_job.relist_publish_at,p_job.scheduled_at),'timeZone',case when coalesce(p_job.relist_publish_at,p_job.scheduled_at) is not null then coalesce(p_job.time_zone,'Europe/Berlin') else null end,'latePolicy',p_job.late_policy,
    'errorCode',p_job.error_code,'externalId',p_job.external_id,'providerState',p_job.provider_state,'verifiedAt',p_job.verified_at,'createdAt',p_job.created_at,'updatedAt',p_job.updated_at,'replacesJobId',p_job.replaces_job_id::text,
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
$$;
