-- Neue Vinted-Inserate sofort im Kleiderschrank bestätigen.
-- * marketplace_listing_finish_job nimmt optional das bestätigte erste Vinted-Foto (imageUrl) an und legt
--   für ein bestätigtes neues Cloud-Inserat über marketplace_create_confirmed_listing_entry sofort den
--   Eintrag in marketplace_account_entries an (nur dieses Konto, diese Anbieterkennung, ohne Überschreiben).
--   Realtime-Ereignis listing_entry_confirmed auf dem Kontokanal; Abgleichzeit und Vollständigkeit bleiben unberührt.
-- * marketplace_relisting_import_allowed schützt diese Karte 15 Minuten vor der Bestandsbereinigung, falls
--   Vinteds Inseratliste das neue Inserat verzögert zeigt.
-- * Meldet Vinted noch "processing", plant marketplace_schedule_listing_state_read eine lesende Statusprüfung
--   genau dieses Eintrags als Kontoaktion listing_state_read (nach 1, 3, 10 Minuten, höchstens drei Versuche).
--   marketplace_account_action_finish übernimmt über marketplace_apply_listing_state_read nur einen belegten
--   Aktivstatus. Betroffen: marketplace_account_actions.kind (neuer Wert listing_state_read).

alter table public.marketplace_account_actions drop constraint marketplace_account_actions_kind_check;
alter table public.marketplace_account_actions add constraint marketplace_account_actions_kind_check check (kind in ('profile_details_read','profile_details_save','profile_cities_read','profile_edit_read','profile_edit_save','listing_category_read','listing_content_read','listing_content_save','listing_edit_read','listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request','outcome_reconcile','cloud_setup_open','cloud_session_open','listing_state_read'));

create or replace function public.marketplace_relisting_import_allowed(p_workspace_id uuid,p_connection_id uuid,p_external_id text,p_pruning boolean default false)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
  return not exists(
    select 1 from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id
      and account.marketplace='vinted' and account.external_account_id=job.external_account_id
    join public.marketplace_listing_drafts draft on draft.workspace_id=job.workspace_id and draft.id=job.draft_id
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.snapshot ? 'relistExternalId'
      and ((job.snapshot->>'relistExternalId'=p_external_id and (job.state='confirmed' or (
        (job.state in ('queued','paused','claimed','writing','outcome_unknown','failed') or (job.state='cancelled' and draft.relist_deleted_at is not null))
        and public.marketplace_relisting_job_is_latest(job))))
        or (p_pruning and job.state in ('confirmed','outcome_unknown') and job.external_id=p_external_id and job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(job)))
  ) and not (p_pruning and exists(
    -- Vinteds Inseratliste kann ein frisch bestätigtes neues Inserat verzögert zeigen. Die sofort angelegte
    -- Karte bleibt deshalb 15 Minuten nach der Bestätigung erhalten, statt kurz zu verschwinden.
    select 1 from public.marketplace_listing_jobs job
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_id=p_external_id
      and job.state='confirmed' and job.action='publish' and job.execution_mode='cloud' and not (job.snapshot ? 'relistExternalId')
      and job.finished_at>clock_timestamp()-interval '15 minutes'
  ));
end;
$$;
revoke all on function public.marketplace_relisting_import_allowed(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_relisting_import_allowed(uuid,uuid,text,boolean) to service_role;

create or replace function public.marketplace_create_confirmed_listing_entry(p_job public.marketplace_listing_jobs)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v_entry_id uuid; v_image text:=p_job.provider_result->>'imageUrl';
begin
  if p_job.state<>'confirmed' or p_job.action<>'publish' or p_job.execution_mode<>'cloud' or p_job.snapshot ? 'relistExternalId'
    or p_job.connection_id is null or p_job.external_id is null or p_job.verified_at is null
    or coalesce(p_job.provider_state,'') not in ('active','processing') or coalesce(btrim(p_job.snapshot#>>'{content,title}'),'')=''
    or not exists(select 1 from public.marketplace_connections account where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
      and account.marketplace='vinted' and account.execution_mode='cloud' and account.external_account_id=p_job.external_account_id) then return null; end if;
  insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
    values(p_job.workspace_id,p_job.connection_id,'publication',p_job.external_id,jsonb_build_object(
      'title',p_job.snapshot->'content'->>'title','text',p_job.snapshot->'content'->>'description','textState','loaded',
      'price',(p_job.snapshot->'content'->>'priceCents')::numeric/100,'currency',p_job.snapshot->'content'->>'currency',
      'brand',p_job.snapshot->'content'->>'brandLabel','size',p_job.snapshot->'content'->>'sizeLabel',
      'publicationState',p_job.provider_state,'status',p_job.provider_state,
      'createdAt',null,'occurredAt',null,'publicationAge',null,
      'imageUrl',v_image,'imageUrls',case when v_image is null then '[]'::jsonb else jsonb_build_array(v_image) end,
      'metrics',jsonb_build_object('views',null,'favorites',null,'observedAt',null)),
      p_job.verified_at,p_job.verified_at)
    on conflict(workspace_id,connection_id,kind,external_id) do nothing returning id into v_entry_id;
  if v_entry_id is not null then
    perform realtime.send(jsonb_build_object('workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'externalId',p_job.external_id),
      'listing_entry_confirmed','workspace:' || p_job.workspace_id::text || ':marketplace_account:' || p_job.connection_id::text,true);
  end if;
  return v_entry_id;
end;
$$;
revoke all on function public.marketplace_create_confirmed_listing_entry(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_create_confirmed_listing_entry(public.marketplace_listing_jobs) to service_role;

create or replace function public.marketplace_schedule_listing_state_read(p_entry_id uuid,p_requested_by uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries; v_connection public.marketplace_connections; v_profile text; v_attempts integer;
  v_payload jsonb;
begin
  select * into v_entry from public.marketplace_account_entries where id=p_entry_id and kind='publication';
  if not found or v_entry.body->>'publicationState' is distinct from 'processing' or v_entry.external_id !~ '^[1-9][0-9]{0,31}$' then return; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=v_entry.workspace_id and id=v_entry.connection_id
    and marketplace='vinted' and execution_mode='cloud' and status='connected' and not account_banned;
  if not found or v_connection.external_account_id is null then return; end if;
  select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=v_entry.workspace_id and connection_id=v_entry.connection_id;
  if v_profile is null then return; end if;
  if exists(select 1 from public.marketplace_account_actions where entry_id=v_entry.id and kind='listing_state_read' and state in ('queued','running')) then return; end if;
  select count(*) into v_attempts from public.marketplace_account_actions where entry_id=v_entry.id and kind='listing_state_read'
    and created_at>clock_timestamp()-interval '1 hour';
  if v_attempts>=3 then return; end if;
  v_payload:=jsonb_build_object('entryId',v_entry.id);
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,
      entry_id,entry_kind,external_id,title,is_write,not_before)
    values(v_entry.workspace_id,v_entry.connection_id,p_requested_by,gen_random_uuid(),
      encode(pg_catalog.sha256(convert_to(jsonb_build_array('listing_state_read',v_payload)::text,'utf8')),'hex'),
      'listing_state_read',v_payload,v_connection.external_account_id,v_profile,v_entry.id,'publication',v_entry.external_id,left(v_entry.body->>'title',500),false,
      clock_timestamp()+case v_attempts when 0 then interval '1 minute' when 1 then interval '3 minutes' else interval '10 minutes' end);
end;
$$;
revoke all on function public.marketplace_schedule_listing_state_read(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_schedule_listing_state_read(uuid,uuid) to service_role;

create or replace function public.marketplace_apply_listing_state_read(p_action public.marketplace_account_actions,p_verified_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries;
begin
  if p_action.kind<>'listing_state_read' or p_action.entry_id is null then return; end if;
  if p_action.state='succeeded' and p_action.result->>'publicationState'='active' and p_verified_at is not null then
    update public.marketplace_account_entries set body=body||jsonb_build_object('publicationState','active','status','active'),
        observed_at=greatest(observed_at,p_verified_at)
      where id=p_action.entry_id and workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and kind='publication'
        and external_id=p_action.external_id and body->>'publicationState'='processing' and observed_at<=p_verified_at
      returning * into v_entry;
    if found then
      perform realtime.send(jsonb_build_object('workspaceId',v_entry.workspace_id,'connectionId',v_entry.connection_id,'externalId',v_entry.external_id),
        'listing_entry_confirmed','workspace:' || v_entry.workspace_id::text || ':marketplace_account:' || v_entry.connection_id::text,true);
    end if;
    return;
  end if;
  if p_action.state in ('succeeded','failed') then perform public.marketplace_schedule_listing_state_read(p_action.entry_id,p_action.requested_by); end if;
end;
$$;
revoke all on function public.marketplace_apply_listing_state_read(public.marketplace_account_actions,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_apply_listing_state_read(public.marketplace_account_actions,timestamptz) to service_role;

create or replace function public.marketplace_listing_finish_job(p_job public.marketplace_listing_jobs,p_result jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_outcome text; v_external_id text; v_provider_state text; v_verified_at timestamptz; v_error text; v_job public.marketplace_listing_jobs; v_result jsonb:=p_result;
begin
  if p_result is null or jsonb_typeof(p_result)<>'object' then raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
  v_outcome:=p_result->>'outcome';
  if v_outcome='confirmed' then
    -- Optional liefert der Cloud-Worker das bestätigte erste Vinted-Foto für die sofort sichtbare Karte.
    if (select count(*) from jsonb_object_keys(p_result))<>(case when p_result ? 'imageUrl' then 7 else 6 end)
      or (p_result ? 'imageUrl' and (p_job.action<>'publish' or jsonb_typeof(p_result->'imageUrl') is distinct from 'string'
        or char_length(p_result->>'imageUrl')>2048 or p_result->>'imageUrl' !~ '^https://images[1-9][0-9]*\.vinted\.net/[A-Za-z0-9/_.~%-]+(\?s=[0-9a-fA-F]{40,128})?$'))
      or p_result->>'action' is distinct from p_job.action or p_result->>'externalAccountId' is distinct from p_job.external_account_id or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string'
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
  -- Ein bestätigtes neues Cloud-Inserat erscheint sofort; der Folgeabgleich entfällt, sobald die Karte existiert.
  if v_outcome='confirmed' then perform public.marketplace_create_confirmed_listing_entry(v_job); end if;
  -- Meldet Vinted die Veröffentlichung noch als in Prüfung, folgt eine gezielte Statusprüfung nur dieses Eintrags.
  if v_outcome='confirmed' and v_job.action='publish' and v_job.execution_mode='cloud' and v_provider_state='processing' then
    perform public.marketplace_schedule_listing_state_read(entry.id,v_job.requested_by)
      from public.marketplace_account_entries entry
      where entry.workspace_id=v_job.workspace_id and entry.connection_id=v_job.connection_id and entry.kind='publication' and entry.external_id=v_external_id;
  end if;
  if v_external_id is not null or v_result ? 'uploadedPhotoFolders' then perform public.marketplace_request_relisting_import(v_job); end if;
  return public.marketplace_listing_job_document(v_job);
end;
$$;


create or replace function public.marketplace_account_action_finish(p_action_id uuid,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_state text,p_result jsonb default null,p_error_code text default null)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_action public.marketplace_account_actions; v_parent public.marketplace_account_actions; v_verified timestamptz; v_reason text;
begin
  if p_state is null or p_state not in ('succeeded','failed','outcome_unknown') or (p_result is not null and octet_length(p_result::text)>4194304)
    or (p_error_code is not null and p_error_code !~ '^[a-z_]{1,80}$') then raise exception 'Ungültiger Auftragsabschluss' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  select * into v_action from public.marketplace_account_actions where public_id=p_action_id and claim_token=p_claim_token and worker_id=p_worker_id and worker_epoch=p_worker_epoch and runner_id=p_runner_id for update;
  if not found then return false; end if;
  if v_action.state in ('succeeded','failed','cancelled') then return v_action.state=p_state and v_action.result is not distinct from p_result and v_action.error_code is not distinct from p_error_code; end if;
  if v_action.state not in ('running','outcome_unknown') then return false; end if;
  -- Ein später belegter Abschluss desselben Versuchs ist zulässig, ein fremder neuer Besitzer nicht.
  if not exists(select 1 from public.marketplace_browser_sessions where public_id=v_action.browser_session_id and workspace_id=v_action.workspace_id
    and connection_id=v_action.connection_id and worker_id=p_worker_id and worker_epoch=p_worker_epoch and started_by=v_action.requested_by) then return false; end if;
  if v_action.is_write and p_state='succeeded' and v_action.write_started_at is null and not coalesce((
    coalesce(p_result->'noWriteNeeded'='true'::jsonb,false) and (
      p_result->>'status'='confirmed' or (v_action.kind='shipping_label_request' and p_result->>'outcome'='ready' and p_result->'requested'='false'::jsonb))
  ),false) then raise exception 'Schreibbeginn fehlt' using errcode='42501'; end if;
  if p_state='outcome_unknown' and (not v_action.is_write or v_action.write_started_at is null) then raise exception 'Keine ungeklärte Anbieterwirkung' using errcode='22023'; end if;
  if p_state='succeeded' and v_action.kind='outcome_reconcile' and p_result->>'resolution' in ('succeeded','failed') then
    -- Der Kontoabruf kann das Ergebnis inzwischen selbst geklärt haben; dann bleibt es unverändert.
    select * into v_parent from public.marketplace_account_actions where public_id=v_action.reconciliation_action_id and workspace_id=v_action.workspace_id
      and connection_id=v_action.connection_id and external_account_id=v_action.external_account_id and state in ('outcome_unknown','succeeded','failed') for update;
    begin v_verified:=(p_result->>'verifiedAt')::timestamptz; exception when others then raise exception 'Ungültiger Prüfnachweis' using errcode='22023'; end;
    if not found or p_result->>'reconciledActionId' is distinct from v_parent.public_id::text or v_verified is null or not isfinite(v_verified)
      or v_verified<v_action.started_at or v_verified>clock_timestamp()+interval '1 minute' then raise exception 'Ungültiger Prüfnachweis' using errcode='22023'; end if;
    if jsonb_typeof(p_result->'providerResult') is distinct from 'object' or p_result->'providerResult'='{}'::jsonb
      or (p_result->>'resolution'='succeeded' and not coalesce(case when v_parent.kind='shipping_label_request'
        then p_result->'providerResult'->>'outcome'='ready' and p_result->'providerResult'->'requested'='false'::jsonb
        else p_result->'providerResult'->>'status'='confirmed' end,false)) then
      raise exception 'Fachlicher Prüfnachweis fehlt' using errcode='22023';
    end if;
    -- Der ursprüngliche Aufruf erhält sein typgerechtes Ergebnis; Prüfmetadaten bleiben im verknüpften Prüfauftrag.
    if v_parent.state='outcome_unknown' then
      update public.marketplace_account_actions set state=p_result->>'resolution',error_code=null,result=p_result->'providerResult',finished_at=clock_timestamp() where id=v_parent.id;
    end if;
  end if;
  if p_state='succeeded' and v_action.kind='listing_state_read' then
    begin v_verified:=(p_result->>'verifiedAt')::timestamptz; exception when others then raise exception 'Ungültiger Statusnachweis' using errcode='22023'; end;
    if jsonb_typeof(p_result) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_result))<>3
      or p_result->>'externalId' is distinct from v_action.external_id or coalesce(p_result->>'publicationState','') not in ('active','processing','unknown')
      or v_verified is null or not isfinite(v_verified) or v_verified<date_trunc('milliseconds',v_action.started_at) or v_verified>clock_timestamp()+interval '1 minute' then
      raise exception 'Ungültiger Statusnachweis' using errcode='22023';
    end if;
  end if;
  update public.marketplace_account_actions set state=p_state,result=p_result,error_code=p_error_code,finished_at=clock_timestamp(),lease_expires_at=null where id=v_action.id
    returning * into v_action;
  if v_action.kind='listing_state_read' then perform public.marketplace_apply_listing_state_read(v_action,v_verified); end if;
  if p_state='outcome_unknown' then perform public.marketplace_account_action_auto_reconcile(v_action); end if;
  if v_action.kind='outcome_reconcile' then
    select * into v_parent from public.marketplace_account_actions where public_id=v_action.reconciliation_action_id and workspace_id=v_action.workspace_id and connection_id=v_action.connection_id;
    if found then perform public.marketplace_account_action_auto_reconcile(v_parent); end if;
  end if;
  v_reason:=case p_error_code when 'login_required' then 'needs_login' when 'identity_changed' then 'needs_login' when 'challenge_required' then 'challenge' when 'rate_limited' then 'rate_limited' end;
  if v_reason is not null and v_action.kind<>'cloud_setup_open' and exists(select 1 from public.marketplace_connections connection
    join public.marketplace_browser_profiles profile on profile.workspace_id=connection.workspace_id and profile.connection_id=connection.id
    where connection.workspace_id=v_action.workspace_id and connection.id=v_action.connection_id and connection.external_account_id=v_action.external_account_id and profile.provider_profile_id=v_action.provider_profile_id) then
    insert into public.marketplace_sync_schedules(workspace_id,connection_id,enabled,activated_by,paused_reason,retry_after,consecutive_failures)
      values(v_action.workspace_id,v_action.connection_id,false,v_action.requested_by,v_reason,case when v_reason='rate_limited' then clock_timestamp()+interval '15 minutes' end,1)
      on conflict(workspace_id,connection_id) do update set enabled=case when v_reason='rate_limited' then public.marketplace_sync_schedules.enabled else false end,
        authorization_version=public.marketplace_sync_schedules.authorization_version+1,paused_reason=v_reason,
        retry_after=case when v_reason='rate_limited' then clock_timestamp()+interval '15 minutes' end,next_due_at=null,
        consecutive_failures=public.marketplace_sync_schedules.consecutive_failures+1,updated_at=clock_timestamp()
      where public.marketplace_sync_schedules.updated_at<=v_action.started_at;
  end if;
  if v_action.kind in ('cloud_setup_open','cloud_session_open') and p_state='succeeded' then
    update public.marketplace_browser_sessions set account_action_id=null,expires_at=absolute_expires_at where public_id=v_action.browser_session_id
      and (v_action.kind='cloud_session_open' or cloud_setup_id=(v_action.payload->>'setupId')::uuid);
  end if;
  return true;
end;
$$;

