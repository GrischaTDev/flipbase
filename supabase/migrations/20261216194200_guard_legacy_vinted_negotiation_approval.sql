begin;
-- A verified Cloud connection authorizes manual actions, not negotiation automation.
create function public.marketplace_automated_negotiation_authorized(
  p_workspace_id uuid, p_connection_id uuid, p_user_id uuid, p_mode text,
  p_account_id text, p_grant_generation bigint, p_authorization_version bigint
)
returns boolean language sql volatile security invoker set search_path = '' as $$
  select public.marketplace_negotiation_authorized(
    p_workspace_id, p_connection_id, p_user_id, p_mode, p_account_id,
    p_grant_generation, p_authorization_version
  ) and (
    p_mode <> 'cloud' or exists (
      select 1 from public.marketplace_cloud_message_permissions permission
      where permission.workspace_id = p_workspace_id and permission.connection_id = p_connection_id
        and permission.authorization_version = p_authorization_version
        and permission.legacy_negotiation_approval
    )
  );
$$;

revoke all on function public.marketplace_automated_negotiation_authorized(uuid,uuid,uuid,text,text,bigint,bigint)
  from public, anon, authenticated;
grant execute on function public.marketplace_automated_negotiation_authorized(uuid,uuid,uuid,text,text,bigint,bigint)
  to service_role;

create or replace function public.marketplace_save_negotiation(p_workspace_id uuid,p_connection_id uuid,p_expected_version bigint,p_enabled boolean,p_config jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_settings public.marketplace_negotiation_settings; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_expected_version is null or p_expected_version<0 or p_enabled is null or not public.marketplace_negotiation_config_valid(p_config) then raise exception 'Ungültige Verhandlungseinstellung' using errcode='22023'; end if;
  if exists (select 1 from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = 'negotiation') then
    raise exception 'Die Einstellung gilt für alle Vinted-Konten' using errcode = '40001';
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_negotiation_settings where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if coalesce(v_settings.version,0)<>p_expected_version then raise exception 'Einstellung inzwischen geändert' using errcode='40001'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
  if (p_enabled or (p_config->>'purchaseEnabled')::boolean) and not public.marketplace_automated_negotiation_authorized(p_workspace_id,p_connection_id,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  insert into public.marketplace_negotiation_settings(workspace_id,connection_id,enabled,config,approved_by,execution_mode,external_account_id,grant_generation,cloud_authorization_version)
    values(p_workspace_id,p_connection_id,p_enabled,p_config,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,case when v_connection.execution_mode='cloud' then v_permission.authorization_version end)
    on conflict(workspace_id,connection_id) do update set enabled=excluded.enabled,config=excluded.config,version=public.marketplace_negotiation_settings.version+1,activated_at=clock_timestamp(),approved_by=excluded.approved_by,execution_mode=excluded.execution_mode,external_account_id=excluded.external_account_id,grant_generation=excluded.grant_generation,cloud_authorization_version=excluded.cloud_authorization_version,updated_at=clock_timestamp();
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='settings_changed',updated_at=clock_timestamp() where workspace_id=p_workspace_id and connection_id=p_connection_id and automated and state in ('queued','claimed');
  return public.marketplace_read_negotiation(p_workspace_id,p_connection_id);
end;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_read_negotiation (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_settings public.marketplace_negotiation_settings; v_events jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid()))
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_settings from public.marketplace_negotiation_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',job.id,'action',job.action,'state',case when job.state='sending' and job.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else job.state end,'errorCode',job.error_code,'createdAt',job.created_at) order by job.created_at desc,job.id desc),'[]'::jsonb) into v_events
    from (select * from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id order by created_at desc,id desc limit 50) job;
  return jsonb_build_object('ok',true,'enabled',coalesce(v_settings.enabled,false),'version',coalesce(v_settings.version,0),'config',coalesce(v_settings.config,public.marketplace_negotiation_default_config()),'events',v_events,
    'active',coalesce((v_settings.enabled or (v_settings.config->>'purchaseEnabled')::boolean) and public.marketplace_automated_negotiation_authorized(p_workspace_id,p_connection_id,v_settings.approved_by,v_settings.execution_mode,v_settings.external_account_id,v_settings.grant_generation,v_settings.cloud_authorization_version),false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_record_negotiation_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_settings public.marketplace_negotiation_settings; v_thread public.marketplace_negotiation_threads; v_offer jsonb:=new.body->'negotiationOffer'; v_event jsonb:=new.body->'negotiationEvent'; v_conversation uuid:=new.parent_id; v_item text; v_event_name text; v_action text; v_price bigint; v_original bigint; v_minimum bigint; v_event_offer jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if tg_op='UPDATE' and old.body->'negotiationOffer' is not null and new.body->'negotiationOffer' is distinct from old.body->'negotiationOffer' then
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='source_offer_changed',updated_at=clock_timestamp()
      where workspace_id=new.workspace_id and connection_id=new.connection_id and message_id=new.id and state in ('queued','claimed')
        and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action in ('accept','counter') and confirmed.state='sent'));
  end if;
  if v_offer is null and v_event is null then return null; end if;
  if v_conversation is null then select id into v_conversation from public.marketplace_account_entries where workspace_id=new.workspace_id and connection_id=new.connection_id and kind='conversation' and external_id=new.body->>'externalConversationId'; end if;
  if v_conversation is null then return null; end if;
  -- Ein bestätigter Kauf beendet auch eine pausierte oder ausgeschaltete Verhandlung.
  if v_event->>'type' in ('buyer_accepted','purchased') and v_event->'confirmed'='true'::jsonb and jsonb_typeof(v_event->'id')='string' and jsonb_typeof(v_event->'transactionId')='string' and v_event->>'id' ~ '^[1-9][0-9]{0,31}$' and v_event->>'transactionId' ~ '^[1-9][0-9]{0,31}$' then
    select * into v_thread from public.marketplace_negotiation_threads where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and transaction_id=v_event->>'transactionId' for update;
    if not found then
      select body->>'itemId' into v_item from public.marketplace_account_entries where id=v_conversation and workspace_id=new.workspace_id and connection_id=new.connection_id and body->'isBundle' is distinct from 'true'::jsonb;
      if v_item is null or v_item !~ '^[1-9][0-9]{0,31}$' then return null; end if;
      if not exists(select 1 from public.marketplace_account_entries where workspace_id=new.workspace_id and connection_id=new.connection_id and kind='publication' and external_id=v_item) then return null; end if;
      insert into public.marketplace_negotiation_threads(workspace_id,connection_id,conversation_id,item_id,transaction_id) values(new.workspace_id,new.connection_id,v_conversation,v_item,v_event->>'transactionId') on conflict do nothing;
      select * into v_thread from public.marketplace_negotiation_threads where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and transaction_id=v_event->>'transactionId' for update;
      if not found then return null; end if;
    end if;
    if v_event->>'type'='purchased' then
      update public.marketplace_negotiation_threads set purchased=true where id=v_thread.id;
      update public.marketplace_negotiation_jobs set state='cancelled',error_code='purchased',updated_at=clock_timestamp() where thread_id=v_thread.id and event_name<>'purchased' and state in ('queued','claimed');
    else
      update public.marketplace_negotiation_threads set accepted=true where id=v_thread.id;
      update public.marketplace_negotiation_jobs job set state='cancelled',error_code='buyer_accepted',updated_at=clock_timestamp()
        where thread_id=v_thread.id and state in ('queued','claimed')
          and (action<>'message' or (automated and source_key like 'offer:%' and (event_name in ('counter','final')
            or (event_name='accepted' and not exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action='accept' and confirmed.state='sent')))));
    end if;
  end if;
  select * into v_settings from public.marketplace_negotiation_settings where workspace_id=new.workspace_id and connection_id=new.connection_id for update;
  if not found or new.sort_at<v_settings.activated_at or not public.marketplace_automated_negotiation_authorized(new.workspace_id,new.connection_id,v_settings.approved_by,v_settings.execution_mode,v_settings.external_account_id,v_settings.grant_generation,v_settings.cloud_authorization_version) then return null; end if;
  if v_event is not null then
    if v_thread.id is null or v_event->'confirmed' is distinct from 'true'::jsonb or v_event->>'type' not in ('buyer_accepted','purchased') then return null; end if;
    if (v_event->>'type'='purchased' and (v_settings.config->>'purchaseEnabled')::boolean) or (v_event->>'type'='buyer_accepted' and v_settings.enabled and not v_thread.purchased) then
      if jsonb_typeof(v_event->'originalPriceCents')='number' and jsonb_typeof(v_event->'priceCents')='number' and v_event->>'currency'='EUR'
        and (v_event->>'originalPriceCents')::numeric between 1 and 100000000 and trunc((v_event->>'originalPriceCents')::numeric)=(v_event->>'originalPriceCents')::numeric
        and (v_event->>'priceCents')::numeric between 1 and (v_event->>'originalPriceCents')::numeric and trunc((v_event->>'priceCents')::numeric)=(v_event->>'priceCents')::numeric then
        v_event_offer:=jsonb_build_object('originalPriceCents',v_event->'originalPriceCents','offeredPriceCents',v_event->'priceCents');
      elsif not (v_event ?| array['originalPriceCents','priceCents','currency']) then
        select jsonb_build_object('originalPriceCents',command->'originalPriceCents','offeredPriceCents',case when action='accept' then command->'offeredPriceCents' else command->'priceCents' end) into v_event_offer
          from public.marketplace_negotiation_jobs where thread_id=v_thread.id and state='sent' and action in ('accept','counter') order by finished_at desc,id desc limit 1;
      end if;
      perform public.marketplace_negotiation_plan(v_settings,v_thread,'event:'||(v_event->>'type')||':'||(v_event->>'transactionId'),v_event_offer,null,v_event->>'type',null,new.id);
    end if;
    return null;
  end if;
  if not v_settings.enabled or new.kind<>'message' or new.body->>'direction' is distinct from 'inbound' or not public.marketplace_negotiation_offer_valid(new.workspace_id,new.connection_id,v_conversation,v_offer) then return null; end if;
  insert into public.marketplace_negotiation_threads(workspace_id,connection_id,conversation_id,item_id,transaction_id) values(new.workspace_id,new.connection_id,v_conversation,v_offer->>'itemId',v_offer->>'transactionId') on conflict do nothing;
  select * into v_thread from public.marketplace_negotiation_threads where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and item_id=v_offer->>'itemId' for update;
  if v_thread.purchased or v_thread.transaction_id<>v_offer->>'transactionId' or v_thread.last_offer_id=v_offer->>'offerId' or new.sort_at<=v_thread.last_offer_at
    or exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and source_key='offer:'||(v_offer->>'offerId')) then return null; end if;
  -- Neue Eingänge überspringen keine noch unbestätigte Stufe und lösen keine unbekannten Versuche erneut aus.
  if exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and state in ('sending','outcome_unknown')) then return null; end if;
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='new_offer',updated_at=clock_timestamp() where thread_id=v_thread.id and state in ('queued','claimed');
  update public.marketplace_negotiation_threads set last_offer_at=new.sort_at,last_offer_id=v_offer->>'offerId' where id=v_thread.id;
  v_original:=(v_offer->>'originalPriceCents')::bigint;
  begin v_minimum:=public.marketplace_negotiation_minimum_price(v_original,v_settings.config); exception when sqlstate '22023' then return null; end;
  if v_thread.accepted then v_event_name:='after_acceptance';
  elsif (v_offer->>'offeredPriceCents')::bigint>=v_minimum then v_action:='accept'; v_event_name:='accepted';
  elsif v_thread.completed_stages>=jsonb_array_length(v_settings.config->'stages') then v_event_name:='after_final';
  else
    v_action:='counter'; v_price:=v_original-round((v_original-v_minimum)*(v_settings.config->'stages'->>v_thread.completed_stages)::numeric/100);
    v_event_name:=case when v_thread.completed_stages+1=jsonb_array_length(v_settings.config->'stages') then 'final' else 'counter' end;
  end if;
  perform public.marketplace_negotiation_plan(v_settings,v_thread,'offer:'||(v_offer->>'offerId'),v_offer,v_action,v_event_name,v_price,new.id);
  return null;
end;
$function$;

create or replace function public.marketplace_negotiation_job_valid(p_job marketplace_negotiation_jobs)
 returns boolean
 language plpgsql
 set search_path to ''
as $function$
declare v_settings public.marketplace_negotiation_settings; v_message public.marketplace_account_entries; v_context jsonb; v_price numeric; v_original bigint;
begin
  if not public.marketplace_negotiation_authorized(p_job.workspace_id,p_job.connection_id,p_job.requested_by,p_job.execution_mode,p_job.external_account_id,p_job.grant_generation,p_job.cloud_authorization_version) then return false; end if;
  if p_job.action='send_offer' then
    if p_job.automated or p_job.thread_id is not null or p_job.message_id is not null or p_job.source_offer is not null
      or p_job.predecessor_id is not null or p_job.request_id is null or p_job.setting_version is not null or p_job.event_name<>'manual'
      or jsonb_typeof(p_job.command->'priceCents') is distinct from 'number'
      or not exists(select 1 from public.marketplace_connections where workspace_id=p_job.workspace_id and id=p_job.connection_id and not account_banned) then return false; end if;
    v_context:=public.marketplace_conversation_offer_context(p_job.workspace_id,p_job.connection_id,p_job.conversation_id);
    if v_context is null then return false; end if;
    v_price:=(p_job.command->>'priceCents')::numeric;
    v_original:=(v_context->>'originalPriceCents')::bigint;
    if trunc(v_price)<>v_price or v_price<ceil(v_original::numeric/2) or v_price>=v_original
      or p_job.command<>(v_context||jsonb_build_object('kind','seller_offer','priceCents',v_price)) then return false; end if;
    return not public.marketplace_conversation_offer_pending(p_job.workspace_id,p_job.connection_id,p_job.conversation_id,v_context->>'itemId',v_context->>'buyerId',p_job.id);
  end if;
  -- Nach einem manuellen Erstangebot darf eine inzwischen importierte Nachricht keine parallele Automatik auslösen.
  if p_job.automated and exists(select 1 from public.marketplace_negotiation_jobs job where job.workspace_id=p_job.workspace_id and job.connection_id=p_job.connection_id
    and job.conversation_id=p_job.conversation_id and job.action='send_offer' and job.state in ('queued','claimed','sending','outcome_unknown')) then return false; end if;
  if exists(select 1 from public.marketplace_negotiation_threads where id=p_job.thread_id and purchased) and p_job.event_name<>'purchased' then return false; end if;
  if exists(select 1 from public.marketplace_negotiation_threads where id=p_job.thread_id and accepted)
    and (p_job.action<>'message' or (p_job.automated and p_job.source_key like 'offer:%' and p_job.event_name in ('counter','final'))) then return false; end if;
  if p_job.automated then
    if not public.marketplace_automated_negotiation_authorized(
      p_job.workspace_id, p_job.connection_id, p_job.requested_by, p_job.execution_mode,
      p_job.external_account_id, p_job.grant_generation, p_job.cloud_authorization_version
    ) then return false; end if;
    select * into v_settings from public.marketplace_negotiation_settings where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id;
    if not found or v_settings.version<>p_job.setting_version or v_settings.approved_by<>p_job.requested_by
      or v_settings.external_account_id<>p_job.external_account_id or v_settings.execution_mode<>p_job.execution_mode
      or v_settings.grant_generation is distinct from p_job.grant_generation or v_settings.cloud_authorization_version is distinct from p_job.cloud_authorization_version
      or (p_job.event_name='purchased' and not (v_settings.config->>'purchaseEnabled')::boolean)
      or (p_job.event_name<>'purchased' and not v_settings.enabled) then return false; end if;
  end if;
  if p_job.predecessor_id is not null and not exists(select 1 from public.marketplace_negotiation_jobs where id=p_job.predecessor_id and workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and state='sent') then return false; end if;
  if p_job.action<>'message' or (p_job.automated and p_job.source_key like 'offer:%'
    and not exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=p_job.thread_id and confirmed.source_key=p_job.source_key and confirmed.action in ('accept','counter') and confirmed.state='sent')) then
    select * into v_message from public.marketplace_account_entries where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and id=p_job.message_id and kind='message' and parent_id=p_job.conversation_id and body->>'direction'='inbound';
    if not found or not public.marketplace_negotiation_offer_valid(p_job.workspace_id,p_job.connection_id,p_job.conversation_id,v_message.body->'negotiationOffer')
      or v_message.body->'negotiationOffer' is distinct from p_job.source_offer
      or exists(select 1 from public.marketplace_account_entries where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and kind='message' and parent_id=p_job.conversation_id and body->'negotiationOffer' is not null and sort_at>v_message.sort_at) then return false; end if;
  end if;
  return true;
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
        and public.marketplace_automated_negotiation_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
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

commit;
