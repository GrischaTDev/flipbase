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
