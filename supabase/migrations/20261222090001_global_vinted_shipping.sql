-- Gemeinsame Vinted-Versandoptionen pro Arbeitsbereich. Kontowerte bleiben geschützt erhalten.
set local check_function_bodies = off;

revoke all on table "public"."vinted_shipping_settings" from "authenticated";

drop policy "Versandoptionen freigegebener Konten lesen" on "public"."vinted_shipping_settings";

drop policy "Verwaltung legt Versandoptionen an" on "public"."vinted_shipping_settings";

drop policy "Verwaltung ändert Versandoptionen" on "public"."vinted_shipping_settings";

drop trigger "vinted_shipping_options_changed" on "public"."vinted_shipping_settings";

create table "public"."vinted_workspace_shipping_settings" (
  "workspace_id" uuid    not null,
  "auto_fetch"   boolean not null default true,
  "auto_request" boolean not null default false,
  "prefer_print" boolean not null default true,
  constraint "vinted_workspace_shipping_settings_pkey" primary key (workspace_id)
);

alter table "public"."vinted_workspace_shipping_settings"
  enable row level security;

revoke all on table "public"."vinted_workspace_shipping_settings" from "anon";

create or replace function public.vinted_schedule_label (
  p_sale  uuid,
  p_retry boolean default false
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.vinted_shipping_options_changed()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.vinted_shipping_plan (
  p_action_id uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.vinted_sync_shipment()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
$function$;

alter table "public"."vinted_workspace_shipping_settings"
  add constraint "vinted_workspace_shipping_settings_workspace_id_fkey" foreign key (workspace_id) references public.workspaces(id) on delete cascade;

-- Frühere Freigaben zur Erstellung waren kontogebunden. Die globale Freigabe bleibt zunächst aus.
-- Bei unterschiedlichen Einstellungen haben ein deaktivierter Abruf und ein Druckwunsch Vorrang.
insert into public.vinted_workspace_shipping_settings(workspace_id,auto_fetch,prefer_print)
select c.workspace_id,bool_and(coalesce(s.auto_fetch,true)),bool_or(coalesce(s.prefer_print,true) or not s.allow_qr)
from public.marketplace_connections c
left join public.vinted_shipping_settings s on s.workspace_id=c.workspace_id and s.connection_id=c.id and s.seller_id=c.external_account_id
where c.marketplace='vinted' and c.execution_mode='cloud'
group by c.workspace_id having count(s.id)>0
on conflict (workspace_id) do nothing;

-- Zuvor pausierte Statusstände einmalig aus dem letzten bestätigten Verkauf nachziehen.
update public.vinted_shipments v set sale_state=e.body->>'saleState',shipment_status=e.body->>'shipmentStatus',
  observed_at=e.observed_at,issue=case when e.body->>'saleState'='sold' then v.issue end
from public.marketplace_account_entries e
where v.sale_id=e.id and v.workspace_id=e.workspace_id and v.connection_id=e.connection_id and e.kind='sale'
  and v.seller_id=e.body->>'sellerId' and e.observed_at>=v.observed_at
  and e.body->>'saleState' in ('sold','shipped','cancelled','relisted','completed')
  and exists(select from public.vinted_shipping_settings s where s.workspace_id=v.workspace_id
    and s.connection_id=v.connection_id and s.seller_id=v.seller_id and not s.sync_status);

create trigger vinted_shipping_options_changed
  after insert or update on public.vinted_workspace_shipping_settings
  for each row
  execute function public.vinted_shipping_options_changed();

create policy "Verwaltung aktualisiert Versandoptionen" on "public"."vinted_workspace_shipping_settings"
  for update
  to "authenticated"
  using (public.marketplace_can_manage(workspace_id))
  with check (public.marketplace_can_manage(workspace_id));

create policy "Verwaltung liest Versandoptionen" on "public"."vinted_workspace_shipping_settings"
  for select
  to "authenticated"
  using (public.marketplace_can_manage(workspace_id));

create policy "Verwaltung speichert Versandoptionen" on "public"."vinted_workspace_shipping_settings"
  for insert
  to "authenticated"
  with check (public.marketplace_can_manage(workspace_id));

comment on table "public"."vinted_shipping_settings" is 'Frühere Kontooptionen ohne Wirkung auf aktuelle Versandaufträge.';

comment on table "public"."vinted_workspace_shipping_settings" is 'Gemeinsame Versandoptionen. Nur eine explizite Freigabe erlaubt die automatische Anforderung von Labels.';

revoke all on table "public"."vinted_workspace_shipping_settings" from "authenticated";

grant insert, select, update on table "public"."vinted_workspace_shipping_settings" to "authenticated";

revoke all on table "public"."vinted_workspace_shipping_settings" from "postgres";

grant delete, insert, maintain, references, select, trigger, truncate, update on table "public"."vinted_workspace_shipping_settings" to "postgres";

grant delete, insert, maintain, references, select, trigger, truncate, update on table "public"."vinted_workspace_shipping_settings" to "service_role";
