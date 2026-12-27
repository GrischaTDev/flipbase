-- Zweck: Alles, was in einem Arbeitsbereich mit Vinted-Konten geschieht, gilt für das ganze Konto.
-- Wer etwas auslöst, bleibt nur als Vermerk gespeichert (requested_by/created_by) und entscheidet nicht über die Verarbeitung.
-- Betroffen: marketplace_operations, marketplace_listing_jobs, marketplace_account_actions, marketplace_local_message_outbox,
-- marketplace_listing_images, marketplace_listing_permissions, marketplace_cloud_message_permissions, marketplace_sync_schedules.
-- Keine Tabellen- oder Datenänderung. Lokale Verbindungen über die Browser-Erweiterung bleiben an den freigegebenen Browser gebunden.

-- Auftraggeber eines Kontoabrufs ist der Inhaber. Nur wenn sein Zugang nicht gilt, trägt ein berechtigter Verwalter den Abruf.
create or replace function public.marketplace_sync_actor(p_workspace_id uuid)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v_owner uuid:=public.marketplace_account_owner(p_workspace_id);
begin
  if v_owner is not null and public.marketplace_sync_authorization_valid(p_workspace_id,v_owner) then return v_owner; end if;
  return (select auth.uid());
end;
$$;
revoke all on function public.marketplace_sync_actor(uuid) from public,anon,authenticated;
grant execute on function public.marketplace_sync_actor(uuid) to service_role;
create policy "Sellers read account operations" on public.marketplace_operations
for select to authenticated using (public.team_can_sell(workspace_id));
