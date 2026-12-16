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
  perform public.privacy_support_cleanup();
  perform public.community_notification_cleanup();
  -- Abgelaufene Einladungen und alte Teamereignisse täglich entfernen.
  delete from public.platform_memberships where accepted_at is null and expires_at<=now();
  delete from public.platform_team_events where created_at<=now()-interval '180 days';
  delete from public.community_notifications n where target='team_invite'
    and not public.community_notice_allowed(n.recipient_id,n.target,n.entity);
end;
$$;
revoke all on function public.community_cleanup() from public,anon,authenticated;

create function public.community_request(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_rights text[]:=public.platform_permissions(v_user);
  v_rows jsonb;
  v_changed integer;
begin
  if v_user is null then raise exception 'Bitte melde dich erneut an.'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Ungültige Eingaben.'; end if;
  if left(p_action,5)='team_' then
    return public.platform_team_request(p_action,p_payload);
  elsif left(p_action,5)='chat_' then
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
      'staff',cardinality(v_rights)>0,'permissions',v_rights,
      'tickets',case when 'tickets'=any(v_rights) and coalesce((p_payload->>'admin')::boolean,false)
        then (select count(*) from public.support_tickets where status in ('new','open'))
        else (select count(distinct entity) from public.community_notifications where recipient_id=v_user and target='tickets' and read_at is null) end,
      'reports',public.community_chat_open_reports(),
      'popular',(select coalesce(jsonb_agg(row_to_json(top_posts)),'[]') from (
        select p.id,p.title,p.status,count(v.user_id) as votes from public.feedback_posts p
        left join public.feedback_votes v on v.post_id=p.id
        where p.kind='idea' and not p.hidden and p.merged_into is null and p.status not in ('done','declined')
        group by p.id order by count(v.user_id) desc, p.id desc limit 3
      ) top_posts));
  elsif p_action='inbox' then
    with visible as (
      select * from public.community_notifications where recipient_id=v_user and not hidden
        and public.community_notice_allowed(v_user,target,entity)
    )
    select jsonb_build_object('permissions',v_rights,'invited',exists(select from public.platform_memberships where user_id=v_user and accepted_at is null and expires_at>now()),
      'unread',(select count(*) from visible where read_at is null),
      -- Der Lesestand der Gespräche bleibt auch beim Leeren der Glocke erhalten.
      'unreadDirect',case when public.community_paid(v_user)
          and public.community_chat_restriction(v_user)->>'kind' is distinct from 'ban'
        then (select count(*) from public.community_direct_chats c
          join public.community_direct_messages m on m.chat_id=c.id
          where (c.first_id=v_user or c.second_id=v_user) and c.status in ('pending','active')
            and not c.first_blocked and not c.second_blocked
            and m.author_id=case when c.first_id=v_user then c.second_id else c.first_id end
            and m.id>case when c.first_id=v_user then c.first_read else c.second_read end
            and m.created_at>now()-interval '90 days')
        else 0 end,
      'items',coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'target',n.target,'entity',n.entity,
          'messageId',n.message_id,
          'read',n.read_at is not null,'timestamp',n.created_at) order by n.id desc),'[]'))
    into v_rows from (select * from visible order by id desc limit 50) n;
    return v_rows;
  elsif p_action='clear' then
    delete from public.community_notifications where recipient_id=v_user;
    if found then perform public.community_signal(v_user); end if;
    return null;
  elsif p_action in ('read','read_all') then
    update public.community_notifications n set read_at=now()
      where recipient_id=v_user and not hidden and read_at is null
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
