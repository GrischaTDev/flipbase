-- Datenschutzanfragen, befristete Löschsperren, Ticketnachweise und nutzungsunabhängige Bereinigung für Community, Support und Beta.

-- Alle Zugriffe laufen über geprüfte Funktionen. Der Stichtag steht auch bei einer Wiederherstellung fest.
create table public.privacy_schedule (
  id bigint generated always as identity primary key check (id=1),
  introduced_at timestamptz not null default now(),
  failed_at timestamptz,
  last_success timestamptz
);
comment on table public.privacy_schedule is 'Einführungszeitpunkt und Zustand der täglichen Löschprüfung ohne Nutzerdaten.';
insert into public.privacy_schedule default values;

create table public.privacy_holds (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('account','report','post','ticket','archive')),
  entity text not null,
  reason text not null check (reason in ('dispute','restriction','obligation')),
  until_at timestamptz not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  check (until_at>created_at and until_at<=created_at+interval '367 days')
);
comment on table public.privacy_holds is 'Begründete, befristete Ausnahmen vom Löschlauf, ohne Freitexte.';
create index privacy_hold_lookup on public.privacy_holds(kind,entity,until_at) where released_at is null;

create table public.privacy_requests (
  id bigint generated always as identity primary key,
  subject_id uuid not null,
  email text not null,
  kind text not null check (kind in ('access','erase','correct','restrict','object','portability')),
  body text not null check (char_length(body) between 10 and 2000),
  status text not null default 'open' check (status in ('open','processing','closed')),
  created_at timestamptz not null default now(),
  due_at timestamptz not null,
  answer text check (char_length(answer) between 10 and 2000),
  erased_at timestamptz,
  reminded_at timestamptz,
  closed_at timestamptz,
  check ((status='closed')=(closed_at is not null) and (answer is null)=(closed_at is null))
);
comment on table public.privacy_requests is 'Betroffenenrechte unabhängig von Abo und Workspace. Zur Bearbeitung auch nach Wegfall des Zugangs verfügbar.';
create index privacy_request_user on public.privacy_requests(subject_id,id desc);
create index privacy_request_queue on public.privacy_requests(due_at) where closed_at is null;
create index privacy_request_expiry on public.privacy_requests(closed_at) where closed_at is not null;

create table public.privacy_ticket_reviews (
  id bigint generated always as identity primary key,
  ticket_id bigint not null unique references public.support_tickets(id) on delete cascade,
  reviewed_by uuid not null,
  reviewed_at timestamptz not null default now()
);
comment on table public.privacy_ticket_reviews is 'Freigabe der aktuell geprüften Nachrichten. Neue Antworten heben sie wieder auf.';

create table public.privacy_archives (
  id bigint generated always as identity primary key,
  ticket_id bigint not null,
  message_id bigint not null unique,
  kind text not null check (kind in ('business','receipt')),
  document_year integer not null,
  email text not null,
  title text not null,
  body text not null,
  staff boolean not null,
  image bytea,
  created_at timestamptz not null,
  archived_at timestamptz not null default now(),
  archived_by uuid not null,
  expires_at timestamptz not null check (expires_at>archived_at)
);
comment on table public.privacy_archives is 'Einzeln ausgewählte geschäftliche Nachweise. Keine Abhängigkeit von Ticket, Konto oder Abo.';
create index privacy_archive_deadline on public.privacy_archives(expires_at);

create table public.privacy_events (
  id bigint generated always as identity primary key,
  operator_id uuid not null,
  action text not null,
  reference_id bigint not null,
  created_at timestamptz not null default now()
);
comment on table public.privacy_events is 'Zugriffe und Entscheidungen im Datenschutzbereich ohne Inhalte, E-Mail-Adressen oder Bilddaten.';
create index privacy_event_expiry on public.privacy_events(created_at);

alter table public.privacy_schedule enable row level security;
revoke all on public.privacy_schedule from public,anon,authenticated,service_role;
revoke all on sequence public.privacy_schedule_id_seq from public,anon,authenticated,service_role;
create policy "Kein Direktzugriff" on public.privacy_schedule for select to authenticated using (false);
alter table public.privacy_holds enable row level security;
revoke all on public.privacy_holds from public,anon,authenticated,service_role;
revoke all on sequence public.privacy_holds_id_seq from public,anon,authenticated,service_role;
create policy "Kein Direktzugriff" on public.privacy_holds for select to authenticated using (false);
alter table public.privacy_requests enable row level security;
revoke all on public.privacy_requests from public,anon,authenticated,service_role;
revoke all on sequence public.privacy_requests_id_seq from public,anon,authenticated,service_role;
create policy "Kein Direktzugriff" on public.privacy_requests for select to authenticated using (false);
alter table public.privacy_ticket_reviews enable row level security;
revoke all on public.privacy_ticket_reviews from public,anon,authenticated,service_role;
revoke all on sequence public.privacy_ticket_reviews_id_seq from public,anon,authenticated,service_role;
create policy "Kein Direktzugriff" on public.privacy_ticket_reviews for select to authenticated using (false);
alter table public.privacy_archives enable row level security;
revoke all on public.privacy_archives from public,anon,authenticated,service_role;
revoke all on sequence public.privacy_archives_id_seq from public,anon,authenticated,service_role;
create policy "Kein Direktzugriff" on public.privacy_archives for select to authenticated using (false);
alter table public.privacy_events enable row level security;
revoke all on public.privacy_events from public,anon,authenticated,service_role;
revoke all on sequence public.privacy_events_id_seq from public,anon,authenticated,service_role;
create policy "Kein Direktzugriff" on public.privacy_events for select to authenticated using (false);

create function public.privacy_cutover()
returns timestamptz language sql stable security invoker set search_path = '' as $$
  select introduced_at from public.privacy_schedule where id=1;
$$;

create function public.privacy_is_held(p_kind text,p_id text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select from public.privacy_holds where kind=p_kind and entity=p_id and released_at is null and until_at>now());
$$;

create function public.privacy_ticket_held(p_ticket public.support_tickets)
returns boolean language sql stable security invoker set search_path = '' as $$
  select public.privacy_is_held('ticket',p_ticket.id::text) or public.privacy_is_held('account',p_ticket.user_id::text)
    or exists(select from public.support_messages m where m.ticket_id=p_ticket.id and m.staff
      and public.privacy_is_held('account',m.sender_id::text));
$$;

create function public.privacy_ticket_visible(p_ticket public.support_tickets,p_image boolean)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (p_ticket.status<>'solved' or now()<p_ticket.updated_at+
    case when p_image then interval '30 days' else interval '90 days' end
    or (not p_image and now()<public.privacy_cutover()+interval '30 days' and now()<p_ticket.updated_at+interval '180 days'))
    and not exists(select from public.privacy_holds where reason='restriction' and released_at is null and until_at>now()
      and ((kind='ticket' and entity=p_ticket.id::text) or (kind='account' and entity=p_ticket.user_id::text)));
$$;

-- Die Versionskennung schützt vor der Freigabe eines inzwischen ergänzten Gesprächs.
create function public.privacy_ticket_version(p_ticket_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce(max(id),0)::text from public.support_messages where ticket_id=p_ticket_id;
$$;

alter table public.support_tickets add column reminded_at timestamptz;
create function public.invalidate_ticket_review()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.privacy_ticket_reviews where ticket_id=new.ticket_id;
  update public.support_tickets set reminded_at=null where id=new.ticket_id and reminded_at is not null;
  return new;
end;
$$;
create trigger invalidate_ticket_review after insert on public.support_messages
  for each row execute function public.invalidate_ticket_review();

-- Bei Wiedereröffnung darf ein bereits abgelaufenes Bild nicht wieder erscheinen.
alter table public.support_images add column expired_at timestamptz;
create function public.expire_support_images()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.support_images i set expired_at=old.updated_at+interval '30 days'
    from public.support_messages m where m.ticket_id=old.id and m.image_id=i.id and i.expired_at is null;
  return new;
end;
$$;
create trigger expire_support_images before update of status on public.support_tickets
  for each row when (old.status='solved' and new.status<>'solved' and old.updated_at<=now()-interval '30 days')
  execute function public.expire_support_images();

-- Die neue Empfängergruppe enthält nur Verweise, nie Inhalte aus Anträgen.
alter table public.community_notifications drop constraint community_notifications_target_check;
alter table public.community_notifications add constraint community_notifications_target_check
  check (target in ('chat','direct','reports','tickets','team','feedback','feedback_admin','privacy','privacy_admin'));

revoke all on function public.privacy_cutover(),public.privacy_is_held(text,text),
  public.privacy_ticket_visible(public.support_tickets,boolean),public.privacy_ticket_held(public.support_tickets),
  public.privacy_ticket_version(bigint),public.invalidate_ticket_review(),public.expire_support_images()
  from public,anon,authenticated,service_role;

-- Ergänzend zu den laufenden 30-/90-Tage-Fristen. Neue, kürzere Fristen
-- erhalten für Bestandsdaten einen Vorlauf von 30 Tagen ab Einführung.
alter table public.community_limits add column window_seconds integer not null default 3600 check (window_seconds > 0);
update public.community_limits set window_seconds=60
  where scope in ('chat_send','chat_contact','feedback_vote','ticket_send','ticket_state');

create or replace function public.community_limit(p_scope text,p_count integer,p_seconds integer)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  insert into public.community_limits as l (user_id,scope,window_seconds)
    values ((select auth.uid()),p_scope,p_seconds)
  on conflict (user_id,scope) do update
  set actions=case when l.started_at<=now()-make_interval(secs=>p_seconds) then 1 else l.actions+1 end,
      started_at=case when l.started_at<=now()-make_interval(secs=>p_seconds) then now() else l.started_at end,
      window_seconds=p_seconds
  returning actions into v_count;
  if v_count>p_count then raise exception 'Bitte warte einen Moment und versuche es erneut.'; end if;
end;
$$;

-- Die ursprünglichen Zeitpunkte von Abschluss, Ausblendung und Zusammenführung
-- sind im Bestand nicht rekonstruierbar. Deren Frist beginnt daher erst jetzt.
alter table public.feedback_posts
  add column retired_at timestamptz,
  add column answered_by uuid references auth.users(id) on delete set null;
update public.feedback_posts set retired_at=now()
  where status in ('done','declined') or hidden or merged_into is not null;
create index feedback_retired_idx on public.feedback_posts(retired_at) where retired_at is not null;
create index feedback_answered_by_idx on public.feedback_posts(answered_by) where answered_by is not null;

create function public.community_feedback_retirement()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op='UPDATE' and exists (
    select from public.privacy_holds h where h.kind='post' and h.entity=old.id::text
      and h.reason='restriction' and h.released_at is null and h.until_at>now()
  ) and (old.hidden or not new.hidden or new.status is distinct from old.status
         or new.answer is distinct from old.answer or new.merged_into is distinct from old.merged_into) then
    raise exception 'Dieser Beitrag ist bis zur Prüfung gesperrt.';
  end if;
  -- Ein Wechsel zwischen zwei abgeschlossenen Zuständen verlängert die Frist nicht.
  if new.hidden or new.merged_into is not null or new.status in ('done','declined') then
    new.retired_at := case when tg_op='INSERT' then now() else coalesce(old.retired_at,now()) end;
  else
    new.retired_at := null;
  end if;
  if tg_op='INSERT' or new.answer is distinct from old.answer then
    new.answered_by := case when new.answer is not null then (select auth.uid()) end;
  end if;
  return new;
end;
$$;
create trigger community_feedback_retirement
before insert or update of status,hidden,merged_into,answer on public.feedback_posts
for each row execute function public.community_feedback_retirement();

-- Eine Einschränkung entfernt den Beitrag sofort aus öffentlichen Ansichten.
-- Auch nach Auslaufen ist eine bewusste Freigabe durch das Team nötig.
create function public.community_restrict_feedback()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.kind='post' and new.reason='restriction' and new.released_at is null and new.until_at>now() then
    update public.feedback_posts set hidden=true where id=new.entity::bigint and not hidden;
    if found then perform realtime.send('{}'::jsonb,'community_changed','community:feedback:board',true); end if;
  end if;
  return new;
end;
$$;
create trigger community_restrict_feedback after insert or update on public.privacy_holds
for each row execute function public.community_restrict_feedback();

-- In den Beschwerdeakten bleiben nur die letzte begründete Überprüfung
-- und die letzte Erinnerung. Die Fallentscheidung hat ihre eigene Frist.
alter table public.community_chat_cases
  add column checked_at timestamptz,
  add column checked_by uuid references auth.users(id) on delete set null,
  add column check_basis text check (check_basis in ('pending','necessary')),
  add column notified_at timestamptz;
create index community_cases_checked_by_idx on public.community_chat_cases(checked_by) where checked_by is not null;

create function public.community_moderation_due()
returns table(case_id bigint,review_kind text,due_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with deadlines as (
    select c.id,
      case when c.decision='ban' then 'ban' else 'open' end as kind,
      case when c.decision='ban'
        then greatest(c.decided_at,c.checked_at)+interval '1 year'
        else greatest(c.created_at,c.checked_at)+interval '30 days' end as deadline
    from public.community_chat_cases c where c.decision is null or c.decision='ban'
  )
  select id,kind,deadline from deadlines where deadline<=now() order by deadline,id
$$;

create function public.community_moderation_checked(p_case_id bigint,p_operator_id uuid,p_basis text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_operator_id is null or ((select auth.uid()) is not null and (select auth.uid())<>p_operator_id)
    or not exists(select from public.platform_operators o where o.user_id=p_operator_id) then
    raise exception 'Keine Berechtigung zur Prüfung.';
  end if;
  perform 1 from public.community_chat_cases c
    where c.id=p_case_id and c.author_id<>p_operator_id for update;
  if not found or not exists (
    select from public.community_moderation_due() d where d.case_id=p_case_id
    and ((d.review_kind='open' and p_basis='pending') or (d.review_kind='ban' and p_basis='necessary'))
  ) then raise exception 'Für diesen Fall ist keine passende Prüfung fällig.'; end if;
  update public.community_chat_cases
    set checked_at=now(),checked_by=p_operator_id,check_basis=p_basis,notified_at=null
    where id=p_case_id;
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
    where (p_payload->>'beforeId' is null or c.id < (p_payload->>'beforeId')::bigint)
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

-- Ein fallbezogener Vorbehalt sichert nur den Fall und seine Belegkopie,
-- niemals den restlichen Raum oder das Privatgespräch.
create function public.community_case_held(p_case public.community_chat_cases)
returns boolean language sql stable security invoker set search_path = '' as $$
  select public.privacy_is_held('report',p_case.id::text)
    or public.privacy_is_held('account',p_case.author_id::text)
    or (p_case.checked_by is not null and public.privacy_is_held('account',p_case.checked_by::text))
    or exists(select from public.community_chat_reports r where r.case_id=p_case.id and r.reporter_id is not null
      and public.privacy_is_held('account',r.reporter_id::text))
    or exists(select from public.community_chat_actions a where a.case_id=p_case.id and a.operator_id is not null
      and public.privacy_is_held('account',a.operator_id::text))
$$;

create function public.community_post_held(p_post public.feedback_posts)
returns boolean language sql stable security invoker set search_path = '' as $$
  select public.privacy_is_held('post',p_post.id::text)
    or (p_post.user_id is not null and public.privacy_is_held('account',p_post.user_id::text))
    or (p_post.answered_by is not null and public.privacy_is_held('account',p_post.answered_by::text))
    or exists(select from public.feedback_reports r where r.post_id=p_post.id
      and public.privacy_is_held('account',r.user_id::text))
    or exists(select from public.feedback_votes v where v.post_id=p_post.id
      and public.privacy_is_held('account',v.user_id::text))
$$;

-- Bei neuen Ablehnungen bleiben nur der ausgehende Kontaktversuch und
-- der Ablehnungsstatus als Schutz vor erneuter Kontaktaufnahme erhalten.
create function public.community_declined_request()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if not public.privacy_is_held('account',new.requester_id::text) then
    delete from public.community_direct_messages where chat_id=new.id;
  end if;
  delete from public.community_notifications n
    where n.target='direct' and n.entity=new.requester_id::text
      and n.recipient_id in (new.first_id,new.second_id)
      and not public.privacy_is_held('account',n.recipient_id::text);
  if not public.privacy_is_held('account',new.first_id::text) then new.first_read:=0; end if;
  if not public.privacy_is_held('account',new.second_id::text) then new.second_read:=0; end if;
  return new;
end;
$$;
create trigger community_declined_request before update of status on public.community_direct_chats
for each row when (new.status='declined' and old.status='pending')
execute function public.community_declined_request();

create function public.community_feedback_cleanup(p_user_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  doomed bigint[];
begin
  -- Dieselbe Sperre wie beim Zusammenführen. Ein neuerer Verweis auf einen
  -- abgelaufenen Beitrag wird unsichtbar und behält seine eigene Löschfrist.
  perform pg_advisory_xact_lock(hashtextextended('community_feedback_merge',0));
  select array_agg(target.id) into doomed from (
    select p.id from public.feedback_posts p where
      ((p_user_id is null and p.retired_at<=now()-interval '90 days')
        or p.user_id=p_user_id)
      and not public.community_post_held(p)
      and not exists(select from public.feedback_posts child where child.merged_into=p.id
                     and public.community_post_held(child))
    order by p.id for update
  ) target;
  if doomed is not null then
    update public.feedback_posts set hidden=true,merged_into=null
      where merged_into=any(doomed) and not (id=any(doomed));
    delete from public.community_notifications n where n.target in ('feedback','feedback_admin')
      and n.entity=any(doomed::text[]) and not public.privacy_is_held('account',n.recipient_id::text);
    -- Löscht auch die zugehörigen Freitexte, Meldungen und Stimmen.
    delete from public.feedback_posts where id=any(doomed);
  end if;
  if p_user_id is not null then
    delete from public.feedback_votes v using public.feedback_posts p
      where v.post_id=p.id and v.user_id=p_user_id and not public.community_post_held(p);
    delete from public.feedback_reports r using public.feedback_posts p
      where r.post_id=p.id and r.user_id=p_user_id and not public.community_post_held(p);
    update public.feedback_posts p set answer=null,answered_by=null
      where p.answered_by=p_user_id and not public.community_post_held(p);
  end if;
end;
$$;

create function public.community_minimize_cases(p_user_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  reduced bigint[];
begin
  -- Ein aktiver Ausschluss bleibt auch ohne Profil prüf- und aufhebbar.
  -- Nur feste Kurzgründe behalten, denn auch eine Begründung kann Zitate enthalten.
  select array_agg(target.id) into reduced from (
    select c.id from public.community_chat_cases c
    where ((p_user_id is null and c.decision='ban' and c.decided_at<=now()-interval '90 days')
      or (c.author_id=p_user_id and exists (
        select from public.community_chat_actions a where a.case_id=c.id and a.kind in ('warn','mute','ban')
          and a.revoked_at is null and (a.ends_at is null or a.ends_at>now())
      )))
      and not public.community_case_held(c)
    order by c.id for update
  ) target;
  if reduced is null then return; end if;
  update public.community_chat_cases set original_body=null
    where id=any(reduced) and original_body is not null;
  update public.community_chat_actions set reason='Verstoß gegen die Chatregeln'
    where case_id=any(reduced) and kind in ('warn','mute','ban') and reason<>'Verstoß gegen die Chatregeln';
  delete from public.community_chat_reports where case_id=any(reduced);
  delete from public.community_chat_actions where case_id=any(reduced) and kind in ('history','review');
end;
$$;

create function public.community_notification_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  introduced timestamptz:=public.privacy_cutover();
begin
  -- 90 Tage sind auch bei spätem Lesen die bisherige Obergrenze.
  delete from public.community_notifications n
    where (n.created_at<=now()-interval '90 days'
      or ((n.created_at>=introduced or now()>=introduced+interval '30 days') and (
        n.hidden or n.read_at<=now()-interval '30 days'
        or (n.target='chat' and n.kind='mention' and not exists (
          select from public.community_chat_messages m
          where m.id=case when n.entity~'^[0-9]{1,18}$' then n.entity::bigint end
            and m.hidden_at is null and m.created_at>now()-interval '30 days'))
        or (n.target='direct' and not exists (
          select from public.community_direct_chats d
            where d.status not in ('declined','new') and
              ((d.first_id=n.recipient_id and d.second_id::text=n.entity)
                or (d.second_id=n.recipient_id and d.first_id::text=n.entity))))
        or (n.target='reports' and not exists (
          select from public.community_chat_cases c
          where c.id=case when n.entity~'^[0-9]{1,18}$' then n.entity::bigint end))
        or (n.target in ('feedback','feedback_admin') and not exists (
          select from public.feedback_posts p where p.id=case when n.entity~'^[0-9]{1,18}$' then n.entity::bigint end
            and (not p.hidden or n.target='feedback_admin')))
      )))
      and not public.privacy_is_held('account',n.recipient_id::text);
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

-- Gezielte Community-Löschung ohne Löschung des Anmeldekontos.
-- Support, Buchungsunterlagen und behördliche Nachweise haben eigene Abläufe.
create function public.erase_community_content(p_user_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_user_id is null or public.privacy_is_held('account',p_user_id::text) then
    raise exception 'Die Community-Löschung ist für dieses Konto gesperrt.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,681));
  perform 1 from public.community_profiles where user_id=p_user_id for update;

  -- Hinweise anderer Konten enthalten teils direkte Nutzerkennungen,
  -- teils Verweise auf die nun entfernten Beiträge oder Vorgänge.
  delete from public.community_notifications n
    where n.recipient_id=p_user_id or (
      not public.privacy_is_held('account',n.recipient_id::text) and (
        (n.target='direct' and n.entity=p_user_id::text)
        or (n.target='chat' and n.entity in (
          select m.id::text from public.community_chat_messages m where m.author_id=p_user_id))
        or (n.target in ('reports','chat') and exists (
          select from public.community_chat_cases c where c.author_id=p_user_id
            and n.entity=case when n.target='reports' then c.id::text else 'report-'||c.id end
            and not public.community_case_held(c)))
      ));

  delete from public.community_chat_mentions where user_id=p_user_id;
  delete from public.community_chat_messages where author_id=p_user_id;
  -- Eine Sperre des anderen Kontos auf einzelne seiner Daten erhält
  -- keine eigenen Nachrichten der zu löschenden Person im Dialog.
  delete from public.community_direct_messages where author_id=p_user_id;
  delete from public.community_direct_chats d
    where (d.first_id=p_user_id and not public.privacy_is_held('account',d.second_id::text))
       or (d.second_id=p_user_id and not public.privacy_is_held('account',d.first_id::text));

  -- Vollständige Falllöschung außer bei konkretem Vorbehalt oder aktiver
  -- Maßnahme. Aktive Maßnahmen verlieren ihre Freitexte und Fallkopien.
  perform public.community_minimize_cases(p_user_id);
  delete from public.community_chat_cases c where c.author_id=p_user_id
    and not public.community_case_held(c) and not exists (
      select from public.community_chat_actions a where a.case_id=c.id
        and a.kind in ('warn','mute','ban') and a.revoked_at is null and (a.ends_at is null or a.ends_at>now())
    );
  -- Einen offenen Fall nur dann mit der Meldung entfernen, wenn keine
  -- andere Person zu derselben Nachricht eine Meldung abgegeben hat.
  delete from public.community_chat_cases c
    where c.decision is null and not public.community_case_held(c)
      and exists(select from public.community_chat_reports r where r.case_id=c.id and r.reporter_id=p_user_id)
      and not exists(select from public.community_chat_reports r where r.case_id=c.id and r.reporter_id is distinct from p_user_id);
  delete from public.community_chat_reports r using public.community_chat_cases c
    where r.case_id=c.id and r.reporter_id=p_user_id and not public.community_case_held(c);
  update public.community_chat_actions a set operator_id=null,reason='Moderationsentscheidung'
    from public.community_chat_cases c
    where c.id=a.case_id and a.operator_id=p_user_id and not public.community_case_held(c);
  update public.community_chat_cases c set checked_by=null
    where c.checked_by=p_user_id and not public.community_case_held(c);

  perform public.community_feedback_cleanup(p_user_id);
  delete from public.community_limits where user_id=p_user_id;
  delete from public.community_profiles where user_id=p_user_id;
end;
$$;

revoke all on function
  public.community_limit(text,integer,integer),
  public.community_feedback_retirement(),
  public.community_restrict_feedback(),
  public.community_moderation_due(),
  public.community_moderation_checked(bigint,uuid,text),
  public.community_chat_read(uuid,jsonb,jsonb),
  public.community_chat_case_summary(public.community_chat_cases),
  public.community_chat_reports_page(jsonb),
  public.community_case_held(public.community_chat_cases),
  public.community_post_held(public.feedback_posts),
  public.community_declined_request(),
  public.community_feedback_cleanup(uuid),
  public.community_minimize_cases(uuid),
  public.community_notification_cleanup(),
  public.community_chat_cleanup(),
  public.erase_community_content(uuid)
from public,anon,authenticated,service_role;

-- Die normalen Supportwege prüfen bei jedem Aufruf die Sichtbarkeit. Die getrennte
-- Warteschlange bleibt bis zur fachlichen Entscheidung auch nach Fristablauf nutzbar.
create function public.privacy_page(p_rows jsonb)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select jsonb_build_object('items',coalesce(p_rows-25,'[]'::jsonb),'more',coalesce(jsonb_array_length(p_rows)>25,false));
$$;

create function public.privacy_image(p_bytes bytea)
returns text language sql immutable strict security invoker set search_path = '' as $$
  select case when substring(p_bytes from 1 for 4)='RIFF'::bytea then 'data:image/webp;base64,'
    else 'data:image/jpeg;base64,' end || translate(encode(p_bytes,'base64'),chr(10)||chr(13),'');
$$;

create function public.privacy_support_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_offset integer:=greatest(0,(p_payload->>'offset')::integer);
  v_ticket_id bigint:=(p_payload->>'ticketId')::bigint;
  v_message_id bigint:=(p_payload->>'messageId')::bigint;
  v_id bigint:=(p_payload->>'id')::bigint;
  v_subject uuid:=(p_payload->>'subjectId')::uuid;
  v_ticket public.support_tickets;
  v_message public.support_messages;
  v_year integer;
  v_kind text:=p_payload->>'kind';
  v_expires timestamptz;
  v_rows jsonb;
  v_version text;
  v_image bytea;
begin
  if p_action='tickets' then
    select public.privacy_page(jsonb_agg(q.item order by q.updated_at,q.id)) into v_rows from (
      select t.updated_at,t.id,jsonb_build_object('id',t.id,'title',t.title,'email',u.email,
        'updatedAt',t.updated_at,'status',t.status) item
      from public.support_tickets t join auth.users u on u.id=t.user_id
      where (v_subject is null or t.user_id=v_subject) and
        (t.id=v_ticket_id or (v_ticket_id is null and not exists(
          select from public.privacy_ticket_reviews r where r.ticket_id=t.id)))
      order by t.updated_at,t.id limit 26 offset v_offset
    ) q;
    return v_rows;
  elsif p_action='archives' then
    select public.privacy_page(jsonb_agg(q.item order by q.id desc)) into v_rows from (
      select a.id,jsonb_build_object('id',a.id,'ticketId',a.ticket_id,'messageId',a.message_id,
        'kind',a.kind,'createdAt',a.created_at,'expiresAt',a.expires_at,'hasImage',a.image is not null) item
      from public.privacy_archives a where a.expires_at>now() or public.privacy_is_held('archive',a.id::text)
      order by a.id desc limit 26 offset v_offset
    ) q;
    return v_rows;
  elsif p_action='document' then
    select jsonb_build_object('id',a.id,'body',a.body,'email',a.email,'title',a.title,
        'createdAt',a.created_at,'staff',a.staff,'image',public.privacy_image(a.image))
      into v_rows from public.privacy_archives a where id=v_id and
        (expires_at>now() or public.privacy_is_held('archive',a.id::text));
    if not found then raise exception 'Nachweis nicht verfügbar.'; end if;
    insert into public.privacy_events(operator_id,action,reference_id) values(v_user,p_action,v_id);
    return v_rows;
  end if;

  -- Antworten und Archivprüfung sperren dasselbe Ticket in derselben Reihenfolge.
  select * into v_ticket from public.support_tickets where id=v_ticket_id for update;
  if not found then raise exception 'Ticket nicht verfügbar.'; end if;
  v_version:=public.privacy_ticket_version(v_ticket_id);
  insert into public.privacy_events(operator_id,action,reference_id) values(v_user,p_action,v_ticket_id);
  if p_action='evidence' then
    select jsonb_agg(jsonb_build_object('id',m.id,'body',m.body,'createdAt',m.created_at,'staff',m.staff,
      'imageId',m.image_id,'archived',a.id is not null,'archiveKind',a.kind,
      'archiveYear',a.document_year,'archivedImage',a.image is not null) order by m.id) into v_rows
      from public.support_messages m left join public.privacy_archives a on a.message_id=m.id
      where m.ticket_id=v_ticket_id;
    return jsonb_build_object('id',v_ticket.id,'title',v_ticket.title,'version',v_version,'messages',coalesce(v_rows,'[]'));
  elsif p_action='evidence_image' then
    select i.content into v_image from public.support_messages m join public.support_images i on i.id=m.image_id
      where m.ticket_id=v_ticket_id and m.id=v_message_id;
    if not found then raise exception 'Bild nicht verfügbar.'; end if;
    return jsonb_build_object('image',public.privacy_image(v_image));
  end if;

  if v_version is distinct from p_payload->>'version' then
    raise exception 'Es gibt neue Nachrichten. Bitte prüfe das Ticket erneut.';
  end if;
  if p_action='classify' then
    insert into public.privacy_ticket_reviews(ticket_id,reviewed_by) values(v_ticket_id,v_user)
      on conflict (ticket_id) do nothing;
  elsif p_action='archive' then
    select * into v_message from public.support_messages where id=v_message_id and ticket_id=v_ticket_id;
    if not found then raise exception 'Nachricht nicht verfügbar.'; end if;
    v_year:=(p_payload->>'year')::integer;
    if v_kind is null or v_kind not in ('business','receipt') or v_year is null or v_year<1900
      or v_year>extract(year from now() at time zone 'Europe/Berlin')
      or (v_kind='business' and v_year<>extract(year from v_message.created_at at time zone 'Europe/Berlin')) then
      raise exception 'Bitte prüfe Belegart und Jahr.';
    end if;
    v_expires:=make_timestamptz(v_year+case when v_kind='receipt' then 9 else 7 end,1,1,0,0,0,'Europe/Berlin');
    if v_expires<=now() then raise exception 'Die Aufbewahrungsfrist ist bereits abgelaufen.'; end if;
    if p_payload->'includeImage'='true'::jsonb then
      select content into v_image from public.support_images where id=v_message.image_id;
      if not found then raise exception 'Bild nicht verfügbar.'; end if;
    end if;
    -- Nachträge dürfen nur fehlende Anhänge ergänzen oder die Aufbewahrung
    -- erweitern. Die ursprüngliche Nachricht und gesicherte Anhänge bleiben unverändert.
    insert into public.privacy_archives as a(ticket_id,message_id,kind,document_year,email,title,
      body,staff,image,created_at,archived_by,expires_at)
      values(v_ticket_id,v_message.id,v_kind,v_year,(select email from auth.users where id=v_ticket.user_id),
        v_ticket.title,v_message.body,v_message.staff,v_image,v_message.created_at,v_user,v_expires)
      on conflict (message_id) do update set
        image=coalesce(a.image,excluded.image),kind=excluded.kind,document_year=excluded.document_year,
        expires_at=greatest(a.expires_at,excluded.expires_at)
      where a.ticket_id=excluded.ticket_id and excluded.expires_at>=a.expires_at and (
        (a.kind='business' and excluded.kind='receipt')
        or (a.kind=excluded.kind and excluded.document_year>a.document_year)
        or (a.kind=excluded.kind and excluded.document_year=a.document_year and a.image is null and excluded.image is not null))
      returning id into v_id;
    if not found then raise exception 'Der Nachweis ist bereits vollständig oder hat eine längere Frist.'; end if;
    insert into public.privacy_events(operator_id,action,reference_id) values(v_user,'archive_'||v_kind,v_id);
  else
    raise exception 'Unbekannte Archivaktion.';
  end if;
  return jsonb_build_object('ok',true);
end;
$$;

-- Ohne Prüfung keine Löschung verknüpfter Bilder und keine Löschung des Tickets.
-- Auch eine kaskadierende Löschung des Zugangs darf diese Prüfung nicht umgehen.
create function public.guard_ticket_removal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.privacy_ticket_held(old) or not exists(select from public.privacy_ticket_reviews r where r.ticket_id=old.id) then
    raise exception 'Bitte prüfe die Supportfälle und Löschsperren zuerst.';
  end if;
  delete from public.community_notifications where target in ('tickets','team') and entity=old.id::text;
  delete from public.support_images i using public.support_messages m where m.ticket_id=old.id and m.image_id=i.id;
  return old;
end;
$$;
create trigger guard_ticket_removal before delete on public.support_tickets
  for each row execute function public.guard_ticket_removal();

create function public.privacy_support_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_ticket public.support_tickets;
begin
  -- Offene Aufgaben des Teams werden eskaliert, nie automatisch abgeschlossen.
  for v_ticket in
    update public.support_tickets t set reminded_at=now()
      where t.status in ('new','open') and t.waiting_since<=now()-interval '7 days'
        and t.reminded_at is null and not public.privacy_ticket_held(t) returning *
  loop
    perform public.community_notify(null,'ticket_overdue','team',v_ticket.id::text);
  end loop;
  -- Einmal je Wartephase erinnern. Altfälle erhalten ebenso Zeit zur Antwort.
  for v_ticket in
    update public.support_tickets t set reminded_at=now()
      where t.status='waiting' and t.updated_at<=now()-interval '14 days'
        and t.reminded_at is null and not public.privacy_ticket_held(t) returning *
  loop
    perform public.community_notify(v_ticket.user_id,'ticket_reminder','tickets',v_ticket.id::text);
  end loop;
  for v_ticket in
    update public.support_tickets t set status='solved',updated_at=now(),waiting_since=null
      where t.status='waiting' and t.updated_at<=now()-interval '30 days'
        and t.reminded_at<=now()-interval '16 days' and not public.privacy_ticket_held(t)
        and exists(select from public.privacy_ticket_reviews r where r.ticket_id=t.id) returning *
  loop
    perform public.community_notify(v_ticket.user_id,'solve','tickets',v_ticket.id::text);
  end loop;
  -- Für jede Entscheidung den Zustand unter Zeilensperre erneut prüfen.
  for v_ticket in select t.* from public.support_tickets t
    where (t.status='solved' and t.updated_at<=now()-interval '30 days')
      or exists(select from public.support_messages m join public.support_images i on i.id=m.image_id
        where m.ticket_id=t.id and i.expired_at is not null)
    order by t.id for update
  loop
    continue when public.privacy_ticket_held(v_ticket)
      or not exists(select from public.privacy_ticket_reviews where ticket_id=v_ticket.id);
    if not public.privacy_ticket_visible(v_ticket,false) then
      delete from public.support_tickets where id=v_ticket.id;
    else
      delete from public.support_images i using public.support_messages m
        where m.ticket_id=v_ticket.id and m.image_id=i.id and
          (i.expired_at is not null or not public.privacy_ticket_visible(v_ticket,true));
    end if;
  end loop;
  delete from public.support_images i where i.created_at<=now()-interval '1 day'
    and not public.privacy_is_held('account',i.user_id::text)
    and not exists(select from public.support_messages where image_id=i.id);
end;
$$;
revoke all on function public.privacy_page(jsonb),public.privacy_image(bytea),public.privacy_support_request(text,jsonb),
  public.guard_ticket_removal(),public.privacy_support_cleanup() from public,anon,authenticated,service_role;

-- Die Sicht einer Person bleibt von der Administration getrennt, auch bei Doppelrollen.
create function public.privacy_case_summary(p_request public.privacy_requests)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',p_request.id,'kind',p_request.kind,'subjectId',p_request.subject_id,
    'email',p_request.email,'body',p_request.body,'status',p_request.status,'createdAt',p_request.created_at,
    'dueAt',p_request.due_at,'answer',p_request.answer,'closedAt',p_request.closed_at,'erasedAt',p_request.erased_at);
$$;

create function public.privacy_hold_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_id bigint:=(p_payload->>'id')::bigint;
  v_kind text:=p_payload->>'kind';
  v_entity text:=p_payload->>'entity';
  v_lookup bigint;
  v_date date;
  v_today date:=(now() at time zone 'Europe/Berlin')::date;
  v_rows jsonb;
begin
  if p_action='holds' then
    select public.privacy_page(jsonb_agg(q.item order by q.until_at,q.id)) into v_rows from (
      select h.id,h.until_at,jsonb_build_object('id',h.id,'kind',h.kind,'entity',h.entity,'reason',h.reason,
        'untilAt',to_char((h.until_at at time zone 'Europe/Berlin')::date-1,'YYYY-MM-DD')) item
      from public.privacy_holds h where h.released_at is null and h.until_at>now()
      order by h.until_at,h.id limit 26 offset greatest(0,(p_payload->>'offset')::integer)
    ) q;
    return v_rows;
  end if;
  -- Neue Vorbehalte, Freigaben, Löschanträge und täglicher Lauf schließen sich gegenseitig aus.
  perform pg_advisory_xact_lock(685,1);
  if p_action='release' then
    update public.privacy_holds set released_at=now() where id=v_id and released_at is null and until_at>now();
    if not found then raise exception 'Keine aktive Löschsperre gefunden.'; end if;
  elsif p_action='hold' then
    if coalesce(p_payload->>'untilAt','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Bitte prüfe das Datum.';
    end if;
    v_date:=(p_payload->>'untilAt')::date;
    if v_date not between v_today and v_today+365 then raise exception 'Bitte prüfe das Datum.'; end if;
    if v_kind='account' then
      v_entity:=v_entity::uuid::text;
      perform 1 from auth.users where id=v_entity::uuid for key share;
    else
      v_lookup:=v_entity::bigint;
      v_entity:=v_lookup::text;
      case v_kind
        when 'ticket' then perform 1 from public.support_tickets where id=v_lookup for key share;
        when 'report' then perform 1 from public.community_chat_cases where id=v_lookup for key share;
        when 'post' then perform 1 from public.feedback_posts where id=v_lookup for key share;
        when 'archive' then perform 1 from public.privacy_archives where id=v_lookup for key share;
        else raise exception 'Unbekannter Bereich.';
      end case;
    end if;
    if not found then raise exception 'Das Ziel der Sperre ist nicht verfügbar.'; end if;
    insert into public.privacy_holds(kind,entity,reason,until_at,created_by)
      values(v_kind,v_entity,p_payload->>'reason',(v_date+1)::timestamp at time zone 'Europe/Berlin',auth.uid()) returning id into v_id;
  else
    raise exception 'Unbekannte Aktion.';
  end if;
  insert into public.privacy_events(operator_id,action,reference_id) values(auth.uid(),p_action,v_id);
  return jsonb_build_object('ok',true);
end;
$$;

create function public.privacy_monitor()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('lastRun',s.last_success,
    'error',s.failed_at is not null or coalesce(s.last_success,s.introduced_at)<now()-interval '25 hours',
    'overdue',(select count(*) from public.privacy_requests where closed_at is null and due_at<=now()),
    'expiredInvites',(select count(*) from public.beta_applications a where a.status='accepted' and a.registered_at is null
      and (a.revoked_at is not null or a.invitation_expires_at<=now()-interval '30 days')),
    'unreviewed',(select count(*) from public.support_tickets t
      where not exists(select from public.privacy_ticket_reviews r where r.ticket_id=t.id)),
    'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',case_id,'kind',review_kind,'dueAt',due_at)
      order by due_at,case_id) from public.community_moderation_due()),'[]'::jsonb))
  from public.privacy_schedule s where s.id=1;
$$;

-- Ein zurückgestellter Inhalt darf nicht als gelöschter Vorgang quittiert
-- werden. Bei Sperren bleibt die Anfrage in Bearbeitung und wiederholbar.
create function public.privacy_check_removal(p_user_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if public.privacy_is_held('account',p_user_id::text)
    or exists(select from public.community_chat_cases c where
      (c.author_id=p_user_id or c.checked_by=p_user_id
       or exists(select from public.community_chat_reports r where r.case_id=c.id and r.reporter_id=p_user_id)
       or exists(select from public.community_chat_actions a where a.case_id=c.id and a.operator_id=p_user_id))
      and public.community_case_held(c))
    or exists(select from public.feedback_posts p where
      (p.user_id=p_user_id or p.answered_by=p_user_id
       or exists(select from public.feedback_votes v where v.post_id=p.id and v.user_id=p_user_id)
       or exists(select from public.feedback_reports r where r.post_id=p.id and r.user_id=p_user_id))
      and (public.community_post_held(p) or exists(select from public.feedback_posts child
        where child.merged_into=p.id and public.community_post_held(child))))
    or exists(select from public.support_messages m join public.support_tickets t on t.id=m.ticket_id
      where (m.sender_id=p_user_id or t.user_id=p_user_id) and (public.privacy_ticket_held(t)
        or not exists(select from public.privacy_ticket_reviews r where r.ticket_id=t.id)))
    or exists(select from public.community_direct_chats d where
      (d.first_id=p_user_id and public.privacy_is_held('account',d.second_id::text))
      or (d.second_id=p_user_id and public.privacy_is_held('account',d.first_id::text))) then
    raise exception 'Bitte prüfe die Supportfälle und Löschsperren zuerst.';
  end if;
end;
$$;
revoke all on function public.privacy_check_removal(uuid) from public,anon,authenticated,service_role;

create function public.privacy_erase_community(p_user_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(685,1);
  perform 1 from auth.users where id=p_user_id for update;
  perform public.privacy_check_removal(p_user_id);
  -- Der Schutztrigger stoppt bei der ersten ungeprüften oder gesperrten Akte
  -- die ganze Transaktion. Geschäftsbelege und bezahlter Zugang bleiben unabhängig.
  delete from public.support_tickets where user_id=p_user_id;
  delete from public.support_images i where user_id=p_user_id
    and not exists(select from public.support_messages m where m.image_id=i.id);
  perform public.erase_community_content(p_user_id);
end;
$$;
revoke all on function public.privacy_erase_community(uuid) from public,anon,authenticated,service_role;

-- Das Entfernen eines Anmeldekontos könnte über Fremdschlüssel auch Belege
-- Dritter beseitigen. Bei laufender Einschränkung muss das Team zuerst prüfen.
create function public.guard_privacy_account_removal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(685,1);
  perform public.privacy_check_removal(old.id);
  -- Auch bei direkter Auth-Löschung eigene Forumstexte und Fallkopien
  -- bearbeiten, bevor Fremdschlüssel die Zuordnung dauerhaft entfernen.
  perform public.erase_community_content(old.id);
  return old;
end;
$$;
create trigger guard_privacy_account_removal before delete on auth.users
  for each row execute function public.guard_privacy_account_removal();
revoke all on function public.guard_privacy_account_removal() from public,anon,authenticated,service_role;

create function public.privacy_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_admin boolean:=coalesce((p_payload->>'admin')::boolean,false);
  v_closed boolean:=coalesce((p_payload->>'closed')::boolean,false);
  v_id bigint:=(p_payload->>'id')::bigint;
  v_body text;
  v_case public.privacy_requests;
  v_rows jsonb;
begin
  if v_user is null or jsonb_typeof(p_payload) is distinct from 'object' or p_action is null then
    raise exception 'Ungültige Anfrage.';
  end if;
  if (v_admin or p_action not in ('list','get','create')) and public.is_platform_operator() is not true then
    raise exception 'Keine Datenschutzberechtigung.';
  end if;
  if p_action='create' then
    perform public.community_limit('privacy_request',10,3600);
    v_body:=btrim(p_payload->>'body',E' \t\r\n');
    if coalesce(char_length(v_body),0) not between 10 and 2000 then raise exception 'Bitte prüfe die Beschreibung.'; end if;
    insert into public.privacy_requests(subject_id,email,kind,body,due_at)
      values(v_user,(select email from auth.users where id=v_user),p_payload->>'kind',v_body,
        ((now() at time zone 'Europe/Berlin')+interval '1 month') at time zone 'Europe/Berlin')
      returning id into v_id;
    perform public.community_notify(null,'privacy_request','privacy_admin',v_id::text);
    return jsonb_build_object('id',v_id);
  elsif p_action='list' then
    select public.privacy_page(jsonb_agg(public.privacy_case_summary(q.r) order by q.sort_at,(q.r).id desc))
      into v_rows from (
        select r,case when not v_closed then r.due_at end sort_at from public.privacy_requests r
        where (v_admin or r.subject_id=v_user) and (r.closed_at is not null)=v_closed
          and (r.closed_at is null or r.closed_at>now()-interval '90 days')
        order by sort_at,r.id desc limit 26 offset greatest(0,(p_payload->>'offset')::integer)
      ) q;
    return v_rows;
  elsif p_action='get' then
    select * into v_case from public.privacy_requests where id=v_id and (v_admin or subject_id=v_user)
      and (closed_at is null or closed_at>now()-interval '90 days');
    if not found then raise exception 'Anfrage nicht verfügbar.'; end if;
    if v_admin then
      insert into public.privacy_events(operator_id,action,reference_id) values(v_user,p_action,v_id);
    end if;
    return public.privacy_case_summary(v_case);
  elsif p_action='monitor' then
    return public.privacy_monitor();
  elsif p_action='review' then
    perform public.community_moderation_checked(v_id,v_user,p_payload->>'basis');
  elsif p_action in ('holds','hold','release') then
    return public.privacy_hold_request(p_action,p_payload);
  elsif p_action in ('tickets','evidence','evidence_image','classify','archive','archives','document') then
    return public.privacy_support_request(p_action,p_payload);
  elsif p_action in ('process','close','erase_community') then
    if p_action='erase_community' then perform pg_advisory_xact_lock(685,1); end if;
    select * into v_case from public.privacy_requests where id=v_id and closed_at is null for update;
    if not found then raise exception 'Anfrage nicht verfügbar.'; end if;
    if p_action='process' and v_case.status='open' then
      update public.privacy_requests set status='processing' where id=v_id;
    elsif p_action='close' and v_case.status='processing' then
      v_body:=btrim(p_payload->>'answer',E' \t\r\n');
      if coalesce(char_length(v_body),0) not between 10 and 2000 then raise exception 'Bitte prüfe die Antwort.'; end if;
      update public.privacy_requests set status='closed',closed_at=now(),answer=v_body where id=v_id;
      if exists(select from auth.users where id=v_case.subject_id) then
        perform public.community_notify(v_case.subject_id,'privacy_reply','privacy',v_id::text);
      end if;
    elsif p_action='erase_community' and v_case.kind='erase' and v_case.erased_at is null
      and v_case.status='processing' and v_case.subject_id<>v_user
      and p_payload->>'confirmation'='LÖSCHEN '||v_id and p_payload->'verified'='true'::jsonb then
      perform public.privacy_erase_community(v_case.subject_id);
      update public.privacy_requests set erased_at=now() where id=v_id;
    else
      raise exception 'Bitte prüfe Bearbeitungsstand und Bestätigung.';
    end if;
  else
    raise exception 'Unbekannte Datenschutzaktion.';
  end if;
  insert into public.privacy_events(operator_id,action,reference_id) values(v_user,p_action,v_id);
  return jsonb_build_object('ok',true);
end;
$$;

revoke all on function public.privacy_case_summary(public.privacy_requests),public.privacy_hold_request(text,jsonb),
  public.privacy_monitor(),public.privacy_request(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.privacy_request(text,jsonb) to authenticated;

-- Entkoppelt von Benutzeraktivität. Der Dienst fragt beim Start und stündlich
-- nach. Nur der erste erfolgreiche Versuch eines UTC-Tages zählt.
create function public.privacy_beta_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.beta_application_attempts where created_at<=now()-interval '24 hours';
  if now()<public.privacy_cutover()+interval '30 days' then return; end if;
  -- Aktive Arbeitsbereiche, Konten, Verträge und ungeklärte Rücknahmen sind
  -- ausdrücklich ausgenommen. Ihre Prüfung erfolgt im Beta-Bereich.
  delete from public.beta_registration_links l where least(l.consumed_at,l.revoked_at,l.expires_at)<=now()-interval '30 days'
    and not exists(select from public.beta_applications a where a.id=l.application_id and
      public.privacy_is_held('account',a.auth_user_id::text));
  delete from public.beta_lifecycle_operations o
    where o.status in ('succeeded','failed') and greatest(o.lease_expires_at,o.created_at)<=now()-interval '30 days'
      and not exists(select from public.beta_applications a where a.id=o.application_id and
        public.privacy_is_held('account',a.auth_user_id::text));
  delete from public.beta_applications a where a.status='rejected'
    and a.decided_at<=now()-interval '30 days' and a.auth_user_id is null and a.registered_at is null
    and a.withdrawal_status='not_requested' and a.rejection_email_status<>'sending'
    and not exists(select from public.workspace_licenses l where l.beta_application_id=a.id)
    and not exists(select from public.beta_lifecycle_operations o where o.application_id=a.id and o.status='processing');
end;
$$;

create function public.run_privacy_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_day date:=(now() at time zone 'UTC')::date;
  v_case_id bigint;
begin
  if not pg_try_advisory_xact_lock(685,1) then return jsonb_build_object('ok',false); end if;
  if exists(select from public.privacy_schedule where (last_success at time zone 'UTC')::date=v_day) then
    return jsonb_build_object('ok',true,'skipped',true);
  end if;
  begin
    perform public.community_cleanup();
    perform public.privacy_beta_cleanup();
    for v_case_id in
      update public.privacy_requests set reminded_at=now()
        where closed_at is null and due_at<=now() and reminded_at is null returning id
    loop
      perform public.community_notify(null,'privacy_overdue','privacy_admin',v_case_id::text);
    end loop;
    delete from public.privacy_archives a where a.expires_at<=now() and not public.privacy_is_held('archive',a.id::text);
    with removed as (
      delete from public.privacy_requests r where r.closed_at<=now()-interval '90 days'
        and not public.privacy_is_held('account',r.subject_id::text) returning id
    )
    delete from public.community_notifications n using removed r
      where n.target in ('privacy','privacy_admin') and n.entity=r.id::text;
    delete from public.privacy_events where created_at<=now()-interval '90 days';
    delete from public.privacy_holds where least(released_at,until_at)<=now()-interval '90 days';
    insert into public.community_cleanup_runs(run_day) values(v_day) on conflict (run_day) do nothing;
    delete from public.community_cleanup_runs where run_day<v_day-6;
    update public.privacy_schedule set last_success=now(),failed_at=null where id=1;
    return jsonb_build_object('ok',true,'skipped',false);
  exception when others then
    -- Der Unterblock wird vollständig zurückgerollt. Keine Texte oder
    -- Fehlermeldungen aus Nutzerdaten in Monitor oder Worker-Protokoll ablegen.
    update public.privacy_schedule set failed_at=now() where id=1;
    return jsonb_build_object('ok',false,'code',sqlstate);
  end;
end;
$$;
revoke all on function public.privacy_beta_cleanup(),public.run_privacy_cleanup() from public,anon,authenticated,service_role;
grant execute on function public.run_privacy_cleanup() to service_role;

create or replace function public.community_ticket_request(p_action text,p_payload jsonb)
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
      where i.id=v_image and i.expired_at is null and public.privacy_ticket_visible(t,true)
        and (t.user_id=v_user or public.is_platform_operator());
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
      where (v_admin or t.user_id=v_user) and public.privacy_ticket_visible(t,false)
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
      perform 1 from public.support_images where id=v_image and user_id=v_user
        and created_at>now()-interval '1 day' and expired_at is null for update;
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
    select * into v_ticket from public.support_tickets t where t.id=v_id and (v_admin or t.user_id=v_user)
      and public.privacy_ticket_visible(t,false) for update;
    if not found then raise exception 'Ticket nicht verfügbar.'; end if;
  end if;
  if p_action='ticket_get' then
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'staff',m.staff,'body',m.body,'createdAt',m.created_at,
      'path',case when m.image_id is not null and public.privacy_ticket_visible(v_ticket,true)
        and exists(select from public.support_images i where i.id=m.image_id and i.expired_at is null)
        then m.image_id end,'author',case when m.staff then coalesce((select display_name from public.community_profiles where user_id=m.sender_id),'Support')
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

create or replace function public.community_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform public.community_chat_cleanup();
  perform public.privacy_support_cleanup();
  perform public.community_notification_cleanup();
end;
$$;

create or replace function public.community_request(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_staff boolean:=public.is_platform_operator();
  v_rows jsonb;
  v_changed integer;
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
    with visible as (
      select * from public.community_notifications where recipient_id=v_user and not hidden
        and (v_staff or target not in ('team','reports','feedback_admin','privacy_admin'))
    )
    select jsonb_build_object('unread',(select count(*) from visible where read_at is null),
      'items',coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'target',n.target,'entity',n.entity,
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
