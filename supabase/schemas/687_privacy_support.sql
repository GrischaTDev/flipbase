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
