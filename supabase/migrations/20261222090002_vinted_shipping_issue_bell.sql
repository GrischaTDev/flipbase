-- Versandprobleme für berechtigte Mitglieder in der persönlichen Glocke speichern.
-- Die erweiterte Kategorienprüfung ersetzt die bisherige ohne Änderung vorhandener Meldungen.
set local check_function_bodies = off;

alter table "public"."team_notifications"
  drop constraint "team_notifications_category_check";

create or replace function public.vinted_notify_shipping_issue()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
$function$;

revoke all on function "public"."vinted_notify_shipping_issue"() from public, "anon", "authenticated";

alter table "public"."team_notifications"
  add constraint "team_notifications_category_check"
    check ((category = any (array['listings'::text, 'sales'::text, 'messages'::text, 'favorites'::text, 'feedback'::text, 'shipping'::text])));

create trigger vinted_notify_shipping_issue
  after insert or update of issue, shipment_status on public.vinted_shipments
  for each row
  when (((new.issue is not null) or (new.shipment_status = any (array['Problem gemeldet'::text, 'Rücksendung unterwegs'::text]))))
  execute function public.vinted_notify_shipping_issue();

revoke all on function "public"."vinted_notify_shipping_issue"() from "postgres";

grant execute on function "public"."vinted_notify_shipping_issue"() to "postgres";

grant execute on function "public"."vinted_notify_shipping_issue"() to "service_role";
