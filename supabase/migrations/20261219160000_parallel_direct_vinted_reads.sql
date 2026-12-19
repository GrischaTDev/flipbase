-- Direkte Vinted-Leseaufträge erhalten eigene Plätze neben Chrome; je IP läuft höchstens ein Konto.
-- Betrifft marketplace_browser_sessions (uses_chrome, chrome_requested_at), marketplace_browser_pool_settings
-- (max_direct_reads) und die Platzvergabe. Keine Änderung bestehender Daten; offene Sitzungen gelten als Chrome.

alter table public.marketplace_browser_pool_settings add column max_direct_reads integer not null default 4 check (max_direct_reads between 1 and 8);
alter table public.marketplace_browser_sessions
  add column uses_chrome boolean not null default true,
  add column chrome_requested_at timestamptz;

-- Die neue Fassung hat einen dritten Parameter mit Standardwert und ersetzt die bisherige für alle Aufrufer.
drop function public.marketplace_browser_slot_status(uuid,uuid);

-- Während eines Wechsels sind alte und neue IP belegt. Konten ohne hinterlegte IP teilen sich die Serveradresse (0).
create or replace function public.marketplace_connection_ip_ids(p_workspace_id uuid,p_connection_id uuid)
returns bigint[] language sql stable security invoker set search_path='' as $$
  select coalesce((select nullif(array_remove(array[setup.cloud_ip_id,setup.move_target_id],null),'{}') from public.marketplace_cloud_setups setup
    where setup.workspace_id=p_workspace_id and setup.connection_id=p_connection_id and setup.state<>'cancelled'),array[0]::bigint[]);
$$;

-- Nur Abgleiche und geöffnete Chats lesen ohne Chrome, und nur über die eigene IP des Kontos.
create or replace function public.marketplace_browser_job_reads_directly(p_kind text,p_job_id text,p_workspace_id uuid,p_connection_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select (p_kind='sync' or (p_kind='account_action' and exists(select 1 from public.marketplace_account_actions where public_id::text=p_job_id and kind='conversations_read')))
    and not public.marketplace_connection_ip_ids(p_workspace_id,p_connection_id) @> array[0]::bigint[];
$$;

-- Je Konto und je IP läuft höchstens eine Sitzung. Chrome und direkte Leseaufträge haben getrennte Plätze;
-- wer auf Chrome wartet, zählt bereits als Chrome, damit kein neuer Auftrag an ihm vorbeizieht.
create or replace function public.marketplace_browser_slot_status(p_workspace_id uuid,p_connection_id uuid,p_reads_directly boolean default false)
returns text language sql stable security invoker set search_path='' as $$
  with open_sessions as (
    select workspace_id,connection_id,uses_chrome,uses_chrome or chrome_requested_at is not null as needs_chrome
      from public.marketplace_browser_sessions where state in ('active','stopping')
  )
  select case when exists(select 1 from open_sessions where workspace_id=p_workspace_id and connection_id=p_connection_id) then 'account_busy'
    when public.marketplace_browser_effective_capacity()<1 then 'pool_busy'
    when exists(select 1 from open_sessions where public.marketplace_connection_ip_ids(workspace_id,connection_id) && public.marketplace_connection_ip_ids(p_workspace_id,p_connection_id)) then 'pool_busy'
    when p_reads_directly then case when (select count(*) from open_sessions where not uses_chrome)
      >=(select max_direct_reads from public.marketplace_browser_pool_settings where id=1) then 'pool_busy' end
    when (select count(*) from open_sessions where needs_chrome and workspace_id=p_workspace_id)>=2 then 'pool_busy'
    when (select count(*) from open_sessions where needs_chrome)>=public.marketplace_browser_effective_capacity() then 'pool_busy'
    else null end;
$$;

-- Ein direkter Leseauftrag braucht doch Chrome. Die Plätze gehen in der Reihenfolge der Anforderung weiter.
create or replace function public.marketplace_browser_session_request_chrome(p_session_id uuid,p_worker_id uuid,p_worker_epoch bigint)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare v_session public.marketplace_browser_sessions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp();
  if not found then return 'ended'; end if;
  select * into v_session from public.marketplace_browser_sessions where public_id=p_session_id and worker_id=p_worker_id and worker_epoch=p_worker_epoch
    and state='active' and expires_at>clock_timestamp() for update;
  if not found then return 'ended'; end if;
  if v_session.uses_chrome then return 'granted'; end if;
  if v_session.chrome_requested_at is null then
    update public.marketplace_browser_sessions set chrome_requested_at=clock_timestamp() where id=v_session.id returning * into v_session;
  end if;
  if (select count(*) from public.marketplace_browser_sessions where state in ('active','stopping') and uses_chrome)>=public.marketplace_browser_effective_capacity()
    or exists(select 1 from public.marketplace_browser_sessions earlier where earlier.state='active' and not earlier.uses_chrome
      and (earlier.chrome_requested_at,earlier.id)<(v_session.chrome_requested_at,v_session.id)) then return 'waiting'; end if;
  update public.marketplace_browser_sessions set uses_chrome=true where id=v_session.id;
  return 'granted';
end;
$$;

create or replace function public.marketplace_account_action_public(p_action public.marketplace_account_actions)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_wait text; v_blocker uuid;
begin
  if p_action.state='queued' then
    if p_action.is_write and p_action.resource_key is not null then
      select public_id into v_blocker from public.marketplace_account_actions where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
        and is_write and resource_key=p_action.resource_key and state='outcome_unknown' and queue_order<p_action.queue_order
        and not (public.marketplace_account_action_self_guarded(kind) and public.marketplace_account_action_self_guarded(p_action.kind)) order by queue_order limit 1;
    end if;
    v_wait:=case when v_blocker is not null or (p_action.is_write and p_action.resource_key is not null and exists(
        select 1 from public.marketplace_browser_queue_entries() previous where previous.workspace_id=p_action.workspace_id and previous.connection_id=p_action.connection_id
          and previous.is_write and previous.resource_key=p_action.resource_key and previous.queue_order<p_action.queue_order and previous.state='outcome_unknown'
          and public.marketplace_browser_write_waits_for('account_action',p_action.public_id::text,previous.kind,previous.job_id,previous.state))) then 'dependency_unresolved'
      when p_action.kind not in ('cloud_setup_open','cloud_session_open') and (not public.marketplace_cloud_write_available(p_action.workspace_id,p_action.connection_id)
        or exists(select 1 from public.marketplace_connections where workspace_id=p_action.workspace_id and id=p_action.connection_id and status in ('needs_login','paused'))) then 'account_paused'
      else public.marketplace_browser_slot_status(p_action.workspace_id,p_action.connection_id,
        public.marketplace_browser_job_reads_directly('account_action',p_action.public_id::text,p_action.workspace_id,p_action.connection_id)) end;
  end if;
  return jsonb_build_object('id',p_action.public_id,'workspaceId',p_action.workspace_id,'connectionId',p_action.connection_id,'requestId',p_action.request_id,
    'kind',p_action.kind,'state',p_action.state,'version',p_action.version,'waitReason',v_wait,'errorCode',p_action.error_code,'result',p_action.result,'entryId',p_action.entry_id,'title',p_action.title,
    'imageUrl',(select coalesce(entry.body->>'imageUrl',entry.body->>'itemImageUrl') from public.marketplace_account_entries entry
      where entry.id=p_action.entry_id and entry.workspace_id=p_action.workspace_id and entry.connection_id=p_action.connection_id),
    'createdAt',p_action.created_at,'startedAt',p_action.started_at,'finishedAt',p_action.finished_at,'updatedAt',p_action.updated_at,
    'historyPurged',p_action.history_purged_at is not null,'resultExpired',p_action.history_purged_at is not null,'blockedByActionId',v_blocker,
    'reconciling',p_action.state='outcome_unknown' and exists(select 1 from public.marketplace_account_actions check_action
      where check_action.reconciliation_action_id=p_action.public_id and check_action.state in ('queued','running')));
end;
$$;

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
    -- Ein geöffneter Chat geht vor, überholt aber keine früheren Änderungen am selben Konto.
    order by case when q.kind='account_action' and work.reads_directly and not exists(select 1 from public.marketplace_browser_queue_entries() earlier
        where earlier.workspace_id=q.workspace_id and earlier.connection_id=q.connection_id and earlier.is_write and earlier.state='queued' and earlier.queue_order<q.queue_order) then 0
      when q.kind='sync' and q.is_user=false and q.created_at>clock_timestamp()-interval '5 minutes' then 2 else 1 end,q.queue_order,q.kind,q.job_id loop
    if public.marketplace_browser_job_ready(v_job.kind,v_job.job_id) then return jsonb_build_object('kind',v_job.kind,'jobId',v_job.job_id,'workspaceId',v_job.workspace_id,'connectionId',v_job.connection_id); end if;
  end loop;
  return null;
end;
$$;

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
    'reconciliationContext',case when v_parent.id is not null then jsonb_build_object('actionId',v_parent.public_id,'kind',v_parent.kind,'payload',v_parent.payload,'target',public.marketplace_account_action_target(v_parent),'result',v_parent.result,'startedAt',v_parent.started_at) end);
end;
$$;

create or replace function public.marketplace_sync_dispatch_claim(p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_include_scheduled boolean default false,p_target_id uuid default null)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare v_runtime public.marketplace_worker_runtime; v_schedule public.marketplace_sync_schedules; v_operation public.marketplace_operations;
  v_connection public.marketplace_connections; v_session public.marketplace_browser_sessions; v_profile text; v_next jsonb;
begin
  if p_runner_id is null then raise exception 'Auftragskennung fehlt' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  select * into v_runtime from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  if p_include_scheduled then
    for v_schedule in select * from public.marketplace_sync_schedules where enabled and next_due_at<=clock_timestamp()
      and (retry_after is null or retry_after<=clock_timestamp()) order by next_due_at,id loop
      select * into v_connection from public.marketplace_connections where workspace_id=v_schedule.workspace_id and id=v_schedule.connection_id and marketplace='vinted' for update;
      perform 1 from public.marketplace_sync_schedules where id=v_schedule.id for update;
      if v_connection.execution_mode <> 'cloud' or v_connection.status is distinct from 'connected' or not public.marketplace_sync_authorization_valid(v_schedule.workspace_id,v_schedule.activated_by)
        or not public.marketplace_cloud_network_valid(v_schedule.workspace_id,v_schedule.connection_id) then
        update public.marketplace_sync_schedules set enabled=false,authorization_version=authorization_version+1,paused_reason='access_revoked',next_due_at=null,updated_at=clock_timestamp() where id=v_schedule.id;
        continue;
      end if;
      insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,schedule_id,schedule_authorization_version)
        values(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.activated_by,'scheduled_read',1,v_schedule.id,v_schedule.authorization_version)
        on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
      -- Verpasste Zyklen werden zusammengefasst, auch wenn das Konto noch beschäftigt ist.
      update public.marketplace_sync_schedules set next_due_at=public.marketplace_next_sync_due_at(v_schedule.workspace_id,v_schedule.connection_id,v_schedule.interval_minutes),updated_at=clock_timestamp() where id=v_schedule.id;
    end loop;
  end if;
  if p_target_id is null then
    v_next:=public.marketplace_browser_next_work(p_include_scheduled);
    if v_next is null or v_next->>'kind'<>'sync' then return null; end if;
    p_target_id:=(v_next->>'jobId')::uuid;
  end if;
  if not public.marketplace_browser_job_eligible('sync',p_target_id::text) then return null; end if;
  for v_operation in select * from public.marketplace_operations where state='queued' and authorization_version=1
    and id=p_target_id and public.marketplace_browser_slot_status(workspace_id,connection_id,public.marketplace_browser_job_reads_directly('sync',id::text,workspace_id,connection_id)) is null
    and (authorization_kind='manual_read' or p_include_scheduled) order by created_at,id loop
    select * into v_connection from public.marketplace_connections where workspace_id=v_operation.workspace_id and id=v_operation.connection_id and marketplace='vinted' for update;
    v_schedule := null;
    if v_operation.authorization_kind='scheduled_read' then
      select * into v_schedule from public.marketplace_sync_schedules where id=v_operation.schedule_id and workspace_id=v_operation.workspace_id and connection_id=v_operation.connection_id for update;
    end if;
    perform 1 from public.marketplace_operations where id=v_operation.id and state='queued' for update;
    if not found then continue; end if;
    if v_operation.authorization_kind is null or v_connection.execution_mode <> 'cloud' or v_connection.status is distinct from 'connected' or not public.marketplace_sync_authorization_valid(v_operation.workspace_id,v_operation.requested_by)
      or not public.marketplace_cloud_network_valid(v_operation.workspace_id,v_operation.connection_id)
      or (v_operation.authorization_kind='scheduled_read' and (v_schedule.id is null or not v_schedule.enabled or v_schedule.authorization_version is distinct from v_operation.schedule_authorization_version or v_schedule.activated_by<>v_operation.requested_by)) then
      update public.marketplace_operations set state='failed',error_code='access',finished_at=clock_timestamp() where id=v_operation.id;
      continue;
    end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=v_operation.workspace_id and connection_id=v_operation.connection_id;
    if v_profile is null then
      update public.marketplace_operations set state='failed',error_code='browser',finished_at=clock_timestamp() where id=v_operation.id;
      continue;
    end if;
    insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,worker_id,worker_epoch,operation_id,uses_chrome,heartbeat_at,absolute_expires_at)
      values(v_operation.workspace_id,v_operation.connection_id,v_operation.requested_by,v_profile,clock_timestamp()+interval '90 seconds',p_worker_id,p_worker_epoch,v_operation.id,
        not public.marketplace_browser_job_reads_directly('sync',v_operation.id::text,v_operation.workspace_id,v_operation.connection_id),clock_timestamp(),clock_timestamp()+interval '10 minutes') returning * into v_session;
    update public.marketplace_operations set state='running',stage='browser',runner_id=p_runner_id,worker_epoch=p_worker_epoch,
      started_at=clock_timestamp(),heartbeat_at=clock_timestamp(),lease_expires_at=v_session.expires_at,browser_session_id=v_session.public_id where id=v_operation.id;
    if v_schedule.id is not null then update public.marketplace_sync_schedules set last_attempt_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_schedule.id; end if;
    return jsonb_build_object('operationId',v_operation.id,'workspaceId',v_operation.workspace_id,'connectionId',v_operation.connection_id,'userId',v_operation.requested_by,
      'runnerId',p_runner_id,'workerEpoch',p_worker_epoch,'authorizationKind',v_operation.authorization_kind,'authorizationVersion',v_operation.authorization_version,
      'scheduleAuthorizationVersion',v_operation.schedule_authorization_version,'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at);
  end loop;
  return null;
end;
$$;

-- Lesende Aktionsübersicht: private Aufträge werden nur nach Konto- und Nutzerprüfung projiziert.
create or replace function public.marketplace_read_action_overview(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actions jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id)
    -- Die reine Lesefunktion prüft denselben Nutzerstatus ohne die Schreibsperre des Versandhelpers.
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  with actions as (
    select 'negotiation:'||job.id as id,'negotiation'::text as source,job.id as source_id,job.action as kind,job.automated as is_automated,
      case when job.state='sending' and job.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when job.state in ('claimed','sending') then 'running' when job.state='sent' then 'succeeded' else job.state end as state,
      job.conversation_id,job.message_id,job.source_offer->>'offerId' as offer_id,conversation.body->>'title' as partner_name,
      coalesce(conversation.body->>'itemTitle',publication.body->>'title') as item_title,
      case when coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents') ~ '^[0-9]{1,9}$'
        then coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents')::integer end as price_cents,
      job.command->>'currency' as currency,
      case when job.action='message' then left(job.command->>'text',160) end as text_preview,
      job.created_at,job.updated_at,job.error_code,
      coalesce(conversation.body->>'itemImageUrl',publication.body->>'imageUrl') as image_url
    from public.marketplace_negotiation_jobs job
    left join public.marketplace_account_entries conversation on conversation.workspace_id=job.workspace_id and conversation.connection_id=job.connection_id and conversation.id=job.conversation_id and conversation.kind='conversation'
    left join public.marketplace_negotiation_threads thread on thread.workspace_id=job.workspace_id and thread.connection_id=job.connection_id and thread.id=job.thread_id
    left join public.marketplace_account_entries publication on publication.workspace_id=job.workspace_id and publication.connection_id=job.connection_id and publication.kind='publication' and publication.external_id=coalesce(thread.item_id,job.command->>'itemId')
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id
    union all
    select 'message:'||outbox.id,'message',outbox.id,'message',false,
      case when outbox.state='sending' and outbox.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when outbox.state in ('claimed','sending') then 'running' when outbox.state='sent' then 'succeeded' else outbox.state end,
      outbox.conversation_id,message.id,null::text,conversation.body->>'title',conversation.body->>'itemTitle',null::integer,null::text,
      left(outbox.message_text,160),outbox.created_at,outbox.updated_at,outbox.error_code,conversation.body->>'itemImageUrl'
    from public.marketplace_local_message_outbox outbox
    left join public.marketplace_account_entries conversation on conversation.workspace_id=outbox.workspace_id and conversation.connection_id=outbox.connection_id and conversation.id=outbox.conversation_id and conversation.kind='conversation'
    left join public.marketplace_account_entries message on message.workspace_id=outbox.workspace_id and message.connection_id=outbox.connection_id and message.parent_id=outbox.conversation_id and message.kind='message' and message.external_id=outbox.external_message_id
    where outbox.workspace_id=p_workspace_id and outbox.connection_id=p_connection_id
    union all
    select 'sync:'||operation.id,'sync',operation.id,'sync',false,operation.state,null::uuid,null::uuid,null::text,null::text,null::text,null::integer,null::text,null::text,
      operation.created_at,coalesce(operation.finished_at,operation.heartbeat_at,operation.started_at,operation.created_at),operation.error_code,null::text
    from public.marketplace_operations operation where operation.workspace_id=p_workspace_id and operation.connection_id=p_connection_id
  ), selected as (
    select * from actions where state in ('queued','running','outcome_unknown')
    union all
    (select * from actions where state not in ('queued','running','outcome_unknown') order by updated_at desc,id desc limit 10)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source,'sourceId',source_id,'kind',kind,'isAutomated',is_automated,'state',state,
    'conversationId',conversation_id,'messageId',message_id,'offerId',offer_id,'partnerName',partner_name,'itemTitle',item_title,
    'priceCents',price_cents,'currency',currency,'textPreview',text_preview,'createdAt',created_at,'updatedAt',updated_at,'errorCode',error_code,'imageUrl',image_url,
    'waitReason',case when state='queued' then case when error_code='dependency_unresolved' then 'dependency_unresolved'
      when not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then 'account_paused'
      else public.marketplace_browser_slot_status(p_workspace_id,p_connection_id,
        public.marketplace_browser_job_reads_directly(source,source_id::text,p_workspace_id,p_connection_id)) end end)
    order by created_at,id),'[]'::jsonb) into v_actions from selected;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'actions',v_actions);
end;
$$;

revoke all on function public.marketplace_connection_ip_ids(uuid,uuid),public.marketplace_browser_job_reads_directly(text,text,uuid,uuid),
  public.marketplace_browser_slot_status(uuid,uuid,boolean),public.marketplace_browser_session_request_chrome(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_connection_ip_ids(uuid,uuid),public.marketplace_browser_job_reads_directly(text,text,uuid,uuid),
  public.marketplace_browser_slot_status(uuid,uuid,boolean),public.marketplace_browser_session_request_chrome(uuid,uuid,bigint) to service_role;
