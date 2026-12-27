-- Zweck: Mitarbeiter mit Vinted-Freigabe wieder an Entwürfe, Relist-Pläne, Aktionsübersicht,
-- Inseratzuordnung und den Versand ihrer Cloud-Nachrichten lassen.
-- Ursache: Migrationen vom 19. bis 26. Dezember 2026 haben diese sechs Funktionen mit einem Text
-- von vor der Teamfreigabe neu angelegt. Dadurch prüften sie nur noch Inhaber und Verwalter.
-- Geändert ist je Funktion nur diese Prüfung: team_can_sell statt marketplace_can_manage,
-- team_lock_listing_workspace statt marketplace_lock_listing_workspace und
-- team_message_permission_valid statt marketplace_cloud_message_permission_valid.
-- Tabellen, Daten und Ausführungsrechte bleiben unverändert.

create or replace function public.marketplace_list_listing_drafts_scoped(p_workspace_id uuid,p_query text,p_cursor jsonb,p_limit integer,p_connection_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb; v_last jsonb; v_cursor_id bigint; v_cursor_at timestamptz; v_more boolean;
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if p_connection_id is not null and not exists(select 1 from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id) then
    raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501';
  end if;
  if p_query is null or length(p_query)>160 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Ungültige Entwurfssuche.' using errcode='22023'; end if;
  if p_cursor is not null and p_cursor<>'null'::jsonb then
    if jsonb_typeof(p_cursor)<>'object' or jsonb_typeof(p_cursor->'id') is distinct from 'string'
      or coalesce(p_cursor->>'id','') !~ '^[1-9][0-9]{0,18}$' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    v_cursor_id:=(p_cursor->>'id')::bigint;
    if p_cursor ? 'createdAt' then
      if jsonb_typeof(p_cursor->'createdAt') is distinct from 'string'
        or coalesce(p_cursor->>'createdAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      v_cursor_at:=(p_cursor->>'createdAt')::timestamptz;
    else
      -- Bereits geöffnete ältere Clients senden nur updatedAt. Ihr Datum bestimmt niemals die Sortierung.
      -- Auch gelöschte Arbeitskopien bleiben als eindeutig zugeordnete Cursor-Anker erhalten.
      if jsonb_typeof(p_cursor->'updatedAt') is distinct from 'string'
        or coalesce(p_cursor->>'updatedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      perform (p_cursor->>'updatedAt')::timestamptz;
      select created_at into v_cursor_at from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=v_cursor_id;
      if not found then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    end if;
  end if;
  -- Der jüngste Veröffentlichungsauftrag zeigt in der Übersicht, ob ein Entwurf gerade veröffentlicht wird.
  select coalesce(jsonb_agg(public.marketplace_listing_draft_document(d)||jsonb_build_object('publication',(
    select public.marketplace_listing_job_document(j) from public.marketplace_listing_jobs j
    where j.draft_id=d.id and j.action='publish' order by j.id desc limit 1)) order by d.created_at desc,d.id desc),'[]'::jsonb) into v_rows from (
    select * from public.marketplace_listing_drafts where workspace_id=p_workspace_id and deleted_at is null and relist_external_id is null
      and (p_connection_id is null or connection_id is null or connection_id=p_connection_id)
      -- Während Vinteds Prüfung bleibt die gesicherte Arbeitskopie sichtbar.
      and not exists (select 1 from public.marketplace_listing_jobs j where j.draft_id=marketplace_listing_drafts.id
        and j.state='confirmed' and j.provider_state is distinct from 'processing')
      and (btrim(p_query)='' or position(lower(btrim(p_query)) in lower(content->>'title'))>0)
      and (v_cursor_id is null or (created_at,id)<(v_cursor_at,v_cursor_id))
    order by created_at desc,id desc limit p_limit+1
  ) d;
  v_more:=jsonb_array_length(v_rows)>p_limit;
  if v_more then
    v_last:=v_rows->(p_limit-1);
    select jsonb_agg(value order by position) into v_rows from jsonb_array_elements(v_rows) with ordinality page(value,position) where position<=p_limit;
  end if;
  return jsonb_build_object('items',v_rows,'nextCursor',case when v_more then jsonb_build_object('id',v_last->>'id','createdAt',v_last->>'createdAt','updatedAt',v_last->>'updatedAt') else null end);
end;
$$;

-- Reine Leseansicht. Die kontospezifische Wiederaufnahme alter Aufträge bleibt im Einzelkonto-Ablauf.
create or replace function public.marketplace_read_vinted_relisting_plans(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
begin
  if not public.team_can_sell(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'job',public.marketplace_listing_job_document(job),
    'draft',public.marketplace_listing_job_draft_document(job)
  ) order by job.created_at desc,job.id desc),'[]'::jsonb) into v_items
  from public.marketplace_listing_jobs job
  join public.marketplace_connections c on c.workspace_id=job.workspace_id
    and c.id=job.connection_id and c.marketplace='vinted' and c.execution_mode='cloud'
    and c.external_account_id=job.external_account_id
  where job.workspace_id=p_workspace_id and job.snapshot ? 'relistExternalId'
    and (
      job.state in ('queued','paused','claimed','writing','outcome_unknown','failed')
      or (job.state='confirmed' and job.relist_imported_at is null)
      or (job.state='cancelled' and exists (
        select 1 from public.marketplace_listing_drafts draft
        where draft.workspace_id=job.workspace_id and draft.id=job.draft_id and draft.relist_deleted_at is not null
      ))
    )
    and public.marketplace_relisting_job_is_latest(job);
  return jsonb_build_object('items',v_items,'publishing',public.marketplace_pending_publications(p_workspace_id,null));
end;
$$;

-- Lesende Aktionsübersicht: private Aufträge werden nur nach Konto- und Nutzerprüfung projiziert.
create or replace function public.marketplace_read_action_overview(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actions jsonb;
begin
  if not public.team_can_sell(p_workspace_id)
    -- Die reine Lesefunktion prüft denselben Nutzerstatus ohne die Schreibsperre des Versandhelpers.
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  with actions as (
    select 'negotiation:'||job.id as id,'negotiation'::text as source,job.id as source_id,job.action as kind,job.automated as is_automated,
      case when job.state='sending' and job.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when job.state in ('claimed','sending') then 'running' when job.state='sent' then 'succeeded' else job.state end as state,
      job.conversation_id,job.message_id,job.source_offer->>'offerId' as offer_id,conversation.body->>'title' as partner_name,
      coalesce(conversation.body->>'itemTitle',publication.body->>'title') as item_title,
      case when coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents') ~ '^[0-9]{1,9}$'
        then coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents')::integer end as price_cents,
      job.command->>'currency' as currency,
      case when job.action='message' then left(job.command->>'text',160) end as text_preview,
      job.created_at,job.updated_at,job.error_code,
      coalesce(conversation.body->>'itemImageUrl',publication.body->>'imageUrl') as image_url
    from public.marketplace_negotiation_jobs job
    left join public.marketplace_account_entries conversation on conversation.workspace_id=job.workspace_id and conversation.connection_id=job.connection_id and conversation.id=job.conversation_id and conversation.kind='conversation'
    left join public.marketplace_negotiation_threads thread on thread.workspace_id=job.workspace_id and thread.connection_id=job.connection_id and thread.id=job.thread_id
    left join public.marketplace_account_entries publication on publication.workspace_id=job.workspace_id and publication.connection_id=job.connection_id and publication.kind='publication' and publication.external_id=coalesce(thread.item_id,job.command->>'itemId')
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id
    union all
    select 'message:'||outbox.id,'message',outbox.id,'message',false,
      case when outbox.state='sending' and outbox.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when outbox.state in ('claimed','sending') then 'running' when outbox.state='sent' then 'succeeded' else outbox.state end,
      outbox.conversation_id,message.id,null::text,conversation.body->>'title',conversation.body->>'itemTitle',null::integer,null::text,
      left(outbox.message_text,160),outbox.created_at,outbox.updated_at,outbox.error_code,conversation.body->>'itemImageUrl'
    from public.marketplace_local_message_outbox outbox
    left join public.marketplace_account_entries conversation on conversation.workspace_id=outbox.workspace_id and conversation.connection_id=outbox.connection_id and conversation.id=outbox.conversation_id and conversation.kind='conversation'
    left join public.marketplace_account_entries message on message.workspace_id=outbox.workspace_id and message.connection_id=outbox.connection_id and message.parent_id=outbox.conversation_id and message.kind='message' and message.external_id=outbox.external_message_id
    where outbox.workspace_id=p_workspace_id and outbox.connection_id=p_connection_id
    union all
    select 'sync:'||operation.id,'sync',operation.id,'sync',false,operation.state,null::uuid,null::uuid,null::text,null::text,null::text,null::integer,null::text,null::text,
      operation.created_at,coalesce(operation.finished_at,operation.heartbeat_at,operation.started_at,operation.created_at),operation.error_code,null::text
    from public.marketplace_operations operation where operation.workspace_id=p_workspace_id and operation.connection_id=p_connection_id
  ), selected as (
    select * from actions where state in ('queued','running','outcome_unknown')
    union all
    (select * from actions where state not in ('queued','running','outcome_unknown') order by updated_at desc,id desc limit 10)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source,'sourceId',source_id,'kind',kind,'isAutomated',is_automated,'state',state,
    'conversationId',conversation_id,'messageId',message_id,'offerId',offer_id,'partnerName',partner_name,'itemTitle',item_title,
    'priceCents',price_cents,'currency',currency,'textPreview',text_preview,'createdAt',created_at,'updatedAt',updated_at,'errorCode',error_code,'imageUrl',image_url,
    'waitReason',case when state='queued' then case when error_code='dependency_unresolved' then 'dependency_unresolved'
      when not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then 'account_paused'
      else public.marketplace_browser_slot_status(p_workspace_id,p_connection_id,
        public.marketplace_browser_job_reads_directly(source,source_id::text,p_workspace_id,p_connection_id)) end end)
    order by created_at,id),'[]'::jsonb) into v_actions from selected;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'actions',v_actions);
end;
$$;

create or replace function public.marketplace_read_relisting_plans(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_items jsonb; v_account text; v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.team_lock_listing_workspace(p_workspace_id);
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  if not found then raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501'; end if;
  for v_job in select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and snapshot ? 'relistExternalId' and relist_entry_id is null and public.marketplace_relisting_job_is_latest(marketplace_listing_jobs) loop
    perform public.marketplace_bind_relisting_entry(v_job);
  end loop;
  for v_job in select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and state in ('confirmed','outcome_unknown') and external_id is not null and snapshot ? 'relistExternalId' and relist_imported_at is null and public.marketplace_relisting_job_is_latest(marketplace_listing_jobs) loop
    perform public.marketplace_relink_relisting_entry(v_job);
  end loop;
  update public.marketplace_listing_jobs job set relist_imported_at=clock_timestamp()
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_account_id=v_account
      and job.state='confirmed' and job.snapshot ? 'relistExternalId' and job.relist_imported_at is null
      and exists(select 1 from public.marketplace_account_entries entry where entry.workspace_id=p_workspace_id and entry.connection_id=p_connection_id and entry.kind='publication' and entry.external_id=job.external_id and entry.observed_at>job.finished_at)
      and not exists(select 1 from public.marketplace_account_entries entry where entry.workspace_id=p_workspace_id and entry.connection_id=p_connection_id and entry.kind='publication' and entry.external_id=job.snapshot->>'relistExternalId');
  for v_job in select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and state in ('confirmed','outcome_unknown') and external_id is not null and snapshot ? 'relistExternalId' and relist_imported_at is null and public.marketplace_relisting_job_is_latest(marketplace_listing_jobs) loop
    perform public.marketplace_request_relisting_import(v_job);
  end loop;
  select coalesce(jsonb_agg(public.marketplace_listing_job_document(job)||jsonb_build_object('job',public.marketplace_listing_job_document(job),'draft',public.marketplace_listing_job_draft_document(job)) order by job.created_at desc),'[]'::jsonb) into v_items
    from public.marketplace_listing_jobs job where workspace_id=p_workspace_id and connection_id=p_connection_id and snapshot ? 'relistExternalId'
    and external_account_id=v_account and (state in ('queued','paused','claimed','writing','outcome_unknown','failed') or (state='confirmed' and relist_imported_at is null)
      or (state='cancelled' and exists(select 1 from public.marketplace_listing_drafts where id=job.draft_id and relist_deleted_at is not null)))
    and public.marketplace_relisting_job_is_latest(job);
  return jsonb_build_object('items',v_items,'publishing',public.marketplace_pending_publications(p_workspace_id,p_connection_id));
end;
$$;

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
  perform public.team_lock_listing_workspace(p_workspace_id);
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
    or v_job.state<>'outcome_unknown'
    or coalesce(v_job.error_code,'') not in ('provider_unconfirmed_save_response','provider_unconfirmed_saved_item_check')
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
      -- Vinted liefert die Detailangaben erst nach der Kleiderschrankkarte und nicht für jeden Artikel.
      -- Vorhandene IDs entscheiden; ohne sie gelten die auf der Karte angezeigte Marke und Größe.
      and coalesce(entry.body#>'{listingContent,categoryId}'=v_content->'categoryId',true)
      and case when v_content->>'brandId' is null then true
        when jsonb_typeof(entry.body#>'{listingContent,brandId}')='number' then entry.body#>'{listingContent,brandId}'=v_content->'brandId'
        else coalesce(entry.body->>'brand'=v_content->>'brandLabel',false) end
      and case when v_content->>'sizeId' is null then true
        when jsonb_typeof(entry.body#>'{listingContent,sizeId}')='number' then entry.body#>'{listingContent,sizeId}'=v_content->'sizeId'
        else coalesce(v_content->>'sizeLabel'=entry.body->>'size'
          or v_content->>'sizeLabel'=any(regexp_split_to_array(entry.body->>'size','\s*/\s*')),false) end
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

create or replace function public.marketplace_browser_job_ready(p_kind text,p_job_id text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  case p_kind
  when 'account_action' then return exists(select 1 from public.marketplace_account_actions a where public_id=p_job_id::uuid and state='queued'
    and (a.not_before is null or a.not_before<=clock_timestamp()) and public.marketplace_account_action_authorized(a) and (kind in ('cloud_setup_open','cloud_session_open') or exists(select 1 from public.marketplace_connections c where c.workspace_id=a.workspace_id and c.id=a.connection_id and c.status='connected'))
    and (kind in ('outcome_reconcile','cloud_setup_open','cloud_session_open') or public.marketplace_cloud_write_available(workspace_id,connection_id)));
  when 'sync' then return exists(select 1 from public.marketplace_operations o join public.marketplace_connections c on c.workspace_id=o.workspace_id and c.id=o.connection_id
    left join public.marketplace_sync_schedules s on s.id=o.schedule_id
    where o.id=p_job_id::uuid and o.state='queued' and o.authorization_version=1 and c.execution_mode='cloud' and c.status='connected'
      and public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by) and public.marketplace_cloud_network_valid(o.workspace_id,o.connection_id)
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by)));
  when 'message' then return exists(select 1 from public.marketplace_local_message_outbox m where id=p_job_id::uuid and execution_mode='cloud' and state='queued'
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version));
  when 'negotiation' then return exists(select 1 from public.marketplace_negotiation_jobs j where id=p_job_id::uuid and execution_mode='cloud' and state='queued' and due_at<=clock_timestamp()
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_negotiation_job_valid(j));
  when 'listing' then return exists(select 1 from public.marketplace_listing_jobs j where id=p_job_id::bigint and execution_mode='cloud' and state='queued' and public.marketplace_listing_job_valid(j)
    and public.marketplace_cloud_write_available(workspace_id,connection_id) and public.marketplace_listing_next_step_timing(j,clock_timestamp())='due');
  -- Manuelle Aufträge aus dem Chat-Entwurf warten weder auf die Automatik-Verzögerung noch auf den Abgleichsplan.
  when 'favorite_message','favorite_offer' then return exists(select 1 from public.marketplace_favorite_message_events e left join public.marketplace_favorite_message_settings settings using(workspace_id,connection_id)
    left join public.marketplace_sync_schedules schedule using(workspace_id,connection_id)
    where e.id=p_job_id::uuid and e.execution_mode='cloud'
      and (e.origin='manual' or ((e.cloud_retry_at is null or e.cloud_retry_at<=clock_timestamp())
        and schedule.enabled and schedule.paused_reason is null and (schedule.retry_after is null or schedule.retry_after<=clock_timestamp())))
      and public.marketplace_cloud_write_available(e.workspace_id,e.connection_id) and public.marketplace_cloud_favorite_event_authorized(e)
      and ((p_kind='favorite_offer' and e.state='sent' and e.offer_state='pending') or (p_kind='favorite_message' and e.state='queued'
        and (e.origin='manual' or e.event_at+make_interval(mins=>(settings.config->>'delayMinutes')::integer)<=clock_timestamp()))));
  else return false;
  end case;
end;
$$;
