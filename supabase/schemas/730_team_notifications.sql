-- Pro Mitgliedschaft eigene Zustände. Nur ausdrücklich erlaubte Verkaufsereignisse kopieren.
create table public.team_notifications (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.workspace_members on delete cascade,
  marketplace text not null,
  category text not null check(category in ('listings','sales','messages','favorites','feedback','shipping')),
  event_key text not null,
  title text not null,
  created_at timestamptz not null default now(),
  read boolean not null default false,
  unique(member_id,event_key)
);
create index team_notifications_recent on public.team_notifications(member_id,created_at desc);
comment on table public.team_notifications is 'Persönliche Glocke je Mitgliedschaft ohne Konto-, Support- oder Abrechnungsdaten.';
alter table public.team_notifications enable row level security;
revoke all on public.team_notifications from public,anon,authenticated;
grant select,update(read),delete on public.team_notifications to authenticated;
create policy "Eigene Meldungen lesen" on public.team_notifications for select to authenticated using(
  exists(select from public.workspace_members m where m.id=member_id and m.user_id=(select auth.uid())
    and public.team_has_permission(m.workspace_id,marketplace)));
create policy "Nur Anbieterereignisse übernehmen" on public.team_notifications for insert to authenticated with check(false);
create policy "Eigene Meldungen markieren" on public.team_notifications for update to authenticated
  using(exists(select from public.workspace_members m where m.id=member_id and m.user_id=(select auth.uid())
    and public.team_has_permission(m.workspace_id,marketplace)))
  with check(exists(select from public.workspace_members m where m.id=member_id and m.user_id=(select auth.uid())
    and public.team_has_permission(m.workspace_id,marketplace)));
create policy "Eigene Meldungen löschen" on public.team_notifications for delete to authenticated using(
  exists(select from public.workspace_members m where m.id=member_id and m.user_id=(select auth.uid())
    and public.team_has_permission(m.workspace_id,marketplace)));

create table public.team_notification_preferences (
  id bigint generated always as identity primary key,
  member_id uuid not null unique references public.workspace_members on delete cascade,
  muted text[] not null default '{}' check(muted<@array['listings','sales','messages','favorites','feedback'])
);
comment on table public.team_notification_preferences is 'Persönlich deaktivierte Meldungen dieses Teamkontos.';
alter table public.team_notification_preferences enable row level security;
revoke all on public.team_notification_preferences from public,anon,authenticated;
grant select,insert,update(muted) on public.team_notification_preferences to authenticated;
create policy "Eigene Auswahl lesen" on public.team_notification_preferences for select to authenticated using(
  member_id in (select id from public.workspace_members where user_id=(select auth.uid())));
create policy "Eigene Auswahl speichern" on public.team_notification_preferences for insert to authenticated with check(
  member_id in (select id from public.workspace_members where user_id=(select auth.uid())));
create policy "Eigene Auswahl ändern" on public.team_notification_preferences for update to authenticated using(
  member_id in (select id from public.workspace_members where user_id=(select auth.uid())))
  with check(member_id in (select id from public.workspace_members where user_id=(select auth.uid())));
create policy "Auswahl mit Mitgliedschaft löschen" on public.team_notification_preferences for delete to authenticated using(false);

create function public.team_notification_settings(p_workspace_id uuid,p_muted text[] default null)
returns text[] language plpgsql security invoker set search_path = '' as $$
declare member uuid;
begin
  select id into strict member from public.workspace_members where user_id=(select auth.uid())
    and workspace_id=p_workspace_id and public.team_role(p_workspace_id) in ('admin','member','owner');
  if p_muted is not null then
    insert into public.team_notification_preferences(member_id,muted) values(member,p_muted)
      on conflict(member_id) do update set muted=excluded.muted;
  end if;
  return coalesce((select muted from public.team_notification_preferences where member_id=member),'{}');
end;
$$;
revoke all on function public.team_notification_settings(uuid,text[]) from public,anon;
grant execute on function public.team_notification_settings(uuid,text[]) to authenticated;

create function public.notify_team_sale_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare market text:='vinted'; area text; label text; event text:=tg_table_name||':'||new.id;
begin
  case tg_table_name
    when 'marketplace_listing_jobs','kleinanzeigen_publication_jobs' then
      -- Bestätigte und noch geprüfte Inserate stehen in den laufenden Aktionen und brauchen keine Meldung.
      if new.state<>'failed' or (tg_op='UPDATE' and old.state=new.state) then return new; end if;
      if tg_table_name='kleinanzeigen_publication_jobs' then market:='kleinanzeigen'; end if;
      area:='listings';
      label:='Inserat fehlgeschlagen';
      event:=event||':'||new.state;
    when 'vinted_sale_draft_sources' then
      if tg_op='UPDATE' and old.sale_state=new.sale_state then return new; end if;
      -- Die Ersatzmeldung darf eine abgewählte Bestellstation nicht erneut melden.
      if exists(select from public.marketplace_connections c where c.workspace_id=new.workspace_id
        and c.marketplace='vinted' and c.external_account_id=new.seller_account_id
        and not public.marketplace_notification_enabled(new.workspace_id,c.id,
          case new.sale_state when 'completed' then 'order_completed' when 'shipped' then 'shipping' else 'orders' end))
      then return new; end if;
      area:='sales';
      label:=case new.sale_state when 'sold' then 'Neuer Verkauf' when 'completed' then 'Verkauf abgeschlossen'
        when 'shipped' then 'Artikel verschickt' when 'relisted' then 'Artikel wieder eingestellt' else 'Verkauf storniert' end;
      event:=event||':'||new.sale_state;
    when 'ebay_sale_notifications' then market:='ebay';area:='sales';label:='Neuer Verkauf';
    when 'marketplace_message_notifications' then
      -- Nur tatsächlich freigegebene, aufgelöste Meldungen weitergeben; stille Verlaufsimporte bleiben verborgen.
      if new.notified_at is null or new.conversation_id is null or new.cleared_at is not null then return new; end if;
      if tg_op='UPDATE' and old.notified_at is not null and old.conversation_id is not null then return new; end if;
      if not exists(select 1 from public.marketplace_connections c
        where c.id=new.connection_id and c.workspace_id=new.workspace_id
          and c.external_account_id=new.external_account_id) then return new; end if;
      area:='messages';
      label:=public.marketplace_notification_title(coalesce(new.notification_kind,'message'));
    when 'marketplace_native_favorite_notifications' then
      if new.cleared or new.evidence_conflict then return new; end if;
      area:='favorites';label:='Neuer Favorit';
    when 'marketplace_feedback_notifications' then
      if new.notified_at is null then return new; end if;
      area:='feedback';label:='Neue Bewertung';
  end case;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,market,area,event,label from public.workspace_members m
    left join public.team_notification_preferences pref on pref.member_id=m.id
    where m.workspace_id=new.workspace_id and market=any(public.team_permissions(m.workspace_id,m.user_id))
      and not (area=any(coalesce(pref.muted,'{}'))) on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.notify_team_sale_activity() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['marketplace_listing_jobs','kleinanzeigen_publication_jobs','vinted_sale_draft_sources',
    'ebay_sale_notifications','marketplace_message_notifications',
    'marketplace_native_favorite_notifications','marketplace_feedback_notifications'] loop
    execute format('create trigger notify_team_sale_activity after insert%s on public.%I for each row execute function public.notify_team_sale_activity()',
      case when t='vinted_sale_draft_sources' then ' or update of sale_state'
        when t like '%jobs' then ' or update of state'
        when t='marketplace_message_notifications' then ' or update of notified_at, conversation_id'
        else '' end,t);
  end loop;
end;
$$;

-- Die Transaktions- und Verkäufer-IDs sind privat. Nur die Übereinstimmung für eine
-- eigene, weiterhin berechtigte Glockenmeldung darf nach außen gelangen.
create function public.vinted_shipment_has_chat_alert(p_notification_id bigint)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select from public.team_notifications n
    join public.workspace_members m on m.id=n.member_id and m.user_id=(select auth.uid())
    join lateral (
      select d.seller_account_id,d.transaction_id
      from public.vinted_sale_draft_sources d
      where n.category='sales' and d.workspace_id=m.workspace_id
        and d.id=substring(n.event_key from '^vinted_sale_draft_sources:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):[^:]+$')::uuid
      union all
      select v.seller_id,entry.external_id
      from public.vinted_shipments v
      join public.marketplace_account_entries entry on entry.workspace_id=v.workspace_id
        and entry.connection_id=v.connection_id and entry.id=v.sale_id
      where n.category='shipping' and v.workspace_id=m.workspace_id
        and v.id=substring(n.event_key from '^vinted_shipping:([0-9]+):[^:]+$')::bigint
    ) source on true
    join public.marketplace_connections c on c.workspace_id=m.workspace_id
      and c.marketplace='vinted' and c.external_account_id=source.seller_account_id
    join public.marketplace_account_entries sale on sale.workspace_id=c.workspace_id
      and sale.connection_id=c.id and sale.kind='sale' and sale.external_id=source.transaction_id
      and sale.body->>'sellerId'=source.seller_account_id
    join public.marketplace_message_notifications msg on msg.workspace_id=c.workspace_id
      and msg.connection_id=c.id and msg.external_account_id=c.external_account_id
      and msg.external_conversation_id=sale.body->>'externalConversationId'
    where n.id=p_notification_id and n.marketplace='vinted'
      and public.team_has_permission(m.workspace_id,'vinted')
      and msg.notified_at is not null and msg.conversation_id is not null
      and case split_part(n.event_key,':',3)
        when 'sold' then msg.notification_kind='sale_sold'
        when 'shipped' then msg.notification_kind='shipment_sent'
        when 'completed' then msg.notification_kind='order_completed'
        when 'cancelled' then msg.notification_kind in ('order_cancelled','transaction_cancelled')
        when 'relisted' then msg.notification_kind='item_relisted'
        when 'Problem gemeldet' then msg.notification_kind='issue_reported'
        when 'Rücksendung unterwegs' then msg.notification_kind='return_shipped'
        else false end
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
end;
$$;
revoke all on function public.vinted_shipment_has_chat_alert(bigint) from public,anon;
grant execute on function public.vinted_shipment_has_chat_alert(bigint) to authenticated;

-- Nur das eigene Ereignis auflösen. Händler- und Transaktionsnummern bleiben privat.
create function public.vinted_team_notification_target(p_notification_id bigint)
returns table(connection_id uuid,conversation_id uuid,feedback_id text,item_image_url text)
language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid; v_key text; v_source text;
begin
  select m.workspace_id,n.event_key into v_workspace,v_key
  from public.team_notifications n join public.workspace_members m on m.id=n.member_id
  where n.id=p_notification_id and n.marketplace='vinted' and m.user_id=(select auth.uid())
    and public.team_has_permission(m.workspace_id,'vinted') and public.team_can_sell(m.workspace_id);
  if not found then return; end if;
  v_source:=split_part(v_key,':',2);
  case split_part(v_key,':',1)
    when 'marketplace_message_notifications' then
      return query
        select c.id,e.id,null::text,coalesce(nullif(e.body->>'itemImageUrl',''),p.body->>'imageUrl')
        from public.marketplace_message_notifications msg
        join public.marketplace_connections c on c.id=msg.connection_id and c.workspace_id=msg.workspace_id
          and c.external_account_id=msg.external_account_id and c.marketplace='vinted'
        join public.marketplace_account_entries e on e.id=msg.conversation_id and e.workspace_id=msg.workspace_id
          and e.connection_id=c.id and e.kind='conversation'
        left join public.marketplace_account_entries p on p.workspace_id=msg.workspace_id and p.connection_id=c.id
          and p.kind='publication' and p.external_id=e.body->>'itemId'
        where msg.id=v_source::bigint and msg.workspace_id=v_workspace and msg.notified_at is not null;
    when 'marketplace_feedback_notifications' then
      return query
        select f.connection_id,null::uuid,f.external_feedback_id,
          public.marketplace_feedback_item_image(f.workspace_id,f.connection_id,f.external_feedback_id)
        from public.marketplace_feedback_notifications f
        where f.id=v_source::bigint and f.workspace_id=v_workspace and f.notified_at is not null;
    when 'marketplace_native_favorite_notifications' then
      return query
        select p.connection_id,null::uuid,null::text,p.body->>'imageUrl'
        from public.marketplace_native_favorite_notifications fav
        join public.marketplace_account_entries p on p.id=fav.entry_id and p.workspace_id=fav.workspace_id
          and p.connection_id=fav.connection_id and p.kind='publication' and p.external_id=fav.item_id
        where fav.id=v_source::uuid and fav.workspace_id=v_workspace and not fav.evidence_conflict;
    when 'vinted_sale_draft_sources','vinted_shipping' then
      return query
        select sale.connection_id,null::uuid,null::text,coalesce(nullif(sale.body->>'imageUrl',''),p.body->>'imageUrl')
        from (
          select e.id from public.vinted_sale_draft_sources d
          join public.marketplace_connections c on c.workspace_id=d.workspace_id and c.marketplace='vinted'
            and c.external_account_id=d.seller_account_id
          join public.marketplace_account_entries e on e.workspace_id=d.workspace_id and e.connection_id=c.id
            and e.kind='sale' and e.external_id=d.transaction_id and e.body->>'sellerId'=d.seller_account_id
          where d.workspace_id=v_workspace and d.id=case when v_key like 'vinted_sale_draft_sources:%' then v_source::uuid end
          union all
          select shipment.sale_id from public.vinted_shipments shipment
          where shipment.workspace_id=v_workspace and shipment.id=case when v_key like 'vinted_shipping:%' then v_source::bigint end
        ) source
        join public.marketplace_account_entries sale on sale.id=source.id and sale.workspace_id=v_workspace and sale.kind='sale'
        left join public.marketplace_account_entries p on p.workspace_id=v_workspace and p.connection_id=sale.connection_id
          and p.kind='publication' and sale.body->>'itemCount'='1' and p.external_id=sale.body#>>'{itemIds,0}'
        limit 1;
    else return;
  end case;
end;
$$;
revoke all on function public.vinted_team_notification_target(bigint) from public,anon;
grant execute on function public.vinted_team_notification_target(bigint) to authenticated;

create function public.list_team_notifications()
returns table(id bigint,workspace_id uuid,marketplace text,category text,title text,created_at timestamptz,read boolean,
  connection_id uuid,conversation_id uuid,feedback_id text,item_image_url text)
language sql stable security invoker set search_path = '' as $$
  select n.id,m.workspace_id,n.marketplace,n.category,n.title,n.created_at,n.read,
    target.connection_id,target.conversation_id,target.feedback_id,target.item_image_url
    from public.workspace_members m cross join lateral (
      select * from public.team_notifications where member_id=m.id
        -- Frühere Meldungen zu bestätigten und geprüften Inseraten bleiben gespeichert, aber ausgeblendet.
        and not (category='listings' and event_key ~ ':(confirmed|outcome_unknown)$')
        and not (marketplace='vinted' and ((category='sales' and event_key like 'vinted_sale_draft_sources:%')
          or (category='shipping' and split_part(event_key,':',3) in ('Problem gemeldet','Rücksendung unterwegs')))
          and public.vinted_shipment_has_chat_alert(id))
        order by created_at desc,id desc limit 50
    ) n
    left join lateral public.vinted_team_notification_target(n.id) target on n.marketplace='vinted'
    where m.user_id=(select auth.uid()) order by n.created_at desc,n.id desc;
$$;
revoke all on function public.list_team_notifications() from public,anon;
grant execute on function public.list_team_notifications() to authenticated;

create policy "Keine allgemeinen Kontomeldungen für Mitarbeiter" on public.app_notifications as restrictive for select to authenticated
  using(public.team_role(workspace_id) in ('owner','admin'));
