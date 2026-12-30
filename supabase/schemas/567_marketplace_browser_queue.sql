-- Gemeinsame Warteschlange aller Cloudaufträge: Reihenfolge, nächste Arbeit und Übergabe an den Worker.

-- Ein gemeinsamer Annahmezähler erhält auch zwischen unterschiedlichen Auftragstabellen die Reihenfolge.
create sequence public.marketplace_browser_queue_order;
revoke all on sequence public.marketplace_browser_queue_order from public,anon,authenticated;
grant usage,select on sequence public.marketplace_browser_queue_order to service_role;
alter table public.marketplace_operations add column queue_order bigint not null default nextval('public.marketplace_browser_queue_order');
alter table public.marketplace_local_message_outbox add column queue_order bigint not null default nextval('public.marketplace_browser_queue_order');
alter table public.marketplace_negotiation_jobs add column queue_order bigint not null default nextval('public.marketplace_browser_queue_order');
alter table public.marketplace_listing_jobs add column queue_order bigint not null default nextval('public.marketplace_browser_queue_order');
alter table public.marketplace_favorite_message_events add column queue_order bigint not null default nextval('public.marketplace_browser_queue_order');

-- Ein Schreibauftrag wartet auf frühere Aufträge derselben Ressource. Ein früheres ungeklärtes
-- Ergebnis hält ihn nur zurück, wenn nicht beide Seiten selbst abgesicherte Kontoaktionen sind:
-- Diese prüfen vor dem Klick den aktuellen Anbieterstand und schreiben bei Abweichung nichts.
create or replace function public.marketplace_browser_write_waits_for(p_kind text,p_job_id text,p_previous_kind text,p_previous_job_id text,p_previous_state text)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_previous_state in ('queued','paused','running')
    or (p_previous_state='outcome_unknown' and not (p_kind='account_action' and p_previous_kind='account_action'
      and exists(select 1 from public.marketplace_account_actions follow where follow.public_id=p_job_id::uuid and public.marketplace_account_action_self_guarded(follow.kind))
      and exists(select 1 from public.marketplace_account_actions previous where previous.public_id=p_previous_job_id::uuid and public.marketplace_account_action_self_guarded(previous.kind))));
$$;
revoke all on function public.marketplace_browser_write_waits_for(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.marketplace_browser_write_waits_for(text,text,text,text,text) to service_role;

create or replace function public.marketplace_browser_queue_entries()
returns table(kind text,job_id text,workspace_id uuid,connection_id uuid,queue_order bigint,created_at timestamptz,is_user boolean,state text,resource_key text,is_write boolean)
language sql stable security invoker set search_path='' as $$
  select 'account_action'::text,a.public_id::text,a.workspace_id,a.connection_id,a.queue_order,a.created_at,true,a.state,a.resource_key,a.is_write
    from public.marketplace_account_actions a where a.state in ('queued','running','outcome_unknown')
  union all select 'sync',o.id::text,o.workspace_id,o.connection_id,o.queue_order,o.created_at,o.authorization_kind='manual_read',o.state,null,false
    from public.marketplace_operations o where o.state in ('queued','running')
  union all select 'message',m.id::text,m.workspace_id,m.connection_id,m.queue_order,m.created_at,not m.is_automated,
    case when m.state in ('claimed','sending') then 'running' else m.state end,null,true
    from public.marketplace_local_message_outbox m where m.execution_mode='cloud' and m.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'negotiation',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,not j.automated,
    case when j.state in ('claimed','sending') then 'running' else j.state end,
    case when j.action<>'message' then 'conversation_offer:'||coalesce(j.command->>'externalConversationId',j.conversation_id::text) end,true
    from public.marketplace_negotiation_jobs j where j.execution_mode='cloud' and j.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'listing',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,true,
    case when j.state in ('claimed','writing') then 'running' else j.state end,
    'listing:'||coalesce(j.snapshot->>'relistExternalId',j.external_id,'draft:'||j.draft_id::text),true
    from public.marketplace_listing_jobs j where j.execution_mode='cloud' and j.state in ('queued','paused','claimed','writing','outcome_unknown')
  union all select case when e.state='sent' then 'favorite_offer' else 'favorite_message' end,e.id::text,e.workspace_id,e.connection_id,e.queue_order,e.event_at,e.origin='manual',
    case when e.state='sent' then case when e.offer_state='pending' then 'queued' when e.offer_state in ('claimed','sending') then 'running' else e.offer_state end
      when e.state in ('claimed','sending') then 'running' else e.state end,
    case when e.state='sent' and e.external_conversation_id is not null then 'conversation_offer:'||e.external_conversation_id else 'favorite:'||e.id::text end,true
    from public.marketplace_favorite_message_events e where e.execution_mode='cloud' and (e.state in ('queued','claimed','sending','outcome_unknown') or (e.state='sent' and e.offer_state in ('pending','claimed','sending','outcome_unknown')));
$$;
revoke all on function public.marketplace_browser_queue_entries() from public,anon,authenticated;
grant execute on function public.marketplace_browser_queue_entries() to service_role;

create or replace function public.marketplace_browser_job_ready(p_kind text,p_job_id text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  case p_kind
  when 'account_action' then return exists(select 1 from public.marketplace_account_actions a where public_id=p_job_id::uuid and state='queued'
    and (a.not_before is null or a.not_before<=clock_timestamp()) and public.marketplace_account_action_authorized(a) and (kind in ('cloud_setup_open','cloud_session_open') or exists(select 1 from public.marketplace_connections c where c.workspace_id=a.workspace_id and c.id=a.connection_id and c.status='connected'))
    and (kind in ('outcome_reconcile','cloud_setup_open','cloud_session_open') or public.marketplace_cloud_write_available(workspace_id,connection_id)));
  when 'sync' then return exists(select 1 from public.marketplace_operations o join public.marketplace_connections c on c.workspace_id=o.workspace_id and c.id=o.connection_id
    left join public.marketplace_sync_schedules s on s.id=o.schedule_id
    where o.id=p_job_id::uuid and o.state='queued' and o.authorization_version=1 and c.execution_mode='cloud' and c.status='connected'
      and public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by) and public.marketplace_cloud_network_valid(o.workspace_id,o.connection_id)
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by)));
  when 'message' then return exists(select 1 from public.marketplace_local_message_outbox m where id=p_job_id::uuid and execution_mode='cloud' and state='queued'
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version));
  when 'negotiation' then return exists(select 1 from public.marketplace_negotiation_jobs j where id=p_job_id::uuid and execution_mode='cloud' and state='queued' and due_at<=clock_timestamp()
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_negotiation_job_valid(j));
  when 'listing' then return exists(select 1 from public.marketplace_listing_jobs j where id=p_job_id::bigint and execution_mode='cloud' and state='queued' and public.marketplace_listing_job_valid(j)
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_listing_next_step_timing(j,clock_timestamp())='due');
  -- Manuelle Aufträge aus dem Chat-Entwurf warten weder auf die Automatik-Verzögerung noch auf den Abgleichsplan.
  when 'favorite_message','favorite_offer' then return exists(select 1 from public.marketplace_favorite_message_events e left join public.marketplace_favorite_message_settings settings using(workspace_id,connection_id)
    left join public.marketplace_sync_schedules schedule using(workspace_id,connection_id)
    where e.id=p_job_id::uuid and e.execution_mode='cloud'
      and (e.origin='manual' or ((e.cloud_retry_at is null or e.cloud_retry_at<=clock_timestamp())
        and schedule.enabled and schedule.paused_reason is null and (schedule.retry_after is null or schedule.retry_after<=clock_timestamp())))
      and public.marketplace_cloud_write_available(e.workspace_id,e.connection_id) and public.marketplace_cloud_favorite_event_authorized(e)
      and ((p_kind='favorite_offer' and e.state='sent' and e.offer_state='pending') or (p_kind='favorite_message' and e.state='queued'
        and (e.origin='manual' or e.event_at+make_interval(mins=>(settings.config->>'delayMinutes')::integer)<=clock_timestamp()))));
  else return false;
  end case;
end;
$$;
revoke all on function public.marketplace_browser_job_ready(text,text) from public,anon,authenticated;
grant execute on function public.marketplace_browser_job_ready(text,text) to service_role;

create or replace function public.marketplace_browser_next_work(p_include_scheduled boolean default true,p_enabled_kinds text[] default array['account_action','sync','message','negotiation','listing','favorite_message','favorite_offer'])
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_job record;
begin
  perform pg_advisory_xact_lock(91731,1);
  for v_job in select q.* from public.marketplace_browser_queue_entries() q
    cross join lateral (select public.marketplace_browser_job_reads_directly(q.kind,q.job_id,q.workspace_id,q.connection_id) as reads_directly) work
    where q.state='queued' and q.kind=any(p_enabled_kinds)
    and (q.kind<>'sync' or q.is_user or p_include_scheduled)
    -- Wartet schon ein Leseauftrag auf Chrome, stellt sich kein weiterer planmäßiger Abgleich vor die Nutzeraufträge.
    and (q.kind<>'sync' or q.is_user or not exists(select 1 from public.marketplace_browser_sessions waiting
      where waiting.state='active' and not waiting.uses_chrome and waiting.chrome_requested_at is not null))
    and public.marketplace_browser_slot_status(q.workspace_id,q.connection_id,work.reads_directly) is null
    and (not q.is_write or q.resource_key is null or not exists(select 1 from public.marketplace_browser_queue_entries() previous
      where previous.workspace_id=q.workspace_id and previous.connection_id=q.connection_id and previous.is_write and previous.resource_key=q.resource_key
        and previous.queue_order<q.queue_order and public.marketplace_browser_write_waits_for(q.kind,q.job_id,previous.kind,previous.job_id,previous.state)))
    -- Direkte Einzelabfragen gehen vor, überholen aber keine früheren Änderungen am selben Konto.
    order by case when q.kind='account_action' and work.reads_directly and not exists(select 1 from public.marketplace_browser_queue_entries() earlier
        where earlier.workspace_id=q.workspace_id and earlier.connection_id=q.connection_id and earlier.is_write and earlier.state='queued' and earlier.queue_order<q.queue_order) then 0
      when q.kind='sync' and q.is_user=false and q.created_at>clock_timestamp()-interval '5 minutes' then 2 else 1 end,q.queue_order,q.kind,q.job_id loop
    if public.marketplace_browser_job_ready(v_job.kind,v_job.job_id) then return jsonb_build_object('kind',v_job.kind,'jobId',v_job.job_id,'workspaceId',v_job.workspace_id,'connectionId',v_job.connection_id); end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.marketplace_browser_next_work(boolean,text[]) from public,anon,authenticated;
grant execute on function public.marketplace_browser_next_work(boolean,text[]) to service_role;

create or replace function public.marketplace_browser_job_eligible(p_kind text,p_job_id text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_job record;
begin
  select * into v_job from public.marketplace_browser_queue_entries() where kind=p_kind and job_id=p_job_id and state='queued';
  if not found or public.marketplace_browser_slot_status(v_job.workspace_id,v_job.connection_id,
    public.marketplace_browser_job_reads_directly(p_kind,p_job_id,v_job.workspace_id,v_job.connection_id)) is not null then return false; end if;
  if v_job.is_write and v_job.resource_key is not null and exists(select 1 from public.marketplace_browser_queue_entries() previous
    where previous.workspace_id=v_job.workspace_id and previous.connection_id=v_job.connection_id and previous.is_write and previous.resource_key=v_job.resource_key
      and previous.queue_order<v_job.queue_order and public.marketplace_browser_write_waits_for(p_kind,p_job_id,previous.kind,previous.job_id,previous.state)) then return false; end if;
  return public.marketplace_browser_job_ready(p_kind,p_job_id);
end;
$$;
revoke all on function public.marketplace_browser_job_eligible(text,text) from public,anon,authenticated;
grant execute on function public.marketplace_browser_job_eligible(text,text) to service_role;

-- Dauerhaft gesperrte Konten (Sperre ohne Ende) erhalten keine automatischen Abrufe mehr.
-- Der Zeitplan bleibt bestehen; ein manueller Abruf, der die Sperre löst, startet ihn wieder.
create or replace function public.marketplace_sync_prepare_scheduled()
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_schedule public.marketplace_sync_schedules; v_connection public.marketplace_connections;
begin
  perform pg_advisory_xact_lock(91731,1);
  for v_schedule in select * from public.marketplace_sync_schedules where enabled and next_due_at<=clock_timestamp()
    and (retry_after is null or retry_after<=clock_timestamp()) order by next_due_at,id loop
    select * into v_connection from public.marketplace_connections where workspace_id=v_schedule.workspace_id and id=v_schedule.connection_id and marketplace='vinted' for update;
    perform 1 from public.marketplace_sync_schedules where id=v_schedule.id for update;
    if v_connection.execution_mode<>'cloud' or v_connection.status is distinct from 'connected' or not public.marketplace_sync_authorization_valid(v_schedule.workspace_id,v_schedule.activated_by)
      or not public.marketplace_cloud_network_valid(v_schedule.workspace_id,v_schedule.connection_id) then
      update public.marketplace_sync_schedules set enabled=false,authorization_version=authorization_version+1,paused_reason='access_revoked',next_due_at=null,updated_at=clock_timestamp() where id=v_schedule.id;
      continue;
    end if;
    if v_connection.account_banned and v_connection.account_ban_until is null then
      update public.marketplace_sync_schedules set next_due_at=public.marketplace_next_sync_due_at(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.interval_minutes),updated_at=clock_timestamp() where id=v_schedule.id;
      continue;
    end if;
    insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,schedule_id,schedule_authorization_version)
      values(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.activated_by,'scheduled_read',1,v_schedule.id,v_schedule.authorization_version)
      on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
    update public.marketplace_sync_schedules set next_due_at=public.marketplace_next_sync_due_at(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.interval_minutes),updated_at=clock_timestamp() where id=v_schedule.id;
  end loop;
end;
$$;
revoke all on function public.marketplace_sync_prepare_scheduled() from public,anon,authenticated;
grant execute on function public.marketplace_sync_prepare_scheduled() to service_role;

-- Eine automatische Favoritennachricht, die einen Tag nach ihrem Termin nicht heraus ist, kommt zu spät:
-- Sie bleibt weder dauerhaft auf „Wartet“ noch geht sie nach einer langen Pause plötzlich an Interessenten.
create or replace function public.marketplace_expire_waiting_favorites()
returns void language sql volatile security invoker set search_path='' as $$
  update public.marketplace_favorite_message_events e set state='skipped',error_code='expired',updated_at=clock_timestamp()
    where e.origin='automation' and e.state='queued'
      and e.event_at+interval '1 day'+make_interval(mins=>coalesce((select (s.config->>'delayMinutes')::integer
        from public.marketplace_favorite_message_settings s where s.workspace_id=e.workspace_id and s.connection_id=e.connection_id),0))<=clock_timestamp();
  update public.marketplace_favorite_message_events e set offer_state='skipped',offer_error_code='expired',updated_at=clock_timestamp()
    where e.origin='automation' and e.state='sent' and e.offer_state='pending' and e.updated_at+interval '1 day'<=clock_timestamp();
$$;
revoke all on function public.marketplace_expire_waiting_favorites() from public,anon,authenticated;
grant execute on function public.marketplace_expire_waiting_favorites() to service_role;

create or replace function public.marketplace_browser_prepare_work(p_worker_id uuid,p_worker_epoch bigint,p_include_scheduled boolean)
returns void language plpgsql volatile security invoker set search_path='' as $$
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
  -- Ungültige wartende Verhandlungsaufträge (z. B. nach Angebotsannahme oder Verkauf) sofort beenden,
  -- damit sie weder dauerhaft auf „Wartet“ stehen noch das Gespräch in der Warteschlange blockieren.
  update public.marketplace_negotiation_jobs j set state='cancelled',
    error_code=case when not public.marketplace_negotiation_authorized(j.workspace_id,j.connection_id,j.requested_by,j.execution_mode,j.external_account_id,j.grant_generation,j.cloud_authorization_version)
      then 'authorization_expired' else coalesce(j.error_code,'offer_invalidated') end,
    updated_at=clock_timestamp()
    where j.execution_mode='cloud' and j.state in ('queued','claimed') and j.due_at is not null
      and not public.marketplace_negotiation_job_valid(j)
      and not exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state='outcome_unknown');
  update public.marketplace_negotiation_jobs j set state='cancelled',error_code='predecessor_not_sent',updated_at=clock_timestamp()
    where j.execution_mode='cloud' and j.state in ('queued','claimed')
      and exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state in ('cancelled','failed','skipped'));
  update public.marketplace_favorite_message_events e set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,
    claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed');
  perform public.marketplace_expire_waiting_favorites();
  perform public.marketplace_automatic_messages_dispatch_due();
end;
$$;
revoke all on function public.marketplace_browser_prepare_work(uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_browser_prepare_work(uuid,bigint,boolean) to service_role;

create or replace function public.marketplace_browser_work_claim(p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_include_scheduled boolean default false,p_enabled_kinds text[] default array['account_action','message','negotiation','listing','favorite_message','favorite_offer','sync'])
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_next jsonb; v_claim jsonb; v_index integer;
begin
  if p_runner_id is null or p_include_scheduled is null or p_enabled_kinds is null or not p_enabled_kinds<@array['account_action','message','negotiation','listing','favorite_message','favorite_offer','sync'] then raise exception 'Ungültige Auftragsauswahl' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  perform public.marketplace_browser_prepare_work(p_worker_id,p_worker_epoch,p_include_scheduled);
  for v_index in 1..128 loop
    v_next:=public.marketplace_browser_next_work(p_include_scheduled,p_enabled_kinds);
    if v_next is null then return null; end if;
    case v_next->>'kind'
      when 'account_action' then v_claim:=public.marketplace_account_action_claim(p_worker_id,p_worker_epoch,p_runner_id,(v_next->>'jobId')::uuid);
      when 'sync' then v_claim:=public.marketplace_sync_dispatch_claim(p_worker_id,p_worker_epoch,p_runner_id,p_include_scheduled,(v_next->>'jobId')::uuid);
      when 'message' then v_claim:=public.marketplace_cloud_message_claim(p_worker_id,p_worker_epoch,p_runner_id,(v_next->>'jobId')::uuid);
      when 'negotiation' then v_claim:=public.marketplace_cloud_negotiation_claim(p_worker_id,p_worker_epoch,p_runner_id,(v_next->>'jobId')::uuid);
      when 'listing' then v_claim:=public.marketplace_cloud_listing_claim(p_worker_id,p_worker_epoch,p_runner_id,v_next->>'jobId');
      when 'favorite_message','favorite_offer' then v_claim:=public.marketplace_cloud_favorite_claim(p_worker_id,p_worker_epoch,p_runner_id,(v_next->>'jobId')::uuid);
    end case;
    if v_claim is not null then return jsonb_build_object('kind',v_next->>'kind','claim',v_claim); end if;
    -- Ein verworfenes Favoritenereignis darf den nächsten gültigen Auftrag nicht blockieren.
    if public.marketplace_browser_job_ready(v_next->>'kind',v_next->>'jobId') then return null; end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.marketplace_browser_work_claim(uuid,bigint,uuid,boolean,text[]) from public,anon,authenticated;
grant execute on function public.marketplace_browser_work_claim(uuid,bigint,uuid,boolean,text[]) to service_role;
