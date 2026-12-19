-- Messprotokoll der Vinted-Abrufe: direkter Abruf gegen Chrome-Abgleich.
-- Neue Tabelle vinted_request_runs mit Zeitpunkt, Weg, Ergebnis, Dauer und Serverlast je Lauf.
-- Keine Zugangsdaten, keine Inserat- oder Nachrichteninhalte. Aufbewahrung: 30 Tage.

create table public.vinted_request_runs (
  id bigint generated always as identity primary key,
  -- Kennung des Laufs beim Absender; wiederholtes Senden legt nichts doppelt an.
  run_key text not null unique check (char_length(run_key) between 1 and 200),
  started_at timestamptz not null,
  account_label text not null check (char_length(account_label) between 1 and 120),
  method text not null check (method in ('direct', 'browser')),
  result text not null check (result ~ '^[a-z_]{1,40}$'),
  duration_ms integer check (duration_ms >= 0),
  cpu_ms integer check (cpu_ms >= 0),
  memory_bytes bigint check (memory_bytes >= 0),
  server_cores smallint check (server_cores > 0),
  requests jsonb not null default '[]'::jsonb check (jsonb_typeof(requests) = 'array' and octet_length(requests::text) <= 8192),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 2048)
);
comment on table public.vinted_request_runs is
  'Messprotokoll der Vinted-Abrufe mit Weg (direkt oder Chrome), Ergebnis, Dauer und Serverlast; 30 Tage, ohne Inhalte oder Zugangsdaten. Nur Betreiber lesen.';
create index vinted_request_runs_time on public.vinted_request_runs (started_at desc, id desc);
create index vinted_request_runs_account on public.vinted_request_runs (account_label, started_at desc, id desc);

alter table public.vinted_request_runs enable row level security;
revoke all on public.vinted_request_runs from public, anon, authenticated, service_role;
grant select on public.vinted_request_runs to authenticated;
revoke all on sequence public.vinted_request_runs_id_seq from public, anon, authenticated, service_role;
create policy "Betreiber lesen das Vinted-Messprotokoll" on public.vinted_request_runs
  for select to authenticated using ((select public.is_platform_operator()));

-- Einziger Schreibweg, nur für Serverdienste.
create or replace function public.vinted_request_runs_record(p_runs jsonb)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_runs) is distinct from 'array' or jsonb_array_length(p_runs) > 200 then
    raise exception 'Ungültige Messwerte' using errcode = '22023';
  end if;
  insert into public.vinted_request_runs (run_key, started_at, account_label, method, result, duration_ms, cpu_ms, memory_bytes, server_cores, requests, detail)
  select r.run_key, r.started_at, r.account_label, r.method, r.result, r.duration_ms, r.cpu_ms, r.memory_bytes, r.server_cores,
    coalesce(r.requests, '[]'::jsonb), coalesce(r.detail, '{}'::jsonb)
  from jsonb_to_recordset(p_runs) as r(run_key text, started_at timestamptz, account_label text, method text, result text,
    duration_ms integer, cpu_ms integer, memory_bytes bigint, server_cores smallint, requests jsonb, detail jsonb)
  on conflict (run_key) do nothing;
  get diagnostics v_count = row_count;
  delete from public.vinted_request_runs where started_at < now() - interval '30 days';
  -- Nur ein Hinweis ohne Messwerte. Die Seite liest die Liste danach mit eigener Rechteprüfung.
  if v_count > 0 then
    perform realtime.send('{}'::jsonb, 'runs_changed', 'platform:vinted_request_runs:all', true);
  end if;
  return v_count;
end;
$$;
revoke all on function public.vinted_request_runs_record(jsonb) from public, anon, authenticated;
grant execute on function public.vinted_request_runs_record(jsonb) to service_role;

create policy "Betreiber empfangen Hinweise zu Vinted-Abrufen" on realtime.messages for select to authenticated
  using (extension='broadcast' and topic=(select realtime.topic())
    -- Die Beitrittsprüfung von Realtime hat keine Nutzdaten und kein Private-Kennzeichen.
    and (private is true or (event is null and payload is null))
    and topic='platform:vinted_request_runs:all'
    and (select public.is_platform_operator()));

-- Vergleich beider Wege und alle Blockaden im Zeitraum. Einzeln geöffnete Chats (`anlass`) zählen mit,
-- verfälschen aber nicht die mittlere Dauer der Abgleiche.
-- Serverlast: verbrauchte CPU-Zeit im Verhältnis zur Laufzeit aller Kerne während des Laufs.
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
revoke all on function public.vinted_request_runs_summary(integer) from public, anon, service_role;
grant execute on function public.vinted_request_runs_summary(integer) to authenticated;

-- Stand je Konto: nächster Abgleich, laufender Auftrag und die letzten Läufe ohne Einzelabrufe.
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
revoke all on function public.vinted_request_accounts() from public, anon, service_role;
grant execute on function public.vinted_request_accounts() to authenticated;
