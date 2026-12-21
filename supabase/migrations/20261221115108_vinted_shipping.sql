-- Vinted-Versand je Konto, private Versandstände und Aufträge. Aus dem lokalen Schemaabgleich.
SET local check_function_bodies = off;

CREATE TABLE "public"."vinted_shipments" (
  "id"              bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  "workspace_id"    uuid                     NOT NULL,
  "connection_id"   uuid                     NOT NULL,
  "sale_id"         uuid                     NOT NULL,
  "seller_id"       text                     NOT NULL,
  "sale_state"      text                     NOT NULL,
  "shipment_status" text,
  "observed_at"     timestamp with time zone NOT NULL,
  "label_pending"   boolean                  NOT NULL DEFAULT false,
  "issue"           text,
  CONSTRAINT "vinted_shipments_pkey" PRIMARY KEY (id),
  CONSTRAINT "vinted_shipments_sale_id_key" UNIQUE (sale_id)
);

ALTER TABLE "public"."vinted_shipments"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vinted_shipments" FROM "anon";

CREATE TABLE "public"."vinted_shipping_settings" (
  "id"            bigint  GENERATED ALWAYS AS IDENTITY NOT NULL,
  "workspace_id"  uuid    NOT NULL,
  "connection_id" uuid    NOT NULL,
  "seller_id"     text    NOT NULL,
  "auto_fetch"    boolean NOT NULL DEFAULT true,
  "auto_request"  boolean NOT NULL DEFAULT false,
  "prefer_print"  boolean NOT NULL DEFAULT true,
  "allow_qr"      boolean NOT NULL DEFAULT true,
  "sync_status"   boolean NOT NULL DEFAULT true,
  "notify_issues" boolean NOT NULL DEFAULT true,
  CONSTRAINT "vinted_shipping_settings_pkey" PRIMARY KEY (id),
  CONSTRAINT "vinted_shipping_settings_workspace_id_connection_id_seller__key" UNIQUE (workspace_id, connection_id, seller_id)
);

ALTER TABLE "public"."vinted_shipping_settings"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vinted_shipping_settings" FROM "anon";

REVOKE ALL ON SEQUENCE "public"."vinted_shipments_id_seq" FROM "anon";

REVOKE ALL ON SEQUENCE "public"."vinted_shipments_id_seq" FROM "authenticated";

REVOKE ALL ON SEQUENCE "public"."vinted_shipping_settings_id_seq" FROM "anon";

REVOKE ALL ON SEQUENCE "public"."vinted_shipping_settings_id_seq" FROM "authenticated";

CREATE OR REPLACE FUNCTION public.vinted_label_progress()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION "public"."vinted_label_progress"() FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.vinted_refresh_shipments (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kein Versandzugriff' using errcode='42501'; end if;
  update public.vinted_shipments v set sale_state=e.body->>'saleState',shipment_status=e.body->>'shipmentStatus',observed_at=e.observed_at
    from public.marketplace_account_entries e where v.workspace_id=p_workspace_id and v.connection_id=p_connection_id
    and v.sale_id=e.id and v.seller_id=e.body->>'sellerId' and e.kind='sale' and e.observed_at>=v.observed_at
    and e.body->>'saleState' in ('sold','shipped','cancelled','relisted','completed');
end;
$function$;

REVOKE ALL ON FUNCTION "public"."vinted_refresh_shipments"(uuid, uuid) FROM PUBLIC, "anon";

CREATE OR REPLACE FUNCTION public.vinted_schedule_label (
  p_sale  uuid,
  p_retry boolean DEFAULT false
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare
  e public.marketplace_account_entries;
  c public.marketplace_connections;
  s public.vinted_shipping_settings;
  v_profile text; v_actor uuid; v_payload jsonb; v_mode text; v_attempts integer;
begin
  select * into e from public.marketplace_account_entries where id=p_sale and kind='sale';
  if not found or e.body->>'saleState' is distinct from 'sold' or e.external_id !~ '^[1-9][0-9]{0,31}$'
    or coalesce(e.body->>'shipmentId','') !~ '^[1-9][0-9]{0,31}$'
    or coalesce(e.body->>'externalConversationId','') !~ '^[1-9][0-9]{0,31}$' then return; end if;
  select * into c from public.marketplace_connections where id=e.connection_id and workspace_id=e.workspace_id
    and marketplace='vinted' and execution_mode='cloud' and status='connected' and not account_banned and external_account_id=e.body->>'sellerId';
  if not found then return; end if;
  select * into s from public.vinted_shipping_settings where workspace_id=c.workspace_id and connection_id=c.id and seller_id=c.external_account_id;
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

REVOKE ALL ON FUNCTION "public"."vinted_schedule_label"(uuid, boolean) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.vinted_shipping_options_changed()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare v_sale uuid;
begin
  if tg_op='UPDATE' and (old.workspace_id,old.connection_id,old.seller_id) is distinct from (new.workspace_id,new.connection_id,new.seller_id)
    then raise exception 'Kontozuordnung ist unveränderlich'; end if;
  if new.sync_status and (tg_op='INSERT' or not old.sync_status) then perform public.vinted_refresh_shipments(new.workspace_id,new.connection_id); end if;
  if (new.auto_fetch and (tg_op='INSERT' or not old.auto_fetch)) or (new.auto_request and (tg_op='INSERT' or not old.auto_request)) then
    for v_sale in select id from public.marketplace_account_entries where workspace_id=new.workspace_id and connection_id=new.connection_id
      and kind='sale' and body->>'sellerId'=new.seller_id and body->>'saleState'='sold' order by sort_at desc
      loop perform public.vinted_schedule_label(v_sale); end loop;
  end if;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION "public"."vinted_shipping_options_changed"() FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.vinted_shipping_plan (
  p_action_id uuid
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  select jsonb_build_object('shipmentId',e.body->>'shipmentId','mode',case
    when a.payload->>'automation' in ('fetch','retry') or e.body->>'saleState'='shipped' or e.body->>'shippingLabelAction'='available' then 'read'
    when not coalesce(s.allow_qr,true) then 'printOnly'
    when not coalesce(s.prefer_print,true) then 'digital'
    else 'print' end)
  from public.marketplace_account_actions a
  join public.marketplace_connections c on c.workspace_id=a.workspace_id and c.id=a.connection_id and c.external_account_id=a.external_account_id
  join public.marketplace_account_entries e on e.id=a.entry_id and e.workspace_id=a.workspace_id and e.connection_id=a.connection_id and e.kind='sale'
    and e.external_id=a.external_id and e.body->>'sellerId'=c.external_account_id
  left join public.vinted_shipping_settings s on s.workspace_id=c.workspace_id and s.connection_id=c.id and s.seller_id=c.external_account_id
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

REVOKE ALL ON FUNCTION "public"."vinted_shipping_plan"(uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.vinted_sync_shipment()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  if not exists(select from public.marketplace_connections c where c.id=new.connection_id and c.workspace_id=new.workspace_id
    and c.marketplace='vinted' and c.external_account_id=new.body->>'sellerId') then return new; end if;
  insert into public.vinted_shipments as v(workspace_id,connection_id,sale_id,seller_id,sale_state,shipment_status,observed_at)
  values(new.workspace_id,new.connection_id,new.id,new.body->>'sellerId',new.body->>'saleState',new.body->>'shipmentStatus',new.observed_at)
  on conflict(sale_id) do update set sale_state=excluded.sale_state,shipment_status=excluded.shipment_status,observed_at=excluded.observed_at,
    seller_id=excluded.seller_id,issue=case when excluded.sale_state='sold' and excluded.seller_id=v.seller_id then v.issue end
  where excluded.observed_at>=v.observed_at and (excluded.sale_state in ('cancelled','relisted') or v.seller_id<>excluded.seller_id or not exists(
    select from public.vinted_shipping_settings s where s.workspace_id=v.workspace_id and s.connection_id=v.connection_id and s.seller_id=v.seller_id and not s.sync_status));
  if new.body->>'saleState'='sold' then perform public.vinted_schedule_label(new.id); end if;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION "public"."vinted_sync_shipment"() FROM PUBLIC, "anon", "authenticated";

ALTER TABLE "public"."vinted_shipments"
  ADD CONSTRAINT "vinted_shipments_workspace_id_connection_id_sale_id_fkey" FOREIGN KEY (workspace_id, connection_id, sale_id)
    REFERENCES public.marketplace_account_entries(workspace_id, connection_id, id) ON DELETE CASCADE;

ALTER TABLE "public"."vinted_shipping_settings"
  ADD CONSTRAINT "vinted_shipping_settings_workspace_id_connection_id_fkey" FOREIGN KEY (workspace_id, connection_id) REFERENCES public.marketplace_connections(workspace_id, id)
    ON DELETE CASCADE;

CREATE INDEX vinted_label_attempts ON public.marketplace_account_actions USING btree (entry_id, created_at DESC)
  WHERE (kind = 'shipping_label_request'::text);

CREATE INDEX vinted_shipments_account ON public.vinted_shipments USING btree (workspace_id, connection_id, seller_id);

CREATE TRIGGER vinted_label_progress
  AFTER INSERT OR UPDATE OF state ON public.marketplace_account_actions
  FOR EACH ROW
  WHEN ((new.kind = 'shipping_label_request'::text))
  EXECUTE FUNCTION public.vinted_label_progress();

CREATE TRIGGER vinted_sync_shipment
  AFTER INSERT OR UPDATE OF body, observed_at ON public.marketplace_account_entries
  FOR EACH ROW
  WHEN (((new.kind = 'sale'::text) AND ((new.body ->> 'saleState'::text) = ANY (ARRAY['sold'::text, 'shipped'::text, 'cancelled'::text, 'relisted'::text, 'completed'::text]))))
  EXECUTE FUNCTION public.vinted_sync_shipment();

CREATE TRIGGER vinted_shipping_options_changed
  AFTER INSERT OR UPDATE ON public.vinted_shipping_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.vinted_shipping_options_changed();

CREATE POLICY "Versand im freigegebenen Verkauf lesen" ON "public"."vinted_shipments"
  FOR SELECT
  TO "authenticated"
  USING (((EXISTS ( SELECT
   FROM public.marketplace_connections c
  WHERE
    ((c.workspace_id = vinted_shipments.workspace_id) AND (c.id = vinted_shipments.connection_id) AND (c.external_account_id = vinted_shipments.seller_id) AND (c.marketplace =
    'vinted'::text)))) AND (EXISTS ( SELECT
   FROM public.marketplace_account_entries e
  WHERE ((e.id = vinted_shipments.sale_id) AND (e.kind = 'sale'::text) AND ((e.body ->> 'sellerId'::text) = vinted_shipments.seller_id))))));

CREATE POLICY "Versandoptionen freigegebener Konten lesen" ON "public"."vinted_shipping_settings"
  FOR SELECT
  TO "authenticated"
  USING ((EXISTS ( SELECT
   FROM public.marketplace_connections c
  WHERE
    ((c.workspace_id = vinted_shipping_settings.workspace_id) AND (c.id = vinted_shipping_settings.connection_id) AND (c.external_account_id = vinted_shipping_settings.seller_id)
    AND (c.marketplace = 'vinted'::text)))));

CREATE POLICY "Verwaltung legt Versandoptionen an" ON "public"."vinted_shipping_settings"
  FOR INSERT
  TO "authenticated"
  WITH CHECK ((public.marketplace_can_manage(workspace_id) AND (EXISTS ( SELECT
   FROM public.marketplace_connections c
  WHERE
    ((c.workspace_id = vinted_shipping_settings.workspace_id) AND (c.id = vinted_shipping_settings.connection_id) AND (c.external_account_id = vinted_shipping_settings.seller_id)
    AND (c.marketplace = 'vinted'::text) AND (c.execution_mode = 'cloud'::text))))));

CREATE POLICY "Verwaltung ändert Versandoptionen" ON "public"."vinted_shipping_settings"
  FOR UPDATE
  TO "authenticated"
  USING (public.marketplace_can_manage(workspace_id))
  WITH CHECK ((public.marketplace_can_manage(workspace_id) AND (EXISTS ( SELECT
   FROM public.marketplace_connections c
  WHERE
    ((c.workspace_id = vinted_shipping_settings.workspace_id) AND (c.id = vinted_shipping_settings.connection_id) AND (c.external_account_id = vinted_shipping_settings.seller_id)
    AND (c.marketplace = 'vinted'::text) AND (c.execution_mode = 'cloud'::text))))));

COMMENT ON TABLE "public"."vinted_shipments" IS 'Letzter für den Versand übernommener Status. Die Transaktion und die private Datei bleiben an ihrer Quelle.';

COMMENT ON TABLE "public"."vinted_shipping_settings" IS 'Vinted-Versand je Konto. Eine neue Anforderung ist nur nach ausdrücklicher Freigabe erlaubt.';

REVOKE ALL ON FUNCTION "public"."vinted_label_progress"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_label_progress"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_label_progress"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."vinted_refresh_shipments"(uuid, uuid) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."vinted_refresh_shipments"(uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_refresh_shipments"(uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_refresh_shipments"(uuid, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."vinted_schedule_label"(uuid, boolean) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_schedule_label"(uuid, boolean) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_schedule_label"(uuid, boolean) TO "service_role";

REVOKE ALL ON FUNCTION "public"."vinted_shipping_options_changed"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_shipping_options_changed"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_shipping_options_changed"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."vinted_shipping_plan"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_shipping_plan"(uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_shipping_plan"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."vinted_sync_shipment"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_sync_shipment"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."vinted_sync_shipment"() TO "service_role";

REVOKE ALL ON SEQUENCE "public"."vinted_shipments_id_seq" FROM "postgres";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."vinted_shipments_id_seq" TO "postgres";

REVOKE ALL ON SEQUENCE "public"."vinted_shipments_id_seq" FROM "service_role";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."vinted_shipments_id_seq" TO "service_role";

REVOKE ALL ON SEQUENCE "public"."vinted_shipping_settings_id_seq" FROM "postgres";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."vinted_shipping_settings_id_seq" TO "postgres";

REVOKE ALL ON SEQUENCE "public"."vinted_shipping_settings_id_seq" FROM "service_role";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."vinted_shipping_settings_id_seq" TO "service_role";

REVOKE ALL ON TABLE "public"."vinted_shipments" FROM "authenticated";

GRANT SELECT ON TABLE "public"."vinted_shipments" TO "authenticated";

REVOKE ALL ON TABLE "public"."vinted_shipments" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vinted_shipments" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vinted_shipments" TO "service_role";

REVOKE ALL ON TABLE "public"."vinted_shipping_settings" FROM "authenticated";

GRANT INSERT, SELECT, UPDATE ON TABLE "public"."vinted_shipping_settings" TO "authenticated";

REVOKE ALL ON TABLE "public"."vinted_shipping_settings" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vinted_shipping_settings" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vinted_shipping_settings" TO "service_role";

-- Supabase-Standardrechte explizit einschränken.
revoke all on public.vinted_shipments,public.vinted_shipping_settings from public,anon,authenticated;
revoke all on sequence public.vinted_shipments_id_seq,public.vinted_shipping_settings_id_seq from public,anon,authenticated;
grant select on public.vinted_shipments,public.vinted_shipping_settings to authenticated;
grant insert,update on public.vinted_shipping_settings to authenticated;
grant all on public.vinted_shipments,public.vinted_shipping_settings to service_role;
grant usage,select on sequence public.vinted_shipments_id_seq,public.vinted_shipping_settings_id_seq to service_role;
revoke all on function public.vinted_schedule_label(uuid,boolean) from public,anon,authenticated;
grant execute on function public.vinted_schedule_label(uuid,boolean) to service_role;
revoke all on function public.vinted_shipping_plan(uuid) from public,anon,authenticated;
grant execute on function public.vinted_shipping_plan(uuid) to service_role;
revoke all on function public.vinted_sync_shipment() from public,anon,authenticated;
revoke all on function public.vinted_refresh_shipments(uuid,uuid) from public,anon;
grant execute on function public.vinted_refresh_shipments(uuid,uuid) to authenticated;
revoke all on function public.vinted_shipping_options_changed() from public,anon,authenticated;
revoke all on function public.vinted_label_progress() from public,anon,authenticated;

-- Bestehende eindeutige Verkäufe übernehmen. Erst neue Abgleiche starten Aufträge.
insert into public.vinted_shipments(workspace_id,connection_id,sale_id,seller_id,sale_state,shipment_status,observed_at)
select e.workspace_id,e.connection_id,e.id,c.external_account_id,e.body->>'saleState',e.body->>'shipmentStatus',e.observed_at
from public.marketplace_account_entries e join public.marketplace_connections c on c.id=e.connection_id and c.workspace_id=e.workspace_id
where c.marketplace='vinted' and e.kind='sale' and e.body->>'sellerId'=c.external_account_id
  and e.body->>'saleState' in ('sold','shipped','cancelled','relisted','completed')
on conflict(sale_id) do nothing;
