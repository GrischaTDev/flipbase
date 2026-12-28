-- Browserplätze: Betreibergrenze, bestätigte Hostgrenze und Vergabe an Chrome und direkte Leseaufträge.

create table public.marketplace_browser_pool_settings (
  id bigint generated always as identity primary key check (id=1),
  max_browsers integer not null default 2 check (max_browsers between 1 and 8),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  -- Direkte Leseaufträge belegen keinen Chrome-Platz, bis sie ausdrücklich einen anfordern.
  max_direct_reads integer not null default 4 check (max_direct_reads between 1 and 8)
);
comment on table public.marketplace_browser_pool_settings is 'Betreibergrenze des gemeinsamen Cloud-Browserpools; die kleinere bestätigte Hostgrenze gilt.';
insert into public.marketplace_browser_pool_settings(id) overriding system value values(1);
create index marketplace_browser_pool_settings_user on public.marketplace_browser_pool_settings(updated_by);
alter table public.marketplace_browser_pool_settings enable row level security;
revoke all on public.marketplace_browser_pool_settings from public,anon,authenticated;
grant select on public.marketplace_browser_pool_settings to authenticated;
grant all on public.marketplace_browser_pool_settings to service_role;
revoke all on sequence public.marketplace_browser_pool_settings_id_seq from public,anon,authenticated;
grant usage,select on sequence public.marketplace_browser_pool_settings_id_seq to service_role;
create policy "Betreiber lesen Browserkapazität" on public.marketplace_browser_pool_settings for select to authenticated using ((select public.is_platform_operator()));
create policy "Worker liest Browserkapazität" on public.marketplace_browser_pool_settings for select to service_role using (true);
create policy "Worker legt Browserkapazität an" on public.marketplace_browser_pool_settings for insert to service_role with check (true);
create policy "Worker ändert Browserkapazität" on public.marketplace_browser_pool_settings for update to service_role using (true) with check (true);
create policy "Worker löscht Browserkapazität" on public.marketplace_browser_pool_settings for delete to service_role using (true);
alter table public.marketplace_worker_runtime
  add column broker_capacity integer not null default 0 check(broker_capacity between 0 and 8),
  add column broker_capacity_verified_at timestamptz;
alter table public.marketplace_browser_sessions
  add column uses_chrome boolean not null default true,
  add column chrome_requested_at timestamptz;

create or replace function public.marketplace_set_browser_pool_size(p_max_browsers integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  if not public.is_platform_operator() then raise exception 'Nur Betreiber dürfen die Browserkapazität ändern' using errcode='42501'; end if;
  if p_max_browsers is null or p_max_browsers not between 1 and 8 then raise exception 'Ungültige Browserkapazität' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  update public.marketplace_browser_pool_settings set max_browsers=p_max_browsers,updated_at=clock_timestamp(),updated_by=(select auth.uid()) where id=1;
  return jsonb_build_object('maxBrowsers',p_max_browsers);
end;
$$;
revoke all on function public.marketplace_set_browser_pool_size(integer) from public,anon,authenticated;
grant execute on function public.marketplace_set_browser_pool_size(integer) to authenticated,service_role;

create or replace function public.marketplace_browser_capacity_report(p_worker_id uuid,p_worker_epoch bigint,p_capacity integer)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_capacity is null or p_capacity not between 0 and 8 then raise exception 'Ungültige Hostkapazität' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  update public.marketplace_worker_runtime set broker_capacity=p_capacity,broker_capacity_verified_at=clock_timestamp()
    where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp();
  return found;
end;
$$;
revoke all on function public.marketplace_browser_capacity_report(uuid,bigint,integer) from public,anon,authenticated;
grant execute on function public.marketplace_browser_capacity_report(uuid,bigint,integer) to service_role;

create or replace function public.marketplace_browser_effective_capacity()
returns integer language sql stable security invoker set search_path='' as $$
  select coalesce((select least(settings.max_browsers,runtime.broker_capacity)
    from public.marketplace_browser_pool_settings settings cross join public.marketplace_worker_runtime runtime
    where settings.id=1 and runtime.id=1 and runtime.expires_at>statement_timestamp()
      and runtime.broker_capacity_verified_at>statement_timestamp()-interval '45 seconds'),0);
$$;
revoke all on function public.marketplace_browser_effective_capacity() from public,anon,authenticated;
grant execute on function public.marketplace_browser_effective_capacity() to service_role;

-- Während eines Wechsels sind alte und neue IP belegt. Konten ohne hinterlegte IP teilen sich die Serveradresse (0).
create or replace function public.marketplace_connection_ip_ids(p_workspace_id uuid,p_connection_id uuid)
returns bigint[] language sql stable security invoker set search_path='' as $$
  select coalesce((select nullif(array_remove(array[setup.cloud_ip_id,setup.move_target_id],null),'{}') from public.marketplace_cloud_setups setup
    where setup.workspace_id=p_workspace_id and setup.connection_id=p_connection_id and setup.state<>'cancelled'),array[0]::bigint[]);
$$;
revoke all on function public.marketplace_connection_ip_ids(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_connection_ip_ids(uuid,uuid) to service_role;

-- Versandscheine einschließlich Nachprüfungen verwenden nur Direktplätze.
-- Für die übrigen Direktabrufe bleibt die eigene Konto-IP Voraussetzung.
create or replace function public.marketplace_browser_job_reads_directly(p_kind text,p_job_id text,p_workspace_id uuid,p_connection_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select case when p_kind='sync' then not public.marketplace_connection_ip_ids(p_workspace_id,p_connection_id) @> array[0]::bigint[]
    when p_kind='account_action' then exists(
      select 1 from public.marketplace_account_actions a
      where a.workspace_id=p_workspace_id and a.connection_id=p_connection_id and a.public_id::text=p_job_id and (
        a.kind='shipping_label_request'
        or (a.kind='outcome_reconcile' and exists(
          select 1 from public.marketplace_account_actions parent where parent.public_id=a.reconciliation_action_id
            and parent.workspace_id=a.workspace_id and parent.connection_id=a.connection_id and parent.kind='shipping_label_request'))
        or (a.kind in ('conversations_read','listing_state_read') and not a.is_write
          and not public.marketplace_connection_ip_ids(p_workspace_id,p_connection_id) @> array[0]::bigint[])
      ))
    else false end;
$$;
revoke all on function public.marketplace_browser_job_reads_directly(text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_browser_job_reads_directly(text,text,uuid,uuid) to service_role;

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
revoke all on function public.marketplace_browser_slot_status(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_browser_slot_status(uuid,uuid,boolean) to service_role;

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
revoke all on function public.marketplace_browser_session_request_chrome(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_browser_session_request_chrome(uuid,uuid,bigint) to service_role;

create or replace function public.marketplace_notify_waiting_account_actions()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_account record;
begin
  if tg_table_name='marketplace_browser_sessions' and tg_op='UPDATE' then
    if new.state=old.state then return new; end if;
  elsif tg_table_name='marketplace_worker_runtime' and tg_op='UPDATE' then
    if new.broker_capacity=old.broker_capacity and old.broker_capacity_verified_at>clock_timestamp()-interval '45 seconds' then return new; end if;
  end if;
  for v_account in select distinct workspace_id,connection_id from public.marketplace_account_actions where state='queued' loop
    perform realtime.send(jsonb_build_object('workspaceId',v_account.workspace_id,'connectionId',v_account.connection_id),
      'account_actions_changed','workspace:'||v_account.workspace_id::text||':marketplace_account:'||v_account.connection_id::text,true);
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.marketplace_notify_waiting_account_actions() from public,anon,authenticated;
grant execute on function public.marketplace_notify_waiting_account_actions() to service_role;
create trigger marketplace_notify_waiting_account_sessions after insert or update or delete on public.marketplace_browser_sessions for each row execute function public.marketplace_notify_waiting_account_actions();
create trigger marketplace_notify_waiting_account_capacity after update on public.marketplace_browser_pool_settings for each row execute function public.marketplace_notify_waiting_account_actions();
create trigger marketplace_notify_waiting_account_host_capacity after update on public.marketplace_worker_runtime for each row execute function public.marketplace_notify_waiting_account_actions();
