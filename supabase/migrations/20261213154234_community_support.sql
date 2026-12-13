-- Community und Support: Profil, Glocke, Raum, Direktnachrichten, Moderation, Tickets und Forum.

-- Kontoweite Community-Profile, Eingangsereignisse und private Zustellung.
create table public.community_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 40 and display_name !~ '[[:cntrl:]@]'),
  handle text not null check (handle ~ '^[A-Za-z0-9_-]{3,24}$')
);
comment on table public.community_profiles is 'Frei gewählte öffentliche Namen ohne private Kontodaten.';
create unique index community_handles on public.community_profiles(lower(handle));

create table public.community_notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  target text not null check (target in ('chat','direct','reports','tickets','team','feedback','feedback_admin')),
  entity text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  hidden boolean not null default false
);
comment on table public.community_notifications is 'Persönliche Glocke ohne Nachrichtentexte, jeweils eine Zeile pro Eingang.';
create index community_inbox on public.community_notifications(recipient_id, id desc);
create index community_inbox_unread on public.community_notifications(recipient_id,target,entity) where read_at is null;
create index community_inbox_expiry on public.community_notifications(created_at);

create table public.community_limits (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null,
  started_at timestamptz not null default now(),
  actions integer not null default 1,
  unique (user_id,scope)
);
comment on table public.community_limits is 'Zeitfenster für kontobezogene Aktionen.';

-- Direkte Zugriffe sind gesperrt. Ausschließlich geprüfte Aktionen über community_request.
alter table public.community_profiles enable row level security;
alter table public.community_notifications enable row level security;
alter table public.community_limits enable row level security;
revoke all on public.community_profiles, public.community_notifications, public.community_limits from public, anon, authenticated;
revoke all on sequence public.community_notifications_id_seq, public.community_limits_id_seq from public, anon, authenticated;
create policy "Eigenes Community-Profil" on public.community_profiles for select to authenticated using (user_id=(select auth.uid()));
create policy "Eigene Community-Ereignisse" on public.community_notifications for select to authenticated using (recipient_id=(select auth.uid()));
create policy "Eigene Aktionsgrenzen" on public.community_limits for select to authenticated using (user_id=(select auth.uid()));

create function public.community_limit(p_scope text,p_count integer,p_seconds integer)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  insert into public.community_limits as l (user_id,scope) values (auth.uid(),p_scope)
  on conflict (user_id,scope) do update
  set actions=case when l.started_at<=now()-make_interval(secs=>p_seconds) then 1 else l.actions+1 end,
      started_at=case when l.started_at<=now()-make_interval(secs=>p_seconds) then now() else l.started_at end
  returning actions into v_count;
  if v_count>p_count then raise exception 'Bitte warte einen Moment und versuche es erneut.'; end if;
end;
$$;

create function public.community_person(p_user_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',p.user_id,'name',p.display_name,'handle',p.handle)
  from public.community_profiles p where user_id=p_user_id;
$$;

create function public.community_paid(p_user_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.platform_operators where user_id=p_user_id)
  or exists(select 1 from public.cloud_beta_subscriptions s where s.account_id=p_user_id and public.account_beta_has_access(s));
$$;

create function public.community_can_listen() returns boolean language sql stable security definer set search_path = '' as $$
  select public.community_paid(auth.uid());
$$;
revoke all on function public.community_can_listen() from public, anon;
grant execute on function public.community_can_listen() to authenticated;
create policy "Persönliche Community-Updates" on realtime.messages for select to authenticated
using (extension='broadcast' and topic=(select realtime.topic()) and
  (topic='community:account:' || (select auth.uid())::text or
   (topic='community:chat:general' and (select public.community_can_listen())) or
   topic='community:feedback:board'));

create function public.community_signal(p_user_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select realtime.send('{}'::jsonb,'community_changed',
    coalesce('community:account:' || p_user_id::text,'community:chat:general'),true);
$$;
create function public.community_admin_signal()
returns void language sql security invoker set search_path = '' as $$
  select public.community_signal(user_id) from public.platform_operators;
$$;

create function public.community_notify(p_recipient uuid,p_kind text,p_target text,p_entity text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_recipient is null then
    insert into public.community_notifications(recipient_id,kind,target,entity)
    select user_id,p_kind,p_target,p_entity from public.platform_operators;
    perform public.community_admin_signal();
  else
    insert into public.community_notifications(recipient_id,kind,target,entity)
    values(p_recipient,p_kind,p_target,p_entity);
    perform public.community_signal(p_recipient);
  end if;
end;
$$;
revoke all on function public.community_limit(text,integer,integer),public.community_person(uuid),
  public.community_paid(uuid),public.community_signal(uuid),public.community_admin_signal(),
  public.community_notify(uuid,text,text,text) from public,anon,authenticated;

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
  select count(*)::integer from public.community_chat_cases where decision is null and public.is_platform_operator()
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

create function public.community_chat_read(p_user uuid, p_payload jsonb, p_restriction jsonb)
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
    perform public.community_notify(peer_id,case when requested then 'request' else 'direct' end,'direct',p_user::text);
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
    or (details = '' and (category <> 'Chatprüfung' or not public.is_platform_operator())) then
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

create function public.community_chat_case_summary(p_case public.community_chat_cases)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with reports as (
    select r.id,r.reason,r.body,r.created_at,coalesce(public.community_person(r.reporter_id),
      jsonb_build_object('id',null,'name','Gelöschtes Konto','handle','')) as reporter
    from public.community_chat_reports r where r.case_id = p_case.id
  )
  select jsonb_build_object(
    'id',p_case.id,'author',public.community_person(p_case.author_id),
    'reason',coalesce((select reason from reports order by id limit 1),'Archiviert'),
    'reporter',coalesce((select reporter from reports order by id limit 1), jsonb_build_object('id',null,'name','Archiviert','handle','')),
    'body',coalesce((select body from reports order by id limit 1),''),
    'private',p_case.is_direct,'createdAt',p_case.created_at,
    'message',jsonb_build_object('id',p_case.message_id,'author',public.community_person(p_case.author_id),
       'body',coalesce(p_case.original_body,'Beleg gelöscht'),'createdAt',p_case.sent_at,'reply',null,'mentions','[]'::jsonb),
    'status',case when p_case.decision is null then 'new' when p_case.decision = 'dismiss' then 'dismissed' else 'decided' end,
    'decision',p_case.decision,
    'note',(select a.reason from public.community_chat_actions a where a.case_id = p_case.id and a.kind = p_case.decision order by a.id desc limit 1),
    'restriction',public.community_chat_restriction(p_case.author_id,p_case.id),
    'reportCount',(select count(*) from reports)
  )
$$;

create function public.community_chat_reports_page(p_payload jsonb)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as (
    select c.id from public.community_chat_cases c
      join public.community_profiles cp on cp.user_id = c.author_id
    where (p_payload->>'beforeId' is null or c.id < (p_payload->>'beforeId')::bigint)
      and case p_payload->>'status'
        when 'new' then c.decision is null
        when 'decided' then c.decision is not null and c.decision <> 'dismiss'
        when 'dismissed' then c.decision = 'dismiss' else true end
      and (coalesce(p_payload->>'query','') = ''
        or strpos(lower('M-' || c.id || ' ' || cp.display_name || ' @' || cp.handle),lower(p_payload->>'query')) > 0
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
  if not found or report_case.author_id = p_user then raise exception 'Du kannst diesen Fall nicht bearbeiten.'; end if;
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
    if not public.is_platform_operator() then raise exception 'Du hast keinen Zugriff auf die Moderation.'; end if;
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

create function public.community_chat_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  -- Aufbewahrungsfristen für Raum, Direktnachrichten und erledigte Fälle.
  -- Zitate verlieren ihre Referenz, Erwähnungen verfallen mit dem Original.
  delete from public.community_chat_messages where created_at <= now() - interval '30 days';
  delete from public.community_direct_messages where created_at <= now() - interval '90 days';
  delete from public.community_direct_chats d where not d.first_blocked and not d.second_blocked
    and d.updated_at <= now() - interval '90 days' and not exists(
      select from public.community_direct_messages m where m.chat_id = d.id);
  delete from public.community_chat_cases where decided_at <= now() - interval '90 days' and decision <> 'ban';

  -- Bei noch aktiven Ausschlüssen nur den Sperrgrund und die für eine
  -- Aufhebung nötige Zuordnung aufbewahren. Belege und Meldungen verfallen.
  update public.community_chat_cases set original_body = null
    where decision = 'ban' and decided_at <= now() - interval '90 days' and original_body is not null;
  delete from public.community_chat_reports r using public.community_chat_cases c
    where r.case_id = c.id and c.original_body is null;
  delete from public.community_chat_actions a using public.community_chat_cases c
    where a.case_id = c.id and c.original_body is null and a.kind in ('history','review');
end;
$$;

revoke all on function
  public.community_chat_restriction(uuid,bigint),
  public.community_chat_open_reports(),
  public.community_chat_people(uuid,text),
  public.community_direct_summary(uuid,public.community_direct_chats),
  public.community_chat_page(bigint,jsonb),
  public.community_chat_read(uuid,jsonb,jsonb),
  public.community_chat_send(uuid,jsonb),
  public.community_chat_contact(uuid,jsonb),
  public.community_chat_report(uuid,jsonb),
  public.community_chat_case_summary(public.community_chat_cases),
  public.community_chat_reports_page(jsonb),
  public.community_chat_review(uuid,jsonb),
  public.community_chat_decide(uuid,jsonb),
  public.community_chat_request(text,jsonb),
  public.community_chat_cleanup()
from public, anon, authenticated;

-- Private Supportfälle, Nachrichten und neu kodierte Screenshots, unabhängig vom Workspace.
create table public.support_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  category text not null check (char_length(category) between 1 and 50),
  status text not null default 'new' check (status in ('new','open','waiting','solved')),
  assigned_id uuid references public.platform_operators(user_id) on delete set null,
  updated_at timestamptz not null default now(),
  waiting_since timestamptz default now()
);
comment on table public.support_tickets is 'Private Supportfälle eines Kontos, keine Workspace-Daten.';
create index support_tickets_owner on public.support_tickets(user_id,updated_at desc);
create index support_tickets_queue on public.support_tickets(status,waiting_since);
create index support_tickets_assignee on public.support_tickets(assigned_id);

create table public.support_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  content bytea not null check (octet_length(content) between 30 and 5242880),
  created_at timestamptz not null default now()
);
comment on table public.support_images is 'Private WebP- und JPEG-Bilder ohne öffentliche URL. Inhalt nur bei einzeln geprüftem Abruf.';
create index support_images_owner on public.support_images(user_id,created_at);

create table public.support_messages (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references public.support_tickets(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  staff boolean not null,
  body text not null check (char_length(body) between 1 and 2000),
  image_id uuid unique references public.support_images(id) on delete set null,
  created_at timestamptz not null default now(),
  request_id uuid not null,
  unique(sender_id,request_id)
);
comment on table public.support_messages is 'Antworten auf einen privaten Supportfall mit Wiederholschutz.';
create index support_conversation on public.support_messages(ticket_id,id);
alter table public.support_tickets enable row level security;
alter table public.support_images enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_tickets,public.support_images,public.support_messages from public,anon,authenticated;
revoke all on sequence public.support_tickets_id_seq, public.support_messages_id_seq from public, anon, authenticated;
create policy "Eigene Fälle" on public.support_tickets for select to authenticated using(user_id=(select auth.uid()));
create policy "Eigene Supportbilder" on public.support_images for select to authenticated using(user_id=(select auth.uid()));
create policy "Eigene Supportgespräche" on public.support_messages for select to authenticated
  using(exists(select 1 from public.support_tickets t where t.id=ticket_id and t.user_id=(select auth.uid())));

create function public.community_ticket_summary(p_ticket public.support_tickets,p_admin boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('id',p_ticket.id,'title',p_ticket.title,'category',p_ticket.category,
   'author',coalesce((select email from auth.users where id=p_ticket.user_id),'Konto'),
   'assigned',case when p_ticket.assigned_id is not null then case when p_admin then
      coalesce((select display_name from public.community_profiles where user_id=p_ticket.assigned_id),'Support') else 'Support' end end,
   'mine',p_ticket.assigned_id is not distinct from auth.uid(),'status',p_ticket.status,'updatedAt',p_ticket.updated_at,
   'unread',exists(select 1 from public.community_notifications n where n.recipient_id=auth.uid()
        and n.target=case when p_admin then 'team' else 'tickets' end and n.entity=p_ticket.id::text and n.read_at is null));
$$;

-- Canvas liefert bei fehlendem WebP-Encoder JPEG. Bis zum Beginn der Bilddaten
-- die Segmentgrenzen und die Abmessungen prüfen. Keine EXIF- oder Kommentarsegmente.
create function public.community_jpeg_dimensions(p_bytes bytea)
returns integer[] language plpgsql immutable strict security invoker set search_path = '' as $$
declare
  v_pos integer:=2;
  v_length integer:=octet_length(p_bytes);
  v_marker integer;
  v_size integer;
  v_width integer;
  v_height integer;
  v_quantization boolean:=false;
  v_huffman boolean:=false;
begin
  if substring(p_bytes from 1 for 3)<>decode('ffd8ff','hex')
     or substring(p_bytes from v_length-1 for 2)<>decode('ffd9','hex') then return null; end if;
  for i in 1..128 loop
    exit when v_pos+4>=v_length-2;
    exit when get_byte(p_bytes,v_pos)<>255;
    v_marker:=get_byte(p_bytes,v_pos+1);
    v_size:=get_byte(p_bytes,v_pos+2)*256+get_byte(p_bytes,v_pos+3);
    exit when v_size<2 or v_pos+2+v_size>=v_length-2;
    if v_marker in (192,193,194) then
      exit when v_width is not null or v_size<11;
      exit when get_byte(p_bytes,v_pos+4)<>8 or get_byte(p_bytes,v_pos+9) not in (1,3)
        or v_size<>8+3*get_byte(p_bytes,v_pos+9);
      v_height:=get_byte(p_bytes,v_pos+5)*256+get_byte(p_bytes,v_pos+6);
      v_width:=get_byte(p_bytes,v_pos+7)*256+get_byte(p_bytes,v_pos+8);
    elsif v_marker=219 then
      exit when v_size<67;
      v_quantization:=true;
    elsif v_marker=196 then
      exit when v_size<20;
      v_huffman:=true;
    elsif v_marker=218 then
      exit when not (v_quantization and v_huffman) or v_width is null or v_size<8;
      exit when v_size<>6+2*get_byte(p_bytes,v_pos+4);
      return array[v_width,v_height];
    elsif v_marker not in (224,226,238,221) then
      exit;
    end if;
    v_pos:=v_pos+2+v_size;
  end loop;
  return null;
end;
$$;
revoke all on function public.community_jpeg_dimensions(bytea) from public,anon,authenticated;

create function public.community_upload(p_bytes bytea)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  v_width integer;
  v_height integer;
  v_size bigint;
  v_dimensions integer[];
begin
  perform public.community_limit('support_image',20,3600);
  if p_bytes is null or octet_length(p_bytes) not between 30 and 5242880 then
    raise exception 'Ungültiges Supportbild.';
  end if;
  if substring(p_bytes from 1 for 4)='RIFF'::bytea and substring(p_bytes from 9 for 4)='WEBP'::bytea then
    v_size:=get_byte(p_bytes,16)+get_byte(p_bytes,17)*256+get_byte(p_bytes,18)*65536+get_byte(p_bytes,19)*16777216::bigint;
    if v_size+20+v_size%2<>octet_length(p_bytes) or
       get_byte(p_bytes,4)+get_byte(p_bytes,5)*256+get_byte(p_bytes,6)*65536+get_byte(p_bytes,7)*16777216::bigint<>octet_length(p_bytes)-8 then
      raise exception 'Ungültige Bildgröße.';
    end if;
    if substring(p_bytes from 13 for 4)='VP8 '::bytea and substring(p_bytes from 24 for 3)=decode('9d012a','hex') then
      v_width:=get_byte(p_bytes,26)+(get_byte(p_bytes,27)&63)*256;
      v_height:=get_byte(p_bytes,28)+(get_byte(p_bytes,29)&63)*256;
    elsif substring(p_bytes from 13 for 4)='VP8L'::bytea and get_byte(p_bytes,20)=47 then
      v_width:=1+get_byte(p_bytes,21)+(get_byte(p_bytes,22)&63)*256;
      v_height:=1+(get_byte(p_bytes,22)>>6)+get_byte(p_bytes,23)*4+(get_byte(p_bytes,24)&15)*1024;
    else
      raise exception 'Bitte wähle ein statisches Bild.';
    end if;
  else
    v_dimensions:=public.community_jpeg_dimensions(p_bytes);
    if v_dimensions is null then raise exception 'Ungültiges Supportbild.'; end if;
    v_width:=v_dimensions[1];
    v_height:=v_dimensions[2];
  end if;
  if v_width not between 1 and 3000 or v_height not between 1 and 3000 then raise exception 'Ungültige Bildabmessungen.'; end if;
  insert into public.support_images(user_id,content) values(auth.uid(),p_bytes) returning id into v_id;
  return v_id;
end;
$$;

create function public.community_ticket_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_admin boolean:=coalesce((p_payload->>'admin')::boolean,false);
  v_ticket public.support_tickets;
  v_id bigint:=(p_payload->>'id')::bigint;
  v_image uuid:=nullif(p_payload->>'path','')::uuid;
  v_request uuid:=(p_payload->>'requestId')::uuid;
  v_filter text:=coalesce(p_payload->>'filter','all');
  v_query text:=lower(btrim(coalesce(p_payload->>'query','')));
  v_rows jsonb;
  v_operation text:=p_payload->>'action';
  v_kind text;
begin
  if v_admin and not public.is_platform_operator() then raise exception 'Keine Supportberechtigung.'; end if;
  if p_action='ticket_upload' then
    if char_length(p_payload->>'base64')>6990508 then raise exception 'Das Bild ist zu groß.'; end if;
    return to_jsonb(public.community_upload(decode(p_payload->>'base64','base64')));
  elsif p_action='ticket_download' then
    select to_jsonb(encode(i.content,'base64')) into v_rows
      from public.support_images i join public.support_messages m on m.image_id=i.id
      join public.support_tickets t on t.id=m.ticket_id
      where i.id=v_image and (t.user_id=v_user or public.is_platform_operator());
    if not found then raise exception 'Bild nicht verfügbar.'; end if;
    return v_rows;
  elsif p_action='ticket_discard' then
    perform 1 from public.support_images where id=v_image and user_id=v_user for update;
    if found then
      delete from public.support_images where id=v_image and user_id=v_user
        and not exists(select 1 from public.support_messages where image_id=v_image);
    end if;
    return null;
  elsif p_action='ticket_list' then
    select coalesce(jsonb_agg(public.community_ticket_summary(q.t,v_admin)),'[]') into v_rows from (
      select t from public.support_tickets t join auth.users u on u.id=t.user_id
      where (v_admin or t.user_id=v_user)
        and (v_filter='all' or (v_filter='active' and t.status<>'solved') or (v_filter='mine' and t.assigned_id=v_user)
          or (v_filter='todo' and t.status in ('new','open')) or t.status=v_filter)
        and strpos(lower(concat_ws(' ', 'FB-'||t.id,t.title,t.category,u.email)),v_query)>0
      order by case when v_admin then t.waiting_since end asc nulls last,t.updated_at desc,t.id desc
      limit 41 offset greatest(0,(p_payload->>'offset')::integer)
    ) q;
    return jsonb_build_object('items',v_rows-40,'more',jsonb_array_length(v_rows)>40);
  end if;

  if p_action in ('ticket_create','ticket_send') then
    if v_request is null then raise exception 'Anfragekennung fehlt.'; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_user::text||v_request::text,0));
    select to_jsonb(ticket_id) into v_rows from public.support_messages where sender_id=v_user and request_id=v_request;
    if found then return v_rows; end if;
    if v_image is not null then
      perform 1 from public.support_images where id=v_image and user_id=v_user for update;
      if not found or exists(select 1 from public.support_messages where image_id=v_image) then raise exception 'Bild nicht verfügbar.'; end if;
    end if;
    if btrim(coalesce(p_payload->>'body',''))='' then raise exception 'Nachricht fehlt.'; end if;
  end if;

  if p_action='ticket_create' then
    v_admin:=false;
    perform public.community_limit('new_ticket',10,3600);
    insert into public.support_tickets(user_id,title,category)
      values(v_user,btrim(p_payload->>'title'),btrim(p_payload->>'category')) returning * into v_ticket;
    v_kind:='new_ticket';
  else
    select * into v_ticket from public.support_tickets where id=v_id and (v_admin or user_id=v_user) for update;
    if not found then raise exception 'Ticket nicht verfügbar.'; end if;
  end if;
  if p_action='ticket_get' then
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'staff',m.staff,'body',m.body,'createdAt',m.created_at,
      'path',m.image_id,'author',case when m.staff then coalesce((select display_name from public.community_profiles where user_id=m.sender_id),'Support')
      when v_admin then coalesce((select email from auth.users where id=v_ticket.user_id),'Konto') else 'Du' end) order by m.id asc),'[]')
    into v_rows from (select * from public.support_messages where ticket_id=v_id
      and (p_payload->>'before' is null or id<(p_payload->>'before')::bigint) order by id desc limit 51) m;
    return jsonb_build_object('ticket',public.community_ticket_summary(v_ticket,v_admin),'messages',
      case when jsonb_array_length(v_rows)>50 then v_rows-0 else v_rows end,'more',jsonb_array_length(v_rows)>50);
  elsif p_action='ticket_state' then
    if v_operation='take' and v_admin and v_ticket.assigned_id is null and v_ticket.status<>'solved' then
      update public.support_tickets set assigned_id=v_user,status='open',waiting_since=coalesce(waiting_since,now()) where id=v_id;
      perform public.community_admin_signal();
      return null;
    elsif (v_operation='solve' and v_ticket.status<>'solved') or (v_operation='reopen' and v_ticket.status='solved') then
      perform public.community_limit('ticket_state',30,60);
      update public.support_tickets set status=case when v_operation='solve' then 'solved' else 'open' end,
        waiting_since=case when v_operation='reopen' then now() else null end,updated_at=now() where id=v_id;
      v_kind:=v_operation;
    else raise exception 'Das Ticket hat sich geändert. Bitte öffne es erneut.';
    end if;
  elsif p_action in ('ticket_create','ticket_send') then
    if v_ticket.status='solved' then raise exception 'Öffne das Ticket zuerst wieder.'; end if;
    perform public.community_limit('ticket_send',30,60);
    insert into public.support_messages(ticket_id,sender_id,staff,body,image_id,request_id)
    values(v_ticket.id,v_user,v_admin,btrim(p_payload->>'body'),v_image,v_request);
    if p_action='ticket_send' then
      update public.support_tickets set status=case when v_admin and coalesce((p_payload->>'waiting')::boolean,true) then 'waiting' else 'open' end,
        waiting_since=case when v_admin then null else coalesce(waiting_since,now()) end,
        assigned_id=case when v_admin then coalesce(assigned_id,v_user) else assigned_id end,updated_at=now()
      where id=v_id;
      v_kind:='ticket_reply';
    end if;
  else raise exception 'Unbekannte Ticketaktion.';
  end if;
  if v_admin then
    perform public.community_notify(v_ticket.user_id,v_kind,'tickets',v_ticket.id::text);
    perform public.community_admin_signal();
  else
    perform public.community_notify(v_ticket.assigned_id,v_kind,'team',v_ticket.id::text);
    if v_ticket.assigned_id is not null then perform public.community_admin_signal(); end if;
    perform public.community_signal(v_user);
  end if;
  return to_jsonb(v_ticket.id);
end;
$$;
revoke all on function public.community_ticket_summary(public.support_tickets,boolean),
  public.community_upload(bytea), public.community_ticket_request(text,jsonb) from public,anon,authenticated;

-- Öffentlich innerhalb von Flipbase, je Konto eine Stimme. Meldungen bleiben beim Team.
create table public.feedback_posts (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('bug','idea')),
  title text not null check(char_length(title) between 1 and 100),
  body text not null check(char_length(body) between 1 and 2000),
  status text not null default 'open' check(status in ('open','review','planned','working','done','declined')),
  answer text check(char_length(answer)<=2000),
  hidden boolean not null default false,
  merged_into bigint references public.feedback_posts(id),
  check (merged_into is null or merged_into<>id)
);
comment on table public.feedback_posts is 'Fehler und Ideen, mit optionaler Teamantwort und Verweis bei Dubletten.';
create index feedback_authors on public.feedback_posts(user_id);
create index feedback_merges on public.feedback_posts(merged_into);

create table public.feedback_votes (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feedback_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  unique(post_id,user_id)
);
comment on table public.feedback_votes is 'Interessenten je Beitrag, öffentlich ist nur die Summe.';
create index feedback_voters on public.feedback_votes(user_id);

create table public.feedback_reports (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feedback_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check(char_length(body) between 1 and 2000),
  unique(post_id,user_id)
);
comment on table public.feedback_reports is 'Offene Meldungen zu sichtbaren Beiträgen.';
create index feedback_reporters on public.feedback_reports(user_id);
alter table public.feedback_posts enable row level security;
alter table public.feedback_votes enable row level security;
alter table public.feedback_reports enable row level security;
revoke all on public.feedback_posts,public.feedback_votes,public.feedback_reports from public,anon,authenticated;
revoke all on sequence
  public.feedback_posts_id_seq,
  public.feedback_votes_id_seq,
  public.feedback_reports_id_seq
from public, anon, authenticated;
create policy "Sichtbare Beiträge" on public.feedback_posts for select to authenticated using (not hidden and merged_into is null);
create policy "Eigene Stimmen" on public.feedback_votes for select to authenticated using (user_id=(select auth.uid()));
create policy "Eigene Beitragsmeldungen" on public.feedback_reports for select to authenticated using (user_id=(select auth.uid()));

create function public.community_post(p_post public.feedback_posts,p_admin boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('id',p_post.id,'title',p_post.title,'body',p_post.body,'kind',p_post.kind,
   'author',coalesce(public.community_person(p_post.user_id)->>'name','Ehemaliges Mitglied'),
   'status',p_post.status,'answer',p_post.answer,'hidden',p_post.hidden,'createdAt',p_post.created_at,
   'votes',(select count(*) from public.feedback_votes where post_id=p_post.id),
   'voted',exists(select 1 from public.feedback_votes where post_id=p_post.id and user_id=auth.uid()),
   'reported',exists(select 1 from public.feedback_reports where post_id=p_post.id and (p_admin or user_id=auth.uid())),
   'reports',case when p_admin then (select coalesce(jsonb_agg(r.body),'[]') from public.feedback_reports r where r.post_id=p_post.id) else '[]'::jsonb end);
$$;

create function public.community_feedback_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_admin boolean:=coalesce((p_payload->>'admin')::boolean,false);
  v_post public.feedback_posts;
  v_id bigint:=(p_payload->>'id')::bigint;
  v_into bigint:=(p_payload->>'into')::bigint;
  v_kind text:=coalesce(p_payload->>'kind','all');
  v_query text:=lower(btrim(coalesce(p_payload->>'query','')));
  v_rows jsonb;
  v_result jsonb;
  v_recipient uuid;
begin
  if v_admin and not public.is_platform_operator() then raise exception 'Keine Berechtigung.'; end if;
  if p_action='feedback_list' then
    select coalesce(jsonb_agg(public.community_post(q.p,v_admin)),'[]') into v_rows from (
      select p from public.feedback_posts p where p.merged_into is null
      and (case when v_admin and v_kind='hidden' then p.hidden
         when v_admin and v_kind='reported' then exists(select 1 from public.feedback_reports r where r.post_id=p.id)
         else not p.hidden and v_kind in ('all',p.kind) end)
      and strpos(lower(concat_ws(' ',p.title,p.body,'#'||p.id)),v_query)>0
      order by case when p_payload->>'sort'='votes' then (select count(*) from public.feedback_votes v where v.post_id=p.id) end desc,p.id desc
      limit 41 offset greatest(0,(p_payload->>'offset')::integer)
    ) q;
    return jsonb_build_object('items',v_rows-40,'more',jsonb_array_length(v_rows)>40);
  elsif p_action='feedback_create' then
    if public.community_person(v_user) is null then raise exception 'Bitte wähle zuerst deinen Community-Namen.'; end if;
    perform public.community_limit('feedback_new',10,3600);
    insert into public.feedback_posts(user_id,title,body,kind)
      values(v_user,btrim(p_payload->>'title'),btrim(p_payload->>'body'),v_kind) returning id into v_id;
    perform public.community_notify(null,'post','feedback_admin',v_id::text);
    v_result:=to_jsonb(v_id);
  else
    if p_action='feedback_merge' and v_admin then
      perform pg_advisory_xact_lock(hashtextextended('community_feedback_merge',0));
    end if;
    select * into v_post from public.feedback_posts p where p.id=v_id and (v_admin or not p.hidden) for update;
    if not found then raise exception 'Beitrag nicht verfügbar.'; end if;
    if v_post.merged_into is not null then
      if p_action<>'feedback_get' then raise exception 'Dieser Beitrag wurde zusammengeführt. Öffne ihn erneut.'; end if;
      select * into v_post from public.feedback_posts p where p.id=v_post.merged_into and (v_admin or not p.hidden);
      if not found then raise exception 'Beitrag nicht verfügbar.'; end if;
    end if;
    if p_action='feedback_get' then return public.community_post(v_post,v_admin); end if;
    if p_action='feedback_vote' and not v_post.hidden then
      perform public.community_limit('feedback_vote',60,60);
      if (p_payload->>'voted')::boolean then
        insert into public.feedback_votes(post_id,user_id) values(v_id,v_user) on conflict do nothing;
      else
        delete from public.feedback_votes where post_id=v_id and user_id=v_user;
      end if;
      v_result:=public.community_post(v_post,v_admin);
    elsif p_action='feedback_report' and not v_post.hidden then
      perform public.community_limit('feedback_report',12,3600);
      insert into public.feedback_reports(post_id,user_id,body) values(v_id,v_user,btrim(p_payload->>'body'))
        on conflict(post_id,user_id) do update set body=excluded.body;
      perform public.community_notify(null,'post_report','feedback_admin',v_id::text);
      return null;
    elsif v_admin and p_action='feedback_update' then
      update public.feedback_posts set status=p_payload->>'status',answer=nullif(btrim(p_payload->>'answer'),''),
        hidden=(p_payload->>'hidden')::boolean where id=v_id;
      delete from public.feedback_reports where post_id=v_id;
      if not (p_payload->>'hidden')::boolean and (v_post.status is distinct from p_payload->>'status'
         or v_post.answer is distinct from nullif(btrim(p_payload->>'answer'),'')) then
        for v_recipient in select user_id from public.feedback_votes where post_id=v_id union select v_post.user_id loop
          if v_recipient is not null then
            perform public.community_notify(v_recipient,'post_change','feedback',v_id::text);
          end if;
        end loop;
      end if;
    elsif v_admin and p_action='feedback_merge' then
      perform 1 from public.feedback_posts where id=v_into and id<>v_id and not hidden and kind=v_post.kind and merged_into is null for update;
      if not found or v_post.hidden then raise exception 'Wähle einen anderen sichtbaren Beitrag derselben Art.'; end if;
      insert into public.feedback_votes(post_id,user_id)
        select v_into,user_id from public.feedback_votes where post_id=v_id on conflict do nothing;
      delete from public.feedback_votes where post_id=v_id;
      delete from public.feedback_reports where post_id=v_id;
      update public.feedback_posts set merged_into=v_into where id=v_id or merged_into=v_id;
      if v_post.user_id is not null then perform public.community_notify(v_post.user_id,'post_change','feedback',v_into::text); end if;
    else raise exception 'Unzulässige Beitragsaktion.';
    end if;
  end if;
  perform realtime.send('{}'::jsonb,'community_changed','community:feedback:board',true);
  return v_result;
end;
$$;
revoke all on function public.community_post(public.feedback_posts,boolean),
  public.community_feedback_request(text,jsonb) from public,anon,authenticated;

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
