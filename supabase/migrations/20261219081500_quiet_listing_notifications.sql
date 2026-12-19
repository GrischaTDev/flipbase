-- Zweck: Die Glocke meldet nur noch fehlgeschlagene Inserate. Bestätigte und noch geprüfte Inserate stehen in den laufenden Aktionen.
-- Betroffen: Funktionen notify_team_sale_activity und list_team_notifications (Tabelle team_notifications).
-- Keine Tabellen-, Rechte- oder Datenänderung; bereits gespeicherte Meldungen werden nur nicht mehr aufgelistet.

create or replace function public.notify_team_sale_activity()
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
      area:='sales';
      label:=case new.sale_state when 'sold' then 'Neuer Verkauf' when 'completed' then 'Verkauf abgeschlossen'
        when 'shipped' then 'Artikel verschickt' else 'Verkauf storniert' end;
      event:=event||':'||new.sale_state;
    when 'ebay_sale_notifications' then market:='ebay';area:='sales';label:='Neuer Verkauf';
    when 'marketplace_message_notifications' then area:='messages';label:='Neue Nachricht';
    when 'marketplace_favorite_notifications','marketplace_native_favorite_notifications' then area:='favorites';label:='Neuer Favorit';
    when 'marketplace_feedback_notifications' then area:='feedback';label:='Neue Bewertung';
  end case;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,market,area,event,label from public.workspace_members m
    left join public.team_notification_preferences pref on pref.member_id=m.id
    where m.workspace_id=new.workspace_id and market=any(public.team_permissions(m.workspace_id,m.user_id))
      and not (area=any(coalesce(pref.muted,'{}'))) on conflict do nothing;
  return new;
end;
$$;

create or replace function public.list_team_notifications()
returns table(id bigint,workspace_id uuid,marketplace text,category text,title text,created_at timestamptz,read boolean)
language sql stable security invoker set search_path = '' as $$
  select n.id,m.workspace_id,n.marketplace,n.category,n.title,n.created_at,n.read
    from public.workspace_members m cross join lateral (
      select * from public.team_notifications where member_id=m.id
        -- Frühere Meldungen zu bestätigten und geprüften Inseraten bleiben gespeichert, aber ausgeblendet.
        and not (category='listings' and event_key ~ ':(confirmed|outcome_unknown)$')
        order by created_at desc,id desc limit 50
    ) n where m.user_id=(select auth.uid()) order by n.created_at desc,n.id desc;
$$;
