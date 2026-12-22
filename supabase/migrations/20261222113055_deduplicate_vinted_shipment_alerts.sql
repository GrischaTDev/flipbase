-- Vinted-Versand in der persönlichen Glocke nur einmal anzeigen.
-- Verkaufs- und Chatmeldungen bleiben in team_notifications erhalten.
set local check_function_bodies = off;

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
        and not (marketplace='vinted' and category='sales' and event_key like 'vinted_sale_draft_sources:%:shipped'
          and public.vinted_shipment_has_chat_alert(id))
        order by created_at desc,id desc limit 50
    ) n where m.user_id=(select auth.uid()) order by n.created_at desc,n.id desc;
$function$;

create or replace function public.vinted_shipment_has_chat_alert (
  p_notification_id bigint
)
  returns boolean
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  select exists (
    select from public.team_notifications n
    join public.workspace_members m on m.id=n.member_id and m.user_id=(select auth.uid())
    join public.vinted_sale_draft_sources d on d.workspace_id=m.workspace_id
      and d.id=substring(n.event_key from '^vinted_sale_draft_sources:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):shipped$')::uuid
    join public.marketplace_connections c on c.workspace_id=m.workspace_id
      and c.marketplace='vinted' and c.external_account_id=d.seller_account_id
    join public.marketplace_account_entries sale on sale.workspace_id=c.workspace_id
      and sale.connection_id=c.id and sale.kind='sale' and sale.external_id=d.transaction_id
      and sale.body->>'sellerId'=d.seller_account_id
    join public.marketplace_message_notifications msg on msg.workspace_id=c.workspace_id
      and msg.connection_id=c.id and msg.external_account_id=c.external_account_id
      and msg.external_conversation_id=sale.body->>'externalConversationId'
    where n.id=p_notification_id and n.marketplace='vinted' and n.category='sales'
      and public.team_has_permission(m.workspace_id,'vinted')
      and msg.notification_kind='shipment_sent' and msg.notified_at is not null and msg.conversation_id is not null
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
$function$;

revoke all on function "public"."vinted_shipment_has_chat_alert"(bigint) from public, "anon";

grant execute on function "public"."vinted_shipment_has_chat_alert"(bigint) to "authenticated";

revoke all on function "public"."vinted_shipment_has_chat_alert"(bigint) from "postgres";

grant execute on function "public"."vinted_shipment_has_chat_alert"(bigint) to "postgres";

grant execute on function "public"."vinted_shipment_has_chat_alert"(bigint) to "service_role";
