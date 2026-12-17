-- Zweck: Chat-Entwurf zu Vinted-Favoriten. Ein manueller Favoritenauftrag (erste Nachricht, optional Angebot)
-- läuft über den vorhandenen Favoritenversand, folgt aber der Nachrichtenfreigabe der anfragenden Person statt der Automatik.
-- Betroffen: marketplace_favorite_message_events (neue Spalten origin, requested_by, request_id, grant_generation),
-- lokale und Cloud-Favoritenaufträge, Cloud-Warteschlange, Automatik-Verlauf und Automatik-Kennzeichnung im Chat.
-- Neue Funktionen: marketplace_read_favorite_chat_draft, marketplace_start_favorite_chat.

alter table public.marketplace_favorite_message_events
  add column origin text not null default 'automation' check (origin in ('automation','manual')),
  add column requested_by uuid references auth.users(id) on delete cascade,
  add column request_id uuid,
  add column grant_generation bigint,
  add constraint marketplace_favorite_message_events_manual_request_check check ((origin='manual')=(requested_by is not null and request_id is not null));
create index marketplace_favorite_message_events_requested_by on public.marketplace_favorite_message_events(requested_by) where requested_by is not null;

create or replace function public.marketplace_local_favorite_event_authorized(p_event public.marketplace_favorite_message_events,p_settings public.marketplace_favorite_message_settings,p_grant public.marketplace_local_extension_grants)
returns boolean language sql stable security invoker set search_path='' as $$
  select case p_event.origin
    when 'manual' then coalesce(p_event.requested_by=p_grant.approved_by and p_event.grant_generation=p_grant.grant_generation and p_event.external_account_id=p_grant.external_account_id
      and p_grant.messages_send and p_grant.revoked_at is null and p_grant.expires_at>clock_timestamp(),false)
    else coalesce(p_settings.execution_mode='local' and p_settings.enabled and p_settings.version=p_event.setting_version
      and p_settings.grant_generation=p_grant.grant_generation and p_settings.external_account_id=p_grant.external_account_id,false) end;
$$;
revoke all on function public.marketplace_local_favorite_event_authorized(public.marketplace_favorite_message_events,public.marketplace_favorite_message_settings,public.marketplace_local_extension_grants) from public,anon,authenticated;
grant execute on function public.marketplace_local_favorite_event_authorized(public.marketplace_favorite_message_events,public.marketplace_favorite_message_settings,public.marketplace_local_extension_grants) to service_role;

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
    'enabled',(coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and v_grant.messages_send and v_settings.external_account_id=v_grant.external_account_id and v_settings.grant_generation=v_grant.grant_generation)
      or (v_grant.messages_send and exists(select 1 from public.marketplace_favorite_message_events e where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
        and e.origin='manual' and e.execution_mode='local' and e.external_account_id=v_grant.external_account_id and e.grant_generation=v_grant.grant_generation
        and (e.state in ('queued','claimed') or (e.state='sent' and e.offer_state in ('pending','claimed'))))));
end;
$$;
revoke all on function public.marketplace_local_favorites_state(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_local_favorites_state(uuid,uuid,text) to service_role;

create or replace function public.marketplace_import_local_favorites(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_events jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_settings public.marketplace_favorite_message_settings;
begin
  v_grant:=public.marketplace_local_message_authorized(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  perform public.marketplace_record_native_favorite_notifications(p_workspace_id,p_connection_id,v_grant.external_account_id,p_events);
  -- Ein wartender Chat-Entwurf weckt diesen Lauf auch ohne Automatik; die Glockenbelege bleiben dabei erhalten.
  if v_settings.execution_mode is distinct from 'local' or not coalesce(v_settings.enabled,false) or v_settings.grant_generation is distinct from v_grant.grant_generation or v_settings.external_account_id is distinct from v_grant.external_account_id then return jsonb_build_object('ok',true,'skipped',true); end if;
  return public.marketplace_record_favorite_events(p_workspace_id,p_connection_id,v_grant.external_account_id,'local',p_events);
end;
$$;
revoke all on function public.marketplace_import_local_favorites(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.marketplace_import_local_favorites(uuid,uuid,text,jsonb) to service_role;

create or replace function public.marketplace_local_favorite_claim(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_offer_supported boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_settings public.marketplace_favorite_message_settings; v_event public.marketplace_favorite_message_events; v_publication public.marketplace_account_entries; v_message record; v_automation boolean;
begin
  v_grant:=public.marketplace_local_message_authorized(p_workspace_id,p_connection_id,p_token_hash);
  -- Betreiber-Not-Aus: keine neuen Aufträge, solange Vinted abgeschaltet ist.
  if not public.platform_feature_enabled('vinted') then return jsonb_build_object('ok',true,'command',null); end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  v_automation:=coalesce(v_settings.execution_mode='local' and v_settings.enabled and v_settings.grant_generation=v_grant.grant_generation and v_settings.external_account_id=v_grant.external_account_id,false);
  -- Manuelle Aufträge gelten nur für dieselbe Freigabe derselben Person; eine neue Freigabe verwirft nicht begonnene.
  update public.marketplace_favorite_message_events set state=case when state in ('queued','claimed') then 'cancelled' else state end,
    offer_state=case when offer_state in ('pending','claimed') then 'skipped' else offer_state end,
    error_code=case when state in ('queued','claimed') then 'authorization_expired' else error_code end,
    offer_error_code=case when offer_state in ('pending','claimed') then 'configuration_changed' else offer_error_code end,claim_token=null,lease_expires_at=null,updated_at=clock_timestamp()
    where origin='manual' and execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id
      and (state in ('queued','claimed') or (state='sent' and offer_state in ('pending','claimed')))
      and (grant_generation is distinct from v_grant.grant_generation or requested_by<>v_grant.approved_by or external_account_id<>v_grant.external_account_id);
  update public.marketplace_favorite_message_events set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp() where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and state='sending' and lease_expires_at<=clock_timestamp();
  update public.marketplace_favorite_message_events set state='queued',claim_token=null,lease_expires_at=null where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and state='claimed' and lease_expires_at<=clock_timestamp();
  update public.marketplace_favorite_message_events set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and state='sent' and offer_state='sending' and lease_expires_at<=clock_timestamp();
  update public.marketplace_favorite_message_events set offer_state='pending',claim_token=null,lease_expires_at=null,updated_at=clock_timestamp()
    where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and state='sent' and offer_state='claimed' and lease_expires_at<=clock_timestamp();
  -- Aufträge aus dem Chat-Entwurf zuerst: Dort wartet eine Person auf das Ergebnis.
  select * into v_event from public.marketplace_favorite_message_events where origin='manual' and execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id
    and requested_by=v_grant.approved_by and grant_generation=v_grant.grant_generation and external_account_id=v_grant.external_account_id
    and ((state='sent' and offer_state='pending' and coalesce(p_offer_supported,false)) or (state='queued' and (coalesce(p_offer_supported,false) or offer_config is null)))
    order by case when state='sent' then 0 else 1 end,queue_order,id limit 1 for update skip locked;
  if found then
    if v_event.state='sent' then
      update public.marketplace_favorite_message_events set offer_state='claimed',claim_token=gen_random_uuid(),lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_event.id returning * into v_event;
      return jsonb_build_object('ok',true,'command',jsonb_build_object('id',v_event.id,'claimToken',v_event.claim_token,'actorId',v_event.actor_id,'itemId',v_event.item_id,'text',v_event.message_text,
        'offer',v_event.offer_config,'stage','offer','conversationId',v_event.external_conversation_id,'transactionId',v_event.external_transaction_id,'externalMessageId',v_event.external_message_id));
    end if;
    select * into v_publication from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='publication' and external_id=v_event.item_id;
    if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb
      or exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='conversation' and body->>'partnerId'=v_event.actor_id) then
      update public.marketplace_favorite_message_events set state='skipped',error_code='existing_conversation_or_inactive_item',updated_at=clock_timestamp() where id=v_event.id;
      return jsonb_build_object('ok',true,'command',null);
    end if;
    update public.marketplace_favorite_message_events set state='claimed',claim_token=gen_random_uuid(),lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_event.id returning * into v_event;
    return jsonb_build_object('ok',true,'command',jsonb_build_object('id',v_event.id,'claimToken',v_event.claim_token,'actorId',v_event.actor_id,'itemId',v_event.item_id,'text',v_event.message_text,'offer',v_event.offer_config,'stage','message'));
  end if;
  if not v_automation then return jsonb_build_object('ok',true,'command',null); end if;
  if coalesce(p_offer_supported,false) then
    select * into v_event from public.marketplace_favorite_message_events where origin='automation' and execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id
      and state='sent' and offer_state='pending' and setting_version=v_settings.version order by event_at,id limit 1 for update skip locked;
    if found then
      -- Der bestätigte Text wird bei Wiederaufnahme nie erneut verschickt; sein eigenes Gespräch ist kein Ausschlussgrund.
      update public.marketplace_favorite_message_events set offer_state='claimed',claim_token=gen_random_uuid(),lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_event.id returning * into v_event;
      return jsonb_build_object('ok',true,'command',jsonb_build_object('id',v_event.id,'claimToken',v_event.claim_token,'actorId',v_event.actor_id,'itemId',v_event.item_id,'text',v_event.message_text,
        'offer',v_event.offer_config,'stage','offer','conversationId',v_event.external_conversation_id,'transactionId',v_event.external_transaction_id,'externalMessageId',v_event.external_message_id));
    end if;
  end if;
  select * into v_event from public.marketplace_favorite_message_events where origin='automation' and execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and state='queued' and setting_version=v_settings.version
    and (coalesce(p_offer_supported,false) or v_settings.config->'offer' is null or v_settings.config->'offer'='null'::jsonb)
    and event_at+make_interval(mins=>(v_settings.config->>'delayMinutes')::integer)<=clock_timestamp() order by event_at,id limit 1 for update skip locked;
  if not found then return jsonb_build_object('ok',true,'command',null); end if;
  select * into v_publication from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='publication' and external_id=v_event.item_id;
  if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb
    or exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='conversation' and body->>'partnerId'=v_event.actor_id) then
    update public.marketplace_favorite_message_events set state='skipped',error_code='existing_conversation_or_inactive_item',updated_at=clock_timestamp() where id=v_event.id;
    return jsonb_build_object('ok',true,'command',null);
  end if;
  select * into v_message from public.marketplace_prepare_favorite_message(v_event, v_settings.config, v_publication.body, clock_timestamp());
  if v_message.error_code is not null then
    update public.marketplace_favorite_message_events set state=case when v_message.error_code='invalid_template' then 'failed' else 'skipped' end,error_code=v_message.error_code,
      message_text=null,offer_config=null,message_offer_base_price_cents=null,updated_at=clock_timestamp() where id=v_event.id;
    return jsonb_build_object('ok',true,'command',null);
  end if;
  update public.marketplace_favorite_message_events set state='claimed',message_text=v_message.message_text,offer_config=v_message.offer_config,
    message_offer_base_price_cents=v_message.message_offer_base_price_cents,claim_token=gen_random_uuid(),lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_event.id returning * into v_event;
  return jsonb_build_object('ok',true,'command',jsonb_build_object('id',v_event.id,'claimToken',v_event.claim_token,'actorId',v_event.actor_id,'itemId',v_event.item_id,'text',v_event.message_text,'offer',v_event.offer_config,'stage','message'));
end;
$$;
revoke all on function public.marketplace_local_favorite_claim(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_local_favorite_claim(uuid,uuid,text,boolean) to service_role;

create or replace function public.marketplace_local_favorite_start(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_event_id uuid,p_claim_token uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_event public.marketplace_favorite_message_events; v_settings public.marketplace_favorite_message_settings;
begin
  v_grant:=public.marketplace_local_message_authorized(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_event from public.marketplace_favorite_message_events where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_event_id and claim_token=p_claim_token for update;
  if not found or v_event.state<>'claimed' or v_event.lease_expires_at<=clock_timestamp()
    or not public.marketplace_local_favorite_event_authorized(v_event,v_settings,v_grant) then raise exception 'Favoritenfreigabe ungültig' using errcode='42501'; end if;
  update public.marketplace_favorite_message_events set state='sending',lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_event.id;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.marketplace_local_favorite_start(uuid,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_local_favorite_start(uuid,uuid,text,uuid,uuid) to service_role;

create or replace function public.marketplace_local_favorite_message_sent(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_event_id uuid,p_claim_token uuid,p_external_message_id text,p_conversation_id text,p_transaction_id text default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_event public.marketplace_favorite_message_events; v_settings public.marketplace_favorite_message_settings; v_grant public.marketplace_local_extension_grants; v_offer_state text; v_offer_error text;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_event from public.marketplace_favorite_message_events where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_event_id and claim_token=p_claim_token for update;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if v_event.id is null or v_grant.id is null or p_token_hash is distinct from v_grant.token_hash then raise exception 'Favoritenclaim ungültig' using errcode='42501'; end if;
  if p_external_message_id is null or p_external_message_id !~ '^[1-9][0-9]{0,31}$' or p_conversation_id is null or p_conversation_id !~ '^[1-9][0-9]{0,31}$'
    or (p_transaction_id is not null and p_transaction_id !~ '^[1-9][0-9]{0,31}$') then raise exception 'Ungültiger Nachrichtenbeleg' using errcode='22023'; end if;
  if v_event.state='sent' then
    if v_event.external_message_id is not distinct from p_external_message_id and v_event.external_conversation_id is not distinct from p_conversation_id
      and v_event.external_transaction_id is not distinct from p_transaction_id then return jsonb_build_object('ok',true); end if;
    raise exception 'Ergebnis bereits erfasst' using errcode='23505';
  end if;
  if v_event.state not in ('sending','outcome_unknown') then raise exception 'Versand nicht gestartet' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  v_offer_state:='not_requested';
  if v_event.offer_config is not null then
    if not public.marketplace_local_favorite_event_authorized(v_event,v_settings,v_grant) then v_offer_state:='skipped'; v_offer_error:='configuration_changed';
    elsif p_transaction_id is null then v_offer_state:='skipped'; v_offer_error:='missing_transaction';
    else v_offer_state:='pending'; end if;
  end if;
  update public.marketplace_favorite_message_events set state='sent',external_message_id=p_external_message_id,external_conversation_id=p_conversation_id,external_transaction_id=p_transaction_id,error_code=null,
    offer_state=v_offer_state,offer_error_code=v_offer_error,lease_expires_at=case when v_offer_state='pending' then least(v_grant.expires_at,clock_timestamp()+interval '90 seconds') end,updated_at=clock_timestamp() where id=v_event.id;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.marketplace_local_favorite_message_sent(uuid,uuid,text,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.marketplace_local_favorite_message_sent(uuid,uuid,text,uuid,uuid,text,text,text) to service_role;

create or replace function public.marketplace_local_favorite_offer_start(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_event_id uuid,p_claim_token uuid,p_original_price_cents bigint,p_offer_price_cents bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_event public.marketplace_favorite_message_events; v_settings public.marketplace_favorite_message_settings; v_expected_price numeric;
begin
  v_grant:=public.marketplace_local_message_authorized(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_event from public.marketplace_favorite_message_events where execution_mode='local' and workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_event_id and claim_token=p_claim_token for update;
  if not found or v_event.state<>'sent' or v_event.external_message_id is null or v_event.external_conversation_id is null or v_event.external_transaction_id is null
    or v_event.offer_state not in ('pending','claimed') or v_event.offer_config is null or v_event.lease_expires_at is null or v_event.lease_expires_at<=clock_timestamp()
    or not public.marketplace_local_favorite_event_authorized(v_event,v_settings,v_grant) then raise exception 'Angebotsfreigabe ungültig' using errcode='42501'; end if;
  perform public.marketplace_validate_favorite_offer_price(v_event.offer_config,p_original_price_cents,p_offer_price_cents);
  if v_event.message_offer_base_price_cents is not null and p_original_price_cents<>v_event.message_offer_base_price_cents then
    update public.marketplace_favorite_message_events set offer_state='skipped',offer_error_code='price_changed',lease_expires_at=null,updated_at=clock_timestamp() where id=v_event.id;
    return jsonb_build_object('ok',false);
  end if;
  update public.marketplace_favorite_message_events set offer_state='sending',offer_price_cents=p_offer_price_cents,lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_event.id;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.marketplace_local_favorite_offer_start(uuid,uuid,text,uuid,uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_local_favorite_offer_start(uuid,uuid,text,uuid,uuid,bigint,bigint) to service_role;

create or replace function public.marketplace_cloud_favorite_event_authorized(p_event public.marketplace_favorite_message_events)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_event.execution_mode is distinct from 'cloud' then return false; end if;
  if p_event.origin='manual' then
    return p_event.cloud_authorization_version is not null
      and public.marketplace_cloud_message_permission_valid(p_event.workspace_id,p_event.connection_id,p_event.requested_by,p_event.cloud_authorization_version)
      and p_event.external_account_id=(select external_account_id from public.marketplace_connections where workspace_id=p_event.workspace_id and id=p_event.connection_id);
  end if;
  return exists(select 1 from public.marketplace_favorite_message_settings settings where settings.workspace_id=p_event.workspace_id and settings.connection_id=p_event.connection_id
      and settings.execution_mode='cloud' and settings.enabled and settings.version=p_event.setting_version and settings.external_account_id=p_event.external_account_id
      and settings.cloud_authorization_version=p_event.cloud_authorization_version)
    and public.marketplace_cloud_favorite_settings_valid(p_event.workspace_id,p_event.connection_id);
end;
$$;
revoke all on function public.marketplace_cloud_favorite_event_authorized(public.marketplace_favorite_message_events) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_favorite_event_authorized(public.marketplace_favorite_message_events) to service_role;

create or replace function public.marketplace_cloud_favorite_event_user(p_event public.marketplace_favorite_message_events)
returns uuid language sql stable security invoker set search_path='' as $$
  select case when p_event.origin='manual' then p_event.requested_by
    else (select approved_by from public.marketplace_favorite_message_settings where workspace_id=p_event.workspace_id and connection_id=p_event.connection_id) end;
$$;
revoke all on function public.marketplace_cloud_favorite_event_user(public.marketplace_favorite_message_events) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_favorite_event_user(public.marketplace_favorite_message_events) to service_role;

create or replace function public.marketplace_cloud_favorite_claim(p_worker_id uuid,p_worker_epoch bigint,p_runner_id uuid,p_target_id uuid default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_event public.marketplace_favorite_message_events; v_settings public.marketplace_favorite_message_settings; v_permission public.marketplace_cloud_message_permissions; v_session public.marketplace_browser_sessions; v_publication public.marketplace_account_entries; v_phase text; v_message_text text; v_offer_config jsonb; v_error_code text; v_message_offer_base_price_cents bigint; v_next jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if p_runner_id is null then raise exception 'Auftragskennung fehlt' using errcode='22023'; end if;
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  update public.marketplace_favorite_message_events set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=cloud_browser_session_id and state='closed'));
  -- Erst ein bestätigter physischer Stopp gibt einen nicht begonnenen Versuch wieder frei.
  update public.marketplace_favorite_message_events set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,cloud_phase=null
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=cloud_browser_session_id and state='closed');
  update public.marketplace_favorite_message_events event set state=case when state in ('queued','claimed') then 'cancelled' else state end,offer_state=case when offer_state in ('pending','claimed') then 'skipped' else offer_state end,error_code=case when state in ('queued','claimed') then 'authorization_expired' else error_code end,offer_error_code=case when offer_state in ('pending','claimed') then 'configuration_changed' else offer_error_code end
    where event.execution_mode='cloud' and event.origin='automation' and not public.marketplace_cloud_favorite_settings_valid(event.workspace_id,event.connection_id);
  update public.marketplace_favorite_message_events event set state=case when state in ('queued','claimed') then 'cancelled' else state end,offer_state=case when offer_state in ('pending','claimed') then 'skipped' else offer_state end,error_code=case when state in ('queued','claimed') then 'authorization_expired' else error_code end,offer_error_code=case when offer_state in ('pending','claimed') then 'configuration_changed' else offer_error_code end
    where event.execution_mode='cloud' and event.origin='manual' and (event.state in ('queued','claimed') or event.offer_state in ('pending','claimed'))
      and not public.marketplace_cloud_favorite_event_authorized(event);
  if p_target_id is null then
    v_next:=public.marketplace_browser_next_work();
    if v_next is null or v_next->>'kind' not in ('favorite_message','favorite_offer') then return null; end if;
    p_target_id:=(v_next->>'jobId')::uuid;
  end if;
  if not public.marketplace_browser_job_eligible('favorite_message',p_target_id::text) and not public.marketplace_browser_job_eligible('favorite_offer',p_target_id::text) then return null; end if;
  select event.* into v_event from public.marketplace_favorite_message_events event
    left join public.marketplace_favorite_message_settings settings using(workspace_id,connection_id)
    left join public.marketplace_sync_schedules schedule using(workspace_id,connection_id)
    where event.id=p_target_id and public.marketplace_browser_slot_status(event.workspace_id,event.connection_id) is null
      and event.execution_mode='cloud'
      and public.marketplace_cloud_write_available(event.workspace_id,event.connection_id)
      and public.marketplace_cloud_favorite_event_authorized(event)
      and (event.origin='manual' or (schedule.enabled and schedule.paused_reason is null and (schedule.retry_after is null or schedule.retry_after<=clock_timestamp())))
      and ((event.state='sent' and event.offer_state='pending') or (event.state='queued'
        and (event.origin='manual' or event.event_at+make_interval(mins=>(settings.config->>'delayMinutes')::integer)<=clock_timestamp())))
    order by case when event.offer_state='pending' then 0 else 1 end,event.event_at,event.id limit 1 for update of event skip locked;
  if not found then return null; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=v_event.workspace_id and connection_id=v_event.connection_id for update;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=v_event.workspace_id and connection_id=v_event.connection_id for update;
  v_phase:=case when v_event.state='sent' then 'offer' else 'message' end;
  if v_phase='message' and v_event.origin='manual' then
    -- Text und Angebot hat die Person im Chat-Entwurf festgelegt; nur Artikel und Gesprächslage werden erneut geprüft.
    select * into v_publication from public.marketplace_account_entries where workspace_id=v_event.workspace_id and connection_id=v_event.connection_id and kind='publication' and external_id=v_event.item_id;
    if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb
      or exists(select 1 from public.marketplace_account_entries where workspace_id=v_event.workspace_id and connection_id=v_event.connection_id and kind='conversation' and body->>'partnerId'=v_event.actor_id) then
      update public.marketplace_favorite_message_events set state='skipped',error_code='existing_conversation_or_inactive_item',updated_at=clock_timestamp() where id=v_event.id;
      return null;
    end if;
    v_message_text:=v_event.message_text; v_offer_config:=v_event.offer_config; v_message_offer_base_price_cents:=v_event.message_offer_base_price_cents;
  elsif v_phase='message' then
    select * into v_publication from public.marketplace_account_entries where workspace_id=v_event.workspace_id and connection_id=v_event.connection_id and kind='publication' and external_id=v_event.item_id;
    if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb
      or exists(select 1 from public.marketplace_account_entries where workspace_id=v_event.workspace_id and connection_id=v_event.connection_id and kind='conversation' and body->>'partnerId'=v_event.actor_id) then
      update public.marketplace_favorite_message_events set state='skipped',error_code='existing_conversation_or_inactive_item',updated_at=clock_timestamp() where id=v_event.id;
      return null;
    end if;
    select message_text, offer_config, error_code, message_offer_base_price_cents into v_message_text, v_offer_config, v_error_code, v_message_offer_base_price_cents
      from public.marketplace_prepare_favorite_message(v_event, v_settings.config, v_publication.body, clock_timestamp());
    if v_error_code is not null then
      update public.marketplace_favorite_message_events set state=case when v_error_code='invalid_template' then 'failed' else 'skipped' end,error_code=v_error_code,
        message_text=null,offer_config=null,message_offer_base_price_cents=null,updated_at=clock_timestamp() where id=v_event.id;
      return null;
    end if;
  end if;
  insert into public.marketplace_browser_sessions(workspace_id,connection_id,started_by,provider_profile_id,expires_at,worker_id,worker_epoch,heartbeat_at,absolute_expires_at)
    values(v_event.workspace_id,v_event.connection_id,public.marketplace_cloud_favorite_event_user(v_event),v_permission.provider_profile_id,clock_timestamp()+interval '90 seconds',p_worker_id,p_worker_epoch,clock_timestamp(),clock_timestamp()+interval '10 minutes') returning * into v_session;
  update public.marketplace_favorite_message_events set state=case when v_phase='message' then 'claimed' else state end,offer_state=case when v_phase='offer' then 'claimed' else offer_state end,
    message_text=case when v_phase='message' then v_message_text else message_text end,offer_config=case when v_phase='message' then v_offer_config else offer_config end,
    message_offer_base_price_cents=case when v_phase='message' then v_message_offer_base_price_cents else message_offer_base_price_cents end,
    claim_token=gen_random_uuid(),lease_expires_at=v_session.expires_at,cloud_browser_session_id=v_session.public_id,cloud_worker_id=p_worker_id,cloud_worker_epoch=p_worker_epoch,cloud_runner_id=p_runner_id,cloud_phase=v_phase,updated_at=clock_timestamp()
    where id=v_event.id returning * into v_event;
  return jsonb_build_object('eventId',v_event.id,'claimToken',v_event.claim_token,'workspaceId',v_event.workspace_id,'connectionId',v_event.connection_id,'userId',public.marketplace_cloud_favorite_event_user(v_event),
    'workerId',p_worker_id,'workerEpoch',p_worker_epoch,'runnerId',p_runner_id,'authorizationVersion',v_event.cloud_authorization_version,'settingsVersion',greatest(v_event.setting_version,1),'externalAccountId',v_event.external_account_id,
    'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at,'phase',v_phase,
    'command',jsonb_build_object('recipientId',v_event.actor_id,'itemId',v_event.item_id,'text',v_event.message_text,'offer',v_event.offer_config,'conversationId',v_event.external_conversation_id,'transactionId',v_event.external_transaction_id,'externalMessageId',v_event.external_message_id));
end;
$$;
revoke all on function public.marketplace_cloud_favorite_claim(uuid,bigint,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_favorite_claim(uuid,bigint,uuid,uuid) to service_role;

create or replace function public.marketplace_cloud_favorite_check(p_workspace_id uuid,p_connection_id uuid,p_event_id uuid,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_phase text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_event public.marketplace_favorite_message_events; v_settings public.marketplace_favorite_message_settings; v_session public.marketplace_browser_sessions; v_inactive jsonb:='{"active":false,"sessionId":null,"expiresAt":null,"absoluteExpiresAt":null}';
begin
  perform pg_advisory_xact_lock(91731,1);
  perform 1 from public.marketplace_worker_runtime where id=1 and worker_id=p_worker_id and worker_epoch=p_worker_epoch and expires_at>clock_timestamp() for update;
  if not found then return v_inactive; end if;
  select * into v_event from public.marketplace_favorite_message_events where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_event_id and execution_mode='cloud'
    and claim_token=p_claim_token and cloud_worker_id=p_worker_id and cloud_worker_epoch=p_worker_epoch and cloud_phase=p_phase and lease_expires_at>clock_timestamp()
    and ((p_phase='message' and state in ('claimed','sending')) or (p_phase='offer' and state='sent' and offer_state in ('claimed','sending'))) for update;
  if not found or not public.marketplace_cloud_favorite_event_authorized(v_event)
    or not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then return v_inactive; end if;
  if v_event.origin='automation' and not exists(select 1 from public.marketplace_sync_schedules where workspace_id=p_workspace_id and connection_id=p_connection_id and enabled and paused_reason is null and (retry_after is null or retry_after<=clock_timestamp())) then return v_inactive; end if;
  select * into v_session from public.marketplace_browser_sessions where public_id=v_event.cloud_browser_session_id and workspace_id=p_workspace_id and connection_id=p_connection_id
    and started_by=public.marketplace_cloud_favorite_event_user(v_event) and worker_id=p_worker_id and worker_epoch=p_worker_epoch and state='active' and expires_at>clock_timestamp() and absolute_expires_at>clock_timestamp()
    and provider_profile_id=(select provider_profile_id from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id) for update;
  if not found then return v_inactive; end if;
  update public.marketplace_browser_sessions set heartbeat_at=clock_timestamp(),expires_at=least(clock_timestamp()+interval '90 seconds',absolute_expires_at) where id=v_session.id returning * into v_session;
  update public.marketplace_favorite_message_events set lease_expires_at=v_session.expires_at where id=v_event.id;
  return jsonb_build_object('active',true,'sessionId',v_session.public_id,'expiresAt',v_session.expires_at,'absoluteExpiresAt',v_session.absolute_expires_at);
end;
$$;
revoke all on function public.marketplace_cloud_favorite_check(uuid,uuid,uuid,uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_favorite_check(uuid,uuid,uuid,uuid,uuid,bigint,text) to service_role;

create or replace function public.marketplace_cloud_favorite_finish(p_workspace_id uuid,p_connection_id uuid,p_event_id uuid,p_claim_token uuid,p_worker_id uuid,p_worker_epoch bigint,p_phase text,p_outcome text,p_external_id text default null,p_error_code text default null,p_conversation_id text default null,p_transaction_id text default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_event public.marketplace_favorite_message_events; v_state text; v_saved_id text; v_offer_state text:='not_requested'; v_offer_error text;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_event from public.marketplace_favorite_message_events where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_event_id and execution_mode='cloud'
    and claim_token=p_claim_token and cloud_worker_id=p_worker_id and cloud_worker_epoch=p_worker_epoch and cloud_phase=p_phase for update;
  if not found then raise exception 'Favoritenclaim ungültig' using errcode='42501'; end if;
  if p_outcome is null or p_outcome not in ('sent','failed','outcome_unknown','skipped') or (p_outcome='sent' and (p_external_id is null or p_external_id !~ '^[1-9][0-9]{0,31}$'))
    or (p_outcome<>'sent' and p_external_id is not null) or (p_error_code is not null and p_error_code !~ '^[a-z_]{1,80}$') then raise exception 'Favoritenergebnis ungültig' using errcode='22023'; end if;
  if p_phase='message' and p_outcome='sent' and (p_conversation_id is null or p_conversation_id !~ '^[1-9][0-9]{0,31}$' or (p_transaction_id is not null and p_transaction_id !~ '^[1-9][0-9]{0,31}$')) then raise exception 'Nachrichtenbeleg ungültig' using errcode='22023'; end if;
  v_state:=case when p_phase='message' then v_event.state else v_event.offer_state end;
  v_saved_id:=case when p_phase='message' then v_event.external_message_id else v_event.external_offer_id end;
  if v_state in ('sent','failed','skipped','outcome_unknown','cancelled') then
    if v_state=p_outcome and v_saved_id is not distinct from p_external_id and (p_phase='offer' or p_outcome<>'sent' or (v_event.external_conversation_id is not distinct from p_conversation_id and v_event.external_transaction_id is not distinct from p_transaction_id)) then return jsonb_build_object('ok',true); end if;
    if v_state in ('cancelled','skipped') and p_outcome in ('failed','skipped') then return jsonb_build_object('ok',true); end if;
    if p_phase='offer' and v_state='skipped' and v_event.offer_error_code='price_changed' and p_outcome='outcome_unknown' and p_error_code='begin_unconfirmed' then return jsonb_build_object('ok',true); end if;
    if not(v_state='outcome_unknown' and p_outcome='sent') then raise exception 'Ergebnis bereits erfasst' using errcode='23505'; end if;
  elsif v_state<>'sending' and not(v_state='claimed' and p_outcome in ('failed','skipped','outcome_unknown')) then raise exception 'Versuch nicht gestartet' using errcode='42501'; end if;
  if p_phase='message' then
    if p_outcome='sent' and v_event.offer_config is not null then
      if not public.marketplace_cloud_favorite_event_authorized(v_event) then v_offer_state:='skipped'; v_offer_error:='configuration_changed';
      elsif p_transaction_id is null then v_offer_state:='skipped'; v_offer_error:='missing_transaction';
      else v_offer_state:='pending'; end if;
    end if;
    update public.marketplace_favorite_message_events set state=p_outcome,external_message_id=p_external_id,external_conversation_id=p_conversation_id,external_transaction_id=p_transaction_id,error_code=p_error_code,offer_state=v_offer_state,offer_error_code=v_offer_error,lease_expires_at=null,updated_at=clock_timestamp() where id=p_event_id;
  else
    if v_event.state<>'sent' then raise exception 'Nachricht nicht bestätigt' using errcode='42501'; end if;
    update public.marketplace_favorite_message_events set offer_state=p_outcome,external_offer_id=p_external_id,offer_error_code=p_error_code,lease_expires_at=null,updated_at=clock_timestamp() where id=p_event_id;
  end if;
  if p_outcome<>'sent' then
    perform public.marketplace_record_cloud_write_failure(p_workspace_id,p_connection_id,
      (select started_by from public.marketplace_browser_sessions where public_id=v_event.cloud_browser_session_id),
      v_event.cloud_authorization_version,v_event.external_account_id,v_event.cloud_browser_session_id,p_error_code);
  end if;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.marketplace_cloud_favorite_finish(uuid,uuid,uuid,uuid,uuid,bigint,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_favorite_finish(uuid,uuid,uuid,uuid,uuid,bigint,text,text,text,text,text,text) to service_role;

create or replace function public.marketplace_cancel_invalid_cloud_favorites()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_cloud_favorite_settings_valid(old.workspace_id,old.connection_id) then
    update public.marketplace_favorite_message_settings set enabled=false,version=version+1 where workspace_id=old.workspace_id and connection_id=old.connection_id and execution_mode='cloud' and enabled;
    update public.marketplace_favorite_message_events set state=case when state in ('queued','claimed') then 'cancelled' else state end,offer_state=case when offer_state in ('pending','claimed') then 'skipped' else offer_state end,error_code=case when state in ('queued','claimed') then 'authorization_expired' else error_code end,offer_error_code=case when offer_state in ('pending','claimed') then 'configuration_changed' else offer_error_code end
      where workspace_id=old.workspace_id and connection_id=old.connection_id and execution_mode='cloud' and origin='automation';
  end if;
  update public.marketplace_favorite_message_events event set state=case when state in ('queued','claimed') then 'cancelled' else state end,offer_state=case when offer_state in ('pending','claimed') then 'skipped' else offer_state end,error_code=case when state in ('queued','claimed') then 'authorization_expired' else error_code end,offer_error_code=case when offer_state in ('pending','claimed') then 'configuration_changed' else offer_error_code end
    where event.workspace_id=old.workspace_id and event.connection_id=old.connection_id and event.execution_mode='cloud' and event.origin='manual'
      and (event.state in ('queued','claimed') or event.offer_state in ('pending','claimed')) and not public.marketplace_cloud_favorite_event_authorized(event);
  return null;
end;
$$;
revoke all on function public.marketplace_cancel_invalid_cloud_favorites() from public,anon,authenticated;

create or replace function public.marketplace_read_favorite_chat_draft(p_workspace_id uuid,p_notification_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_conversation_id uuid; v_can_send boolean; v_available boolean; v_state text; v_offer_state text;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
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
  v_available:=v_publication.body->'isClosed'='false'::jsonb and v_publication.body->'isReserved' is distinct from 'true'::jsonb;
  v_can_send:=v_connection.status='connected' and not v_connection.account_banned and case v_connection.execution_mode
    when 'local' then exists(select 1 from public.marketplace_local_extension_grants grant_row where grant_row.workspace_id=p_workspace_id and grant_row.connection_id=v_connection.id
      and grant_row.approved_by=(select auth.uid()) and grant_row.messages_send and grant_row.revoked_at is null and grant_row.expires_at>clock_timestamp()
      and grant_row.external_account_id=v_connection.external_account_id)
    when 'cloud' then public.marketplace_cloud_message_permission_valid(p_workspace_id,v_connection.id,(select auth.uid()))
    else false end;
  v_state:=case when v_event.state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.state end;
  v_offer_state:=case when v_event.offer_state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.offer_state end;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',v_connection.id,'notificationId',v_native.id,'accountName',v_connection.display_name,
    'itemId',v_native.item_id,'actorId',v_native.actor_id,'favoritedAt',v_native.event_at,'entryId',v_publication.id,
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
$$;
revoke all on function public.marketplace_read_favorite_chat_draft(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_favorite_chat_draft(uuid,uuid) to authenticated;

create or replace function public.marketplace_start_favorite_chat(p_workspace_id uuid,p_notification_id uuid,p_request_id uuid,p_text text,p_offer_price_cents bigint default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=(select auth.uid()); v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_price numeric; v_price_cents bigint; v_offer jsonb; v_setting_version bigint; v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from auth.users where id=v_user and not is_anonymous)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_user) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' for update;
  if not found or v_connection.external_account_id is distinct from v_native.owner_account_id then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  if v_connection.status<>'connected' or v_connection.account_banned then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
    if not found or v_grant.approved_by<>v_user or not v_grant.messages_send or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
      or v_grant.external_account_id is distinct from v_connection.external_account_id then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  elsif v_connection.execution_mode='cloud' then
    if not public.marketplace_cloud_message_permission_valid(p_workspace_id,v_connection.id,v_user) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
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
$$;
revoke all on function public.marketplace_start_favorite_chat(uuid,uuid,uuid,text,bigint) from public,anon;
grant execute on function public.marketplace_start_favorite_chat(uuid,uuid,uuid,text,bigint) to authenticated;

create or replace function public.marketplace_browser_queue_entries()
returns table(kind text,job_id text,workspace_id uuid,connection_id uuid,queue_order bigint,created_at timestamptz,is_user boolean,state text,resource_key text,is_write boolean)
language sql stable security invoker set search_path='' as $$
  select 'account_action'::text,a.public_id::text,a.workspace_id,a.connection_id,a.queue_order,a.created_at,true,a.state,a.resource_key,a.is_write
    from public.marketplace_account_actions a where a.state in ('queued','running','outcome_unknown')
  union all select 'sync',o.id::text,o.workspace_id,o.connection_id,o.queue_order,o.created_at,o.authorization_kind='manual_read',o.state,null,false
    from public.marketplace_operations o where o.state in ('queued','running')
  union all select 'message',m.id::text,m.workspace_id,m.connection_id,m.queue_order,m.created_at,true,
    case when m.state in ('claimed','sending') then 'running' else m.state end,null,true
    from public.marketplace_local_message_outbox m where m.execution_mode='cloud' and m.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'negotiation',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,not j.automated,
    case when j.state in ('claimed','sending') then 'running' else j.state end,
    case when j.action<>'message' then 'offer:'||coalesce(j.source_offer->>'offerId',j.thread_id::text) end,true
    from public.marketplace_negotiation_jobs j where j.execution_mode='cloud' and j.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'listing',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,true,
    case when j.state in ('claimed','writing') then 'running' else j.state end,
    'listing:'||coalesce(j.snapshot->>'relistExternalId',j.external_id,'draft:'||j.draft_id::text),true
    from public.marketplace_listing_jobs j where j.execution_mode='cloud' and j.state in ('queued','paused','claimed','writing','outcome_unknown')
  union all select case when e.state='sent' then 'favorite_offer' else 'favorite_message' end,e.id::text,e.workspace_id,e.connection_id,e.queue_order,e.event_at,e.origin='manual',
    case when e.state='sent' then case when e.offer_state='pending' then 'queued' when e.offer_state in ('claimed','sending') then 'running' else e.offer_state end
      when e.state in ('claimed','sending') then 'running' else e.state end,'favorite:'||e.id::text,true
    from public.marketplace_favorite_message_events e where e.execution_mode='cloud' and (e.state in ('queued','claimed','sending','outcome_unknown') or (e.state='sent' and e.offer_state in ('pending','claimed','sending','outcome_unknown')));
$$;

create or replace function public.marketplace_browser_job_ready(p_kind text,p_job_id text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  case p_kind
  when 'account_action' then return exists(select 1 from public.marketplace_account_actions a where public_id=p_job_id::uuid and state='queued'
    and (a.not_before is null or a.not_before<=clock_timestamp()) and public.marketplace_account_action_authorized(a) and (kind in ('cloud_setup_open','cloud_session_open') or exists(select 1 from public.marketplace_connections c where c.workspace_id=a.workspace_id and c.id=a.connection_id and c.status='connected'))
    and (kind in ('outcome_reconcile','cloud_setup_open','cloud_session_open') or public.marketplace_cloud_write_available(workspace_id,connection_id)));
  when 'sync' then return exists(select 1 from public.marketplace_operations o join public.marketplace_connections c on c.workspace_id=o.workspace_id and c.id=o.connection_id
    left join public.marketplace_sync_schedules s on s.id=o.schedule_id
    where o.id=p_job_id::uuid and o.state='queued' and o.authorization_version=1 and c.execution_mode='cloud' and c.status='connected'
      and public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by) and public.marketplace_cloud_network_valid(o.workspace_id,o.connection_id)
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by)));
  when 'message' then return exists(select 1 from public.marketplace_local_message_outbox m where id=p_job_id::uuid and execution_mode='cloud' and state='queued'
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_cloud_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version));
  when 'negotiation' then return exists(select 1 from public.marketplace_negotiation_jobs j where id=p_job_id::uuid and execution_mode='cloud' and state='queued' and due_at<=clock_timestamp()
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_negotiation_job_valid(j));
  when 'listing' then return exists(select 1 from public.marketplace_listing_jobs j where id=p_job_id::bigint and execution_mode='cloud' and state='queued' and public.marketplace_listing_job_valid(j)
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and ((j.snapshot ? 'relistExternalId' and j.relist_publish_at is null)
      or public.marketplace_listing_job_timing(coalesce(j.relist_publish_at,j.scheduled_at),j.late_policy,clock_timestamp())='due'));
  -- Manuelle Aufträge aus dem Chat-Entwurf warten weder auf die Automatik-Verzögerung noch auf den Abgleichsplan.
  when 'favorite_message','favorite_offer' then return exists(select 1 from public.marketplace_favorite_message_events e left join public.marketplace_favorite_message_settings settings using(workspace_id,connection_id)
    left join public.marketplace_sync_schedules schedule using(workspace_id,connection_id)
    where e.id=p_job_id::uuid and e.execution_mode='cloud'
      and (e.origin='manual' or (schedule.enabled and schedule.paused_reason is null and (schedule.retry_after is null or schedule.retry_after<=clock_timestamp())))
      and public.marketplace_cloud_write_available(e.workspace_id,e.connection_id) and public.marketplace_cloud_favorite_event_authorized(e)
      and ((p_kind='favorite_offer' and e.state='sent' and e.offer_state='pending') or (p_kind='favorite_message' and e.state='queued'
        and (e.origin='manual' or e.event_at+make_interval(mins=>(settings.config->>'delayMinutes')::integer)<=clock_timestamp()))));
  else return false;
  end case;
end;
$$;

create or replace function public.marketplace_read_vinted_automation(
  p_workspace_id uuid, p_automation text, p_include_history boolean default true
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_enabled boolean;
  v_config jsonb;
  v_active boolean;
  v_legacy_connections jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
  v_last_checked_at timestamptz;
begin
  if not public.marketplace_can_manage(p_workspace_id)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id, (select auth.uid()))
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
            and connection.execution_mode = 'local' and grant_row.messages_read and grant_row.messages_send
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
$$;
revoke all on function public.marketplace_read_vinted_automation(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.marketplace_read_vinted_automation(uuid, text, boolean) to authenticated;

create or replace function public.marketplace_read_favorite_messages(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_settings public.marketplace_favorite_message_settings; v_events jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'eventAt',e.event_at,'state',case when e.state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.state end,'text',e.message_text,'errorCode',e.error_code,
    'offerState',case when e.offer_state='sending' and e.lease_expires_at<=now() then 'outcome_unknown' else e.offer_state end,'offerPriceCents',e.offer_price_cents,'offerErrorCode',e.offer_error_code) order by e.event_at desc,e.id desc),'[]'::jsonb) into v_events
    from (select * from public.marketplace_favorite_message_events where workspace_id=p_workspace_id and connection_id=p_connection_id and origin='automation' order by event_at desc,id desc limit 30) e;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'enabled',coalesce(v_settings.enabled,false),
    'active',public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) or (coalesce(v_settings.enabled,false) and v_settings.execution_mode='local' and exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
      where g.workspace_id=p_workspace_id and g.connection_id=p_connection_id and g.revoked_at is null and g.expires_at>now() and g.messages_read and g.messages_send and g.grant_generation=v_settings.grant_generation and g.external_account_id=v_settings.external_account_id and c.external_account_id=g.external_account_id and c.execution_mode='local' and c.status='connected' and not c.account_banned)),
    'config',v_settings.config,'version',coalesce(v_settings.version,0),'lastCheckedAt',v_settings.last_checked_at,'events',v_events);
end;
$$;
revoke all on function public.marketplace_read_favorite_messages(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_favorite_messages(uuid,uuid) to authenticated;

create or replace function public.marketplace_apply_vinted_automation(
  p_workspace_id uuid, p_connection_id uuid, p_automation text default null
)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants;
  v_permission public.marketplace_cloud_message_permissions;
  v_rule public.marketplace_vinted_automation_settings;
  v_approver uuid;
  v_generation bigint;
  v_authorization_version bigint;
  v_enabled boolean;
  v_config jsonb;
begin
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted';
  if not found then return; end if;

  if v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'local' then
    select * into v_grant from public.marketplace_local_extension_grants
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id
        and messages_read and messages_send and revoked_at is null and expires_at > clock_timestamp();
    v_approver := v_grant.approved_by;
    v_generation := v_grant.grant_generation;
  elsif v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'cloud' then
    select * into v_permission from public.marketplace_cloud_message_permissions
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id and revoked_at is null;
    v_approver := v_permission.approved_by;
    v_authorization_version := v_permission.authorization_version;
  end if;
  if not coalesce(public.marketplace_workspace_authorization_valid(p_workspace_id, v_approver)
    and public.marketplace_local_extension_user_valid(v_approver), false) then
    v_approver := null;
  end if;

  for v_rule in select * from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and (p_automation is null or automation = p_automation)
  loop
    v_enabled := v_rule.enabled and v_approver is not null;
    if v_rule.automation = 'favorite_messages' then
      insert into public.marketplace_favorite_message_settings as current (
        workspace_id, connection_id, enabled, config, activated_at, external_account_id,
        execution_mode, approved_by, grant_generation, cloud_authorization_version
      ) values (
        p_workspace_id, p_connection_id, v_enabled, v_rule.config, case when v_enabled then clock_timestamp() end,
        v_connection.external_account_id, v_connection.execution_mode, v_approver, v_generation, v_authorization_version
      )
      on conflict (workspace_id, connection_id) do update set
        enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
        activated_at = case when excluded.enabled then clock_timestamp() end,
        external_account_id = excluded.external_account_id, execution_mode = excluded.execution_mode,
        approved_by = excluded.approved_by, grant_generation = excluded.grant_generation,
        cloud_authorization_version = excluded.cloud_authorization_version
      where (current.enabled, current.config, current.external_account_id, current.execution_mode,
        current.approved_by, current.grant_generation, current.cloud_authorization_version)
        is distinct from (excluded.enabled, excluded.config, excluded.external_account_id, excluded.execution_mode,
        excluded.approved_by, excluded.grant_generation, excluded.cloud_authorization_version);
      if found then
        update public.marketplace_favorite_message_events set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and state in ('queued', 'claimed');
        update public.marketplace_favorite_message_events set offer_state = 'skipped',
          offer_error_code = 'configuration_changed', lease_expires_at = null, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and offer_state in ('pending', 'claimed');
      end if;
    else
      if v_approver is null then
        update public.marketplace_negotiation_settings
          set enabled = false, config = jsonb_set(config, '{purchaseEnabled}', 'false'),
            version = version + 1, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and (enabled or (config->>'purchaseEnabled')::boolean);
      else
        v_config := v_rule.config;
        insert into public.marketplace_negotiation_settings as current (
          workspace_id, connection_id, enabled, config, approved_by, execution_mode,
          external_account_id, grant_generation, cloud_authorization_version
        ) values (
          p_workspace_id, p_connection_id, v_enabled, v_config, v_approver, v_connection.execution_mode,
          v_connection.external_account_id, v_generation, v_authorization_version
        )
        on conflict (workspace_id, connection_id) do update set
          enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
          activated_at = clock_timestamp(), updated_at = clock_timestamp(),
          approved_by = excluded.approved_by, execution_mode = excluded.execution_mode,
          external_account_id = excluded.external_account_id, grant_generation = excluded.grant_generation,
          cloud_authorization_version = excluded.cloud_authorization_version
        where (current.enabled, current.config, current.approved_by, current.execution_mode,
          current.external_account_id, current.grant_generation, current.cloud_authorization_version)
          is distinct from (excluded.enabled, excluded.config, excluded.approved_by, excluded.execution_mode,
          excluded.external_account_id, excluded.grant_generation, excluded.cloud_authorization_version);
      end if;
      if found then
        update public.marketplace_negotiation_jobs set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and automated and state in ('queued', 'claimed');
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.marketplace_apply_vinted_automation(uuid, uuid, text) from public, anon, authenticated, service_role;

create or replace function public.marketplace_read_page(p_workspace_id uuid, p_connection_id uuid, p_kind text, p_cursor text default null, p_parent_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_cursor public.marketplace_account_entries; v_items jsonb; v_total bigint; v_next text;
begin
  if not public.marketplace_can_manage(p_workspace_id) or not exists (select 1 from public.marketplace_connections c where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted') then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('publication', 'conversation', 'message', 'sale', 'activity') or ((p_kind = 'message') <> (p_parent_id is not null)) then raise exception 'Ungültige Seitenart' using errcode = '22023'; end if;
  if p_kind = 'message' and not exists (select 1 from public.marketplace_visible_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.id = p_parent_id and e.kind = 'conversation') then raise exception 'Gespräch nicht verfügbar' using errcode = '42501'; end if;
  if p_cursor is not null then
    select * into v_cursor from public.marketplace_visible_account_entries e where e.id::text = p_cursor and e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id;
    if not found then raise exception 'Ungültiger Seitencursor' using errcode = '22023'; end if;
  end if;
  select count(*) into v_total from public.marketplace_visible_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id;
  with candidates as (
    select e.*, row_number() over (order by e.sort_at desc, e.id desc) as position,
      case when p_kind='conversation' then public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id) end as current_read_version
    from public.marketplace_visible_account_entries e
    where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id
      and (p_cursor is null or (e.sort_at, e.id) < (v_cursor.sort_at, v_cursor.id))
    order by e.sort_at desc, e.id desc limit 51
  )
  select coalesce(jsonb_agg((e.body || jsonb_build_object('id', e.id, 'workspaceId', e.workspace_id, 'connectionId', e.connection_id)
    || case when p_kind='publication' then jsonb_build_object('externalId',e.external_id) else '{}'::jsonb end
    || case when p_kind='conversation' then jsonb_build_object('readVersion',e.current_read_version,
      'unread',case when e.body->>'unread'='true' and e.conversation_read_version=e.current_read_version then 'false'::jsonb else e.body->'unread' end)
      -- Der Artikelstreifen zeigt den gespeicherten Inseratspreis, keinen privaten Transaktionspreis.
      || coalesce((select jsonb_build_object('itemPrice',publication.body->'price','itemCurrency',publication.body->'currency')
        from public.marketplace_account_entries publication
        where publication.workspace_id=e.workspace_id and publication.connection_id=e.connection_id
          and publication.kind='publication' and publication.external_id=e.body->>'itemId'
          and e.body->>'isBundle' is distinct from 'true'
          and case when jsonb_typeof(publication.body->'price')='number' then (publication.body->>'price')::numeric>=0 else false end
          and publication.body->>'currency' ~ '^[A-Z]{3}$'),'{}'::jsonb) else '{}'::jsonb end
    || case when p_kind='sale' then jsonb_build_object('conversationId',(select conversation.id from public.marketplace_account_entries conversation where conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id and conversation.kind='conversation' and conversation.external_id=e.body->>'externalConversationId')) else '{}'::jsonb end
    || case when p_kind = 'message' then jsonb_build_object('conversationId', e.parent_id, 'externalId', e.external_id,
      -- Nur bestätigte Versandbelege zu diesem Konto und Gespräch kennzeichnen; Anbietertexte sind keine Herkunftsbelege.
      'isAutomated', coalesce(e.body->>'direction' = 'outbound', false) and (exists (
        select 1 from public.marketplace_favorite_message_events f
        join public.marketplace_account_entries conversation on conversation.id = e.parent_id
          and conversation.workspace_id = e.workspace_id and conversation.connection_id = e.connection_id and conversation.kind = 'conversation'
        join public.marketplace_connections connection on connection.workspace_id=f.workspace_id and connection.id=f.connection_id
        where f.workspace_id = e.workspace_id and f.connection_id = e.connection_id and f.state = 'sent' and f.origin = 'automation'
          and (f.external_account_id is null or f.external_account_id=connection.external_account_id)
          and (
            (f.external_message_id=e.external_id and coalesce(e.body->>'messageType','') not in ('offer_message','offer_request_message'))
            or (f.offer_state='sent' and f.external_offer_id=e.external_id
              and e.body->>'messageType' in ('offer_message','offer_request_message')
              and f.external_conversation_id=conversation.external_id)
          )
          and (f.external_conversation_id is null or f.external_conversation_id = conversation.external_id)
      ) or exists (
        select 1 from public.marketplace_negotiation_jobs job
        join public.marketplace_connections connection on connection.workspace_id=job.workspace_id and connection.id=job.connection_id
          and connection.external_account_id=job.external_account_id
        join public.marketplace_account_entries conversation on conversation.id=e.parent_id
          and conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id and conversation.kind='conversation'
        where job.workspace_id=e.workspace_id and job.connection_id=e.connection_id and job.conversation_id=e.parent_id
          and job.automated and job.state='sent' and (
            (job.action='message' and job.command->>'kind'='message'
              and coalesce(e.body->>'messageType','') not in ('offer_message','offer_request_message'))
            or (job.action='counter' and job.command->>'kind'='offer'
              and e.body->>'messageType' in ('offer_message','offer_request_message'))
          )
          and job.external_id=e.external_id and job.command->>'externalConversationId'=conversation.external_id
      ))) else '{}'::jsonb end) order by e.position) filter (where e.position <= 50), '[]'::jsonb),
    case when count(*) > 50 then max(e.id::text) filter (where e.position = 50) else null end
    into v_items, v_next from candidates e;
  return jsonb_build_object('items', v_items, 'total', v_total, 'nextCursor', v_next);
end;
$$;
revoke all on function public.marketplace_read_page(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.marketplace_read_page(uuid, uuid, text, text, uuid) to authenticated;
