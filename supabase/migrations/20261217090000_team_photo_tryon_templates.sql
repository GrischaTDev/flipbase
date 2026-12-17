begin;

-- Mitarbeiter mit Vinted-Freigabe nutzen das KI-Fotostudio vollständig, also auch
-- gespeicherte Tragebild-Vorlagen. Kontoverwaltung bleibt davon unberührt.
-- Die Bedingungen entsprechen 610 bis auf die Teamprüfung statt marketplace_can_manage.

alter policy "Eigene Tragebild-Vorlagen lesen" on public.marketplace_photo_tryon_templates
  using (public.team_can_sell(workspace_id));

alter policy "Eigene Tragebild-Vorlagen anlegen" on public.marketplace_photo_tryon_templates
  with check (
    public.team_can_sell(workspace_id)
    and split_part(storage_path, '/', 1)::uuid = workspace_id
    and created_by = (select auth.uid())
  );

alter policy "Eigene Tragebild-Vorlagen aktualisieren" on public.marketplace_photo_tryon_templates
  using (public.team_can_sell(workspace_id))
  with check (
    public.team_can_sell(workspace_id)
    and split_part(storage_path, '/', 1)::uuid = workspace_id
  );

alter policy "Eigene Tragebild-Vorlagen löschen" on public.marketplace_photo_tryon_templates
  using (public.team_can_sell(workspace_id));

alter policy "Eigene Tragebild-Vorlagen hochladen" on storage.objects
  with check (
    bucket_id = 'marketplace-listing-tryon-templates'
    and public.team_can_sell(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

alter policy "Eigene Tragebild-Vorlagenbilder lesen" on storage.objects
  using (
    bucket_id = 'marketplace-listing-tryon-templates'
    and public.team_can_sell(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

alter policy "Eigene Tragebild-Vorlagenbilder löschen" on storage.objects
  using (
    bucket_id = 'marketplace-listing-tryon-templates'
    and public.team_can_sell(
      case
        when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
          then split_part(name, '/', 1)::uuid
      end
    )
  );

commit;
