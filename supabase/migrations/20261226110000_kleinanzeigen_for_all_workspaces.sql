-- Zweck: Kleinanzeigen läuft über die Browser-Erweiterung des Nutzers und steht deshalb jedem
-- gültigen Flipbase-Zugang offen, auch der kostenlosen Beta. Bisher verlangten die Funktionen
-- dasselbe bezahlte Paket wie Vinted-Cloud-Konten.
-- Betroffen: 19 Funktionen kleinanzeigen_*; statt marketplace_sync_authorization_valid gilt
-- marketplace_workspace_authorization_valid. Keine Tabellen, Daten oder Ausführungsrechte.
CREATE OR REPLACE FUNCTION public.kleinanzeigen_claim_sync(p_workspace_id uuid, p_connection_id bigint, p_token_hash text, p_generation bigint, p_run_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_session jsonb; v_run public.kleinanzeigen_sync_runs; v_token text;
begin
 v_session:=public.kleinanzeigen_extension_session(p_workspace_id,p_connection_id,p_token_hash,p_generation);
 -- Betreiber-Not-Aus: kein neuer Abgleich, solange Kleinanzeigen abgeschaltet ist.
 if not public.platform_feature_enabled('kleinanzeigen') then raise exception 'Kleinanzeigen ist vorübergehend geschlossen.' using errcode='55000'; end if;
 select * into v_run from public.kleinanzeigen_sync_runs where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_run_id for update;
 if not found or v_run.state<>'queued' or v_run.lease_until<=clock_timestamp() or v_run.grant_generation<>p_generation
  or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_run.requested_by)
  or not public.marketplace_local_extension_user_valid(v_run.requested_by) then raise exception 'Abgleich nicht übernehmbar.' using errcode='55000'; end if;
 v_token:=encode(extensions.gen_random_bytes(32),'hex');
 update public.kleinanzeigen_sync_runs set state='reading',claim_token_hash=encode(extensions.digest(v_token,'sha256'),'hex'),lease_until=least((v_session->>'expiresAt')::timestamptz,clock_timestamp()+interval '2 minutes') where id=v_run.id;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'runId',v_run.id::text,'claimToken',v_token,'generation',p_generation,'externalAccountId',v_session->>'externalAccountId','nextCursor','page:1');
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_complete_transfer_images(p_workspace_id uuid, p_listing_id uuid, p_expected_revision bigint, p_user_id uuid, p_photos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_listing public.listings;v_photo jsonb;v_position integer:=0;v_source jsonb;
begin
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Bildübernahme nicht freigegeben.' using errcode='42501';end if;
 select * into v_listing from public.listings where id=p_listing_id and workspace_id=p_workspace_id and source_reference is not null for update;
 if not found then raise exception 'Entwurf nicht verfügbar.' using errcode='42501';end if;
 if p_expected_revision is distinct from v_listing.revision or v_listing.status<>'prepared' or v_listing.transfer_images_complete or exists(select 1 from public.listing_images where listing_id=p_listing_id) then raise exception 'Fassung oder Bilder inzwischen geändert.' using errcode='40001';end if;
 select public.kleinanzeigen_saved_publication_source(p_workspace_id, e.connection_id, e.external_id) into v_source from public.marketplace_account_entries e where e.workspace_id=p_workspace_id and e.connection_id::text=v_listing.source_reference->>'connectionId' and e.id::text=v_listing.source_reference->>'entryId' and e.external_id=v_listing.source_reference->>'externalId' and e.kind='publication';
 if v_source is null or encode(extensions.digest(v_source::text,'sha256'),'hex') is distinct from v_listing.source_reference->>'fingerprint' then raise exception 'Quelle inzwischen geändert.' using errcode='40001';end if;
 if jsonb_typeof(p_photos) is distinct from 'array' or jsonb_array_length(p_photos) not between 0 and 20 or jsonb_array_length(p_photos)<>jsonb_array_length(v_source->'photoReferences') then raise exception 'Fotos nicht vollständig übernommen.' using errcode='22023';end if;
 for v_photo in select * from jsonb_array_elements(p_photos) loop
  if jsonb_typeof(v_photo)<>'object' or (select count(*) from jsonb_object_keys(v_photo))<>3 or v_photo->>'sortOrder' is distinct from v_position::text or jsonb_typeof(v_photo->'fileName') is distinct from 'string' or char_length(v_photo->>'fileName') not between 1 and 255 or v_photo->>'storagePath' !~ ('^listings/'||p_workspace_id::text||'/'||p_listing_id::text||'/[0-9a-f-]+\.(jpg|png|webp)$') then raise exception 'Ungültige Bildablage.' using errcode='22023';end if;
  if not exists(select 1 from storage.objects where bucket_id='item-media' and name=v_photo->>'storagePath' and metadata->>'mimetype' in ('image/jpeg','image/png','image/webp') and (metadata->>'size')::bigint between 1 and 12582912) then raise exception 'Gesichertes Bild nicht verfügbar.' using errcode='22023';end if;
  insert into public.listing_images(workspace_id,listing_id,storage_path,file_name,sort_order) values(p_workspace_id,p_listing_id,v_photo->>'storagePath',v_photo->>'fileName',v_position);
  v_position:=v_position+1;
 end loop;
 update public.listings set transfer_images_complete=true,image_selection_saved=true where id=p_listing_id returning * into v_listing;
 return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_connect_account(p_workspace_id uuid, p_external_account_id text, p_display_name text, p_account_type text, p_installation_id uuid, p_token_hash text, p_can_publish boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_connection public.kleinanzeigen_connections; v_grant public.kleinanzeigen_local_grants;
begin
 if not public.marketplace_can_manage(p_workspace_id)
   or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
   or not public.marketplace_local_extension_user_valid((select auth.uid())) then
   raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501';
 end if;
 if p_external_account_id is null or p_external_account_id !~ '^[1-9][0-9]{0,31}$'
   or p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120
   or p_account_type is null or p_account_type not in ('private','commercial','unknown')
   or p_installation_id is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
   or p_can_publish is null then raise exception 'Ungültige Kontobindung.' using errcode='22023'; end if;
 -- Dieselbe externe Identität im Workspace wird auch bei paralleler Erstbindung serialisiert.
 perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':kleinanzeigen:' || p_external_account_id,0));
 select * into v_connection from public.kleinanzeigen_connections where workspace_id=p_workspace_id and external_account_id=p_external_account_id for update;
 if not found then
   insert into public.kleinanzeigen_connections(workspace_id,external_account_id,display_name,account_type,created_by)
   values(p_workspace_id,p_external_account_id,btrim(p_display_name),p_account_type,(select auth.uid())) returning * into v_connection;
 end if;
 select * into v_grant from public.kleinanzeigen_local_grants where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
 if found and v_grant.revoked_at is null and v_grant.expires_at>clock_timestamp() then
   if v_grant.approved_by is distinct from (select auth.uid()) or v_grant.installation_id<>p_installation_id or v_grant.token_hash<>p_token_hash or v_grant.can_publish<>p_can_publish then
     raise exception 'Dieses Konto ist bereits an eine aktive Installation gebunden.' using errcode='55P03';
   end if;
 else
   insert into public.kleinanzeigen_local_grants(workspace_id,connection_id,approved_by,installation_id,token_hash,expires_at,can_publish)
   values(p_workspace_id,v_connection.id,(select auth.uid()),p_installation_id,p_token_hash,clock_timestamp()+interval '24 hours',p_can_publish)
   on conflict(workspace_id,connection_id) do update set approved_by=excluded.approved_by,installation_id=excluded.installation_id,
    token_hash=excluded.token_hash,expires_at=excluded.expires_at,revoked_at=null,can_publish=excluded.can_publish,last_seen_at=null,
    grant_generation=public.kleinanzeigen_local_grants.grant_generation+1 returning * into v_grant;
   update public.kleinanzeigen_connections set status='needs_login',quota_used=null,quota_observed_at=null where id=v_connection.id returning * into v_connection;
 end if;
 -- Erst nach Prüfung einer bestehenden aktiven Installation bestätigte Metadaten übernehmen.
 if v_connection.display_name is distinct from btrim(p_display_name) or v_connection.account_type is distinct from p_account_type then
  update public.kleinanzeigen_connections set display_name=btrim(p_display_name),account_type=p_account_type where workspace_id=p_workspace_id and id=v_connection.id returning * into v_connection;
 end if;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',v_connection.id::text,'externalAccountId',v_connection.external_account_id,
  'displayName',v_connection.display_name,'accountType',v_connection.account_type,'status',v_connection.status,
  'generation',v_grant.grant_generation,'expiresAt',v_grant.expires_at,'canPublish',v_grant.can_publish);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_create_transfer_draft(p_workspace_id uuid, p_target_connection_id bigint, p_source_reference jsonb, p_content jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_content jsonb;v_source public.marketplace_account_entries;v_account public.marketplace_connections;v_listing public.listings;v_fingerprint text;
begin
 if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diesen Transfer.' using errcode='42501';end if;
 perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;
 if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501';end if;
 if p_request_id is null or jsonb_typeof(p_source_reference) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_source_reference))<>6 or p_source_reference->>'platform' is distinct from 'vinted' or p_source_reference->>'workspaceId' is distinct from p_workspace_id::text then raise exception 'Ungültiger Quellbezug.' using errcode='22023';end if;
 select * into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id::text=p_source_reference->>'connectionId' and marketplace='vinted' and external_account_id is not null for share;
 if not found then raise exception 'Quellkonto nicht verfuegbar.' using errcode='42501';end if;
 select * into v_source from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=v_account.id and id::text=p_source_reference->>'entryId' and external_id=p_source_reference->>'externalId' and kind='publication' for share;
 if not found then raise exception 'Quellinserat nicht verfuegbar.' using errcode='42501';end if;
 v_fingerprint:=encode(extensions.digest(public.kleinanzeigen_saved_publication_source(p_workspace_id,v_account.id,v_source.external_id)::text,'sha256'),'hex');
 if v_source.id is null or v_fingerprint is distinct from p_source_reference->>'fingerprint' then raise exception 'Vollständige Quelle nicht bestätigt.' using errcode='42501';end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_target_connection_id and status<>'disconnected' for share;
 if not found then raise exception 'Zielkonto nicht verfügbar.' using errcode='42501';end if;
 v_content:=public.kleinanzeigen_validate_draft_content(p_content);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text||':ka-draft:'||p_target_connection_id::text||':'||v_account.id::text||':'||v_source.external_id,0));
 select * into v_listing from public.listings where workspace_id=p_workspace_id and transfer_request_id=p_request_id;
 if found then
  if v_listing.target_connection_id<>p_target_connection_id or v_listing.source_reference is distinct from p_source_reference then raise exception 'Request-ID gehört zu anderem Transfer.' using errcode='40001';end if;
  return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
 end if;
 select * into v_listing from public.listings where workspace_id=p_workspace_id and target_connection_id=p_target_connection_id and source_reference=p_source_reference and status<>'ended';
 if found then return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);end if;
 insert into public.listings(workspace_id,target_connection_id,source_reference,transfer_request_id,title,description,price,price_type,shipping_type,shipping_price,postal_code,item_details,category_id,category_fields,schema_revision)
 values(p_workspace_id,p_target_connection_id,p_source_reference,p_request_id,v_content->>'title',v_content->>'description',(v_content->>'price')::numeric,v_content->>'priceType',v_content->>'shippingType',(v_content->>'shippingPrice')::numeric,v_content->>'postalCode',v_content->'itemDetails',v_content->>'categoryId',v_content->'categoryFields',v_content->>'schemaRevision') returning * into v_listing;
 return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_disconnect_account(p_workspace_id uuid, p_connection_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
  or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id for update;
 if not found then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
 update public.kleinanzeigen_local_grants set revoked_at=clock_timestamp(),grant_generation=grant_generation+1 where workspace_id=p_workspace_id and connection_id=p_connection_id and revoked_at is null;
 update public.kleinanzeigen_connections set status='disconnected' where workspace_id=p_workspace_id and id=p_connection_id;
 return jsonb_build_object('ok',true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_enqueue_listing(p_workspace_id uuid, p_connection_id bigint, p_draft_id uuid, p_expected_revision bigint, p_request_id uuid, p_user_id uuid, p_photos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.kleinanzeigen_publication_jobs;v_snapshot jsonb;v_request_hash text;v_photo jsonb;v_image jsonb;v_index integer:=0;v_capacity jsonb;
begin
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Veröffentlichung nicht freigegeben.' using errcode='42501';end if;
 if p_request_id is null or p_expected_revision is null or jsonb_typeof(p_photos) is distinct from 'array' then raise exception 'Ungültiger Auftrag.' using errcode='22023';end if;
 -- Konto sperrt Reservierungen und Wiederholungen auch bei mehreren gleichzeitigen Endpunktaufrufen.
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id for update;if not found then raise exception 'Zielkonto nicht verfügbar.' using errcode='42501';end if;
 v_request_hash:=encode(extensions.digest(jsonb_build_object('connectionId',p_connection_id::text,'draftId',p_draft_id,'draftRevision',p_expected_revision,'images',(select jsonb_agg(value-'storagePath' order by ordinal) from jsonb_array_elements(p_photos) with ordinality entry(value,ordinal)))::text,'sha256'),'hex');
 select * into v_job from public.kleinanzeigen_publication_jobs where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id;
 if found then if v_job.request_hash<>v_request_hash then raise exception 'Request-ID gehört zu anderer Fassung.' using errcode='40001';end if;return public.kleinanzeigen_job_document(v_job);end if;
 if exists(select 1 from public.kleinanzeigen_publication_jobs where workspace_id=p_workspace_id and draft_id=p_draft_id and state in ('queued','claimed','writing','outcome_unknown')) then raise exception 'Für diesen Entwurf besteht bereits ein offener Auftrag.' using errcode='40001';end if;
 v_snapshot:=public.kleinanzeigen_prepare_listing_job(p_workspace_id,p_connection_id,p_draft_id,p_expected_revision,p_user_id);
 if jsonb_array_length(p_photos)<>jsonb_array_length(v_snapshot->'images') then raise exception 'Auftragsbilder nicht vollständig.' using errcode='22023';end if;
 for v_photo in select * from jsonb_array_elements(p_photos) loop
  v_image:=v_snapshot->'images'->v_index;
  if jsonb_typeof(v_photo)<>'object' or (select count(*) from jsonb_object_keys(v_photo))<>6 or v_photo->>'imageId' is distinct from v_image->>'imageId' or v_photo->>'storagePath' !~ ('^kleinanzeigen-jobs/'||p_workspace_id::text||'/'||p_request_id::text||'/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/'||(v_image->>'imageId')||'\.(jpg|png|webp)$') or v_photo->>'mimeType' is distinct from v_image->>'mimeType' or v_photo->>'byteSize' is distinct from v_image->>'byteSize' or coalesce(v_photo->>'sha256','') !~ '^[a-f0-9]{64}$' or char_length(coalesce(v_photo->>'fileName','')) not between 1 and 255 or not exists(select 1 from storage.objects where bucket_id='item-media' and name=v_photo->>'storagePath' and metadata->>'mimetype'=v_photo->>'mimeType' and metadata->>'size'=v_photo->>'byteSize') then raise exception 'Private Auftragsbilder nicht bestätigt.' using errcode='22023';end if;
  v_index:=v_index+1;
 end loop;
 v_capacity:=public.kleinanzeigen_quota_capacity(p_workspace_id,p_connection_id);
 if v_capacity->>'allowed' is distinct from 'true' then raise exception 'Kontingent nicht sicher frei: %',v_capacity->>'reason' using errcode='55000';end if;
 v_snapshot:=v_snapshot||jsonb_build_object('images',p_photos);
 insert into public.kleinanzeigen_publication_jobs(workspace_id,connection_id,draft_id,requested_by,request_id,request_hash,draft_revision,grant_generation,external_account_id,immutable_snapshot,quota_position) values(p_workspace_id,p_connection_id,p_draft_id,p_user_id,p_request_id,v_request_hash,p_expected_revision,(v_snapshot->>'grantGeneration')::bigint,v_snapshot->>'externalAccountId',v_snapshot,(v_capacity->>'used')::integer+(v_capacity->>'reserved')::integer+1) returning * into v_job;
 return public.kleinanzeigen_job_document(v_job);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_expire_listing_jobs(p_workspace_id uuid, p_connection_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 -- Nach begin bleibt der Ausgang ungeklärt und gesperrt; Widerruf oder Timeout erlaubt keinen neuen Submit.
 update public.kleinanzeigen_publication_jobs set state='outcome_unknown',error_code='publication_unconfirmed',lease_until=null where workspace_id=p_workspace_id and connection_id=p_connection_id and state='writing' and lease_until<=clock_timestamp();
 update public.kleinanzeigen_publication_jobs job set state='cancelled',error_code='grant_changed',completed_at=clock_timestamp(),lease_until=null
 where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.state in ('queued','claimed') and job.started_at is null and not exists(
  select 1 from public.kleinanzeigen_local_grants grant_row join public.kleinanzeigen_connections connection on connection.workspace_id=grant_row.workspace_id and connection.id=grant_row.connection_id
  where grant_row.workspace_id=job.workspace_id and grant_row.connection_id=job.connection_id and grant_row.grant_generation=job.grant_generation and grant_row.approved_by=job.requested_by and grant_row.can_publish and grant_row.revoked_at is null and grant_row.expires_at>clock_timestamp()
   and connection.status='connected' and connection.account_type='private' and connection.external_account_id=job.external_account_id and public.marketplace_workspace_authorization_valid(job.workspace_id,job.requested_by) and public.marketplace_local_extension_user_valid(job.requested_by));
 update public.kleinanzeigen_publication_jobs job set state='cancelled',error_code='draft_changed',completed_at=clock_timestamp(),lease_until=null
 where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.state in ('queued','claimed') and job.started_at is null and not exists(select 1 from public.listings listing where listing.workspace_id=job.workspace_id and listing.id=job.draft_id and listing.target_connection_id=job.connection_id and listing.revision=job.draft_revision and listing.status='prepared');
 update public.kleinanzeigen_publication_jobs set state='needs_user_action',error_code='preparation_expired',completed_at=clock_timestamp(),lease_until=null where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','claimed') and started_at is null and created_at<=clock_timestamp()-interval '15 minutes';
 update public.kleinanzeigen_publication_jobs set state='queued',claim_token_hash=null,claim_installation_hash=null,lease_until=null,absolute_expires_at=null where workspace_id=p_workspace_id and connection_id=p_connection_id and state='claimed' and started_at is null and lease_until<=clock_timestamp();
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_extension_session(p_workspace_id uuid, p_connection_id bigint, p_token_hash text, p_generation bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_connection public.kleinanzeigen_connections; v_grant public.kleinanzeigen_local_grants;
begin
 select * into v_connection from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id for update;
 if not found or v_connection.status='disconnected' then raise exception 'Lokale Freigabe ungültig.' using errcode='42501'; end if;
 select * into v_grant from public.kleinanzeigen_local_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
 if not found or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
  or (p_generation is not null and v_grant.grant_generation<>p_generation)
  or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by)
  or not public.marketplace_local_extension_user_valid(v_grant.approved_by) then raise exception 'Lokale Freigabe ungültig.' using errcode='42501'; end if;
 update public.kleinanzeigen_local_grants set last_seen_at=clock_timestamp() where id=v_grant.id;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'externalAccountId',v_connection.external_account_id,
  'generation',v_grant.grant_generation,'expiresAt',v_grant.expires_at,'canPublish',v_grant.can_publish);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_find_listing_job(p_workspace_id uuid, p_connection_id bigint, p_request_id uuid, p_user_id uuid, p_draft_id uuid, p_expected_revision bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.kleinanzeigen_publication_jobs;
begin
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Kein Zugriff auf diesen Auftrag.' using errcode='42501';end if;
 select * into v_job from public.kleinanzeigen_publication_jobs where workspace_id=p_workspace_id and requested_by=p_user_id and request_id=p_request_id;
 if not found then return null;end if;
 if v_job.connection_id is distinct from p_connection_id or v_job.draft_id is distinct from p_draft_id or v_job.draft_revision is distinct from p_expected_revision then raise exception 'Request-ID gehört zu anderer Fassung.' using errcode='40001';end if;
 return public.kleinanzeigen_read_listing_job(p_workspace_id,p_connection_id,v_job.id,p_user_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_local_transfer_source(p_workspace_id uuid, p_connection_id uuid, p_token_hash text, p_entry_id uuid, p_external_id text, p_generation bigint DEFAULT NULL::bigint, p_source jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_account public.marketplace_connections;v_grant public.marketplace_local_extension_grants;v_result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(91731,1);
 select * into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and execution_mode='local' and status='connected' for update;
 if not found then raise exception 'Lokales Quellkonto nicht verfügbar.' using errcode='42501';end if;
 select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
 if not found or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp() or v_grant.external_account_id is distinct from v_account.external_account_id or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by) or not public.marketplace_local_extension_user_valid(v_grant.approved_by) then raise exception 'Lokale Quellfreigabe ungültig.' using errcode='42501';end if;
 perform 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_entry_id and external_id=p_external_id and kind='publication' for share;
 if not found then raise exception 'Eigenes Quellinserat nicht bestätigt.' using errcode='42501';end if;
 v_result:=jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'entryId',p_entry_id,'externalId',p_external_id,'externalAccountId',v_account.external_account_id,'generation',v_grant.grant_generation,'expiresAt',v_grant.expires_at);
 if p_source is not null then
  if p_generation is distinct from v_grant.grant_generation or p_source->>'externalId' is distinct from p_external_id or p_source->>'externalAccountId' is distinct from v_account.external_account_id then raise exception 'Lokale Quelle passt nicht zur Freigabe.' using errcode='42501';end if;
  v_result:=v_result||public.kleinanzeigen_store_transfer_source(p_workspace_id,p_connection_id,p_entry_id,v_grant.approved_by,p_source,'local');
 end if;
 return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_locked_sync(p_workspace_id uuid, p_connection_id bigint, p_token_hash text, p_generation bigint, p_run_id bigint, p_claim_token text, p_external_account_id text)
 RETURNS kleinanzeigen_sync_runs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_session jsonb; v_run public.kleinanzeigen_sync_runs;
begin
 v_session:=public.kleinanzeigen_extension_session(p_workspace_id,p_connection_id,p_token_hash,p_generation);
 if p_external_account_id is null or p_external_account_id is distinct from v_session->>'externalAccountId' then raise exception 'Kleinanzeigen-Konto gewechselt.' using errcode='42501'; end if;
 select * into v_run from public.kleinanzeigen_sync_runs where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_run_id for update;
 if not found or p_claim_token is null or p_claim_token !~ '^[0-9a-f]{64}$' or v_run.claim_token_hash is distinct from encode(extensions.digest(p_claim_token,'sha256'),'hex')
  or v_run.grant_generation<>p_generation or v_run.state not in ('reading','confirmed') or (v_run.state='reading' and v_run.lease_until<=clock_timestamp())
  or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_run.requested_by) or not public.marketplace_local_extension_user_valid(v_run.requested_by) then raise exception 'Abgleich nicht mehr gültig.' using errcode='55000'; end if;
 return v_run;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_prepare_listing_job(p_workspace_id uuid, p_connection_id bigint, p_draft_id uuid, p_expected_revision bigint, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_connection public.kleinanzeigen_connections;v_grant public.kleinanzeigen_local_grants;v_listing public.listings;v_schema public.kleinanzeigen_form_schemas;v_images jsonb;v_content jsonb;v_field jsonb;v_key text;v_value text;v_methods jsonb;v_shipping jsonb;v_method jsonb;
begin
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Veröffentlichung nicht freigegeben.' using errcode='42501';end if;
 perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501';end if;
 select * into v_connection from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id and status='connected' and account_type='private' for update;
 if not found then raise exception 'Privates Zielkonto nicht verfügbar.' using errcode='42501';end if;
 select * into v_grant from public.kleinanzeigen_local_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=p_user_id and can_publish and revoked_at is null and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Ausdrückliche lokale Veröffentlichungsfreigabe fehlt.' using errcode='42501';end if;
 select * into v_listing from public.listings where workspace_id=p_workspace_id and id=p_draft_id and target_connection_id=p_connection_id and source_reference is not null for update;
 if not found then raise exception 'Entwurf nicht verfügbar.' using errcode='42501';end if;
 if v_listing.revision is distinct from p_expected_revision then raise exception 'Entwurf inzwischen geändert.' using errcode='40001';end if;
 if v_listing.status<>'prepared' or not v_listing.transfer_images_complete or not v_listing.image_selection_saved or v_listing.postal_code is null or v_listing.price<>trunc(v_listing.price) or v_listing.price>99999999 or char_length(btrim(v_listing.description))=0 or v_listing.shipping_type not in ('pickup','both') or v_listing.shipping_price is not null then raise exception 'Zielfassung noch nicht vollständig geprüft.' using errcode='22023';end if;
 if not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id::text=v_listing.source_reference->>'connectionId' and id::text=v_listing.source_reference->>'entryId' and external_id=v_listing.source_reference->>'externalId' and kind='publication') then raise exception 'Quellbezug nicht mehr bestätigt.' using errcode='42501';end if;
 select * into v_schema from public.kleinanzeigen_form_schemas where workspace_id=p_workspace_id and connection_id=p_connection_id and category_path=v_listing.category_id and schema_revision=v_listing.schema_revision and grant_generation=v_grant.grant_generation and observed_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds';
 if not found or split_part(v_schema.category_path,'/',1)<>'153' then raise exception 'Aktuelle Bekleidungskategorie fehlt.' using errcode='22023';end if;
 for v_field in select * from jsonb_array_elements(v_schema.provider_schema->'fields') loop
  v_key:=v_field->>'key';v_value:=v_listing.category_fields->>v_key;
  if ((v_field->>'required')::boolean or v_key like '%.condition') and coalesce(btrim(v_value),'')='' then raise exception 'Kategorieangabe fehlt.' using errcode='22023';end if;
  if coalesce(v_value,'')<>'' and (char_length(v_value)>200 or v_field->>'kind'='select' and not exists(select 1 from jsonb_array_elements(v_field->'choices') choice where choice->>'value'=v_value)) then raise exception 'Kategorieangabe nicht angeboten.' using errcode='22023';end if;
 end loop;
 for v_key in select jsonb_object_keys(v_listing.category_fields) loop
  if v_key not in ('ad-shipping-package-size','ad-shipping-options') and not exists(select 1 from jsonb_array_elements(v_schema.provider_schema->'fields') field where field->>'key'=v_key) then raise exception 'Veraltete Kategorieangabe.' using errcode='22023';end if;
 end loop;
 if v_listing.shipping_type='both' then
  select value into v_shipping from jsonb_array_elements(v_schema.provider_schema->'shipping'->'groups') where value->>'value'=v_listing.category_fields->>'ad-shipping-package-size';
  begin v_methods:=(v_listing.category_fields->>'ad-shipping-options')::jsonb;exception when invalid_text_representation then raise exception 'Versandmethoden nicht bestätigt.' using errcode='22023';end;
  if v_shipping is null or jsonb_typeof(v_methods) is distinct from 'array' or jsonb_array_length(v_methods) not between 1 and 20 or (select count(distinct value) from jsonb_array_elements(v_methods))<>jsonb_array_length(v_methods) then raise exception 'Versandmethoden nicht bestätigt.' using errcode='22023';end if;
  for v_method in select * from jsonb_array_elements(v_methods) loop
   if jsonb_typeof(v_method)<>'string' or not exists(select 1 from jsonb_array_elements(v_shipping->'choices') choice where choice->'value'=v_method) then raise exception 'Versandmethode nicht angeboten.' using errcode='22023';end if;
  end loop;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('imageId',image.id,'storagePath',image.storage_path,'fileName',coalesce(image.file_name,'Bild'),'mimeType',object.metadata->>'mimetype','byteSize',(object.metadata->>'size')::bigint,'sortOrder',image.sort_order) order by image.sort_order,image.id),'[]'::jsonb) into v_images from public.listing_images image left join storage.objects object on object.bucket_id='item-media' and object.name=image.storage_path where image.workspace_id=p_workspace_id and image.listing_id=p_draft_id;
 if jsonb_array_length(v_images) not between 1 and 20 or exists(select 1 from jsonb_array_elements(v_images) image where image->>'storagePath' !~ ('^listings/'||p_workspace_id::text||'/'||p_draft_id::text||'/[a-f0-9-]+\.(jpg|jpeg|png|webp)$') or coalesce(image->>'mimeType','') not in ('image/jpeg','image/png','image/webp') or image->>'byteSize' is null or (image->>'byteSize')::bigint not between 1 and 12582912) then raise exception 'Gesicherte Bilder nicht vollständig verfügbar.' using errcode='22023';end if;
 v_content:=jsonb_build_object('title',v_listing.title,'description',v_listing.description,'priceCents',v_listing.price*100,'currency','EUR','priceType',v_listing.price_type,'shippingType',v_listing.shipping_type,'shippingPriceCents',null,'postalCode',v_listing.postal_code,'categoryId',v_listing.category_id,'categoryFields',v_listing.category_fields,'schemaRevision',v_listing.schema_revision);
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'draftId',p_draft_id,'draftRevision',v_listing.revision,'grantGeneration',v_grant.grant_generation,'externalAccountId',v_connection.external_account_id,'content',v_content,'images',v_images);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_read_accounts(p_workspace_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_accounts jsonb; v_now timestamptz;
begin
 if not public.team_has_permission(p_workspace_id,'kleinanzeigen') then return jsonb_build_object('workspaceId',p_workspace_id,'canManage',false,'accounts','[]'::jsonb); end if;
 if not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) or public.team_role(p_workspace_id)='member') or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diese Konten.' using errcode='42501'; end if;
 v_now:=clock_timestamp();
 select coalesce(jsonb_agg(jsonb_build_object(
  'workspaceId',c.workspace_id,'connectionId',c.id::text,'externalAccountId',c.external_account_id,'displayName',c.display_name,'accountType',c.account_type,'status',c.status,'lastSyncedAt',c.last_synced_at,
  'listingCount',case when c.last_synced_at is null then null else s.listing_count end,
  'activeCount',case when c.last_synced_at is null or s.unknown_count>0 then null else s.active_count end,
  'quota',case when c.quota_used is null then null else jsonb_build_object('used',c.quota_used,'observedAt',c.quota_observed_at,'source','account_settings') end,
  'localGrant',case when g.id is null then null else jsonb_build_object('active',g.revoked_at is null and g.expires_at>v_now and c.status<>'disconnected' and public.marketplace_workspace_authorization_valid(c.workspace_id,g.approved_by) and public.marketplace_local_extension_user_valid(g.approved_by),'canPublish',g.can_publish,'generation',g.grant_generation,'expiresAt',g.expires_at) end,
  'sync',case when r.id is null then null else jsonb_build_object('runId',r.id::text,'state',case when r.state in ('queued','reading') and r.lease_until<=v_now then 'failed' else r.state end,'errorCode',case when r.state in ('queued','reading') and r.lease_until<=v_now then 'interrupted' else r.error_code end,'pageCount',(select count(*) from jsonb_object_keys(r.accepted_pages)),'requestedAt',r.requested_at,'completedAt',r.completed_at) end
 ) order by c.created_at,c.id),'[]'::jsonb) into v_accounts
 from public.kleinanzeigen_connections c
 left join public.kleinanzeigen_local_grants g on g.workspace_id=c.workspace_id and g.connection_id=c.id
 left join lateral (select count(*) filter(where p.available)::integer as listing_count,count(*) filter(where p.available and p.state='active')::integer as active_count,count(*) filter(where p.available and p.state='unknown')::integer as unknown_count from public.kleinanzeigen_publications p where p.workspace_id=c.workspace_id and p.connection_id=c.id) s on true
 left join lateral (select * from public.kleinanzeigen_sync_runs sr where sr.workspace_id=c.workspace_id and sr.connection_id=c.id order by sr.id desc limit 1) r on true
 where c.workspace_id=p_workspace_id;
 return jsonb_build_object('workspaceId',p_workspace_id,'canManage',true,'accounts',v_accounts);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_read_draft_job(p_workspace_id uuid, p_connection_id bigint, p_draft_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.kleinanzeigen_publication_jobs;
begin
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Kein Zugriff auf diesen Auftrag.' using errcode='42501';end if;
 if not exists(select 1 from public.listings where workspace_id=p_workspace_id and id=p_draft_id and target_connection_id=p_connection_id and source_reference is not null) then raise exception 'Entwurf nicht verfügbar.' using errcode='42501';end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id for update;
 perform public.kleinanzeigen_expire_listing_jobs(p_workspace_id,p_connection_id);
 select * into v_job from public.kleinanzeigen_publication_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and draft_id=p_draft_id order by id desc limit 1;
 if not found then return null;end if;return public.kleinanzeigen_job_document(v_job);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_read_listing_job(p_workspace_id uuid, p_connection_id bigint, p_job_id bigint, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.kleinanzeigen_publication_jobs;
begin
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Kein Zugriff auf diesen Auftrag.' using errcode='42501';end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id for update;
 perform public.kleinanzeigen_expire_listing_jobs(p_workspace_id,p_connection_id);
 select * into v_job from public.kleinanzeigen_publication_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_job_id;
 if not found then raise exception 'Auftrag nicht verfügbar.' using errcode='42501';end if;
 return public.kleinanzeigen_job_document(v_job);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_read_transfer_source(p_workspace_id uuid, p_target_connection_id bigint, p_source_connection_id uuid, p_external_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_account public.marketplace_connections;v_entry public.marketplace_account_entries;v_source jsonb;
begin
 if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diesen Transfer.' using errcode='42501';end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_target_connection_id and status<>'disconnected';if not found then raise exception 'Zielkonto nicht verfügbar.' using errcode='42501';end if;
 select * into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_source_connection_id and marketplace='vinted' and external_account_id is not null;
 if not found then raise exception 'Quellkonto nicht verfügbar.' using errcode='42501';end if;
 select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_source_connection_id and external_id=p_external_id and kind='publication';
 if not found then raise exception 'Quellinserat nicht verfügbar.' using errcode='42501';end if;
 v_source := public.kleinanzeigen_saved_publication_source(p_workspace_id, p_source_connection_id, p_external_id);
 return jsonb_build_object('state','ready','workspaceId',p_workspace_id,'connectionId',p_source_connection_id,'entryId',v_entry.id,'externalId',p_external_id,'externalAccountId',v_account.external_account_id,'executionMode',v_account.execution_mode,'source',v_source,'observedAt',v_entry.observed_at,'fingerprint',encode(extensions.digest(v_source::text,'sha256'),'hex'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_request_sync(p_workspace_id uuid, p_connection_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_grant public.kleinanzeigen_local_grants; v_run public.kleinanzeigen_sync_runs;
begin
 if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
  or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diesen Abgleich.' using errcode='42501'; end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id and status<>'disconnected' for update;
 if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501'; end if;
 select * into v_grant from public.kleinanzeigen_local_grants where workspace_id=p_workspace_id and connection_id=p_connection_id for update;
 if not found or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
  or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by)
  or not public.marketplace_local_extension_user_valid(v_grant.approved_by) then raise exception 'Keine aktive lokale Freigabe.' using errcode='42501'; end if;
 update public.kleinanzeigen_sync_runs set state='cancelled',error_code='interrupted',completed_at=clock_timestamp()
  where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','reading') and (lease_until<=clock_timestamp() or grant_generation<>v_grant.grant_generation);
 select * into v_run from public.kleinanzeigen_sync_runs where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','reading');
 if not found then
  insert into public.kleinanzeigen_sync_runs(workspace_id,connection_id,grant_generation,requested_by,lease_until)
   values(p_workspace_id,p_connection_id,v_grant.grant_generation,(select auth.uid()),least(v_grant.expires_at,clock_timestamp()+interval '3 minutes')) returning * into v_run;
 end if;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'runId',v_run.id::text,'state',v_run.state,'generation',v_run.grant_generation);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_store_transfer_source(p_workspace_id uuid, p_connection_id uuid, p_entry_id uuid, p_user_id uuid, p_source jsonb, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_source jsonb;v_connection public.marketplace_connections;v_entry public.marketplace_account_entries;
begin
 v_source:=public.kleinanzeigen_validate_transfer_source(p_source);
 if not public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Quellzugriff widerrufen.' using errcode='42501';end if;
 select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and status='connected' and execution_mode=p_mode for update;
 if not found or v_connection.external_account_id is distinct from v_source->>'externalAccountId' then raise exception 'Quellkonto nicht bestätigt.' using errcode='42501';end if;
 select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_entry_id and external_id=v_source->>'externalId' and kind='publication' for update;
 if not found then raise exception 'Eigenes Quellinserat nicht bestätigt.' using errcode='42501';end if;
 update public.marketplace_account_entries set body=body||jsonb_build_object('transferSource',v_source||jsonb_build_object('observedAt',clock_timestamp())) where id=p_entry_id;
 return jsonb_build_object('entryId',p_entry_id,'fingerprint',encode(extensions.digest(v_source::text,'sha256'),'hex'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.kleinanzeigen_update_draft(p_id uuid, p_expected_revision bigint, p_content jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_listing public.listings;v_content jsonb;
begin
 select * into v_listing from public.listings where id=p_id;
 if not found or v_listing.source_reference is null or not public.marketplace_can_manage(v_listing.workspace_id) or not public.marketplace_workspace_authorization_valid(v_listing.workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diese Fassung.' using errcode='42501';end if;
 perform 1 from public.workspaces where id=v_listing.workspace_id and archived_at is null for share;
 if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501';end if;
 select * into v_listing from public.listings where id=p_id for update;
 if p_expected_revision is distinct from v_listing.revision then raise exception 'Die Fassung wurde inzwischen geändert. Lade sie erneut.' using errcode='40001';end if;
 if v_listing.status<>'prepared' then raise exception 'Nur Entwürfe können geändert werden.' using errcode='22023';end if;
 v_content:=public.kleinanzeigen_validate_draft_content(p_content);
 update public.listings set title=v_content->>'title',description=v_content->>'description',price=(v_content->>'price')::numeric,price_type=v_content->>'priceType',shipping_type=v_content->>'shippingType',shipping_price=(v_content->>'shippingPrice')::numeric,postal_code=v_content->>'postalCode',item_details=v_content->'itemDetails',category_id=v_content->>'categoryId',category_fields=v_content->'categoryFields',schema_revision=v_content->>'schemaRevision' where id=p_id returning * into v_listing;
 return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
end;
$function$;
