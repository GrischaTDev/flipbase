-- Erneuert abgelaufene Geräteadressen und sichert offene Push-Zustellungen.

create or replace function public.web_push_claim (
  p_key_id        text,
  p_allow_all     boolean default false,
  p_pilot_users   uuid[]  default '{}'::uuid[],
  p_pilot_devices uuid[]  default '{}'::uuid[]
)
  returns table (
    id                 uuid,
    binding_generation uuid,
    claim_token        uuid
  )
  language plpgsql
  security definer
  set search_path to ''
  as $function$
begin
 -- Ein abgelaufener letzter Claim wird terminal, auch wenn sein Prozess nie quittiert.
 update public.web_push_deliveries d set status='expired',finished_at=clock_timestamp(),last_error_class='attempt_limit',lease_until=null,claim_token=null
 from public.web_push_events e where e.id=d.event_id and d.status in ('waiting','retry','claimed')
 and (e.expires_at<=clock_timestamp() or (d.attempts>=5 and (d.lease_until is null or d.lease_until<=clock_timestamp())));
 return query
 with candidates as (
  select d.id from public.web_push_deliveries d join public.web_push_devices device on device.id=d.device_id
  join public.web_push_events e on e.id=d.event_id join public.web_push_generations g on g.id=d.binding_generation
  where d.status in ('waiting','retry','claimed') and d.next_attempt_at<=clock_timestamp()
  and (d.lease_until is null or d.lease_until<=clock_timestamp()) and d.attempts<5 and e.expires_at>clock_timestamp()
  and device.active and g.revoked_at is null
  and (p_allow_all or device.user_id=any(p_pilot_users) or device.id=any(p_pilot_devices))
  order by d.next_attempt_at,d.id for update of d,device skip locked limit 4
 )
 update public.web_push_deliveries d set status='claimed',attempts=d.attempts+1,claim_token=extensions.gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds'
 from candidates c where d.id=c.id returning d.id,d.binding_generation,d.claim_token;
 -- Der Schluessel wird vor Send geprueft; falsche Versionen enden ohne Geraeteloeschung.
end;
$function$;

create or replace function public.web_push_cleanup()
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
begin
 with expired as (
  select d.id from public.web_push_deliveries d join public.web_push_events e on e.id=d.event_id
  where d.status in ('waiting','retry','claimed') and e.expires_at<=clock_timestamp()
  order by e.expires_at for update of d skip locked limit 1000
 ) update public.web_push_deliveries d set status='expired',finished_at=clock_timestamp(),last_error_class='event_expiry',lease_until=null,claim_token=null from expired where d.id=expired.id;
 -- Kontrollierte Batches; kompakte Generationstombstones werden niemals geloescht.
 delete from public.web_push_deliveries where id in(select id from public.web_push_deliveries where finished_at<now()-interval '7 days' order by finished_at limit 1000);
 delete from public.web_push_events where id in(select e.id from public.web_push_events e where created_at<now()-interval '30 days' and not exists(select 1 from public.web_push_deliveries where event_id=e.id) order by created_at limit 1000);
 update public.web_push_generations g set revoked_at=d.last_confirmed_at
 from public.web_push_devices d where d.id=g.id and not d.active and g.revoked_at is null and d.last_confirmed_at<now()-interval '30 days';
 delete from public.web_push_devices where id in(select d.id from public.web_push_devices d join public.web_push_generations g on g.id=d.id where not d.active and g.revoked_at<now()-interval '30 days' and not exists(select 1 from public.web_push_deliveries where device_id=d.id) order by g.revoked_at limit 1000);
end;
$function$;

create or replace function public.web_push_enqueue_event (
  p_source_key    text,
  p_workspace_id  uuid,
  p_category      text,
  p_connection_id uuid,
  p_target        jsonb,
  p_device_id     uuid  default NULL::uuid
)
  returns uuid
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_id uuid:=extensions.gen_random_uuid(); v_inserted uuid; v_title text; v_body text; v_kind text;
begin
 if p_category='test' and (p_device_id is null or p_target<>'{"kind":"settings"}'::jsonb or p_connection_id is not null) then raise exception 'Push test target denied' using errcode='22023'; end if;
 v_title:='Flipbase';
 v_body:=case p_category when 'test' then 'Deine Testbenachrichtigung ist angekommen.' when 'message' then 'Du hast eine neue Nachricht.' when 'order' then 'Eine neue Bestellung ist eingegangen.' when 'favorite' then 'Deine Inserate haben neue Favoriten.' when 'connection' then 'Eine Kontoverbindung braucht deine Anmeldung.' end;
 if p_category='message' and p_source_key ~ '^vinted-message:[1-9][0-9]{0,18}$' then
  select coalesce(n.notification_kind,case split_part(n.external_event_id,':',1)
    when 'message' then 'message' when 'offer_request_message' then 'offer_received' else 'other_status' end)
    into v_kind from public.marketplace_message_notifications n
    where n.id::text=substring(p_source_key from 16) and n.workspace_id=p_workspace_id and n.connection_id=p_connection_id
      and p_target=jsonb_build_object('kind','vinted_message','connectionId',n.connection_id,'conversationId',n.conversation_id);
  if found then
   v_title:=public.marketplace_notification_title(v_kind);
   v_body:=case v_kind when 'message' then 'Du hast eine neue Nachricht.'
     when 'offer_received' then 'Du hast einen neuen Preisvorschlag erhalten.'
     else 'Öffne dein Vinted-Postfach für Details.' end;
  end if;
 end if;
 insert into public.web_push_events(id,source_key,workspace_id,category,connection_id,payload)
 values(v_id,p_source_key,p_workspace_id,p_category,p_connection_id,jsonb_build_object('version',1,'eventId',v_id,'workspaceId',p_workspace_id,'category',p_category,'title',v_title,'body',v_body,'target',p_target))
 on conflict(source_key) do nothing returning id into v_inserted;
 if v_inserted is null then
  select id into v_id from public.web_push_events where source_key=p_source_key;
  return v_id;
 end if;
 insert into public.web_push_deliveries(event_id,device_id,binding_generation)
 select v_id,d.id,d.id from public.web_push_devices d join public.web_push_generations g on g.id=d.id
 where g.revoked_at is null and (p_device_id is null or d.id=p_device_id)
 and public.web_push_can_deliver(d.user_id,p_workspace_id,p_category,p_connection_id,d.session_id)
 and (p_category='test' or exists(select 1 from public.web_push_preferences p where p.device_id=d.id and p.workspace_id=p_workspace_id and p_category=any(p.categories)))
 on conflict(event_id,device_id) do nothing;
 return v_id;
end;
$function$;

create or replace function public.web_push_finish (
  p_delivery_id    uuid,
  p_generation     uuid,
  p_claim_token    uuid,
  p_result         text,
  p_retry_after_ms bigint default NULL::bigint
)
  returns boolean
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_delivery public.web_push_deliveries%rowtype; v_expiry timestamptz; v_delay interval; v_status text:=p_result;
begin
 if p_result not in ('accepted','retry','expired','configuration_error') then raise exception 'Push result denied' using errcode='22023'; end if;
 -- Adresswechsel und verspätete 404/410 dürfen sich nicht gegenseitig überholen.
 if p_result='expired' then perform pg_catalog.pg_advisory_xact_lock(470,0); end if;
 select * into v_delivery from public.web_push_deliveries where id=p_delivery_id and binding_generation=p_generation and claim_token=p_claim_token and status='claimed' and lease_until>clock_timestamp() for update;
 if not found then return false; end if;
 select expires_at into v_expiry from public.web_push_events where id=v_delivery.event_id;
 if p_result='retry' then
  v_delay:=case when p_retry_after_ms is not null and p_retry_after_ms>=0 then least(p_retry_after_ms,86400000)*interval '1 millisecond' else (array[30,120,600,1800])[least(v_delivery.attempts,4)]*interval '1 second' end;
  if v_delivery.attempts>=5 or clock_timestamp()+v_delay>=v_expiry then v_status:='expired'; end if;
 end if;
 update public.web_push_deliveries set status=v_status,claim_token=null,lease_until=null,
 next_attempt_at=case when v_status='retry' then least(clock_timestamp()+v_delay,v_expiry) else next_attempt_at end,
 accepted_at=case when v_status='accepted' then clock_timestamp() else accepted_at end,
 finished_at=case when v_status='retry' then null else clock_timestamp() end,
 last_error_class=case when v_status='accepted' then null when v_status='expired' and p_result='retry' then 'attempt_limit' else p_result end
 where id=p_delivery_id;
 if p_result='expired' then
  -- Der Anbieter beendet die Adresse. Ein bewusster Widerruf bleibt gesondert terminal.
  update public.web_push_devices set active=false,last_confirmed_at=clock_timestamp() where id=p_generation and active;
 end if;
 return true;
end;
$function$;

create function public.web_push_renew_subscription (
  p_old_endpoint_hash text,
  p_old_auth          text,
  p_key_id            text,
  p_subscription      jsonb
)
  returns uuid
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
 v_device public.web_push_devices%rowtype;
 v_endpoint text:=p_subscription->>'endpoint';
 v_auth text:=p_subscription->>'auth';
 v_key text:=p_subscription->>'p256dh';
begin
 perform pg_catalog.pg_advisory_xact_lock(470,0);
 select d.* into v_device from public.web_push_devices d
 join public.web_push_generations g on g.id=d.id and g.revoked_at is null
 join auth.sessions s on s.id=d.session_id and s.user_id=d.user_id and (s.not_after is null or s.not_after>now())
 where d.endpoint_fingerprint=p_old_endpoint_hash and d.auth=p_old_auth and d.vapid_key_id=p_key_id
 and not exists(select 1 from public.web_push_devices previous where previous.id<>d.id
  and previous.endpoint_fingerprint=p_old_endpoint_hash and previous.auth=p_old_auth)
 for update of d;
 if not found then
  -- Wiederholung nach verlorener Antwort bestätigt ausschließlich die bereits gespeicherte Adresse.
  select d.id into v_device.id from public.web_push_devices d
  join public.web_push_generations g on g.id=d.id and g.revoked_at is null
  join auth.sessions s on s.id=d.session_id and s.user_id=d.user_id and (s.not_after is null or s.not_after>now())
  where d.endpoint_fingerprint=encode(extensions.digest(v_endpoint,'sha256'),'hex')
  and d.endpoint=v_endpoint and d.auth=v_auth and d.p256dh=v_key and d.active and d.vapid_key_id=p_key_id;
  return v_device.id;
 end if;
 if v_device.endpoint=v_endpoint and v_device.auth=v_auth and v_device.p256dh=v_key then
  return case when v_device.active then v_device.id end;
 end if;
 if exists(select 1 from public.web_push_devices where id<>v_device.id and endpoint=v_endpoint) then return null; end if;
 -- Alte Claims dürfen einen Erfolg oder Fehler der alten Adresse nicht mehr quittieren.
 update public.web_push_deliveries d set status='waiting',attempts=0,claim_token=null,lease_until=null,
  next_attempt_at=clock_timestamp(),last_error_class=null,finished_at=null
 from public.web_push_events e where e.id=d.event_id and d.device_id=v_device.id and e.expires_at>clock_timestamp()
 and (d.status in ('claimed','retry') or (d.status='expired' and d.last_error_class='expired'));
 update public.web_push_devices set active=true,endpoint=v_endpoint,p256dh=v_key,auth=v_auth,
  endpoint_fingerprint=encode(extensions.digest(v_endpoint,'sha256'),'hex'),last_confirmed_at=clock_timestamp()
 where id=v_device.id;
 return v_device.id;
end;
$function$;


revoke all on function public.web_push_renew_subscription(text, text, text, jsonb) from public, anon, authenticated;

grant all on function public.web_push_renew_subscription(text, text, text, jsonb) to service_role;

create or replace function public.web_push_settings (
  p_user_id    uuid,
  p_session_id uuid,
  p_input      jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
 v_api_version integer := coalesce((p_input->>'apiVersion')::integer,1);
 v_action text := p_input->>'action'; v_id uuid; v_workspace uuid;
 v_generation public.web_push_generations%rowtype; v_device public.web_push_devices%rowtype;
 v_categories text[]; v_allowed text[]; v_result jsonb; v_event uuid;
begin
 if v_api_version not in (1,2) then raise exception 'Push API version denied' using errcode='22023'; end if;
 if not exists(select 1 from auth.sessions where id=p_session_id and user_id=p_user_id and (not_after is null or not_after>now())) then raise exception 'Push session denied' using errcode='42501'; end if;
 if v_action in ('register','renew','revoke','preferences','test') then perform pg_catalog.pg_advisory_xact_lock(470,0); end if;
 if v_action='register' then
  v_id:=(p_input->>'generationId')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_id::text,470));
  select * into v_generation from public.web_push_generations where id=v_id for update;
  if found then
   if not public.web_push_hash_equal(v_generation.token_hash,p_input->>'tokenHash') or (v_generation.user_id is not null and v_generation.user_id<>p_user_id) then raise exception 'Push binding denied' using errcode='42501'; end if;
   if v_generation.revoked_at is not null then return jsonb_build_object('deviceId',v_id,'active',false); end if;
   select * into v_device from public.web_push_devices where id=v_id;
   if v_device.user_id is distinct from p_user_id or v_device.session_id is distinct from p_session_id or v_device.installation_id is distinct from (p_input->>'installationId')::uuid or v_device.endpoint is distinct from p_input#>>'{subscription,endpoint}' or v_device.p256dh is distinct from p_input#>>'{subscription,p256dh}' or v_device.auth is distinct from p_input#>>'{subscription,auth}' or v_device.vapid_key_id is distinct from p_input->>'keyId' then raise exception 'Push binding denied' using errcode='42501'; end if;
   return jsonb_build_object('deviceId',v_id,'active',v_device.active);
  end if;
  insert into public.web_push_generations(id,token_hash,user_id) values(v_id,p_input->>'tokenHash',p_user_id);
  -- Nutzerwechsel oder neues Subscription ersetzt vorherige Generationen derselben Installation/Endpunktbindung.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_input->>'installationId',471));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_input#>>'{subscription,endpoint}',472));
  update public.web_push_generations set revoked_at=coalesce(revoked_at,now()) where id in (select id from public.web_push_devices where installation_id=(p_input->>'installationId')::uuid or endpoint=p_input#>>'{subscription,endpoint}');
  update public.web_push_devices set active=false where installation_id=(p_input->>'installationId')::uuid or endpoint=p_input#>>'{subscription,endpoint}';
  insert into public.web_push_devices(id,user_id,session_id,installation_id,endpoint_fingerprint,endpoint,p256dh,auth,vapid_key_id)
  values(v_id,p_user_id,p_session_id,(p_input->>'installationId')::uuid,encode(extensions.digest(p_input#>>'{subscription,endpoint}','sha256'),'hex'),p_input#>>'{subscription,endpoint}',p_input#>>'{subscription,p256dh}',p_input#>>'{subscription,auth}',p_input->>'keyId');
  return jsonb_build_object('deviceId',v_id,'active',true);
 elsif v_action='renew' then
  -- Ein angemeldetes Gerät kann auch nach mehreren Adresswechseln seine bestehende Auswahl weiterverwenden.
  select d.* into v_device from public.web_push_devices d join public.web_push_generations g on g.id=d.id
   where d.id=(p_input->>'deviceId')::uuid and d.user_id=p_user_id and d.session_id=p_session_id
   and d.vapid_key_id=p_input->>'keyId' and g.revoked_at is null and public.web_push_hash_equal(g.token_hash,p_input->>'tokenHash');
  if not found then raise exception 'Push binding denied' using errcode='42501'; end if;
  if not v_device.active and v_device.endpoint=p_input#>>'{subscription,endpoint}'
   and v_device.auth=p_input#>>'{subscription,auth}' and v_device.p256dh=p_input#>>'{subscription,p256dh}' then
   return jsonb_build_object('deviceId',v_device.id,'status','expired');
  end if;
  v_id:=public.web_push_renew_subscription(v_device.endpoint_fingerprint,v_device.auth,v_device.vapid_key_id,p_input->'subscription');
  if v_id is distinct from v_device.id then raise exception 'Push binding denied' using errcode='42501'; end if;
  return jsonb_build_object('deviceId',v_id,'status','active');
 elsif v_action='settings' then
  if p_input ? 'workspaceId' then v_workspace:=(p_input->>'workspaceId')::uuid; end if;
  select * into v_device from public.web_push_devices where user_id=p_user_id and installation_id=(p_input->>'installationId')::uuid order by last_confirmed_at desc,id desc limit 1;
  return jsonb_build_object('binding',case when v_device.id is null then null else jsonb_build_object('deviceId',v_device.id,'active',v_device.active and v_device.session_id=p_session_id,
   'subscriptionExpired',not v_device.active and v_device.session_id=p_session_id and exists(select 1 from public.web_push_generations g where g.id=v_device.id and g.revoked_at is null),
   'keyId',v_device.vapid_key_id) end,'allowedCategories',case when v_workspace is null then '{}'::text[] else array(select category from unnest(public.web_push_allowed_categories(p_user_id,v_workspace)) category where v_api_version=2 or category<>'favorite') end,'preferences',coalesce((select jsonb_agg(jsonb_build_object('workspaceId',workspace_id,'categories',array(select category from unnest(categories) category where v_api_version=2 or category<>'favorite'))) from public.web_push_preferences where device_id=v_device.id and public.user_can_access_workspace(workspace_id,p_user_id)),'[]'::jsonb));
 elsif v_action in ('preferences','revoke','test') then
  v_id:=(p_input->>'deviceId')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_id::text,470));
  select * into v_device from public.web_push_devices where id=v_id and user_id=p_user_id for update;
  if not found then raise exception 'Push device denied' using errcode='42501'; end if;
  if v_action='revoke' then
   -- Authentifizierter Widerruf darf auch eigene Bindungen einer vorherigen Sitzung deaktivieren.
   perform public.web_push_revoke_binding(v_id,(select token_hash from public.web_push_generations where id=v_id));
   return jsonb_build_object('deviceId',v_id,'active',false);
  end if;
  if not v_device.active or v_device.session_id<>p_session_id then raise exception 'Push device denied' using errcode='42501'; end if;
  v_workspace:=(p_input->>'workspaceId')::uuid;
  v_allowed:=public.web_push_allowed_categories(p_user_id,v_workspace);
  if cardinality(v_allowed)=0 then raise exception 'Push workspace denied' using errcode='42501'; end if;
  if v_action='preferences' then
   select coalesce(array_agg(category),'{}'::text[]) into v_categories from jsonb_array_elements_text(p_input->'categories') as category;
   if v_api_version=1 and 'favorite'=any(v_categories) then raise exception 'Push category denied' using errcode='42501'; end if;
   if not v_categories <@ v_allowed then raise exception 'Push category denied' using errcode='42501'; end if;
   insert into public.web_push_preferences(device_id,workspace_id,categories) values(v_id,v_workspace,v_categories) on conflict(device_id,workspace_id) do update set categories=case when v_api_version=1 and 'favorite'=any(public.web_push_preferences.categories) then excluded.categories||array['favorite']::text[] else excluded.categories end;
   return jsonb_build_object('deviceId',v_id,'workspaceId',v_workspace,'categories',v_categories);
  end if;
  if v_device.test_window_at is null or v_device.test_window_at<=now()-interval '1 minute' then v_device.test_count:=0; v_device.test_window_at:=now(); end if;
  if v_device.test_count>=3 then raise exception 'Push test rate limit' using errcode='P0001'; end if;
  -- Task7 implementiert den realen transaktionalen Outboxauftrag; fehlende Function bleibt ein Fehler.
  execute 'select public.web_push_enqueue_test($1,$2)' into v_event using v_id,v_workspace;
  update public.web_push_devices set test_count=v_device.test_count+1,test_window_at=v_device.test_window_at where id=v_id;
  return jsonb_build_object('eventId',v_event,'status','queued');
 end if;
 raise exception 'Push action denied' using errcode='22023';
end;
$function$;