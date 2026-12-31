-- Vinted-Glocke: Artikelbilder und Bewertungsziele aus den Kontodaten lesen.
-- Abholung, Zustellung und Abschluss in Konto- und Arbeitsbereichseinstellungen trennen.
alter table public."marketplace_message_notification_settings" drop constraint "marketplace_message_notification_s_category_enabled_since_check";
alter table public."marketplace_message_notification_settings" drop constraint "marketplace_message_notification_settings_categories_check";
alter table public."marketplace_vinted_notification_preferences" drop constraint "marketplace_vinted_notification_preferences_check";
alter table public."marketplace_message_notification_settings" add constraint "marketplace_message_notification_s_category_enabled_since_check" check (((jsonb_typeof(category_enabled_since) = 'object') and ((category_enabled_since - array['messages', 'offers', 'orders', 'order_completed', 'shipping', 'ready_for_pickup', 'delivered', 'payments', 'feedback', 'other']) = '{}'::jsonb) and (not jsonb_path_exists(category_enabled_since, '$.*?((@.type() != "number" || @ < 0) || @ > 253402300799)'::jsonpath)))) not valid;
alter table public."marketplace_message_notification_settings" validate constraint "marketplace_message_notification_s_category_enabled_since_check";
alter table public."marketplace_message_notification_settings" add constraint "marketplace_message_notification_settings_categories_check" check (((jsonb_typeof(categories) = 'object') and ((categories - array['messages', 'offers', 'orders', 'order_completed', 'shipping', 'ready_for_pickup', 'delivered', 'payments', 'feedback', 'other']) = '{}'::jsonb) and (not jsonb_path_exists(categories, '$.*?(@.type() != "boolean")'::jsonpath)))) not valid;
alter table public."marketplace_message_notification_settings" validate constraint "marketplace_message_notification_settings_categories_check";
alter table public."marketplace_vinted_notification_preferences" add constraint "marketplace_vinted_notification_preferences_check" check (((jsonb_typeof(preferences) = 'object') and (not jsonb_path_exists(preferences, '$.*?(@.type() != "boolean")'::jsonpath)) and
case
    when (section = 'favorites') then ((preferences - 'favorites') = '{}'::jsonb)
    else ((preferences - array['messages', 'offers', 'orders', 'order_completed', 'shipping', 'ready_for_pickup', 'delivered', 'payments', 'feedback', 'other']) = '{}'::jsonb)
end)) not valid;
alter table public."marketplace_vinted_notification_preferences" validate constraint "marketplace_vinted_notification_preferences_check";

-- Gleiche Freigaben und Zeitgrenzen wie vor der Aufteilung, auch bei pausierten Konten.
update public.marketplace_message_notification_settings
set categories=categories || jsonb_build_object(
      'ready_for_pickup',coalesce(categories->'shipping',to_jsonb(enabled)),
      'delivered',coalesce(categories->'shipping',to_jsonb(enabled)),
      'order_completed',coalesce(categories->'orders',to_jsonb(enabled))),
    category_enabled_since=category_enabled_since || jsonb_strip_nulls(jsonb_build_object(
      'ready_for_pickup',category_enabled_since->'shipping',
      'delivered',category_enabled_since->'shipping',
      'order_completed',category_enabled_since->'orders'));

update public.marketplace_vinted_notification_preferences
set preferences=preferences || jsonb_build_object(
    'ready_for_pickup',coalesce(preferences->'shipping','true'::jsonb),
    'delivered',coalesce(preferences->'shipping','true'::jsonb),
    'order_completed',coalesce(preferences->'orders','true'::jsonb))
where section='messages';

create or replace function public.marketplace_feedback_item_image(p_workspace_id uuid,p_connection_id uuid,p_feedback_id text)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce(nullif(f.entry->>'itemImageUrl',''),p.body->>'imageUrl',chat.body->>'itemImageUrl')
  from public.marketplace_connections c
  left join public.marketplace_account_entries profile on profile.workspace_id=c.workspace_id and profile.connection_id=c.id
    and profile.kind='profile' and profile.external_id=c.external_account_id
  left join lateral (
    select entry from jsonb_array_elements(case when jsonb_typeof(profile.body->'feedbacks')='array'
      then profile.body->'feedbacks' else '[]'::jsonb end) entry
    where entry->>'id'=p_feedback_id limit 1
  ) f on true
  left join public.marketplace_account_entries chat on chat.workspace_id=c.workspace_id and chat.connection_id=c.id
    and chat.kind='conversation' and chat.external_id=f.entry->>'conversationId'
    and (f.entry->>'itemId' is null or chat.body->>'itemId'=f.entry->>'itemId')
  left join public.marketplace_account_entries p on p.workspace_id=c.workspace_id and p.connection_id=c.id
    and p.kind='publication' and p.external_id=coalesce(f.entry->>'itemId',chat.body->>'itemId')
  where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted';
$$;

create or replace function public.marketplace_read_feedback_notifications(p_workspace_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_items jsonb; v_unread bigint;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select count(*) into v_unread from public.marketplace_feedback_notifications where workspace_id = p_workspace_id and notified_at is not null and cleared_at is null and not read;
  with latest as (
    select n.*,c.display_name from public.marketplace_feedback_notifications n
    join public.marketplace_connections c on c.workspace_id = n.workspace_id and c.id = n.connection_id and c.marketplace = 'vinted'
    where n.workspace_id = p_workspace_id and n.notified_at is not null and n.cleared_at is null order by n.notified_at desc,n.id desc limit 50
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'connectionId',n.connection_id,'accountName',n.display_name,
    'feedbackId',n.external_feedback_id,'itemImageUrl',public.marketplace_feedback_item_image(n.workspace_id,n.connection_id,n.external_feedback_id),
    'observedAt',n.notified_at,'read',n.read,'authorName',n.author_name,'rating',n.rating,'isAutomatic',n.is_automatic)
    order by n.notified_at desc,n.id desc),'[]'::jsonb) into v_items from latest n;
  return jsonb_build_object('workspaceId',p_workspace_id,'items',v_items,'unreadCount',v_unread);
end;
$$;

create or replace function public.marketplace_notification_category(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_kind = 'message' then 'messages'
    when p_kind = 'offer_received' then 'offers'
    when p_kind in ('sale_sold','purchase_created','order_cancelled','transaction_cancelled','item_relisted','order_suspended','issue_reported') then 'orders'
    when p_kind in ('ready_for_pickup','delivered','order_completed') then p_kind
    when p_kind in ('shipping_label_ready','shipment_sent','return_shipped') then 'shipping'
    when p_kind in ('refund_started','refund_completed','refund_accepted') then 'payments'
    when p_kind in ('feedback_received','feedback_sent') then 'feedback'
    else 'other' end;
$$;

create or replace function public.marketplace_notification_categories(p_enabled boolean,p_categories jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('messages',coalesce(p_enabled,true),'offers',coalesce(p_enabled,true),
    'orders',coalesce(p_enabled,true),'order_completed',coalesce(p_enabled,true),
    'shipping',coalesce(p_enabled,true),'ready_for_pickup',coalesce(p_enabled,true),
    'delivered',coalesce(p_enabled,true),'payments',coalesce(p_enabled,true),
    'feedback',true,'other',coalesce(p_enabled,true)) || coalesce(p_categories,'{}'::jsonb);
$$;

create or replace function public.marketplace_notification_enabled(p_workspace_id uuid,p_connection_id uuid,p_category text,p_occurred_at timestamptz default null)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_category = any(array['messages','offers','orders','order_completed','shipping','ready_for_pickup','delivered','payments','feedback','other'])
    and coalesce((public.marketplace_notification_categories(s.enabled,s.categories)->>p_category)::boolean,true)
    and (p_occurred_at is null or extract(epoch from p_occurred_at) >= coalesce(
      (s.category_enabled_since->>p_category)::numeric,
      case when p_category<>'feedback' then extract(epoch from s.enabled_since) end,0))
  from (select 1) anchor left join public.marketplace_message_notification_settings s
    on s.workspace_id=p_workspace_id and s.connection_id=p_connection_id;
$$;

create or replace function public.marketplace_set_message_notification_settings(p_workspace_id uuid, p_connection_id uuid, p_enabled boolean, p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_setting public.marketplace_message_notification_settings;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  perform 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_enabled is null or p_expected_version is null or p_expected_version<0 then raise exception 'Ungültige Meldungseinstellung' using errcode='22023'; end if;
  select * into v_setting from public.marketplace_message_notification_settings where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if coalesce(v_setting.version,0)<>p_expected_version then raise exception 'Meldungseinstellung wurde zwischenzeitlich geändert' using errcode='40001'; end if;
  if v_setting.id is null then
    insert into public.marketplace_message_notification_settings(workspace_id,connection_id,enabled,enabled_since) values(p_workspace_id,p_connection_id,p_enabled,clock_timestamp());
  elsif exists(select 1 from jsonb_each(public.marketplace_notification_categories(v_setting.enabled,v_setting.categories)) c where c.key<>'feedback' and c.value<>to_jsonb(p_enabled)) then
    -- Alte Clients behalten ihren Gesamtschalter; die eigenständige Bewertungswahl bleibt erhalten.
    update public.marketplace_message_notification_settings set enabled=p_enabled,version=version+1,enabled_since=clock_timestamp(),
      categories=public.marketplace_notification_categories(p_enabled,jsonb_build_object(
        'feedback',public.marketplace_notification_categories(v_setting.enabled,v_setting.categories)->'feedback')),
      category_enabled_since=(select jsonb_object_agg(k,extract(epoch from date_trunc('second',clock_timestamp())))
        from jsonb_object_keys(public.marketplace_notification_categories(p_enabled,null)-'feedback') k)
        || case when v_setting.category_enabled_since ? 'feedback'
          then jsonb_build_object('feedback',v_setting.category_enabled_since->'feedback') else '{}'::jsonb end
    where id=v_setting.id;
  end if;
  perform public.marketplace_share_notification_preferences(p_workspace_id,'messages',public.marketplace_notification_categories(p_enabled,null) - 'feedback',p_connection_id);
  return public.marketplace_read_message_notification_settings(p_workspace_id,p_connection_id);
end;
$$;

create or replace function public.marketplace_set_notification_category_settings(p_workspace_id uuid,p_connection_id uuid,p_category text,p_enabled boolean,p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_setting public.marketplace_message_notification_settings; v_categories jsonb; v_since jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  perform 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_category is null or p_category<>all(array['messages','offers','orders','order_completed','shipping','ready_for_pickup','delivered','payments','feedback','other'])
    or p_enabled is null or p_expected_version is null or p_expected_version<0 then
    raise exception 'Ungültige Meldungseinstellung' using errcode='22023';
  end if;
  select * into v_setting from public.marketplace_message_notification_settings where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if coalesce(v_setting.version,0)<>p_expected_version then raise exception 'Meldungseinstellung wurde zwischenzeitlich geändert' using errcode='40001'; end if;
  v_categories:=public.marketplace_notification_categories(v_setting.enabled,v_setting.categories);
  -- Die bisherige Zeitgrenze materialisieren, damit eine Einzelwahl andere Kategorien nicht beeinflusst.
  select coalesce(jsonb_object_agg(c.key,coalesce(v_setting.category_enabled_since->c.key,
    to_jsonb(case when c.key<>'feedback' then coalesce(extract(epoch from v_setting.enabled_since),0) else 0 end))),'{}'::jsonb)
    into v_since from jsonb_each(v_categories) c;
  if v_setting.id is null or (v_categories->>p_category)::boolean<>p_enabled then
    v_categories:=jsonb_set(v_categories,array[p_category],to_jsonb(p_enabled));
    -- Anbieterzeiten besitzen teils nur Sekunden. Die gleiche Quellsekunde bleibt zulässig,
    -- damit unmittelbar nach Aktivierung entstandene Ereignisse nicht dauerhaft verloren gehen.
    v_since:=jsonb_set(v_since,array[p_category],to_jsonb(extract(epoch from date_trunc('second',clock_timestamp()))));
    if v_setting.id is null then
      insert into public.marketplace_message_notification_settings(workspace_id,connection_id,enabled,categories,category_enabled_since)
      values(p_workspace_id,p_connection_id,(v_categories->>'messages')::boolean,v_categories,v_since);
    else
      update public.marketplace_message_notification_settings set enabled=(v_categories->>'messages')::boolean,
        categories=v_categories,category_enabled_since=v_since,version=version+1 where id=v_setting.id;
    end if;
  end if;
  perform public.marketplace_share_notification_preferences(p_workspace_id,'messages',jsonb_build_object(p_category,p_enabled),p_connection_id);
  return public.marketplace_read_message_notification_settings(p_workspace_id,p_connection_id);
end;
$$;

create or replace function public.marketplace_read_message_notifications(p_workspace_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_items jsonb; v_unread bigint;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select count(*) into v_unread from public.marketplace_message_notifications n join public.marketplace_connections c on c.workspace_id=n.workspace_id and c.id=n.connection_id and c.external_account_id=n.external_account_id where n.workspace_id=p_workspace_id and n.notified_at is not null and n.cleared_at is null and n.conversation_id is not null and not n.read;
  with latest as (
    select n.*,c.display_name,e.body->>'title' as sender_name,
      coalesce(nullif(e.body->>'itemImageUrl',''),p.body->>'imageUrl') as item_image_url
    from public.marketplace_message_notifications n
    join public.marketplace_connections c on c.workspace_id=n.workspace_id and c.id=n.connection_id and c.external_account_id=n.external_account_id
    join public.marketplace_account_entries e on e.workspace_id=n.workspace_id and e.connection_id=n.connection_id and e.id=n.conversation_id and e.kind='conversation'
    left join public.marketplace_account_entries p on p.workspace_id=n.workspace_id and p.connection_id=n.connection_id
      and p.kind='publication' and p.external_id=e.body->>'itemId'
    where n.workspace_id=p_workspace_id and n.notified_at is not null and n.cleared_at is null order by n.notified_at desc,n.id desc limit 50
  ) select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'connectionId',n.connection_id,'conversationId',n.conversation_id,'accountName',n.display_name,'senderName',n.sender_name,'itemImageUrl',n.item_image_url,
    'eventKind',split_part(n.external_event_id,':',1),'notificationKind',n.notification_kind,'observedAt',n.notified_at,'read',n.read) order by n.notified_at desc,n.id desc),'[]'::jsonb) into v_items from latest n;
  return jsonb_build_object('workspaceId',p_workspace_id,'items',v_items,'unreadCount',v_unread);
end;
$$;

create or replace function public.marketplace_set_vinted_notification_preference(p_workspace_id uuid,p_category text,p_enabled boolean,p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_section text:=case when p_category='favorites' then 'favorites' else 'messages' end; v_setting jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then
    raise exception 'Zugriff verweigert' using errcode='42501';
  end if;
  if p_category is null or p_category not in ('favorites','messages','offers','orders','order_completed','shipping','ready_for_pickup','delivered','payments','feedback','other')
    or p_enabled is null or p_expected_version is null or p_expected_version<0 then raise exception 'Ungültige Meldungseinstellung' using errcode='22023'; end if;
  v_setting:=public.marketplace_read_vinted_notification_preferences(p_workspace_id,v_section);
  if (v_setting->>'version')::bigint<>p_expected_version then raise exception 'Meldungseinstellung wurde zwischenzeitlich geändert' using errcode='40001'; end if;
  perform public.marketplace_share_notification_preferences(p_workspace_id,v_section,jsonb_build_object(p_category,p_enabled));
  return public.marketplace_read_vinted_notification_preferences(p_workspace_id,v_section);
end;
$$;

revoke all on function public.marketplace_feedback_item_image(uuid,uuid,text) from public,anon;
grant execute on function public.marketplace_feedback_item_image(uuid,uuid,text) to authenticated;
revoke all on function public.marketplace_notification_category(text),public.marketplace_notification_categories(boolean,jsonb),
  public.marketplace_notification_enabled(uuid,uuid,text,timestamptz) from public,anon;
grant execute on function public.marketplace_notification_category(text),public.marketplace_notification_categories(boolean,jsonb),
  public.marketplace_notification_enabled(uuid,uuid,text,timestamptz) to authenticated,service_role;
revoke all on function public.marketplace_read_feedback_notifications(uuid),public.marketplace_read_message_notifications(uuid),
  public.marketplace_set_message_notification_settings(uuid,uuid,boolean,bigint),
  public.marketplace_set_notification_category_settings(uuid,uuid,text,boolean,bigint) from public,anon;
revoke all on function public.marketplace_set_vinted_notification_preference(uuid,text,boolean,bigint) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_read_feedback_notifications(uuid),public.marketplace_read_message_notifications(uuid),
  public.marketplace_set_message_notification_settings(uuid,uuid,boolean,bigint),
  public.marketplace_set_notification_category_settings(uuid,uuid,text,boolean,bigint),
  public.marketplace_set_vinted_notification_preference(uuid,text,boolean,bigint) to authenticated;

create or replace function public.notify_team_sale_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare market text:='vinted'; area text; label text; event text:=tg_table_name||':'||new.id;
begin
  case tg_table_name
    when 'marketplace_listing_jobs','kleinanzeigen_publication_jobs' then
      -- Bestätigte und noch geprüfte Inserate stehen in den laufenden Aktionen und brauchen keine Meldung.
      if new.state<>'failed' or (tg_op='UPDATE' and old.state=new.state) then return new; end if;
      if tg_table_name='kleinanzeigen_publication_jobs' then market:='kleinanzeigen'; end if;
      area:='listings';
      label:='Inserat fehlgeschlagen';
      event:=event||':'||new.state;
    when 'vinted_sale_draft_sources' then
      if tg_op='UPDATE' and old.sale_state=new.sale_state then return new; end if;
      -- Die Ersatzmeldung darf eine abgewählte Bestellstation nicht erneut melden.
      if exists(select from public.marketplace_connections c where c.workspace_id=new.workspace_id
        and c.marketplace='vinted' and c.external_account_id=new.seller_account_id
        and not public.marketplace_notification_enabled(new.workspace_id,c.id,
          case new.sale_state when 'completed' then 'order_completed' when 'shipped' then 'shipping' else 'orders' end))
      then return new; end if;
      area:='sales';
      label:=case new.sale_state when 'sold' then 'Neuer Verkauf' when 'completed' then 'Verkauf abgeschlossen'
        when 'shipped' then 'Artikel verschickt' when 'relisted' then 'Artikel wieder eingestellt' else 'Verkauf storniert' end;
      event:=event||':'||new.sale_state;
    when 'ebay_sale_notifications' then market:='ebay';area:='sales';label:='Neuer Verkauf';
    when 'marketplace_message_notifications' then
      -- Nur tatsächlich freigegebene, aufgelöste Meldungen weitergeben; stille Verlaufsimporte bleiben verborgen.
      if new.notified_at is null or new.conversation_id is null or new.cleared_at is not null then return new; end if;
      if tg_op='UPDATE' and old.notified_at is not null and old.conversation_id is not null then return new; end if;
      if not exists(select 1 from public.marketplace_connections c
        where c.id=new.connection_id and c.workspace_id=new.workspace_id
          and c.external_account_id=new.external_account_id) then return new; end if;
      area:='messages';
      label:=public.marketplace_notification_title(coalesce(new.notification_kind,'message'));
    when 'marketplace_native_favorite_notifications' then
      if new.cleared or new.evidence_conflict then return new; end if;
      area:='favorites';label:='Neuer Favorit';
    when 'marketplace_feedback_notifications' then
      if new.notified_at is null then return new; end if;
      area:='feedback';label:='Neue Bewertung';
  end case;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,market,area,event,label from public.workspace_members m
    left join public.team_notification_preferences pref on pref.member_id=m.id
    where m.workspace_id=new.workspace_id and market=any(public.team_permissions(m.workspace_id,m.user_id))
      and not (area=any(coalesce(pref.muted,'{}'))) on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.notify_team_sale_activity() from public,anon,authenticated;

-- Nur das eigene Ereignis auflösen. Händler- und Transaktionsnummern bleiben privat.
create function public.vinted_team_notification_target(p_notification_id bigint)
returns table(connection_id uuid,conversation_id uuid,feedback_id text,item_image_url text)
language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid; v_key text; v_source text;
begin
  select m.workspace_id,n.event_key into v_workspace,v_key
  from public.team_notifications n join public.workspace_members m on m.id=n.member_id
  where n.id=p_notification_id and n.marketplace='vinted' and m.user_id=(select auth.uid())
    and public.team_has_permission(m.workspace_id,'vinted') and public.team_can_sell(m.workspace_id);
  if not found then return; end if;
  v_source:=split_part(v_key,':',2);
  case split_part(v_key,':',1)
    when 'marketplace_message_notifications' then
      return query
        select c.id,e.id,null::text,coalesce(nullif(e.body->>'itemImageUrl',''),p.body->>'imageUrl')
        from public.marketplace_message_notifications msg
        join public.marketplace_connections c on c.id=msg.connection_id and c.workspace_id=msg.workspace_id
          and c.external_account_id=msg.external_account_id and c.marketplace='vinted'
        join public.marketplace_account_entries e on e.id=msg.conversation_id and e.workspace_id=msg.workspace_id
          and e.connection_id=c.id and e.kind='conversation'
        left join public.marketplace_account_entries p on p.workspace_id=msg.workspace_id and p.connection_id=c.id
          and p.kind='publication' and p.external_id=e.body->>'itemId'
        where msg.id=v_source::bigint and msg.workspace_id=v_workspace and msg.notified_at is not null;
    when 'marketplace_feedback_notifications' then
      return query
        select f.connection_id,null::uuid,f.external_feedback_id,
          public.marketplace_feedback_item_image(f.workspace_id,f.connection_id,f.external_feedback_id)
        from public.marketplace_feedback_notifications f
        where f.id=v_source::bigint and f.workspace_id=v_workspace and f.notified_at is not null;
    when 'marketplace_native_favorite_notifications' then
      return query
        select p.connection_id,null::uuid,null::text,p.body->>'imageUrl'
        from public.marketplace_native_favorite_notifications fav
        join public.marketplace_account_entries p on p.id=fav.entry_id and p.workspace_id=fav.workspace_id
          and p.connection_id=fav.connection_id and p.kind='publication' and p.external_id=fav.item_id
        where fav.id=v_source::uuid and fav.workspace_id=v_workspace and not fav.evidence_conflict;
    when 'vinted_sale_draft_sources','vinted_shipping' then
      return query
        select sale.connection_id,null::uuid,null::text,coalesce(nullif(sale.body->>'imageUrl',''),p.body->>'imageUrl')
        from (
          select e.id from public.vinted_sale_draft_sources d
          join public.marketplace_connections c on c.workspace_id=d.workspace_id and c.marketplace='vinted'
            and c.external_account_id=d.seller_account_id
          join public.marketplace_account_entries e on e.workspace_id=d.workspace_id and e.connection_id=c.id
            and e.kind='sale' and e.external_id=d.transaction_id and e.body->>'sellerId'=d.seller_account_id
          where d.workspace_id=v_workspace and d.id=case when v_key like 'vinted_sale_draft_sources:%' then v_source::uuid end
          union all
          select shipment.sale_id from public.vinted_shipments shipment
          where shipment.workspace_id=v_workspace and shipment.id=case when v_key like 'vinted_shipping:%' then v_source::bigint end
        ) source
        join public.marketplace_account_entries sale on sale.id=source.id and sale.workspace_id=v_workspace and sale.kind='sale'
        left join public.marketplace_account_entries p on p.workspace_id=v_workspace and p.connection_id=sale.connection_id
          and p.kind='publication' and sale.body->>'itemCount'='1' and p.external_id=sale.body#>>'{itemIds,0}'
        limit 1;
    else return;
  end case;
end;
$$;
revoke all on function public.vinted_team_notification_target(bigint) from public,anon;
grant execute on function public.vinted_team_notification_target(bigint) to authenticated;

-- Die erweiterte Rückgabetabelle erfordert das transaktionale Ersetzen der Lesefunktion.
drop function public.list_team_notifications();
create function public.list_team_notifications()
returns table(id bigint,workspace_id uuid,marketplace text,category text,title text,created_at timestamptz,read boolean,
  connection_id uuid,conversation_id uuid,feedback_id text,item_image_url text)
language sql stable security invoker set search_path = '' as $$
  select n.id,m.workspace_id,n.marketplace,n.category,n.title,n.created_at,n.read,
    target.connection_id,target.conversation_id,target.feedback_id,target.item_image_url
    from public.workspace_members m cross join lateral (
      select * from public.team_notifications where member_id=m.id
        -- Frühere Meldungen zu bestätigten und geprüften Inseraten bleiben gespeichert, aber ausgeblendet.
        and not (category='listings' and event_key ~ ':(confirmed|outcome_unknown)$')
        and not (marketplace='vinted' and ((category='sales' and event_key like 'vinted_sale_draft_sources:%')
          or (category='shipping' and split_part(event_key,':',3) in ('Problem gemeldet','Rücksendung unterwegs')))
          and public.vinted_shipment_has_chat_alert(id))
        order by created_at desc,id desc limit 50
    ) n
    left join lateral public.vinted_team_notification_target(n.id) target on n.marketplace='vinted'
    where m.user_id=(select auth.uid()) order by n.created_at desc,n.id desc;
$$;
revoke all on function public.list_team_notifications() from public,anon;
grant execute on function public.list_team_notifications() to authenticated;
