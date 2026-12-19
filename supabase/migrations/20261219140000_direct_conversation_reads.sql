-- Chats direkt lesen: Ein neuer Abruf ersetzt wartende Abrufe desselben Nutzers.
-- Betrifft marketplace_account_actions (neuer Trigger) sowie vinted_request_runs_summary und
-- vinted_request_accounts. Keine Änderung bestehender Daten oder Rechte.

-- Wer schnell zwischen Chats wechselt, braucht nur den zuletzt geöffneten. Ein neuer Abruf ersetzt
-- deshalb die noch wartenden desselben Nutzers, auch bei anderen Konten; ein laufender endet regulär.
-- Das Anlegen hält bereits die gemeinsame Warteschlangensperre.
create or replace function public.marketplace_supersede_conversation_reads()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  update public.marketplace_account_actions set state='cancelled',error_code='superseded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
    where workspace_id=new.workspace_id and requested_by=new.requested_by and kind='conversations_read' and state='queued' and id<>new.id;
  return null;
end;
$$;
revoke all on function public.marketplace_supersede_conversation_reads() from public,anon,authenticated,service_role;
create trigger marketplace_supersede_conversation_reads after insert on public.marketplace_account_actions
  for each row when (new.kind='conversations_read') execute function public.marketplace_supersede_conversation_reads();

create or replace function public.vinted_request_runs_summary(p_hours integer default 24)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz;
  v_width interval;
  v_midnight timestamptz;
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  if p_hours is null or p_hours not between 1 and 720 then raise exception 'Ungültiger Zeitraum' using errcode = '22023'; end if;
  v_since := statement_timestamp() - make_interval(hours => p_hours);
  -- Rund 25 bis 30 Abschnitte je Zeitraum, ausgerichtet an Mitternacht in Deutschland.
  v_width := case when p_hours <= 6 then interval '15 minutes' when p_hours <= 24 then interval '1 hour'
    when p_hours <= 168 then interval '6 hours' else interval '1 day' end;
  v_midnight := date_trunc('day', statement_timestamp() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
  return jsonb_build_object(
    'bucketMinutes', extract(epoch from v_width)::integer / 60,
    -- Ein ablaufender Zugang ist kein Fehler: Chrome übernimmt diesen Lauf planmäßig.
    'buckets', (
      select jsonb_agg(jsonb_build_object('startedAt', b.started_at, 'direct', b.direct, 'browser', b.browser, 'problems', b.problems) order by b.started_at)
      from (
        select g.started_at,
          count(*) filter (where r.result = 'ok' and r.method = 'direct') as direct,
          count(*) filter (where r.result = 'ok' and r.method = 'browser') as browser,
          count(*) filter (where r.result not in ('ok', 'token_short')) as problems
        from generate_series(date_bin(v_width, v_since, v_midnight), statement_timestamp(), v_width) as g(started_at)
        left join public.vinted_request_runs r on r.started_at >= greatest(g.started_at, v_since) and r.started_at < g.started_at + v_width
        group by g.started_at) b),
    'methods', coalesce((
      select jsonb_object_agg(m.method, jsonb_build_object('runs', m.runs, 'succeeded', m.succeeded, 'durationMs', m.duration_ms,
        'cpuMs', m.cpu_ms, 'serverLoadPercent', m.load_percent, 'memoryBytes', m.memory_bytes))
      from (
        select r.method, count(*) as runs, count(*) filter (where r.result = 'ok') as succeeded,
          round(percentile_cont(0.5) within group (order by r.duration_ms) filter (where r.result = 'ok' and not r.detail ? 'anlass')) as duration_ms,
          round(percentile_cont(0.5) within group (order by r.cpu_ms) filter (where r.result = 'ok')) as cpu_ms,
          round((100.0 * sum(r.cpu_ms) filter (where r.result = 'ok' and r.duration_ms > 0 and r.server_cores is not null)
            / nullif(sum(r.duration_ms::bigint * r.server_cores) filter (where r.result = 'ok' and r.cpu_ms is not null), 0))::numeric, 1) as load_percent,
          max(r.memory_bytes) as memory_bytes
        from public.vinted_request_runs r where r.started_at >= v_since group by r.method) m), '{}'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('accountLabel', b.account_label, 'startedAt', b.started_at, 'endedAt', b.ended_at, 'attempts', b.attempts)
        order by b.started_at desc)
      from (
        -- Jede Folge blockierter Läufe endet mit dem nächsten erfolgreichen direkten Lauf.
        select s.account_label, min(s.started_at) filter (where s.result in ('blocked', 'rate_limited')) as started_at,
          (select min(n.started_at) from public.vinted_request_runs n where n.method = 'direct' and n.account_label = s.account_label
            and n.result = 'ok' and n.started_at > max(s.started_at) filter (where s.result in ('blocked', 'rate_limited'))) as ended_at,
          count(*) filter (where s.result in ('blocked', 'rate_limited')) as attempts
        from (
          select r.account_label, r.started_at, r.result,
            count(*) filter (where r.result = 'ok') over (partition by r.account_label order by r.started_at, r.id) as series
          from public.vinted_request_runs r where r.method = 'direct' and r.started_at >= v_since) s
        group by s.account_label, s.series
        having count(*) filter (where s.result in ('blocked', 'rate_limited')) > 0) b), '[]'::jsonb));
end;
$$;

create or replace function public.vinted_request_accounts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'label', c.display_name, 'enabled', s.enabled, 'intervalMinutes', s.interval_minutes,
      'nextDueAt', s.next_due_at, 'pausedReason', s.paused_reason,
      'activity', (select o.state from public.marketplace_operations o
        where o.workspace_id = c.workspace_id and o.connection_id = c.id and o.state in ('queued', 'running')),
      'runs', coalesce((
        select jsonb_agg(to_jsonb(r) order by r.started_at desc, r.id desc)
        from (
          select v.id, v.started_at, v.account_label, v.method, v.result, v.duration_ms, v.cpu_ms, v.memory_bytes, v.server_cores
          from public.vinted_request_runs v where v.account_label = c.display_name and not v.detail ? 'anlass'
          order by v.started_at desc, v.id desc limit 30) r), '[]'::jsonb)) order by lower(c.display_name), c.id)
    from public.marketplace_sync_schedules s
    join public.marketplace_connections c on c.workspace_id = s.workspace_id and c.id = s.connection_id
    where c.marketplace = 'vinted' and c.execution_mode = 'cloud' and (s.enabled or s.paused_reason is not null)), '[]'::jsonb);
end;
$$;
