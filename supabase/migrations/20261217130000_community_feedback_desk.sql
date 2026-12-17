-- Arbeitsplatz für Bugs und Ideen im Support.
-- Neu: feedback_posts.assigned_to (Zuständigkeit), feedback_events (Statusverlauf,
-- Antworten, Zuweisungen, interne Notizen), feedback_views (Lesestand je Teammitglied).
-- Geändert: community_post (Verlauf, Lesestand, Zuständigkeit), community_feedback_request
-- (Ansichten, Zähler, gezielte Teamaktionen), Lösch- und Sperrprüfungen für die neuen Daten.
-- Der Trigger zur Löschfrist schützt zusätzlich die Art eines gesperrten Beitrags.
set check_function_bodies = false;

alter table public.feedback_posts add column assigned_to uuid references auth.users(id) on delete set null;
comment on table public.feedback_posts is 'Fehler und Ideen, mit optionaler Teamantwort, Zuständigkeit im Team und Verweis bei Dubletten.';
create index feedback_assignees on public.feedback_posts(assigned_to) where assigned_to is not null;

-- Bearbeitungsverlauf. Öffentlich sind nur Statuswechsel mit Zeitpunkt,
-- ohne Person. Interne Notizen und Zuweisungen sieht nur das Team.
create table public.feedback_events (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feedback_posts(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('status','answer','note','assign','kind','hide','merge')),
  value text check (char_length(value) <= 40),
  body text check (char_length(body) between 1 and 2000),
  check ((kind = 'note') = (body is not null))
);
comment on table public.feedback_events is 'Verlauf je Beitrag: Statuswechsel, Antworten, Zuweisungen und interne Teamnotizen.';
create index feedback_events_posts on public.feedback_events(post_id);
create index feedback_events_actors on public.feedback_events(actor_id) where actor_id is not null;

-- Je Teammitglied ein eigener Lesestand, damit jeder sieht, was er noch nicht geöffnet hat.
create table public.feedback_views (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feedback_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seen_at timestamptz not null default now(),
  unique(post_id,user_id)
);
comment on table public.feedback_views is 'Zeitpunkt, zu dem ein Teammitglied einen Beitrag zuletzt geöffnet hat.';
create index feedback_viewers on public.feedback_views(user_id);

alter table public.feedback_events enable row level security;
alter table public.feedback_views enable row level security;
revoke all on public.feedback_events,public.feedback_views from public,anon,authenticated;
revoke all on sequence public.feedback_events_id_seq,public.feedback_views_id_seq from public,anon,authenticated;
create policy "Verlauf nur über die Community-Schnittstelle" on public.feedback_events for select to authenticated using (false);
create policy "Eigener Lesestand" on public.feedback_views for select to authenticated using (user_id=(select auth.uid()));

create or replace function public.community_post(p_post public.feedback_posts,p_admin boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('id',p_post.id,'title',p_post.title,'body',p_post.body,'kind',p_post.kind,
   'author',coalesce(public.community_person(p_post.user_id)->>'name','Ehemaliges Mitglied'),
   'status',p_post.status,'answer',p_post.answer,'hidden',p_post.hidden,'createdAt',p_post.created_at,
   'votes',(select count(*) from public.feedback_votes where post_id=p_post.id),
   'voted',exists(select 1 from public.feedback_votes where post_id=p_post.id and user_id=auth.uid()),
   'reported',exists(select 1 from public.feedback_reports where post_id=p_post.id and (p_admin or user_id=auth.uid())),
   'reports',case when p_admin then (select coalesce(jsonb_agg(r.body),'[]') from public.feedback_reports r where r.post_id=p_post.id) else '[]'::jsonb end,
   'history',(select coalesce(jsonb_agg(jsonb_build_object('status',e.value,'at',e.created_at) order by e.id),'[]')
     from public.feedback_events e where e.post_id=p_post.id and e.kind='status'))
 || case when p_admin then jsonb_build_object(
   'seen',exists(select 1 from public.feedback_views v where v.post_id=p_post.id and v.user_id=auth.uid()),
   'assignee',case when p_post.assigned_to is not null then jsonb_build_object(
     'name',coalesce(public.community_person(p_post.assigned_to)->>'name','Team'),
     'me',p_post.assigned_to=auth.uid()) end)
 else '{}'::jsonb end;
$$;

-- Nur für das Team: Verlauf und Lesestände, neueste zuerst.
create function public.community_post_activity(p_post_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(a.item order by a.at desc,a.ord desc),'[]') from (
    select e.created_at as at,e.id as ord,jsonb_build_object('kind',e.kind,'value',e.value,'body',e.body,
      'at',e.created_at,'actor',coalesce(public.community_person(e.actor_id)->>'name','Team'),
      'mine',coalesce(e.actor_id=auth.uid(),false)) as item
    from public.feedback_events e where e.post_id=p_post_id
    union all
    select v.seen_at,0,jsonb_build_object('kind','view','value',null,'body',null,'at',v.seen_at,
      'actor',coalesce(public.community_person(v.user_id)->>'name','Team'),'mine',v.user_id=auth.uid())
    from public.feedback_views v where v.post_id=p_post_id
    order by 1 desc limit 60
  ) a;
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
  v_view text:=coalesce(p_payload->>'view','all');
  v_filter text:=coalesce(p_payload->>'status','all');
  v_query text:=lower(btrim(coalesce(p_payload->>'query','')));
  v_status text;
  v_answer text;
  v_hidden boolean;
  v_new_kind text;
  v_note text;
  v_rows jsonb;
  v_result jsonb;
  v_recipient uuid;
begin
  if v_admin and not ('feedback'=any(public.platform_permissions((select auth.uid())))) then raise exception 'Keine Berechtigung.'; end if;
  if p_action='feedback_list' then
    select coalesce(jsonb_agg(public.community_post(q.post,v_admin)||case when v_admin then '{}'::jsonb
        else jsonb_build_object('updated',exists(select from public.community_notifications n
          where n.recipient_id=v_user and n.target='feedback' and n.entity=(q.post).id::text
            and n.read_at is null and not n.hidden)) end order by q.ord),'[]') into v_rows from (
      select p as post,row_number() over (order by case when p_payload->>'sort'='votes'
          then (select count(*) from public.feedback_votes v where v.post_id=p.id) end desc,p.id desc) as ord
      from public.feedback_posts p where p.merged_into is null
      and (case when v_admin and 'hidden' in (v_kind,v_view) then p.hidden
         when v_admin and 'reported' in (v_kind,v_view) then exists(select 1 from public.feedback_reports r where r.post_id=p.id)
         else not p.hidden and (v_kind in ('all',p.kind) or (v_kind='mine' and p.user_id=v_user)) end)
      and (v_filter='all' or p.status=v_filter)
      and (not v_admin or case v_view
         when 'active' then p.status not in ('done','declined')
         when 'unseen' then p.status not in ('done','declined')
           and not exists(select 1 from public.feedback_views v where v.post_id=p.id and v.user_id=v_user)
         when 'mine' then p.assigned_to=v_user and p.status not in ('done','declined')
         when 'unassigned' then p.assigned_to is null and p.status not in ('done','declined')
         else true end)
      and strpos(lower(concat_ws(' ',p.title,p.body,'#'||p.id)),v_query)>0
      order by ord limit 41 offset greatest(0,(p_payload->>'offset')::integer)
    ) q;
    return jsonb_build_object('items',v_rows-40,'more',jsonb_array_length(v_rows)>40);
  elsif p_action='feedback_counts' then
    if not v_admin then raise exception 'Keine Berechtigung.'; end if;
    select jsonb_build_object(
      'active',count(*) filter (where s.visible and s.active),
      'unseen',count(*) filter (where s.visible and s.active and not s.seen),
      'mine',count(*) filter (where s.visible and s.active and s.mine),
      'unassigned',count(*) filter (where s.visible and s.active and not s.assigned),
      'open',count(*) filter (where s.visible and s.status='open'),
      'review',count(*) filter (where s.visible and s.status='review'),
      'planned',count(*) filter (where s.visible and s.status='planned'),
      'working',count(*) filter (where s.visible and s.status='working'),
      'done',count(*) filter (where s.visible and s.status='done'),
      'declined',count(*) filter (where s.visible and s.status='declined'),
      'reported',count(*) filter (where s.reported),
      'hidden',count(*) filter (where not s.visible)) into v_result
    from (select not p.hidden as visible,p.status not in ('done','declined') as active,p.status,
        p.assigned_to is not null as assigned,p.assigned_to is not distinct from v_user as mine,
        exists(select 1 from public.feedback_views v where v.post_id=p.id and v.user_id=v_user) as seen,
        exists(select 1 from public.feedback_reports r where r.post_id=p.id) as reported
      from public.feedback_posts p where p.merged_into is null) s;
    return v_result;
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
    if p_action='feedback_get' then
      if not v_admin then return public.community_post(v_post,false); end if;
      -- Das Öffnen im Arbeitsplatz zählt als gesehen. Eine Live-Aktualisierung nicht.
      if coalesce((p_payload->>'view')::boolean,false) then
        insert into public.feedback_views(post_id,user_id) values(v_post.id,v_user)
          on conflict(post_id,user_id) do update set seen_at=now();
      end if;
      return public.community_post(v_post,true)||jsonb_build_object('activity',public.community_post_activity(v_post.id));
    end if;
    if v_admin and p_action='feedback_seen' then
      if (p_payload->>'seen')::boolean then
        insert into public.feedback_views(post_id,user_id) values(v_id,v_user)
          on conflict(post_id,user_id) do update set seen_at=now();
      else
        delete from public.feedback_views where post_id=v_id and user_id=v_user;
      end if;
      -- Der Lesestand betrifft nur das eigene Konto und braucht keine Live-Meldung.
      return null;
    end if;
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
    elsif v_admin and p_action in ('feedback_update','feedback_set') then
      -- feedback_set ändert nur die übergebenen Angaben, feedback_update alle.
      v_status:=coalesce(p_payload->>'status',v_post.status);
      v_answer:=case when p_payload ? 'answer' then nullif(btrim(p_payload->>'answer'),'') else v_post.answer end;
      v_hidden:=coalesce((p_payload->>'hidden')::boolean,v_post.hidden);
      v_new_kind:=coalesce(p_payload->>'kind',v_post.kind);
      if p_action='feedback_set' and v_status='declined' and v_answer is null then
        raise exception 'Für eine Ablehnung braucht es eine öffentliche Antwort.';
      end if;
      update public.feedback_posts set status=v_status,answer=v_answer,hidden=v_hidden,kind=v_new_kind where id=v_id;
      if p_action='feedback_update' or coalesce((p_payload->>'closeReports')::boolean,false) then
        delete from public.feedback_reports where post_id=v_id;
      end if;
      insert into public.feedback_events(post_id,actor_id,kind,value)
        select v_id,v_user,c.kind,c.value from (values
          ('status',v_status,v_status is distinct from v_post.status),
          ('answer',case when v_answer is null then 'removed' else 'published' end,v_answer is distinct from v_post.answer),
          ('kind',v_new_kind,v_new_kind is distinct from v_post.kind),
          ('hide',case when v_hidden then 'hidden' else 'shown' end,v_hidden is distinct from v_post.hidden)
        ) c(kind,value,changed) where c.changed;
      if not v_hidden and (v_post.status is distinct from v_status or v_post.answer is distinct from v_answer) then
        for v_recipient in select user_id from public.feedback_votes where post_id=v_id union select v_post.user_id loop
          if v_recipient is not null then
            perform public.community_notify(v_recipient,'post_change','feedback',v_id::text);
          end if;
        end loop;
      end if;
    elsif v_admin and p_action='feedback_assign' then
      if (p_payload->>'assigned')::boolean and v_post.assigned_to is distinct from v_user then
        update public.feedback_posts set assigned_to=v_user where id=v_id;
        insert into public.feedback_events(post_id,actor_id,kind,value) values(v_id,v_user,'assign','take');
      elsif not (p_payload->>'assigned')::boolean and v_post.assigned_to is not null then
        update public.feedback_posts set assigned_to=null where id=v_id;
        insert into public.feedback_events(post_id,actor_id,kind,value) values(v_id,v_user,'assign','release');
      end if;
    elsif v_admin and p_action='feedback_note' then
      v_note:=btrim(coalesce(p_payload->>'body',''));
      if char_length(v_note) not between 1 and 2000 then raise exception 'Schreibe eine Notiz mit bis zu 2.000 Zeichen.'; end if;
      insert into public.feedback_events(post_id,actor_id,kind,body) values(v_id,v_user,'note',v_note);
    elsif v_admin and p_action='feedback_merge' then
      perform 1 from public.feedback_posts where id=v_into and id<>v_id and not hidden and kind=v_post.kind and merged_into is null for update;
      if not found or v_post.hidden then raise exception 'Wähle einen anderen sichtbaren Beitrag derselben Art.'; end if;
      insert into public.feedback_votes(post_id,user_id)
        select v_into,user_id from public.feedback_votes where post_id=v_id on conflict do nothing;
      delete from public.feedback_votes where post_id=v_id;
      delete from public.feedback_reports where post_id=v_id;
      update public.feedback_posts set merged_into=v_into where id=v_id or merged_into=v_id;
      insert into public.feedback_events(post_id,actor_id,kind,value) values(v_into,v_user,'merge',v_id::text);
      if v_post.user_id is not null then perform public.community_notify(v_post.user_id,'post_change','feedback',v_into::text); end if;
    else raise exception 'Unzulässige Beitragsaktion.';
    end if;
  end if;
  perform realtime.send('{}'::jsonb,'community_changed','community:feedback:board',true);
  return v_result;
end;
$$;

revoke all on function public.community_post_activity(bigint) from public,anon,authenticated;

create or replace function public.community_post_held(p_post public.feedback_posts)
returns boolean language sql stable security invoker set search_path = '' as $$
  select public.privacy_is_held('post',p_post.id::text)
    or (p_post.user_id is not null and public.privacy_is_held('account',p_post.user_id::text))
    or (p_post.answered_by is not null and public.privacy_is_held('account',p_post.answered_by::text))
    or exists(select from public.feedback_reports r where r.post_id=p_post.id
      and public.privacy_is_held('account',r.user_id::text))
    or exists(select from public.feedback_votes v where v.post_id=p_post.id
      and public.privacy_is_held('account',v.user_id::text))
    or (p_post.assigned_to is not null and public.privacy_is_held('account',p_post.assigned_to::text))
    or exists(select from public.feedback_events e where e.post_id=p_post.id and e.actor_id is not null
      and public.privacy_is_held('account',e.actor_id::text))
$$;

create or replace function public.community_feedback_cleanup(p_user_id uuid)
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
    -- Teamarbeit am Beitrag bleibt ohne Personenbezug erhalten, eigene Notizen nicht.
    delete from public.feedback_events e using public.feedback_posts p
      where e.post_id=p.id and e.actor_id=p_user_id and e.kind='note' and not public.community_post_held(p);
    update public.feedback_events e set actor_id=null from public.feedback_posts p
      where e.post_id=p.id and e.actor_id=p_user_id and not public.community_post_held(p);
    update public.feedback_posts p set assigned_to=null
      where p.assigned_to=p_user_id and not public.community_post_held(p);
    delete from public.feedback_views where user_id=p_user_id;
  end if;
end;
$$;

create or replace function public.privacy_check_removal(p_user_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if public.privacy_is_held('account',p_user_id::text)
    or exists(select from public.community_chat_cases c where
      (c.author_id=p_user_id or c.checked_by=p_user_id
       or exists(select from public.community_chat_reports r where r.case_id=c.id and r.reporter_id=p_user_id)
       or exists(select from public.community_chat_actions a where a.case_id=c.id and a.operator_id=p_user_id))
      and public.community_case_held(c))
    or exists(select from public.feedback_posts p where
      (p.user_id=p_user_id or p.answered_by=p_user_id or p.assigned_to=p_user_id
       or exists(select from public.feedback_events e where e.post_id=p.id and e.actor_id=p_user_id)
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

drop trigger community_feedback_retirement on public.feedback_posts;
create trigger community_feedback_retirement
before insert or update of status,hidden,merged_into,answer,kind on public.feedback_posts
for each row execute function public.community_feedback_retirement();
