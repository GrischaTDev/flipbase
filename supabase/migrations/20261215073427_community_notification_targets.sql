-- community_notifications.message_id verknüpft Meldungen mit der Nachricht. Der Posteingang zählt ungelesene Privatnachrichten separat.
set check_function_bodies = false;

create or replace function public.community_chat_send (
  p_user    uuid,
  p_payload jsonb
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

create function public.community_notify_message (
  p_recipient  uuid,
  p_kind       text,
  p_target     text,
  p_entity     text,
  p_message_id bigint
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

revoke all on function public.community_notify_message(uuid,text,text,text,bigint) from public,anon,authenticated;

grant all on function public.community_notify_message(uuid, text, text, text, bigint) to service_role;

create or replace function public.community_notify (
  p_recipient uuid,
  p_kind      text,
  p_target    text,
  p_entity    text
)
  returns void
  language sql
  set search_path to ''
  as $function$
  select public.community_notify_message(p_recipient,p_kind,p_target,p_entity,null)
$function$;

create or replace function public.community_request (
  p_action  text,
  p_payload jsonb default '{}'::jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.community_ticket_request (
  p_action  text,
  p_payload jsonb
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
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
  v_message_id bigint;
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
    values(v_ticket.id,v_user,v_admin,btrim(p_payload->>'body'),v_image,v_request) returning id into v_message_id;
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
    perform public.community_notify_message(v_ticket.user_id,v_kind,'tickets',v_ticket.id::text,v_message_id);
    perform public.community_admin_signal();
  else
    perform public.community_notify_message(v_ticket.assigned_id,v_kind,'team',v_ticket.id::text,v_message_id);
    if v_ticket.assigned_id is not null then perform public.community_admin_signal(); end if;
    perform public.community_signal(v_user);
  end if;
  return to_jsonb(v_ticket.id);
end;
$function$;

alter table public.community_notifications
  add column message_id bigint;
