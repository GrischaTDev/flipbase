-- Validated local binding authorizes manual chat and favorite delivery.
-- Other automations retain their existing settings.

CREATE OR REPLACE FUNCTION public.marketplace_read_message_permission (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_connection public.marketplace_connections; v_allowed boolean; v_version bigint;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='cloud' then
    v_allowed:=public.team_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid()));
    select authorization_version into v_version from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id and (approved_by=(select auth.uid()) or v_allowed);
  else
    select grant_generation into v_version from public.marketplace_local_extension_grants
      where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=(select auth.uid())
        and revoked_at is null and expires_at>clock_timestamp() and external_account_id=v_connection.external_account_id;
    v_allowed:=v_version is not null and v_connection.status='connected' and not v_connection.account_banned and public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid()));
  end if;
  return jsonb_build_object('executionMode',v_connection.execution_mode,'allowed',coalesce(v_allowed,false),'authorizationVersion',coalesce(v_version,0));
end;
$function$;

create or replace function public.marketplace_enqueue_local_message(p_workspace_id uuid,p_connection_id uuid,p_conversation_id uuid,p_request_id uuid,p_text text,p_attachment jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_conversation public.marketplace_account_entries; v_message public.marketplace_local_message_outbox; v_bytes bytea; v_hash text; v_name text; v_mime text; v_base64 text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'local' or v_connection.status<>'connected' then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.account_banned then raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if not found or v_grant.approved_by<>(select auth.uid()) or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or v_connection.external_account_id is distinct from v_grant.external_account_id then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  select * into v_conversation from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation' for share;
  if not found or v_conversation.external_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Gespräch nicht verfügbar' using errcode='42501'; end if;
  if p_request_id is null or p_text is null or char_length(p_text)>5000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then raise exception 'Ungültige Nachricht' using errcode='22023'; end if;
  if p_attachment is not null then
    if jsonb_typeof(p_attachment)<>'object' or (select count(*) from jsonb_object_keys(p_attachment))<>3
      or exists(select 1 from jsonb_object_keys(p_attachment) field where field<>all(array['name','mimeType','base64']))
      or jsonb_typeof(p_attachment->'name')<>'string' or jsonb_typeof(p_attachment->'mimeType')<>'string' or jsonb_typeof(p_attachment->'base64')<>'string' then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
    v_name:=p_attachment->>'name'; v_mime:=p_attachment->>'mimeType'; v_base64:=p_attachment->>'base64';
    if char_length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]/\\]' or v_mime not in ('image/png','image/jpeg')
      or char_length(v_base64)>349528 or v_base64 !~ '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
    begin v_bytes:=decode(v_base64,'base64'); exception when others then raise exception 'Ungültiger Anhang' using errcode='22023'; end;
    if octet_length(v_bytes)>262144 or octet_length(v_bytes)<4
      or (v_mime='image/png' and encode(substring(v_bytes from 1 for 8),'hex')<>'89504e470d0a1a0a')
      or (v_mime='image/jpeg' and (encode(substring(v_bytes from 1 for 3),'hex')<>'ffd8ff' or encode(substring(v_bytes from octet_length(v_bytes)-1 for 2),'hex')<>'ffd9'))
      then raise exception 'Ungültiger Anhang' using errcode='22023'; end if;
  end if;
  if char_length(btrim(p_text))=0 and v_bytes is null then raise exception 'Leere Nachricht' using errcode='22023'; end if;
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_conversation_id,p_text,v_name,v_mime,case when v_bytes is null then null else encode(extensions.digest(v_bytes,'sha256'),'hex') end)::text,'utf8'),'sha256'),'hex');
  insert into public.marketplace_local_message_outbox(workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,grant_generation,requested_by,request_id,payload_hash,message_text,attachment_name,attachment_mime_type,attachment_base64)
    values(p_workspace_id,p_connection_id,p_conversation_id,v_conversation.external_id,v_grant.external_account_id,v_grant.grant_generation,(select auth.uid()),p_request_id,v_hash,p_text,v_name,v_mime,v_base64)
    on conflict(workspace_id,connection_id,request_id) do nothing returning * into v_message;
  if not found then
    select * into v_message from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
    if v_message.execution_mode<>'local' or v_message.payload_hash<>v_hash or v_message.requested_by<>(select auth.uid()) or v_message.grant_generation is distinct from v_grant.grant_generation then raise exception 'Nachrichtenkennung bereits verwendet' using errcode='23505'; end if;
  end if;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'message',public.marketplace_local_message_public(v_message));
end;
$$;

create or replace function public.marketplace_retry_local_message(p_workspace_id uuid,p_connection_id uuid,p_conversation_id uuid,p_message_id uuid,p_confirmed_unknown boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_message public.marketplace_local_message_outbox; v_attachment jsonb; v_result jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_message from public.marketplace_local_message_outbox
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and conversation_id=p_conversation_id and id=p_message_id for update;
  if not found or v_message.requested_by<>(select auth.uid()) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if not exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
    where g.workspace_id=p_workspace_id and g.connection_id=p_connection_id and g.approved_by=(select auth.uid())
      and g.revoked_at is null and g.expires_at>clock_timestamp() and g.external_account_id=v_message.external_account_id
      and c.external_account_id=v_message.external_account_id and c.execution_mode='local' and c.status='connected' and not c.account_banned)
    then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  if v_message.state='outcome_unknown' and p_confirmed_unknown is distinct from true then raise exception 'Unklaren Versand zuerst prüfen' using errcode='22023'; end if;
  if v_message.state not in ('failed','outcome_unknown') and not (v_message.state='cancelled' and v_message.error_code='retried')
    then raise exception 'Nachricht kann nicht wiederholt werden' using errcode='22023'; end if;
  if v_message.state='outcome_unknown' and v_message.attachment_name is null and exists(select 1 from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=p_connection_id and parent_id=p_conversation_id and kind='message'
      and body->>'direction'='outbound' and body->>'text'=v_message.message_text and sort_at>=v_message.created_at)
    then raise exception 'Nachricht bereits im Verlauf vorhanden' using errcode='22023'; end if;
  if v_message.attachment_name is not null then
    v_attachment:=jsonb_build_object('name',v_message.attachment_name,'mimeType',v_message.attachment_mime_type,'base64',v_message.attachment_base64);
  end if;
  v_result:=public.marketplace_enqueue_local_message(p_workspace_id,p_connection_id,p_conversation_id,v_message.id,v_message.message_text,v_attachment);
  update public.marketplace_local_message_outbox set state='cancelled',error_code='retried',lease_expires_at=null,updated_at=clock_timestamp() where id=v_message.id;
  return v_result;
end;
$$;

create or replace function public.marketplace_read_local_messages (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_messages jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted')
    or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='conversation' and id=p_conversation_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Nicht begonnene Aufträge überleben keine abgelaufene oder erneuerte Kontofreigabe.
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where m.workspace_id=p_workspace_id and m.connection_id=p_connection_id and m.execution_mode='local' and m.state in ('queued','claimed')
      and not exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
        where g.workspace_id=m.workspace_id and g.connection_id=m.connection_id and g.revoked_at is null and g.expires_at>clock_timestamp()
          and g.grant_generation=m.grant_generation and g.external_account_id=m.external_account_id and c.external_account_id=m.external_account_id);
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='sending' and lease_expires_at<=clock_timestamp();
  select coalesce(jsonb_agg(public.marketplace_local_message_public(m) order by m.created_at desc,m.id desc),'[]'::jsonb) into v_messages
    from (select * from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and conversation_id=p_conversation_id order by created_at desc,id desc limit 50) m;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'messages',v_messages);
end;
$function$;

create or replace function public.marketplace_local_message_authorized(p_workspace_id uuid,p_connection_id uuid,p_token_hash text)
returns public.marketplace_local_extension_grants language plpgsql volatile security invoker set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'local' or v_connection.status<>'connected' or v_connection.account_banned then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
  if not found or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by)
    or not public.marketplace_local_extension_user_valid(v_grant.approved_by)
    or v_connection.external_account_id is distinct from v_grant.external_account_id then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  return v_grant;
end;
$$;

create or replace function public.marketplace_local_favorite_event_authorized(p_event public.marketplace_favorite_message_events,p_settings public.marketplace_favorite_message_settings,p_grant public.marketplace_local_extension_grants)
returns boolean language sql stable security invoker set search_path='' as $$
  select case p_event.origin
    when 'manual' then coalesce(p_event.requested_by=p_grant.approved_by and p_event.grant_generation=p_grant.grant_generation and p_event.external_account_id=p_grant.external_account_id
      and p_grant.revoked_at is null and p_grant.expires_at>clock_timestamp(),false)
    else coalesce(p_settings.execution_mode='local' and p_settings.enabled and p_settings.version=p_event.setting_version
      and p_settings.grant_generation=p_grant.grant_generation and p_settings.external_account_id=p_grant.external_account_id,false) end;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_read_favorite_messages (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_settings public.marketplace_favorite_message_settings; v_events jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'eventAt',e.event_at,'state',case when e.state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.state end,'text',e.message_text,'errorCode',e.error_code,
    'offerState',case when e.offer_state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.offer_state end,'offerPriceCents',e.offer_price_cents,'offerErrorCode',e.offer_error_code) order by e.event_at desc,e.id desc),'[]'::jsonb) into v_events
    from (select * from public.marketplace_favorite_message_events where workspace_id=p_workspace_id and connection_id=p_connection_id and origin='automation' order by event_at desc,id desc limit 30) e;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'enabled',coalesce(v_settings.enabled,false),
    'active',public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) or (coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
      where g.workspace_id=p_workspace_id and g.connection_id=p_connection_id and g.revoked_at is null and g.expires_at>now() and g.messages_read and g.grant_generation=v_settings.grant_generation and g.external_account_id=v_settings.external_account_id and c.external_account_id=g.external_account_id and c.execution_mode='local' and c.status='connected' and not c.account_banned)),
    'config',v_settings.config,'version',coalesce(v_settings.version,0),'lastCheckedAt',v_settings.last_checked_at,'events',v_events);
end;
$function$;

create or replace function public.marketplace_save_favorite_messages(p_workspace_id uuid,p_connection_id uuid,p_enabled boolean,p_config jsonb,p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_settings public.marketplace_favorite_message_settings; v_grant public.marketplace_local_extension_grants; v_connection public.marketplace_connections; v_permission public.marketplace_cloud_message_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_enabled is null or p_expected_version is null or not public.marketplace_favorite_message_config_valid(p_config) then raise exception 'Ungültige Favoriteneinstellung' using errcode='22023'; end if;
  if exists (select 1 from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = 'favorite_messages') then
    raise exception 'Die Einstellung gilt für alle Vinted-Konten' using errcode = '40001';
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if coalesce(v_settings.version,0)<>p_expected_version then raise exception 'Einstellung inzwischen geändert' using errcode='40001'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if p_enabled and v_connection.execution_mode='local' and (v_connection.status<>'connected' or v_grant.id is null or v_grant.approved_by<>(select auth.uid())
    or not v_grant.messages_read or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or v_connection.external_account_id is distinct from v_grant.external_account_id) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  if p_enabled and v_connection.execution_mode='cloud' and not public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,(select auth.uid())) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  insert into public.marketplace_favorite_message_settings(workspace_id,connection_id,enabled,config,version,activated_at,external_account_id,grant_generation,execution_mode,approved_by,cloud_authorization_version)
    values(p_workspace_id,p_connection_id,p_enabled,p_config,1,case when p_enabled then clock_timestamp() end,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,v_connection.execution_mode,(select auth.uid()),case when v_connection.execution_mode='cloud' then v_permission.authorization_version end)
    on conflict(workspace_id,connection_id) do update set enabled=excluded.enabled,config=excluded.config,version=public.marketplace_favorite_message_settings.version+1,
      activated_at=case when excluded.enabled and (not public.marketplace_favorite_message_settings.enabled or public.marketplace_favorite_message_settings.execution_mode is distinct from excluded.execution_mode or public.marketplace_favorite_message_settings.cloud_authorization_version is distinct from excluded.cloud_authorization_version or public.marketplace_favorite_message_settings.grant_generation is distinct from excluded.grant_generation or public.marketplace_favorite_message_settings.external_account_id is distinct from excluded.external_account_id) then clock_timestamp() else public.marketplace_favorite_message_settings.activated_at end,
      external_account_id=excluded.external_account_id,grant_generation=excluded.grant_generation,execution_mode=excluded.execution_mode,approved_by=excluded.approved_by,cloud_authorization_version=excluded.cloud_authorization_version;
  -- Neue Regeln ändern keinen bereits begonnenen Versuch. Noch wartende Texte werden verworfen.
  update public.marketplace_favorite_message_events set state='cancelled',error_code='settings_changed',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','claimed');
  update public.marketplace_favorite_message_events set offer_state='skipped',offer_error_code='configuration_changed',lease_expires_at=null,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and offer_state in ('pending','claimed');
  return public.marketplace_read_favorite_messages(p_workspace_id,p_connection_id);
end;
$$;

create or replace function public.marketplace_local_favorites_state(p_workspace_id uuid,p_connection_id uuid,p_token_hash text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_settings public.marketplace_favorite_message_settings;
begin
  -- Der normale Lesepfad bestätigt auch eine deaktivierte Automatik, ohne Schreibrechte auszudehnen.
  perform public.marketplace_local_inbox_state(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  return jsonb_build_object('ok',true,'externalAccountId',v_grant.external_account_id,'expiresAt',v_grant.expires_at,
    'notificationReadEnabled',public.marketplace_native_favorites_read_enabled(p_workspace_id,p_connection_id),
    -- Wartende Aufträge aus dem Chat-Entwurf wecken den vorhandenen Versandlauf auch bei ausgeschalteter Automatik.
    'enabled',(coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and v_settings.external_account_id=v_grant.external_account_id and v_settings.grant_generation=v_grant.grant_generation)
      or (exists(select 1 from public.marketplace_favorite_message_events e where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
        and e.origin='manual' and e.execution_mode='local' and e.external_account_id=v_grant.external_account_id and e.grant_generation=v_grant.grant_generation
        and (e.state in ('queued','claimed') or (e.state='sent' and e.offer_state in ('pending','claimed'))))));
end;
$$;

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

CREATE OR REPLACE FUNCTION public.marketplace_read_vinted_automation (
  p_workspace_id    uuid,
  p_automation      text,
  p_include_history boolean DEFAULT true
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_enabled boolean;
  v_config jsonb;
  v_active boolean;
  v_legacy_connections jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
  v_last_checked_at timestamptz;
begin
  if not public.team_can_sell(p_workspace_id)
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid())))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kein Zugriff auf die Vinted-Automatisierungen' using errcode = '42501';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;

  if p_automation = 'favorite_messages' then
    if v_rule.id is null then
      select settings.enabled, settings.config into v_enabled, v_config
        from public.marketplace_favorite_message_settings settings
        where settings.workspace_id = p_workspace_id
        order by settings.enabled desc, settings.activated_at desc nulls last, settings.id desc limit 1;
      select coalesce(jsonb_agg(settings.connection_id), '[]'::jsonb) into v_legacy_connections
        from public.marketplace_favorite_message_settings settings
        join public.marketplace_connections connection on (connection.workspace_id, connection.id, connection.external_account_id)
          = (settings.workspace_id, settings.connection_id, settings.external_account_id)
        where settings.workspace_id = p_workspace_id and settings.enabled;
    end if;
    if p_include_history then
      select max(settings.last_checked_at), coalesce(bool_or(settings.enabled and (
        public.marketplace_cloud_favorite_settings_valid(settings.workspace_id, settings.connection_id)
        or (settings.execution_mode = 'local' and exists (
          select 1 from public.marketplace_local_extension_grants grant_row
          join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (grant_row.workspace_id, grant_row.connection_id)
          where (grant_row.workspace_id, grant_row.connection_id, grant_row.external_account_id, grant_row.grant_generation)
            = (settings.workspace_id, settings.connection_id, settings.external_account_id, settings.grant_generation)
            and connection.external_account_id = grant_row.external_account_id and connection.status = 'connected'
            and connection.execution_mode = 'local' and grant_row.messages_read
            and grant_row.revoked_at is null and grant_row.expires_at > clock_timestamp()
        )))), false) into v_last_checked_at, v_active
        from public.marketplace_favorite_message_settings settings where settings.workspace_id = p_workspace_id;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', event.id, 'title', event.title, 'accountName', connection.display_name, 'eventAt', event.event_at,
        'state', case when event.state = 'sending' and event.lease_expires_at <= now() then 'outcome_unknown' else event.state end,
        'text', event.message_text, 'errorCode', event.error_code,
        'offerState', case when event.offer_state = 'sending' and event.lease_expires_at <= now() then 'outcome_unknown' else event.offer_state end,
        'offerPriceCents', event.offer_price_cents, 'offerErrorCode', event.offer_error_code
      ) order by event.event_at desc, event.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_favorite_message_events where workspace_id = p_workspace_id and origin = 'automation' order by event_at desc, id desc limit 30) event
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (event.workspace_id, event.connection_id);
    end if;
  elsif p_automation = 'negotiation' then
    if v_rule.id is null then
      select settings.enabled, settings.config into v_enabled, v_config
        from public.marketplace_negotiation_settings settings where settings.workspace_id = p_workspace_id
        order by (settings.enabled or (settings.config->>'purchaseEnabled')::boolean) desc,
          settings.updated_at desc, settings.connection_id limit 1;
    end if;
    if p_include_history then
      select exists(select 1 from public.marketplace_negotiation_settings settings
        where settings.workspace_id = p_workspace_id and (settings.enabled or (settings.config->>'purchaseEnabled')::boolean)
        and public.marketplace_negotiation_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
          settings.execution_mode, settings.external_account_id, settings.grant_generation, settings.cloud_authorization_version)) into v_active;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', job.id, 'action', job.action, 'accountName', connection.display_name, 'createdAt', job.created_at, 'errorCode', job.error_code,
        'state', case when job.state = 'sending' and job.lease_expires_at <= now() then 'outcome_unknown' else job.state end
      ) order by job.created_at desc, job.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_negotiation_jobs where workspace_id = p_workspace_id order by created_at desc, id desc limit 50) job
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (job.workspace_id, job.connection_id);
    end if;
  else
    raise exception 'Unbekannte Vinted-Automatisierung' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'ok', true, 'workspaceId', p_workspace_id, 'version', coalesce(v_rule.version, 0),
    'enabled', coalesce(v_rule.enabled, v_enabled, false), 'active', coalesce(v_active, false),
    'config', coalesce(v_rule.config, v_config, case when p_automation = 'negotiation' then public.marketplace_negotiation_default_config() end),
    'legacy', v_rule.id is null and v_config is not null, 'legacyEnabledConnectionIds', v_legacy_connections,
    'lastCheckedAt', v_last_checked_at, 'events', v_events
  );
end;
$function$;
