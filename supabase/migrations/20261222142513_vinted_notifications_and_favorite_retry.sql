-- Vinted-Ereignisse in der Teamglocke und im Postfach zusammenführen.
-- marketplace_favorite_message_events.cloud_retry_at begrenzt den erneuten Start vor dem Versand.
-- create or replace erhält die vorhandenen Rechte und Triggerbindungen.
alter table "public"."marketplace_favorite_message_events"
  add column "cloud_retry_at" timestamp with time zone;

create or replace function public.list_team_notifications()
  returns table (
    id           bigint,
    workspace_id uuid,
    marketplace  text,
    category     text,
    title        text,
    created_at   timestamp with time zone,
    read         boolean
  )
  language sql
  stable
  set search_path to ''
  as $function$
  select n.id,m.workspace_id,n.marketplace,n.category,n.title,n.created_at,n.read
    from public.workspace_members m cross join lateral (
      select * from public.team_notifications where member_id=m.id
        -- Frühere Meldungen zu bestätigten und geprüften Inseraten bleiben gespeichert, aber ausgeblendet.
        and not (category='listings' and event_key ~ ':(confirmed|outcome_unknown)$')
        and not (marketplace='vinted' and ((category='sales' and event_key like 'vinted_sale_draft_sources:%')
          or (category='shipping' and split_part(event_key,':',3) in ('Problem gemeldet','Rücksendung unterwegs')))
          and public.vinted_shipment_has_chat_alert(id))
        order by created_at desc,id desc limit 50
    ) n where m.user_id=(select auth.uid()) order by n.created_at desc,n.id desc;
$function$;

create or replace function public.marketplace_browser_job_ready (
  p_kind   text,
  p_job_id text
)
  returns boolean
  language plpgsql
  set search_path to ''
  as $function$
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
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version));
  when 'negotiation' then return exists(select 1 from public.marketplace_negotiation_jobs j where id=p_job_id::uuid and execution_mode='cloud' and state='queued' and due_at<=clock_timestamp()
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_negotiation_job_valid(j));
  when 'listing' then return exists(select 1 from public.marketplace_listing_jobs j where id=p_job_id::bigint and execution_mode='cloud' and state='queued' and public.marketplace_listing_job_valid(j)
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and ((j.snapshot ? 'relistExternalId' and j.relist_publish_at is null)
      or public.marketplace_listing_job_timing(coalesce(j.relist_publish_at,j.scheduled_at),j.late_policy,clock_timestamp())='due'));
  -- Manuelle Aufträge aus dem Chat-Entwurf warten weder auf die Automatik-Verzögerung noch auf den Abgleichsplan.
  when 'favorite_message','favorite_offer' then return exists(select 1 from public.marketplace_favorite_message_events e left join public.marketplace_favorite_message_settings settings using(workspace_id,connection_id)
    left join public.marketplace_sync_schedules schedule using(workspace_id,connection_id)
    where e.id=p_job_id::uuid and e.execution_mode='cloud'
      and (e.origin='manual' or ((e.cloud_retry_at is null or e.cloud_retry_at<=clock_timestamp())
        and schedule.enabled and schedule.paused_reason is null and (schedule.retry_after is null or schedule.retry_after<=clock_timestamp())))
      and public.marketplace_cloud_write_available(e.workspace_id,e.connection_id) and public.marketplace_cloud_favorite_event_authorized(e)
      and ((p_kind='favorite_offer' and e.state='sent' and e.offer_state='pending') or (p_kind='favorite_message' and e.state='queued'
        and (e.origin='manual' or e.event_at+make_interval(mins=>(settings.config->>'delayMinutes')::integer)<=clock_timestamp()))));
  else return false;
  end case;
end;
$function$;

create or replace function public.marketplace_cloud_favorite_finish (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_event_id        uuid,
  p_claim_token     uuid,
  p_worker_id       uuid,
  p_worker_epoch    bigint,
  p_phase           text,
  p_outcome         text,
  p_external_id     text   default null::text,
  p_error_code      text   default null::text,
  p_conversation_id text   default null::text,
  p_transaction_id  text   default null::text
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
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
  -- Nur nach sicherem Abbruch vor dem ersten Schreibzugriff einmal neu einreihen.
  -- Der nächste Claim prüft Konto, Regeln und Gespräch erneut. Keine alten Aufträge nachholen.
  if v_event.origin='automation' and v_event.cloud_retry_at is null and p_outcome='failed'
    and ((v_state='claimed' and p_error_code='provider_unavailable')
      or p_error_code in ('favorite_preflight_unavailable','favorite_preflight_invalid_response')) then
    update public.marketplace_favorite_message_events
      set state=case when p_phase='message' then 'queued' else state end,
        offer_state=case when p_phase='offer' then 'pending' else offer_state end,
        cloud_retry_at=clock_timestamp()+interval '2 minutes',updated_at=clock_timestamp(),
        claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,
        cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,cloud_phase=null
      where id=p_event_id;
    return jsonb_build_object('ok',true);
  end if;
  if p_phase='message' then
    if p_outcome='sent' and v_event.offer_config is not null then
      if not public.marketplace_cloud_favorite_event_authorized(v_event) then v_offer_state:='skipped'; v_offer_error:='configuration_changed';
      elsif p_transaction_id is null then v_offer_state:='skipped'; v_offer_error:='missing_transaction';
      else v_offer_state:='pending'; end if;
    end if;
    update public.marketplace_favorite_message_events set state=p_outcome,cloud_retry_at=null,external_message_id=p_external_id,external_conversation_id=p_conversation_id,external_transaction_id=p_transaction_id,error_code=p_error_code,offer_state=v_offer_state,offer_error_code=v_offer_error,lease_expires_at=null,updated_at=clock_timestamp() where id=p_event_id;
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
$function$;

create or replace function public.marketplace_record_message_event_batch (
  p_workspace_id        uuid,
  p_connection_id       uuid,
  p_external_account_id text,
  p_batch               jsonb
)
  returns integer
  language plpgsql
  set search_path to ''
  as $function$
declare v_observed timestamptz; v_reference public.marketplace_message_notification_baselines; v_had_reference boolean; v_event jsonb; v_count integer; v_visible integer;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not exists(select 1 from public.marketplace_connections c where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted' and c.status='connected' and c.external_account_id=p_external_account_id) then raise exception 'Kontoidentität stimmt nicht überein' using errcode='42501'; end if;
  if jsonb_typeof(p_batch) is distinct from 'object' or octet_length(p_batch::text)>786432
    or (select count(*) from jsonb_object_keys(p_batch))<>5
    or exists(select 1 from jsonb_object_keys(p_batch) field where field<>all(array['version','observedAt','events','complete','coveredConversationIds']))
    or p_batch->'version' is distinct from '1'::jsonb or jsonb_typeof(p_batch->'complete') is distinct from 'boolean'
    or jsonb_typeof(p_batch->'observedAt') is distinct from 'string' or p_batch->>'observedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    or jsonb_typeof(p_batch->'events') is distinct from 'array' or jsonb_array_length(p_batch->'events')>2000
    or jsonb_typeof(p_batch->'coveredConversationIds') is distinct from 'array' or jsonb_array_length(p_batch->'coveredConversationIds')>10 then raise exception 'Ungültige Nachrichteneingänge' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_batch->'coveredConversationIds') entry where jsonb_typeof(entry)<>'string' or entry#>>'{}' !~ '^[1-9][0-9]{0,31}$')
    or (select count(*) from jsonb_array_elements(p_batch->'coveredConversationIds'))<>(select count(distinct entry) from jsonb_array_elements(p_batch->'coveredConversationIds') entry)
    or (select count(*) from jsonb_array_elements(p_batch->'events'))<>(select count(distinct (entry->>'externalConversationId',entry->>'externalId')) from jsonb_array_elements(p_batch->'events') entry) then raise exception 'Mehrdeutige Nachrichteneingänge' using errcode='22023'; end if;
  begin
    v_observed:=(p_batch->>'observedAt')::timestamptz;
    if not isfinite(v_observed) or v_observed>clock_timestamp()+interval '30 seconds' then raise exception 'Ungültige Eingangszeit' using errcode='22023'; end if;
    for v_event in select value from jsonb_array_elements(p_batch->'events') loop
      if jsonb_typeof(v_event)<>'object' or (select count(*) from jsonb_object_keys(v_event)) not in (5,6)
        or exists(select 1 from jsonb_object_keys(v_event) field where field<>all(array['externalId','externalConversationId','occurredAt','direction','source','notificationKind']))
        or (v_event ? 'notificationKind' and (jsonb_typeof(v_event->'notificationKind') is distinct from 'string'
          or not public.marketplace_notification_kind_valid(v_event->>'externalId',v_event->>'notificationKind')))
        or jsonb_typeof(v_event->'externalId') is distinct from 'string' or v_event->>'externalId' !~ '^((message|offer_request_message):[1-9][0-9]{0,31}|(status_message|action_message|payment_message):([1-9][0-9]{0,31}|event:[0-9a-f]{64}))$'
        or jsonb_typeof(v_event->'externalConversationId') is distinct from 'string' or v_event->>'externalConversationId' !~ '^[1-9][0-9]{0,31}$'
        or v_event->>'direction' is distinct from 'inbound' or v_event->>'source' is distinct from 'conversation_snapshot'
        or jsonb_typeof(v_event->'occurredAt') is distinct from 'string' or v_event->>'occurredAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
        or not isfinite((v_event->>'occurredAt')::timestamptz) or (v_event->>'occurredAt')::timestamptz>v_observed then raise exception 'Ungültiger Nachrichteneingang' using errcode='22023'; end if;
    end loop;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Eingangszeit' using errcode='22023'; end;
  select * into v_reference from public.marketplace_message_notification_baselines where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=p_external_account_id for update;
  v_had_reference:=found;
  if v_had_reference and v_observed<v_reference.last_observed_at then raise exception 'Veralteter Eingangsstand' using errcode='22023'; end if;
  -- Ein begrenzter, aber vollständig belegter Verlauf setzt den Zeitbezug. Ältere Folgeseiten bleiben still.
  if not v_had_reference and ((p_batch->>'complete')::boolean or jsonb_array_length(p_batch->'coveredConversationIds')>0) then
    insert into public.marketplace_message_notification_baselines(workspace_id,connection_id,external_account_id,first_observed_at,last_observed_at,system_events_since) values(p_workspace_id,p_connection_id,p_external_account_id,v_observed,v_observed,v_observed) returning * into v_reference;
  elsif v_had_reference then
    update public.marketplace_message_notification_baselines set last_observed_at=v_observed where id=v_reference.id;
  end if;
  with kinds as (
    select entry,coalesce(entry->>'notificationKind',case split_part(entry->>'externalId',':',1)
      when 'message' then 'message' when 'offer_request_message' then 'offer_received' else 'other_status' end) as kind
    from jsonb_array_elements(p_batch->'events') entry
  ), stages as (
    -- Abbruch und Stornierung beschreiben denselben Schritt. Wiederholbare Vorgänge
    -- wie Teilerstattungen nur bei identischem Ereigniszeitpunkt zusammenführen.
    select entry,kind,case when kind='transaction_cancelled' then 'order_cancelled' else kind end as stage,
      case when kind in ('refund_accepted','issue_reported','order_suspended','support_closed')
        then (entry->>'occurredAt')::timestamptz end as stage_time
    from kinds
  ), canonical as (
    -- Vinted ersetzt Bestellmeldungen beim nächsten Schritt durch neue Meldungen ohne feste Kennung.
    -- Eine bereits gemeldete Bestellstation wird deshalb je Gespräch nicht erneut gemeldet;
    -- still gespeicherte Vorläufer (vor dem Bezugszeitpunkt oder bei abgeschalteter Kategorie) sperren nicht.
    select entry,kind,(stage_time is not null or kind in ('sale_sold','purchase_created','shipping_label_ready','shipment_sent','ready_for_pickup','delivered','order_completed','order_cancelled','transaction_cancelled','item_relisted','refund_started','refund_completed','return_shipped','feedback_received','feedback_sent'))
      and (row_number() over (partition by entry->>'externalConversationId',stage,stage_time order by entry->>'occurredAt',entry->>'externalId')>1
        or exists(select 1 from public.marketplace_message_notifications earlier
          where earlier.workspace_id=p_workspace_id and earlier.connection_id=p_connection_id and earlier.external_account_id=p_external_account_id
            and earlier.external_conversation_id=entry->>'externalConversationId' and (earlier.notification_kind=stage
              or (stage='order_cancelled' and earlier.notification_kind='transaction_cancelled'))
            and (stage_time is null or earlier.occurred_at=stage_time)
            and earlier.external_event_id<>entry->>'externalId' and earlier.notified_at is not null)) as repeated_stage
    from stages
  ), added as (
    insert into public.marketplace_message_notifications(workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id,notification_kind,conversation_id,occurred_at,observed_at,notified_at)
    select p_workspace_id,p_connection_id,p_external_account_id,entry->>'externalConversationId',entry->>'externalId',canonical.kind,c.id,(entry->>'occurredAt')::timestamptz,v_observed,
      case when v_had_reference
        and (entry->>'occurredAt')::timestamptz>v_reference.first_observed_at
        and (canonical.kind in ('message','offer_received') or (entry->>'occurredAt')::timestamptz>=v_reference.system_events_since)
        -- Cloudbewertungen besitzt bereits die Profilquelle; lokale Konten erhalten sie im Chat.
        and (canonical.kind<>'feedback_received' or exists(select 1 from public.marketplace_connections feedback_connection
          where feedback_connection.workspace_id=p_workspace_id and feedback_connection.id=p_connection_id and feedback_connection.execution_mode='local'))
        -- „Artikel nicht verfügbar“ folgt nur auf ein erledigtes Angebot und bleibt still im Verlauf.
        and canonical.kind<>'item_unavailable'
        and not canonical.repeated_stage
        and public.marketplace_notification_enabled(p_workspace_id,p_connection_id,public.marketplace_notification_category(canonical.kind),(entry->>'occurredAt')::timestamptz)
        then v_observed end
    from canonical left join public.marketplace_account_entries c on c.workspace_id=p_workspace_id and c.connection_id=p_connection_id and c.kind='conversation' and c.external_id=entry->>'externalConversationId'
    on conflict(workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id) do nothing returning notified_at,conversation_id
  ) select count(*) filter(where notified_at is not null),count(*) filter(where notified_at is not null and conversation_id is not null) into v_count,v_visible from added;
  if v_visible>0 then perform realtime.send('{}'::jsonb,'message_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_message_notifications',true); end if;
  return v_count;
end;
$function$;

create or replace function public.notify_team_sale_activity()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
    when 'marketplace_feedback_notifications' then area:='feedback';label:='Neue Bewertung';
  end case;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,market,area,event,label from public.workspace_members m
    left join public.team_notification_preferences pref on pref.member_id=m.id
    where m.workspace_id=new.workspace_id and market=any(public.team_permissions(m.workspace_id,m.user_id))
      and not (area=any(coalesce(pref.muted,'{}'))) on conflict do nothing;
  return new;
end;
$function$;

create or replace function public.vinted_shipment_has_chat_alert (
  p_notification_id bigint
)
  returns boolean
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  return exists (
    select from public.team_notifications n
    join public.workspace_members m on m.id=n.member_id and m.user_id=(select auth.uid())
    join lateral (
      select d.seller_account_id,d.transaction_id
      from public.vinted_sale_draft_sources d
      where n.category='sales' and d.workspace_id=m.workspace_id
        and d.id=substring(n.event_key from '^vinted_sale_draft_sources:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):[^:]+$')::uuid
      union all
      select v.seller_id,entry.external_id
      from public.vinted_shipments v
      join public.marketplace_account_entries entry on entry.workspace_id=v.workspace_id
        and entry.connection_id=v.connection_id and entry.id=v.sale_id
      where n.category='shipping' and v.workspace_id=m.workspace_id
        and v.id=substring(n.event_key from '^vinted_shipping:([0-9]+):[^:]+$')::bigint
    ) source on true
    join public.marketplace_connections c on c.workspace_id=m.workspace_id
      and c.marketplace='vinted' and c.external_account_id=source.seller_account_id
    join public.marketplace_account_entries sale on sale.workspace_id=c.workspace_id
      and sale.connection_id=c.id and sale.kind='sale' and sale.external_id=source.transaction_id
      and sale.body->>'sellerId'=source.seller_account_id
    join public.marketplace_message_notifications msg on msg.workspace_id=c.workspace_id
      and msg.connection_id=c.id and msg.external_account_id=c.external_account_id
      and msg.external_conversation_id=sale.body->>'externalConversationId'
    where n.id=p_notification_id and n.marketplace='vinted'
      and public.team_has_permission(m.workspace_id,'vinted')
      and msg.notified_at is not null and msg.conversation_id is not null
      and case split_part(n.event_key,':',3)
        when 'sold' then msg.notification_kind='sale_sold'
        when 'shipped' then msg.notification_kind='shipment_sent'
        when 'completed' then msg.notification_kind='order_completed'
        when 'cancelled' then msg.notification_kind in ('order_cancelled','transaction_cancelled')
        when 'relisted' then msg.notification_kind='item_relisted'
        when 'Problem gemeldet' then msg.notification_kind='issue_reported'
        when 'Rücksendung unterwegs' then msg.notification_kind='return_shipped'
        else false end
      -- Bei erneutem Verkauf im selben Chat zählt keine ältere Versandmeldung.
      and case when public.marketplace_publication_time_valid(sale.body->>'occurredAt',sale.observed_at)
        then msg.occurred_at>=(sale.body->>'occurredAt')::timestamptz else true end
      -- Inhaber und Admins haben das eigene Postfach. Andere Mitglieder brauchen
      -- ihre persönliche Kopie. Auch gelesene Chatmeldungen ersetzen den Verkauf.
      and (public.marketplace_can_manage(m.workspace_id) or exists (
        select from public.team_notifications copy where copy.member_id=m.id
          and copy.event_key='marketplace_message_notifications:'||msg.id
      ))
  );
end;
$function$;
