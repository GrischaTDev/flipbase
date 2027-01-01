-- Ablehnungen eigener Käuferangebote beim Postfachabgleich einmalig melden.
-- Die Prüfung von marketplace_message_notifications.external_event_id wird um die
-- interne Ablehnungskennung erweitert. Alle bisherigen Kennungen bleiben gültig.
alter table public.marketplace_message_notifications drop constraint marketplace_message_notifications_external_event_id_check;
alter table public.marketplace_message_notifications add constraint marketplace_message_notifications_external_event_id_check check ((external_event_id ~ '^((message|offer_request_message|offer_rejected):[1-9][0-9]{0,31}|(status_message|action_message|payment_message):([1-9][0-9]{0,31}|event:[0-9a-f]{64}))$'::text)) not valid;
alter table public.marketplace_message_notifications validate constraint marketplace_message_notifications_external_event_id_check;

create or replace function public.marketplace_notification_category(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_kind = 'message' then 'messages'
    when p_kind in ('offer_received','offer_rejected') then 'offers'
    when p_kind in ('sale_sold','purchase_created','order_cancelled','transaction_cancelled','item_relisted','order_suspended','issue_reported') then 'orders'
    when p_kind in ('ready_for_pickup','delivered','order_completed') then p_kind
    when p_kind in ('shipping_label_ready','shipment_sent','return_shipped') then 'shipping'
    when p_kind in ('refund_started','refund_completed','refund_accepted') then 'payments'
    when p_kind in ('feedback_received','feedback_sent') then 'feedback'
    else 'other' end;
$$;
revoke all on function public.marketplace_notification_category(text) from public,anon;
grant execute on function public.marketplace_notification_category(text) to authenticated,service_role;

create or replace function public.marketplace_notification_kind_valid(p_external_id text,p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_kind is not null and case split_part(p_external_id,':',1)
    when 'message' then p_kind='message'
    when 'offer_request_message' then p_kind='offer_received'
    when 'offer_rejected' then p_kind='offer_rejected'
    when 'status_message' then p_kind=any(array['sale_sold','purchase_created','order_cancelled','transaction_cancelled','item_relisted','shipping_label_ready','shipment_sent','ready_for_pickup','delivered','order_completed','order_suspended','issue_reported','refund_started','refund_completed','refund_accepted','return_shipped','feedback_received','feedback_sent','support_closed','item_unavailable','other_status'])
    when 'action_message' then p_kind=any(array['sale_sold','purchase_created','order_cancelled','transaction_cancelled','item_relisted','shipping_label_ready','shipment_sent','ready_for_pickup','delivered','order_completed','order_suspended','issue_reported','refund_started','refund_completed','refund_accepted','return_shipped','feedback_received','feedback_sent','support_closed','item_unavailable','other_status'])
    when 'payment_message' then p_kind=any(array['sale_sold','purchase_created','order_cancelled','transaction_cancelled','item_relisted','shipping_label_ready','shipment_sent','ready_for_pickup','delivered','order_completed','order_suspended','issue_reported','refund_started','refund_completed','refund_accepted','return_shipped','feedback_received','feedback_sent','support_closed','item_unavailable','other_status'])
    else false end;
$$;
revoke all on function public.marketplace_notification_kind_valid(text,text) from public,anon;
grant execute on function public.marketplace_notification_kind_valid(text,text) to authenticated,service_role;

create or replace function public.marketplace_notification_title(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case p_kind
    when 'message' then 'Neue Nachricht'
    when 'offer_received' then 'Neuer Preisvorschlag'
    when 'offer_rejected' then 'Preisvorschlag abgelehnt'
    when 'sale_sold' then 'Artikel verkauft'
    when 'purchase_created' then 'Artikel gekauft'
    when 'order_cancelled' then 'Bestellung storniert'
    when 'transaction_cancelled' then 'Transaktion abgebrochen'
    when 'item_relisted' then 'Artikel wieder eingestellt'
    when 'shipping_label_ready' then 'Versandlabel verfügbar'
    when 'shipment_sent' then 'Sendung verschickt'
    when 'ready_for_pickup' then 'Sendung abholbereit'
    when 'delivered' then 'Sendung zugestellt'
    when 'order_completed' then 'Bestellung abgeschlossen'
    when 'order_suspended' then 'Bestellung unterbrochen'
    when 'issue_reported' then 'Problem gemeldet'
    when 'refund_started' then 'Rückerstattung eingeleitet'
    when 'refund_completed' then 'Rückerstattung abgeschlossen'
    when 'refund_accepted' then 'Rückerstattung angenommen'
    when 'return_shipped' then 'Rücksendung verschickt'
    when 'feedback_received' then 'Neue Bewertung'
    when 'feedback_sent' then 'Bewertung abgegeben'
    when 'support_closed' then 'Supportchat beendet'
    when 'item_unavailable' then 'Artikel nicht verfügbar'
    else 'Status bei Vinted aktualisiert' end;
$$;
revoke all on function public.marketplace_notification_title(text) from public,anon;
grant execute on function public.marketplace_notification_title(text) to authenticated,service_role;

create or replace function public.marketplace_notify_rejected_buyer_offer()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
declare v_notified_at timestamptz;
begin
  insert into public.marketplace_message_notifications(
    workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id,
    notification_kind,conversation_id,occurred_at,observed_at,notified_at)
  select new.workspace_id,new.connection_id,c.external_account_id,chat.external_id,'offer_rejected:' || new.external_id,
    'offer_rejected',chat.id,new.observed_at,new.observed_at,
    -- Die Versandzeit bleibt unverändert. Maßgeblich ist der erste Nachweis der Ablehnung.
    case when new.observed_at>b.first_observed_at and new.observed_at>=b.last_observed_at
      and new.observed_at>=b.system_events_since
      and public.marketplace_notification_enabled(new.workspace_id,new.connection_id,'offers',new.observed_at)
      then new.observed_at end
  from public.marketplace_account_entries chat
  join public.marketplace_connections c on c.workspace_id=chat.workspace_id and c.id=chat.connection_id
  left join public.marketplace_message_notification_baselines b
    on b.workspace_id=c.workspace_id and b.connection_id=c.id and b.external_account_id=c.external_account_id
  where chat.workspace_id=new.workspace_id and chat.connection_id=new.connection_id and chat.id=new.parent_id
    and chat.kind='conversation' and chat.external_id ~ '^[1-9][0-9]{0,31}$'
    and chat.body->>'buyerConversationId'=chat.external_id
    and c.marketplace='vinted' and c.status='connected' and c.external_account_id ~ '^[1-9][0-9]{0,31}$'
  on conflict(workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id)
    do nothing returning notified_at into v_notified_at;
  if v_notified_at is not null then
    perform realtime.send('{}'::jsonb,'message_notifications_changed','workspace:' || new.workspace_id::text || ':marketplace_message_notifications',true);
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_notify_rejected_buyer_offer() from public,anon,authenticated;
create trigger marketplace_notify_rejected_buyer_offer after update of body on public.marketplace_account_entries
for each row when (
  old.kind='message' and new.kind='message' and old.parent_id=new.parent_id
  and old.workspace_id=new.workspace_id and old.connection_id=new.connection_id
  and old.external_id=new.external_id and new.external_id ~ '^[1-9][0-9]{0,31}$'
  and new.observed_at>old.observed_at
  and old.body->>'messageType' in ('offer_request_message','offer_message')
  and new.body->>'messageType' in ('offer_request_message','offer_message')
  and old.body->>'direction'='outbound' and new.body->>'direction'='outbound'
  and lower(old.body->>'offerStatus') in ('pending','10')
  and lower(new.body->>'offerStatus') in ('rejected','declined','30')
) execute function public.marketplace_notify_rejected_buyer_offer();
