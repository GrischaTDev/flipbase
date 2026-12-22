-- Entfernt fälschlich als visible_error gespeicherte Vinted-Sperrhinweise aus dem
-- Admin-Fehlerprotokoll, ignoriert sie auch serverseitig für noch nicht aktualisierte
-- Clients und trennt Fehler der Feedbot-Artikelbereinigung vom Suchzyklus-Fehlercode.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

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
    perform public.platform_record_error('feed_bot','error',tg_table_name,
      case
        when new.last_cycle_error like 'Alte Artikel konnten nicht bereinigt werden%' then 'listing_retention_failed'
        else 'cycle_error'
      end,
      new.last_cycle_error,null,null,null,null,'{}'::jsonb);
  end if;
  return null;
end;
$$;

create or replace function public.platform_report_app_error(p_code text, p_message text, p_page text, p_device text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid := (select auth.uid()); v_code text := left(btrim(coalesce(p_code,'')),120); v_message text := left(btrim(coalesce(p_message,'')),500);
begin
  if v_user is null or v_code = '' or v_code ~ '[[:cntrl:]]' then return false; end if;
  -- Reine Kundenhinweise zu Vinted-Kontosperren sind keine Systemfehler (auch für ältere PWA-Stände).
  if v_code = 'visible_error' and (
    v_message like 'Dieses Vinted-Konto ist bei Vinted dauerhaft gesperrt.%'
    or v_message like 'Die befristete Sperre dieses Vinted-Kontos ist abgelaufen.%'
    or v_message like 'Dieses Vinted-Konto ist bei Vinted noch % gesperrt%'
  ) then return false; end if;
  -- Gleiche Meldung höchstens alle fünf Minuten, insgesamt höchstens 60 pro Stunde.
  if exists(select 1 from public.platform_error_events where user_id = v_user and area = 'app' and code = v_code
      and message is not distinct from nullif(v_message,'') and occurred_at > clock_timestamp() - interval '5 minutes') then return false; end if;
  if (select count(*) from public.platform_error_events where user_id = v_user and area = 'app' and occurred_at > clock_timestamp() - interval '1 hour') >= 60 then return false; end if;
  perform public.platform_record_error('app','error','app',v_code,nullif(v_message,''),null,null,v_user,null,
    jsonb_strip_nulls(jsonb_build_object('page', left(nullif(btrim(p_page),''),200), 'device', left(nullif(btrim(p_device),''),40))));
  return true;
end;
$$;

delete from public.platform_error_events
where area = 'app'
  and code = 'visible_error'
  and (
    message like 'Dieses Vinted-Konto ist bei Vinted dauerhaft gesperrt.%'
    or message like 'Die befristete Sperre dieses Vinted-Kontos ist abgelaufen.%'
    or message like 'Dieses Vinted-Konto ist bei Vinted noch % gesperrt%'
  );

update public.platform_error_events
set code = 'listing_retention_failed'
where area = 'feed_bot'
  and code = 'cycle_error'
  and message like 'Alte Artikel konnten nicht bereinigt werden%';
