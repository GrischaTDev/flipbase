-- Zweck: Eine angetippte Favoriten-Pushmeldung öffnet genau den gemeldeten Favoriten statt des neuesten.
-- Betroffen: neue lesende Funktion marketplace_read_favorite_push_target; keine Tabellen- oder Datenänderung.
-- Zuordnung einer angetippten Pushmeldung zu genau ihrem Favoriten. SECURITY DEFINER, weil die
-- Pushereignisse nur dem Server gehören; ohne Verwaltungsrecht oder nach dem Aufräumen kommt null zurück.
create or replace function public.marketplace_read_favorite_push_target(p_workspace_id uuid,p_event_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
 select favorite.id
 from public.web_push_events event
 join public.marketplace_native_favorite_notifications favorite
  on favorite.workspace_id=event.workspace_id and favorite.connection_id=event.connection_id
  and event.source_key='vinted-native-favorite:'||favorite.id::text
 join public.marketplace_connections connection
  on connection.workspace_id=favorite.workspace_id and connection.id=favorite.connection_id
  and connection.external_account_id=favorite.owner_account_id
 where event.id=p_event_id and event.workspace_id=p_workspace_id and event.category='favorite'
  and not favorite.cleared and not favorite.evidence_conflict
  and public.marketplace_can_manage(p_workspace_id);
$$;
revoke all on function public.marketplace_read_favorite_push_target(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_favorite_push_target(uuid,uuid) to authenticated;
