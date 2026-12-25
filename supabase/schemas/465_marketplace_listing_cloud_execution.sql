-- Cloud-Versuche reservieren den bestehenden Browser und respektieren den physischen Stoppschutz.
alter table public.marketplace_listing_jobs
  add column cloud_browser_session_id uuid references public.marketplace_browser_sessions(public_id) on delete set null,
  add column cloud_worker_id uuid,
  add column cloud_worker_epoch bigint check(cloud_worker_epoch between 1 and 9007199254740991),
  add column attempt_count smallint not null default 0 check(attempt_count>=0);
comment on column public.marketplace_listing_jobs.attempt_count is 'Versuche des laufenden Schritts; beginnt nach bestätigter Löschung eines Relists für die Veröffentlichung neu.';
create index marketplace_listing_jobs_browser_session on public.marketplace_listing_jobs(cloud_browser_session_id);

create or replace function public.marketplace_expire_cloud_listing_attempts(p_workspace_id uuid default null)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(91731,1);
  -- Nur eine begonnene Veröffentlichung kann schon ein neues Inserat erzeugt haben.
  update public.marketplace_listing_jobs job set state='outcome_unknown',error_code='timeout',lease_expires_at=null,finished_at=clock_timestamp()
    where (p_workspace_id is null or workspace_id=p_workspace_id) and execution_mode='cloud' and state='writing'
      and (not snapshot ? 'relistExternalId' or relist_publish_at is not null)
      and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=job.cloud_browser_session_id and state='closed'));
  -- Vorbereitung und Löschung des alten Inserats sind gefahrlos wiederholbar: Fehlt es bereits, erkennt das der
  -- nächste Versuch. Eine abgelaufene Lease allein beweist aber keinen physischen Browserstopp.
  update public.marketplace_listing_jobs job set state=case when attempt_count<2 then 'queued' else 'failed' end,
    error_code=case when attempt_count<2 then null else 'timeout' end,finished_at=case when attempt_count<2 then null else clock_timestamp() end,
    started_at=null,claim_token=null,lease_expires_at=null,absolute_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null
    where (p_workspace_id is null or workspace_id=p_workspace_id) and execution_mode='cloud' and state in ('claimed','writing')
      and (state='claimed' or (snapshot ? 'relistExternalId' and relist_publish_at is null))
      and exists(select 1 from public.marketplace_browser_sessions where public_id=job.cloud_browser_session_id and state='closed');
end;
$$;

create or replace function public.marketplace_cloud_listing_claim(p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_target_id text default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs; v_permission public.marketplace_listing_permissions; v_session public.marketplace_browser_sessions; v_next jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if p_runner_id is null then raise exception 'Auftragskennung fehlt.' using errcode='22023'; end if;
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  perform public.marketplace_expire_cloud_listing_attempts();
  update public.marketplace_listing_jobs job set state='cancelled',error_code='authorization_revoked',lease_expires_at=null
    where execution_mode='cloud' and state in ('queued','paused','claimed') and not (job.state='paused' and job.error_code='editing') and not public.marketplace_listing_job_valid(job);
  update public.marketplace_listing_jobs job set state='paused',error_code='schedule_late'
    where execution_mode='cloud' and state='queued' and public.marketplace_listing_next_step_timing(job,clock_timestamp())='paused';
  if p_target_id is null then
    v_next:=public.marketplace_browser_next_work();
    if v_next is null or v_next->>'kind'<>'listing' then return null; end if;
    p_target_id:=v_next->>'jobId';
  end if;
  if not public.marketplace_browser_job_eligible('listing',p_target_id) then return null; end if;
  select * into v_job from public.marketplace_listing_jobs job where execution_mode='cloud' and state='queued' and public.marketplace_listing_job_valid(job)
    and job.id=p_target_id::bigint and public.marketplace_browser_slot_status(job.workspace_id,job.connection_id) is null
    and public.marketplace_listing_next_step_timing(job,clock_timestamp())='due'
    order by scheduled_at nulls first,created_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  select * into v_permission from public.marketplace_listing_permissions where id=v_job.permission_id for update;
  perform public.marketplace_bind_relisting_entry(v_job);
  insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,worker_id,worker_epoch,heartbeat_at,absolute_expires_at)
    values(v_job.workspace_id,v_job.connection_id,v_job.requested_by,v_permission.provider_profile_id,clock_timestamp()+interval '90 seconds',p_worker_id,p_worker_epoch,clock_timestamp(),clock_timestamp()+interval '10 minutes') returning * into v_session;
  update public.marketplace_listing_jobs set state='claimed',claim_token=gen_random_uuid(),lease_expires_at=v_session.expires_at,absolute_expires_at=v_session.absolute_expires_at,
    cloud_browser_session_id=v_session.public_id,cloud_worker_id=p_worker_id,cloud_worker_epoch=p_worker_epoch,attempt_count=attempt_count+1 where id=v_job.id returning * into v_job;
  return jsonb_build_object('jobId',v_job.id::text,'claimToken',v_job.claim_token,'workspaceId',v_job.workspace_id,'connectionId',v_job.connection_id,'userId',v_job.requested_by,
    'workerId',p_worker_id,'workerEpoch',p_worker_epoch,'runnerId',p_runner_id,'authorizationVersion',v_job.authorization_version,'externalAccountId',v_job.external_account_id,
    'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at,'action',v_job.action,'snapshot',(v_job.snapshot-'favoriteDiscountPercent') || case when v_job.snapshot ? 'relistExternalId' then jsonb_build_object('relistStage',case when v_job.relist_publish_at is null then 'delete' else 'publish' end) else '{}'::jsonb end);
end;
$$;

create or replace function public.marketplace_cloud_listing_check(p_workspace_id uuid,p_connection_id uuid,p_job_id text,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs; v_session public.marketplace_browser_sessions; v_inactive jsonb:='{"active":false,"sessionId":null,"expiresAt":null,"absoluteExpiresAt":null}';
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return v_inactive; end if;
  select * into v_job from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_job_id::bigint and execution_mode='cloud'
    and claim_token=p_claim_token and cloud_worker_id=p_worker_id and cloud_worker_epoch=p_worker_epoch and state in ('claimed','writing')
    and lease_expires_at>clock_timestamp() and absolute_expires_at>clock_timestamp() for update;
  if not found or not public.marketplace_listing_job_valid(v_job) then return v_inactive; end if;
  if v_job.state='claimed' and public.marketplace_listing_next_step_timing(v_job,clock_timestamp())<>'due' then
    update public.marketplace_listing_jobs set state='paused',error_code='schedule_late',lease_expires_at=null where id=v_job.id;
    return v_inactive;
  end if;
  select * into v_session from public.marketplace_browser_sessions where public_id=v_job.cloud_browser_session_id and workspace_id=p_workspace_id and connection_id=p_connection_id
    and started_by=v_job.requested_by and worker_id=p_worker_id and worker_epoch=p_worker_epoch and state='active' and expires_at>clock_timestamp()
    and absolute_expires_at=v_job.absolute_expires_at and absolute_expires_at>clock_timestamp()
    and provider_profile_id=(select provider_profile_id from public.marketplace_listing_permissions where id=v_job.permission_id) for update;
  if not found then return v_inactive; end if;
  update public.marketplace_browser_sessions set heartbeat_at=clock_timestamp(),expires_at=least(clock_timestamp()+interval '90 seconds',absolute_expires_at) where id=v_session.id returning * into v_session;
  update public.marketplace_listing_jobs set lease_expires_at=v_session.expires_at where id=v_job.id;
  return jsonb_build_object('active',true,'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at);
end;
$$;

create or replace function public.marketplace_cloud_listing_begin(p_workspace_id uuid,p_connection_id uuid,p_job_id text,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if public.marketplace_cloud_listing_check(p_workspace_id,p_connection_id,p_job_id,p_claim_token,p_worker_id,p_worker_epoch)->>'active'<>'true' then raise exception 'Inseratversuch ungültig.' using errcode='42501'; end if;
  update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_job_id::bigint and claim_token=p_claim_token and state='claimed' and started_at is null;
  if not found then raise exception 'Inseratversuch wurde bereits begonnen oder beendet.' using errcode='42501'; end if;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.marketplace_cloud_listing_finish(p_workspace_id uuid,p_connection_id uuid,p_job_id text,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_result jsonb,p_stage text default null,
  p_can_continue boolean default false,p_is_retryable boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs; v_continues boolean;
begin
  if p_stage is not null and p_stage !~ '^[a-z_]{1,40}$' then raise exception 'Ungültiger Schritt.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  -- Späte Belege benötigen die ursprüngliche Kennung; neue Schreibaktionen bleiben gesperrt.
  select * into v_job from public.marketplace_listing_jobs where workspace_id=p_workspace_id and id=p_job_id::bigint and execution_mode='cloud'
    and (connection_id=p_connection_id or (connection_id is null and snapshot->>'connectionId'=p_connection_id::text))
    and claim_token=p_claim_token and cloud_worker_id=p_worker_id and cloud_worker_epoch=p_worker_epoch for update;
  if not found then raise exception 'Inseratversuch ungültig.' using errcode='42501'; end if;
  if p_result->>'outcome'='relisting_deleted' then
    if v_job.provider_result=p_result then return public.marketplace_listing_job_document(v_job); end if;
    if (select count(*) from jsonb_object_keys(p_result))<>4 or p_result->>'externalId' is distinct from v_job.snapshot->>'relistExternalId'
      or p_result->>'externalAccountId' is distinct from v_job.external_account_id or p_result->>'verifiedAt' is null
      or (p_result->>'verifiedAt')::timestamptz > clock_timestamp()+interval '1 minute' or (p_result->>'verifiedAt')::timestamptz < v_job.started_at-interval '1 minute'
      or v_job.started_at is null or v_job.state not in ('writing','outcome_unknown') or v_job.relist_publish_at is not null then
      raise exception 'Ungültiger Löschbeleg.' using errcode='22023';
    end if;
    -- Inhalt und Position der ursprünglichen Karte bleiben bis zur bestätigten Neuverknüpfung erhalten.
    perform public.marketplace_bind_relisting_entry(v_job);
    update public.marketplace_listing_drafts set relist_deleted_at=(p_result->>'verifiedAt')::timestamptz,relist_deleted_account_id=v_job.external_account_id where id=v_job.draft_id;
    -- Ohne spätere Veröffentlichung macht derselbe Browser weiter; die fertige Maske bleibt dabei geöffnet.
    v_continues:=coalesce(p_can_continue,false) and v_job.state='writing' and v_job.scheduled_at is null and v_job.relist_delay_seconds=0
      and v_job.lease_expires_at>clock_timestamp();
    update public.marketplace_listing_jobs set state=case when v_continues then 'claimed' else 'queued' end,error_code=null,started_at=null,
      lease_expires_at=case when v_continues then lease_expires_at end,attempt_count=case when v_continues then 1 else 0 end,
      relist_publish_at=coalesce(scheduled_at,clock_timestamp()+make_interval(secs=>relist_delay_seconds)),provider_result=p_result
      where id=v_job.id returning * into v_job;
    return public.marketplace_listing_job_document(v_job);
  end if;
  -- Ein technischer Aussetzer vor dem Veröffentlichen wird genau einmal von vorn versucht.
  if p_is_retryable and p_result->>'outcome'='failed' then
    if v_job.state='queued' then return public.marketplace_listing_job_document(v_job); end if;
    if v_job.state in ('claimed','writing') and v_job.attempt_count<2 and public.marketplace_listing_job_valid(v_job) then
      update public.marketplace_listing_jobs set state='queued',error_code=null,stage=p_stage,started_at=null,lease_expires_at=null
        where id=v_job.id returning * into v_job;
      return public.marketplace_listing_job_document(v_job);
    end if;
  end if;
  -- Der Schritt eines gescheiterten Versuchs steht vor dem Statuswechsel fest, damit ihn das
  -- Fehlerprotokoll der Administration mit übernimmt.
  if p_stage is not null and p_result->>'outcome' in ('failed','outcome_unknown') then
    update public.marketplace_listing_jobs set stage=p_stage where id=v_job.id returning * into v_job;
  end if;
  return public.marketplace_listing_finish_job(v_job,p_result);
end;
$$;

revoke all on function public.marketplace_expire_cloud_listing_attempts(uuid),public.marketplace_cloud_listing_claim(uuid,bigint,uuid,text),public.marketplace_cloud_listing_check(uuid,uuid,text,uuid,uuid,bigint),public.marketplace_cloud_listing_begin(uuid,uuid,text,uuid,uuid,bigint),public.marketplace_cloud_listing_finish(uuid,uuid,text,uuid,uuid,bigint,jsonb,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_expire_cloud_listing_attempts(uuid),public.marketplace_cloud_listing_claim(uuid,bigint,uuid,text),public.marketplace_cloud_listing_check(uuid,uuid,text,uuid,uuid,bigint),public.marketplace_cloud_listing_begin(uuid,uuid,text,uuid,uuid,bigint),public.marketplace_cloud_listing_finish(uuid,uuid,text,uuid,uuid,bigint,jsonb,text,boolean,boolean) to service_role;
