-- Zweck: Inserieren und Neu einstellen ohne unnötige Zwischenstände.
-- 1. Nach der bestätigten Löschung veröffentlicht derselbe Browserlauf sofort weiter, sofern weder Termin
--    noch Wartezeit gewählt sind.
-- 2. Ein technischer Aussetzer vor dem Veröffentlichen wird einmal wiederholt. „Unklar“ endet ein Auftrag nur
--    noch, wenn die Veröffentlichung bereits begonnen hatte.
-- 3. Die Verspätungsregel gilt nur für gewählte Termine, damit ein gelöschtes Inserat nicht liegen bleibt.
-- 4. Ein ungeklärtes Relist lässt sich nach eigener Kontrolle zuordnen oder fortsetzen. Zuordnen, Freigeben
--    und Verwerfen gelten wie das Inserieren selbst auch für berechtigte Mitarbeiter.
-- Betroffen: public.marketplace_listing_jobs (neu: attempt_count, entfällt: cloud_runner_id) und die unten
-- ersetzten Funktionen. cloud_runner_id wurde nur geschrieben und nie gelesen; Aufträge bleiben unverändert.
-- Die alte Signatur von marketplace_cloud_listing_finish weicht, damit benannte Aufrufe eindeutig bleiben.
-- Reihenfolge wie im Betrieb: zuerst die gemeinsame Auftragssperre, dann die Tabelle.

set local lock_timeout='15s';
select pg_advisory_xact_lock(91731,1);

alter table public.marketplace_listing_jobs
  add column attempt_count smallint not null default 0 check(attempt_count>=0);
comment on column public.marketplace_listing_jobs.attempt_count is 'Versuche des laufenden Schritts; beginnt nach bestätigter Löschung eines Relists für die Veröffentlichung neu.';

create or replace function public.marketplace_listing_next_step_timing(p_job public.marketplace_listing_jobs,p_now timestamptz)
returns text language sql immutable security invoker set search_path='' as $$
  select case when timing='not_due' and p_job.snapshot ? 'relistExternalId' and p_job.relist_publish_at is null then 'due' else timing end
  from (select public.marketplace_listing_job_timing(coalesce(p_job.relist_publish_at,p_job.scheduled_at),
    case when p_job.scheduled_at is null then 'publish_when_available' else p_job.late_policy end,p_now) as timing) schedule;
$$;

revoke all on function public.marketplace_listing_next_step_timing(public.marketplace_listing_jobs,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_listing_next_step_timing(public.marketplace_listing_jobs,timestamptz) to service_role;

create or replace function public.marketplace_read_listing_jobs(p_workspace_id uuid,p_draft_id text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_items jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
  perform public.marketplace_expire_local_listing_attempts(p_workspace_id);
  perform public.marketplace_expire_cloud_listing_attempts(p_workspace_id);
  if p_draft_id is not null and (p_draft_id !~ '^[1-9][0-9]{0,18}$' or not exists(
    select 1 from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=p_draft_id::bigint)) then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  update public.marketplace_listing_jobs job set
    state=case when job.state='writing' then 'outcome_unknown' else 'cancelled' end,
    error_code='authorization_revoked'
    where job.workspace_id=p_workspace_id and job.state in ('queued','paused','claimed','writing')
      and not public.team_listing_permission_valid(job.permission_id,job.requested_by,job.authorization_version);
  update public.marketplace_listing_jobs job set state='paused',error_code='schedule_late'
    where job.workspace_id=p_workspace_id and job.state='queued'
      and public.marketplace_listing_next_step_timing(job,clock_timestamp())='paused';
  select coalesce(jsonb_agg(public.marketplace_listing_job_document(job) order by job.created_at desc,job.id desc),'[]'::jsonb)
    into v_items from (select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id
      and (p_draft_id is null or draft_id=p_draft_id::bigint) order by created_at desc,id desc limit 50) job;
  return jsonb_build_object('items',v_items);
end;
$$;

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
    or v_job.state<>'outcome_unknown' or v_job.error_code is distinct from 'provider_unconfirmed_save_response'
    or v_job.external_id is not null or v_job.started_at is null or v_job.finished_at is null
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
      and entry.body->>'publicationState' in ('active','processing')
      and entry.observed_at between greatest(v_job.finished_at,clock_timestamp()-interval '1 day') and clock_timestamp()+interval '5 minutes'
      and item.first_seen_at between v_job.started_at and v_job.finished_at+interval '30 minutes'
      and entry.body->>'title'=v_content->>'title' and entry.body->>'textState'='loaded'
      and entry.body->>'text'=v_content->>'description'
      and entry.body->'price'=to_jsonb((v_content->>'priceCents')::numeric/100)
      and entry.body->>'currency'=v_content->>'currency'
      and entry.body#>'{listingContent,categoryId}'=v_content->'categoryId'
      and (v_content->>'brandId' is null or entry.body#>'{listingContent,brandId}'=v_content->'brandId')
      and (v_content->>'sizeId' is null or entry.body#>'{listingContent,sizeId}'=v_content->'sizeId')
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
  v_observed:=v_entry.observed_at;
  perform public.marketplace_listing_finish_job(v_job,jsonb_build_object(
    'outcome','confirmed','action','publish','externalId',v_entry.external_id,'externalAccountId',v_job.external_account_id,
    'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(v_observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  if v_job.snapshot ? 'relistExternalId' then
    update public.marketplace_listing_jobs set relist_imported_at=v_observed where id=v_job.id;
  end if;
  select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
  return jsonb_build_object('status','confirmed','job',public.marketplace_listing_job_document(v_job));
end;
$$;

create or replace function public.marketplace_discard_uncertain_listing_draft(
  p_workspace_id uuid, p_id text, p_expected_revision bigint, p_job_id text, p_expected_job_version bigint
)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  v_draft public.marketplace_listing_drafts;
  v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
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
    or v_job.external_id is not null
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
      and entry.external_id is distinct from v_job.snapshot->>'relistExternalId'
      and lower(btrim(regexp_replace(entry.body->>'title','[[:space:]]+',' ','g')))=v_title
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
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_cloud_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version));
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

drop function public.marketplace_cloud_listing_finish(uuid,uuid,text,uuid,uuid,bigint,jsonb,text);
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

revoke all on function public.marketplace_cloud_listing_finish(uuid,uuid,text,uuid,uuid,bigint,jsonb,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_listing_finish(uuid,uuid,text,uuid,uuid,bigint,jsonb,text,boolean,boolean) to service_role;

-- Erst nach dem Ersetzen beider schreibenden Funktionen entfernen.
alter table public.marketplace_listing_jobs drop column cloud_runner_id;
