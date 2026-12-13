-- Gemeinsamer Einstieg. Die einzelnen Aktionen vertrauen ausschließlich der angemeldeten Identität.
create table public.community_cleanup_runs (
  id bigint generated always as identity primary key,
  run_day date not null unique,
  started_at timestamptz not null default now()
);
comment on table public.community_cleanup_runs is 'Erfolgreiche tägliche Community-Bereinigungen der letzten Woche, ohne Nutzerbezug.';
alter table public.community_cleanup_runs enable row level security;
revoke all on public.community_cleanup_runs from public, anon, authenticated;
revoke all on sequence public.community_cleanup_runs_id_seq from public, anon, authenticated;
create policy "Bereinigung nur intern" on public.community_cleanup_runs for select to authenticated using (false);

create function public.community_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform public.community_chat_cleanup();
  delete from public.community_notifications where created_at<now()-interval '90 days';
  delete from public.support_images i where
    (i.created_at<now()-interval '1 day' and not exists(select 1 from public.support_messages m where m.image_id=i.id))
    or exists(select 1 from public.support_messages m join public.support_tickets t on m.ticket_id=t.id
      where m.image_id=i.id and t.status='solved' and t.updated_at<now()-interval '30 days');
  delete from public.support_tickets where status='solved' and updated_at<now()-interval '180 days';
end;
$$;
revoke all on function public.community_cleanup() from public,anon,authenticated;

create function public.community_request(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_staff boolean:=public.is_platform_operator();
  v_rows jsonb;
  v_changed integer;
  v_today date := (now() at time zone 'UTC')::date;
begin
  if v_user is null then raise exception 'Bitte melde dich erneut an.'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Ungültige Eingaben.'; end if;
  if left(p_action,5)='chat_' then
    return public.community_chat_request(p_action,p_payload);
  elsif left(p_action,7)='ticket_' then
    return public.community_ticket_request(p_action,p_payload);
  elsif left(p_action,9)='feedback_' then
    return public.community_feedback_request(p_action,p_payload);
  elsif p_action='profile' then
    if coalesce(p_payload->>'handle','') !~ '^[A-Za-z0-9_-]{3,24}$' or
      lower(p_payload->>'handle') in ('support','admin','moderation','flipbase') or
      lower(btrim(p_payload->>'name')) in ('support','admin','moderation','flipbase') then
        raise exception 'Bitte wähle einen anderen Namen oder ein anderes Kürzel.';
    end if;
    begin
      insert into public.community_profiles(user_id,display_name,handle)
        values(v_user,btrim(p_payload->>'name'),p_payload->>'handle')
        on conflict(user_id) do nothing;
    exception when unique_violation then
      raise exception 'Dieses Kürzel ist schon vergeben.';
    end;
    return public.community_person(v_user);
  elsif p_action='overview' then
    return jsonb_build_object('profile',public.community_person(v_user),'paid',public.community_paid(v_user),
      'staff',v_staff,
      'tickets',case when v_staff and coalesce((p_payload->>'admin')::boolean,false)
        then (select count(*) from public.support_tickets where status in ('new','open'))
        else (select count(distinct entity) from public.community_notifications where recipient_id=v_user and target='tickets' and read_at is null) end,
      'reports',case when v_staff then public.community_chat_open_reports() else 0 end,
      'popular',(select coalesce(jsonb_agg(row_to_json(top_posts)),'[]') from (
        select p.id,p.title,p.status,count(v.user_id) as votes from public.feedback_posts p
        left join public.feedback_votes v on v.post_id=p.id
        where p.kind='idea' and not p.hidden and p.merged_into is null and p.status not in ('done','declined')
        group by p.id order by count(v.user_id) desc, p.id desc limit 3
      ) top_posts));
  elsif p_action='inbox' then
    -- Die erste Glockenabfrage pro UTC-Tag räumt auf. Andere Sitzungen warten
    -- nicht auf die Bereinigung. Bei einem Fehler wird auch der Eintrag
    -- zurückgerollt, sodass der nächste Abruf die Arbeit nachholen kann.
    if not exists (select from public.community_cleanup_runs where run_day=v_today)
       and pg_try_advisory_xact_lock(685,1) then
      insert into public.community_cleanup_runs(run_day) values (v_today)
        on conflict (run_day) do nothing;
      if found then
        perform public.community_cleanup();
        delete from public.community_cleanup_runs where run_day < v_today-6;
      end if;
    end if;
    with visible as (
      select * from public.community_notifications where recipient_id=v_user and not hidden
        and (v_staff or target not in ('team','reports','feedback_admin'))
    )
    select jsonb_build_object('unread',(select count(*) from visible where read_at is null),
      'items',coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'target',n.target,'entity',n.entity,
          'read',n.read_at is not null,'timestamp',n.created_at) order by n.id desc),'[]'))
    into v_rows from (select * from visible order by id desc limit 50) n;
    return v_rows;
  elsif p_action in ('read','read_all','clear') then
    update public.community_notifications n set read_at=coalesce(n.read_at,now()),hidden=(p_action='clear')
      where recipient_id=v_user and not hidden and (p_action='clear' or read_at is null)
      and (p_action<>'read' or n.id=(p_payload->>'id')::bigint
        or (n.target=p_payload->>'target' and n.entity=p_payload->>'entity'));
    get diagnostics v_changed=row_count;
    if v_changed>0 then perform public.community_signal(v_user); end if;
    return null;
  end if;
  raise exception 'Unbekannte Aktion.';
end;
$$;
revoke all on function public.community_request(text,jsonb) from public, anon, authenticated;
grant execute on function public.community_request(text,jsonb) to authenticated;
