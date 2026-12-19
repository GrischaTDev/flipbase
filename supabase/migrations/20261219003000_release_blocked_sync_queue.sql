-- Kontoabrufe laufen immer über den Inhaber und halten ein Konto nicht länger auf.
-- * marketplace_account_owner (neu): liefert den Inhaber des Arbeitsbereichs, dem die Marktplatzkonten gehören.
-- * marketplace_request_relisting_import, marketplace_schedule_listing_state_read und
--   marketplace_account_action_auto_reconcile: automatische Prüfungen nach Inseraten und Aktionen eines Mitarbeiters
--   entstehen in marketplace_operations und marketplace_account_actions im Namen des Inhabers.
-- * marketplace_browser_prepare_work: beendet wartende Abrufe in marketplace_operations, deren Auftraggeber keinen
--   Abruf ausführen darf, mit dem Fehler "access". Bereits blockierte Konten lösen sich so beim nächsten Workerlauf.

-- Kontoabrufe und automatische Prüfungen laufen immer über den Inhaber, dem die Marktplatzkonten gehören.
-- Mitarbeiter bedienen diese Konten nur und sind nie Auftraggeber eines Abrufs.
create or replace function public.marketplace_account_owner(p_workspace_id uuid)
returns uuid language sql stable security invoker set search_path='' as $$
  select user_id from public.workspace_members where workspace_id=p_workspace_id and role='owner' order by user_id limit 1;
$$;
revoke all on function public.marketplace_account_owner(uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_owner(uuid) to service_role;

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
      'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
    or ((p_job.snapshot ? 'relistExternalId') and (not public.marketplace_relisting_job_is_latest(p_job) or p_job.relist_imported_at is not null))
    or not (public.marketplace_workspace_authorization_valid(p_job.workspace_id,p_job.requested_by) or public.team_cloud_seller(p_job.workspace_id,p_job.requested_by))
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

create or replace function public.marketplace_browser_prepare_work (p_worker_id uuid, p_worker_epoch bigint, p_include_scheduled boolean) returns void language plpgsql set search_path to '' as $function$
begin
  perform public.marketplace_account_actions_recover(p_worker_id,p_worker_epoch);
  perform public.marketplace_account_actions_purge_history();
  -- Je Konto wartet höchstens ein Abruf. Fehlt dem Auftraggeber die Berechtigung, würde sein Auftrag
  -- nie übernommen und alle weiteren Abrufe dieses Kontos aufhalten.
  update public.marketplace_operations o set state='failed',error_code='access',finished_at=clock_timestamp()
    where o.state='queued' and not public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by);
  if p_include_scheduled then perform public.marketplace_sync_prepare_scheduled(); end if;
  perform public.marketplace_expire_cloud_listing_attempts();
  update public.marketplace_local_message_outbox m set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed'));
  update public.marketplace_local_message_outbox m set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed');
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where execution_mode='cloud' and state in ('queued','claimed') and not public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version);
  update public.marketplace_negotiation_jobs j set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed'));
  update public.marketplace_negotiation_jobs j set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed');
  update public.marketplace_favorite_message_events e set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,
    claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed');
end;
$function$;

create or replace function public.marketplace_schedule_listing_state_read(p_entry_id uuid,p_requested_by uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries; v_connection public.marketplace_connections; v_profile text; v_attempts integer;
  v_payload jsonb; v_owner uuid;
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
  -- Auftraggeber ist immer der Inhaber; p_requested_by bleibt nur für bestehende Aufrufer erhalten.
  v_owner:=public.marketplace_account_owner(v_entry.workspace_id);
  if v_owner is null then return; end if;
  v_payload:=jsonb_build_object('entryId',v_entry.id);
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,
      entry_id,entry_kind,external_id,title,is_write,not_before)
    values(v_entry.workspace_id,v_entry.connection_id,v_owner,gen_random_uuid(),
      encode(pg_catalog.sha256(convert_to(jsonb_build_array('listing_state_read',v_payload)::text,'utf8')),'hex'),
      'listing_state_read',v_payload,v_connection.external_account_id,v_profile,v_entry.id,'publication',v_entry.external_id,left(v_entry.body->>'title',500),false,
      clock_timestamp()+case v_attempts when 0 then interval '1 minute' when 1 then interval '3 minutes' else interval '10 minutes' end);
end;
$$;

create or replace function public.marketplace_account_action_auto_reconcile(p_action public.marketplace_account_actions)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_payload jsonb:=jsonb_build_object('actionId',p_action.public_id); v_attempts integer;
  v_owner uuid:=public.marketplace_account_owner(p_action.workspace_id);
begin
  if v_owner is null then return; end if;
  if p_action.state<>'outcome_unknown' or p_action.history_purged_at is not null
    or not (public.marketplace_account_action_self_guarded(p_action.kind) or p_action.kind='listing_edit_intent')
    or exists(select 1 from public.marketplace_account_actions where reconciliation_action_id=p_action.public_id and state in ('queued','running')) then return; end if;
  select count(*) into v_attempts from public.marketplace_account_actions where reconciliation_action_id=p_action.public_id;
  if v_attempts>=3 then return; end if;
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,title,is_write,reconciliation_action_id,not_before)
    values(p_action.workspace_id,p_action.connection_id,v_owner,gen_random_uuid(),
      encode(pg_catalog.sha256(convert_to(jsonb_build_array('outcome_reconcile',v_payload)::text,'utf8')),'hex'),
      'outcome_reconcile',v_payload,p_action.external_account_id,p_action.provider_profile_id,p_action.title,false,p_action.public_id,
      clock_timestamp()+case v_attempts when 0 then interval '1 minute' when 1 then interval '5 minutes' else interval '15 minutes' end);
end;
$$;
