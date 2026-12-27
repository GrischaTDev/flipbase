-- Dauerhafte Pushereignisse und begrenzte Versandauftraege; nur Serverzugriff.
create table public.web_push_events (
 id uuid primary key default extensions.gen_random_uuid(),
 source_key text not null unique check (length(source_key) between 1 and 512),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 category text not null check (category in ('test','message','order','favorite','connection')),
 connection_id uuid,
 payload jsonb not null check (pg_column_size(payload)<=4096 and payload->>'version'='1' and jsonb_typeof(payload->'target')='object'),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default (clock_timestamp()+interval '24 hours')
);
comment on table public.web_push_events is 'Belegte serverseitige Ereignisse; Quelle eindeutig, Inhalt ohne Kundendaten, Aufbewahrung 30 Tage.';
create index web_push_events_workspace_id_idx on public.web_push_events(workspace_id);
create index web_push_events_created_at_idx on public.web_push_events(created_at);
create table public.web_push_deliveries (
 id uuid primary key default extensions.gen_random_uuid(),
 event_id uuid not null references public.web_push_events(id) on delete cascade,
 device_id uuid not null references public.web_push_devices(id) on delete cascade,
 binding_generation uuid not null references public.web_push_generations(id),
 status text not null default 'waiting' check (status in ('waiting','claimed','accepted','retry','expired','configuration_error')),
 attempts integer not null default 0 check (attempts between 0 and 5),
 claim_token uuid,
 lease_until timestamptz,
 next_attempt_at timestamptz not null default clock_timestamp(),
 accepted_at timestamptz,
 finished_at timestamptz,
 last_error_class text,
 created_at timestamptz not null default clock_timestamp(),
 unique(event_id,device_id),
 check (binding_generation=device_id)
);
comment on table public.web_push_deliveries is 'Ein logischer Auftrag je Ereignis und unveraenderlicher Geraetegeneration; Anbieterannahme ist keine Anzeigequittung.';
create index web_push_deliveries_device_id_idx on public.web_push_deliveries(device_id);
create index web_push_deliveries_binding_generation_idx on public.web_push_deliveries(binding_generation);
create index web_push_deliveries_pending_idx on public.web_push_deliveries(next_attempt_at,lease_until) where status in ('waiting','retry','claimed');
create index web_push_deliveries_finished_at_idx on public.web_push_deliveries(finished_at);
alter table public.web_push_events enable row level security;
alter table public.web_push_deliveries enable row level security;
revoke all on public.web_push_events,public.web_push_deliveries from public,anon,authenticated;
grant all on public.web_push_events,public.web_push_deliveries to service_role;

-- Fachereignisse werden in derselben Transaktion wie ihre belegte Quelle aufgenommen.
create or replace function public.web_push_can_deliver(p_user_id uuid,p_workspace_id uuid,p_category text,p_connection_id uuid,p_session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from auth.sessions where id=p_session_id and user_id=p_user_id and (not_after is null or not_after>now()))
 and public.user_can_access_workspace(p_workspace_id,p_user_id)
 and exists(select 1 from public.workspaces where id=p_workspace_id and archived_at is null)
 and case
 when p_category='test' then p_connection_id is null
 when p_category='order' and p_connection_id is null then true
 when p_category in ('message','favorite','connection') and exists(select 1 from public.marketplace_connections where id=p_connection_id and workspace_id=p_workspace_id and marketplace='vinted') then
   exists(select 1 from public.platform_operators where user_id=p_user_id)
   and exists(select 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=p_user_id and role in ('owner','admin'))
 when p_category in ('order','connection') then
   exists(select 1 from public.ebay_connections where id=p_connection_id and workspace_id=p_workspace_id and user_id=p_user_id and external_account_id is not null and status<>'disconnected')
 else false end;
$$;

create function public.web_push_enqueue_event(p_source_key text,p_workspace_id uuid,p_category text,p_connection_id uuid,p_target jsonb,p_device_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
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
$$;

create function public.web_push_enqueue_test(p_device_id uuid,p_workspace_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_device public.web_push_devices%rowtype;
begin
 select * into v_device from public.web_push_devices where id=p_device_id for update;
 if not found or not v_device.active or not public.web_push_can_deliver(v_device.user_id,p_workspace_id,'test',null,v_device.session_id)
 or exists(select 1 from public.web_push_generations where id=p_device_id and revoked_at is not null)
 then raise exception 'Push test denied' using errcode='42501'; end if;
 return public.web_push_enqueue_event('test:'||extensions.gen_random_uuid()::text,p_workspace_id,'test',null,'{"kind":"settings"}',p_device_id);
end;
$$;

create function public.web_push_claim(p_key_id text,p_allow_all boolean default false,p_pilot_users uuid[] default '{}',p_pilot_devices uuid[] default '{}')
returns table(id uuid,binding_generation uuid,claim_token uuid) language plpgsql security definer set search_path = '' as $$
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
$$;

create function public.web_push_authorize(p_delivery_id uuid,p_generation uuid,p_claim_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_delivery public.web_push_deliveries%rowtype; v_device public.web_push_devices%rowtype; v_event public.web_push_events%rowtype;
begin
 select * into v_delivery from public.web_push_deliveries where id=p_delivery_id and binding_generation=p_generation and claim_token=p_claim_token and status='claimed' and lease_until>clock_timestamp() for update;
 if not found then return null; end if;
 select * into v_device from public.web_push_devices where id=p_generation;
 select * into v_event from public.web_push_events where id=v_delivery.event_id;
 if not v_device.active or v_event.expires_at<=clock_timestamp()
 or exists(select 1 from public.web_push_generations where id=p_generation and revoked_at is not null)
 or not public.web_push_can_deliver(v_device.user_id,v_event.workspace_id,v_event.category,v_event.connection_id,v_device.session_id)
 or (v_event.category='message' and v_event.source_key ~ '^vinted-message:[1-9][0-9]{0,18}$' and not exists (
   select 1 from public.marketplace_message_notifications n
   join public.marketplace_connections c on c.workspace_id=n.workspace_id and c.id=n.connection_id and c.external_account_id=n.external_account_id
   where n.id::text=substring(v_event.source_key from 16) and n.workspace_id=v_event.workspace_id and n.connection_id=v_event.connection_id
     and n.notified_at is not null and n.cleared_at is null
     and public.marketplace_notification_enabled(n.workspace_id,n.connection_id,
       public.marketplace_notification_category(coalesce(n.notification_kind,case split_part(n.external_event_id,':',1)
         when 'message' then 'message' when 'offer_request_message' then 'offer_received' else 'other_status' end)),n.occurred_at)
 ))
 or (v_event.category<>'test' and not exists(select 1 from public.web_push_preferences where device_id=p_generation and workspace_id=v_event.workspace_id and v_event.category=any(categories)))
 then
  update public.web_push_deliveries set status='expired',finished_at=clock_timestamp(),last_error_class='permission',lease_until=null,claim_token=null where id=p_delivery_id;
  return null;
 end if;
 return jsonb_build_object('endpoint',v_device.endpoint,'p256dh',v_device.p256dh,'auth',v_device.auth,'keyId',v_device.vapid_key_id,'payload',v_event.payload,'expiresAt',v_event.expires_at);
end;
$$;

create function public.web_push_finish(p_delivery_id uuid,p_generation uuid,p_claim_token uuid,p_result text,p_retry_after_ms bigint default null)
returns boolean language plpgsql security definer set search_path = '' as $$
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
$$;

create function public.web_push_health()
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('waiting',count(*) filter(where status in ('waiting','claimed')),'accepted',count(*) filter(where status='accepted'),'retry',count(*) filter(where status='retry'),'expired',count(*) filter(where status='expired'),'configuration_error',count(*) filter(where status='configuration_error')) from public.web_push_deliveries;
$$;
create function public.web_push_cleanup()
returns void language plpgsql security definer set search_path = '' as $$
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
$$;
revoke all on function public.web_push_can_deliver(uuid,uuid,text,uuid,uuid),public.web_push_enqueue_event(text,uuid,text,uuid,jsonb,uuid),public.web_push_enqueue_test(uuid,uuid),public.web_push_claim(text,boolean,uuid[],uuid[]),public.web_push_authorize(uuid,uuid,uuid),public.web_push_finish(uuid,uuid,uuid,text,bigint),public.web_push_health(),public.web_push_cleanup() from public,anon,authenticated;
grant execute on function public.web_push_can_deliver(uuid,uuid,text,uuid,uuid),public.web_push_enqueue_event(text,uuid,text,uuid,jsonb,uuid),public.web_push_enqueue_test(uuid,uuid),public.web_push_claim(text,boolean,uuid[],uuid[]),public.web_push_authorize(uuid,uuid,uuid),public.web_push_finish(uuid,uuid,uuid,text,bigint),public.web_push_health(),public.web_push_cleanup() to service_role;

-- Der Browser belegt seine alte Adresse mit dem geheimen Auth-Schlüssel des Abos.
-- Die Erneuerung betrifft nur den Transport. Konto, Sitzung und Kategorien bleiben gebunden.
create function public.web_push_renew_subscription(p_old_endpoint_hash text,p_old_auth text,p_key_id text,p_subscription jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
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
$$;
revoke all on function public.web_push_renew_subscription(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.web_push_renew_subscription(text,text,text,jsonb) to service_role;
