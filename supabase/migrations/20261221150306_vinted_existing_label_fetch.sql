-- Nach dem Kontoabgleich fehlende Vinted-Versandscheine aus offenen Verkäufen abrufen.
set local check_function_bodies = off;

create or replace function public.vinted_catch_up_labels()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

revoke all on function "public"."vinted_catch_up_labels"() from public, "anon", "authenticated";

create trigger vinted_catch_up_labels
  after update of last_synced_at on public.marketplace_connections
  for each row
  when (((new.marketplace = 'vinted'::text) and (new.execution_mode = 'cloud'::text) and (new.status = 'connected'::text) and (not new.account_banned) and (new.last_synced_at is
    not null) and ((old.last_synced_at is null) or (new.last_synced_at > old.last_synced_at))))
  execute function public.vinted_catch_up_labels();

grant execute on function "public"."vinted_catch_up_labels"() to "service_role";
