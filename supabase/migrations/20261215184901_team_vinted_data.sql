-- Vinted-Leserechte im Team und schreibfähige Transaktionen für die Freigabeprüfung.
-- Die bestehenden Dateiregeln in storage.objects behalten ihre Pfad- und Statusprüfungen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

set check_function_bodies = false;

alter function public.marketplace_account_action_find(uuid, uuid, uuid) volatile;

alter function public.marketplace_account_action_read(uuid, uuid, uuid) volatile;

alter function public.marketplace_account_actions_read(uuid, uuid) volatile;

create policy "Team liest Vinted-Einträge" on public.marketplace_account_entries
  for select
  to authenticated
  using ((exists ( select 1
   from public.marketplace_connections c
  where ((c.workspace_id = marketplace_account_entries.workspace_id) and (c.id = marketplace_account_entries.connection_id) and (c.marketplace = 'vinted'::text)))));

create policy "Team liest freigegebene Vinted-Konten" on public.marketplace_connections
  for select
  to authenticated
  using (((marketplace = 'vinted'::text) and public.team_can_sell(workspace_id)));

create policy "Team erkennt neu eingestellte Vinted-Artikel" on public.marketplace_reposted_account_entries
  for select
  to authenticated
  using ((exists ( select 1
   from public.marketplace_connections c
  where
    ((c.workspace_id = marketplace_reposted_account_entries.workspace_id) and (c.id = marketplace_reposted_account_entries.connection_id) and (c.marketplace = 'vinted'::text)))));

create policy "Team liest Vinted-Versandscheine" on public.marketplace_shipping_labels
  for select
  to authenticated
  using ((exists ( select 1
   from public.marketplace_connections c
  where ((c.workspace_id = marketplace_shipping_labels.workspace_id) and (c.id = marketplace_shipping_labels.connection_id) and (c.marketplace = 'vinted'::text)))));

alter policy "Abgebrochene Inseratfotos bereinigen" on storage.objects
  using (((bucket_id = 'marketplace-listing-media'::text) and (exists ( select 1
   from public.marketplace_listing_images i
  where ((i.storage_path = objects.name) and (i.state = 'abandoned'::text) and (i.created_by = ( select auth.uid() as uid)) and public.team_can_sell(i.workspace_id))))));

alter policy "Administratoren lesen Versandschein-Dateien" on storage.objects
  using (((bucket_id = 'marketplace-shipping-labels'::text) and (exists ( select 1
   from public.marketplace_shipping_labels l
  where ((l.storage_path = objects.name) and public.team_can_sell(l.workspace_id))))));

alter policy "Eigene Fotomasken im Storage lesen" on storage.objects
  using (((bucket_id = 'marketplace-listing-masks'::text) and (exists ( select 1
   from public.vinted_photo_background_masks m
  where ((m.storage_path = objects.name) and (m.status = 'completed'::text) and public.team_can_sell(m.workspace_id))))));

alter policy "Eigene Inseratfotos hochladen" on storage.objects
  with check (((bucket_id = 'marketplace-listing-media'::text) and (exists ( select 1
   from public.marketplace_listing_images i
  where ((i.storage_path = objects.name) and (i.state = 'pending'::text) and (i.created_by = ( select auth.uid() as uid)) and public.team_can_sell(i.workspace_id))))));

alter policy "Eigene Inseratfotos lesen" on storage.objects
  using (((bucket_id = 'marketplace-listing-media'::text) and (exists ( select 1
   from public.marketplace_listing_images i
  where ((i.storage_path = objects.name) and (i.state = any (array['pending'::text, 'ready'::text, 'abandoned'::text])) and public.team_can_sell(i.workspace_id))))));

alter policy "Eigene Vinted-Mediathekbilder hochladen" on storage.objects
  with check (((bucket_id = 'vinted-media-library'::text) and public.team_can_sell(
case
    when (name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'::text) then
      (split_part(name, '/'::text, 1))::uuid
    else null::uuid
end)));

alter policy "Eigene Vinted-Mediathekbilder lesen" on storage.objects
  using (((bucket_id = 'vinted-media-library'::text) and public.team_can_sell(
case
    when (name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'::text) then
      (split_part(name, '/'::text, 1))::uuid
    else null::uuid
end)));

alter policy "Eigene Vinted-Mediathekbilder löschen" on storage.objects
  using (((bucket_id = 'vinted-media-library'::text) and public.team_can_sell(
case
    when (name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'::text) then
      (split_part(name, '/'::text, 1))::uuid
    else null::uuid
end)));

create or replace function public.marketplace_read_local_messages (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_messages jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted')
    or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='conversation' and id=p_conversation_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  -- Nicht begonnene Aufträge überleben keine abgelaufene oder erneuerte Kontofreigabe.
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where m.workspace_id=p_workspace_id and m.connection_id=p_connection_id and m.execution_mode='local' and m.state in ('queued','claimed')
      and not exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
        where g.workspace_id=m.workspace_id and g.connection_id=m.connection_id and g.revoked_at is null and g.expires_at>clock_timestamp()
          and g.messages_send and g.grant_generation=m.grant_generation and g.external_account_id=m.external_account_id and c.external_account_id=m.external_account_id);
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='sending' and lease_expires_at<=clock_timestamp();
  select coalesce(jsonb_agg(public.marketplace_local_message_public(m) order by m.created_at desc,m.id desc),'[]'::jsonb) into v_messages
    from (select * from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and conversation_id=p_conversation_id order by created_at desc,id desc limit 50) m;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'messages',v_messages);
end;
$function$;
