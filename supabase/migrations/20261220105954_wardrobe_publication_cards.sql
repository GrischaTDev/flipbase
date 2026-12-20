-- Zeigt laufende Vinted-Inserate im Kleiderschrank und trennt Zustand und Veröffentlichung.
set local check_function_bodies = off;

create or replace function public.marketplace_apply_listing_state_read (
  p_action      public.marketplace_account_actions,
  p_verified_at timestamp with time zone
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare v_entry public.marketplace_account_entries;
begin
  if p_action.kind<>'listing_state_read' or p_action.entry_id is null then return; end if;
  if p_action.error_code in ('rate_limited','login_required','challenge_required') then return; end if;
  if p_action.state='succeeded' and p_action.result->>'publicationState'='active' and p_verified_at is not null then
    update public.marketplace_account_entries set body=body||jsonb_build_object('publicationState','active'),
        observed_at=greatest(observed_at,p_verified_at)
      where id=p_action.entry_id and workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and kind='publication'
        and external_id=p_action.external_id and body->>'publicationState'='processing' and observed_at<=p_verified_at
      returning * into v_entry;
    if found then
      perform public.marketplace_settle_published_listing_job(v_entry.workspace_id,v_entry.connection_id,v_entry.external_id);
      perform realtime.send(jsonb_build_object('workspaceId',v_entry.workspace_id,'connectionId',v_entry.connection_id,'externalId',v_entry.external_id),
        'listing_entry_confirmed','workspace:' || v_entry.workspace_id::text || ':marketplace_account:' || v_entry.connection_id::text,true);
    end if;
    return;
  end if;
  if p_action.state in ('succeeded','failed') then perform public.marketplace_schedule_listing_state_read(p_action.entry_id,p_action.requested_by); end if;
end;
$function$;

create or replace function public.marketplace_create_confirmed_listing_entry (
  p_job public.marketplace_listing_jobs
)
  returns uuid
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.marketplace_list_listing_drafts_scoped (
  p_workspace_id  uuid,
  p_query         text,
  p_cursor        jsonb,
  p_limit         integer,
  p_connection_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare v_rows jsonb; v_last jsonb; v_cursor_id bigint; v_cursor_at timestamptz; v_more boolean;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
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
$function$;

create or replace function public.marketplace_pending_publications (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'job',public.marketplace_listing_job_document(j),'draft',public.marketplace_listing_job_draft_document(j)
  ) order by j.created_at desc,j.id desc),'[]'::jsonb)
  from public.marketplace_listing_jobs j
  join public.marketplace_connections c on c.workspace_id=j.workspace_id and c.id=j.connection_id
    and c.external_account_id=j.external_account_id and c.marketplace='vinted' and c.execution_mode='cloud'
  where j.workspace_id=p_workspace_id and (p_connection_id is null or j.connection_id=p_connection_id)
    and j.action='publish' and j.execution_mode='cloud' and j.scheduled_at is null and not (j.snapshot ? 'relistExternalId')
    and j.state in ('queued','claimed','writing','outcome_unknown');
$function$;

revoke all on function "public"."marketplace_pending_publications"(uuid, uuid) from public, "anon", "authenticated";

create or replace function public.marketplace_preserve_publication_time()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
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
    -- Vinteds Eingangsbestätigung sortiert die Karte, belegt aber noch keine Veröffentlichung.
    case when v_state='processing' then (
      select max(j.verified_at) from public.marketplace_listing_jobs j
      join public.marketplace_connections c on c.workspace_id=j.workspace_id and c.id=j.connection_id
        and c.external_account_id=j.external_account_id
      where j.workspace_id=new.workspace_id and j.connection_id=new.connection_id and j.external_id=new.external_id
        and j.state='confirmed' and j.action='publish' and j.provider_state='processing'
        and j.verified_at>coalesce(v_draft_observed_at,'epoch'::timestamptz) and j.verified_at<=statement_timestamp()
    ) end,
    case when v_state in ('active','reserved','ended','unknown') then public.marketplace_publication_age_sort_at(v_age,new.observed_at) end,
    (v_created_at#>>'{}')::timestamptz,
    '1970-01-01T00:00:00Z'::timestamptz);
  return new;
end;
$function$;

create or replace function public.marketplace_read_relisting_plans (
  p_workspace_id  uuid,
  p_connection_id uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_items jsonb; v_account text; v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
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
$function$;

create or replace function public.marketplace_read_vinted_relisting_plans (
  p_workspace_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare
  v_items jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id) then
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
$function$;

create or replace function public.marketplace_relink_relisting_entry (
  p_job public.marketplace_listing_jobs
)
  returns uuid
  language plpgsql
  set search_path to ''
  as $function$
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
$function$;

revoke all on function "public"."marketplace_pending_publications"(uuid, uuid) from "postgres";

grant execute on function "public"."marketplace_pending_publications"(uuid, uuid) to "postgres";

grant execute on function "public"."marketplace_pending_publications"(uuid, uuid) to "service_role";
