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
  check (target in ('chat','direct','reports','tickets','team','feedback','feedback_admin','privacy','privacy_admin','team_invite'));

revoke all on function public.privacy_cutover(),public.privacy_is_held(text,text),
  public.privacy_ticket_visible(public.support_tickets,boolean),public.privacy_ticket_held(public.support_tickets),
  public.privacy_ticket_version(bigint),public.invalidate_ticket_review(),public.expire_support_images()
  from public,anon,authenticated,service_role;
