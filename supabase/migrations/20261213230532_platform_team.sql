-- Plattformteam, Hauptkontoschutz, Aufgaben, Einladungen und Chat-Abzeichen.
-- Bestehende Betreiber bleiben Admins. Nur einen eindeutigen Betreiber als Haupt-Admin binden.

-- Die vorhandene Betreiberliste bleibt ausschließlich Volladministratoren vorbehalten.
create table public.platform_owners (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references public.platform_operators(user_id) on delete restrict,
  singleton boolean not null default true unique check (singleton)
);
comment on table public.platform_owners is 'Geschütztes Hauptkonto. Zuordnung nur bei eindeutigem Bestand oder durch gesonderte Betriebsfreigabe.';

-- Bei mehreren Betreibern niemals die Reihenfolge oder die E-Mail als Eigentumsnachweis verwenden.
insert into public.platform_owners(user_id)
select user_id from public.platform_operators where (select count(*) from public.platform_operators)=1;

create table public.platform_roles (
  id bigint generated always as identity primary key,
  code text unique check (code in ('admin','support','moderation')),
  name text not null check (char_length(name) between 2 and 40 and name !~ '[[:cntrl:]]'),
  permissions text[] not null check (
    cardinality(permissions) between 1 and 4 and
    permissions <@ array['moderate','private_reports','tickets','feedback']::text[]
  )
);
comment on table public.platform_roles is 'Systemrollen und auf explizite Community-Aufgaben begrenzte eigene Teamrollen.';
create unique index platform_roles_name on public.platform_roles(lower(name));
insert into public.platform_roles(code,name,permissions) values
 ('admin','Admin',array['moderate','private_reports','tickets','feedback']),
 ('support','Support',array['moderate','private_reports','tickets','feedback']),
 ('moderation','Moderation',array['moderate']);

create table public.platform_memberships (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role_id bigint not null references public.platform_roles(id) on delete restrict,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  expires_at timestamptz not null default now()+interval '7 days'
);
comment on table public.platform_memberships is 'Kontogebundene Einladungen und aktive Fachrollen. Angenommene Admins stehen nur in platform_operators.';
create index platform_memberships_role_idx on public.platform_memberships(role_id);
create index platform_memberships_inviter_idx on public.platform_memberships(invited_by);
create index platform_memberships_expiry_idx on public.platform_memberships(expires_at) where accepted_at is null;

create table public.platform_team_events (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  subject_id uuid references auth.users(id) on delete set null,
  action text not null,
  before_role text,
  after_role text,
  created_at timestamptz not null default now()
);
comment on table public.platform_team_events is 'Änderungen an Teamzugängen und Rollen. Keine Nachrichten oder kopierten E-Mail-Adressen.';
create index platform_team_events_actor_idx on public.platform_team_events(actor_id);
create index platform_team_events_subject_idx on public.platform_team_events(subject_id);
create index platform_team_events_time_idx on public.platform_team_events(created_at);

alter table public.platform_owners enable row level security;
revoke all on public.platform_owners from public, anon, authenticated;
revoke all on sequence public.platform_owners_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_owners for select to anon using (false);
create policy "Block select for authenticated" on public.platform_owners for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_owners for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_owners for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_owners for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_owners for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_owners for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_owners for delete to authenticated using (false);

alter table public.platform_roles enable row level security;
revoke all on public.platform_roles from public, anon, authenticated;
revoke all on sequence public.platform_roles_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_roles for select to anon using (false);
create policy "Block select for authenticated" on public.platform_roles for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_roles for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_roles for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_roles for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_roles for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_roles for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_roles for delete to authenticated using (false);

alter table public.platform_memberships enable row level security;
revoke all on public.platform_memberships from public, anon, authenticated;
revoke all on sequence public.platform_memberships_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_memberships for select to anon using (false);
create policy "Block select for authenticated" on public.platform_memberships for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_memberships for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_memberships for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_memberships for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_memberships for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_memberships for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_memberships for delete to authenticated using (false);

alter table public.platform_team_events enable row level security;
revoke all on public.platform_team_events from public, anon, authenticated;
revoke all on sequence public.platform_team_events_id_seq from public, anon, authenticated;
create policy "Block select for anon" on public.platform_team_events for select to anon using (false);
create policy "Block select for authenticated" on public.platform_team_events for select to authenticated using (false);
create policy "Block insert for anon" on public.platform_team_events for insert to anon with check (false);
create policy "Block insert for authenticated" on public.platform_team_events for insert to authenticated with check (false);
create policy "Block update for anon" on public.platform_team_events for update to anon using (false) with check (false);
create policy "Block update for authenticated" on public.platform_team_events for update to authenticated using (false) with check (false);
create policy "Block delete for anon" on public.platform_team_events for delete to anon using (false);
create policy "Block delete for authenticated" on public.platform_team_events for delete to authenticated using (false);

-- Die Auth-Verwaltung kann Konten auch per Sperre oder Soft-Delete deaktivieren.
create function public.protect_platform_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select from public.platform_owners where user_id=old.id)
    and (new.deleted_at is not null or new.banned_until>now()) then
    raise exception 'Das Hauptkonto ist geschützt.';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_platform_owner() from public,anon,authenticated;
create trigger protect_platform_owner before update of banned_until,deleted_at on auth.users
  for each row execute function public.protect_platform_owner();

create function public.platform_permissions(p_user uuid)
returns text[] language sql stable security invoker set search_path = '' as $$
  select case when exists(select from public.platform_operators where user_id=p_user)
    then array['admin','moderate','private_reports','tickets','feedback']::text[]
    else coalesce((select r.permissions from public.platform_memberships m
      join public.platform_roles r on r.id=m.role_id
      where m.user_id=p_user and m.accepted_at is not null and r.code is distinct from 'admin'),'{}'::text[]) end;
$$;

create function public.platform_chat_badge(p_user uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select case when 'admin'=any(rights) then 'admin'
    when 'tickets'=any(rights) then 'support'
    when 'moderate'=any(rights) then 'moderation' end
  from public.platform_permissions(p_user) as rights;
$$;
revoke all on function public.platform_permissions(uuid),public.platform_chat_badge(uuid) from public,anon,authenticated;

create or replace function public.community_person(p_user_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',p.user_id,'name',p.display_name,'handle',p.handle,'badge',public.platform_chat_badge(p.user_id))
  from public.community_profiles p where user_id=p_user_id;
$$;

create or replace function public.community_paid(p_user_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select 'moderate'=any(public.platform_permissions(p_user_id))
  or exists(select 1 from public.cloud_beta_subscriptions s where s.account_id=p_user_id and public.account_beta_has_access(s));
$$;

create or replace function public.community_admin_signal()
returns void language sql security invoker set search_path = '' as $$
  select public.community_signal(user_id) from (
    select user_id from public.platform_operators
    union select user_id from public.platform_memberships where accepted_at is not null
  ) team;
$$;

create or replace function public.community_notice_allowed(p_user uuid,p_target text,p_entity text)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
begin
  case p_target
    when 'team' then return 'tickets'=any(public.platform_permissions(p_user));
    when 'feedback_admin' then return 'feedback'=any(public.platform_permissions(p_user));
    when 'privacy_admin' then return 'admin'=any(public.platform_permissions(p_user));
    when 'reports' then return exists (
      select from public.community_chat_cases c where c.id=p_entity::bigint
        and (case when c.is_direct then 'private_reports' else 'moderate' end)=any(public.platform_permissions(p_user))
    );
    when 'team_invite' then return exists (
      select from public.platform_memberships m where m.user_id=p_user and m.accepted_at is null
        and m.expires_at>now() and m.id::text=p_entity
    );
    else return true;
  end case;
end;
$$;

revoke all on function public.community_notice_allowed(uuid,text,text) from public,anon,authenticated;

create or replace function public.community_notify(p_recipient uuid,p_kind text,p_target text,p_entity text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_recipient is null then
    insert into public.community_notifications(recipient_id,kind,target,entity)
    select user_id,p_kind,p_target,p_entity from (
      select user_id from public.platform_operators
      union select user_id from public.platform_memberships where accepted_at is not null
    ) team where public.community_notice_allowed(user_id,p_target,p_entity);
    perform public.community_admin_signal();
  elsif public.community_notice_allowed(p_recipient,p_target,p_entity) then
    insert into public.community_notifications(recipient_id,kind,target,entity)
    values(p_recipient,p_kind,p_target,p_entity);
    perform public.community_signal(p_recipient);
  end if;
end;
$$;

create or replace function public.community_chat_open_reports()
returns integer language sql stable security invoker set search_path = '' as $$
  select count(*)::integer from public.community_chat_cases where decision is null
    and (case when is_direct then 'private_reports' else 'moderate' end)=any(public.platform_permissions((select auth.uid())))
$$;

create or replace function public.community_chat_report(p_user uuid, p_payload jsonb)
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

create or replace function public.community_chat_decide(p_user uuid, p_payload jsonb)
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

create or replace function public.community_chat_request(p_action text, p_payload jsonb)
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

-- Zuständigkeiten dürfen auch Fachrollen übernehmen. Die Verweise bleiben erhalten.
alter table public.support_tickets drop constraint support_tickets_assigned_id_fkey,
  add constraint support_tickets_assigned_id_fkey foreign key (assigned_id) references auth.users(id) on delete set null;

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
  if v_admin and not ('tickets'=any(public.platform_permissions(v_user))) then raise exception 'Keine Supportberechtigung.'; end if;
  if p_action='ticket_upload' then
    if char_length(p_payload->>'base64')>6990508 then raise exception 'Das Bild ist zu groß.'; end if;
    return to_jsonb(public.community_upload(decode(p_payload->>'base64','base64')));
  elsif p_action='ticket_download' then
    select to_jsonb(encode(i.content,'base64')) into v_rows
      from public.support_images i join public.support_messages m on m.image_id=i.id
      join public.support_tickets t on t.id=m.ticket_id
      where i.id=v_image and i.expired_at is null and public.privacy_ticket_visible(t,true)
        and (t.user_id=v_user or 'tickets'=any(public.platform_permissions(v_user)));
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

create or replace function public.community_feedback_request(p_action text,p_payload jsonb)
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
  if v_admin and not ('feedback'=any(public.platform_permissions((select auth.uid())))) then raise exception 'Keine Berechtigung.'; end if;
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

create or replace function public.community_cleanup()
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

create or replace function public.community_request(p_action text, p_payload jsonb default '{}'::jsonb)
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

-- Zusätzlicher Benachrichtigungstyp für kontogebundene Einladungen.

alter table public.community_notifications drop constraint community_notifications_target_check;
alter table public.community_notifications add constraint community_notifications_target_check
  check (target in ('chat','direct','reports','tickets','team','feedback','feedback_admin','privacy','privacy_admin','team_invite'));

-- Interne Verwaltung über community_request. Ausschließlich die angemeldete ID bestimmt den Zugriff.
create function public.platform_team_directory()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with people as (
    select o.user_id, null::bigint as invitation_id,r.id as role_id,null::timestamptz as expires_at
      from public.platform_operators o cross join public.platform_roles r where r.code='admin'
    union all
    select m.user_id,case when m.accepted_at is null then m.id end,m.role_id,
      case when m.accepted_at is null then m.expires_at end
      from public.platform_memberships m
      where (m.accepted_at is not null or m.expires_at>now())
        and not exists(select from public.platform_operators where user_id=m.user_id)
  )
  select jsonb_build_object(
    'ownerId',(select user_id from public.platform_owners),
    'roles',(select jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'permissions',r.permissions) order by r.id)
              from public.platform_roles r),
    'members',(select jsonb_agg(jsonb_build_object('userId',p.user_id,'roleId',p.role_id,'expiresAt',p.expires_at,
      'invitationId',p.invitation_id,'email',u.email,'name',cp.display_name)
      order by (o.user_id is not null) desc,p.invitation_id nulls first,u.email)
      from people p join auth.users u on u.id=p.user_id left join public.community_profiles cp on cp.user_id=p.user_id
      left join public.platform_owners o on o.user_id=p.user_id),
    'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'at',e.created_at,
      'actor',a.email,'subject',s.email,'before',e.before_role,'after',e.after_role) order by e.id desc)
       from public.platform_team_events e left join auth.users a on a.id=e.actor_id left join auth.users s on s.id=e.subject_id),'[]'::jsonb));
$$;

-- Bei einem Rechtewechsel Aufgaben wieder freigeben. Berechtigung und Benachrichtigung
-- müssen auch für bereits geöffnete Sitzungen übereinstimmen.
create function public.platform_team_refresh(p_user uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not ('tickets'=any(public.platform_permissions(p_user))) then
    update public.support_tickets set assigned_id=null where assigned_id=p_user;
  end if;
  delete from public.community_notifications n where n.recipient_id=p_user
    and n.target in ('reports','feedback_admin','team','privacy_admin','team_invite')
    and not public.community_notice_allowed(p_user,n.target,n.entity);
  perform public.community_signal(p_user);
end;
$$;

create function public.platform_team_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid:=(select auth.uid());
  owner_id uuid;
  subject uuid;
  target public.platform_memberships;
  requested public.platform_roles;
  previous public.platform_roles;
  was_admin boolean;
  role_name text;
  requested_rights text[];
  changed_user uuid;
  term text;
  prior text;
  next_name text;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_action='team_invitation' then
    return (select jsonb_build_object('id',m.id,'role',r.name,'permissions',r.permissions,
       'admin',coalesce(r.code='admin',false),'expiresAt',m.expires_at)
      from public.platform_memberships m join public.platform_roles r on r.id=m.role_id
      where m.user_id=actor and m.accepted_at is null and m.expires_at>now());
  end if;
  if p_action='team_directory' and public.is_platform_operator() then
    return public.platform_team_directory();
  end if;
  if p_action='team_search' and public.is_platform_operator() then
    perform public.community_limit('team_search',40,60);
    term:=lower(btrim(p_payload->>'query'));
    if coalesce(char_length(term),0)<3 then return '[]'::jsonb; end if;
    return coalesce((select jsonb_agg(row_to_json(candidate)) from (
      select u.id as "userId",u.email,p.display_name as name
        from auth.users u left join public.community_profiles p on p.user_id=u.id
        where u.email_confirmed_at is not null and u.deleted_at is null and coalesce(u.banned_until<=now(),true)
          and (lower(u.email)=term or starts_with(lower(p.display_name),term))
          and not exists(select from public.platform_operators where user_id=u.id)
          and not exists(select from public.platform_memberships where user_id=u.id and (accepted_at is not null or expires_at>now()))
        order by u.email limit 12
    ) candidate),'[]'::jsonb);
  end if;

  -- Alle Teamänderungen sperren dieselbe Eigentümerzeile vor der Rechteprüfung.
  select user_id into owner_id from public.platform_owners for update;
  if owner_id is null then raise exception 'Das Hauptkonto ist noch nicht eingerichtet.'; end if;
  if p_action in ('team_accept','team_decline') then
    subject:=actor;
    select * into target from public.platform_memberships where user_id=actor and id=(p_payload->>'id')::bigint
      and accepted_at is null and expires_at>now() for update;
    if not found or public.is_platform_operator() then raise exception 'Diese Einladung ist nicht mehr gültig.'; end if;
    select * into requested from public.platform_roles where id=target.role_id;
    if p_action='team_accept' then
      if not exists(select from public.platform_operators where user_id=target.invited_by)
        or (requested.code='admin' and target.invited_by<>owner_id)
        or not exists(select from auth.users where id=actor and email_confirmed_at is not null
          and deleted_at is null and coalesce(banned_until<=now(),true)) then
        raise exception 'Diese Einladung ist nicht mehr gültig.';
      end if;
      next_name:=requested.name;
      if requested.code='admin' then
        insert into public.platform_operators(user_id) values(actor);
        delete from public.platform_memberships where id=target.id;
      else
        update public.platform_memberships set accepted_at=now() where id=target.id;
      end if;
    else
      prior:=requested.name;
      delete from public.platform_memberships where id=target.id;
    end if;
  elsif not public.is_platform_operator() then
    raise exception 'Keine Berechtigung zur Teamverwaltung.';
  elsif p_action='team_save_role' then
    if actor<>owner_id then raise exception 'Nur das Hauptkonto darf Rollen definieren.'; end if;
    role_name:=btrim(p_payload->>'name');
    if coalesce(char_length(role_name),0) not between 2 and 40 or
       lower(regexp_replace(role_name,'[^[:alnum:]]','','g')) in ('admin','administrator','hauptadmin','superadmin','flipbase','support','moderation','moderator') then
      raise exception 'Wähle einen anderen Rollennamen.';
    end if;
    requested_rights:=array(select distinct value from jsonb_array_elements_text(p_payload->'permissions') order by value);
    if cardinality(requested_rights)=0 or not requested_rights <@ array['moderate','private_reports','tickets','feedback'] then
      raise exception 'Ungültige Berechtigungen.';
    end if;
    if exists(select from public.platform_roles where lower(name)=lower(role_name) and id is distinct from (p_payload->>'id')::bigint) then
      raise exception 'Dieser Rollenname ist vergeben.';
    end if;
    if p_payload->>'id' is null then
      insert into public.platform_roles(name,permissions) values(role_name,requested_rights) returning * into requested;
    else
      select * into previous from public.platform_roles where id=(p_payload->>'id')::bigint and code is null for update;
      if not found then raise exception 'Systemrollen sind geschützt.'; end if;
      prior:=previous.name||' · '||array_to_string(previous.permissions,', ');
      update public.platform_roles set name=role_name,permissions=requested_rights where id=previous.id returning * into requested;
      -- Geänderte Rechte dürfen nicht mit einer veralteten Einladung angenommen werden.
      for changed_user in delete from public.platform_memberships where role_id=requested.id and accepted_at is null returning user_id loop
        perform public.platform_team_refresh(changed_user);
      end loop;
      for changed_user in select user_id from public.platform_memberships where role_id=requested.id loop
        perform public.platform_team_refresh(changed_user);
      end loop;
    end if;
    next_name:=requested.name||' · '||array_to_string(requested_rights,', ');
  elsif p_action in ('team_invite','team_change','team_remove','team_cancel') then
    subject:=(p_payload->>'userId')::uuid;
    if subject is null or subject in (actor,owner_id) then raise exception 'Dieses Konto ist geschützt.'; end if;
    select * into target from public.platform_memberships where user_id=subject for update;
    was_admin:=exists(select from public.platform_operators where user_id=subject);
    select * into previous from public.platform_roles where (was_admin and code='admin') or (not was_admin and id=target.role_id);
    prior:=previous.name;
    if p_action in ('team_invite','team_change') then
      select * into requested from public.platform_roles where id=(p_payload->>'roleId')::bigint;
      if not found then raise exception 'Die Rolle ist nicht verfügbar.'; end if;
      next_name:=requested.name;
    end if;
    if actor<>owner_id and (was_admin or previous.code='admin' or requested.code='admin') then
      raise exception 'Nur das Hauptkonto darf Adminrechte ändern.';
    end if;
    if p_action='team_invite' then
      if was_admin or (target.id is not null and (target.accepted_at is not null or target.expires_at>now()))
        or not exists(select from auth.users where id=subject and email_confirmed_at is not null
              and deleted_at is null and coalesce(banned_until<=now(),true)) then
        raise exception 'Dieses Konto kann nicht eingeladen werden.';
      end if;
      delete from public.platform_memberships where id=target.id;
      insert into public.platform_memberships(user_id,role_id,invited_by) values(subject,requested.id,actor) returning * into target;
      perform public.community_notify(subject,'team_invite','team_invite',target.id::text);
    elsif p_action='team_cancel' then
      if target.accepted_at is not null or target.id is null or target.id is distinct from (p_payload->>'id')::bigint then
        raise exception 'Diese Einladung ist nicht mehr offen.';
      end if;
      delete from public.platform_memberships where id=target.id;
    else
      if not was_admin and target.accepted_at is null then raise exception 'Kein aktives Mitglied.'; end if;
      if previous.id is distinct from (p_payload->>'previousId')::bigint then raise exception 'Die Rolle hat sich geändert. Bitte neu laden.'; end if;
      if was_admin then
        delete from public.platform_operators where user_id=subject;
        for changed_user in delete from public.platform_memberships where invited_by=subject and accepted_at is null returning user_id loop
          perform public.platform_team_refresh(changed_user);
        end loop;
      end if;
      delete from public.platform_memberships where user_id=subject;
      if p_action='team_change' then
        if requested.code='admin' then
          insert into public.platform_operators(user_id) values(subject);
        else
          insert into public.platform_memberships(user_id,role_id,invited_by,accepted_at) values(subject,requested.id,actor,now());
        end if;
      end if;
    end if;
  else
    raise exception 'Unbekannte Teamaktion.';
  end if;

  insert into public.platform_team_events(actor_id,subject_id,action,before_role,after_role)
    values(actor,subject,p_action,prior,next_name);
  if subject is not null then perform public.platform_team_refresh(subject); end if;
  perform public.community_admin_signal();
  perform public.community_signal(null);
  return null;
end;
$$;
revoke all on function public.platform_team_directory(),public.platform_team_refresh(uuid),
  public.platform_team_request(text,jsonb) from public,anon,authenticated;
