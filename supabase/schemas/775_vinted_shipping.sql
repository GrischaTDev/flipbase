-- Gemeinsame Einstellungen für alle aktuellen und künftigen Vinted-Konten eines Arbeitsbereichs.
create table public.vinted_workspace_shipping_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  auto_fetch boolean not null default true,
  auto_request boolean not null default false,
  prefer_print boolean not null default true
);
comment on table public.vinted_workspace_shipping_settings is 'Gemeinsame Versandoptionen. Nur eine explizite Freigabe erlaubt die automatische Anforderung von Labels.';
alter table public.vinted_workspace_shipping_settings enable row level security;
revoke all on public.vinted_workspace_shipping_settings from public,anon,authenticated;
grant select,insert,update on public.vinted_workspace_shipping_settings to authenticated;
grant select on public.vinted_workspace_shipping_settings to service_role;
create policy "Verwaltung liest Versandoptionen" on public.vinted_workspace_shipping_settings for select to authenticated
  using (public.marketplace_can_manage(workspace_id));
create policy "Verwaltung speichert Versandoptionen" on public.vinted_workspace_shipping_settings for insert to authenticated
  with check (public.marketplace_can_manage(workspace_id));
create policy "Verwaltung aktualisiert Versandoptionen" on public.vinted_workspace_shipping_settings for update to authenticated
  using (public.marketplace_can_manage(workspace_id)) with check (public.marketplace_can_manage(workspace_id));

-- Ehemalige Kontooptionen bleiben als gesperrter Altbestand erhalten.
create table public.vinted_shipping_settings (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  seller_id text not null,
  auto_fetch boolean not null default true,
  auto_request boolean not null default false,
  prefer_print boolean not null default true,
  allow_qr boolean not null default true,
  sync_status boolean not null default true,
  notify_issues boolean not null default true,
  unique (workspace_id,connection_id,seller_id),
  foreign key (workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade
);
comment on table public.vinted_shipping_settings is 'Frühere Kontooptionen ohne Wirkung auf aktuelle Versandaufträge.';
create table public.vinted_shipments (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  sale_id uuid not null unique,
  seller_id text not null,
  sale_state text not null,
  shipment_status text,
  observed_at timestamptz not null,
  label_pending boolean not null default false,
  issue text,
  foreign key (workspace_id,connection_id,sale_id) references public.marketplace_account_entries(workspace_id,connection_id,id) on delete cascade
);
comment on table public.vinted_shipments is 'Letzter für den Versand übernommener Status. Die Transaktion und die private Datei bleiben an ihrer Quelle.';
create index vinted_shipments_account on public.vinted_shipments(workspace_id,connection_id,seller_id);
create index vinted_label_attempts on public.marketplace_account_actions(entry_id,created_at desc) where kind='shipping_label_request';
alter table public.vinted_shipping_settings enable row level security;
alter table public.vinted_shipments enable row level security;
revoke all on public.vinted_shipments,public.vinted_shipping_settings from public,anon,authenticated;
revoke all on sequence public.vinted_shipments_id_seq,public.vinted_shipping_settings_id_seq from public,anon,authenticated;
grant select on public.vinted_shipments to authenticated;
grant all on public.vinted_shipments,public.vinted_shipping_settings to service_role;
grant usage,select on sequence public.vinted_shipments_id_seq,public.vinted_shipping_settings_id_seq to service_role;

create policy "Versand im freigegebenen Verkauf lesen" on public.vinted_shipments for select to authenticated using (
  exists(select from public.marketplace_connections c where c.workspace_id=vinted_shipments.workspace_id and c.id=vinted_shipments.connection_id
    and c.external_account_id=vinted_shipments.seller_id and c.marketplace='vinted')
  and exists(select from public.marketplace_account_entries e where e.id=vinted_shipments.sale_id and e.kind='sale' and e.body->>'sellerId'=vinted_shipments.seller_id));

-- Ausschließlich aus bestätigten Verkäufen. Kein Vinted-Schreibzugriff im Leseauftrag.
create function public.vinted_schedule_label(p_sale uuid,p_retry boolean default false)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare
  e public.marketplace_account_entries;
  c public.marketplace_connections;
  s public.vinted_workspace_shipping_settings;
  v_profile text; v_actor uuid; v_payload jsonb; v_mode text; v_attempts integer;
begin
  select * into e from public.marketplace_account_entries where id=p_sale and kind='sale';
  if not found or e.body->>'saleState' is distinct from 'sold' or e.external_id !~ '^[1-9][0-9]{0,31}$'
    or coalesce(e.body->>'shipmentId','') !~ '^[1-9][0-9]{0,31}$'
    or coalesce(e.body->>'externalConversationId','') !~ '^[1-9][0-9]{0,31}$' then return; end if;
  select * into c from public.marketplace_connections where id=e.connection_id and workspace_id=e.workspace_id
    and marketplace='vinted' and execution_mode='cloud' and status='connected' and not account_banned and external_account_id=e.body->>'sellerId';
  if not found then return; end if;
  select * into s from public.vinted_workspace_shipping_settings where workspace_id=c.workspace_id;
  if p_retry then v_mode:='retry';
  elsif e.body->>'shippingLabelAction'='available' and coalesce(s.auto_fetch,true) then v_mode:='fetch';
  elsif e.body->>'shippingLabelAction'='order' and s.auto_request then v_mode:='order';
  else return; end if;
  if exists(select from public.marketplace_shipping_labels where workspace_id=c.workspace_id and connection_id=c.id
      and external_transaction_id=e.external_id and external_shipment_id=e.body->>'shipmentId')
    or exists(select from public.marketplace_account_actions where entry_id=e.id and kind='shipping_label_request'
      and state in ('queued','running','outcome_unknown'))
    or (select count(*) from public.marketplace_account_actions where workspace_id=c.workspace_id and connection_id=c.id
      and state in ('queued','running')) >= 50 then return; end if;
  select count(*) into v_attempts from public.marketplace_account_actions where entry_id=e.id and kind='shipping_label_request'
    and payload->>'automation'=v_mode and payload->>'shipmentId'=e.body->>'shipmentId'
    and (v_mode<>'fetch' or created_at>clock_timestamp()-interval '1 hour');
  if v_attempts >= (case when p_retry then 2 else 1 end) then return; end if;
  -- Ein unklarer oder schon begonnener Schreibversuch darf nie automatisch wiederholt werden.
  if v_mode='order' and exists(select from public.marketplace_account_actions where entry_id=e.id
    and kind='shipping_label_request' and write_started_at is not null) then return; end if;
  select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=c.workspace_id and connection_id=c.id;
  v_actor:=public.marketplace_account_owner(c.workspace_id);
  if v_profile is null or v_actor is null or not public.marketplace_account_action_user_authorized(c.workspace_id,v_actor) then return; end if;
  v_payload:=jsonb_build_object('saleId',e.id,'shipmentId',e.body->>'shipmentId','automation',v_mode);
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,
    entry_id,entry_kind,external_id,resource_key,title,is_write,not_before)
  values(c.workspace_id,c.id,v_actor,gen_random_uuid(),encode(pg_catalog.sha256(convert_to(jsonb_build_array('shipping_label_request',v_payload)::text,'utf8')),'hex'),
    'shipping_label_request',v_payload,c.external_account_id,v_profile,e.id,'sale',e.external_id,'shipping_label:'||e.external_id,
    left(coalesce(nullif(e.body->>'title',''),'Verkauf'),500),v_mode='order',
    case when p_retry then clock_timestamp()+case when v_attempts=0 then interval '30 seconds' else interval '3 minutes' end end);
end;
$$;
revoke all on function public.vinted_schedule_label(uuid,boolean) from public,anon,authenticated;
grant execute on function public.vinted_schedule_label(uuid,boolean) to service_role;

-- Die Freigabe gilt nur für dieselbe Transaktion und denselben Versandschein.
create function public.vinted_shipping_plan(p_action_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('shipmentId',e.body->>'shipmentId','mode',case
    when a.payload->>'automation' in ('fetch','retry') or e.body->>'saleState'='shipped' or e.body->>'shippingLabelAction'='available' then 'read'
    when not coalesce(s.prefer_print,true) then 'digital'
    else 'print' end)
  from public.marketplace_account_actions a
  join public.marketplace_connections c on c.workspace_id=a.workspace_id and c.id=a.connection_id and c.external_account_id=a.external_account_id
  join public.marketplace_account_entries e on e.id=a.entry_id and e.workspace_id=a.workspace_id and e.connection_id=a.connection_id and e.kind='sale'
    and e.external_id=a.external_id and e.body->>'sellerId'=c.external_account_id
  left join public.vinted_workspace_shipping_settings s on s.workspace_id=c.workspace_id
  where a.public_id=p_action_id and a.kind='shipping_label_request' and a.state='running' and c.status='connected' and not c.account_banned
    and c.marketplace='vinted' and c.execution_mode='cloud' and e.body->>'saleState' in ('sold','shipped')
    and (not (a.payload ? 'automation') or (
      a.payload->>'shipmentId'=e.body->>'shipmentId' and e.body->>'saleState'='sold'
      and not exists(select from public.marketplace_shipping_labels l where l.workspace_id=c.workspace_id and l.connection_id=c.id
        and l.external_transaction_id=e.external_id and l.external_shipment_id=e.body->>'shipmentId')
      and case a.payload->>'automation'
        when 'fetch' then coalesce(s.auto_fetch,true)
        when 'order' then s.auto_request and a.is_write and e.body->>'shippingLabelAction'='order'
        when 'retry' then coalesce(s.auto_fetch,true) or s.auto_request
        else false end))
$$;
revoke all on function public.vinted_shipping_plan(uuid) from public,anon,authenticated;
grant execute on function public.vinted_shipping_plan(uuid) to service_role;

create function public.vinted_sync_shipment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from public.marketplace_connections c where c.id=new.connection_id and c.workspace_id=new.workspace_id
    and c.marketplace='vinted' and c.external_account_id=new.body->>'sellerId') then return new; end if;
  insert into public.vinted_shipments as v(workspace_id,connection_id,sale_id,seller_id,sale_state,shipment_status,observed_at)
  values(new.workspace_id,new.connection_id,new.id,new.body->>'sellerId',new.body->>'saleState',new.body->>'shipmentStatus',new.observed_at)
  on conflict(sale_id) do update set sale_state=excluded.sale_state,shipment_status=excluded.shipment_status,observed_at=excluded.observed_at,
    seller_id=excluded.seller_id,issue=case when excluded.sale_state='sold' and excluded.seller_id=v.seller_id then v.issue end
  where excluded.observed_at>=v.observed_at;
  if new.body->>'saleState'='sold' then perform public.vinted_schedule_label(new.id); end if;
  return new;
end;
$$;
revoke all on function public.vinted_sync_shipment() from public,anon,authenticated;
create trigger vinted_sync_shipment after insert or update of body,observed_at on public.marketplace_account_entries
for each row when (new.kind='sale' and new.body->>'saleState' in ('sold','shipped','cancelled','relisted','completed'))
execute function public.vinted_sync_shipment();

-- Ein unveränderter Chat bleibt beim Import im Cache. Bereits verfügbare Scheine
-- deshalb auch nach einem erfolgreichen Kontoabgleich rein lesend nachholen.
create function public.vinted_catch_up_labels()
returns trigger language plpgsql security invoker set search_path='' as $$
declare v_sale uuid;
begin
  for v_sale in
    select e.id from public.marketplace_account_entries e
    where e.workspace_id=new.workspace_id and e.connection_id=new.id and e.kind='sale'
      and e.body->>'sellerId'=new.external_account_id and e.body->>'saleState'='sold'
      and e.body->>'shippingLabelAction'='available'
      and not exists (select from public.marketplace_shipping_labels l
        where l.workspace_id=e.workspace_id and l.connection_id=e.connection_id
          and l.external_transaction_id=e.external_id and l.external_shipment_id=e.body->>'shipmentId')
    order by e.sort_at desc
    for update of e skip locked
  loop
    perform public.vinted_schedule_label(v_sale);
  end loop;
  return new;
end;
$$;
revoke all on function public.vinted_catch_up_labels() from public,anon,authenticated;
create trigger vinted_catch_up_labels after update of last_synced_at on public.marketplace_connections
for each row when (new.marketplace='vinted' and new.execution_mode='cloud' and new.status='connected'
  and not new.account_banned and new.last_synced_at is not null
  and (old.last_synced_at is null or new.last_synced_at>old.last_synced_at))
execute function public.vinted_catch_up_labels();

create function public.vinted_refresh_shipments(p_workspace_id uuid,p_connection_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kein Versandzugriff' using errcode='42501'; end if;
  update public.vinted_shipments v set sale_state=e.body->>'saleState',shipment_status=e.body->>'shipmentStatus',observed_at=e.observed_at
    from public.marketplace_account_entries e where v.workspace_id=p_workspace_id and v.connection_id=p_connection_id
    and v.sale_id=e.id and v.seller_id=e.body->>'sellerId' and e.kind='sale' and e.observed_at>=v.observed_at
    and e.body->>'saleState' in ('sold','shipped','cancelled','relisted','completed');
end;
$$;
revoke all on function public.vinted_refresh_shipments(uuid,uuid) from public,anon;
grant execute on function public.vinted_refresh_shipments(uuid,uuid) to authenticated;

create function public.vinted_shipping_options_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_sale uuid;
begin
  if tg_op='UPDATE' and old.workspace_id<>new.workspace_id then
    raise exception 'Arbeitsbereich ist unveränderlich';
  end if;
  if (new.auto_fetch and (tg_op='INSERT' or not old.auto_fetch)) or (new.auto_request and (tg_op='INSERT' or not old.auto_request)) then
    for v_sale in select e.id from public.marketplace_account_entries e
      join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id
      where e.workspace_id=new.workspace_id and c.marketplace='vinted' and c.execution_mode='cloud'
        and e.kind='sale' and e.body->>'sellerId'=c.external_account_id and e.body->>'saleState'='sold'
      order by e.sort_at desc for update of e
      loop perform public.vinted_schedule_label(v_sale); end loop;
  end if;
  return new;
end;
$$;
revoke all on function public.vinted_shipping_options_changed() from public,anon,authenticated;
create trigger vinted_shipping_options_changed after insert or update on public.vinted_workspace_shipping_settings
for each row execute function public.vinted_shipping_options_changed();

create function public.vinted_label_progress()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and old.state=new.state then return new; end if;
  update public.vinted_shipments set label_pending=new.state in ('queued','running'),
    issue=case when new.state='failed' then coalesce(new.error_code,'provider_unavailable')
      when new.state='outcome_unknown' then 'outcome_unknown'
      when new.result->>'outcome'='pending' then 'pending' end
  where sale_id=new.entry_id and workspace_id=new.workspace_id and connection_id=new.connection_id and seller_id=new.external_account_id;
  if new.state='succeeded' and new.result->>'outcome'='pending' then perform public.vinted_schedule_label(new.entry_id,true); end if;
  return new;
end;
$$;
revoke all on function public.vinted_label_progress() from public,anon,authenticated;
create trigger vinted_label_progress after insert or update of state on public.marketplace_account_actions
for each row when (new.kind='shipping_label_request') execute function public.vinted_label_progress();

-- Versandprobleme sind handlungsrelevant und gehören nicht zu den stummschaltbaren Verkaufsnachrichten.
create function public.vinted_notify_shipping_issue()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  problem text;
  label text;
begin
  if new.shipment_status in ('Problem gemeldet','Rücksendung unterwegs')
    and (tg_op='INSERT' or new.shipment_status is distinct from old.shipment_status) then
    problem:=new.shipment_status;
    label:=new.shipment_status;
  elsif new.sale_state='sold' and new.issue is not null
    and (tg_op='INSERT' or new.issue is distinct from old.issue) then
    -- Die ersten Wartezeiten nach der Erstellung lösen noch keinen Alarm aus.
    if new.issue='pending' and (select count(*) from public.marketplace_account_actions a
        where a.entry_id=new.sale_id and a.kind='shipping_label_request'
          and a.payload->>'automation'='retry' and a.state='succeeded')<2 then return new; end if;
    problem:=new.issue;
    label:=case problem
      when 'address_missing' then 'Absenderadresse fehlt'
      when 'address_choice_required' then 'Absenderadresse auswählen'
      when 'phone_required' then 'Telefonnummer fehlt'
      when 'label_choice_required' then 'Versandangaben bestätigen'
      when 'outcome_unknown' then 'Labelanforderung bei Vinted prüfen'
      when 'pending' then 'Versandschein noch nicht verfügbar'
      when 'login_required' then 'Vinted-Anmeldung erforderlich'
      else 'Versandschein konnte nicht erstellt oder abgerufen werden' end;
  else
    return new;
  end if;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,'vinted','shipping','vinted_shipping:'||new.id||':'||problem,label
    from public.workspace_members m
    where m.workspace_id=new.workspace_id and 'vinted'=any(public.team_permissions(m.workspace_id,m.user_id))
    on conflict(member_id,event_key) do nothing;
  return new;
end;
$$;
revoke all on function public.vinted_notify_shipping_issue() from public,anon,authenticated;
create trigger vinted_notify_shipping_issue after insert or update of issue,shipment_status on public.vinted_shipments
for each row when (new.issue is not null or new.shipment_status in ('Problem gemeldet','Rücksendung unterwegs'))
execute function public.vinted_notify_shipping_issue();
