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
  message_id bigint,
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

create function public.community_person(p_user_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',p.user_id,'name',p.display_name,'handle',p.handle,'badge',public.platform_chat_badge(p.user_id))
  from public.community_profiles p where user_id=p_user_id;
$$;

create function public.community_paid(p_user_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select 'moderate'=any(public.platform_permissions(p_user_id))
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
  select public.community_signal(user_id) from (
    select user_id from public.platform_operators
    union select user_id from public.platform_memberships where accepted_at is not null
  ) team;
$$;

-- Auch beim erneuten Öffnen der Glocke gilt die aktuelle Berechtigung.
create function public.community_notice_allowed(p_user uuid,p_target text,p_entity text)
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

create function public.community_notify_message(p_recipient uuid,p_kind text,p_target text,p_entity text,p_message_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_recipient is null then
    insert into public.community_notifications(recipient_id,kind,target,entity,message_id)
    select user_id,p_kind,p_target,p_entity,p_message_id from (
      select user_id from public.platform_operators
      union select user_id from public.platform_memberships where accepted_at is not null
    ) team where public.community_notice_allowed(user_id,p_target,p_entity);
    perform public.community_admin_signal();
  elsif public.community_notice_allowed(p_recipient,p_target,p_entity) then
    insert into public.community_notifications(recipient_id,kind,target,entity,message_id)
    values(p_recipient,p_kind,p_target,p_entity,p_message_id);
    perform public.community_signal(p_recipient);
  end if;
end;
$$;
revoke all on function public.community_notify_message(uuid,text,text,text,bigint) from public,anon,authenticated;
create function public.community_notify(p_recipient uuid,p_kind text,p_target text,p_entity text)
returns void language sql security invoker set search_path = '' as $$
  select public.community_notify_message(p_recipient,p_kind,p_target,p_entity,null)
$$;
revoke all on function public.community_person(uuid),
  public.community_paid(uuid),public.community_signal(uuid),public.community_admin_signal(),
  public.community_notify(uuid,text,text,text) from public,anon,authenticated;revoke all on function public.community_limit(text, integer, integer) from public, anon, authenticated, service_role;
