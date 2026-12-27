-- Chat-Entwurf zu einem einzelnen Vinted-Favoriten: lesen und den ersten Versand aus Flipbase anstoßen.
-- Der Versand nutzt die vorhandenen Favoritenaufträge (Gespräch anlegen, Text, optional Angebot) mit eigener Herkunft.

CREATE OR REPLACE FUNCTION public.marketplace_read_favorite_chat_draft (
  p_workspace_id    uuid,
  p_notification_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_conversation_id uuid; v_can_send boolean; v_available boolean; v_state text; v_offer_state text;
  v_actor_name text; v_actor_avatar_url text; v_actor_last_active_at timestamptz;
  v_fallback_name text; v_fallback_avatar_url text; v_fallback_last_active_at timestamptz;
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' and external_account_id=v_native.owner_account_id;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_publication from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=v_native.connection_id and kind='publication' and external_id=v_native.item_id;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_event from public.marketplace_favorite_message_events
    where workspace_id=p_workspace_id and connection_id=v_native.connection_id and actor_id=v_native.actor_id and item_id=v_native.item_id;
  -- Ein vorhandenes Gespräch hat immer Vorrang vor dem Entwurf.
  select case when count(*)=1 then min(chat.id::text)::uuid end into v_conversation_id from public.marketplace_account_entries chat
    where chat.workspace_id=p_workspace_id and chat.connection_id=v_native.connection_id and chat.kind='conversation'
      and chat.body->>'partnerId'=v_native.actor_id and chat.body->>'itemId'=v_native.item_id;
  if v_conversation_id is null and v_event.external_conversation_id is not null then
    select id into v_conversation_id from public.marketplace_account_entries
      where workspace_id=p_workspace_id and connection_id=v_native.connection_id and kind='conversation' and external_id=v_event.external_conversation_id;
  end if;
  v_actor_name := v_native.actor_name;
  v_actor_avatar_url := v_native.actor_avatar_url;
  v_actor_last_active_at := v_native.actor_last_active_at;
  if v_actor_name is null or v_actor_avatar_url is null or v_actor_last_active_at is null then
    select
      nullif(nullif(btrim(chat.body->>'title'), ''), 'Gespräch'),
      nullif(chat.body->>'imageUrl', ''),
      case when chat.body->>'lastActiveAt' ~ '^\d{4}-\d{2}-\d{2}T' then (chat.body->>'lastActiveAt')::timestamptz end
    into v_fallback_name, v_fallback_avatar_url, v_fallback_last_active_at
    from public.marketplace_account_entries chat
    where chat.workspace_id=p_workspace_id and chat.connection_id=v_native.connection_id
      and chat.kind='conversation' and chat.body->>'partnerId'=v_native.actor_id
    order by chat.sort_at desc, chat.id desc
    limit 1;
    if found then
      v_actor_name := coalesce(v_actor_name, v_fallback_name);
      v_actor_avatar_url := coalesce(v_actor_avatar_url, v_fallback_avatar_url);
      v_actor_last_active_at := coalesce(v_actor_last_active_at, v_fallback_last_active_at);
    end if;
  end if;
  v_available:=v_publication.body->'isClosed'='false'::jsonb and v_publication.body->'isReserved' is distinct from 'true'::jsonb;
  v_can_send:=v_connection.status='connected' and not v_connection.account_banned and case v_connection.execution_mode
    when 'local' then exists(select 1 from public.marketplace_local_extension_grants grant_row where grant_row.workspace_id=p_workspace_id and grant_row.connection_id=v_connection.id
      and grant_row.approved_by=(select auth.uid()) and grant_row.revoked_at is null and grant_row.expires_at>clock_timestamp()
      and grant_row.external_account_id=v_connection.external_account_id)
    when 'cloud' then public.team_message_permission_valid(p_workspace_id,v_connection.id,(select auth.uid()))
    else false end;
  v_state:=case when v_event.state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.state end;
  v_offer_state:=case when v_event.offer_state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.offer_state end;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',v_connection.id,'notificationId',v_native.id,'accountName',v_connection.display_name,
    'itemId',v_native.item_id,'actorId',v_native.actor_id,'actorName',v_actor_name,'actorAvatarUrl',v_actor_avatar_url,
    'actorLastActiveAt',v_actor_last_active_at,'actorFeedbackCount',v_native.actor_feedback_count,'actorFeedbackReputation',v_native.actor_feedback_reputation,
    'favoritedAt',v_native.event_at,'entryId',v_publication.id,
    'title',coalesce(nullif(v_publication.body->>'title',''),v_native.title),'imageUrl',nullif(v_publication.body->>'imageUrl',''),
    'price',case when jsonb_typeof(v_publication.body->'price')='number' then v_publication.body->'price' end,
    'currency',case when v_publication.body->>'currency' ~ '^[A-Z]{3}$' then v_publication.body->>'currency' end,
    'available',v_available,'canSend',v_can_send,'conversationId',v_conversation_id,
    'canStart',v_available and v_can_send and v_conversation_id is null
      and (v_event.id is null or v_event.state in ('failed','skipped','cancelled') or (v_event.origin='automation' and v_event.state='queued')),
    'request',case when v_event.id is not null and (v_event.origin='manual' or v_event.state not in ('queued','cancelled')) then jsonb_build_object(
      'origin',v_event.origin,'state',v_state,'offerState',v_offer_state,'text',v_event.message_text,
      'offerPriceCents',coalesce(v_event.offer_price_cents,case when v_event.offer_config is not null and v_event.message_offer_base_price_cents is not null
        then public.marketplace_favorite_offer_price(v_event.offer_config,v_event.message_offer_base_price_cents) end),
      'originalPriceCents',v_event.message_offer_base_price_cents,'errorCode',v_event.error_code,'offerErrorCode',v_event.offer_error_code,'updatedAt',v_event.updated_at) end);
end;
$function$;
revoke all on function public.marketplace_read_favorite_chat_draft(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_favorite_chat_draft(uuid,uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.marketplace_start_favorite_chat (
  p_workspace_id      uuid,
  p_notification_id   uuid,
  p_request_id        uuid,
  p_text              text,
  p_offer_price_cents bigint DEFAULT NULL::bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_user uuid:=(select auth.uid()); v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_price numeric; v_price_cents bigint; v_offer jsonb; v_setting_version bigint; v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=v_user and not is_anonymous)
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,v_user) or public.team_seller_valid(p_workspace_id,v_user)) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' for update;
  if not found or v_connection.external_account_id is distinct from v_native.owner_account_id then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  if v_connection.status<>'connected' or v_connection.account_banned then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
    if not found or v_grant.approved_by<>v_user or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
      or v_grant.external_account_id is distinct from v_connection.external_account_id then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  elsif v_connection.execution_mode='cloud' then
    if not public.team_message_permission_valid(p_workspace_id,v_connection.id,v_user) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
    select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
  else raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Dieselben Textgrenzen wie beim Versand im Browser.
  if p_request_id is null or p_text is null or char_length(btrim(p_text))=0 or char_length(p_text)>2000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then
    raise exception 'Ungültige Nachricht' using errcode='22023'; end if;
  select * into v_publication from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=v_connection.id and kind='publication' and external_id=v_native.item_id;
  if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb then
    raise exception 'Artikel nicht verfügbar' using errcode='P0002'; end if;
  if exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=v_connection.id and kind='conversation' and body->>'partnerId'=v_native.actor_id) then
    raise exception 'Gespräch bereits vorhanden' using errcode='23505'; end if;
  if p_offer_price_cents is not null then
    if jsonb_typeof(v_publication.body->'price') is distinct from 'number' or coalesce(v_publication.body->>'currency','EUR')<>'EUR' then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    v_price:=(v_publication.body->>'price')::numeric;
    if v_price not between 0.01 and 1000000 or v_price<>round(v_price,2) then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    v_price_cents:=(v_price*100)::bigint;
    if p_offer_price_cents<ceil(v_price_cents/2.0) or p_offer_price_cents>=v_price_cents then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
    -- Als fester Nachlass gespeichert; ändert sich der Artikelpreis bis zum Versand, entfällt das Angebot.
    v_offer:=jsonb_build_object('type','amount','value',trim_scale(round((v_price_cents-p_offer_price_cents)::numeric/100,2)));
    if public.marketplace_favorite_offer_price(v_offer,v_price_cents) is distinct from p_offer_price_cents then raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
  end if;
  v_title:=coalesce(nullif(v_publication.body->>'title',''),v_native.title);
  select coalesce((select version from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=v_connection.id),1) into v_setting_version;
  select * into v_event from public.marketplace_favorite_message_events
    where workspace_id=p_workspace_id and connection_id=v_connection.id and actor_id=v_native.actor_id and item_id=v_native.item_id for update;
  if found then
    if v_event.origin='manual' and v_event.request_id=p_request_id then
      if v_event.requested_by=v_user and v_event.message_text=p_text and v_event.offer_config is not distinct from v_offer then
        return public.marketplace_read_favorite_chat_draft(p_workspace_id,p_notification_id);
      end if;
      raise exception 'Anfragekennung bereits verwendet' using errcode='23505';
    end if;
    -- Nur ein noch nicht begonnener oder ohne Versand beendeter Auftrag darf ersetzt werden.
    if not (v_event.state in ('failed','skipped','cancelled') or (v_event.origin='automation' and v_event.state='queued')) then
      raise exception 'Für diesen Favoriten läuft bereits eine Nachricht' using errcode='23505'; end if;
    update public.marketplace_favorite_message_events set origin='manual',requested_by=v_user,request_id=p_request_id,
      grant_generation=v_grant.grant_generation,cloud_authorization_version=v_permission.authorization_version,
      execution_mode=v_connection.execution_mode,external_account_id=v_connection.external_account_id,setting_version=v_setting_version,title=v_title,
      state='queued',message_text=p_text,offer_config=v_offer,message_offer_base_price_cents=case when v_offer is not null then v_price_cents end,
      offer_state='not_requested',offer_price_cents=null,claim_token=null,lease_expires_at=null,external_message_id=null,external_conversation_id=null,
      external_transaction_id=null,external_offer_id=null,error_code=null,offer_error_code=null,cloud_browser_session_id=null,cloud_worker_id=null,
      cloud_worker_epoch=null,cloud_runner_id=null,cloud_phase=null,queue_order=nextval('public.marketplace_browser_queue_order'),updated_at=clock_timestamp()
      where id=v_event.id;
  else
    insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,execution_mode,
      external_account_id,cloud_authorization_version,grant_generation,origin,requested_by,request_id,message_text,offer_config,message_offer_base_price_cents)
      values(p_workspace_id,v_connection.id,v_native.external_event_id,v_native.actor_id,v_native.item_id,v_native.event_at,v_setting_version,v_title,v_connection.execution_mode,
        v_connection.external_account_id,v_permission.authorization_version,v_grant.grant_generation,'manual',v_user,p_request_id,p_text,v_offer,
        case when v_offer is not null then v_price_cents end);
  end if;
  return public.marketplace_read_favorite_chat_draft(p_workspace_id,p_notification_id);
end;
$function$;
revoke all on function public.marketplace_start_favorite_chat(uuid,uuid,uuid,text,bigint) from public,anon;
grant execute on function public.marketplace_start_favorite_chat(uuid,uuid,uuid,text,bigint) to authenticated;
