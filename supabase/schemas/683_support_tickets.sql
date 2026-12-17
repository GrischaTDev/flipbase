-- Private Supportfälle, Nachrichten und neu kodierte Screenshots, unabhängig vom Workspace.
create table public.support_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  category text not null check (char_length(category) between 1 and 50),
  status text not null default 'new' check (status in ('new','open','waiting','solved')),
  assigned_id uuid references auth.users(id) on delete set null,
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
$$;
revoke all on function public.community_ticket_summary(public.support_tickets,boolean),
  public.community_upload(bytea), public.community_ticket_request(text,jsonb) from public,anon,authenticated;
