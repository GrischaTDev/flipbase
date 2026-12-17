begin;

-- Die bisher ausgeblendeten lokalen und Cloud-Konten übernehmen die vorhandene
-- gemeinsame Favoritenregel. Geänderte Kontoeinstellungen setzen den Startzeitpunkt
-- neu, damit keine Altereignisse nachträglich zu Versandaufträgen werden.
create function public.marketplace_refresh_connected_favorite_automations()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_connection record;
begin
  perform pg_advisory_xact_lock(91731, 1);
  for v_connection in
    select c.workspace_id, c.id
    from public.marketplace_connections c
    join public.marketplace_vinted_automation_settings rule
      on rule.workspace_id = c.workspace_id and rule.automation = 'favorite_messages' and rule.enabled
    where c.marketplace = 'vinted' and c.status = 'connected' and not c.account_banned
    order by c.workspace_id, c.id
  loop
    perform public.marketplace_apply_vinted_automation(
      v_connection.workspace_id, v_connection.id, 'favorite_messages'
    );
  end loop;
end;
$$;
revoke all on function public.marketplace_refresh_connected_favorite_automations() from public, anon, authenticated, service_role;
select public.marketplace_refresh_connected_favorite_automations();

commit;
