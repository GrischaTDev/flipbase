-- Ausführung direkter Cloudaufträge durch den Worker: Übernahme, Schreibfreigabe, Abschluss, Nachprüfung und Aufräumen.

create or replace function public.marketplace_account_action_check(p_action_id uuid,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_renew boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_action public.marketplace_account_actions; v_session public.marketplace_browser_sessions;
  v_inactive jsonb:='{"active":false,"sessionId":null,"expiresAt":null,"absoluteExpiresAt":null,"target":null}';
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return v_inactive; end if;
  select * into v_action from public.marketplace_account_actions where public_id=p_action_id and claim_token=p_claim_token and worker_id=p_worker_id and worker_epoch=p_worker_epoch
    and runner_id=p_runner_id and state='running' and lease_expires_at>clock_timestamp() and absolute_expires_at>clock_timestamp() for update;
  if not found or not public.marketplace_account_action_authorized(v_action) then return v_inactive; end if;
  if v_action.kind not in ('cloud_setup_open','cloud_session_open') and not exists(select 1 from public.marketplace_connections where workspace_id=v_action.workspace_id and id=v_action.connection_id and status='connected') then return v_inactive; end if;
  select * into v_session from public.marketplace_browser_sessions where public_id=v_action.browser_session_id and account_action_id=v_action.public_id
    and workspace_id=v_action.workspace_id and connection_id=v_action.connection_id and provider_profile_id=v_action.provider_profile_id and started_by=v_action.requested_by
    and worker_id=p_worker_id and worker_epoch=p_worker_epoch and state='active' and expires_at>clock_timestamp() and absolute_expires_at>clock_timestamp() for update;
  if not found then return v_inactive; end if;
  if p_renew then
    update public.marketplace_browser_sessions set heartbeat_at=clock_timestamp(),expires_at=least(clock_timestamp()+interval '90 seconds',absolute_expires_at) where id=v_session.id returning * into v_session;
    update public.marketplace_account_actions set lease_expires_at=v_session.expires_at where id=v_action.id;
  end if;
  return jsonb_build_object('active',true,'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at,
    'target',public.marketplace_account_action_target(v_action));
end;
$$;
revoke all on function public.marketplace_account_action_check(uuid,uuid,uuid,bigint,uuid,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_check(uuid,uuid,uuid,bigint,uuid,boolean) to service_role;

create or replace function public.marketplace_account_action_begin_write(p_action_id uuid,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if public.marketplace_account_action_check(p_action_id,p_claim_token,p_worker_id,p_worker_epoch,p_runner_id,false)->>'active'<>'true' then return false; end if;
  update public.marketplace_account_actions set write_started_at=coalesce(write_started_at,clock_timestamp())
    where public_id=p_action_id and is_write and (kind <> 'listing_edit_intent' or write_started_at is null);
  return found;
end;
$$;
revoke all on function public.marketplace_account_action_begin_write(uuid,uuid,uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_begin_write(uuid,uuid,uuid,bigint,uuid) to service_role;

-- Lesend nachprüfbare Schreibaktionen: Sie vergleichen vor dem Schreiben den aktuellen Anbieterstand
-- oder setzen nur Zielwerte und lassen sich daher gefahrlos nachprüfen und wiederholen.
create or replace function public.marketplace_account_action_self_guarded(p_kind text)
returns boolean language sql immutable security invoker set search_path='' as $$
  select p_kind in ('price_save','listing_edit_save','listing_content_save','listing_delete','profile_edit_save','profile_details_save');
$$;
revoke all on function public.marketplace_account_action_self_guarded(text) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_self_guarded(text) to service_role;

-- Drei rein lesende Prüfungen. Mit einem gesicherten Fotobeleg ist ein früher
-- Abgleich möglich. Bei Kontosperren und ohne Beleg gelten die bisherigen Abstände.
create or replace function public.marketplace_account_action_auto_reconcile(p_action public.marketplace_account_actions)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_payload jsonb:=jsonb_build_object('actionId',p_action.public_id); v_attempts integer;
  v_owner uuid:=public.marketplace_account_owner(p_action.workspace_id);
  v_pauses text[] := array['login_required','identity_changed','challenge_required','rate_limited'];
  v_delay interval;
begin
  if v_owner is null then return; end if;
  if p_action.state<>'outcome_unknown' or p_action.history_purged_at is not null
    or not (public.marketplace_account_action_self_guarded(p_action.kind) or p_action.kind='listing_edit_intent')
    or exists(select 1 from public.marketplace_account_actions where reconciliation_action_id=p_action.public_id and state in ('queued','running')) then return; end if;
  select count(*) into v_attempts from public.marketplace_account_actions where reconciliation_action_id=p_action.public_id;
  if v_attempts>=3 then return; end if;
  -- finish plant vor dem Aktualisieren der Kontopause. Deshalb dort gemeldete
  -- Sperren auch am Auftrag und an den bisherigen Folgeprüfungen berücksichtigen.
  if p_action.kind = 'listing_edit_intent' and cardinality(p_action.prepared_photo_urls) > 0
    and not (coalesce(p_action.error_code, '') = any(v_pauses))
    and public.marketplace_cloud_write_available(p_action.workspace_id, p_action.connection_id)
    and exists (select from public.marketplace_connections c where c.workspace_id = p_action.workspace_id
      and c.id = p_action.connection_id and c.status = 'connected' and not c.account_banned
      and c.external_account_id = p_action.external_account_id)
    and not exists (select from public.marketplace_account_actions a where a.reconciliation_action_id = p_action.public_id
      and a.error_code = any(v_pauses)) then
    v_delay := case v_attempts when 0 then interval '5 seconds' when 1 then interval '15 seconds' else interval '45 seconds' end;
  else
    v_delay := case v_attempts when 0 then interval '1 minute' when 1 then interval '5 minutes' else interval '15 minutes' end;
  end if;
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,title,is_write,reconciliation_action_id,not_before)
    values(p_action.workspace_id,p_action.connection_id,v_owner,gen_random_uuid(),
      encode(pg_catalog.sha256(convert_to(jsonb_build_array('outcome_reconcile',v_payload)::text,'utf8')),'hex'),
      'outcome_reconcile',v_payload,p_action.external_account_id,p_action.provider_profile_id,p_action.title,false,p_action.public_id,
      clock_timestamp()+v_delay);
end;
$$;
revoke all on function public.marketplace_account_action_auto_reconcile(public.marketplace_account_actions) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_auto_reconcile(public.marketplace_account_actions) to service_role;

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
revoke all on function public.marketplace_account_action_finish(uuid,uuid,uuid,bigint,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_finish(uuid,uuid,uuid,bigint,uuid,text,jsonb,text) to service_role;

create or replace function public.marketplace_account_action_retry(p_action_id uuid,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_error_code text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_action public.marketplace_account_actions;
begin
  if p_error_code is null or p_error_code not in ('network','browser_unavailable','timeout','begin_unconfirmed','provider_failed') then return false; end if;
  perform pg_advisory_xact_lock(91731,1);
  select * into v_action from public.marketplace_account_actions where public_id=p_action_id and claim_token=p_claim_token and worker_id=p_worker_id and worker_epoch=p_worker_epoch and runner_id=p_runner_id and state='running' for update;
  if not found or v_action.write_started_at is not null or v_action.attempts>=3 or not public.marketplace_account_action_authorized(v_action)
    or not exists(select 1 from public.marketplace_browser_sessions where public_id=v_action.browser_session_id and state='closed') then return false; end if;
  update public.marketplace_account_actions set state='queued',claim_token=null,worker_id=null,worker_epoch=null,runner_id=null,browser_session_id=null,
    lease_expires_at=null,absolute_expires_at=null,error_code=null,started_at=null,finished_at=null where id=v_action.id;
  return true;
end;
$$;
revoke all on function public.marketplace_account_action_retry(uuid,uuid,uuid,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_retry(uuid,uuid,uuid,bigint,uuid,text) to service_role;

create or replace function public.marketplace_account_actions_recover(p_worker_id uuid,p_worker_epoch bigint)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare v_count integer:=0; v_action public.marketplace_account_actions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return 0; end if;
  for v_action in select action.* from public.marketplace_account_actions action where state='running' and
    (worker_id<>p_worker_id or worker_epoch<>p_worker_epoch or lease_expires_at<=clock_timestamp()
      or exists(select 1 from public.marketplace_browser_sessions where public_id=action.browser_session_id and state='closed')) for update loop
    if v_action.write_started_at is not null then
      update public.marketplace_account_actions set state='outcome_unknown',error_code='interrupted',lease_expires_at=null,finished_at=clock_timestamp() where id=v_action.id
        returning * into v_action;
      perform public.marketplace_account_action_auto_reconcile(v_action);
    elsif exists(select 1 from public.marketplace_browser_sessions where public_id=v_action.browser_session_id and state='closed') then
      update public.marketplace_account_actions set state=case when v_action.attempts<3 and public.marketplace_account_action_authorized(v_action) then 'queued' else 'failed' end,
        error_code=case when v_action.attempts<3 and public.marketplace_account_action_authorized(v_action) then null else 'interrupted' end,
        claim_token=null,worker_id=null,worker_epoch=null,runner_id=null,browser_session_id=null,lease_expires_at=null,absolute_expires_at=null,started_at=null,
        finished_at=case when v_action.attempts<3 and public.marketplace_account_action_authorized(v_action) then null else clock_timestamp() end where id=v_action.id;
    end if;
    v_count:=v_count+1;
  end loop;
  update public.marketplace_account_actions action set state='cancelled',error_code=case when kind in ('cloud_setup_open','cloud_session_open') then 'dialog_closed' else 'authorization_revoked' end,finished_at=clock_timestamp()
    where state='queued' and not public.marketplace_account_action_authorized(action);
  return v_count;
end;
$$;
revoke all on function public.marketplace_account_actions_recover(uuid,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_account_actions_recover(uuid,bigint) to service_role;

create or replace function public.marketplace_account_actions_purge_history(p_limit integer default 200)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare v_count integer;
begin
  if p_limit is null or p_limit not between 1 and 1000 then raise exception 'Ungültige Bereinigungsgröße' using errcode='22023'; end if;
  with selected as (
    select id from public.marketplace_account_actions where state in ('succeeded','failed','cancelled') and history_purged_at is null and finished_at<clock_timestamp()-interval '30 days'
      order by finished_at,id limit p_limit for update skip locked
  ) update public.marketplace_account_actions action set payload=null,result=null,error_code=null,external_account_id=null,provider_profile_id=null,entry_id=null,entry_kind=null,external_id=null,resource_key=null,title=null,
    claim_token=null,worker_id=null,worker_epoch=null,runner_id=null,browser_session_id=null,lease_expires_at=null,absolute_expires_at=null,write_started_at=null,history_purged_at=clock_timestamp()
    from selected where action.id=selected.id;
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;
revoke all on function public.marketplace_account_actions_purge_history(integer) from public,anon,authenticated;
grant execute on function public.marketplace_account_actions_purge_history(integer) to service_role;

create or replace function public.marketplace_account_action_claim(p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_target_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_action public.marketplace_account_actions; v_session public.marketplace_browser_sessions; v_parent public.marketplace_account_actions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found or p_runner_id is null then return null; end if;
  select * into v_action from public.marketplace_account_actions where public_id=p_target_id and state='queued' for update;
  if not found or not public.marketplace_browser_job_eligible('account_action',v_action.public_id::text) then return null; end if;
  insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,worker_id,worker_epoch,heartbeat_at,absolute_expires_at,account_action_id,uses_chrome,cloud_setup_id)
    values(v_action.workspace_id,v_action.connection_id,v_action.requested_by,v_action.provider_profile_id,clock_timestamp()+interval '90 seconds',p_worker_id,p_worker_epoch,clock_timestamp(),clock_timestamp()+interval '10 minutes',v_action.public_id,
      not public.marketplace_browser_job_reads_directly('account_action',v_action.public_id::text,v_action.workspace_id,v_action.connection_id),
      case when v_action.kind='cloud_setup_open' then (v_action.payload->>'setupId')::uuid end) returning * into v_session;
  update public.marketplace_account_actions set state='running',claim_token=gen_random_uuid(),worker_id=p_worker_id,worker_epoch=p_worker_epoch,runner_id=p_runner_id,browser_session_id=v_session.public_id,
    lease_expires_at=v_session.expires_at,absolute_expires_at=v_session.absolute_expires_at,attempts=attempts+1,started_at=clock_timestamp() where id=v_action.id returning * into v_action;
  if v_action.reconciliation_action_id is not null then select * into v_parent from public.marketplace_account_actions where public_id=v_action.reconciliation_action_id; end if;
  return jsonb_build_object('actionId',v_action.public_id,'claimToken',v_action.claim_token,'workspaceId',v_action.workspace_id,'connectionId',v_action.connection_id,'userId',v_action.requested_by,
    'externalAccountId',v_action.external_account_id,'providerProfileId',v_action.provider_profile_id,'workerId',p_worker_id,'workerEpoch',p_worker_epoch,'runnerId',p_runner_id,
    'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at,'actionKind',v_action.kind,'payload',v_action.payload,'target',public.marketplace_account_action_target(v_action),
    'reconciliationContext',case when v_parent.id is not null then jsonb_build_object('actionId',v_parent.public_id,'kind',v_parent.kind,
      'userId',v_parent.requested_by,'photoUrls',v_parent.prepared_photo_urls,
      'payload',v_parent.payload,'target',public.marketplace_account_action_target(v_parent),'result',v_parent.result,'startedAt',v_parent.started_at) end);
end;
$$;
revoke all on function public.marketplace_account_action_claim(uuid,bigint,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_claim(uuid,bigint,uuid,uuid) to service_role;
