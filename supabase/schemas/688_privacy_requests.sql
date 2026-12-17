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
