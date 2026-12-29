-- Direkte Verhandlungsschritte (Prozent oder Euro), Absicherung gegen bereits angenommene oder verkaufte Angebote
-- und Bereinigung ungültiger wartender Verhandlungsaufträge in der Cloud-Warteschlange.
-- Betroffene Funktionen:
--   public.marketplace_negotiation_discount_valid(jsonb)
--   public.marketplace_negotiation_config_valid(jsonb)
--   public.marketplace_record_negotiation_entry()
--   public.marketplace_cancel_unknown_negotiation_followups()
--   public.marketplace_negotiation_job_valid(public.marketplace_negotiation_jobs)
--   public.marketplace_browser_prepare_work(uuid, bigint, boolean)

create or replace function public.marketplace_negotiation_discount_valid(p_discount jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare v_type text; v_limit numeric; v_value numeric; v_step jsonb; v_step_value numeric; v_previous numeric:=0;
begin
  if p_discount is null or jsonb_typeof(p_discount)<>'object' then return false; end if;
  v_type:=p_discount->>'discountType';
  if v_type='percentage' then v_limit:=50;
  elsif v_type='amount' then v_limit:=500000;
  else return false; end if;
  if jsonb_typeof(p_discount->'discountValue') is distinct from 'number' then return false; end if;
  v_value:=(p_discount->>'discountValue')::numeric;
  if v_value<=0 or v_value>v_limit or trunc(v_value*100)<>v_value*100 then return false; end if;
  if p_discount ? 'stepValues' then
    if jsonb_typeof(p_discount->'stepValues') is distinct from 'array'
      or jsonb_array_length(p_discount->'stepValues') not between 1 and 10 then return false; end if;
    for v_step in select * from jsonb_array_elements(p_discount->'stepValues') loop
      if jsonb_typeof(v_step) is distinct from 'number' then return false; end if;
      v_step_value:=v_step::numeric;
      if v_step_value<=v_previous or v_step_value>v_limit or trunc(v_step_value*100)<>v_step_value*100 then return false; end if;
      v_previous:=v_step_value;
    end loop;
    if round(v_previous*100)<>round(v_value*100) then return false; end if;
  end if;
  return true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end;
$$;

create or replace function public.marketplace_negotiation_config_valid(p_config jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare v_band jsonb; v_stage jsonb; v_event text; v_step jsonb; v_template jsonb; v_previous numeric:=0; v_limit numeric; v_index integer:=0;
begin
  if p_config is null or jsonb_typeof(p_config)<>'object' then return false; end if;
  if not (p_config ?& array['discountType','discountValue','priceBands','stages','delaySeconds','sendOrder','purchaseEnabled','messages'])
    or exists(select 1 from jsonb_object_keys(p_config) field where field<>all(array['discountType','discountValue','priceBands','stages','delaySeconds','sendOrder','purchaseEnabled','messages','stepValues']))
    or not public.marketplace_negotiation_discount_valid(p_config)
    or jsonb_typeof(p_config->'delaySeconds') is distinct from 'number' or (p_config->>'delaySeconds')::numeric not between 0 and 604800
    or trunc((p_config->>'delaySeconds')::numeric)<>(p_config->>'delaySeconds')::numeric
    or coalesce(p_config->>'sendOrder','') not in ('offer_first','message_first') or jsonb_typeof(p_config->'purchaseEnabled') is distinct from 'boolean'
    or jsonb_typeof(p_config->'priceBands') is distinct from 'array' or jsonb_array_length(p_config->'priceBands')>20
    or jsonb_typeof(p_config->'stages') is distinct from 'array' or jsonb_array_length(p_config->'stages') not between 1 and 10
    or jsonb_typeof(p_config->'messages') is distinct from 'object' then return false; end if;
  for v_band in select * from jsonb_array_elements(p_config->'priceBands') loop
    v_index:=v_index+1;
    if jsonb_typeof(v_band)<>'object'
      or not (v_band ?& array['upToCents','discountType','discountValue'])
      or exists(select 1 from jsonb_object_keys(v_band) field where field<>all(array['upToCents','discountType','discountValue','stepValues']))
      or not public.marketplace_negotiation_discount_valid(v_band) then return false; end if;
    if v_band->'upToCents'='null'::jsonb then
      if v_index<>jsonb_array_length(p_config->'priceBands') then return false; end if;
    else
      if jsonb_typeof(v_band->'upToCents') is distinct from 'number' then return false; end if;
      v_limit:=(v_band->>'upToCents')::numeric;
      if v_limit<=v_previous or v_limit>100000000 or trunc(v_limit)<>v_limit then return false; end if;
      v_previous:=v_limit;
    end if;
  end loop;
  v_previous:=0;
  for v_stage in select * from jsonb_array_elements(p_config->'stages') loop
    if jsonb_typeof(v_stage)<>'number' or v_stage::numeric<=v_previous or v_stage::numeric>100 or trunc(v_stage::numeric)<>v_stage::numeric then return false; end if;
    v_previous:=v_stage::numeric;
  end loop;
  if v_previous<>100 or (select count(*) from jsonb_object_keys(p_config->'messages'))<>7 then return false; end if;
  foreach v_event in array array['accepted','counter','final','after_final','after_acceptance','buyer_accepted','purchased'] loop
    if jsonb_typeof(p_config->'messages'->v_event) is distinct from 'array' or jsonb_array_length(p_config->'messages'->v_event)>5 then return false; end if;
    for v_step in select * from jsonb_array_elements(p_config->'messages'->v_event) loop
      if jsonb_typeof(v_step)<>'object' or (select count(*) from jsonb_object_keys(v_step))<>2
        or exists(select 1 from jsonb_object_keys(v_step) field where field<>all(array['templates','delaySeconds']))
        or jsonb_typeof(v_step->'delaySeconds') is distinct from 'number' or (v_step->>'delaySeconds')::numeric not between 0 and 604800
        or trunc((v_step->>'delaySeconds')::numeric)<>(v_step->>'delaySeconds')::numeric
        or jsonb_typeof(v_step->'templates') is distinct from 'array' or jsonb_array_length(v_step->'templates') not between 1 and 10 then return false; end if;
      for v_template in select * from jsonb_array_elements(v_step->'templates') loop
        if jsonb_typeof(v_template)<>'string' or char_length(btrim(v_template#>>'{}')) not between 1 and 2000
          or (v_template#>>'{}') ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then return false; end if;
      end loop;
    end loop;
  end loop;
  return true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end;
$$;

create or replace function public.marketplace_record_negotiation_entry()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare v_settings public.marketplace_negotiation_settings; v_thread public.marketplace_negotiation_threads; v_offer jsonb:=new.body->'negotiationOffer'; v_event jsonb:=new.body->'negotiationEvent'; v_conversation uuid:=new.parent_id; v_item text; v_event_name text; v_action text; v_price bigint; v_original bigint; v_minimum bigint; v_event_offer jsonb; v_rule jsonb; v_band jsonb; v_stage_count integer; v_step_discount bigint;
begin
  perform pg_advisory_xact_lock(91731,1);
  if tg_op='UPDATE' and old.body->'negotiationOffer' is not null and new.body->'negotiationOffer' is distinct from old.body->'negotiationOffer' then
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='source_offer_changed',updated_at=clock_timestamp()
      where workspace_id=new.workspace_id and connection_id=new.connection_id and message_id=new.id and state in ('queued','claimed')
        and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action in ('accept','counter') and confirmed.state='sent'));
  end if;
  -- Ein geschlossenes, reserviertes oder inaktives Inserat stoppt offene Gegenangebote sofort.
  if new.kind='publication'
    and (new.body->'isClosed'='true'::jsonb or new.body->'isReserved'='true'::jsonb
      or (new.body ? 'publicationState' and new.body->>'publicationState' is distinct from 'active')) then
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='inactive_item',updated_at=clock_timestamp()
      where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.state in ('queued','claimed')
        and job.event_name<>'purchased'
        and (job.command->>'itemId'=new.external_id
          or exists(select 1 from public.marketplace_negotiation_threads thread where thread.id=job.thread_id and thread.item_id=new.external_id))
        and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action='accept' and confirmed.state='sent'));
    return null;
  end if;
  -- Ein als verkauft oder abgeschlossen gemeldetes Gespräch beendet offene Verhandlungen.
  if new.kind='conversation'
    and coalesce(new.body->>'transactionStatus','') in ('sold','completed','transaction_completed','Verkauft','Versendet','Transaktion erfolgreich beendet.') then
    update public.marketplace_negotiation_threads set purchased=true
      where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=new.id and not purchased;
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='purchased',updated_at=clock_timestamp()
      where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.conversation_id=new.id
        and job.event_name<>'purchased' and job.state in ('queued','claimed');
    return null;
  end if;
  -- Ein auf Vinted bereits angenommenes Angebot beendet jede laufende Gegenangebots-Warteschlange.
  if new.kind='message'
    and coalesce(new.body->>'messageType','') in ('offer_request_message','offer_message')
    and new.body->>'offerStatus'='accepted' then
    if v_conversation is null then
      select id into v_conversation from public.marketplace_account_entries
        where workspace_id=new.workspace_id and connection_id=new.connection_id and kind='conversation' and external_id=new.body->>'externalConversationId';
    end if;
    if v_conversation is not null then
      update public.marketplace_negotiation_threads set accepted=true
        where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and not accepted;
      update public.marketplace_negotiation_jobs job set state='cancelled',error_code='offer_already_accepted',updated_at=clock_timestamp()
        where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.conversation_id=v_conversation
          and job.state in ('queued','claimed')
          and job.event_name not in ('purchased','after_acceptance')
          and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action='accept' and confirmed.state='sent'));
    end if;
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
  if not v_thread.accepted and exists(select 1 from public.marketplace_account_entries accepted_entry
    where accepted_entry.workspace_id=new.workspace_id and accepted_entry.connection_id=new.connection_id
      and accepted_entry.parent_id=v_conversation and accepted_entry.kind='message'
      and coalesce(accepted_entry.body->>'messageType','') in ('offer_request_message','offer_message')
      and accepted_entry.body->>'offerStatus'='accepted') then
    update public.marketplace_negotiation_threads set accepted=true where id=v_thread.id;
    v_thread.accepted:=true;
  end if;
  if v_thread.purchased or v_thread.transaction_id<>v_offer->>'transactionId' or v_thread.last_offer_id=v_offer->>'offerId' or new.sort_at<=v_thread.last_offer_at
    or exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and source_key='offer:'||(v_offer->>'offerId')) then return null; end if;
  -- Neue Eingänge überspringen keine noch unbestätigte Stufe und lösen keine unbekannten Versuche erneut aus.
  if exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and state in ('sending','outcome_unknown')) then return null; end if;
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='new_offer',updated_at=clock_timestamp() where thread_id=v_thread.id and state in ('queued','claimed');
  update public.marketplace_negotiation_threads set last_offer_at=new.sort_at,last_offer_id=v_offer->>'offerId' where id=v_thread.id;
  v_original:=(v_offer->>'originalPriceCents')::bigint;
  begin v_minimum:=public.marketplace_negotiation_minimum_price(v_original,v_settings.config); exception when sqlstate '22023' then return null; end;
  v_rule:=v_settings.config;
  for v_band in select * from jsonb_array_elements(v_settings.config->'priceBands') loop
    if v_band->'upToCents'='null'::jsonb or v_original<=(v_band->>'upToCents')::bigint then v_rule:=v_band; exit; end if;
  end loop;
  v_stage_count:=case when v_rule ? 'stepValues' then jsonb_array_length(v_rule->'stepValues') else jsonb_array_length(v_settings.config->'stages') end;
  if v_thread.accepted then v_event_name:='after_acceptance';
  elsif (v_offer->>'offeredPriceCents')::bigint>=v_minimum then v_action:='accept'; v_event_name:='accepted';
  elsif v_thread.completed_stages>=v_stage_count then v_event_name:='after_final';
  else
    v_action:='counter';
    if v_rule ? 'stepValues' then
      v_step_discount:=round(case v_rule->>'discountType'
        when 'amount' then (v_rule->'stepValues'->>v_thread.completed_stages)::numeric*100
        else v_original*(v_rule->'stepValues'->>v_thread.completed_stages)::numeric/100 end);
      v_price:=v_original-v_step_discount;
    else
      v_price:=v_original-round((v_original-v_minimum)*(v_settings.config->'stages'->>v_thread.completed_stages)::numeric/100);
    end if;
    v_event_name:=case when v_thread.completed_stages+1=v_stage_count then 'final' else 'counter' end;
  end if;
  perform public.marketplace_negotiation_plan(v_settings,v_thread,'offer:'||(v_offer->>'offerId'),v_offer,v_action,v_event_name,v_price,new.id);
  return null;
end;
$function$;

create or replace function public.marketplace_cancel_unknown_negotiation_followups()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if new.state='outcome_unknown' and old.state is distinct from new.state then
    -- Lokale Folgen bleiben unverändert; Cloudfolgen warten auf einen belegten Ausgang ihres Vorgängers.
    with recursive following as (
      select id from public.marketplace_negotiation_jobs where predecessor_id=new.id
      union all select job.id from public.marketplace_negotiation_jobs job join following on job.predecessor_id=following.id
    ) update public.marketplace_negotiation_jobs set state=case when new.execution_mode='cloud' then state else 'cancelled' end,
      error_code=case when new.execution_mode='cloud' then 'dependency_unresolved' else 'predecessor_not_sent' end,updated_at=clock_timestamp()
      where id in(select id from following) and state in ('queued','claimed');
  elsif new.state in ('cancelled','failed','skipped') and old.state is distinct from new.state then
    -- Abgebrochene oder verworfene Vorgänger dürfen keine abhängigen Folgejobs als „Wartet“ zurücklassen.
    with recursive following as (
      select id from public.marketplace_negotiation_jobs where predecessor_id=new.id
      union all select job.id from public.marketplace_negotiation_jobs job join following on job.predecessor_id=following.id
    ) update public.marketplace_negotiation_jobs set state='cancelled',error_code='predecessor_not_sent',updated_at=clock_timestamp()
      where id in(select id from following) and state in ('queued','claimed');
  end if;
  return null;
end;
$$;

create or replace function public.marketplace_negotiation_job_valid(p_job public.marketplace_negotiation_jobs)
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
  if p_job.event_name<>'purchased' and exists(select 1 from public.marketplace_account_entries conversation
    where conversation.workspace_id=p_job.workspace_id and conversation.connection_id=p_job.connection_id
      and conversation.id=p_job.conversation_id and conversation.kind='conversation'
      and coalesce(conversation.body->>'transactionStatus','') in ('sold','completed','transaction_completed','Verkauft','Versendet','Transaktion erfolgreich beendet.')) then return false; end if;
  if exists(select 1 from public.marketplace_negotiation_threads where id=p_job.thread_id and accepted)
    and (p_job.action<>'message' or (p_job.automated and p_job.source_key like 'offer:%' and p_job.event_name in ('counter','final'))) then return false; end if;
  if p_job.event_name not in ('purchased','after_acceptance')
    and not (p_job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=p_job.thread_id and confirmed.source_key=p_job.source_key and confirmed.action='accept' and confirmed.state='sent'))
    and exists(select 1 from public.marketplace_account_entries accepted_entry
      where accepted_entry.workspace_id=p_job.workspace_id and accepted_entry.connection_id=p_job.connection_id
        and accepted_entry.parent_id=p_job.conversation_id and accepted_entry.kind='message'
        and coalesce(accepted_entry.body->>'messageType','') in ('offer_request_message','offer_message')
        and accepted_entry.body->>'offerStatus'='accepted') then return false; end if;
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

create or replace function public.marketplace_browser_prepare_work(p_worker_id uuid,p_worker_epoch bigint,p_include_scheduled boolean)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  perform public.marketplace_account_actions_recover(p_worker_id,p_worker_epoch);
  perform public.marketplace_account_actions_purge_history();
  -- Je Konto wartet höchstens ein Abruf. Fehlt dem Auftraggeber die Berechtigung, würde sein Auftrag
  -- nie übernommen und alle weiteren Abrufe dieses Kontos aufhalten.
  update public.marketplace_operations o set state='failed',error_code='access',finished_at=clock_timestamp()
    where o.state='queued' and not public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by);
  if p_include_scheduled then perform public.marketplace_sync_prepare_scheduled(); end if;
  perform public.marketplace_expire_cloud_listing_attempts();
  update public.marketplace_local_message_outbox m set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed'));
  update public.marketplace_local_message_outbox m set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed');
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where execution_mode='cloud' and state in ('queued','claimed') and not public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version);
  update public.marketplace_negotiation_jobs j set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed'));
  update public.marketplace_negotiation_jobs j set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed');
  -- Ungültige wartende Verhandlungsaufträge (z. B. nach Angebotsannahme oder Verkauf) sofort beenden,
  -- damit sie weder dauerhaft auf „Wartet“ stehen noch das Gespräch in der Warteschlange blockieren.
  update public.marketplace_negotiation_jobs j set state='cancelled',
    error_code=case when not public.marketplace_negotiation_authorized(j.workspace_id,j.connection_id,j.requested_by,j.execution_mode,j.external_account_id,j.grant_generation,j.cloud_authorization_version)
      then 'authorization_expired' else coalesce(j.error_code,'offer_invalidated') end,
    updated_at=clock_timestamp()
    where j.execution_mode='cloud' and j.state in ('queued','claimed') and j.due_at is not null
      and not public.marketplace_negotiation_job_valid(j)
      and not exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state='outcome_unknown');
  update public.marketplace_negotiation_jobs j set state='cancelled',error_code='predecessor_not_sent',updated_at=clock_timestamp()
    where j.execution_mode='cloud' and j.state in ('queued','claimed')
      and exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state in ('cancelled','failed','skipped'));
  update public.marketplace_favorite_message_events e set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,
    claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed');
  perform public.marketplace_expire_waiting_favorites();
end;
$$;

-- Einmalige Bereinigung bereits hängender ungültiger wartender Verhandlungsaufträge und verwaist wartender Folgeschritte.
update public.marketplace_negotiation_jobs j set state='cancelled',
  error_code=case when not public.marketplace_negotiation_authorized(j.workspace_id,j.connection_id,j.requested_by,j.execution_mode,j.external_account_id,j.grant_generation,j.cloud_authorization_version)
    then 'authorization_expired' else coalesce(j.error_code,'offer_invalidated') end,
  updated_at=clock_timestamp()
  where j.state='queued' and j.due_at is not null
    and not public.marketplace_negotiation_job_valid(j)
    and not exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state='outcome_unknown');

update public.marketplace_negotiation_jobs j set state='cancelled',error_code='predecessor_not_sent',updated_at=clock_timestamp()
  where j.state='queued'
    and exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state in ('cancelled','failed','skipped'));
