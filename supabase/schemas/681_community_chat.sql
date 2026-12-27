-- Getrennte Daten für Raum, private Gespräche und fallgebundene Belege.
-- Alle Aufrufe laufen unter der Identität des angemeldeten Kontos durch community_request.
create table public.community_chat_messages (
  id bigint generated always as identity primary key,
  author_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null,
  body text not null check (char_length(body) between 1 and 2000),
  reply_id bigint references public.community_chat_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  unique (author_id,client_id)
);
comment on table public.community_chat_messages is 'Beiträge im gemeinsamen Raum, einschließlich ausgeblendeter Originale bis zur Löschfrist.';
create index community_chat_author_idx on public.community_chat_messages(author_id,id);
create index community_chat_reply_idx on public.community_chat_messages(reply_id) where reply_id is not null;
create index community_chat_time_idx on public.community_chat_messages(created_at);

create table public.community_chat_mentions (
  id bigint generated always as identity primary key,
  message_id bigint not null references public.community_chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  unique(message_id,user_id)
);
comment on table public.community_chat_mentions is 'Im Raum gezielt ausgewählte Erwähnungen. Reiner Text löst keine Benachrichtigung aus.';
create index community_chat_mentions_user_idx on public.community_chat_mentions(user_id);

create table public.community_direct_chats (
  id bigint generated always as identity primary key,
  first_id uuid not null references auth.users(id) on delete cascade,
  second_id uuid not null references auth.users(id) on delete cascade,
  requester_id uuid,
  status text not null default 'new' check (status in ('new','pending','active','declined')),
  first_blocked boolean not null default false,
  second_blocked boolean not null default false,
  first_read bigint not null default 0,
  second_read bigint not null default 0,
  updated_at timestamptz not null default now(),
  check(first_id < second_id),
  check((requester_id is null and status = 'new') or
        (requester_id is not null and requester_id in (first_id,second_id) and status <> 'new')),
  unique(first_id,second_id)
);
comment on table public.community_direct_chats is 'Ein geordnetes Paar pro Einzelgespräch, mit getrennter Blockierung und eigenem Lesestand.';
create index community_direct_second_idx on public.community_direct_chats(second_id);

create table public.community_direct_messages (
  id bigint generated always as identity primary key,
  chat_id bigint not null references public.community_direct_chats(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null,
  body text not null check(char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  unique(author_id,client_id)
);
comment on table public.community_direct_messages is 'Vertrauliche Textnachrichten einschließlich erster Kontaktanfrage. Beide Konten müssen zum Gespräch gehören.';
create index community_direct_message_idx on public.community_direct_messages(chat_id,id);
create index community_direct_time_idx on public.community_direct_messages(created_at);

create table public.community_chat_cases (
  id bigint generated always as identity primary key,
  is_direct boolean not null,
  message_id bigint not null,
  author_id uuid not null references auth.users(id) on delete cascade,
  original_body text,
  sent_at timestamptz not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decision text check(decision in ('dismiss','warn','mute','ban','revoke')),
  unique(is_direct,message_id)
);
comment on table public.community_chat_cases is 'Pro Nachricht ein Fall mit unabhängigem Beleg. Kein Zugriff auf das zugrunde liegende Privatgespräch.';
create index community_chat_cases_author_idx on public.community_chat_cases(author_id,id);
create index community_chat_cases_decided_idx on public.community_chat_cases(decided_at);

create table public.community_chat_reports (
  id bigint generated always as identity primary key,
  case_id bigint not null references public.community_chat_cases(id) on delete cascade,
  reporter_id uuid references auth.users(id) on delete set null,
  reason text not null check(char_length(reason) between 1 and 80),
  body text not null check(char_length(body) <= 2000),
  created_at timestamptz not null default now(),
  unique(case_id, reporter_id)
);
comment on table public.community_chat_reports is 'Einzelne Meldungen zu einem Fall. Die Identität der meldenden Person bleibt intern.';
create index community_chat_reports_reporter_idx on public.community_chat_reports(reporter_id);

create table public.community_chat_actions (
  id bigint generated always as identity primary key,
  case_id bigint not null references public.community_chat_cases(id) on delete cascade,
  operator_id uuid references auth.users(id) on delete set null,
  kind text not null check(kind in ('review','history','dismiss','warn','mute','ban','revoke')),
  reason text not null check(char_length(reason) between 1 and 2000),
  created_at timestamptz not null default now(),
  ends_at timestamptz,
  revoked_at timestamptz
);
comment on table public.community_chat_actions is 'Fallbezogenes Prüfprotokoll. Nur aktive Chatmaßnahmen schränken den Chat ein.';
create index community_chat_actions_case_idx on public.community_chat_actions(case_id,id);
create index community_chat_actions_operator_idx on public.community_chat_actions(operator_id);

-- Die Rechteprüfung umfasst stets mehrere Tabellen und wird in einer Transaktion
-- ausgeführt. Auch Plattformbetreiber erhalten keinen direkten Tabellenzugriff.
alter table public.community_chat_messages enable row level security;
create policy "Lesen nur über den Chat" on public.community_chat_messages for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_chat_messages for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_chat_messages for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_chat_messages for delete to authenticated using (false);
revoke all on public.community_chat_messages from public, anon, authenticated;
alter table public.community_chat_mentions enable row level security;
create policy "Lesen nur über den Chat" on public.community_chat_mentions for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_chat_mentions for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_chat_mentions for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_chat_mentions for delete to authenticated using (false);
revoke all on public.community_chat_mentions from public, anon, authenticated;
alter table public.community_direct_chats enable row level security;
create policy "Lesen nur über den Chat" on public.community_direct_chats for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_direct_chats for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_direct_chats for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_direct_chats for delete to authenticated using (false);
revoke all on public.community_direct_chats from public, anon, authenticated;
alter table public.community_direct_messages enable row level security;
create policy "Lesen nur über den Chat" on public.community_direct_messages for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_direct_messages for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_direct_messages for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_direct_messages for delete to authenticated using (false);
revoke all on public.community_direct_messages from public, anon, authenticated;
alter table public.community_chat_cases enable row level security;
create policy "Lesen nur über den Chat" on public.community_chat_cases for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_chat_cases for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_chat_cases for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_chat_cases for delete to authenticated using (false);
revoke all on public.community_chat_cases from public, anon, authenticated;
alter table public.community_chat_reports enable row level security;
create policy "Lesen nur über den Chat" on public.community_chat_reports for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_chat_reports for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_chat_reports for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_chat_reports for delete to authenticated using (false);
revoke all on public.community_chat_reports from public, anon, authenticated;
alter table public.community_chat_actions enable row level security;
create policy "Lesen nur über den Chat" on public.community_chat_actions for select to authenticated using (false);
create policy "Anlegen nur über den Chat" on public.community_chat_actions for insert to authenticated with check (false);
create policy "Ändern nur über den Chat" on public.community_chat_actions for update to authenticated using (false) with check (false);
create policy "Löschen nur über den Chat" on public.community_chat_actions for delete to authenticated using (false);
revoke all on public.community_chat_actions from public, anon, authenticated;
revoke all on sequence
  public.community_chat_messages_id_seq,
  public.community_chat_mentions_id_seq,
  public.community_direct_chats_id_seq,
  public.community_direct_messages_id_seq,
  public.community_chat_cases_id_seq,
  public.community_chat_reports_id_seq,
  public.community_chat_actions_id_seq
from public, anon, authenticated;

create function public.community_chat_restriction(p_user uuid, p_case bigint default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',a.id,'caseId',a.case_id,'kind',a.kind,
    'createdAt',a.created_at,'reason',a.reason,'endsAt',a.ends_at)
  from public.community_chat_cases c join public.community_chat_actions a on a.case_id = c.id
  where c.author_id = p_user and (p_case is null or c.id = p_case)
    and a.kind in ('warn','mute','ban') and a.revoked_at is null and (a.ends_at is null or a.ends_at > now())
  order by case a.kind when 'ban' then 1 when 'mute' then 2 else 3 end, a.ends_at desc, a.id desc
  limit 1
$$;

create function public.community_chat_open_reports()
returns integer language sql stable security invoker set search_path = '' as $$
  select count(*)::integer from public.community_chat_cases where decision is null
    and (case when is_direct then 'private_reports' else 'moderate' end)=any(public.platform_permissions((select auth.uid())))
$$;

create function public.community_chat_people(p_user uuid, p_query text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(public.community_person(p.user_id)), '[]'::jsonb)
  from (
    select cp.user_id from public.community_profiles cp
    where cp.user_id <> p_user
      and (starts_with(lower(cp.handle),p_query) or starts_with(lower(cp.display_name),p_query))
      and public.community_paid(cp.user_id)
      and (public.community_chat_restriction(cp.user_id)->>'kind') is distinct from 'ban'
    order by lower(cp.handle) limit 50
  ) p
$$;

create function public.community_direct_summary(p_peer uuid, p_chat public.community_direct_chats)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'peer',public.community_person(p_peer),
    'status',case
      when not public.community_paid(p_peer) or public.community_chat_restriction(p_peer)->>'kind' = 'ban'
        or (case when p_peer = p_chat.first_id then p_chat.first_blocked else p_chat.second_blocked end)
        then 'unavailable'
      when p_chat.status = 'pending' then case when p_chat.requester_id = p_peer then 'incoming' else 'outgoing' end
      else coalesce(p_chat.status,'new') end,
    'blocked',coalesce(case when p_peer = p_chat.first_id then p_chat.second_blocked else p_chat.first_blocked end,false),
    'updatedAt',coalesce(p_chat.updated_at,now()),
    'unread',p_chat.status is not null and p_chat.status <> 'declined' and exists(
      select 1 from public.community_direct_messages m where m.chat_id = p_chat.id and m.author_id = p_peer
        and m.created_at > now() - interval '90 days'
        and m.id > case when p_peer = p_chat.first_id then p_chat.second_read else p_chat.first_read end
    ))
$$;

-- Die gemeinsamen und privaten Quellen werden strikt getrennt, auch wenn ihre
-- numerischen Nachrichten-IDs übereinstimmen. Eine nicht vorhandene Unterhaltung
-- hat die reservierte ID 0, nur der allgemeine Raum verwendet null.
create function public.community_chat_page(p_direct_id bigint, p_payload jsonb)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with visible as not materialized (
    select id,author_id,created_at,body,reply_id from public.community_chat_messages
    where p_direct_id is null and hidden_at is null and created_at > now() - interval '30 days'
    union all
    select id,author_id,created_at,body,null::bigint from public.community_direct_messages
    where chat_id = p_direct_id and created_at > now() - interval '90 days'
  ), anchor as (
    select id from visible where id = (p_payload->>'aroundId')::bigint
  ), page as (
    (select * from visible
     where p_payload->>'afterId' is null and (p_payload->>'beforeId' is null or id < (p_payload->>'beforeId')::bigint)
       and (not exists(select from anchor) or id <= (select id from anchor))
     order by id desc limit case when exists(select from anchor) then 30 else 60 end)
    union all
    (select * from visible where id > coalesce((p_payload->>'afterId')::bigint,(select id from anchor))
     order by id limit case when exists(select from anchor) then 30 else 60 end)
  )
  select jsonb_build_object(
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id',m.id,'author',public.community_person(m.author_id),
        'body',m.body,'createdAt',m.created_at,
        'reply',case when r.id is not null then jsonb_build_object('id',r.id,'author',public.community_person(r.author_id),'body',r.body) end,
        'mentions',case when p_direct_id is null then coalesce((
          select jsonb_agg(public.community_person(t.user_id)) from public.community_chat_mentions t where t.message_id = m.id
        ),'[]'::jsonb) else '[]'::jsonb end) order by m.id)
      from page m left join public.community_chat_messages r
        on r.id = m.reply_id and r.hidden_at is null and r.created_at > now() - interval '30 days'
    ),'[]'::jsonb),
    'hasOlder',exists(select from visible where id < (select min(id) from page)),
    'hasNewer',exists(select from visible where id > (select max(id) from page))
  )
$$;

-- Einzelgespräche, deren Gegenkonto im Löschverfahren sein Profil
-- verloren hat, erscheinen auch während einer Einzelsicherung nicht.
create or replace function public.community_chat_read(p_user uuid, p_payload jsonb, p_restriction jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  peer_id uuid := (p_payload->>'peerId')::uuid;
  thread public.community_direct_chats;
  chats jsonb;
begin
  if peer_id is not null then
    if peer_id = p_user or public.community_person(peer_id) is null then
      raise exception 'Dieses Konto ist nicht verfügbar.';
    end if;
    select * into thread from public.community_direct_chats c
    where c.first_id = least(p_user,peer_id) and c.second_id = greatest(p_user,peer_id);
  end if;

  select coalesce(jsonb_agg(public.community_direct_summary(
      case when c.first_id = p_user then c.second_id else c.first_id end,c)
      order by c.updated_at desc,c.id desc),'[]'::jsonb)
    into chats from public.community_direct_chats c
    where (c.first_id = p_user or c.second_id = p_user)
      and exists(select from public.community_profiles cp
        where cp.user_id=case when c.first_id=p_user then c.second_id else c.first_id end)
      and (c.status <> 'new' or (case when c.first_id = p_user then c.first_blocked else c.second_blocked end));

  return jsonb_build_object(
    'access','paid','restriction',p_restriction,'chats',chats,
    'peer',case when peer_id is not null then public.community_person(peer_id) end,
    'direct',case when peer_id is not null then public.community_direct_summary(peer_id,thread) end,
    'people',public.community_chat_people(p_user,lower(left(coalesce(p_payload->>'query',''),60)))
  ) || public.community_chat_page(case when peer_id is not null then coalesce(thread.id,0) end,p_payload);
end;
$$;

create function public.community_chat_send(p_user uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  peer_id uuid := (p_payload->>'peerId')::uuid;
  request_id uuid := (p_payload->>'clientId')::uuid;
  reply_to bigint := (p_payload->>'replyId')::bigint;
  content text := btrim(coalesce(p_payload->>'body',''),e' \t\n\r');
  sent_id bigint;
  thread public.community_direct_chats;
  target uuid;
  requested boolean;
begin
  if request_id is null or char_length(content) not between 1 and 2000 then
    raise exception 'Schreibe eine Nachricht mit bis zu 2.000 Zeichen.';
  end if;
  if peer_id is not null then
    if peer_id = p_user or public.community_person(peer_id) is null then
      raise exception 'Dieses Konto ist nicht verfügbar.';
    end if;
    insert into public.community_direct_chats(first_id,second_id)
      values(least(p_user,peer_id),greatest(p_user,peer_id)) on conflict do nothing;
    select * into strict thread from public.community_direct_chats c where
      c.first_id = least(p_user,peer_id) and c.second_id = greatest(p_user,peer_id) for update;

    select id into sent_id from public.community_direct_messages m
      where m.author_id = p_user and m.client_id = request_id and m.chat_id = thread.id and m.body = content;
    if found then return jsonb_build_object('id',sent_id); end if;

    -- Beide Seiten der Unterhaltung teilen sich dieselbe Zeilensperre. Eine
    -- parallele Zusage, Sperre oder zweite Erstanfrage kann sie nicht überholen.
    if thread.first_blocked or thread.second_blocked or thread.status not in ('new','active')
      or not public.community_paid(peer_id) or public.community_chat_restriction(peer_id)->>'kind' = 'ban' then
      raise exception 'Du kannst diesem Konto momentan keine Nachricht senden.';
    end if;
    requested := thread.status = 'new';
    if requested then perform public.community_limit('chat_request',10,3600); end if;
    perform public.community_limit('chat_send',30,60);
    update public.community_direct_chats set updated_at = now(),
        requester_id = coalesce(requester_id,p_user),
        status = case when requested then 'pending' else status end
      where id = thread.id;
    insert into public.community_direct_messages(chat_id,author_id,client_id,body)
      values(thread.id,p_user,request_id,content) returning id into sent_id;
    perform public.community_notify_message(peer_id,case when requested then 'request' else 'direct' end,'direct',p_user::text,sent_id);
    perform public.community_signal(p_user);
  else
    select id into sent_id from public.community_chat_messages m
      where m.author_id = p_user and m.client_id = request_id and m.body = content and m.reply_id is not distinct from reply_to;
    if found then return jsonb_build_object('id',sent_id); end if;
    if reply_to is not null and not exists(
      select from public.community_chat_messages where id = reply_to and hidden_at is null and created_at > now() - interval '30 days'
    ) then raise exception 'Die zitierte Nachricht ist nicht mehr verfügbar.'; end if;
    perform public.community_limit('chat_send',30,60);
    insert into public.community_chat_messages(author_id,client_id,body,reply_id)
      values(p_user,request_id,content,reply_to) returning id into sent_id;

    if jsonb_array_length(p_payload->'mentionIds') > 8 then
      raise exception 'Du kannst pro Nachricht höchstens acht Personen erwähnen.';
    end if;
    for target in
      select cp.user_id from public.community_profiles cp
      where cp.user_id <> p_user
        and cp.user_id in (select value::uuid from jsonb_array_elements_text(p_payload->'mentionIds'))
        and content ~ ('(^|[[:space:]])@' || cp.handle || '([^a-zA-Z0-9_-]|$)')
        and public.community_paid(cp.user_id)
        and (public.community_chat_restriction(cp.user_id)->>'kind') is distinct from 'ban'
        and not exists(select from public.community_direct_chats c
          where c.first_id = least(p_user,cp.user_id) and c.second_id = greatest(p_user,cp.user_id)
            and (c.first_blocked or c.second_blocked))
      order by cp.user_id
    loop
      insert into public.community_chat_mentions(message_id,user_id) values(sent_id,target);
      perform public.community_notify(target,'mention','chat',sent_id::text);
    end loop;
    perform public.community_signal(null);
  end if;
  return jsonb_build_object('id',sent_id);
end;
$$;

create function public.community_chat_contact(p_user uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  peer_id uuid := (p_payload->>'peerId')::uuid;
  operation text := p_payload->>'action';
  thread public.community_direct_chats;
  last_id bigint;
begin
  if peer_id is null or peer_id = p_user or public.community_person(peer_id) is null then
    raise exception 'Dieses Konto ist nicht verfügbar.';
  end if;
  if operation = 'block' then
    insert into public.community_direct_chats(first_id,second_id)
      values(least(p_user,peer_id),greatest(p_user,peer_id)) on conflict do nothing;
  end if;
  select * into thread from public.community_direct_chats c
    where c.first_id = least(p_user,peer_id) and c.second_id = greatest(p_user,peer_id) for update;
  if not found then
    if operation = 'read' then return jsonb_build_object('ok',true); end if;
    raise exception 'Dieses Gespräch ist nicht verfügbar.';
  end if;
  if operation = 'read' then
    select max(m.id) into last_id from public.community_direct_messages m
      where m.chat_id = thread.id and m.author_id = peer_id
        and (p_payload->>'messageId' is null or m.id <= (p_payload->>'messageId')::bigint);
    if last_id is null or last_id <= (case when thread.first_id = p_user then thread.first_read else thread.second_read end) then
      return jsonb_build_object('ok',true);
    end if;
    update public.community_direct_chats
      set first_read = case when first_id = p_user then last_id else first_read end,
          second_read = case when second_id = p_user then last_id else second_read end
      where id = thread.id;
  else
    perform public.community_limit('chat_contact',60,60);
    if operation in ('block','unblock') then
      update public.community_direct_chats
        set first_blocked = case when first_id = p_user then operation = 'block' else first_blocked end,
            second_blocked = case when second_id = p_user then operation = 'block' else second_blocked end
        where id = thread.id;
    elsif operation in ('accept','decline') and thread.status = 'pending' and thread.requester_id = peer_id
      and not thread.first_blocked and not thread.second_blocked then
      update public.community_direct_chats
        set status = case operation when 'accept' then 'active' else 'declined' end, updated_at = now()
        where id = thread.id;
    else raise exception 'Diese Aktion ist nicht verfügbar.';
    end if;
    perform public.community_signal(peer_id);
  end if;
  perform public.community_signal(p_user);
  return jsonb_build_object('ok',true);
end;
$$;

create function public.community_chat_report(p_user uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  source_id bigint := (p_payload->>'messageId')::bigint;
  is_private boolean := coalesce((p_payload->>'private')::boolean,false);
  category text := btrim(coalesce(p_payload->>'reason',''),e' \t\n\r');
  details text := btrim(coalesce(p_payload->>'body',''),e' \t\n\r');
  author uuid;
  evidence text;
  sent timestamptz;
  report_case public.community_chat_cases;
begin
  if char_length(category) not between 1 and 80 or char_length(details) > 2000
    or (details = '' and (category <> 'Chatprüfung' or not ('moderate'=any(public.platform_permissions(p_user))))) then
    raise exception 'Bitte wähle einen Grund und beschreibe den Vorfall.';
  end if;
  if is_private then
    -- Auch Betreiber dürfen nur empfangene private Nachrichten melden.
    select m.author_id,m.body,m.created_at into author,evidence,sent
      from public.community_direct_messages m join public.community_direct_chats d on d.id = m.chat_id
      where m.id = source_id and p_user in (d.first_id,d.second_id) and m.created_at > now() - interval '90 days';
  else
    select m.author_id,m.body,m.created_at into author,evidence,sent
      from public.community_chat_messages m
      where m.id = source_id and m.hidden_at is null and m.created_at > now() - interval '30 days';
  end if;
  if author is null or author = p_user then raise exception 'Diese Nachricht kann nicht gemeldet werden.'; end if;
  perform public.community_limit('chat_report',20,3600);
  insert into public.community_chat_cases(is_direct,message_id,author_id,original_body,sent_at)
    values(is_private,source_id,author,evidence,sent) on conflict(is_direct,message_id) do nothing;
  select * into strict report_case from public.community_chat_cases c
    where c.message_id = source_id and c.is_direct = is_private for update;
  if report_case.decision is not null then raise exception 'Diese Nachricht wurde bereits geprüft.'; end if;
  insert into public.community_chat_reports(case_id,reporter_id,reason,body)
    values(report_case.id,p_user,category,details) on conflict(case_id,reporter_id) do nothing;
  if found then
    perform public.community_notify(null,'report','reports',report_case.id::text);
  end if;
  return jsonb_build_object('id',report_case.id);
end;
$$;

-- Gesperrte Personen und eng begrenzt gesicherte Fälle bleiben auch nach
-- Entfernung des öffentlichen Profils für die Moderation erreichbar.
create or replace function public.community_chat_case_summary(p_case public.community_chat_cases)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with reports as (
    select r.id,r.reason,r.body,r.created_at,coalesce(public.community_person(r.reporter_id),
      jsonb_build_object('id',null,'name','Gelöschtes Konto','handle','')) as reporter
    from public.community_chat_reports r where r.case_id = p_case.id
  )
  select jsonb_build_object(
    'id',p_case.id,'author',coalesce(public.community_person(p_case.author_id),
      jsonb_build_object('id',p_case.author_id,'name','Ehemaliges Mitglied','handle','')),
    'reason',coalesce((select reason from reports order by id limit 1),'Archiviert'),
    'reporter',coalesce((select reporter from reports order by id limit 1), jsonb_build_object('id',null,'name','Archiviert','handle','')),
    'body',coalesce((select body from reports order by id limit 1),''),
    'private',p_case.is_direct,'createdAt',p_case.created_at,
    'message',jsonb_build_object('id',p_case.message_id,'author',coalesce(public.community_person(p_case.author_id),
      jsonb_build_object('id',p_case.author_id,'name','Ehemaliges Mitglied','handle','')),
       'body',coalesce(p_case.original_body,'Beleg gelöscht'),'createdAt',p_case.sent_at,'reply',null,'mentions','[]'::jsonb),
    'status',case when p_case.decision is null then 'new' when p_case.decision = 'dismiss' then 'dismissed' else 'decided' end,
    'decision',p_case.decision,
    'note',(select a.reason from public.community_chat_actions a where a.case_id = p_case.id and a.kind = p_case.decision order by a.id desc limit 1),
    'restriction',public.community_chat_restriction(p_case.author_id,p_case.id),
    'reportCount',(select count(*) from reports)
  )
$$;

create or replace function public.community_chat_reports_page(p_payload jsonb)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as (
    select c.id from public.community_chat_cases c
      left join public.community_profiles cp on cp.user_id = c.author_id
    where (case when c.is_direct then 'private_reports' else 'moderate' end)=any(public.platform_permissions((select auth.uid())))
      and (p_payload->>'beforeId' is null or c.id < (p_payload->>'beforeId')::bigint)
      and case p_payload->>'status'
        when 'new' then c.decision is null
        when 'decided' then c.decision is not null and c.decision <> 'dismiss'
        when 'dismissed' then c.decision = 'dismiss' else true end
      and (coalesce(p_payload->>'query','') = ''
        or strpos(lower('M-' || c.id || ' ' || coalesce(cp.display_name,'Ehemaliges Mitglied') || ' @' || coalesce(cp.handle,'')),lower(p_payload->>'query')) > 0
        or exists (select from public.community_chat_reports r
          where r.case_id = c.id and strpos(lower(r.reason),lower(p_payload->>'query')) > 0))
    order by c.id desc limit 41
  )
  select jsonb_build_object(
    'count',public.community_chat_open_reports(),'hasOlder',(select count(*) from matches) > 40,
    'reports',coalesce((select jsonb_agg(public.community_chat_case_summary(c) order by c.id desc)
       from public.community_chat_cases c where c.id in (select id from matches order by id desc limit 40)),'[]'::jsonb))
$$;

create function public.community_chat_review(p_user uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  report_case public.community_chat_cases;
  view_history boolean := coalesce((p_payload->>'history')::boolean,false);
  review_messages jsonb := '[]'::jsonb;
  older boolean := false;
  notes jsonb;
  day_start timestamptz;
begin
  select * into report_case from public.community_chat_cases c where c.id = (p_payload->>'id')::bigint;
  if not found then raise exception 'Diesen Fall gibt es nicht mehr.'; end if;
  if report_case.is_direct and view_history then raise exception 'Private Chatverläufe sind nicht einsehbar.'; end if;
  -- Automatische Aktualisierungen derselben Ansicht als einen Zugriff protokollieren.
  insert into public.community_chat_actions(case_id,operator_id,kind,reason)
    select report_case.id,p_user,case when view_history then 'history' else 'review' end,'Prüfung der Meldung M-' || report_case.id
    where not exists(
      select from public.community_chat_actions a where a.case_id = report_case.id and a.operator_id = p_user
      and a.kind = (case when view_history then 'history' else 'review' end) and a.created_at > now() - interval '1 minute'
    );

  select coalesce(jsonb_agg(jsonb_build_object('reporter',coalesce(public.community_person(r.reporter_id),
       jsonb_build_object('id',null,'name','Gelöschtes Konto','handle','')),'body',r.body,'reason',r.reason,
       'createdAt',r.created_at) order by r.id),'[]'::jsonb)
    into notes from public.community_chat_reports r where r.case_id = report_case.id;
  if report_case.is_direct then
    -- Bei Privatmeldungen ausschließlich die bereits gesicherte Einzelnachricht.
    review_messages := jsonb_build_array(public.community_chat_case_summary(report_case)->'message');
  else
    day_start := date_trunc('day',report_case.created_at,'Europe/Berlin');
    with visible as not materialized (
      select m.* from public.community_chat_messages m where m.created_at > now() - interval '30 days'
    ), matches as (
      (select m.* from visible m where not view_history and m.id < report_case.message_id order by m.id desc limit 2)
      union all
      (select m.* from visible m where not view_history and m.id > report_case.message_id order by m.id limit 2)
      union all
      (select m.* from visible m where not view_history and m.id = report_case.message_id)
      union all
      (select m.* from visible m where view_history and m.author_id = report_case.author_id
        and m.created_at < ((day_start at time zone 'Europe/Berlin') + interval '1 day') at time zone 'Europe/Berlin'
        and (p_payload->>'beforeId' is null or m.id < (p_payload->>'beforeId')::bigint)
        order by m.id desc limit 61)
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'createdAt',m.created_at,'body',m.body,
      'author',public.community_person(m.author_id),'reply',null,'mentions','[]'::jsonb) order by m.id),'[]'::jsonb),
      (select count(*) from matches) > 60
      into review_messages,older from (select * from matches order by id desc limit 60) m;
    if not view_history and not exists(select from jsonb_array_elements(review_messages) as x where (x->>'id')::bigint = report_case.message_id) then
      review_messages := jsonb_build_array(public.community_chat_case_summary(report_case)->'message');
    end if;
  end if;
  return jsonb_build_object('report',public.community_chat_case_summary(report_case) || jsonb_build_object('notes',notes),
    'messages',review_messages,'hasOlder',older);
end;
$$;

create function public.community_chat_decide(p_user uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  report_case public.community_chat_cases;
  decision_kind text := p_payload->>'action';
  details text := btrim(coalesce(p_payload->>'reason',''),e' \t\n\r');
  until_at timestamptz;
  reporter uuid;
begin
  if decision_kind is null or decision_kind not in ('warn','mute','ban','dismiss','revoke')
    or char_length(details) not between 1 and 2000 then
    raise exception 'Bitte wähle eine Maßnahme und gib eine Begründung an.';
  end if;
  select * into report_case from public.community_chat_cases c where c.id = (p_payload->>'id')::bigint for update;
  if not found or report_case.author_id = p_user
    or (decision_kind <> 'dismiss' and (
      exists(select from public.platform_owners where user_id=report_case.author_id)
      or (exists(select from public.platform_operators where user_id=report_case.author_id)
         and not exists(select from public.platform_owners where user_id=p_user))
    )) then raise exception 'Du kannst diesen Fall nicht bearbeiten.'; end if;
  -- Aktive Sperren und neue Nachrichten desselben Kontos werden nacheinander geprüft.
  perform pg_advisory_xact_lock(hashtextextended(report_case.author_id::text,681));
  if decision_kind = 'revoke' then
    update public.community_chat_actions set revoked_at = now()
      where case_id = report_case.id and kind in ('warn','mute','ban') and revoked_at is null
      and (ends_at is null or ends_at > now());
    if not found then raise exception 'Es liegt keine aktive Maßnahme vor.'; end if;
  elsif report_case.decision is not null then
    raise exception 'Der Fall wurde bereits entschieden.';
  elsif decision_kind = 'mute' then
    if coalesce(p_payload->>'hours','') not in ('1','24','168') then
      raise exception 'Wähle die Dauer der Stummschaltung.';
    end if;
    until_at := now() + make_interval(hours => (p_payload->>'hours')::integer);
  elsif decision_kind = 'warn' then
    until_at := now() + interval '168 hours';
  end if;
  if (p_payload->>'hide')::boolean and not report_case.is_direct and decision_kind in ('warn','mute','ban') then
    update public.community_chat_messages set hidden_at = now() where id = report_case.message_id;
    perform public.community_signal(null);
  end if;
  update public.community_chat_cases set decision = decision_kind, decided_at = now() where id = report_case.id;
  insert into public.community_chat_actions(case_id,operator_id,kind,reason,ends_at)
    values(report_case.id,p_user,decision_kind,details,until_at);
  if decision_kind <> 'dismiss' then
    perform public.community_notify(report_case.author_id,'decision','chat','report-' || report_case.id);
  end if;
  if decision_kind <> 'revoke' then
    for reporter in select reporter_id from public.community_chat_reports
      where case_id = report_case.id and reporter_id is not null loop
      perform public.community_notify(reporter,'reviewed','chat','report-' || report_case.id);
    end loop;
  end if;
  perform public.community_admin_signal();
  return jsonb_build_object('ok',true);
end;
$$;

create function public.community_chat_request(p_action text, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  restriction jsonb;
  paid boolean;
begin
  if actor is null then raise exception 'Melde dich zuerst an.'; end if;
  if p_action in ('chat_reports','chat_review','chat_decide') then
    if not (public.platform_permissions(actor) && array['moderate','private_reports']) then
      raise exception 'Du hast keinen Zugriff auf die Moderation.';
    end if;
    if p_action <> 'chat_reports' and not public.community_notice_allowed(actor,'reports',p_payload->>'id') then
      raise exception 'Du hast keinen Zugriff auf die Moderation.';
    end if;
    if p_action = 'chat_reports' then return public.community_chat_reports_page(p_payload); end if;
    if p_action = 'chat_review' then return public.community_chat_review(actor,p_payload); end if;
    return public.community_chat_decide(actor,p_payload);
  end if;

  if p_action in ('chat_send','chat_contact') then
    perform pg_advisory_xact_lock(hashtextextended(actor::text,681));
  end if;
  paid := public.community_paid(actor);
  restriction := public.community_chat_restriction(actor);
  if not paid or restriction->>'kind' = 'ban' then
    if p_action <> 'chat_read' then raise exception 'Der Chat ist für dich aktuell nicht verfügbar.'; end if;
    return jsonb_build_object('access',case when not paid then 'unpaid' else 'banned' end,
      'restriction',restriction,'people','[]'::jsonb,'chats','[]'::jsonb,'messages','[]'::jsonb,
      'direct',null,'peer',null,'hasOlder',false,'hasNewer',false);
  end if;
  if public.community_person(actor) is null then raise exception 'Lege zuerst deinen Community-Namen fest.'; end if;
  if p_action = 'chat_read' then
    return public.community_chat_read(actor,p_payload,restriction);
  elsif p_action = 'chat_people' then
    return jsonb_build_object('people',public.community_chat_people(actor,lower(left(coalesce(p_payload->>'query',''),60))));
  elsif p_action = 'chat_send' then
    if restriction->>'kind' = 'mute' then raise exception 'Du bist derzeit stummgeschaltet.'; end if;
    return public.community_chat_send(actor,p_payload);
  elsif p_action = 'chat_contact' then
    return public.community_chat_contact(actor,p_payload);
  elsif p_action = 'chat_report' then
    return public.community_chat_report(actor,p_payload);
  end if;
  raise exception 'Unbekannte Chataktion.';
end;
$$;

create or replace function public.community_chat_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  introduced timestamptz:=public.privacy_cutover();
  due record;
begin
  -- Reguläre Fristen gelten weiterhin, auch bei einer separaten Fallkopie.
  delete from public.community_chat_messages m where m.created_at<=now()-interval '30 days'
    and not public.privacy_is_held('account',m.author_id::text);
  delete from public.community_direct_messages m using public.community_direct_chats d
    where d.id=m.chat_id
      and (m.created_at<=now()-interval '90 days' or
        (d.status='declined' and (d.updated_at>=introduced or now()>=introduced+interval '30 days')))
      and not public.privacy_is_held('account',m.author_id::text);
  -- Leere abgelaufene Dialoge löschen. Bei Blockierung nur das Kontopaar
  -- mit der Sperre erhalten. Eine Ablehnung gilt bis zum Ende der Kontaktfrist.
  delete from public.community_direct_chats d where not d.first_blocked and not d.second_blocked
    and d.updated_at<=now()-interval '90 days'
    and not exists(select from public.community_direct_messages m where m.chat_id=d.id)
    and not public.privacy_is_held('account',d.first_id::text)
    and not public.privacy_is_held('account',d.second_id::text);
  update public.community_direct_chats d
    set requester_id=case when d.updated_at<=now()-interval '90 days' then null else d.requester_id end,
        status=case when d.updated_at<=now()-interval '90 days' then 'new' else d.status end,
        first_read=0,second_read=0
    where (d.status='declined' or ((d.first_blocked or d.second_blocked) and d.updated_at<=now()-interval '90 days'))
      and (d.status<>'new' or d.first_read<>0 or d.second_read<>0)
      and (d.updated_at>=introduced or now()>=introduced+interval '30 days')
      and not exists(select from public.community_direct_messages m where m.chat_id=d.id)
      and not public.privacy_is_held('account',d.first_id::text)
      and not public.privacy_is_held('account',d.second_id::text);

  -- Abgewiesene Meldungen früher bereinigen. Eine offene Beschwerde wird
  -- ausschließlich durch den gezielten Vorbehalt auf diesen Fall gesichert.
  delete from public.community_chat_cases c
    where c.decision<>'ban'
      and (c.decided_at<=now()-interval '90 days'
        or (c.decision='dismiss' and c.decided_at<=now()-interval '30 days'
          and (c.decided_at>=introduced or now()>=introduced+interval '30 days')))
      and not public.community_case_held(c);
  perform public.community_minimize_cases(null);
  -- Jede Fälligkeit einmal melden. Bloßes Öffnen setzt die Frist nicht zurück.
  for due in select * from public.community_moderation_due() loop
    update public.community_chat_cases set notified_at=now()
      where id=due.case_id and (notified_at is null or notified_at<due.due_at)
        and (checked_at is null or checked_at<due.due_at)
        and ((due.review_kind='open' and decision is null) or (due.review_kind='ban' and decision='ban'));
    if found then perform public.community_notify(null,'report','reports',due.case_id::text); end if;
  end loop;

  perform public.community_feedback_cleanup(null);
  delete from public.community_limits l
    where l.started_at+make_interval(secs=>l.window_seconds)<=now()
      and (l.started_at>=introduced or now()>=introduced+interval '30 days')
      and not public.privacy_is_held('account',l.user_id::text);
end;
$$;

revoke all on function
  public.community_chat_restriction(uuid,bigint),
  public.community_chat_open_reports(),
  public.community_chat_people(uuid,text),
  public.community_direct_summary(uuid,public.community_direct_chats),
  public.community_chat_page(bigint,jsonb),
  public.community_chat_send(uuid,jsonb),
  public.community_chat_contact(uuid,jsonb),
  public.community_chat_report(uuid,jsonb),
  public.community_chat_review(uuid,jsonb),
  public.community_chat_decide(uuid,jsonb),
  public.community_chat_request(text,jsonb)
from public, anon, authenticated;revoke all on function public.community_chat_read(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;revoke all on function public.community_chat_case_summary(public.community_chat_cases) from public, anon, authenticated, service_role;revoke all on function public.community_chat_reports_page(jsonb) from public, anon, authenticated, service_role;revoke all on function public.community_chat_cleanup() from public, anon, authenticated, service_role;
