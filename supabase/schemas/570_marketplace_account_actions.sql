-- Direkte Cloudaufträge eines Kontos: Annahme, Rechte, Abruf, Abbruch und private Statushinweise.

create table public.marketplace_account_actions (
  id bigint generated always as identity primary key,
  public_id uuid not null default gen_random_uuid() unique,
  workspace_id uuid not null,
  connection_id uuid not null,
  requested_by uuid not null references auth.users(id),
  request_id uuid not null,
  request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
  kind text not null check(kind in ('profile_details_read','profile_details_save','profile_cities_read','profile_edit_read','profile_edit_save','listing_category_read','listing_content_read','listing_content_save','listing_edit_read','listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request','outcome_reconcile','cloud_setup_open','cloud_session_open','listing_state_read')),
  payload jsonb check(payload is null or (jsonb_typeof(payload)='object' and octet_length(payload::text)<=1048576)),
  external_account_id text,
  provider_profile_id text,
  entry_id uuid,
  entry_kind text check(entry_kind in ('profile','publication','conversation','sale')),
  external_id text,
  resource_key text,
  title text,
  is_write boolean not null,
  reconciliation_action_id uuid references public.marketplace_account_actions(public_id),
  state text not null default 'queued' check(state in ('queued','running','succeeded','failed','outcome_unknown','cancelled')),
  version bigint not null default 1 check(version between 1 and 9007199254740991),
  queue_order bigint not null default nextval('public.marketplace_browser_queue_order'),
  claim_token uuid,
  worker_id uuid,
  worker_epoch bigint,
  runner_id uuid,
  browser_session_id uuid references public.marketplace_browser_sessions(public_id),
  lease_expires_at timestamptz,
  absolute_expires_at timestamptz,
  attempts integer not null default 0 check(attempts between 0 and 3),
  write_started_at timestamptz,
  -- Privater Vorabbeleg für die rein lesende Nachprüfung einer Galerieänderung.
  prepared_photo_urls text[],
  result jsonb check(result is null or octet_length(result::text)<=4194304),
  error_code text check(error_code is null or error_code ~ '^[a-z_]{1,80}$'),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  history_purged_at timestamptz,
  -- Frühester Start; nur automatische Nachprüfungen werden damit zeitlich gestaffelt.
  not_before timestamptz,
  unique(workspace_id,connection_id,request_id),
  foreign key(workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade,
  check((history_purged_at is null and payload is not null) or (history_purged_at is not null and state in ('succeeded','failed','cancelled') and payload is null and result is null)),
  check(state<>'running' or (claim_token is not null and worker_id is not null and worker_epoch is not null and runner_id is not null and browser_session_id is not null))
);
comment on table public.marketplace_account_actions is 'Unveränderlich angenommene direkte Cloudaktionen; nach 30 Tagen bleibt nur die Anfragequittung, unklare Wirkungen bleiben erhalten.';
create index marketplace_account_actions_scope on public.marketplace_account_actions(workspace_id,connection_id,created_at desc);
create index marketplace_account_actions_due on public.marketplace_account_actions(queue_order) where state='queued';
create index marketplace_account_actions_requester on public.marketplace_account_actions(requested_by);
create index marketplace_account_actions_resource on public.marketplace_account_actions(workspace_id,connection_id,resource_key,queue_order) where is_write and state in ('queued','running','outcome_unknown');
create index marketplace_account_actions_reconciliation on public.marketplace_account_actions(reconciliation_action_id);
create index marketplace_account_actions_session on public.marketplace_account_actions(browser_session_id);
create index marketplace_account_actions_retention on public.marketplace_account_actions(finished_at) where history_purged_at is null and state in ('succeeded','failed','cancelled');
alter table public.marketplace_account_actions enable row level security;
revoke all on public.marketplace_account_actions from public,anon,authenticated;
grant all on public.marketplace_account_actions to service_role;
revoke all on sequence public.marketplace_account_actions_id_seq from public,anon,authenticated;
grant usage,select on sequence public.marketplace_account_actions_id_seq to service_role;
create policy "Worker liest direkte Cloudaufträge" on public.marketplace_account_actions for select to service_role using (true);
create policy "Worker legt direkte Cloudaufträge an" on public.marketplace_account_actions for insert to service_role with check (true);
create policy "Worker ändert direkte Cloudaufträge" on public.marketplace_account_actions for update to service_role using (true) with check (true);
create policy "Worker löscht direkte Cloudaufträge" on public.marketplace_account_actions for delete to service_role using (true);
alter table public.marketplace_browser_sessions add column account_action_id uuid references public.marketplace_account_actions(public_id);
create index marketplace_browser_sessions_action on public.marketplace_browser_sessions(account_action_id);

create or replace function public.marketplace_account_action_target(p_action public.marketplace_account_actions)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('accountId',p_action.external_account_id,'externalId',p_action.external_id,
    'entryId',p_action.entry_id,'entryKind',p_action.entry_kind,'body',entry.body)
  from (select 1) singleton left join public.marketplace_account_entries entry on entry.id=p_action.entry_id
    and entry.workspace_id=p_action.workspace_id and entry.connection_id=p_action.connection_id
    and entry.kind=p_action.entry_kind and entry.external_id=p_action.external_id;
$$;
revoke all on function public.marketplace_account_action_target(public.marketplace_account_actions) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_target(public.marketplace_account_actions) to service_role;

-- Nur der interne Server darf die aktuelle anonyme/gesperrte Identität ohne gespeichertes Nutzer-JWT prüfen.
create or replace function public.marketplace_account_action_user_authorized(p_workspace_id uuid,p_user_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) or not public.workspace_access_is_valid(p_workspace_id) then return false; end if;
  perform 1 from auth.users where id=p_user_id and not is_anonymous and (banned_until is null or banned_until<=clock_timestamp()) for share;
  return found;
end;
$$;
revoke all on function public.marketplace_account_action_user_authorized(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_user_authorized(uuid,uuid) to service_role;

create or replace function public.marketplace_account_action_authorized(p_action public.marketplace_account_actions)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_connection public.marketplace_connections;
begin
  if not public.ai_connection_price_valid(p_action) then return false; end if;
  if p_action.ai_connection_id is not null and (p_action.kind<>'price_save' or not public.ai_connection_execution_valid(
    p_action.ai_connection_id,p_action.requested_by,p_action.workspace_id,p_action.connection_id)) then return false; end if;
  if not (public.marketplace_account_action_user_authorized(p_action.workspace_id,p_action.requested_by)
           or public.team_action_allowed(p_action.workspace_id,p_action.requested_by,p_action.kind)) then return false; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_action.workspace_id and id=p_action.connection_id and marketplace='vinted' for share;
  if not found then return false; end if;
  if p_action.kind='cloud_session_open' then
    return v_connection.execution_mode='cloud' and v_connection.status not in ('paused','blocked')
      and v_connection.browser_dialog_id=(p_action.payload->>'dialogId')::uuid and v_connection.browser_dialog_user_id=p_action.requested_by
      and v_connection.browser_presence_expires_at>clock_timestamp() and exists(select 1 from public.marketplace_browser_profiles
        where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and provider_profile_id=p_action.provider_profile_id);
  end if;
  if p_action.kind='cloud_setup_open' then
    return exists(select 1 from public.marketplace_cloud_setups setup where setup.public_id=(p_action.payload->>'setupId')::uuid
      and setup.workspace_id=p_action.workspace_id and setup.connection_id=p_action.connection_id and setup.requested_by=p_action.requested_by
      and setup.state in ('login','verified') and setup.expires_at>clock_timestamp() and setup.provider_profile_id=p_action.provider_profile_id
      and setup.browser_dialog_id=(p_action.payload->>'dialogId')::uuid and setup.browser_presence_expires_at>clock_timestamp());
  end if;
  if v_connection.account_banned and p_action.kind not in ('conversations_read','outcome_reconcile') then
    return false;
  end if;
  if v_connection.execution_mode<>'cloud' or v_connection.status not in ('connected','needs_login','paused') or v_connection.external_account_id is distinct from p_action.external_account_id
    or not public.marketplace_cloud_network_valid(p_action.workspace_id,p_action.connection_id)
    or not exists(select 1 from public.marketplace_browser_profiles where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and provider_profile_id=p_action.provider_profile_id) then return false; end if;
  if p_action.entry_id is not null and not exists(select 1 from public.marketplace_account_entries where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
      and id=p_action.entry_id and kind=p_action.entry_kind and external_id=p_action.external_id) then return false; end if;
  if p_action.kind='listing_content_read' and p_action.payload ? 'saleItemId' and not exists(
    select 1 from public.marketplace_account_entries where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
      and id=p_action.entry_id and kind='sale' and external_id=p_action.external_id
      and body->'itemIds' ? (p_action.payload->>'saleItemId') and coalesce(body->>'saleState','')<>'relisted'
      and (not body ? 'sellerId' or body->>'sellerId'=p_action.external_account_id)
  ) then return false; end if;
  return true;
end;
$$;
revoke all on function public.marketplace_account_action_authorized(public.marketplace_account_actions) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_authorized(public.marketplace_account_actions) to service_role;

create or replace function public.marketplace_account_action_public(p_action public.marketplace_account_actions)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_wait text; v_blocker uuid; v_cover_path text; v_cover_crop jsonb;
  v_photos jsonb := p_action.payload#>'{intent,photos}';
  v_first text := v_photos#>>'{desired,0}';
begin
  if p_action.state='queued' then
    if p_action.is_write and p_action.resource_key is not null then
      select public_id into v_blocker from public.marketplace_account_actions where workspace_id=p_action.workspace_id and connection_id=p_action.connection_id
        and is_write and resource_key=p_action.resource_key and state='outcome_unknown' and queue_order<p_action.queue_order
        and not (public.marketplace_account_action_self_guarded(kind) and public.marketplace_account_action_self_guarded(p_action.kind)) order by queue_order limit 1;
    end if;
    v_wait:=case when v_blocker is not null or (p_action.is_write and p_action.resource_key is not null and exists(
        select 1 from public.marketplace_browser_queue_entries() previous where previous.workspace_id=p_action.workspace_id and previous.connection_id=p_action.connection_id
          and previous.is_write and previous.resource_key=p_action.resource_key and previous.queue_order<p_action.queue_order and previous.state='outcome_unknown'
          and public.marketplace_browser_write_waits_for('account_action',p_action.public_id::text,previous.kind,previous.job_id,previous.state))) then 'dependency_unresolved'
      when p_action.kind not in ('cloud_setup_open','cloud_session_open') and (not public.marketplace_cloud_write_available(p_action.workspace_id,p_action.connection_id)
        or exists(select 1 from public.marketplace_connections where workspace_id=p_action.workspace_id and id=p_action.connection_id and status in ('needs_login','paused'))) then 'account_paused'
      else public.marketplace_browser_slot_status(p_action.workspace_id,p_action.connection_id,
        public.marketplace_browser_job_reads_directly('account_action',p_action.public_id::text,p_action.workspace_id,p_action.connection_id)) end;
  end if;
  if p_action.entry_kind = 'publication' and p_action.history_purged_at is null then
    -- Die Aktion zeigt das gewählte Titelbild. Ein neues Foto muss genau diesem
    -- Bearbeiter, Inserat und Entwurf gehören. JPEG-Ausgaben sind bereits zugeschnitten.
    select coalesce(r.storage_path, img->>'storagePath'),
      case when r.id is null then public.marketplace_listing_source_options(s)->'crops'->(img->>'id') end
    into v_cover_path, v_cover_crop
    from public.marketplace_listing_photo_sources s
    join public.marketplace_account_entries e on e.workspace_id = s.workspace_id and e.connection_id = s.connection_id
      and e.external_id = s.external_id and e.id = p_action.entry_id and e.kind = 'publication'
    cross join lateral jsonb_array_elements(coalesce(s.current_images, s.images)) with ordinality i(img, pos)
    left join public.marketplace_listing_images r on p_action.kind = 'listing_edit_intent'
      and r.workspace_id = s.workspace_id and r.draft_id = s.draft_id and r.edit_entry_id = e.id
      and r.created_by = p_action.requested_by and r.state in ('pending','ready')
      and 'fb:' || r.id::text = coalesce(v_photos->'replacements'->>v_first, v_first)
    where s.workspace_id = p_action.workspace_id and s.connection_id = p_action.connection_id
      and s.external_account_id = p_action.external_account_id and s.external_id = p_action.external_id
      and case when p_action.kind = 'listing_edit_intent' and v_first ~ '^fb:[1-9][0-9]{0,18}$'
        then r.id is not null or 'fb:' || (img->>'id') in (v_first, v_photos->'replacements'->>v_first)
        else pos = 1 end
    limit 1;
  end if;
  return jsonb_build_object('id',p_action.public_id,'workspaceId',p_action.workspace_id,'connectionId',p_action.connection_id,'requestId',p_action.request_id,
    'coverStoragePath',v_cover_path,'coverCrop',v_cover_crop,
    'canRetryPhotoEdit',coalesce(p_action.kind = 'listing_edit_intent' and p_action.state = 'failed'
      and p_action.write_started_at is null and p_action.history_purged_at is null
      and p_action.requested_by = (select auth.uid())
      and v_first ~ '^fb:[1-9][0-9]{0,18}$',false),
    'kind',p_action.kind,'state',p_action.state,'version',p_action.version,'waitReason',v_wait,'errorCode',p_action.error_code,'result',p_action.result,'entryId',p_action.entry_id,'title',p_action.title,
    'imageUrl',(select coalesce(entry.body->>'imageUrl',entry.body->>'itemImageUrl') from public.marketplace_account_entries entry
      where entry.id=p_action.entry_id and entry.workspace_id=p_action.workspace_id and entry.connection_id=p_action.connection_id),
    'createdAt',p_action.created_at,'startedAt',p_action.started_at,'finishedAt',p_action.finished_at,'updatedAt',p_action.updated_at,
    'historyPurged',p_action.history_purged_at is not null,'resultExpired',p_action.history_purged_at is not null,'blockedByActionId',v_blocker,
    'reconciling',p_action.state='outcome_unknown' and exists(select 1 from public.marketplace_account_actions check_action
      where check_action.reconciliation_action_id=p_action.public_id and check_action.state in ('queued','running')));
end;
$$;
revoke all on function public.marketplace_account_action_public(public.marketplace_account_actions) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_public(public.marketplace_account_actions) to service_role;

create or replace function public.marketplace_account_action_enqueue(p_workspace_id uuid,p_connection_id uuid,p_request_id uuid,p_kind text,p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_action public.marketplace_account_actions; v_connection public.marketplace_connections; v_entry public.marketplace_account_entries;
  v_setup public.marketplace_cloud_setups; v_parent public.marketplace_account_actions; v_profile text; v_hash text; v_entry_kind text; v_entry_id uuid; v_write boolean; v_resource text; v_allowed text[];
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),p_kind)) or not public.workspace_access_is_valid(p_workspace_id)
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('profile_details_read','profile_details_save','profile_cities_read','profile_edit_read','profile_edit_save','listing_category_read','listing_content_read','listing_content_save','listing_edit_read','listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request','outcome_reconcile','cloud_setup_open','cloud_session_open')
    or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>1048576
    or p_payload ?| array['workspaceId','connectionId','requestId','userId','userAccessToken','accessToken','authorization','cookie','cookies'] then raise exception 'Ungültiger Cloudauftrag' using errcode='22023'; end if;
  v_allowed:=case p_kind
    when 'price_save' then array['entryId','expectedPriceCents','priceCents']
    when 'listing_delete' then array['entryId']
    when 'listing_edit_read' then array['entryId']
    when 'listing_content_read' then array['entryId','saleItemId']
    when 'listing_edit_save' then array['entryId','fields']
    when 'listing_edit_intent' then array['entryId','intent']
    when 'listing_content_save' then array['entryId','base','content','photos']
    when 'listing_category_read' then array['categoryId','categoryLabel']
    when 'conversations_read' then array['conversationId']
    when 'shipping_label_request' then array['saleId']
    when 'profile_details_save' then array['changes','expected']
    when 'profile_edit_save' then array['about','expectedAbout']
    when 'profile_cities_read' then array['query']
    when 'outcome_reconcile' then array['actionId']
    when 'cloud_setup_open' then array['setupId','dialogId']
    when 'cloud_session_open' then array['dialogId']
    else array[]::text[] end;
  if exists(select 1 from jsonb_object_keys(p_payload) field where not field=any(v_allowed)) then raise exception 'Ungültige Auftragsfelder' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(91731,1);
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_kind,p_payload)::text,'utf8'),'sha256'),'hex');
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id;
  if found then
    if v_action.requested_by<>(select auth.uid()) or v_action.kind<>p_kind or v_action.request_hash<>v_hash then raise exception 'Anfragekennung bereits mit anderem Inhalt verwendet' using errcode='23505'; end if;
    return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
  end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if (select count(*) from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and state='queued')>=50 then
    raise exception 'Für dieses Konto warten bereits 50 Aktionen. Warte, bis eine ausgeführt oder abgebrochen wurde.' using errcode='P0001',detail='account_action_queue_full';
  end if;
  v_write:=p_kind in ('profile_details_save','profile_edit_save','listing_content_save','listing_edit_save','listing_edit_intent','listing_delete','price_save','shipping_label_request');
  if p_kind='cloud_setup_open' then
    if (select count(*) from jsonb_object_keys(p_payload))<>2 or not (p_payload ?& array['setupId','dialogId']) then raise exception 'Ungültiger Einrichtungsauftrag' using errcode='22023'; end if;
    select * into v_setup from public.marketplace_cloud_setups where public_id=(p_payload->>'setupId')::uuid and workspace_id=p_workspace_id and connection_id=p_connection_id and requested_by=(select auth.uid());
    if not found or v_setup.state not in ('login','verified') or v_setup.browser_dialog_id is distinct from (p_payload->>'dialogId')::uuid or v_setup.browser_presence_expires_at is null or v_setup.browser_presence_expires_at<=clock_timestamp() then raise exception 'Einrichtungsdialog ist nicht verbunden' using errcode='22023'; end if;
    v_profile:=v_setup.provider_profile_id;
  elsif p_kind='cloud_session_open' then
    if v_connection.execution_mode<>'cloud' or v_connection.status in ('paused','blocked') or v_connection.browser_dialog_id is distinct from (p_payload->>'dialogId')::uuid
      or v_connection.browser_dialog_user_id is distinct from (select auth.uid()) or v_connection.browser_presence_expires_at is null or v_connection.browser_presence_expires_at<=clock_timestamp() then
      raise exception 'Anmeldedialog ist nicht verbunden' using errcode='22023'; end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id;
  else
    if v_connection.execution_mode<>'cloud' or v_connection.status<>'connected' or v_connection.external_account_id is null then raise exception 'Konto ist nicht verbunden' using errcode='22023'; end if;
    if v_connection.account_banned and p_kind not in ('conversations_read','outcome_reconcile') then
      raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501';
    end if;
    select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id;
    if p_kind like 'listing_%' and p_kind<>'listing_category_read' or p_kind='price_save' then
      v_entry_kind:=case when p_kind='listing_content_read' and p_payload ? 'saleItemId' then 'sale' else 'publication' end; v_entry_id:=(p_payload->>'entryId')::uuid;
    elsif p_kind='conversations_read' then v_entry_kind:='conversation'; v_entry_id:=(p_payload->>'conversationId')::uuid;
    elsif p_kind='shipping_label_request' then v_entry_kind:='sale'; v_entry_id:=(p_payload->>'saleId')::uuid;
    elsif p_kind like 'profile_%' or p_kind='listing_category_read' then v_entry_kind:='profile';
    elsif p_kind='outcome_reconcile' then
      select * into v_parent from public.marketplace_account_actions where public_id=(p_payload->>'actionId')::uuid and workspace_id=p_workspace_id and connection_id=p_connection_id;
      if not found or v_parent.state<>'outcome_unknown' or v_parent.external_account_id is distinct from v_connection.external_account_id then raise exception 'Kein passendes ungeklärtes Ergebnis' using errcode='22023'; end if;
      update public.marketplace_account_actions set state='cancelled',error_code='superseded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
        where reconciliation_action_id=v_parent.public_id and state='queued' and not_before>clock_timestamp();
    end if;
    if v_entry_kind is not null then
      select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind=v_entry_kind
        and ((v_entry_id is not null and id=v_entry_id) or (v_entry_id is null and v_entry_kind='profile' and external_id=v_connection.external_account_id));
      if not found or v_entry.external_id !~ '^[1-9][0-9]{0,31}$' then raise exception 'Kontoeintrag ist nicht verfügbar' using errcode='22023'; end if;
    end if;
    if p_kind='listing_content_read' and p_payload ? 'saleItemId' and (
      jsonb_typeof(p_payload->'saleItemId') is distinct from 'string' or p_payload->>'saleItemId' !~ '^[1-9][0-9]{0,31}$'
      or not coalesce(v_entry.body->'itemIds' ? (p_payload->>'saleItemId'),false)
      or v_entry.body->>'saleState'='relisted'
      or (v_entry.body ? 'sellerId' and v_entry.body->>'sellerId' is distinct from v_connection.external_account_id)
    ) then raise exception 'Artikel gehört nicht zum Verkauf' using errcode='22023'; end if;
    if p_kind='price_save' and (jsonb_typeof(p_payload->'priceCents') is distinct from 'number' or (p_payload->>'priceCents')::numeric not between 1 and 100000000 or (p_payload->>'priceCents')::numeric<>trunc((p_payload->>'priceCents')::numeric)
      or jsonb_typeof(p_payload->'expectedPriceCents') is distinct from 'number') then raise exception 'Ungültiger Preisauftrag' using errcode='22023'; end if;
    if p_kind='listing_category_read' and (jsonb_typeof(p_payload->'categoryId') is distinct from 'number' or (p_payload->>'categoryId')::numeric not between 1 and 2147483647) then raise exception 'Ungültige Kategorie' using errcode='22023'; end if;
    if p_kind='profile_cities_read' and (jsonb_typeof(p_payload->'query') is distinct from 'string' or char_length(btrim(p_payload->>'query')) not between 2 and 80) then raise exception 'Ungültige Stadtsuche' using errcode='22023'; end if;
    if p_kind='profile_edit_save' and (jsonb_typeof(p_payload->'about') is distinct from 'string' or char_length(p_payload->>'about')>2000) then raise exception 'Ungültiger Profiltext' using errcode='22023'; end if;
    if p_kind='profile_details_save' and (jsonb_typeof(p_payload->'changes') is distinct from 'object' or jsonb_typeof(p_payload->'expected') is distinct from 'object') then raise exception 'Ungültige Profiländerung' using errcode='22023'; end if;
    if p_kind='listing_edit_save' and jsonb_typeof(p_payload->'fields') is distinct from 'object' then raise exception 'Ungültige Inseratänderung' using errcode='22023'; end if;
    if p_kind='listing_edit_intent' and jsonb_typeof(p_payload->'intent') is distinct from 'object' then raise exception 'Ungültige Inseratänderung' using errcode='22023'; end if;
    if p_kind='listing_content_save' and (not public.marketplace_listing_content_valid(p_payload->'base') or not public.marketplace_listing_content_valid(p_payload->'content')) then raise exception 'Ungültige Inseratangaben' using errcode='22023'; end if;
    if v_write then v_resource:=case v_entry_kind when 'publication' then 'listing:'||v_entry.external_id when 'sale' then 'shipping_label:'||v_entry.external_id else 'profile:'||v_connection.external_account_id end; end if;
  end if;
  if v_profile is null then raise exception 'Browserprofil fehlt' using errcode='22023'; end if;
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,entry_id,entry_kind,external_id,resource_key,title,is_write,reconciliation_action_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_request_id,v_hash,p_kind,p_payload,v_connection.external_account_id,v_profile,v_entry.id,v_entry_kind,v_entry.external_id,v_resource,left(v_entry.body->>'title',500),v_write,v_parent.public_id) returning * into v_action;
  return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
end;
$$;
revoke all on function public.marketplace_account_action_enqueue(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_enqueue(uuid,uuid,uuid,text,jsonb) to authenticated,service_role;

create or replace function public.marketplace_account_action_read(p_workspace_id uuid,p_connection_id uuid,p_action_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_action public.marketplace_account_actions;
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and public_id=p_action_id;
  if not found or not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),v_action.kind)) then raise exception 'Auftrag nicht gefunden' using errcode='22023'; end if;
  return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
end;
$$;
revoke all on function public.marketplace_account_action_read(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_read(uuid,uuid,uuid) to authenticated,service_role;

create or replace function public.marketplace_account_action_find(p_workspace_id uuid,p_connection_id uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_action public.marketplace_account_actions;
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and request_id=p_request_id and requested_by=(select auth.uid());
  return jsonb_build_object('action',case when found then public.marketplace_account_action_public(v_action) else null end);
end;
$$;
revoke all on function public.marketplace_account_action_find(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_find(uuid,uuid,uuid) to authenticated,service_role;

create or replace function public.marketplace_account_actions_read(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_actions jsonb;
begin
  if not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid()))) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  with selected as (
    select action from public.marketplace_account_actions action
      where action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.history_purged_at is null
        and (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),action.kind))
        and action.state in ('queued','running','outcome_unknown')
    union all
    (select action from public.marketplace_account_actions action
      where action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.history_purged_at is null
        and (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),action.kind))
        and action.state in ('succeeded','failed','cancelled')
      order by action.updated_at desc,action.id desc limit 10)
  )
  -- Fachresultate vor dem JSON-Aufbau ersetzen; der Einzelabruf bleibt vollständig.
  select coalesce(jsonb_agg(public.marketplace_account_action_public(jsonb_populate_record(selected.action,
      jsonb_build_object('result',case when (selected.action).state='failed' and (selected.action).result->>'status'='conflict'
        then jsonb_build_object('status','conflict') else null end))) order by (selected.action).queue_order),'[]'::jsonb) into v_actions
    from selected;
  return jsonb_build_object('actions',v_actions);
end;
$$;
revoke all on function public.marketplace_account_actions_read(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_actions_read(uuid,uuid) to authenticated,service_role;

create or replace function public.marketplace_account_action_cancel(p_workspace_id uuid,p_connection_id uuid,p_action_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_action public.marketplace_account_actions;
begin
  if not public.marketplace_can_manage_cloud(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731,1);
  select * into v_action from public.marketplace_account_actions where workspace_id=p_workspace_id and connection_id=p_connection_id and public_id=p_action_id for update;
  if not found then raise exception 'Auftrag nicht gefunden' using errcode='22023'; end if;
  if v_action.state='queued' then update public.marketplace_account_actions set state='cancelled',finished_at=clock_timestamp() where id=v_action.id returning * into v_action;
  elsif v_action.state<>'cancelled' then raise exception 'Nur wartende Aktionen können abgebrochen werden' using errcode='22023'; end if;
  return jsonb_build_object('action',public.marketplace_account_action_public(v_action));
end;
$$;
revoke all on function public.marketplace_account_action_cancel(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_cancel(uuid,uuid,uuid) to authenticated,service_role;

create or replace function public.marketplace_account_action_reconcile(p_workspace_id uuid,p_connection_id uuid,p_action_id uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  return public.marketplace_account_action_enqueue(p_workspace_id,p_connection_id,p_request_id,'outcome_reconcile',jsonb_build_object('actionId',p_action_id));
end;
$$;
revoke all on function public.marketplace_account_action_reconcile(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_account_action_reconcile(uuid,uuid,uuid,uuid) to authenticated,service_role;

create or replace function public.marketplace_account_action_guard()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if row(new.public_id,new.workspace_id,new.connection_id,new.requested_by,new.request_id,new.request_hash,new.kind,new.queue_order,new.created_at,new.is_write,new.reconciliation_action_id)
    is distinct from row(old.public_id,old.workspace_id,old.connection_id,old.requested_by,old.request_id,old.request_hash,old.kind,old.queue_order,old.created_at,old.is_write,old.reconciliation_action_id) then
    raise exception 'Angenommene Anfrage ist unveränderlich' using errcode='22023';
  end if;
  if new.history_purged_at is null and row(new.payload,new.external_account_id,new.provider_profile_id,new.entry_id,new.entry_kind,new.external_id,new.resource_key,new.title)
    is distinct from row(old.payload,old.external_account_id,old.provider_profile_id,old.entry_id,old.entry_kind,old.external_id,old.resource_key,old.title) then
    raise exception 'Angenommener Inhalt ist unveränderlich' using errcode='22023';
  end if;
  if old.history_purged_at is not null and row(new.payload,new.result,new.state,new.history_purged_at) is distinct from row(old.payload,old.result,old.state,old.history_purged_at) then
    raise exception 'Anfragequittung ist unveränderlich' using errcode='22023';
  end if;
  -- Ein neuer Versuch übernimmt nie Belege aus einem früheren Browser.
  if new.state not in ('running','outcome_unknown') or (new.state = 'running' and new.claim_token is distinct from old.claim_token) then
    new.prepared_photo_urls := null;
  end if;
  if row(new.state,new.error_code,new.result,new.started_at,new.finished_at,new.history_purged_at)
    is distinct from row(old.state,old.error_code,old.result,old.started_at,old.finished_at,old.history_purged_at) then
    new.version:=old.version+1; new.updated_at:=clock_timestamp();
  else new.version:=old.version; new.updated_at:=old.updated_at;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_account_action_guard() from public,anon,authenticated;
grant execute on function public.marketplace_account_action_guard() to service_role;
create trigger marketplace_account_action_guard before update on public.marketplace_account_actions for each row execute function public.marketplace_account_action_guard();

create or replace function public.marketplace_revoke_account_actions()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_workspace uuid; v_connection uuid;
begin
  if tg_table_name='marketplace_connections' then
    if new.execution_mode is not distinct from old.execution_mode and new.external_account_id is not distinct from old.external_account_id and new.status not in ('disconnected','blocked') then return new; end if;
    v_workspace:=new.workspace_id; v_connection:=new.id;
  else
    if tg_op='UPDATE' and new.provider_profile_id is not distinct from old.provider_profile_id then return new; end if;
    v_workspace:=old.workspace_id; v_connection:=old.connection_id;
  end if;
  perform pg_advisory_xact_lock(91731,1);
  update public.marketplace_account_actions set state=case when state='queued' then 'cancelled' when write_started_at is null then 'failed' else 'outcome_unknown' end,
    error_code='authorization_revoked',finished_at=clock_timestamp(),lease_expires_at=null
    where workspace_id=v_workspace and connection_id=v_connection and kind<>'cloud_setup_open' and state in ('queued','running');
  update public.marketplace_browser_sessions session set state='stopping',stop_reason='interrupted'
    where session.workspace_id=v_workspace and session.connection_id=v_connection and session.account_action_id is not null and session.state='active';
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.marketplace_revoke_account_actions() from public,anon,authenticated;
grant execute on function public.marketplace_revoke_account_actions() to service_role;
create trigger marketplace_revoke_account_action_identity after update of execution_mode,external_account_id,status on public.marketplace_connections for each row execute function public.marketplace_revoke_account_actions();
create trigger marketplace_revoke_account_action_profile after update of provider_profile_id or delete on public.marketplace_browser_profiles for each row execute function public.marketplace_revoke_account_actions();

create or replace function public.marketplace_notify_account_actions()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and new.version=old.version then return new; end if;
  perform realtime.send(jsonb_build_object('workspaceId',new.workspace_id,'connectionId',new.connection_id,'id',new.public_id),
    'account_actions_changed','workspace:'||new.workspace_id::text||':marketplace_account:'||new.connection_id::text,true);
  return new;
end;
$$;
revoke all on function public.marketplace_notify_account_actions() from public,anon,authenticated;
grant execute on function public.marketplace_notify_account_actions() to service_role;
create trigger marketplace_notify_account_actions after insert or update on public.marketplace_account_actions for each row execute function public.marketplace_notify_account_actions();
create policy "Kontoverwalter empfangen direkte Cloudaufträge" on realtime.messages for select to authenticated using (
  extension='broadcast' and private and topic=(select realtime.topic()) and exists(select 1 from public.marketplace_connections connection
    where realtime.messages.topic='workspace:'||connection.workspace_id::text||':marketplace_account:'||connection.id::text and public.marketplace_can_manage_cloud(connection.workspace_id))
);

-- Wer schnell zwischen Chats wechselt, braucht nur den zuletzt geöffneten. Ein neuer Abruf ersetzt
-- deshalb die noch wartenden desselben Nutzers, auch bei anderen Konten; ein laufender endet regulär.
-- Das Anlegen hält bereits die gemeinsame Warteschlangensperre.
create or replace function public.marketplace_supersede_conversation_reads()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  update public.marketplace_account_actions set state='cancelled',error_code='superseded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
    where workspace_id=new.workspace_id and requested_by=new.requested_by and kind='conversations_read' and state='queued' and id<>new.id;
  return null;
end;
$$;
revoke all on function public.marketplace_supersede_conversation_reads() from public,anon,authenticated,service_role;
create trigger marketplace_supersede_conversation_reads after insert on public.marketplace_account_actions
  for each row when (new.kind='conversations_read') execute function public.marketplace_supersede_conversation_reads();
