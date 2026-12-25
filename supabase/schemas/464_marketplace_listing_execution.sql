-- Lokale Übernahme und einmaliger Schreibbeginn. Keine Anbieteraktion wird aus SQL ausgelöst.
create or replace function public.marketplace_local_listing_authorized(p_workspace_id uuid,p_connection_id uuid,p_token_hash text)
returns public.marketplace_local_extension_grants language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_permission public.marketplace_listing_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
  if not found then raise exception 'Lokale Inseratfreigabe ungültig.' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local';
  if not public.marketplace_listing_permission_valid(v_permission.id,v_grant.approved_by) or v_permission.local_grant_generation<>v_grant.grant_generation then
    raise exception 'Lokale Inseratfreigabe ungültig.' using errcode='42501';
  end if;
  return v_grant;
end;
$$;

create or replace function public.marketplace_listing_job_valid(p_job public.marketplace_listing_jobs)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_image jsonb; v_inventory_id uuid;
begin
  if p_job.connection_id is null or not public.marketplace_listing_permission_valid(p_job.permission_id,p_job.requested_by,p_job.authorization_version) then return false; end if;
  if jsonb_typeof(p_job.snapshot->'images')<>'array' or jsonb_array_length(p_job.snapshot->'images') not between 1 and 20 then return false; end if;
  for v_image in select value from jsonb_array_elements(p_job.snapshot->'images') loop
    if not exists(select 1 from public.marketplace_listing_images image join storage.objects object on object.bucket_id='marketplace-listing-media' and object.name=image.storage_path
      where image.id=(v_image->>'id')::bigint and image.workspace_id=p_job.workspace_id and image.draft_id=p_job.draft_id and image.state='ready'
        and image.storage_path=v_image->>'storagePath' and image.mime_type=v_image->>'mimeType' and image.byte_size=(v_image->>'byteSize')::bigint
        and object.metadata->>'size'=image.byte_size::text and object.metadata->>'mimetype'=image.mime_type) then return false; end if;
  end loop;
  v_inventory_id:=(p_job.snapshot->>'inventoryItemId')::uuid;
  if v_inventory_id is not null and not exists(select 1 from public.inventory_items item join public.inventory_item_sale_states sale on sale.inventory_item_id=item.id and sale.workspace_id=item.workspace_id
    where item.workspace_id=p_job.workspace_id and item.id=v_inventory_id and item.archived_at is null and item.status in ('ready','listed') and sale.sale_state='no_active_sale') then return false; end if;
  return true;
end;
$$;

create or replace function public.marketplace_expire_local_listing_attempts(p_workspace_id uuid default null,p_connection_id uuid default null)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(91731,1);
  -- Nur Vorbereitungen ohne Schreibbeginn dürfen nach einem Ausfall erneut übernommen werden.
  update public.marketplace_listing_jobs set state='outcome_unknown',error_code='timeout',lease_expires_at=null
    where (p_workspace_id is null or workspace_id=p_workspace_id) and (p_connection_id is null or connection_id=p_connection_id) and execution_mode='local' and state in ('claimed','writing') and lease_expires_at<=clock_timestamp() and started_at is not null;
  update public.marketplace_listing_jobs set state='queued',claim_token=null,lease_expires_at=null,absolute_expires_at=null,claim_local_token_hash=null,claim_local_grant_generation=null
    where (p_workspace_id is null or workspace_id=p_workspace_id) and (p_connection_id is null or connection_id=p_connection_id) and execution_mode='local' and state='claimed' and lease_expires_at<=clock_timestamp() and started_at is null;
end;
$$;
revoke all on function public.marketplace_expire_local_listing_attempts(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_expire_local_listing_attempts(uuid,uuid) to service_role;

create or replace function public.marketplace_local_listing_claim(p_workspace_id uuid,p_connection_id uuid,p_token_hash text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_job public.marketplace_listing_jobs;
begin
  v_grant:=public.marketplace_local_listing_authorized(p_workspace_id,p_connection_id,p_token_hash);
  -- Betreiber-Not-Aus: keine neuen Aufträge, solange Vinted abgeschaltet ist.
  if not public.platform_feature_enabled('vinted') then return null; end if;
  perform public.marketplace_expire_local_listing_attempts(p_workspace_id,p_connection_id);
  update public.marketplace_listing_jobs job set state='cancelled',error_code='authorization_revoked'
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state in ('queued','paused','claimed') and not public.marketplace_listing_job_valid(job);
  update public.marketplace_listing_jobs job set state='paused',error_code='schedule_late'
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='queued' and public.marketplace_listing_job_timing(job.scheduled_at,job.late_policy,clock_timestamp())='paused';
  if exists(select 1 from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('claimed','writing') and lease_expires_at>clock_timestamp()) then return null; end if;
  select * into v_job from public.marketplace_listing_jobs job where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='queued'
    and requested_by=v_grant.approved_by and public.marketplace_listing_job_valid(job) and public.marketplace_listing_job_timing(job.scheduled_at,job.late_policy,clock_timestamp())='due'
    order by scheduled_at nulls first,created_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.marketplace_listing_jobs set state='claimed',claim_token=gen_random_uuid(),lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),
    absolute_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '10 minutes'),claim_local_token_hash=p_token_hash,claim_local_grant_generation=v_grant.grant_generation where id=v_job.id returning * into v_job;
  return jsonb_build_object('jobId',v_job.id::text,'claimToken',v_job.claim_token,'workspaceId',v_job.workspace_id,'connectionId',v_job.connection_id,'externalAccountId',v_job.external_account_id,
    'action',v_job.action,'snapshot',v_job.snapshot-'favoriteDiscountPercent','expiresAt',v_job.lease_expires_at,'absoluteExpiresAt',v_job.absolute_expires_at);
end;
$$;

create or replace function public.marketplace_local_listing_check(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_job_id text,p_claim_token uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_job public.marketplace_listing_jobs;
begin
  v_grant:=public.marketplace_local_listing_authorized(p_workspace_id,p_connection_id,p_token_hash);
  select * into v_job from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_job_id::bigint and execution_mode='local'
    and claim_token=p_claim_token and claim_local_token_hash=p_token_hash and claim_local_grant_generation=v_grant.grant_generation and requested_by=v_grant.approved_by
    and state in ('claimed','writing') and lease_expires_at>clock_timestamp() and absolute_expires_at>clock_timestamp() for update;
  if not found or not public.marketplace_listing_job_valid(v_job) then return jsonb_build_object('active',false); end if;
  if v_job.state='claimed' and public.marketplace_listing_job_timing(v_job.scheduled_at,v_job.late_policy,clock_timestamp())<>'due' then
    update public.marketplace_listing_jobs set state='paused',error_code='schedule_late',lease_expires_at=null where id=v_job.id;
    return jsonb_build_object('active',false);
  end if;
  update public.marketplace_listing_jobs set lease_expires_at=least(v_grant.expires_at,v_job.absolute_expires_at,clock_timestamp()+interval '90 seconds') where id=v_job.id returning * into v_job;
  return jsonb_build_object('active',true,'expiresAt',v_job.lease_expires_at,'absoluteExpiresAt',v_job.absolute_expires_at);
end;
$$;

create or replace function public.marketplace_local_listing_begin(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_job_id text,p_claim_token uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if public.marketplace_local_listing_check(p_workspace_id,p_connection_id,p_token_hash,p_job_id,p_claim_token)->>'active'<>'true' then raise exception 'Inseratversuch ungültig.' using errcode='42501'; end if;
  update public.marketplace_listing_jobs set state='writing',started_at=clock_timestamp() where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_job_id::bigint and claim_token=p_claim_token and state='claimed' and started_at is null;
  if not found then raise exception 'Inseratversuch wurde bereits begonnen oder beendet.' using errcode='42501'; end if;
  return jsonb_build_object('ok',true);
end;
$$;

-- Bestätigtes Relisten wechselt die Anbieterkennung derselben Flipbase-Zeile.
-- Eine schon importierte neue Anzeige liefert echte Daten; fremde Lebenszyklen werden nicht gelöscht.
create or replace function public.marketplace_relink_relisting_entry(p_job public.marketplace_listing_jobs)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v_source public.marketplace_account_entries; v_target public.marketplace_account_entries; v_body jsonb; v_entry_id uuid;
begin
  if p_job.state not in ('confirmed','outcome_unknown') or p_job.external_id is null
    or (p_job.state='outcome_unknown' and (p_job.provider_result->>'externalId' is distinct from p_job.external_id
      or p_job.provider_result->>'externalAccountId' is distinct from p_job.external_account_id
      or not exists(select 1 from public.marketplace_listing_drafts draft where draft.id=p_job.draft_id and draft.workspace_id=p_job.workspace_id
        and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=p_job.external_account_id)))
    or p_job.action<>'publish' or not (p_job.snapshot ? 'relistExternalId') or p_job.connection_id is null
    or not public.marketplace_relisting_job_is_latest(p_job)
    or not exists(select 1 from public.marketplace_connections account where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
      and account.marketplace='vinted' and account.external_account_id=p_job.external_account_id) then return p_job.relist_entry_id; end if;
  if p_job.external_id=p_job.snapshot->>'relistExternalId' then raise exception 'Das neue Inserat verwendet die alte Anbieterkennung.' using errcode='22023'; end if;
  v_entry_id:=public.marketplace_bind_relisting_entry(p_job);
  select * into v_source from public.marketplace_account_entries where id=v_entry_id for update;
  select * into v_target from public.marketplace_account_entries where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id
    and kind='publication' and external_id=p_job.external_id for update;
  -- Ein Erstellungsbeleg allein erzeugt keine synthetische aktive Anzeige.
  if p_job.state='outcome_unknown' and (v_target.id is null or v_target.observed_at<p_job.started_at) then return v_entry_id; end if;
  if v_target.id is not null and (v_source.id is distinct from v_target.id or p_job.relist_entry_id is null) and (
    exists(select 1 from public.marketplace_listing_jobs other where other.id<>p_job.id and other.relist_entry_id=v_target.id)
    or exists(select 1 from public.marketplace_account_entries child where child.parent_id=v_target.id)
  ) then raise exception 'Die neue Anbieterkennung gehört bereits zu einer anderen Artikelzuordnung.' using errcode='23505'; end if;
  if v_source.id=v_target.id then return v_source.id; end if;
  v_body:=coalesce(v_target.body,jsonb_build_object(
    'title',p_job.snapshot->'content'->>'title','text',p_job.snapshot->'content'->>'description','textState','loaded',
    'price',(p_job.snapshot->'content'->>'priceCents')::numeric/100,'currency',p_job.snapshot->'content'->>'currency',
    'brand',p_job.snapshot->'content'->>'brandLabel','size',p_job.snapshot->'content'->>'sizeLabel',
    'publicationState',case when p_job.provider_state in ('active','processing') then p_job.provider_state else 'unknown' end,'status',nullif(p_job.snapshot#>>'{content,conditionLabel}',''),
    'createdAt',null,'occurredAt',null,'publicationAge',null,
    'imageUrl',v_source.body->'imageUrl','imageUrls',coalesce(v_source.body->'imageUrls','[]'::jsonb),
    'metrics',jsonb_build_object('views',0,'favorites',0,'observedAt',null)));
  -- Ein späterer Publishbeleg überstimmt den vorher gelesenen Anbieterentwurf.
  -- Eine schon aktive Anzeige kann inzwischen manuell geändert worden sein.
  -- Nur ein älterer Anbieterentwurf erhält die bestätigten Kernwerte des Auftrags.
  if v_target.observed_at<=p_job.verified_at and v_target.body->>'publicationState'='draft' then
    v_body:=v_body||jsonb_build_object('title',p_job.snapshot->'content'->>'title','text',p_job.snapshot->'content'->>'description','textState','loaded',
      'price',(p_job.snapshot->'content'->>'priceCents')::numeric/100,'currency',p_job.snapshot->'content'->>'currency',
      'brand',p_job.snapshot->'content'->>'brandLabel','size',p_job.snapshot->'content'->>'sizeLabel',
      'publicationState',case when p_job.provider_state in ('active','processing') then p_job.provider_state else 'unknown' end,
      'status',nullif(p_job.snapshot#>>'{content,conditionLabel}',''),'publicationAge',null,'occurredAt',null);
  end if;
  if v_body->>'textState' is distinct from 'loaded' then
    v_body:=v_body||jsonb_build_object('text',p_job.snapshot->'content'->>'description','textState','loaded');
  end if;
  if v_source.id is null then
    -- Ein früher bereits entfernter Altcache hat keine rekonstruierbare UUID.
    -- Die belegte neue Anzeige wird nur in diesem Altfall zur dauerhaften Bindung.
    if v_target.id is null then
      insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
        values(p_job.workspace_id,p_job.connection_id,'publication',p_job.external_id,v_body,p_job.verified_at,p_job.finished_at) returning id into v_entry_id;
    else v_entry_id:=v_target.id; end if;
  else
    if v_target.id is not null then
      update public.marketplace_listing_metric_observations set entry_id=v_source.id
        where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and entry_id=v_target.id;
      update public.marketplace_favorite_notification_events set entry_id=v_source.id
        where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and entry_id=v_target.id and external_listing_id=p_job.external_id;
      delete from public.marketplace_account_entries where id=v_target.id;
    end if;
    update public.marketplace_listing_statistic_items set removed_at=coalesce(removed_at,p_job.finished_at)
      where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and external_id=p_job.snapshot->>'relistExternalId';
    update public.marketplace_account_entries set external_id=p_job.external_id,body=v_body,observed_at=greatest(p_job.finished_at,v_target.observed_at),
      favorite_notification_version=v_target.favorite_notification_version where id=v_source.id returning id into v_entry_id;
  end if;
  update public.marketplace_listing_jobs set relist_entry_id=v_entry_id where id=p_job.id;
  return v_entry_id;
end;
$$;
revoke all on function public.marketplace_relink_relisting_entry(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_relink_relisting_entry(public.marketplace_listing_jobs) to service_role;

-- Legt für ein bestätigtes neues Cloud-Inserat sofort die Kleiderschrankkarte an, nur für dieses Konto und
-- diese Anbieterkennung. Ein bereits vorhandener Eintrag ist mindestens so aktuell und bleibt unverändert.
-- Relistings behalten ihren eigenen Neuverknüpfungsweg. Die offene Ansicht erfährt nur diesen einen Eintrag;
-- Abgleichzeit und Vollständigkeit des Kontos bleiben unberührt.
create or replace function public.marketplace_create_confirmed_listing_entry(p_job public.marketplace_listing_jobs)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v_entry_id uuid; v_image text:=p_job.provider_result->>'imageUrl';
begin
  if p_job.state<>'confirmed' or p_job.action<>'publish' or p_job.execution_mode<>'cloud' or p_job.snapshot ? 'relistExternalId'
    or p_job.connection_id is null or p_job.external_id is null or p_job.verified_at is null
    or coalesce(p_job.provider_state,'') not in ('active','processing') or coalesce(btrim(p_job.snapshot#>>'{content,title}'),'')=''
    or not exists(select 1 from public.marketplace_connections account where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
      and account.marketplace='vinted' and account.execution_mode='cloud' and account.external_account_id=p_job.external_account_id) then return null; end if;
  insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
    values(p_job.workspace_id,p_job.connection_id,'publication',p_job.external_id,jsonb_build_object(
      'title',p_job.snapshot->'content'->>'title','text',p_job.snapshot->'content'->>'description','textState','loaded',
      'price',(p_job.snapshot->'content'->>'priceCents')::numeric/100,'currency',p_job.snapshot->'content'->>'currency',
      'brand',p_job.snapshot->'content'->>'brandLabel','size',p_job.snapshot->'content'->>'sizeLabel',
      'publicationState',p_job.provider_state,'status',nullif(p_job.snapshot#>>'{content,conditionLabel}',''),
      'createdAt',null,'occurredAt',null,'publicationAge',null,
      'imageUrl',v_image,'imageUrls',case when v_image is null then '[]'::jsonb else jsonb_build_array(v_image) end,
      'metrics',jsonb_build_object('views',0,'favorites',0,'observedAt',null)),
      p_job.verified_at,p_job.verified_at)
    on conflict(workspace_id,connection_id,kind,external_id) do nothing returning id into v_entry_id;
  if v_entry_id is not null then
    perform realtime.send(jsonb_build_object('workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'externalId',p_job.external_id),
      'listing_entry_confirmed','workspace:' || p_job.workspace_id::text || ':marketplace_account:' || p_job.connection_id::text,true);
  end if;
  return v_entry_id;
end;
$$;
revoke all on function public.marketplace_create_confirmed_listing_entry(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_create_confirmed_listing_entry(public.marketplace_listing_jobs) to service_role;

-- Eine ungeklärte Preisänderung gilt als bestätigt, sobald der eigene Kontoabruf nach dem Speicherklick
-- genau den Zielpreis auf demselben Konto beobachtet. Ein alter Preis beweist dagegen nichts, weil
-- Vinteds Inseratliste verzögert sein kann; diesen Fall klärt nur die Nachprüfung im Bearbeitungsformular.
-- Bestätigt eine ungeklärte Preisänderung, wenn der Kontoabruf genau den Zielpreis zeigt und
-- Vinted das Inserat nach dem Schreibbeginn geändert hat. Ohne diesen Zeitstempel könnte ein
-- verzögerter Listenstand mit einem früheren, zufällig gleichen Preis die Änderung vortäuschen.
-- Ein alter Preis entscheidet hier nichts; das bleibt der lesenden Nachprüfung überlassen.
create or replace function public.marketplace_accept_imported_listing_price(p_workspace_id uuid,p_connection_id uuid,p_external_id text,p_observed_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries; v_price_cents numeric; v_source_updated_at timestamptz;
begin
  select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id
    and kind='publication' and external_id=p_external_id and observed_at=p_observed_at;
  if not found or p_observed_at>clock_timestamp()+interval '5 minutes'
    or jsonb_typeof(v_entry.body->'price') not in ('number','string') or v_entry.body->>'price' !~ '^[0-9]{1,7}([.][0-9]{1,2})?$'
    or jsonb_typeof(v_entry.body->'listingSourceUpdatedAt') is distinct from 'string'
    or v_entry.body->>'listingSourceUpdatedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then return; end if;
  v_price_cents:=round((v_entry.body->>'price')::numeric*100);
  v_source_updated_at:=(v_entry.body->>'listingSourceUpdatedAt')::timestamptz;
  with resolved as (
    update public.marketplace_account_actions action set state='succeeded',error_code=null,
        result=jsonb_build_object('status','confirmed','resolvedBy','account_import'),finished_at=clock_timestamp()
      from public.marketplace_connections account
      where account.workspace_id=action.workspace_id and account.id=action.connection_id and account.external_account_id=action.external_account_id
        and action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.is_write and action.kind='price_save' and action.state='outcome_unknown'
        and action.history_purged_at is null and action.resource_key='listing:'||p_external_id and action.write_started_at<p_observed_at
        -- Kleine Uhrabweichung zwischen Vinted und Datenbank zulassen; ältere Stände zählen nicht.
        and v_source_updated_at>=action.write_started_at-interval '30 seconds'
        and jsonb_typeof(action.payload->'priceCents')='number' and (action.payload->>'priceCents')::numeric=v_price_cents
      returning action.public_id
  )
  -- Geplante Nachprüfungen sind nach der Bestätigung überflüssig.
  update public.marketplace_account_actions pending set state='cancelled',error_code='superseded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
    from resolved where pending.reconciliation_action_id=resolved.public_id and pending.state='queued';
end;
$$;
revoke all on function public.marketplace_accept_imported_listing_price(uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_accept_imported_listing_price(uuid,uuid,text,timestamptz) to service_role;

-- Vinted meldet neue Inserate oft zuerst als "processing". Zeigt der eigene Kontostand das Inserat danach
-- veröffentlicht (auch schon reserviert oder verkauft), ist die Prüfung beendet und der bestätigte Auftrag
-- wechselt auf aktiv. Der ursprüngliche Anbieterbeleg und der Bestätigungszeitpunkt bleiben erhalten.
create or replace function public.marketplace_settle_published_listing_job(p_workspace_id uuid,p_connection_id uuid,p_external_id text)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  update public.marketplace_listing_jobs job set provider_state='active'
    from public.marketplace_account_entries entry,public.marketplace_connections account
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_id=p_external_id
      and job.state='confirmed' and job.action='publish' and job.provider_state='processing'
      and account.workspace_id=job.workspace_id and account.id=job.connection_id and account.external_account_id=job.external_account_id
      and entry.workspace_id=job.workspace_id and entry.connection_id=job.connection_id and entry.kind='publication' and entry.external_id=job.external_id
      and entry.body->>'publicationState' in ('active','reserved','ended') and entry.observed_at>job.verified_at;
end;
$$;
revoke all on function public.marketplace_settle_published_listing_job(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_settle_published_listing_job(uuid,uuid,text) to service_role;

-- Erst eine akzeptierte echte Anbieterlesekopie beendet den Schutz der neuen Kennung.
-- Bestätigt sowohl Relistings als auch normale Neuveröffentlichungen mit Erstellungsbeleg,
-- sobald der Kontoabgleich das Inserat aktiv auf demselben Konto beobachtet.
create or replace function public.marketplace_accept_relisting_import(p_workspace_id uuid,p_connection_id uuid,p_external_id text,p_observed_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs; v_entry public.marketplace_account_entries; v_entry_id uuid;
begin
  perform public.marketplace_accept_imported_listing_price(p_workspace_id,p_connection_id,p_external_id,p_observed_at);
  select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id
    and kind='publication' and external_id=p_external_id and observed_at=p_observed_at;
  if not found or p_observed_at>clock_timestamp()+interval '5 minutes' then return; end if;
  for v_job in select job.* from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id and account.external_account_id=job.external_account_id
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_id=p_external_id
      and p_observed_at>job.finished_at
      and (
        (job.state in ('confirmed','outcome_unknown') and job.snapshot ? 'relistExternalId' and job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(job))
        or (job.state='outcome_unknown' and job.action='publish' and not (job.snapshot ? 'relistExternalId'))
      ) for update of job loop
    if v_job.state='outcome_unknown' then
      if v_job.provider_result->>'externalId' is distinct from p_external_id
        or v_job.provider_result->>'externalAccountId' is distinct from v_job.external_account_id
        or ((v_job.snapshot ? 'relistExternalId') and not exists(select 1 from public.marketplace_listing_drafts draft where draft.id=v_job.draft_id and draft.workspace_id=v_job.workspace_id
          and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=v_job.external_account_id)) then continue; end if;
      -- Die neue Kennung stammt aus der echten Erstellungsantwort, der Aktivbeleg aus dem eigenen Konto.
      -- Inhalts- oder Fotowidersprüche bleiben ungeklärt; sie erzeugen trotzdem keine zweite Karte.
      if v_entry.body->>'publicationState' in ('active','processing') and v_job.error_code in (
        'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
        'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence') then
        perform public.marketplace_listing_finish_job(v_job,jsonb_build_object('outcome','confirmed','action','publish','externalId',p_external_id,
          'externalAccountId',v_job.external_account_id,'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(p_observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
        select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
      end if;
    end if;
    if v_job.snapshot ? 'relistExternalId' then
      v_entry_id:=public.marketplace_relink_relisting_entry(v_job);
      if v_entry_id is not null and (v_job.state='confirmed' or v_entry.body->>'publicationState' in ('active','processing')) then
        update public.marketplace_listing_jobs set relist_imported_at=p_observed_at where id=v_job.id;
      end if;
    end if;
  end loop;
  perform public.marketplace_settle_published_listing_job(p_workspace_id,p_connection_id,p_external_id);
end;
$$;
revoke all on function public.marketplace_accept_relisting_import(uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_accept_relisting_import(uuid,uuid,text,timestamptz) to service_role;

create or replace function public.marketplace_listing_finish_job(p_job public.marketplace_listing_jobs,p_result jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_outcome text; v_external_id text; v_provider_state text; v_verified_at timestamptz; v_error text; v_job public.marketplace_listing_jobs; v_result jsonb:=p_result;
begin
  if p_result is null or jsonb_typeof(p_result)<>'object' then raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
  v_outcome:=p_result->>'outcome';
  if v_outcome='confirmed' then
    -- Optional liefert der Cloud-Worker das bestätigte erste Vinted-Foto für die sofort sichtbare Karte.
    if (select count(*) from jsonb_object_keys(p_result))<>(case when p_result ? 'imageUrl' then 7 else 6 end)
      or (p_result ? 'imageUrl' and (p_job.action<>'publish' or jsonb_typeof(p_result->'imageUrl') is distinct from 'string'
        or char_length(p_result->>'imageUrl')>2048 or p_result->>'imageUrl' !~ '^https://images[1-9][0-9]*\.vinted\.net/[A-Za-z0-9/_.~%-]+(\?s=[0-9a-fA-F]{40,128})?$'))
      or p_result->>'action' is distinct from p_job.action or p_result->>'externalAccountId' is distinct from p_job.external_account_id or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string'
      or jsonb_typeof(p_result->'externalId') is distinct from 'string' or coalesce(p_result->>'externalId','') !~ '^[1-9][0-9]{0,31}$'
      or (p_job.action='vinted_draft' and p_result->>'providerState' is distinct from 'draft')
      or (p_job.action='publish' and coalesce(p_result->>'providerState','') not in ('active','processing'))
      or coalesce(p_result->>'verifiedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' then raise exception 'Ungültige Anbieterbestätigung.' using errcode='22023'; end if;
    begin v_verified_at:=(p_result->>'verifiedAt')::timestamptz; exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Bestätigungszeit.' using errcode='22023'; end;
    if to_char(v_verified_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') is distinct from p_result->>'verifiedAt'
      or v_verified_at>clock_timestamp()+interval '5 minutes' or (p_job.started_at is not null and v_verified_at<p_job.started_at-interval '5 minutes') then raise exception 'Bestätigungszeit gehört nicht zum Versuch.' using errcode='22023'; end if;
    v_external_id:=p_result->>'externalId'; v_provider_state:=p_result->>'providerState';
  elsif v_outcome in ('failed','outcome_unknown') then
    if (select count(*) from jsonb_object_keys(p_result)) not in (2,4) or jsonb_typeof(p_result->'errorCode') is distinct from 'string' or coalesce(p_result->>'errorCode','') !~ '^[a-z_]{1,80}$' then raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
    v_error:=p_result->>'errorCode';
    if p_result ? 'uploadedPhotoFolders' then
      if (select count(*) from jsonb_object_keys(p_result))<>4 or v_outcome<>'outcome_unknown' or v_error<>'provider_unconfirmed_save_response'
        or p_job.execution_mode<>'cloud' or p_job.action<>'publish' or p_job.state not in ('writing','outcome_unknown') or p_job.started_at is null
        or p_job.external_id is not null
        or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string' or p_result->>'externalAccountId' is distinct from p_job.external_account_id
        or ((p_job.snapshot ? 'relistExternalId') and (p_job.relist_publish_at is null
          or not exists(select 1 from public.marketplace_listing_drafts draft where draft.id=p_job.draft_id and draft.workspace_id=p_job.workspace_id
            and draft.connection_id=p_job.connection_id and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=p_job.external_account_id)))
        or jsonb_typeof(p_result->'uploadedPhotoFolders') is distinct from 'array' then raise exception 'Ungültiger Inserat-Fotobeleg.' using errcode='22023'; end if;
      if jsonb_array_length(p_result->'uploadedPhotoFolders') not between 1 and 20
        or jsonb_array_length(p_result->'uploadedPhotoFolders') is distinct from jsonb_array_length(p_job.snapshot->'images')
        or exists(select 1 from jsonb_array_elements(p_result->'uploadedPhotoFolders') folder
          where jsonb_typeof(folder)<>'string' or (folder #>> '{}') !~ '^[A-Za-z0-9_-]{33}$')
        or (select count(distinct folder) from jsonb_array_elements(p_result->'uploadedPhotoFolders') folder)<>jsonb_array_length(p_result->'uploadedPhotoFolders')
        then raise exception 'Ungültige Relist-Fotofolge.' using errcode='22023'; end if;
    elsif (select count(*) from jsonb_object_keys(p_result))=4 then
      if v_outcome<>'outcome_unknown' or p_job.action<>'publish' or p_job.started_at is null or p_job.state not in ('writing','outcome_unknown')
        or jsonb_typeof(p_result->'externalId') is distinct from 'string' or coalesce(p_result->>'externalId','') !~ '^[1-9][0-9]{0,31}$'
        or jsonb_typeof(p_result->'externalAccountId') is distinct from 'string' or p_result->>'externalAccountId' is distinct from p_job.external_account_id
        then raise exception 'Ungültiger Erstellungsbeleg.' using errcode='22023'; end if;
      v_external_id:=p_result->>'externalId';
    elsif v_outcome='outcome_unknown' and p_job.external_id is not null then
      v_external_id:=p_job.external_id;
      v_result:=p_result||jsonb_build_object('externalId',v_external_id,'externalAccountId',p_job.external_account_id);
    end if;
  else raise exception 'Ungültiges Inseratergebnis.' using errcode='22023'; end if;
  if v_external_id=p_job.snapshot->>'relistExternalId' then raise exception 'Das neue Inserat verwendet die alte Anbieterkennung.' using errcode='22023'; end if;
  if p_job.external_id is not null and v_external_id is distinct from p_job.external_id then raise exception 'Erstellungsbeleg darf nicht ersetzt werden.' using errcode='23505'; end if;
  if p_job.provider_result ? 'uploadedPhotoFolders' and v_outcome<>'confirmed' and p_job.provider_result<>v_result then
    raise exception 'Relist-Fotobeleg darf nicht ersetzt werden.' using errcode='23505';
  end if;
  if p_job.provider_result=v_result then return public.marketplace_listing_job_document(p_job); end if;
  if p_job.state='cancelled' and v_outcome='failed' and p_job.started_at is null then return public.marketplace_listing_job_document(p_job); end if;
  if p_job.state in ('confirmed','failed','cancelled') then raise exception 'Inseratergebnis bereits erfasst.' using errcode='23505'; end if;
  if v_outcome='confirmed' and (p_job.started_at is null or p_job.state not in ('writing','outcome_unknown')) then raise exception 'Inseratversuch wurde nicht begonnen.' using errcode='42501'; end if;
  if v_outcome<>'confirmed' and p_job.state not in ('claimed','writing','outcome_unknown') then raise exception 'Inseratversuch ungültig.' using errcode='42501'; end if;
  update public.marketplace_listing_jobs set state=v_outcome,external_id=v_external_id,provider_state=v_provider_state,verified_at=v_verified_at,error_code=v_error,
    provider_result=v_result,finished_at=clock_timestamp(),lease_expires_at=null where id=p_job.id returning * into v_job;
  if v_external_id is not null and v_job.snapshot ? 'relistExternalId' then
    perform public.marketplace_relink_relisting_entry(v_job);
    select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
  end if;
  if v_outcome='confirmed' and v_job.action='publish' then perform public.marketplace_remember_listing_photo_source(v_job,v_external_id); end if;
  -- Ein bestätigtes neues Cloud-Inserat erscheint sofort; der Folgeabgleich entfällt, sobald die Karte existiert.
  if v_outcome='confirmed' then perform public.marketplace_create_confirmed_listing_entry(v_job); end if;
  -- Meldet Vinted die Veröffentlichung noch als in Prüfung, folgt eine gezielte Statusprüfung nur dieses Eintrags.
  if v_outcome='confirmed' and v_job.action='publish' and v_job.execution_mode='cloud' and v_provider_state='processing' then
    perform public.marketplace_schedule_listing_state_read(entry.id,v_job.requested_by)
      from public.marketplace_account_entries entry
      where entry.workspace_id=v_job.workspace_id and entry.connection_id=v_job.connection_id and entry.kind='publication' and entry.external_id=v_external_id;
  end if;
  if v_external_id is not null or v_result ? 'uploadedPhotoFolders' then perform public.marketplace_request_relisting_import(v_job); end if;
  return public.marketplace_listing_job_document(v_job);
end;
$$;

create or replace function public.marketplace_local_listing_finish(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_job_id text,p_claim_token uuid,p_result jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  -- Eine bereits ausgelöste Aktion darf auch nach Widerruf noch ihrem alten Versuch zugeordnet werden.
  -- Das erlaubt keine neue Schreibaktion und verlangt weiterhin das ursprüngliche Geheimnis und die Versuchkennung.
  select * into v_job from public.marketplace_listing_jobs where workspace_id=p_workspace_id and (connection_id=p_connection_id or (connection_id is null and snapshot->>'connectionId'=p_connection_id::text)) and id=p_job_id::bigint and execution_mode='local'
    and claim_token=p_claim_token and claim_local_token_hash=p_token_hash for update;
  if not found then raise exception 'Inseratversuch ungültig.' using errcode='42501'; end if;
  return public.marketplace_listing_finish_job(v_job,p_result);
end;
$$;

revoke all on function public.marketplace_local_listing_authorized(uuid,uuid,text),public.marketplace_listing_job_valid(public.marketplace_listing_jobs),public.marketplace_local_listing_claim(uuid,uuid,text),public.marketplace_local_listing_check(uuid,uuid,text,text,uuid),public.marketplace_local_listing_begin(uuid,uuid,text,text,uuid),public.marketplace_listing_finish_job(public.marketplace_listing_jobs,jsonb),public.marketplace_local_listing_finish(uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.marketplace_local_listing_authorized(uuid,uuid,text),public.marketplace_listing_job_valid(public.marketplace_listing_jobs),public.marketplace_local_listing_claim(uuid,uuid,text),public.marketplace_local_listing_check(uuid,uuid,text,text,uuid),public.marketplace_local_listing_begin(uuid,uuid,text,text,uuid),public.marketplace_listing_finish_job(public.marketplace_listing_jobs,jsonb),public.marketplace_local_listing_finish(uuid,uuid,text,text,uuid,jsonb) to service_role;

-- Ein Rückwechsel zur alten Konfiguration darf bereits entzogene Rechte nicht wiederbeleben.
-- SECURITY DEFINER entzieht nur Rechte der geänderten Verbindung; deren Nutzer haben keine direkten Auftrags-Schreibrechte.
create or replace function public.marketplace_revoke_changed_listing_connection()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(91731,1);
  update public.marketplace_listing_permissions set revoked_at=clock_timestamp(),authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=old.workspace_id and connection_id=old.id and revoked_at is null;
  update public.marketplace_listing_jobs set state=case when started_at is not null then 'outcome_unknown' else 'cancelled' end,error_code='connection_changed',lease_expires_at=null
    where workspace_id=old.workspace_id and connection_id=old.id and state in ('queued','paused','claimed','writing');
  return null;
end;
$$;
revoke all on function public.marketplace_revoke_changed_listing_connection() from public,anon,authenticated;
grant execute on function public.marketplace_revoke_changed_listing_connection() to service_role;
create trigger marketplace_revoke_changed_listing_connection after update of execution_mode,external_account_id,status on public.marketplace_connections
for each row when(old.execution_mode is distinct from new.execution_mode or old.external_account_id is distinct from new.external_account_id
  or (old.status is distinct from new.status and new.status in ('paused','blocked','disconnected')))
execute function public.marketplace_revoke_changed_listing_connection();

-- Erst nach der letzten Karte des vollständigen Kontoabrufs ist eine eindeutige Zuordnung möglich.
create or replace function public.marketplace_confirm_imported_relist_photos()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  v_job public.marketplace_listing_jobs;
  v_candidates uuid[];
  v_entry public.marketplace_account_entries;
begin
  if new.observed_at>clock_timestamp()+interval '5 minutes' then return new; end if;
  for v_job in
    select job.* from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id
      and account.external_account_id=job.external_account_id and account.marketplace='vinted' and account.execution_mode='cloud' and account.status='connected'
    where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.state='outcome_unknown'
      and job.execution_mode='cloud' and job.action='publish' and job.external_id is null and job.finished_at<new.observed_at
      and job.error_code='provider_unconfirmed_save_response' and job.provider_result ? 'uploadedPhotoFolders'
      and job.provider_result->>'externalAccountId'=job.external_account_id
      and (not (job.snapshot ? 'relistExternalId') or (public.marketplace_relisting_job_is_latest(job)
        and exists(select 1 from public.marketplace_listing_drafts draft where draft.id=job.draft_id and draft.workspace_id=job.workspace_id
          and draft.connection_id=job.connection_id and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=job.external_account_id)))
      and public.marketplace_workspace_authorization_valid(job.workspace_id,job.requested_by)
    for update of job
  loop
    select array_agg(candidate.id) into v_candidates from (
      select entry.id from public.marketplace_account_entries entry
      where entry.workspace_id=new.workspace_id and entry.connection_id=new.connection_id and entry.kind='publication'
        and entry.observed_at=new.observed_at and entry.external_id is distinct from (v_job.snapshot->>'relistExternalId')
        and entry.external_id ~ '^[1-9][0-9]{0,31}$'
        and (select jsonb_agg(substring(photo.url from
          '^https://images[1-9][0-9]*\.vinted\.net/tc?/([A-Za-z0-9_-]{33})/(?:f[1-9][0-9]{0,4}|[1-9][0-9]{0,4}x[1-9][0-9]{0,4})/(?:[0-9]{1,20}\.(?:webp|jpg|png)|[a-f0-9]{8}\.jpeg)(?:\?s=[0-9a-fA-F]{40,128})?$') order by photo.position)
          from jsonb_array_elements_text(case when jsonb_typeof(entry.body->'imageUrls')='array' then entry.body->'imageUrls' else '[]'::jsonb end)
            with ordinality photo(url,position))=v_job.provider_result->'uploadedPhotoFolders'
      limit 2
    ) candidate;
    if cardinality(v_candidates)>1 then
      -- Auch wenn eine der beiden Karten später verschwindet, bleibt die Zuordnung mehrdeutig.
      update public.marketplace_listing_jobs set error_code='provider_ambiguous_relist_photos' where id=v_job.id;
      continue;
    end if;
    if v_candidates is null then continue; end if;
    select * into strict v_entry from public.marketplace_account_entries where id=v_candidates[1] for update;
    if coalesce(v_entry.body->>'publicationState','') not in ('active','processing')
      or not exists(select 1 from public.marketplace_listing_statistic_items item where item.workspace_id=v_job.workspace_id
        and item.connection_id=v_job.connection_id and item.external_id=v_entry.external_id and item.first_seen_at>=v_job.started_at)
      or v_entry.body->>'title' is distinct from v_job.snapshot#>>'{content,title}'
      or v_entry.body->>'textState' is distinct from 'loaded' or v_entry.body->>'text' is distinct from v_job.snapshot#>>'{content,description}'
      or v_entry.body->'price' is distinct from to_jsonb((v_job.snapshot#>>'{content,priceCents}')::numeric/100)
      or v_entry.body->>'currency' is distinct from v_job.snapshot#>>'{content,currency}'
      or (nullif(v_job.snapshot#>>'{content,brandLabel}','') is not null and v_entry.body->>'brand' is distinct from v_job.snapshot#>>'{content,brandLabel}')
      -- Die Kleiderschrankkarte zeigt oft mehrere Ländergrößen (z. B. L / 40 / 12).
      -- Ist die gespeicherte Auswahl lesbar, entscheidet die Anbieter-ID statt dieses Anzeigetexts.
      or (case when jsonb_typeof(v_job.snapshot#>'{content,sizeId}')='number'
          and jsonb_typeof(v_entry.body#>'{listingContent,sizeId}')='number'
        then v_entry.body#>'{listingContent,sizeId}' is distinct from v_job.snapshot#>'{content,sizeId}'
        -- Ohne lesbare ID genügt eine der angezeigten Ländergrößen (M in „M / 38 / 10“).
        else nullif(v_job.snapshot#>>'{content,sizeLabel}','') is not null and v_entry.body->>'size' is distinct from v_job.snapshot#>>'{content,sizeLabel}'
          and not coalesce(v_job.snapshot#>>'{content,sizeLabel}'=any(regexp_split_to_array(v_entry.body->>'size','\s*/\s*')),false) end)
      or exists(select 1 from public.marketplace_listing_jobs other where other.id<>v_job.id and other.workspace_id=v_job.workspace_id
        and other.connection_id=v_job.connection_id and (other.external_id=v_entry.external_id or other.relist_entry_id=v_entry.id
          or other.provider_result->'uploadedPhotoFolders'=v_job.provider_result->'uploadedPhotoFolders'))
      or exists(select 1 from public.marketplace_account_entries child where child.parent_id=v_entry.id) then continue; end if;
    perform public.marketplace_listing_finish_job(v_job,jsonb_build_object('outcome','confirmed','action','publish','externalId',v_entry.external_id,
      'externalAccountId',v_job.external_account_id,'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(new.observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    if v_job.snapshot ? 'relistExternalId' then
      update public.marketplace_listing_jobs set relist_imported_at=new.observed_at where id=v_job.id;
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.marketplace_confirm_imported_relist_photos() from public,anon,authenticated;
grant execute on function public.marketplace_confirm_imported_relist_photos() to service_role;
create trigger marketplace_confirm_imported_relist_photos
  after insert or update on public.marketplace_account_sync_sources
  for each row when (new.area='publications' and new.status='complete')
  execute function public.marketplace_confirm_imported_relist_photos();

-- Manuelle Zuordnung einer durch Vinted bereits veröffentlichten, eindeutig passenden Neuanlage.
-- Ohne Anbieter-ID oder Uploadbeleg bestätigt nur der ausdrückliche zweite Aufruf durch den Nutzer.
create or replace function public.marketplace_reconcile_existing_publication(
  p_workspace_id uuid, p_job_id text, p_expected_version bigint, p_external_id text default null
)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_job public.marketplace_listing_jobs;
  v_candidates uuid[];
  v_entry public.marketplace_account_entries;
  v_content jsonb;
  v_observed timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if coalesce(p_job_id,'') !~ '^[1-9][0-9]{0,17}$' or p_expected_version is null
    or (p_external_id is not null and p_external_id !~ '^[1-9][0-9]{0,31}$') then
    raise exception 'Ungültige Artikelzuordnung.' using errcode='22023';
  end if;
  select job.* into v_job
    from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id
      and account.marketplace='vinted' and account.execution_mode='cloud' and account.status='connected'
      and account.external_account_id=job.external_account_id
    where job.workspace_id=p_workspace_id and job.id=p_job_id::bigint
    for update of account,job;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  if v_job.version<>p_expected_version or v_job.execution_mode<>'cloud' or v_job.action<>'publish'
    or v_job.state<>'outcome_unknown' or v_job.error_code is distinct from 'provider_unconfirmed_save_response'
    or v_job.external_id is not null or v_job.started_at is null or v_job.finished_at is null
    or coalesce(v_job.provider_result ? 'uploadedPhotoFolders',false)
    -- Ohne belegte Löschung kann ein gleiches Inserat noch das Original sein.
    or (v_job.snapshot ? 'relistExternalId' and not exists(select 1 from public.marketplace_listing_drafts draft
      where draft.id=v_job.draft_id and draft.relist_deleted_at is not null)) then
    return jsonb_build_object('status','unavailable');
  end if;
  v_content:=v_job.snapshot->'content';
  select array_agg(candidate.id) into v_candidates from (
    select entry.id from public.marketplace_account_entries entry
    join public.marketplace_listing_statistic_items item on item.workspace_id=entry.workspace_id
      and item.connection_id=entry.connection_id and item.external_id=entry.external_id
    where entry.workspace_id=p_workspace_id and entry.connection_id=v_job.connection_id
      and entry.kind='publication' and entry.external_id ~ '^[1-9][0-9]{0,31}$'
      and entry.body->>'publicationState' in ('active','processing')
      and entry.observed_at between greatest(v_job.finished_at,clock_timestamp()-interval '1 day') and clock_timestamp()+interval '5 minutes'
      and item.first_seen_at between v_job.started_at and v_job.finished_at+interval '30 minutes'
      and entry.body->>'title'=v_content->>'title' and entry.body->>'textState'='loaded'
      and entry.body->>'text'=v_content->>'description'
      and entry.body->'price'=to_jsonb((v_content->>'priceCents')::numeric/100)
      and entry.body->>'currency'=v_content->>'currency'
      and entry.body#>'{listingContent,categoryId}'=v_content->'categoryId'
      and (v_content->>'brandId' is null or entry.body#>'{listingContent,brandId}'=v_content->'brandId')
      and (v_content->>'sizeId' is null or entry.body#>'{listingContent,sizeId}'=v_content->'sizeId')
      and case when jsonb_typeof(entry.body->'imageUrls')='array'
        then jsonb_array_length(entry.body->'imageUrls')=jsonb_array_length(v_job.snapshot->'images') else false end
      and not exists(select 1 from public.marketplace_listing_jobs other
        where other.workspace_id=p_workspace_id and other.connection_id=v_job.connection_id and other.id<>v_job.id
        and (other.external_id=entry.external_id or other.snapshot->>'relistExternalId'=entry.external_id
          or other.relist_entry_id=entry.id
          or (other.state in ('writing','outcome_unknown') and other.action='publish'
            and other.started_at between v_job.started_at-interval '30 minutes' and v_job.finished_at+interval '30 minutes'
            and other.snapshot->'content'=v_content)))
    limit 2
  ) candidate;
  if cardinality(v_candidates) is distinct from 1 then return jsonb_build_object('status','unavailable'); end if;
  select * into strict v_entry from public.marketplace_account_entries where id=v_candidates[1] for update;
  if p_external_id is null then
    return jsonb_build_object('status','candidate','title',v_entry.body->>'title','externalId',v_entry.external_id);
  end if;
  if p_external_id is distinct from v_entry.external_id then return jsonb_build_object('status','unavailable'); end if;
  v_observed:=v_entry.observed_at;
  perform public.marketplace_listing_finish_job(v_job,jsonb_build_object(
    'outcome','confirmed','action','publish','externalId',v_entry.external_id,'externalAccountId',v_job.external_account_id,
    'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(v_observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  if v_job.snapshot ? 'relistExternalId' then
    update public.marketplace_listing_jobs set relist_imported_at=v_observed where id=v_job.id;
  end if;
  select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
  return jsonb_build_object('status','confirmed','job',public.marketplace_listing_job_document(v_job));
end;
$$;
revoke all on function public.marketplace_reconcile_existing_publication(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.marketplace_reconcile_existing_publication(uuid,text,bigint,text) to authenticated;

-- Bewusstes Verwerfen eines bereits beendeten, ungeklärten Flipbase-Entwurfs.
-- Keine Aktion auf Vinted: eine dort vorhandene Anzeige bleibt unverändert.
create or replace function public.marketplace_discard_uncertain_listing_draft(
  p_workspace_id uuid, p_id text, p_expected_revision bigint, p_job_id text, p_expected_job_version bigint
)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  v_draft public.marketplace_listing_drafts;
  v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if coalesce(p_id,'') !~ '^[1-9][0-9]{0,17}$' or coalesce(p_job_id,'') !~ '^[1-9][0-9]{0,17}$'
    or p_expected_revision is null or p_expected_job_version is null then
    raise exception 'Ungültige Auftragszuordnung.' using errcode='22023';
  end if;
  v_draft:=public.marketplace_lock_listing_draft(p_id);
  if v_draft.workspace_id<>p_workspace_id or v_draft.relist_external_id is not null then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  select * into v_job from public.marketplace_listing_jobs
    where workspace_id=p_workspace_id and draft_id=v_draft.id and id=p_job_id::bigint
    for update;
  if not found or v_draft.revision<>p_expected_revision or v_job.version<>p_expected_job_version
    or v_job.state<>'outcome_unknown' or v_job.action<>'publish' or v_job.snapshot ? 'relistExternalId'
    or v_job.finished_at is null or coalesce(v_job.lease_expires_at>clock_timestamp(),false)
    or coalesce((public.marketplace_listing_job_document(v_job)->>'confirmationPending')::boolean,false)
    or exists(select 1 from public.marketplace_listing_jobs other
      where other.workspace_id=p_workspace_id and other.draft_id=v_draft.id and other.id<>v_job.id
        and (other.state in ('queued','paused','claimed','writing','outcome_unknown','confirmed')
          or (other.action='publish' and other.id>v_job.id))) then
    raise exception 'Entwurf oder Auftragsstatus haben sich geändert. Aktualisiere die Übersicht.' using errcode='40001';
  end if;
  update public.marketplace_listing_jobs
    set state='cancelled', error_code='draft_discarded_after_unconfirmed_publish'
    where id=v_job.id;
  perform public.marketplace_delete_listing_draft(p_workspace_id,p_id,p_expected_revision);
end;
$$;
revoke all on function public.marketplace_discard_uncertain_listing_draft(uuid,text,bigint,text,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_discard_uncertain_listing_draft(uuid,text,bigint,text,bigint) to authenticated;

-- Nach eigener Kontrolle auf Vinted kann der Auftrag enden und der Entwurf bestehen bleiben.
create or replace function public.marketplace_release_uncertain_listing_draft(
  p_workspace_id uuid, p_id text, p_expected_revision bigint, p_job_id text, p_expected_job_version bigint
)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  v_draft public.marketplace_listing_drafts;
  v_job public.marketplace_listing_jobs;
  v_title text;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if coalesce(p_id,'') !~ '^[1-9][0-9]{0,17}$' or coalesce(p_job_id,'') !~ '^[1-9][0-9]{0,17}$'
    or p_expected_revision is null or p_expected_job_version is null then
    raise exception 'Ungültige Auftragszuordnung.' using errcode='22023';
  end if;
  v_draft:=public.marketplace_lock_listing_draft(p_id);
  if v_draft.workspace_id<>p_workspace_id then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  select * into v_job from public.marketplace_listing_jobs
    where workspace_id=p_workspace_id and draft_id=v_draft.id and id=p_job_id::bigint
    for update;
  if not found or v_draft.revision<>p_expected_revision or v_job.version<>p_expected_job_version
    or v_job.state<>'outcome_unknown' or v_job.action<>'publish' or v_job.execution_mode<>'cloud'
    or v_job.external_id is not null
    -- Ein Relist bleibt nach bestätigter Löschung als wiederaufnehmbarer Arbeitsstand bestehen.
    or (v_job.snapshot ? 'relistExternalId' and v_draft.relist_deleted_at is null)
    or v_job.finished_at is null or coalesce(v_job.lease_expires_at>clock_timestamp(),false)
    or coalesce((public.marketplace_listing_job_document(v_job)->>'confirmationPending')::boolean,false)
    or exists(select 1 from public.marketplace_listing_jobs other
      where other.workspace_id=p_workspace_id and other.draft_id=v_draft.id and other.id<>v_job.id
        and (other.state in ('queued','paused','claimed','writing','outcome_unknown','confirmed')
          or (other.action='publish' and other.id>v_job.id))) then
    raise exception 'Entwurf oder Auftragsstatus haben sich geändert. Aktualisiere die Übersicht.' using errcode='40001';
  end if;
  if not exists(
    select 1 from public.marketplace_operations op
    join public.marketplace_connections account on account.workspace_id=op.workspace_id and account.id=op.connection_id
    where op.workspace_id=p_workspace_id and op.connection_id=v_job.connection_id
      and account.id=v_draft.connection_id and account.external_account_id=v_job.external_account_id
      and account.status='connected' and not account.account_banned
      and op.kind='sync' and op.state='succeeded' and op.source_results->'publications'->>'status'='complete'
      and op.observed_at>greatest(v_job.finished_at,clock_timestamp()-interval '15 minutes')
  ) then
    raise exception 'Gleiche deinen Vinted-Kleiderschrank vollständig ab und versuche es danach erneut.' using errcode='55000';
  end if;
  v_title:=lower(btrim(regexp_replace(v_job.snapshot->'content'->>'title','[[:space:]]+',' ','g')));
  if coalesce(v_title,'')='' or exists(
    select 1 from public.marketplace_account_entries entry
    where entry.workspace_id=p_workspace_id and entry.connection_id=v_job.connection_id and entry.kind='publication'
      and entry.external_id is distinct from v_job.snapshot->>'relistExternalId'
      and lower(btrim(regexp_replace(entry.body->>'title','[[:space:]]+',' ','g')))=v_title
  ) then
    raise exception 'Im Vinted-Kleiderschrank könnte bereits ein passendes Inserat stehen. Prüfe den Auftrag erneut.' using errcode='55000';
  end if;
  update public.marketplace_listing_jobs
    -- Ein Relist gilt als gescheitert, damit er über „Relist fortsetzen“ mit demselben Arbeitsstand weiterläuft.
    set state=case when v_job.snapshot ? 'relistExternalId' then 'failed' else 'cancelled' end,
      error_code='publish_released_after_review', lease_expires_at=null, claim_token=null, cloud_worker_id=null, cloud_worker_epoch=null
    where id=v_job.id;
end;
$$;
revoke all on function public.marketplace_release_uncertain_listing_draft(uuid,text,bigint,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_release_uncertain_listing_draft(uuid,text,bigint,text,bigint) to authenticated;
