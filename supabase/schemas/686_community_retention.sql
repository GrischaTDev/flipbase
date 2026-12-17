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
before insert or update of status,hidden,merged_into,answer,kind on public.feedback_posts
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
    or (p_post.assigned_to is not null and public.privacy_is_held('account',p_post.assigned_to::text))
    or exists(select from public.feedback_events e where e.post_id=p_post.id and e.actor_id is not null
      and public.privacy_is_held('account',e.actor_id::text))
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
