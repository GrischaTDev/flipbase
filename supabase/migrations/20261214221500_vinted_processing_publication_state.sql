-- Vinted-Inserate in Anbieterprüfung ("Vorgang wird geprüft" / delayed_publication) als eigenen
-- Zustand `processing` erhalten und bei bestätigtem Fotobeleg oder Abgleich entsprechend anerkennen.

create or replace function public.marketplace_preserve_publication_time()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  v_published_at timestamptz;
  v_previous jsonb:='{}'::jsonb;
  v_previous_observed_at timestamptz;
  v_draft_observed_at timestamptz;
  v_source jsonb;
  v_state text;
  v_created_at jsonb;
  v_age jsonb;
begin
  if new.kind<>'publication' or not exists(select 1 from public.marketplace_connections c
    where c.workspace_id=new.workspace_id and c.id=new.connection_id and c.marketplace='vinted') then return new; end if;
  if tg_op='UPDATE' and row(new.workspace_id,new.connection_id,new.kind,new.external_id)
    is not distinct from row(old.workspace_id,old.connection_id,old.kind,old.external_id) then
    -- Ein verspäteter Abruf darf weder Status noch Chronologie einer neueren Lesekopie ersetzen.
    if new.observed_at<old.observed_at then return old; end if;
    v_previous:=old.body;
    v_previous_observed_at:=old.observed_at;
  elsif tg_op='INSERT' then
    -- BEFORE INSERT läuft auch vor ON CONFLICT. Bekannte Entwürfe müssen schon hier erhalten bleiben,
    -- damit excluded.body aus einem alten Client nicht künstlich den expliziten Zustand unknown erhält.
    select e.body,e.observed_at into v_previous,v_previous_observed_at from public.marketplace_account_entries e
      where e.workspace_id=new.workspace_id and e.connection_id=new.connection_id
        and e.kind='publication' and e.external_id=new.external_id;
    v_previous:=coalesce(v_previous,'{}'::jsonb);
  end if;
  v_state:=case when new.body->>'publicationState' in ('active','reserved','draft','hidden','processing','ended','unknown')
    then new.body->>'publicationState'
    when v_previous->>'publicationState' in ('active','reserved','draft','hidden','processing','ended','unknown')
    then v_previous->>'publicationState' else 'unknown' end;
  -- Nur die Datenbank schreibt diesen Quellenanker. Er bleibt auch nach draft → active erhalten,
  -- damit ein späterer Folgeimport keine Veröffentlichung vor dem letzten Entwurf wiederbelebt.
  if public.marketplace_publication_time_valid(v_previous->>'publicationDraftObservedAt',new.observed_at) then
    v_draft_observed_at:=(v_previous->>'publicationDraftObservedAt')::timestamptz;
  end if;
  if v_previous->>'publicationState'='draft' then
    v_draft_observed_at:=greatest(v_draft_observed_at,least(v_previous_observed_at,statement_timestamp()));
  end if;
  if v_state='draft' then
    v_draft_observed_at:=greatest(v_draft_observed_at,least(new.observed_at,statement_timestamp()));
  end if;
  v_published_at:=public.marketplace_confirmed_publication_time(new.workspace_id,new.connection_id,new.external_id);
  if v_published_at<=v_draft_observed_at then v_published_at:=null; end if;

  if public.marketplace_publication_time_valid(new.body->>'createdAt',new.observed_at) then
    v_created_at:=new.body->'createdAt';
  elsif public.marketplace_publication_time_valid(v_previous->>'createdAt',new.observed_at) then
    v_created_at:=v_previous->'createdAt';
  end if;
  -- Vor dieser Trennung enthielt occurredAt das Vinted-Feld created_at. Ohne identischen eigenen
  -- Veröffentlichungsbeleg wird diese alte Quellzeit konservativ als Erstellung erhalten.
  -- Ein moderner Import mit explizitem createdAt wird niemals auf diese Weise umgedeutet.
  for v_source in select value from jsonb_array_elements(jsonb_build_array(new.body,v_previous)) loop
    if v_created_at is null and not v_source ? 'createdAt'
      and public.marketplace_publication_time_valid(v_source->>'occurredAt',new.observed_at) then
      if not exists(select 1 from public.marketplace_listing_jobs j
        join public.marketplace_connections c on c.workspace_id=j.workspace_id and c.id=j.connection_id
          and c.marketplace='vinted' and c.external_account_id=j.external_account_id
        where j.workspace_id=new.workspace_id and j.connection_id=new.connection_id and j.external_id=new.external_id
          and j.state='confirmed' and j.action='publish' and j.provider_state='active'
          and date_trunc('milliseconds',j.verified_at)=date_trunc('milliseconds',(v_source->>'occurredAt')::timestamptz)) then
        v_created_at:=v_source->'occurredAt';
      end if;
    end if;
  end loop;

  v_age:=case when jsonb_typeof(new.body->'publicationAge')='object' then new.body->'publicationAge' end;
  if v_age is null and coalesce(v_previous->>'publicationState','unknown') not in ('draft','hidden','processing')
    and jsonb_typeof(v_previous->'publicationAge')='object' then v_age:=v_previous->'publicationAge'; end if;
  -- Aktuelle Quellenzustände gewinnen immer vor einem historischen Veröffentlichungsauftrag.
  if v_state not in ('active','reserved') then v_published_at:=null; end if;
  if v_state in ('draft','hidden','processing') or v_published_at is not null then v_age:=null; end if;
  new.body:=(new.body-'publicationDraftObservedAt')||jsonb_build_object(
    'publicationState',v_state,'createdAt',v_created_at,
    'occurredAt',case when v_published_at is not null then to_char(v_published_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'publicationAge',v_age);
  if v_draft_observed_at is not null then
    new.body:=new.body||jsonb_build_object('publicationDraftObservedAt',to_char(v_draft_observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
  end if;
  -- Die vorhandene globale Cursorabfrage verwendet sort_at und id. Abruf- oder Updatezeiten
  -- sind keine Artikelchronologie; die feste Epoche legt unbekannte Artikel stabil ans Ende.
  new.sort_at:=coalesce(v_published_at,
    case when v_state in ('active','reserved','ended','unknown') then public.marketplace_publication_age_sort_at(v_age,new.observed_at) end,
    (v_created_at#>>'{}')::timestamptz,
    '1970-01-01T00:00:00Z'::timestamptz);
  return new;
end;
$$;

create or replace function public.marketplace_ingest_local_extension(p_workspace_id uuid,p_connection_id uuid,p_token_hash text,p_snapshot jsonb default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_connection public.marketplace_connections; v_grant public.marketplace_local_extension_grants; v_observed timestamptz; v_entry jsonb; v_count integer:=0; v_complete boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.execution_mode<>'local' or v_connection.status in ('paused','blocked','disconnected') then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  select * into v_grant from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and token_hash=p_token_hash for update;
  if not found or v_grant.revoked_at is not null or v_grant.expires_at<=clock_timestamp()
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,v_grant.approved_by)
    or not public.marketplace_local_extension_user_valid(v_grant.approved_by)
    or (v_connection.external_account_id is not null and v_connection.external_account_id<>v_grant.external_account_id) then raise exception 'Lokale Freigabe ungültig' using errcode='42501'; end if;
  if p_snapshot is null then
    update public.marketplace_local_extension_grants set last_seen_at=clock_timestamp() where id=v_grant.id;
    return jsonb_build_object('ok',true,'externalAccountId',v_grant.external_account_id,'expiresAt',v_grant.expires_at,'messagesRead',v_grant.messages_read,'messagesSend',v_grant.messages_send,'inboxSyncedAt',(
      select max(last_success_at) from public.marketplace_account_sync_sources where workspace_id=p_workspace_id and connection_id=p_connection_id and area in ('conversations','messages')));
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or octet_length(p_snapshot::text)>524288
    or jsonb_typeof(p_snapshot->'identity') is distinct from 'object' or p_snapshot->'identity'->>'id' is distinct from v_grant.external_account_id then raise exception 'Kontoidentität stimmt nicht überein' using errcode='42501'; end if;
  if jsonb_typeof(p_snapshot->'entries') is distinct from 'array' or jsonb_array_length(p_snapshot->'entries')>501
    or jsonb_typeof(p_snapshot->'publicationsComplete') is distinct from 'boolean' or jsonb_typeof(p_snapshot->'observedAt') is distinct from 'string'
    or jsonb_typeof(p_snapshot->'identity'->'username') is distinct from 'string' or char_length(p_snapshot->'identity'->>'username') not between 1 and 120 then raise exception 'Ungültiger lokaler Import' using errcode='22023'; end if;
  begin v_observed:=(p_snapshot->>'observedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Abrufzeit' using errcode='22023'; end;
  if not isfinite(v_observed) or v_observed>clock_timestamp()+interval '5 minutes' or v_observed<clock_timestamp()-interval '24 hours'
    or v_observed<=coalesce((select max(observed_at) from public.marketplace_account_sync_sources where workspace_id=p_workspace_id and connection_id=p_connection_id and area in ('profile','publications')),'-infinity') then raise exception 'Veralteter Import' using errcode='22023'; end if;
  if (select count(*) from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind'='profile')<>1
    or exists(select 1 from jsonb_array_elements(p_snapshot->'entries') e group by e->>'kind',e->>'externalId' having count(*)>1) then raise exception 'Ungültige Einträge' using errcode='22023'; end if;
  for v_entry in select value from jsonb_array_elements(p_snapshot->'entries') loop
    if jsonb_typeof(v_entry) is distinct from 'object' or v_entry->>'kind' is null or v_entry->>'kind' not in ('profile','publication')
      or jsonb_typeof(v_entry->'body') is distinct from 'object' or jsonb_typeof(v_entry->'externalId') is distinct from 'string' or v_entry->>'externalId' !~ '^[1-9][0-9]{0,31}$'
      or jsonb_typeof(v_entry->'sortAt') is distinct from 'string'
      or exists(select 1 from jsonb_object_keys(v_entry->'body') field where field<>all(case when v_entry->>'kind'='profile' then array['username','displayName','location','bio','bioState','imageUrl','feedbackCount','feedbackReputation','positiveFeedbackCount','neutralFeedbackCount','negativeFeedbackCount','itemCount','observedAt'] else array['title','text','textState','occurredAt','createdAt','publicationState','publicationAge','price','currency','status','imageUrl','imageUrls','metrics','promoted','brand','size','priceLabel','isClosed','isReserved'] end))
      or (v_entry->>'kind'='profile' and (v_entry->>'externalId'<>v_grant.external_account_id or v_entry->'body'->>'username' is distinct from p_snapshot->'identity'->>'username')) then raise exception 'Ungültiger Kontoeintrag' using errcode='22023'; end if;
    begin
      if not isfinite((v_entry->>'sortAt')::timestamptz) then raise exception 'Ungültige Eintragszeit' using errcode='22023'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Ungültige Eintragszeit' using errcode='22023'; end;
    if v_entry->>'kind'='publication' then
      if (v_entry->'body' ? 'publicationState' and (
          jsonb_typeof(v_entry->'body'->'publicationState') is distinct from 'string'
          or v_entry->'body'->>'publicationState' not in ('active','reserved','draft','hidden','processing','ended','unknown')))
        or (coalesce(v_entry->'body'->'createdAt','null'::jsonb)<>'null'::jsonb and (
          jsonb_typeof(v_entry->'body'->'createdAt') is distinct from 'string'
          or not public.marketplace_publication_time_valid(v_entry->'body'->>'createdAt',v_observed)))
        or (coalesce(v_entry->'body'->'occurredAt','null'::jsonb)<>'null'::jsonb and (
          jsonb_typeof(v_entry->'body'->'occurredAt') is distinct from 'string'
          or not public.marketplace_publication_time_valid(v_entry->'body'->>'occurredAt',v_observed)))
        or (coalesce(v_entry->'body'->'publicationAge','null'::jsonb)<>'null'::jsonb
          and public.marketplace_publication_age_sort_at(v_entry->'body'->'publicationAge',v_observed) is null)
      then raise exception 'Ungültige Inseratquelle' using errcode='22023'; end if;
    end if;
    if v_entry->>'kind'='publication' and not public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,v_entry->>'externalId') then continue; end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
      values(p_workspace_id,p_connection_id,v_entry->>'kind',v_entry->>'externalId',v_entry->'body',(v_entry->>'sortAt')::timestamptz,v_observed)
      on conflict(workspace_id,connection_id,kind,external_id) do update set body=excluded.body,sort_at=excluded.sort_at,observed_at=excluded.observed_at;
    if v_entry->>'kind'='publication' then
      v_count:=v_count+1;
      perform public.marketplace_accept_relisting_import(p_workspace_id,p_connection_id,v_entry->>'externalId',v_observed);
    end if;
  end loop;
  v_complete:=(p_snapshot->>'publicationsComplete')::boolean;
  insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,observed_at,last_success_at,last_complete_at)
    values(p_workspace_id,p_connection_id,'profile','complete',v_observed,v_observed,v_observed),
      (p_workspace_id,p_connection_id,'publications',case when v_complete then 'complete' else 'partial' end,v_observed,v_observed,case when v_complete then v_observed end)
    on conflict(workspace_id,connection_id,area) do update set status=excluded.status,failure=null,observed_at=excluded.observed_at,last_success_at=excluded.last_success_at,
      last_complete_at=coalesce(excluded.last_complete_at,public.marketplace_account_sync_sources.last_complete_at);
  update public.marketplace_connections set external_account_id=v_grant.external_account_id,status='connected',capabilities=capabilities || '{"profile.read":"verified","listings.read":"verified"}'::jsonb,last_synced_at=greatest(last_synced_at,v_observed),updated_at=clock_timestamp() where id=p_connection_id;
  perform public.marketplace_account_ban_apply(p_connection_id, p_snapshot->'accountBan', v_observed);
  update public.marketplace_local_extension_grants set last_seen_at=clock_timestamp() where id=v_grant.id;
  if v_grant.expires_at<=clock_timestamp() then raise exception 'Lokale Freigabe abgelaufen' using errcode='42501'; end if;
  return jsonb_build_object('ok',true,'counts',jsonb_build_object('profile',1,'publication',v_count),'observedAt',v_observed);
end;
$$;

create or replace function public.marketplace_request_relisting_import(p_job public.marketplace_listing_jobs)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_job.state not in ('confirmed','outcome_unknown') or (p_job.external_id is null and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false))
    or (p_job.provider_result ? 'uploadedPhotoFolders' and p_job.error_code is distinct from 'provider_unconfirmed_save_response')
    or (p_job.state='outcome_unknown' and (p_job.provider_result->>'externalId' is distinct from p_job.external_id
      or p_job.provider_result->>'externalAccountId' is distinct from p_job.external_account_id))
    or p_job.action<>'publish' or p_job.execution_mode<>'cloud'
    or (not (p_job.snapshot ? 'relistExternalId') and p_job.state='outcome_unknown' and not coalesce(p_job.provider_result ? 'uploadedPhotoFolders',false) and coalesce(p_job.error_code,'') not in (
      'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
      'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence'))
    or ((p_job.snapshot ? 'relistExternalId') and (not public.marketplace_relisting_job_is_latest(p_job) or p_job.relist_imported_at is not null))
    or not public.marketplace_workspace_authorization_valid(p_job.workspace_id,p_job.requested_by)
    or not exists(select 1 from public.marketplace_connections where id=p_job.connection_id and workspace_id=p_job.workspace_id
      and external_account_id=p_job.external_account_id and execution_mode='cloud' and status='connected') then return; end if;
  if p_job.state='confirmed' and not (p_job.snapshot ? 'relistExternalId')
    and exists(select 1 from public.marketplace_account_entries entry
      where entry.workspace_id=p_job.workspace_id and entry.connection_id=p_job.connection_id
        and entry.kind='publication' and entry.external_id=p_job.external_id
        and entry.observed_at>=p_job.started_at
        and entry.body->>'publicationState' in ('active','reserved','hidden','processing','ended')) then return; end if;
  if exists(select 1 from public.marketplace_operations where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id
    and created_at>=p_job.finished_at and (state in ('queued','running') or finished_at>clock_timestamp()-interval '1 minute')) then return; end if;
  insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,created_at)
    values(p_job.workspace_id,p_job.connection_id,p_job.requested_by,'manual_read',1,clock_timestamp())
    on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
end;
$$;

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
    'publicationState',case when p_job.provider_state in ('active','processing') then p_job.provider_state else 'unknown' end,'status',p_job.provider_state,
    'createdAt',null,'occurredAt',null,'publicationAge',null,
    'imageUrl',v_source.body->'imageUrl','imageUrls',coalesce(v_source.body->'imageUrls','[]'::jsonb),
    'metrics',jsonb_build_object('views',null,'favorites',null,'observedAt',p_job.finished_at)));
  -- Ein späterer Publishbeleg überstimmt den vorher gelesenen Anbieterentwurf.
  -- Eine schon aktive Anzeige kann inzwischen manuell geändert worden sein.
  -- Nur ein älterer Anbieterentwurf erhält die bestätigten Kernwerte des Auftrags.
  if v_target.observed_at<=p_job.verified_at and v_target.body->>'publicationState'='draft' then
    v_body:=v_body||jsonb_build_object('title',p_job.snapshot->'content'->>'title','text',p_job.snapshot->'content'->>'description','textState','loaded',
      'price',(p_job.snapshot->'content'->>'priceCents')::numeric/100,'currency',p_job.snapshot->'content'->>'currency',
      'brand',p_job.snapshot->'content'->>'brandLabel','size',p_job.snapshot->'content'->>'sizeLabel',
      'publicationState',case when p_job.provider_state in ('active','processing') then p_job.provider_state else 'unknown' end,
      'status',p_job.provider_state,'publicationAge',null,'occurredAt',null);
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
      -- Die neue Kennung stammt aus der echten Erstellungsantwort, der Aktiv- oder Prüfbeleg aus dem eigenen Konto.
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
end;
$$;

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
        else nullif(v_job.snapshot#>>'{content,sizeLabel}','') is not null and v_entry.body->>'size' is distinct from v_job.snapshot#>>'{content,sizeLabel}' end)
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
    or v_job.snapshot ? 'relistExternalId' or coalesce(v_job.provider_result ? 'uploadedPhotoFolders',false) then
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
  return jsonb_build_object('status','confirmed','job', public.marketplace_listing_finish_job(v_job,jsonb_build_object(
    'outcome','confirmed','action','publish','externalId',v_entry.external_id,'externalAccountId',v_job.external_account_id,
    'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(v_observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))));
end;
$$;
