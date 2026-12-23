-- Für gespeicherte Zuschnitte nur das fertige JPEG behalten. marketplace_listing_images.superseded_at markiert ersetzte Bilder.
-- marketplace_listing_photo_sources.saved_photo_options und saved_draft_revision schützen andere Ausschnitte und Arbeitsstände.
-- Nur Funktionsdefinitionen werden ersetzt. Die alte Commit-Signatur entfällt zugunsten des optionalen p_is_crop.
-- Die Auftragsansicht wechselt zu PL/pgSQL, damit das aktuelle Titelbild erst bei bestätigten Aufträgen geladen wird.
-- Beide Funktionen werden mit den bisherigen Rechten neu angelegt. Bestehende Bilddaten bleiben unverändert.
set local check_function_bodies = off;

drop function "public"."marketplace_commit_listing_image"(text, bigint, text, text);

drop function "public"."marketplace_listing_job_document"(public.marketplace_listing_jobs);

alter table "public"."marketplace_listing_images"
  add column "superseded_at" timestamp with time zone;

alter table "public"."marketplace_listing_photo_sources"
  add column "saved_draft_revision" bigint;

alter table "public"."marketplace_listing_photo_sources"
  add column "saved_photo_options" jsonb;

create or replace function public.marketplace_apply_listing_crops (
  p_source       public.marketplace_listing_photo_sources,
  p_entry_id     uuid,
  p_replacements jsonb
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_images jsonb := p_source.images;
  v_options jsonb := public.marketplace_listing_source_options(p_source);
  v_revision bigint := p_source.saved_draft_revision;
  v_draft public.marketplace_listing_drafts;
  v_crop record;
  v_origin text;
  v_index integer;
begin
  if v_revision is null then
    select j.draft_revision into v_revision from public.marketplace_listing_jobs j
    where j.draft_id = p_source.draft_id and j.workspace_id = p_source.workspace_id
      and j.connection_id = p_source.connection_id and j.external_account_id = p_source.external_account_id
      and j.external_id = p_source.external_id and j.action = 'publish' and j.state = 'confirmed'
      and j.snapshot->'images' = p_source.images
    order by j.created_at, j.id limit 1;
  end if;
  select d.* into v_draft from public.marketplace_listing_drafts d
  where d.id = p_source.draft_id and d.workspace_id = p_source.workspace_id
    and d.connection_id = p_source.connection_id and d.revision = v_revision
    and not exists (select from public.marketplace_listing_jobs j where j.draft_id = d.id
      and j.state in ('queued','paused','claimed','writing','outcome_unknown'))
  for update;
  for v_crop in
    select old.value as previous, i.id, jsonb_build_object(
      'id', i.id::text, 'storagePath', i.storage_path, 'fileName', i.file_name,
      'mimeType', i.mime_type, 'byteSize', i.byte_size
    ) as image
    from jsonb_array_elements(coalesce(p_source.current_images, p_source.images)) old
    join public.marketplace_listing_images i on i.id = (p_replacements->>(old.value->>'id'))::bigint
    where i.workspace_id = p_source.workspace_id and i.draft_id = p_source.draft_id
      and i.edit_entry_id = p_entry_id and i.state = 'ready' and i.edit_crop is not null
  loop
    -- Bei zuvor reversiblen Zuschnitten existieren noch eine JPEG-Fassung und
    -- ihre Basis. Beide werden erst nach der separaten Referenzprüfung freigegeben.
    v_origin := coalesce(v_crop.previous->>'originalImageId', v_crop.previous->>'id');
    update public.marketplace_listing_images i set superseded_at = clock_timestamp()
    where i.workspace_id = p_source.workspace_id and i.draft_id = p_source.draft_id and i.state = 'ready'
      and (i.edit_entry_id is null or i.edit_entry_id = p_entry_id)
      and ((i.id = (v_crop.previous->>'id')::bigint and i.storage_path = v_crop.previous->>'storagePath')
        or (i.id = v_origin::bigint and (i.storage_path = v_crop.previous#>>'{originalImage,storagePath}'
          or p_source.images @> jsonb_build_array(jsonb_build_object('id', v_origin, 'storagePath', i.storage_path)))));
    select pos::integer - 1 into v_index from jsonb_array_elements(v_images) with ordinality a(img, pos)
      where img->>'id' = v_origin;
    if v_index is not null then
      v_images := jsonb_set(v_images, array[v_index::text], v_crop.image);
      v_options := public.marketplace_drop_photo_option_image(v_options, v_origin);
      if v_origin::bigint = any(v_draft.image_ids) then
        v_draft.image_ids := array_replace(v_draft.image_ids, v_origin::bigint, v_crop.id);
        v_draft.photo_options := public.marketplace_drop_photo_option_image(v_draft.photo_options, v_origin);
      end if;
    end if;
    update public.marketplace_listing_images set edit_crop = null,
      edit_entry_id = case when v_crop.id = any(v_draft.image_ids) then null else edit_entry_id end
    where id = v_crop.id;
  end loop;
  if v_images is distinct from p_source.images then
    update public.marketplace_listing_drafts
      set image_ids = v_draft.image_ids, photo_options = v_draft.photo_options, revision = revision + 1, updated_at = clock_timestamp()
    where id = v_draft.id and image_ids is distinct from v_draft.image_ids
    returning revision into v_revision;
    update public.marketplace_listing_photo_sources
      set images = v_images, saved_photo_options = v_options, saved_draft_revision = v_revision
    where id = p_source.id;
  end if;
end;
$function$;

revoke all on function "public"."marketplace_apply_listing_crops"(public.marketplace_listing_photo_sources, uuid, jsonb) from public, "anon", "authenticated", "service_role";

create or replace function public.marketplace_commit_listing_image (
  p_draft_id          text,
  p_expected_revision bigint,
  p_image_id          text,
  p_replace_image_id  text    default null::text,
  p_is_crop           boolean default false
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_draft public.marketplace_listing_drafts; v_image public.marketplace_listing_images;
begin
  v_draft:=public.marketplace_lock_listing_draft(p_draft_id);
  select * into v_image from public.marketplace_listing_images where id=p_image_id::bigint and draft_id=p_draft_id::bigint and edit_entry_id is null for update;
  if not found or v_image.created_by<>(select auth.uid()) then raise exception 'Kein Zugriff auf diesen Upload.' using errcode='42501'; end if;
  -- Bereits bestätigte Antwort darf erneut gelesen werden, ohne ein Bild doppelt anzuhängen.
  if v_image.state='ready' and p_image_id::bigint=any(v_draft.image_ids) then return public.marketplace_listing_draft_document(v_draft); end if;
  if p_expected_revision is null or v_draft.revision<>p_expected_revision then raise exception 'Der Entwurf wurde inzwischen geändert.' using errcode='40001'; end if;
  if v_image.state<>'pending' or not exists(select 1 from storage.objects o where o.bucket_id='marketplace-listing-media' and o.name=v_image.storage_path and o.metadata->>'mimetype'=v_image.mime_type and o.metadata->>'size'=v_image.byte_size::text) then raise exception 'Der Upload ist noch nicht vollständig.' using errcode='22023'; end if;
  if p_replace_image_id is not null then
    if not (p_replace_image_id::bigint=any(v_draft.image_ids)) then raise exception 'Das zu ersetzende Foto gehört nicht zur aktuellen Auswahl.' using errcode='42501'; end if;
  elsif cardinality(v_draft.image_ids)>=100 then raise exception 'Dieser Entwurf enthält bereits 100 Fotos.' using errcode='22023'; end if;
  -- Nur ein vollständig hochgeladenes JPEG kann einen bisherigen Zuschnitt ablösen.
  if p_is_crop and v_image.mime_type <> 'image/jpeg' then raise exception 'Zuschnitte benötigen eine JPEG-Datei.' using errcode='22023'; end if;
  update public.marketplace_listing_images set state='ready' where id=p_image_id::bigint;
  update public.marketplace_listing_drafts set image_ids=case when p_replace_image_id is null then array_append(image_ids,p_image_id::bigint) else array_replace(image_ids,p_replace_image_id::bigint,p_image_id::bigint) end,
    photo_options=public.marketplace_drop_photo_option_image(photo_options,p_replace_image_id),
    revision=revision+1,updated_at=now() where id=p_draft_id::bigint returning * into v_draft;
  if p_is_crop and p_replace_image_id is not null then
    update public.marketplace_listing_images set superseded_at=clock_timestamp()
    where id=p_replace_image_id::bigint and draft_id=v_draft.id and workspace_id=v_draft.workspace_id and state='ready';
  end if;
  return public.marketplace_listing_draft_document(v_draft);
end;
$function$;

revoke all on function "public"."marketplace_commit_listing_image"(text, bigint, text, text, boolean) from public, "anon";

create or replace function public.marketplace_confirm_listing_edit_photos (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_entry_id      uuid,
  p_external_id   text,
  p_account_id    text,
  p_user_id       uuid,
  p_base          text[],
  p_desired       text[],
  p_replacements  jsonb,
  p_photo_urls    text[],
  p_content       jsonb
)
  returns boolean
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_edit jsonb;
  v_images jsonb;
  v_before text[];
  v_urls text[] := public.marketplace_listing_photo_urls(p_photo_urls);
begin
  if v_urls is null or cardinality(v_urls) is distinct from cardinality(p_desired) then return false; end if;
  v_edit := public.marketplace_listing_edit_photos(
    p_workspace_id, p_connection_id, p_entry_id, p_external_id, p_account_id, p_user_id,
    p_base, p_desired, p_replacements
  );
  if jsonb_array_length(v_edit->'providerUrls') <> cardinality(p_base) then return false; end if;
  v_before := array(select public.marketplace_listing_photo_key(value)
    from jsonb_array_elements_text(v_edit->'providerUrls'));
  if exists (
    select from unnest(p_desired) with ordinality d(id, position)
    where case when p_replacements ? d.id
      then public.marketplace_listing_photo_key(v_urls[d.position]) = any(v_before)
      else public.marketplace_listing_photo_key(v_urls[d.position]) is distinct from v_before[array_position(p_base, d.id)]
    end
  ) then return false; end if;
  select jsonb_agg(a.value order by d.position) into v_images
  from unnest(p_desired) with ordinality d(id, position)
  join jsonb_array_elements((v_edit->'images') || (v_edit->'replacements')) a
    on a.value->>'id' = coalesce(p_replacements->>d.id, d.id);
  if jsonb_array_length(v_images) is distinct from cardinality(p_desired) then return false; end if;
  if not public.marketplace_cache_listing_content(
    p_workspace_id, p_connection_id, p_entry_id, p_external_id, p_content, v_urls
  ) then return false; end if;
  update public.marketplace_listing_images set state = 'ready'
  where id in (select value::bigint from jsonb_each_text(p_replacements))
    and workspace_id = p_workspace_id and edit_entry_id = p_entry_id and state = 'pending';
  if p_replacements <> '{}'::jsonb then
    perform public.marketplace_apply_listing_crops(s, p_entry_id, p_replacements)
    from public.marketplace_listing_photo_sources s
    where s.workspace_id = p_workspace_id and s.connection_id = p_connection_id
      and s.external_account_id = p_account_id and s.external_id = p_external_id;
  end if;
  update public.marketplace_listing_photo_sources
  set current_images = v_images, current_provider_urls = v_urls
  where workspace_id = p_workspace_id and connection_id = p_connection_id
    and external_account_id = p_account_id and external_id = p_external_id;
  return true;
end;
$function$;

create or replace function public.marketplace_listing_job_document (
  p_job public.marketplace_listing_jobs
)
  returns jsonb
  language plpgsql
  stable
  set search_path to ''
  as $function$
declare v_cover jsonb;
begin
  -- Der Auftrag bleibt als Nachweis unverändert. Sein damaliges Titelbild kann
  -- aber durch einen inzwischen bestätigten Zuschnitt bereits ersetzt sein.
  if p_job.state='confirmed' and p_job.action='publish' then
    select coalesce(s.current_images,s.images)->0 into v_cover
    from public.marketplace_listing_photo_sources s where s.workspace_id=p_job.workspace_id
      and s.draft_id=p_job.draft_id and s.connection_id=p_job.connection_id
      and s.external_account_id=p_job.external_account_id and s.external_id=p_job.external_id;
  end if;
  v_cover:=coalesce(v_cover,p_job.snapshot#>'{images,0}');
  return jsonb_build_object('id',p_job.id::text,'workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'draftId',p_job.draft_id::text,
    'draftRevision',p_job.draft_revision,'executionMode',p_job.execution_mode,'externalAccountId',p_job.external_account_id,'action',p_job.action,
    'state',p_job.state,'version',p_job.version,'scheduledAt',coalesce(p_job.relist_publish_at,p_job.scheduled_at),'timeZone',case when coalesce(p_job.relist_publish_at,p_job.scheduled_at) is not null then coalesce(p_job.time_zone,'Europe/Berlin') else null end,'latePolicy',p_job.late_policy,
    'errorCode',p_job.error_code,'stage',p_job.stage,'externalId',p_job.external_id,'providerState',p_job.provider_state,'verifiedAt',p_job.verified_at,'createdAt',p_job.created_at,'updatedAt',p_job.updated_at,'replacesJobId',p_job.replaces_job_id::text,
    'relistEntryId',p_job.relist_entry_id,'relistDeletedAt',(select relist_deleted_at from public.marketplace_listing_drafts where id=p_job.draft_id),'relistDelaySeconds',p_job.relist_delay_seconds,'relistExternalId',p_job.snapshot->>'relistExternalId','itemTitle',p_job.snapshot->'content'->>'title',
    -- Vorschaubild für die Aktionsübersicht: bestätigtes oder bisheriges Vinted-Inserat, sonst erstes Entwurfsfoto.
    'imageUrl',coalesce(
      (select entry.body->>'imageUrl' from public.marketplace_account_entries entry where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id),
      (select entry.body->>'imageUrl' from public.marketplace_account_entries entry where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.snapshot->>'relistExternalId')),
    'coverStoragePath',v_cover->>'storagePath',
    'coverCrop',p_job.snapshot->'photoOptions'->'crops'->(v_cover->>'id'),
    'confirmationPending',case when p_job.state='outcome_unknown' and p_job.action='publish' and p_job.execution_mode='cloud'
      and p_job.provider_result->>'externalAccountId'=p_job.external_account_id
      and (not (p_job.snapshot ? 'relistExternalId') or (p_job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(p_job)))
      and ((p_job.external_id is not null and p_job.external_id is distinct from p_job.snapshot->>'relistExternalId'
        and p_job.external_id=p_job.provider_result->>'externalId' and p_job.error_code in (
          'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
          'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
        or (p_job.external_id is null and p_job.error_code='provider_unconfirmed_save_response'
          and p_job.provider_result ? 'uploadedPhotoFolders'))
      then exists(select 1 from public.marketplace_connections account
        where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
          and account.status='connected' and account.external_account_id=p_job.external_account_id
          and (
            exists(select 1 from public.marketplace_operations op
              where op.workspace_id=account.workspace_id and op.connection_id=account.id and op.state in ('queued','running'))
            -- Vinted kann ein gerade veröffentlichtes Inserat im ersten Abruf noch auslassen.
            -- Bei aktivem Zeitplan den nächsten vollständigen Abgleich abwarten.
            or exists(select 1 from public.marketplace_sync_schedules schedule
              where schedule.workspace_id=account.workspace_id and schedule.connection_id=account.id
                and schedule.enabled and schedule.paused_reason is null
                and schedule.next_due_at <= p_job.finished_at + make_interval(mins=>schedule.interval_minutes+2)
                and statement_timestamp() <= p_job.finished_at + make_interval(mins=>schedule.interval_minutes+2)
                and not exists(select 1 from public.marketplace_operations op
                  where op.workspace_id=account.workspace_id and op.connection_id=account.id
                    and op.state='succeeded' and op.observed_at>p_job.finished_at
                    and op.source_results->'publications'->>'status'='complete'
                  limit 1 offset 1))
          ))
      else false end)
    || (select jsonb_build_object('waitReason',case when blocker.id is not null then 'dependency_unresolved' end,'blockedByActionId',blocker.id)
      from (select public.marketplace_listing_job_blocker(p_job) as id) blocker);
end;
$function$;

revoke all on function "public"."marketplace_listing_job_document"(public.marketplace_listing_jobs) from public, "anon", "authenticated";

create or replace function public.marketplace_listing_source_options (
  p_source public.marketplace_listing_photo_sources
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select coalesce(p_source.saved_photo_options, (select nullif(j.snapshot->'photoOptions', 'null'::jsonb)
  from public.marketplace_listing_jobs j
  where j.draft_id = p_source.draft_id and j.workspace_id = p_source.workspace_id
    and j.connection_id = p_source.connection_id and j.external_account_id = p_source.external_account_id
    and j.external_id = p_source.external_id and j.action = 'publish' and j.state = 'confirmed'
    and j.snapshot->'images' = p_source.images
  order by j.created_at, j.id limit 1))
$function$;

create or replace function public.marketplace_take_superseded_listing_images (
  p_limit integer default 20
)
  returns text[]
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_image public.marketplace_listing_images;
  v_paths text[] := '{}';
begin
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'Ungültige Anzahl Fotos.' using errcode = '22023';
  end if;
  -- Bereits aus Storage entfernte Pfade aus dem kleinen Arbeitsindex nehmen.
  update public.marketplace_listing_images set superseded_at = null where id in (
    select i.id from public.marketplace_listing_images i
    where i.superseded_at is not null and i.state = 'abandoned'
      and not exists (select from storage.objects o where o.bucket_id = 'marketplace-listing-media' and o.name = i.storage_path)
    order by i.superseded_at, i.id limit p_limit for update skip locked
  );
  for v_image in
    select i.* from public.marketplace_listing_images i
    join public.marketplace_listing_drafts d on d.workspace_id = i.workspace_id and d.id = i.draft_id
    join storage.objects o on o.bucket_id = 'marketplace-listing-media' and o.name = i.storage_path
      and o.metadata->>'size' = i.byte_size::text and o.metadata->>'mimetype' = i.mime_type
      and (o.owner_id is null or o.owner_id = i.created_by::text)
    where i.superseded_at is not null and i.state in ('ready','abandoned') and not (i.id = any(d.image_ids))
      and i.storage_path ~ ('^' || i.workspace_id::text || '/' || i.draft_id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$')
    order by i.superseded_at, i.id for update of d, i skip locked
  loop
    -- Nach der Sperre nochmals gegen den aktuellen Stand prüfen. Ein älterer
    -- Auftrag ohne eigene Sicherung kann sein Bild später noch rekonstruieren.
    if exists (select from public.marketplace_listing_drafts d where d.id = v_image.draft_id and v_image.id = any(d.image_ids))
      or exists (
        select from public.marketplace_listing_photo_sources s
        cross join lateral jsonb_array_elements(s.images || coalesce(s.current_images, '[]'::jsonb)) a(img)
        where s.draft_id = v_image.draft_id and (
          v_image.id::text in (img->>'id', img->>'originalImageId', img#>>'{originalImage,id}')
          or v_image.storage_path in (img->>'storagePath', img#>>'{originalImage,storagePath}'))
      ) or exists (
        select from public.marketplace_listing_jobs j
        where j.draft_id = v_image.draft_id and (j.state in ('queued','paused','claimed','writing','outcome_unknown')
          or (j.state = 'confirmed' and not exists (
            select from public.marketplace_listing_photo_sources s
            where s.workspace_id = j.workspace_id and s.draft_id = j.draft_id and s.connection_id = j.connection_id
              and s.external_account_id = j.external_account_id and s.external_id = j.external_id
          )))
          and (j.snapshot->'images' @> jsonb_build_array(jsonb_build_object('id', v_image.id::text))
            or j.snapshot->'images' @> jsonb_build_array(jsonb_build_object('storagePath', v_image.storage_path)))
      ) or exists (
        select from public.marketplace_account_actions a where a.workspace_id = v_image.workspace_id
          and a.kind = 'listing_edit_intent' and a.state in ('queued','running','outcome_unknown')
          and a.payload#>'{intent,photos,base}' ? ('fb:' || v_image.id::text)
      ) then continue; end if;
    update public.marketplace_listing_images set state = 'abandoned', superseded_at = clock_timestamp()
    where id = v_image.id;
    v_paths := array_append(v_paths, v_image.storage_path);
    exit when cardinality(v_paths) = p_limit;
  end loop;
  return v_paths;
end;
$function$;

revoke all on function "public"."marketplace_take_superseded_listing_images"(integer) from public, "anon", "authenticated";

create index marketplace_listing_images_superseded on public.marketplace_listing_images using btree (superseded_at, id)
  where (superseded_at is not null);

comment on table "public"."marketplace_listing_photo_sources" is 'Gesicherte Fotos je Vinted-Inserat. Dauerhafte Zuschnitte ersetzen das Ausgangsfoto, ein Anbieterabgleich verändert die Sicherung nicht.';

revoke all on function "public"."marketplace_apply_listing_crops"(public.marketplace_listing_photo_sources, uuid, jsonb) from "postgres";

grant execute on function "public"."marketplace_apply_listing_crops"(public.marketplace_listing_photo_sources, uuid, jsonb) to "postgres";

grant execute on function "public"."marketplace_commit_listing_image"(text, bigint, text, text, boolean) to "authenticated";

revoke all on function "public"."marketplace_commit_listing_image"(text, bigint, text, text, boolean) from "postgres";

grant execute on function "public"."marketplace_commit_listing_image"(text, bigint, text, text, boolean) to "postgres";

grant execute on function "public"."marketplace_commit_listing_image"(text, bigint, text, text, boolean) to "service_role";

revoke all on function "public"."marketplace_listing_job_document"(public.marketplace_listing_jobs) from "postgres";

grant execute on function "public"."marketplace_listing_job_document"(public.marketplace_listing_jobs) to "postgres";

grant execute on function "public"."marketplace_listing_job_document"(public.marketplace_listing_jobs) to "service_role";

revoke all on function "public"."marketplace_take_superseded_listing_images"(integer) from "postgres";

grant execute on function "public"."marketplace_take_superseded_listing_images"(integer) to "postgres";

grant execute on function "public"."marketplace_take_superseded_listing_images"(integer) to "service_role";
