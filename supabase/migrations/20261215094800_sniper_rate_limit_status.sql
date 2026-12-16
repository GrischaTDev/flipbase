alter table public.sniper_runtime_status add column vinted_rate_limited_until timestamptz;

create or replace function public.platform_error_log_feed_bot()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_event bigint;
begin
  if new.vinted_rate_limited_until is not null and
      (tg_op = 'INSERT' or old.vinted_rate_limited_until is distinct from new.vinted_rate_limited_until) then
    -- The singleton runtime row serializes this trigger. Coalesce only HTTP 429
    -- pauses, not genuine failures; keep the first timestamp and latest count.
    select id into v_event from public.platform_error_events
      where area = 'feed_bot' and code = 'vinted_rate_limited'
        and occurred_at > v_now - interval '15 minutes'
      order by occurred_at desc, id desc limit 1;
    if found then
      update public.platform_error_events
        set detail = jsonb_build_object('count', coalesce((detail->>'count')::int, 1) + 1,
          'last_at', v_now, 'until', new.vinted_rate_limited_until)
        where id = v_event;
    else
      perform public.platform_record_error('feed_bot','warning',tg_table_name,'vinted_rate_limited',
        'Vinted begrenzt die Anfragen; der Feed wartet bis zur nächsten erlaubten Abfrage.',
        null,null,null,null,jsonb_build_object('count',1,'last_at',v_now,'until',new.vinted_rate_limited_until));
    end if;
  end if;
  if new.last_cycle_error is not null and (tg_op = 'INSERT' or old.last_cycle_error is distinct from new.last_cycle_error) then
    perform public.platform_record_error('feed_bot','error',tg_table_name,'cycle_error',new.last_cycle_error,null,null,null,null,'{}'::jsonb);
  end if;
  return null;
end;
$$;

drop trigger platform_error_log on public.sniper_runtime_status;
create trigger platform_error_log after insert or update of last_cycle_error, vinted_rate_limited_until on public.sniper_runtime_status
  for each row execute function public.platform_error_log_feed_bot();

create or replace function public.platform_system_health()
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
begin
    if not public.is_platform_operator() then
        raise exception 'Nur Betreiber duerfen den Systemzustand lesen'
            using errcode = '42501';
    end if;

    return jsonb_build_object(
        'checkedAt', now(),
        'marketplaceWorker', (
            select jsonb_build_object(
                'heartbeatAt', runtime.heartbeat_at,
                'expiresAt', runtime.expires_at
            )
            from public.marketplace_worker_runtime as runtime
            where runtime.id = 1
        ),
        'feedBot', (
            select jsonb_build_object(
                'reportedAt', status.reported_at,
                'requestsLastMinute', status.requests_last_minute,
                'rejectedLastMinute', status.rejected_last_minute,
                'requestBudget', status.request_budget,
                'lastCycleError', status.last_cycle_error,
                'vintedRateLimitedUntil', status.vinted_rate_limited_until,
                'vintedLastSuccessAt', status.vinted_last_success_at
            )
            from public.sniper_runtime_status as status
            where status.id = 1
        ),
        'pushWorker', (
            select jsonb_build_object(
                'reportedAt', push.reported_at,
                'enabled', push.enabled,
                'waiting', push.waiting,
                'retry', push.retry,
                'configurationError', push.configuration_error
            )
            from public.push_worker_runtime_status as push
            where push.id = 1
        ),
        'storage', (
            select jsonb_build_object(
                'reportedAt', storage.reported_at,
                'totalBytes', storage.total_bytes,
                'usedBytes', storage.used_bytes
            )
            from public.server_storage_status as storage
            where storage.id = 1
        ),
        'operationsLastHour', (
            select jsonb_build_object(
                'queued', count(*) filter (where operation.state = 'queued'),
                'running', count(*) filter (where operation.state = 'running'),
                'succeeded', count(*) filter (where operation.state = 'succeeded'),
                'failed', count(*) filter (where operation.state = 'failed')
            )
            from public.marketplace_operations as operation
            where operation.created_at >= now() - interval '1 hour'
                or operation.state in ('queued', 'running')
        ),
        'cloudIps', (
            select jsonb_build_object(
                'enabled', count(*) filter (where ip.enabled and ip.expires_at > now()),
                'expiringSoon', count(*) filter (
                    where ip.enabled
                        and ip.expires_at > now()
                        and ip.expires_at <= now() + interval '7 days'
                ),
                'expired', count(*) filter (where ip.expires_at <= now())
            )
            from public.marketplace_cloud_ips as ip
        )
    );
end;
$$;
