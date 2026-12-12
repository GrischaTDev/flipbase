-- Manuelle Preisangebote in bestehenden Vinted-Gesprächen; Queue, Rechte und Aktionsübersicht.
-- Aus PostgreSQL-17-Katalogvergleich erzeugt; Funktionsrechte aus den Ziel-ACLs übernommen.
-- Ersetzt nur die Aktionsprüfung durch die erweiterte Liste; bestehende Aufträge bleiben erhalten.
alter table "public"."marketplace_negotiation_jobs" drop constraint "marketplace_negotiation_jobs_action_check";

alter table "public"."marketplace_negotiation_jobs" alter column "thread_id" drop not null;

alter table "public"."marketplace_negotiation_jobs" add constraint "marketplace_negotiation_jobs_thread_required" check (((thread_id is not null) or (action = 'send_offer'::text))) not valid;

alter table "public"."marketplace_negotiation_jobs" validate constraint "marketplace_negotiation_jobs_thread_required";

alter table "public"."marketplace_negotiation_jobs" add constraint "marketplace_negotiation_jobs_action_check" check ((action = any (array['accept'::text, 'decline'::text, 'counter'::text, 'message'::text, 'send_offer'::text]))) not valid;

alter table "public"."marketplace_negotiation_jobs" validate constraint "marketplace_negotiation_jobs_action_check";

set check_function_bodies = off;

create or replace function public.marketplace_conversation_offer_context(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
as $function$
declare v_conversation public.marketplace_account_entries; v_publication public.marketplace_account_entries; v_account text; v_price numeric;
begin
  select external_account_id into v_account from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if v_account is null or v_account !~ '^[1-9][0-9]{0,31}$' then return null; end if;
  select * into v_conversation from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation';
  if not found or coalesce(v_conversation.external_id,'') !~ '^[1-9][0-9]{0,31}$'
    or coalesce(v_conversation.body->>'itemId','') !~ '^[1-9][0-9]{0,31}$'
    or coalesce(v_conversation.body->>'partnerId','') !~ '^[1-9][0-9]{0,31}$'
    or v_conversation.body->>'partnerId'=v_account
    or v_conversation.body->'isBundle'='true'::jsonb
    or (v_conversation.body ? 'itemCount' and v_conversation.body->'itemCount' not in ('null'::jsonb,'1'::jsonb))
    or coalesce(v_conversation.body->>'transactionStatus','') in ('sold','completed','transaction_completed','Verkauft','Versendet','Transaktion erfolgreich beendet.') then return null; end if;
  if v_conversation.body ? 'itemIds' and v_conversation.body->'itemIds'<>'null'::jsonb then
    if jsonb_typeof(v_conversation.body->'itemIds') is distinct from 'array'
      or v_conversation.body->'itemIds'<>jsonb_build_array(v_conversation.body->>'itemId') then return null; end if;
  end if;
  select * into v_publication from public.marketplace_visible_account_entries
    where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='publication' and external_id=v_conversation.body->>'itemId';
  if not found or v_publication.body->>'publicationState' is distinct from 'active'
    or v_publication.body->'isClosed' is distinct from 'false'::jsonb
    or v_publication.body->'isReserved'='true'::jsonb
    or v_publication.body->>'currency' is distinct from 'EUR'
    or jsonb_typeof(v_publication.body->'price') is distinct from 'number' then return null; end if;
  v_price:=(v_publication.body->>'price')::numeric;
  if v_price not between 0.02 and 1000000 or v_price<>round(v_price,2) then return null; end if;
  return jsonb_build_object('externalConversationId',v_conversation.external_id,'itemId',v_publication.external_id,
    'buyerId',v_conversation.body->>'partnerId','originalPriceCents',(v_price*100)::bigint,'currency','EUR');
exception when invalid_text_representation or numeric_value_out_of_range then return null;
end;
$function$
;

create or replace function public.marketplace_conversation_offer_pending(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid, p_item_id text, p_buyer_id text, p_ignore_job_id uuid default null::uuid)
 returns boolean
 language sql
 stable
 set search_path to ''
as $function$
  select exists(select 1 from public.marketplace_negotiation_jobs job
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.conversation_id=p_conversation_id
      and job.id is distinct from p_ignore_job_id and job.state in ('queued','claimed','sending','outcome_unknown')
      and (not job.automated or job.state in ('sending','outcome_unknown')))
    or exists(select 1 from public.marketplace_favorite_message_events event
      where event.workspace_id=p_workspace_id and event.connection_id=p_connection_id and event.item_id=p_item_id and event.actor_id=p_buyer_id
        and ((event.state in ('queued','claimed','sending','outcome_unknown') and (event.origin='manual' or event.state in ('sending','outcome_unknown')))
          or (event.state='sent' and event.offer_state in ('pending','claimed','sending','outcome_unknown')
            and (event.origin='manual' or event.offer_state in ('sending','outcome_unknown')))));
$function$
;

create or replace function public.marketplace_enqueue_conversation_offer(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid, p_request_id uuid, p_item_id text, p_original_price_cents bigint, p_price_cents bigint)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions;
  v_job public.marketplace_negotiation_jobs; v_context jsonb; v_user uuid:=(select auth.uid());
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_local_extension_user_valid(v_user) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_item_id is null or p_item_id !~ '^[1-9][0-9]{0,31}$'
    or p_original_price_cents is null or p_original_price_cents not between 2 and 100000000
    or p_price_cents is null or p_price_cents<ceil(p_original_price_cents::numeric/2) or p_price_cents>=p_original_price_cents then
    raise exception 'Ungültiger Angebotspreis' using errcode='22023'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.account_banned then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if not public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,v_user,v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version) then
    raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  -- Dieselbe Anfrage darf auch nach einer Preis- oder Statusänderung ihren bereits angelegten Beleg lesen.
  select * into v_job from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_job.requested_by is distinct from v_user or v_job.conversation_id is distinct from p_conversation_id
      or v_job.action is distinct from 'send_offer' or v_job.command->>'itemId' is distinct from p_item_id
      or (v_job.command->>'originalPriceCents')::bigint is distinct from p_original_price_cents
      or (v_job.command->>'priceCents')::bigint is distinct from p_price_cents then raise exception 'Auftragskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
  end if;
  v_context:=public.marketplace_conversation_offer_context(p_workspace_id,p_connection_id,p_conversation_id);
  if v_context is null then raise exception 'Artikel nicht verfügbar' using errcode='P0002'; end if;
  if v_context->>'itemId' is distinct from p_item_id or (v_context->>'originalPriceCents')::bigint is distinct from p_original_price_cents then
    raise exception 'Artikel oder Preis inzwischen geändert' using errcode='40001'; end if;
  if public.marketplace_conversation_offer_pending(p_workspace_id,p_connection_id,p_conversation_id,p_item_id,v_context->>'buyerId') then
    raise exception 'Angebotsausgang zuerst prüfen' using errcode='40001'; end if;
  -- Die manuelle Aktion übernimmt nur Automatik, die noch keinen Schreibversuch begonnen hat.
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='manual_takeover',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and automated and state in ('queued','claimed');
  update public.marketplace_favorite_message_events set state='cancelled',error_code='manual_takeover',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and actor_id=v_context->>'buyerId' and item_id=p_item_id and origin='automation' and state in ('queued','claimed');
  update public.marketplace_favorite_message_events set offer_state='skipped',offer_error_code='manual_takeover',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and actor_id=v_context->>'buyerId' and item_id=p_item_id and origin='automation' and state='sent' and offer_state in ('pending','claimed');
  insert into public.marketplace_negotiation_jobs(workspace_id,connection_id,conversation_id,source_key,step_index,request_id,automated,event_name,requested_by,
    execution_mode,external_account_id,grant_generation,cloud_authorization_version,action,command,due_at)
    values(p_workspace_id,p_connection_id,p_conversation_id,'manual:'||p_request_id,0,p_request_id,false,'manual',v_user,
      v_connection.execution_mode,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,
      case when v_connection.execution_mode='cloud' then v_permission.authorization_version end,'send_offer',v_context||jsonb_build_object('kind','seller_offer','priceCents',p_price_cents),clock_timestamp()) returning * into v_job;
  return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
end;
$function$
;

create or replace function public.marketplace_read_conversation_offer(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions;
  v_context jsonb; v_can_send boolean; v_pending boolean:=false;
begin
  if not public.marketplace_can_manage(p_workspace_id)
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation') then
    raise exception 'Gespräch nicht verfügbar' using errcode='P0002'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  v_can_send:=not v_connection.account_banned and public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version);
  v_context:=public.marketplace_conversation_offer_context(p_workspace_id,p_connection_id,p_conversation_id);
  if v_context is not null then
    v_pending:=public.marketplace_conversation_offer_pending(p_workspace_id,p_connection_id,p_conversation_id,v_context->>'itemId',v_context->>'buyerId');
  end if;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'conversationId',p_conversation_id,
    'available',v_context is not null,'canSend',coalesce(v_can_send,false),'pending',v_pending,
    'itemId',v_context->'itemId','originalPriceCents',v_context->'originalPriceCents','currency',v_context->'currency');
end;
$function$
;

create or replace function public.marketplace_browser_queue_entries()
 returns TABLE(kind text, job_id text, workspace_id uuid, connection_id uuid, queue_order bigint, created_at timestamp with time zone, is_user boolean, state text, resource_key text, is_write boolean)
 language sql
 stable
 set search_path to ''
as $function$
  select 'account_action'::text,a.public_id::text,a.workspace_id,a.connection_id,a.queue_order,a.created_at,true,a.state,a.resource_key,a.is_write
    from public.marketplace_account_actions a where a.state in ('queued','running','outcome_unknown')
  union all select 'sync',o.id::text,o.workspace_id,o.connection_id,o.queue_order,o.created_at,o.authorization_kind='manual_read',o.state,null,false
    from public.marketplace_operations o where o.state in ('queued','running')
  union all select 'message',m.id::text,m.workspace_id,m.connection_id,m.queue_order,m.created_at,true,
    case when m.state in ('claimed','sending') then 'running' else m.state end,null,true
    from public.marketplace_local_message_outbox m where m.execution_mode='cloud' and m.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'negotiation',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,not j.automated,
    case when j.state in ('claimed','sending') then 'running' else j.state end,
    case when j.action<>'message' then 'conversation_offer:'||coalesce(j.command->>'externalConversationId',j.conversation_id::text) end,true
    from public.marketplace_negotiation_jobs j where j.execution_mode='cloud' and j.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'listing',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,true,
    case when j.state in ('claimed','writing') then 'running' else j.state end,
    'listing:'||coalesce(j.snapshot->>'relistExternalId',j.external_id,'draft:'||j.draft_id::text),true
    from public.marketplace_listing_jobs j where j.execution_mode='cloud' and j.state in ('queued','paused','claimed','writing','outcome_unknown')
  union all select case when e.state='sent' then 'favorite_offer' else 'favorite_message' end,e.id::text,e.workspace_id,e.connection_id,e.queue_order,e.event_at,e.origin='manual',
    case when e.state='sent' then case when e.offer_state='pending' then 'queued' when e.offer_state in ('claimed','sending') then 'running' else e.offer_state end
      when e.state in ('claimed','sending') then 'running' else e.state end,
    case when e.state='sent' and e.external_conversation_id is not null then 'conversation_offer:'||e.external_conversation_id else 'favorite:'||e.id::text end,true
    from public.marketplace_favorite_message_events e where e.execution_mode='cloud' and (e.state in ('queued','claimed','sending','outcome_unknown') or (e.state='sent' and e.offer_state in ('pending','claimed','sending','outcome_unknown')));
$function$
;

create or replace function public.marketplace_enqueue_negotiation(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid, p_message_id uuid, p_request_id uuid, p_action text, p_price_cents bigint default null::bigint)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_cloud_message_permissions; v_message public.marketplace_account_entries; v_thread public.marketplace_negotiation_threads; v_job public.marketplace_negotiation_jobs; v_command jsonb; v_account text;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_action is null or p_action not in ('accept','decline','counter') or (p_action='counter' and (p_price_cents is null or p_price_cents<1)) or (p_action<>'counter' and p_price_cents is not null) then raise exception 'Ungültige Angebotsaktion' using errcode='22023'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  select * into v_permission from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if not public.marketplace_negotiation_authorized(p_workspace_id,p_connection_id,(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,v_grant.grant_generation,v_permission.authorization_version) then raise exception 'Nachrichtenfreigabe ungültig' using errcode='42501'; end if;
  -- Wiederholte HTTP-Anfragen liefern den gespeicherten Auftrag; geänderte Nutzlast wird abgewiesen.
  select * into v_job from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_job.requested_by is distinct from (select auth.uid()) or v_job.conversation_id is distinct from p_conversation_id or v_job.message_id is distinct from p_message_id or v_job.action is distinct from p_action or (v_job.command->>'priceCents')::bigint is distinct from p_price_cents then raise exception 'Auftragskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
  end if;
  if exists(select 1 from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id
    and conversation_id=p_conversation_id and action='send_offer' and state in ('queued','claimed','sending','outcome_unknown')) then
    raise exception 'Angebotsausgang zuerst prüfen' using errcode='40001'; end if;
  select * into v_message from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_message_id and parent_id=p_conversation_id and kind='message' and body->>'direction'='inbound';
  if not found or not public.marketplace_negotiation_offer_valid(p_workspace_id,p_connection_id,p_conversation_id,v_message.body->'negotiationOffer') then raise exception 'Angebot nicht verfügbar' using errcode='22023'; end if;
  if exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='message' and parent_id=p_conversation_id and body->'negotiationOffer' is not null and sort_at>v_message.sort_at) then raise exception 'Angebot inzwischen geändert' using errcode='40001'; end if;
  if p_action='counter' and (p_price_cents>(v_message.body->'negotiationOffer'->>'originalPriceCents')::bigint or p_price_cents<= (v_message.body->'negotiationOffer'->>'offeredPriceCents')::bigint or p_price_cents<ceil((v_message.body->'negotiationOffer'->>'originalPriceCents')::numeric/2)) then raise exception 'Gegenangebot liegt außerhalb der Preisgrenze' using errcode='22023'; end if;
  insert into public.marketplace_negotiation_threads(workspace_id,connection_id,conversation_id,item_id,transaction_id)
    values(p_workspace_id,p_connection_id,p_conversation_id,v_message.body->'negotiationOffer'->>'itemId',v_message.body->'negotiationOffer'->>'transactionId') on conflict(workspace_id,connection_id,conversation_id,item_id) do nothing;
  select * into v_thread from public.marketplace_negotiation_threads where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and item_id=v_message.body->'negotiationOffer'->>'itemId' for update;
  if v_thread.purchased or v_thread.accepted or v_thread.transaction_id<>v_message.body->'negotiationOffer'->>'transactionId' then raise exception 'Verhandlung abgeschlossen' using errcode='22023'; end if;
  if exists(select 1 from public.marketplace_negotiation_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and state in ('sending','outcome_unknown'))
    or exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and command->>'offerId'=v_message.body->'negotiationOffer'->>'offerId' and action<>'message' and state='sent') then raise exception 'Angebotsausgang zuerst prüfen' using errcode='40001'; end if;
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='manual_takeover',updated_at=clock_timestamp() where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and state in ('queued','claimed');
  v_command:=jsonb_build_object('kind','offer','action',p_action,'externalConversationId',(select external_id from public.marketplace_account_entries where id=p_conversation_id and workspace_id=p_workspace_id and connection_id=p_connection_id),'transactionId',v_message.body->'negotiationOffer'->>'transactionId','itemId',v_thread.item_id,'buyerId',v_message.body->'negotiationOffer'->>'buyerId','offerId',v_message.body->'negotiationOffer'->>'offerId','originalPriceCents',v_message.body->'negotiationOffer'->'originalPriceCents','offeredPriceCents',v_message.body->'negotiationOffer'->'offeredPriceCents','priceCents',p_price_cents,'currency','EUR');
  insert into public.marketplace_negotiation_jobs(workspace_id,connection_id,thread_id,conversation_id,source_key,step_index,message_id,request_id,automated,event_name,requested_by,execution_mode,external_account_id,grant_generation,cloud_authorization_version,action,command,source_offer,due_at)
    values(p_workspace_id,p_connection_id,v_thread.id,p_conversation_id,'manual:'||p_request_id,0,p_message_id,p_request_id,false,'manual',(select auth.uid()),v_connection.execution_mode,v_connection.external_account_id,case when v_connection.execution_mode='local' then v_grant.grant_generation end,case when v_connection.execution_mode='cloud' then v_permission.authorization_version end,p_action,v_command,v_message.body->'negotiationOffer',clock_timestamp()) returning * into v_job;
  return jsonb_build_object('ok',true,'id',v_job.id,'state',v_job.state);
end;
$function$
;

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
$function$
;

create or replace function public.marketplace_read_action_overview(p_workspace_id uuid, p_connection_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_actions jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id)
    -- Die reine Lesefunktion prüft denselben Nutzerstatus ohne die Schreibsperre des Versandhelpers.
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  with actions as (
    select 'negotiation:'||job.id as id,'negotiation'::text as source,job.id as source_id,job.action as kind,job.automated as is_automated,
      case when job.state='sending' and job.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when job.state in ('claimed','sending') then 'running' when job.state='sent' then 'succeeded' else job.state end as state,
      job.conversation_id,job.message_id,job.source_offer->>'offerId' as offer_id,conversation.body->>'title' as partner_name,
      coalesce(conversation.body->>'itemTitle',publication.body->>'title') as item_title,
      case when coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents') ~ '^[0-9]{1,9}$'
        then coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents')::integer end as price_cents,
      job.command->>'currency' as currency,
      case when job.action='message' then left(job.command->>'text',160) end as text_preview,
      job.created_at,job.updated_at,job.error_code,
      coalesce(conversation.body->>'itemImageUrl',publication.body->>'imageUrl') as image_url
    from public.marketplace_negotiation_jobs job
    left join public.marketplace_account_entries conversation on conversation.workspace_id=job.workspace_id and conversation.connection_id=job.connection_id and conversation.id=job.conversation_id and conversation.kind='conversation'
    left join public.marketplace_negotiation_threads thread on thread.workspace_id=job.workspace_id and thread.connection_id=job.connection_id and thread.id=job.thread_id
    left join public.marketplace_account_entries publication on publication.workspace_id=job.workspace_id and publication.connection_id=job.connection_id and publication.kind='publication' and publication.external_id=coalesce(thread.item_id,job.command->>'itemId')
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id
    union all
    select 'message:'||outbox.id,'message',outbox.id,'message',false,
      case when outbox.state='sending' and outbox.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when outbox.state in ('claimed','sending') then 'running' when outbox.state='sent' then 'succeeded' else outbox.state end,
      outbox.conversation_id,message.id,null::text,conversation.body->>'title',conversation.body->>'itemTitle',null::integer,null::text,
      left(outbox.message_text,160),outbox.created_at,outbox.updated_at,outbox.error_code,conversation.body->>'itemImageUrl'
    from public.marketplace_local_message_outbox outbox
    left join public.marketplace_account_entries conversation on conversation.workspace_id=outbox.workspace_id and conversation.connection_id=outbox.connection_id and conversation.id=outbox.conversation_id and conversation.kind='conversation'
    left join public.marketplace_account_entries message on message.workspace_id=outbox.workspace_id and message.connection_id=outbox.connection_id and message.parent_id=outbox.conversation_id and message.kind='message' and message.external_id=outbox.external_message_id
    where outbox.workspace_id=p_workspace_id and outbox.connection_id=p_connection_id
    union all
    select 'sync:'||operation.id,'sync',operation.id,'sync',false,operation.state,null::uuid,null::uuid,null::text,null::text,null::text,null::integer,null::text,null::text,
      operation.created_at,coalesce(operation.finished_at,operation.heartbeat_at,operation.started_at,operation.created_at),operation.error_code,null::text
    from public.marketplace_operations operation where operation.workspace_id=p_workspace_id and operation.connection_id=p_connection_id
  ), selected as (
    select * from actions where state in ('queued','running','outcome_unknown')
    union all
    (select * from actions where state not in ('queued','running','outcome_unknown') order by updated_at desc,id desc limit 10)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source,'sourceId',source_id,'kind',kind,'isAutomated',is_automated,'state',state,
    'conversationId',conversation_id,'messageId',message_id,'offerId',offer_id,'partnerName',partner_name,'itemTitle',item_title,
    'priceCents',price_cents,'currency',currency,'textPreview',text_preview,'createdAt',created_at,'updatedAt',updated_at,'errorCode',error_code,'imageUrl',image_url,
    'waitReason',case when state='queued' then case when error_code='dependency_unresolved' then 'dependency_unresolved'
      when not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then 'account_paused'
      else public.marketplace_browser_slot_status(p_workspace_id,p_connection_id) end end)
    order by created_at,id),'[]'::jsonb) into v_actions from selected;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'actions',v_actions);
end;
$function$
;


-- Aus den Funktionsrechten des Zielkatalogs erzeugt.
revoke all on function public.marketplace_conversation_offer_context(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_conversation_offer_context(uuid, uuid, uuid) to service_role;
revoke all on function public.marketplace_conversation_offer_pending(uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_conversation_offer_pending(uuid, uuid, uuid, text, text, uuid) to service_role;
revoke all on function public.marketplace_enqueue_conversation_offer(uuid, uuid, uuid, uuid, text, bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_enqueue_conversation_offer(uuid, uuid, uuid, uuid, text, bigint, bigint) to authenticated;
revoke all on function public.marketplace_read_conversation_offer(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_read_conversation_offer(uuid, uuid, uuid) to authenticated;