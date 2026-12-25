-- Eigene Inseratfreigaben und revisionsgebundene Aufträge; noch keine Anbieteraktion aus der Auftragsannahme.
create table public.marketplace_listing_permissions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  approved_by uuid not null references auth.users(id),
  external_account_id text not null check (external_account_id ~ '^[1-9][0-9]{0,31}$'),
  execution_mode text not null check (execution_mode in ('local','cloud')),
  authorization_version bigint not null default 1 check (authorization_version between 1 and 9007199254740991),
  local_grant_generation bigint,
  browser_profile_id bigint references public.marketplace_browser_profiles(id) on delete set null,
  provider_profile_id text,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id,connection_id),
  foreign key (workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade,
  check ((execution_mode='local' and local_grant_generation is not null and browser_profile_id is null and provider_profile_id is null)
    or (execution_mode='cloud' and local_grant_generation is null and provider_profile_id is not null))
);
comment on table public.marketplace_listing_permissions is 'Ausdrückliche Inseratfreigabe für Nutzer, Kontoidentität und lokale Installation oder Cloud-Browserprofil; keine Ableitung aus Nachrichtenrechten.';
create index marketplace_listing_permissions_user on public.marketplace_listing_permissions(approved_by);
create index marketplace_listing_permissions_profile on public.marketplace_listing_permissions(browser_profile_id);
alter table public.marketplace_listing_permissions enable row level security;
create policy "Eigene Inseratfreigaben lesen" on public.marketplace_listing_permissions for select to authenticated using (public.marketplace_can_manage(workspace_id));
create policy "Inseratfreigaben nur per RPC anlegen" on public.marketplace_listing_permissions for insert to authenticated with check (false);
create policy "Inseratfreigaben nur per RPC ändern" on public.marketplace_listing_permissions for update to authenticated using (false) with check (false);
create policy "Inseratfreigaben nur per RPC löschen" on public.marketplace_listing_permissions for delete to authenticated using (false);
revoke all on public.marketplace_listing_permissions from public,anon,authenticated;
grant select on public.marketplace_listing_permissions to authenticated;
grant all on public.marketplace_listing_permissions to service_role;
grant usage,select on sequence public.marketplace_listing_permissions_id_seq to service_role;

create table public.marketplace_listing_jobs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  connection_id uuid,
  draft_id bigint not null,
  relist_entry_id uuid,
  -- Kontolöschung leert sowohl Verbindung als auch Freigabe. Erst beide Änderungen zusammen prüfen.
  permission_id bigint references public.marketplace_listing_permissions(id) on delete set null deferrable initially deferred,
  requested_by uuid not null references auth.users(id),
  request_id uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  draft_revision bigint not null check (draft_revision between 1 and 9007199254740991),
  authorization_version bigint not null check (authorization_version between 1 and 9007199254740991),
  external_account_id text not null check (external_account_id ~ '^[1-9][0-9]{0,31}$'),
  execution_mode text not null check (execution_mode in ('local','cloud')),
  action text not null check (action in ('publish','vinted_draft')),
  snapshot jsonb not null check (jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=300000),
  state text not null default 'queued' check (state in ('queued','paused','claimed','writing','confirmed','failed','outcome_unknown','cancelled')),
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  relist_delay_seconds integer not null default 0 check (relist_delay_seconds in (0,60,120,180,300,600)),
  relist_publish_at timestamptz,
  scheduled_at timestamptz,
  time_zone text,
  late_policy text not null default 'pause_after_30_minutes' check (late_policy in ('pause_after_30_minutes','publish_when_available')),
  error_code text check (error_code ~ '^[a-z_]{1,80}$'),
  stage text check (stage ~ '^[a-z_]{1,40}$'),
  editing_previous_state text check (editing_previous_state in ('queued','paused','failed','cancelled')),
  editing_previous_error_code text check (editing_previous_error_code ~ '^[a-z_]{1,80}$'),
  relist_imported_at timestamptz,
  external_id text check (external_id ~ '^[1-9][0-9]{0,31}$'),
  provider_state text check (provider_state in ('active','draft','processing')),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  replaces_job_id bigint references public.marketplace_listing_jobs(id),
  unique (workspace_id,requested_by,request_id),
  foreign key (workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete set null (connection_id),
  foreign key (workspace_id,draft_id) references public.marketplace_listing_drafts(workspace_id,id),
  foreign key (workspace_id,connection_id,relist_entry_id) references public.marketplace_account_entries(workspace_id,connection_id,id) on delete set null (relist_entry_id),
  constraint marketplace_listing_jobs_relist_entry_check check (relist_entry_id is null or snapshot ? 'relistExternalId'),
  check ((scheduled_at is null and time_zone is null) or (scheduled_at is not null and isfinite(scheduled_at) and time_zone is not null)),
  check (state<>'confirmed' or (external_id is not null and provider_state is not null and verified_at is not null))
);

alter table public.marketplace_listing_jobs
  add column claim_token uuid,
  add column lease_expires_at timestamptz,
  add column absolute_expires_at timestamptz,
  add column claim_local_token_hash text check(claim_local_token_hash ~ '^[0-9a-f]{64}$'),
  add column claim_local_grant_generation bigint,
  add column started_at timestamptz,
  add column finished_at timestamptz,
  add column provider_result jsonb check(provider_result is null or (jsonb_typeof(provider_result)='object' and octet_length(provider_result::text)<=4096));

comment on table public.marketplace_listing_jobs is 'Dauerhafte Inhalts- und Fotoaufnahme mit festem Konto und Ausführer; queued bestätigt ausschließlich die lokale Auftragsannahme.';
comment on column public.marketplace_listing_jobs.stage is 'Fester Prüfschritt, an dem ein Cloud-Versuch abbrach, einschließlich Fotoupload, Relist-Löschung und Bestätigung.';
comment on column public.marketplace_listing_jobs.relist_entry_id is 'Stabile Flipbase-Karte eines Relists; Anbieterkennungen wechseln erst mit belegter Veröffentlichung. Ältere Aufträge werden im normalen Ablauf gebunden.';
create unique index marketplace_listing_jobs_one_unresolved on public.marketplace_listing_jobs(draft_id) where state in ('queued','paused','claimed','writing','outcome_unknown');
create unique index marketplace_listing_jobs_one_relisting on public.marketplace_listing_jobs(connection_id,(snapshot->>'relistExternalId'))
  where snapshot ? 'relistExternalId' and state in ('queued','paused','claimed','writing','outcome_unknown','confirmed');
create index marketplace_listing_jobs_workspace on public.marketplace_listing_jobs(workspace_id,created_at desc,id desc);
create index marketplace_listing_jobs_connection on public.marketplace_listing_jobs(connection_id);
create index marketplace_listing_jobs_confirmed_draft on public.marketplace_listing_jobs(draft_id) where state='confirmed';
create index marketplace_listing_jobs_latest_publication on public.marketplace_listing_jobs(draft_id,id desc) where action='publish';
create index marketplace_listing_jobs_relist_entry on public.marketplace_listing_jobs(relist_entry_id) where relist_entry_id is not null;
create index marketplace_listing_jobs_permission on public.marketplace_listing_jobs(permission_id);
create index marketplace_listing_jobs_user on public.marketplace_listing_jobs(requested_by);
create unique index marketplace_listing_jobs_replacement on public.marketplace_listing_jobs(replaces_job_id) where replaces_job_id is not null;
create index marketplace_listing_jobs_due on public.marketplace_listing_jobs(execution_mode,scheduled_at,id) where state='queued';
alter table public.marketplace_listing_jobs enable row level security;
create policy "Eigene Inserataufträge lesen" on public.marketplace_listing_jobs for select to authenticated using (public.marketplace_can_manage(workspace_id));
create policy "Inserataufträge nur per RPC anlegen" on public.marketplace_listing_jobs for insert to authenticated with check (false);
create policy "Inserataufträge nur per RPC ändern" on public.marketplace_listing_jobs for update to authenticated using (false) with check (false);
create policy "Inserataufträge nur per RPC löschen" on public.marketplace_listing_jobs for delete to authenticated using (false);
revoke all on public.marketplace_listing_jobs from public,anon,authenticated;
grant select on public.marketplace_listing_jobs to authenticated;
grant all on public.marketplace_listing_jobs to service_role;
grant usage,select on sequence public.marketplace_listing_jobs_id_seq to service_role;

-- Inhalt, Konto und Ausführer bleiben nach der Annahme unveränderlich.
-- Fremdschlüssel dürfen bei einer Kontolöschung ihre Referenz leeren; die Aufnahme bleibt erhalten.
create or replace function public.marketplace_protect_listing_job()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if row(new.id,new.workspace_id,new.draft_id,new.requested_by,new.request_id,new.request_hash,new.draft_revision,
      new.authorization_version,new.external_account_id,new.execution_mode,new.action,new.snapshot,new.relist_delay_seconds,new.scheduled_at,new.time_zone,new.late_policy,new.created_at,new.replaces_job_id)
    is distinct from row(old.id,old.workspace_id,old.draft_id,old.requested_by,old.request_id,old.request_hash,old.draft_revision,
      old.authorization_version,old.external_account_id,old.execution_mode,old.action,old.snapshot,old.relist_delay_seconds,old.scheduled_at,old.time_zone,old.late_policy,old.created_at,old.replaces_job_id)
    or (new.connection_id is distinct from old.connection_id and new.connection_id is not null)
    or (new.permission_id is distinct from old.permission_id and new.permission_id is not null) then
    raise exception 'Ein angenommener Inseratauftrag darf nicht verändert werden.' using errcode='22023';
  end if;
  new.version:=old.version+1;
  new.updated_at:=clock_timestamp();
  return new;
end;
$$;
revoke all on function public.marketplace_protect_listing_job() from public,anon,authenticated;
create trigger marketplace_protect_listing_job before update on public.marketplace_listing_jobs
for each row execute function public.marketplace_protect_listing_job();

create or replace function public.marketplace_listing_permission_valid(p_permission_id bigint,p_user_id uuid,p_version bigint default null)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_permission public.marketplace_listing_permissions; v_connection public.marketplace_connections;
begin
  select * into v_permission from public.marketplace_listing_permissions where id=p_permission_id and approved_by=p_user_id and revoked_at is null;
  if not found or (p_version is not null and v_permission.authorization_version<>p_version)
    or not public.marketplace_local_extension_user_valid(p_user_id)
    or not public.marketplace_workspace_authorization_valid(v_permission.workspace_id,p_user_id) then return false; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=v_permission.workspace_id and id=v_permission.connection_id
    and marketplace='vinted' and status='connected' and execution_mode=v_permission.execution_mode and external_account_id=v_permission.external_account_id;
  if not found then return false; end if;
  if v_permission.execution_mode='local' then
    return exists(select 1 from public.marketplace_local_extension_grants where workspace_id=v_permission.workspace_id and connection_id=v_permission.connection_id
      and approved_by=p_user_id and external_account_id=v_permission.external_account_id and grant_generation=v_permission.local_grant_generation
      and revoked_at is null and expires_at>clock_timestamp());
  end if;
  return public.marketplace_sync_authorization_valid(v_permission.workspace_id,p_user_id)
    and exists(select 1 from public.marketplace_browser_profiles where id=v_permission.browser_profile_id and workspace_id=v_permission.workspace_id
    and connection_id=v_permission.connection_id and provider_profile_id=v_permission.provider_profile_id)
    and public.marketplace_cloud_network_valid(v_permission.workspace_id,v_permission.connection_id);
end;
$$;
revoke all on function public.marketplace_listing_permission_valid(bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_listing_permission_valid(bigint,uuid,bigint) to service_role;

-- SECURITY DEFINER ist für die kontrollierte Freigabe ohne direkte Tabellenschreibrechte nötig.
create or replace function public.marketplace_read_listing_permission(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_permission public.marketplace_listing_permissions; v_connection public.marketplace_connections;
begin
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted';
  if not found then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  return jsonb_build_object('allowed',public.marketplace_listing_permission_valid(v_permission.id,(select auth.uid())),
    'authorizationVersion',coalesce(v_permission.authorization_version,0),'executionMode',v_connection.execution_mode);
end;
$$;

create or replace function public.marketplace_approve_listings(p_workspace_id uuid,p_connection_id uuid,p_expected_external_account_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_profile public.marketplace_browser_profiles; v_generation bigint; v_permission public.marketplace_listing_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if not public.marketplace_local_extension_user_valid((select auth.uid())) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.status<>'connected' or p_expected_external_account_id is null or v_connection.external_account_id is distinct from p_expected_external_account_id then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  if v_connection.execution_mode='cloud' and not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  if v_connection.execution_mode='local' then
    select grant_generation into v_generation from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id
      and approved_by=(select auth.uid()) and external_account_id=p_expected_external_account_id and revoked_at is null and expires_at>clock_timestamp() for share;
    if not found then raise exception 'Lokale Verbindung nicht freigegeben.' using errcode='42501'; end if;
  else
    select * into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id for share;
    if not found or not public.marketplace_cloud_network_valid(p_workspace_id,p_connection_id) then raise exception 'Cloud-Verbindung nicht verfügbar.' using errcode='42501'; end if;
  end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if public.marketplace_listing_permission_valid(v_permission.id,(select auth.uid())) then return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id); end if;
  insert into public.marketplace_listing_permissions(workspace_id,connection_id,approved_by,external_account_id,execution_mode,local_grant_generation,browser_profile_id,provider_profile_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_expected_external_account_id,v_connection.execution_mode,v_generation,v_profile.id,v_profile.provider_profile_id)
    on conflict (workspace_id,connection_id) do update set approved_by=excluded.approved_by,external_account_id=excluded.external_account_id,execution_mode=excluded.execution_mode,
      local_grant_generation=excluded.local_grant_generation,browser_profile_id=excluded.browser_profile_id,provider_profile_id=excluded.provider_profile_id,
      authorization_version=public.marketplace_listing_permissions.authorization_version+1,revoked_at=null,updated_at=clock_timestamp();
  return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id);
end;
$$;

create or replace function public.marketplace_revoke_listings(p_workspace_id uuid,p_connection_id uuid,p_authorization_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  update public.marketplace_listing_permissions set revoked_at=clock_timestamp(),authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and authorization_version=p_authorization_version;
  if not found then raise exception 'Die Freigabe wurde inzwischen geändert.' using errcode='40001'; end if;
  -- Begonnene Schreibversuche werden nicht als sicher abgebrochen ausgegeben.
  update public.marketplace_listing_jobs set state='cancelled',version=version+1,error_code='authorization_revoked',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','paused','claimed');
  update public.marketplace_listing_jobs set state='outcome_unknown',version=version+1,error_code='authorization_revoked',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and state='writing';
  return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id);
end;
$$;
revoke all on function public.marketplace_read_listing_permission(uuid,uuid),public.marketplace_approve_listings(uuid,uuid,text),public.marketplace_revoke_listings(uuid,uuid,bigint) from public,anon;
grant execute on function public.marketplace_read_listing_permission(uuid,uuid),public.marketplace_approve_listings(uuid,uuid,text),public.marketplace_revoke_listings(uuid,uuid,bigint) to authenticated;

create or replace function public.marketplace_listing_job_timing(p_scheduled_at timestamptz,p_late_policy text,p_now timestamptz)
returns text language plpgsql immutable security invoker set search_path='' as $$
begin
  if p_now is null or not isfinite(p_now) or p_late_policy is null or p_late_policy not in ('pause_after_30_minutes','publish_when_available')
    or (p_scheduled_at is not null and not isfinite(p_scheduled_at)) then raise exception 'Ungültiger Veröffentlichungstermin.' using errcode='22023'; end if;
  if p_scheduled_at is null then return 'due'; end if;
  if p_scheduled_at>p_now then return 'not_due'; end if;
  if p_late_policy='pause_after_30_minutes' and p_now>p_scheduled_at+interval '30 minutes' then return 'paused'; end if;
  return 'due';
end;
$$;
-- Die Löschung des alten Inserats darf vor dem Termin beginnen. Danach gilt die Verspätungsregel nur
-- für einen gewählten Termin: Ohne Termin würde eine Pause ein bereits gelöschtes Inserat verschwinden lassen.
create or replace function public.marketplace_listing_next_step_timing(p_job public.marketplace_listing_jobs,p_now timestamptz)
returns text language sql immutable security invoker set search_path='' as $$
  select case when timing='not_due' and p_job.snapshot ? 'relistExternalId' and p_job.relist_publish_at is null then 'due' else timing end
  from (select public.marketplace_listing_job_timing(coalesce(p_job.relist_publish_at,p_job.scheduled_at),
    case when p_job.scheduled_at is null then 'publish_when_available' else p_job.late_policy end,p_now) as timing) schedule;
$$;
revoke all on function public.marketplace_listing_next_step_timing(public.marketplace_listing_jobs,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_listing_next_step_timing(public.marketplace_listing_jobs,timestamptz) to service_role;
revoke all on function public.marketplace_listing_job_timing(timestamptz,text,timestamptz) from public,anon;
grant execute on function public.marketplace_listing_job_timing(timestamptz,text,timestamptz) to authenticated,service_role;

-- Ältere Aufträge werden nur an eine nachweislich zugehörige erhaltene Zeile gebunden.
-- Kein Migrations-Backfill: Planlesen, Übernahme und Ergebnis speichern die Bindung im normalen Ablauf.
create or replace function public.marketplace_relisting_job_is_latest(p_job public.marketplace_listing_jobs)
returns boolean language sql stable security invoker set search_path='' as $$
  select not exists(select 1 from public.marketplace_listing_jobs newer where newer.workspace_id=p_job.workspace_id and newer.connection_id=p_job.connection_id
    and newer.external_account_id=p_job.external_account_id and newer.snapshot ? 'relistExternalId' and newer.id>p_job.id
    and ((p_job.relist_entry_id is not null and newer.relist_entry_id=p_job.relist_entry_id)
      or newer.snapshot->>'relistExternalId'=p_job.snapshot->>'relistExternalId'
      or (p_job.external_id is not null and (p_job.relist_entry_id is null or newer.relist_entry_id is null) and newer.snapshot->>'relistExternalId'=p_job.external_id)));
$$;
revoke all on function public.marketplace_relisting_job_is_latest(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_relisting_job_is_latest(public.marketplace_listing_jobs) to service_role;

create or replace function public.marketplace_bind_relisting_entry(p_job public.marketplace_listing_jobs)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v_entry_id uuid;
begin
  if not (p_job.snapshot ? 'relistExternalId') or p_job.connection_id is null
    or not exists(select 1 from public.marketplace_connections account where account.workspace_id=p_job.workspace_id and account.id=p_job.connection_id
      and account.marketplace='vinted' and account.external_account_id=p_job.external_account_id) then return null; end if;
  select id into v_entry_id from public.marketplace_account_entries
    where workspace_id=p_job.workspace_id and connection_id=p_job.connection_id and kind='publication'
      and (external_id=p_job.snapshot->>'relistExternalId' or (p_job.state in ('confirmed','outcome_unknown') and external_id=p_job.external_id))
      and (p_job.relist_entry_id is null or id=p_job.relist_entry_id)
    order by (external_id=p_job.snapshot->>'relistExternalId') desc limit 1 for update;
  if v_entry_id is not null and p_job.relist_entry_id is null then
    update public.marketplace_listing_jobs set relist_entry_id=v_entry_id where id=p_job.id and relist_entry_id is null;
  end if;
  return v_entry_id;
end;
$$;
revoke all on function public.marketplace_bind_relisting_entry(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_bind_relisting_entry(public.marketplace_listing_jobs) to service_role;

-- Ungeklärte frühere Kontoaktion auf demselben Vinted-Inserat, die eine wartende Veröffentlichung zurückhält.
-- PL/pgSQL, weil Kontoaktionen und Warteschlangenreihenfolge erst in 570_marketplace_account_actions.sql entstehen.
create or replace function public.marketplace_listing_job_blocker(p_job public.marketplace_listing_jobs)
returns uuid language plpgsql stable security invoker set search_path='' as $$
declare v_blocker uuid; v_external_id text:=coalesce(p_job.snapshot->>'relistExternalId',p_job.external_id);
begin
  if p_job.state<>'queued' or p_job.execution_mode<>'cloud' or v_external_id is null then return null; end if;
  select action.public_id into v_blocker from public.marketplace_account_actions action
    where action.workspace_id=p_job.workspace_id and action.connection_id=p_job.connection_id and action.is_write
      and action.resource_key='listing:'||v_external_id and action.state='outcome_unknown' and action.queue_order<p_job.queue_order
    order by action.queue_order limit 1;
  return v_blocker;
end;
$$;
revoke all on function public.marketplace_listing_job_blocker(public.marketplace_listing_jobs) from public,anon,authenticated;

create or replace function public.marketplace_listing_job_document(p_job public.marketplace_listing_jobs)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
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
$$;
revoke all on function public.marketplace_listing_job_document(public.marketplace_listing_jobs) from public,anon,authenticated;

create or replace function public.marketplace_enqueue_listing_internal(p_draft_id text,p_expected_revision bigint,p_action text,p_request_id uuid,p_ai_photo boolean,
  p_scheduled_at timestamptz default null,p_time_zone text default null,p_late_policy text default 'pause_after_30_minutes',p_replaces_job_id bigint default null,p_replaces_version bigint default null,p_relist_delay_seconds integer default 0)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_draft public.marketplace_listing_drafts; v_permission public.marketplace_listing_permissions; v_job public.marketplace_listing_jobs; v_previous public.marketplace_listing_jobs; v_images jsonb; v_hash text; v_request jsonb; v_relist_entry_id uuid;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_draft from public.marketplace_listing_drafts where id=p_draft_id::bigint and deleted_at is null;
  if not found then raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501'; end if;
  perform public.marketplace_lock_listing_workspace(v_draft.workspace_id);
  if p_expected_revision is null or p_expected_revision not between 1 and 9007199254740991 or p_request_id is null or p_action is null or p_action not in ('publish','vinted_draft') or p_ai_photo is null
    or p_late_policy is null or p_late_policy not in ('pause_after_30_minutes','publish_when_available')
    or (p_scheduled_at is null and p_time_zone is not null) or (p_scheduled_at is not null and (not isfinite(p_scheduled_at) or p_time_zone is null
      or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_time_zone))) then raise exception 'Ungültiger Inseratauftrag.' using errcode='22023'; end if;
  if p_relist_delay_seconds is null or p_relist_delay_seconds not in (0,60,120,180,300,600) or (p_relist_delay_seconds>0 and (v_draft.relist_external_id is null or p_scheduled_at is not null)) then raise exception 'Ungültige Relist-Verzögerung.' using errcode='22023'; end if;
  if (p_replaces_job_id is null)<>(p_replaces_version is null) or (p_replaces_job_id is not null and (p_replaces_job_id<=0 or p_replaces_version not between 1 and 9007199254740991 )) then
    raise exception 'Ungültiger Planungsersatz.' using errcode='22023';
  end if;
  -- Normale Auftragskennungen behalten ihren bisherigen Hash auch nach dieser Erweiterung.
  v_request:=jsonb_build_array(p_draft_id,p_expected_revision,p_action,p_ai_photo,
    to_char(p_scheduled_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),p_time_zone,p_late_policy);
  if p_replaces_job_id is not null then v_request:=v_request||jsonb_build_array(p_replaces_job_id::text,p_replaces_version); end if;
  if p_relist_delay_seconds>0 then v_request:=v_request||jsonb_build_array(p_relist_delay_seconds); end if;
  v_hash:=encode(extensions.digest(convert_to(v_request::text,'utf8'),'sha256'),'hex');
  select * into v_job from public.marketplace_listing_jobs where workspace_id=v_draft.workspace_id and requested_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if v_job.request_hash<>v_hash then raise exception 'Diese Auftragskennung wurde bereits verwendet.' using errcode='23505'; end if;
    return public.marketplace_listing_job_document(v_job);
  end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=v_draft.workspace_id and connection_id=v_draft.connection_id for share;
  if not public.marketplace_listing_permission_valid(v_permission.id,(select auth.uid())) then raise exception 'Inserataktionen sind für dieses Konto nicht freigegeben.' using errcode='42501'; end if;
  if p_scheduled_at is not null and p_scheduled_at<=clock_timestamp() then raise exception 'Der Veröffentlichungstermin muss in der Zukunft liegen.' using errcode='22023'; end if;
  v_draft:=public.marketplace_lock_listing_draft(p_draft_id);
  if v_draft.revision<>p_expected_revision then raise exception 'Der Entwurf wurde inzwischen geändert.' using errcode='40001'; end if;
  if v_draft.connection_id is distinct from v_permission.connection_id then raise exception 'Das Zielkonto wurde inzwischen geändert.' using errcode='40001'; end if;
  if v_draft.relist_external_id is not null and (p_action<>'publish' or v_permission.execution_mode<>'cloud'
    or (v_draft.relist_deleted_at is not null and v_draft.relist_deleted_account_id<>v_permission.external_account_id)
    or (v_draft.relist_deleted_at is null and not exists(select 1 from public.marketplace_account_entries e where e.workspace_id=v_draft.workspace_id and e.connection_id=v_draft.connection_id
      and e.kind='publication' and e.external_id=v_draft.relist_external_id and e.body->>'publicationState'='active'))) then
    raise exception 'Die Relist-Quelle ist nicht mehr verfügbar.' using errcode='22023';
  end if;
  if v_draft.relist_external_id is not null then
    select id into v_relist_entry_id from public.marketplace_account_entries where workspace_id=v_draft.workspace_id and connection_id=v_draft.connection_id
      and kind='publication' and external_id=v_draft.relist_external_id for update;
    -- Alte gelöschte Quellen ohne erhaltene Cachezeile bleiben wiederaufnehmbar; ihre frühere UUID wird nicht erfunden.
    if v_relist_entry_id is null and v_draft.relist_deleted_at is null then raise exception 'Die Relist-Quelle ist nicht mehr verfügbar.' using errcode='22023'; end if;
  end if;
  if p_replaces_job_id is not null then
    select * into v_previous from public.marketplace_listing_jobs where id=p_replaces_job_id and workspace_id=v_draft.workspace_id and draft_id=v_draft.id for update;
    if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
    if v_previous.version<>p_replaces_version then raise exception 'Der Auftrag wurde inzwischen geändert.' using errcode='40001'; end if;
    if v_previous.state not in ('queued','paused') or (v_previous.scheduled_at is null and v_previous.relist_publish_at is null
      and not (v_previous.state='paused' and v_previous.error_code='editing' and v_previous.editing_previous_state in ('failed','cancelled'))) then raise exception 'Dieser Auftrag kann nicht mehr ersetzt werden.' using errcode='22023'; end if;
    if not public.marketplace_listing_permission_valid(v_previous.permission_id,v_previous.requested_by,v_previous.authorization_version)
      or v_previous.connection_id is distinct from v_draft.connection_id or v_previous.execution_mode<>v_permission.execution_mode or v_previous.external_account_id<>v_permission.external_account_id then
      raise exception 'Die bisherige Planung gehört nicht zur aktuellen Kontofreigabe.' using errcode='42501';
    end if;
    -- Bei jedem späteren Fehler wird auch dieser Abbruch vollständig zurückgerollt.
    update public.marketplace_listing_jobs set state='cancelled',error_code='planning_replaced' where id=v_previous.id;
  end if;
  if exists(select 1 from public.marketplace_listing_jobs where draft_id=v_draft.id and state in ('queued','paused','claimed','writing','outcome_unknown','confirmed')) then raise exception 'Für diesen Entwurf gibt es bereits einen offenen oder bestätigten Auftrag.' using errcode='23505'; end if;
  if v_draft.inventory_item_id is not null then
    perform 1 from public.inventory_items where id=v_draft.inventory_item_id and workspace_id=v_draft.workspace_id and archived_at is null and status in ('ready','listed') for share;
    if not found or not exists(select 1 from public.inventory_item_sale_states where inventory_item_id=v_draft.inventory_item_id and workspace_id=v_draft.workspace_id and sale_state='no_active_sale') then raise exception 'Dieser Artikel kann momentan nicht angeboten werden.' using errcode='22023'; end if;
  end if;
  if not public.marketplace_listing_photo_options_valid(v_draft.photo_options,v_draft.image_ids)
    or not public.marketplace_listing_photo_masks_accessible(v_draft.workspace_id,v_draft.photo_options) then
    raise exception 'Die Bildbearbeitung passt nicht mehr zur Fotoauswahl.' using errcode='22023';
  end if;
  if not public.marketplace_listing_content_valid(v_draft.content) or coalesce(length(btrim(v_draft.content->>'title')),0)=0 or coalesce(length(btrim(v_draft.content->>'description')),0)=0
    or coalesce(v_draft.content->>'currency','')<>'EUR' or coalesce((v_draft.content->>'priceCents')::bigint,0)<=0 or coalesce((v_draft.content->>'categoryId')::bigint,0)<=0
    or coalesce((v_draft.content->>'conditionId')::bigint,0)<=0 or coalesce((v_draft.content->>'packageSizeId')::bigint,0)<=0 or cardinality(v_draft.image_ids) not between 1 and 20 then raise exception 'Bitte Angaben und Fotos vor der Anbieteraktion vervollständigen.' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('id',image.id::text,'storagePath',image.storage_path,'fileName',image.file_name,'mimeType',image.mime_type,'byteSize',image.byte_size) order by chosen.position) into v_images
    from unnest(v_draft.image_ids) with ordinality chosen(id,position) join public.marketplace_listing_images image on image.id=chosen.id and image.workspace_id=v_draft.workspace_id and image.draft_id=v_draft.id and image.state='ready'
    where exists(select 1 from storage.objects object where object.bucket_id='marketplace-listing-media' and object.name=image.storage_path and object.metadata->>'size'=image.byte_size::text and object.metadata->>'mimetype'=image.mime_type);
  if coalesce(jsonb_array_length(v_images),0)<>cardinality(v_draft.image_ids) then raise exception 'Die Originalfotos sind noch nicht vollständig gespeichert.' using errcode='22023'; end if;
  insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,permission_id,requested_by,request_id,request_hash,draft_revision,authorization_version,
    external_account_id,execution_mode,action,snapshot,scheduled_at,time_zone,late_policy,replaces_job_id,relist_delay_seconds,relist_publish_at,relist_entry_id)
    values(v_draft.workspace_id,v_draft.connection_id,v_draft.id,v_permission.id,(select auth.uid()),p_request_id,v_hash,v_draft.revision,v_permission.authorization_version,
      v_permission.external_account_id,v_permission.execution_mode,p_action,jsonb_build_object('content',v_draft.content-array['aiPhoto','favoriteDiscountPercent'],'images',v_images,'aiPhoto',p_ai_photo,'bump',false,
      'connectionId',v_draft.connection_id,'inventoryItemId',v_draft.inventory_item_id,'photoOptions',v_draft.photo_options)
      || case when v_draft.relist_external_id is null then '{}'::jsonb else jsonb_build_object('relistExternalId',v_draft.relist_external_id) end
      || case when v_draft.content ? 'favoriteDiscountPercent' then jsonb_build_object('favoriteDiscountPercent',v_draft.content->'favoriteDiscountPercent')
        when v_draft.relist_external_id is not null then coalesce((
          select jsonb_build_object('favoriteDiscountPercent',d.discount_percent)
          from public.marketplace_listing_favorite_discounts d
          where d.workspace_id=v_draft.workspace_id and d.connection_id=v_draft.connection_id
            and d.external_account_id=v_permission.external_account_id and d.item_id=v_draft.relist_external_id
        ),'{}'::jsonb)
        else '{}'::jsonb end,
      p_scheduled_at,p_time_zone,p_late_policy,p_replaces_job_id,p_relist_delay_seconds,case when v_draft.relist_deleted_at is not null then coalesce(p_scheduled_at,clock_timestamp()+make_interval(secs=>p_relist_delay_seconds)) else null end,v_relist_entry_id) returning * into v_job;
  if v_draft.relist_external_id is not null then perform public.marketplace_remember_listing_photo_source(v_job,v_draft.relist_external_id); end if;
  return public.marketplace_listing_job_document(v_job);
end;
$$;
revoke all on function public.marketplace_enqueue_listing_internal(text,bigint,text,uuid,boolean,timestamptz,text,text,bigint,bigint,integer) from public,anon,authenticated;

create or replace function public.marketplace_enqueue_listing(p_draft_id text,p_expected_revision bigint,p_action text,p_request_id uuid,p_ai_photo boolean,
  p_scheduled_at timestamptz default null,p_time_zone text default null,p_late_policy text default 'pause_after_30_minutes')
returns jsonb language sql volatile security definer set search_path='' as $$
  select public.marketplace_enqueue_listing_internal(p_draft_id,p_expected_revision,p_action,p_request_id,p_ai_photo,p_scheduled_at,p_time_zone,p_late_policy);
$$;

-- Ersatz nutzt dieselbe Annahmeprüfung; Abbruch und neuer Inhalt werden zusammen gespeichert.
create or replace function public.marketplace_replace_planned_listing(p_job_id text,p_expected_version bigint,p_expected_revision bigint,p_action text,p_request_id uuid,p_ai_photo boolean,
  p_scheduled_at timestamptz,p_time_zone text,p_late_policy text default 'pause_after_30_minutes')
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  return public.marketplace_enqueue_listing_internal(v_job.draft_id::text,p_expected_revision,p_action,p_request_id,p_ai_photo,p_scheduled_at,p_time_zone,p_late_policy,v_job.id,p_expected_version);
end;
$$;
revoke all on function public.marketplace_replace_planned_listing(text,bigint,bigint,text,uuid,boolean,timestamptz,text,text) from public,anon;
grant execute on function public.marketplace_replace_planned_listing(text,bigint,bigint,text,uuid,boolean,timestamptz,text,text) to authenticated;

-- Umplanen erhält Aktion und Fotoeinstellung aus der unveränderlichen Aufnahme.
-- Definer ist nötig, weil Clients weder Aufnahmen verändern noch die interne Annahme aufrufen dürfen.
create or replace function public.marketplace_reschedule_listing(p_job_id text,p_expected_version bigint,p_expected_revision bigint,p_request_id uuid,
  p_scheduled_at timestamptz,p_time_zone text,p_late_policy text default 'pause_after_30_minutes')
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  perform public.marketplace_lock_listing_workspace(v_job.workspace_id);
  return public.marketplace_enqueue_listing_internal(v_job.draft_id::text,p_expected_revision,v_job.action,p_request_id,
    (v_job.snapshot->>'aiPhoto')::boolean,p_scheduled_at,p_time_zone,p_late_policy,v_job.id,p_expected_version);
end;
$$;
revoke all on function public.marketplace_reschedule_listing(text,bigint,bigint,uuid,timestamptz,text,text) from public,anon;
grant execute on function public.marketplace_reschedule_listing(text,bigint,bigint,uuid,timestamptz,text,text) to authenticated;

create or replace function public.marketplace_cancel_listing_job(p_job_id text,p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  perform public.marketplace_lock_listing_workspace(v_job.workspace_id);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint for update;
  if p_expected_version is null or v_job.version<>p_expected_version then raise exception 'Der Auftrag wurde inzwischen geändert.' using errcode='40001'; end if;
  -- Ein endgültig vor der Quellenlöschung gescheiterter Cloud-Relist darf die Originalanzeige
  -- nicht dauerhaft blockieren. Unklare Ergebnisse und bestätigte Löschungen bleiben geschützt.
  if v_job.state not in ('queued','paused') and not (
    v_job.state='failed' and v_job.action='publish' and v_job.execution_mode='cloud'
    and v_job.snapshot ? 'relistExternalId' and v_job.external_id is null
    and not exists(select 1 from public.marketplace_listing_drafts draft
      where draft.id=v_job.draft_id and draft.relist_deleted_at is not null)
  ) then raise exception 'Dieser Auftrag kann nicht mehr sicher abgebrochen werden.' using errcode='22023'; end if;
  update public.marketplace_listing_jobs set state='cancelled',version=version+1,updated_at=clock_timestamp() where id=v_job.id returning * into v_job;
  return public.marketplace_listing_job_document(v_job);
end;
$$;
revoke all on function public.marketplace_enqueue_listing(text,bigint,text,uuid,boolean,timestamptz,text,text),public.marketplace_cancel_listing_job(text,bigint) from public,anon;
grant execute on function public.marketplace_enqueue_listing(text,bigint,text,uuid,boolean,timestamptz,text,text),public.marketplace_cancel_listing_job(text,bigint) to authenticated;

-- SECURITY DEFINER gleicht abgelaufene Freigaben ab, ohne Clients Schreibrechte zu geben.
create or replace function public.marketplace_read_listing_jobs(p_workspace_id uuid,p_draft_id text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_items jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  perform public.marketplace_expire_local_listing_attempts(p_workspace_id);
  perform public.marketplace_expire_cloud_listing_attempts(p_workspace_id);
  if p_draft_id is not null and (p_draft_id !~ '^[1-9][0-9]{0,18}$' or not exists(
    select 1 from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=p_draft_id::bigint)) then
    raise exception 'Kein Zugriff auf diesen Entwurf.' using errcode='42501';
  end if;
  update public.marketplace_listing_jobs job set
    state=case when job.state='writing' then 'outcome_unknown' else 'cancelled' end,
    error_code='authorization_revoked'
    where job.workspace_id=p_workspace_id and job.state in ('queued','paused','claimed','writing')
      and not public.marketplace_listing_permission_valid(job.permission_id,job.requested_by,job.authorization_version);
  update public.marketplace_listing_jobs job set state='paused',error_code='schedule_late'
    where job.workspace_id=p_workspace_id and job.state='queued'
      and public.marketplace_listing_next_step_timing(job,clock_timestamp())='paused';
  select coalesce(jsonb_agg(public.marketplace_listing_job_document(job) order by job.created_at desc,job.id desc),'[]'::jsonb)
    into v_items from (select * from public.marketplace_listing_jobs where workspace_id=p_workspace_id
      and (p_draft_id is null or draft_id=p_draft_id::bigint) order by created_at desc,id desc limit 50) job;
  return jsonb_build_object('items',v_items);
end;
$$;
revoke all on function public.marketplace_read_listing_jobs(uuid,text) from public,anon;
grant execute on function public.marketplace_read_listing_jobs(uuid,text) to authenticated;

-- Relisten verwendet dieselbe unveränderliche Aufnahme und kann eine wartende Planung ersetzen.
create or replace function public.marketplace_enqueue_relisting(p_draft_id text,p_expected_revision bigint,p_request_id uuid,p_ai_photo boolean,
  p_scheduled_at timestamptz default null,p_time_zone text default null,p_delay_seconds integer default 0,p_replaces_job_id text default null,p_replaces_version bigint default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  if not exists(select 1 from public.marketplace_listing_drafts where id=p_draft_id::bigint and relist_external_id is not null) then raise exception 'Keine Relist-Planung.' using errcode='22023'; end if;
  return public.marketplace_enqueue_listing_internal(p_draft_id,p_expected_revision,'publish',p_request_id,p_ai_photo,p_scheduled_at,p_time_zone,'pause_after_30_minutes',p_replaces_job_id::bigint,p_replaces_version,p_delay_seconds);
end;
$$;
revoke all on function public.marketplace_enqueue_relisting(text,bigint,uuid,boolean,timestamptz,text,integer,text,bigint) from public,anon;
grant execute on function public.marketplace_enqueue_relisting(text,bigint,uuid,boolean,timestamptz,text,integer,text,bigint) to authenticated;

-- Beim Bearbeiten darf kein Worker die alte Aufnahme veröffentlichen.
create or replace function public.marketplace_edit_relisting_plan(p_job_id text,p_expected_version bigint,p_editing boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  perform pg_advisory_xact_lock(91731,1);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint;
  if not found then raise exception 'Kein Zugriff auf diesen Inseratauftrag.' using errcode='42501'; end if;
  perform public.marketplace_lock_listing_workspace(v_job.workspace_id);
  select * into v_job from public.marketplace_listing_jobs where id=p_job_id::bigint for update;
  if v_job.version is distinct from p_expected_version then raise exception 'Der Auftrag wurde inzwischen geändert.' using errcode='40001'; end if;
  if p_editing is null or not (v_job.snapshot ? 'relistExternalId') or v_job.state not in ('queued','paused','failed','cancelled')
    or (v_job.state='cancelled' and not exists(select 1 from public.marketplace_listing_drafts where id=v_job.draft_id and relist_deleted_at is not null))
    or (v_job.relist_publish_at is null and v_job.state not in ('failed','cancelled') and v_job.error_code is distinct from 'editing') then raise exception 'Die Veröffentlichung hat bereits begonnen.' using errcode='22023'; end if;
  if not p_editing and (v_job.error_code is distinct from 'editing' or (v_job.editing_previous_state='queued' and not public.marketplace_listing_job_valid(v_job))) then raise exception 'Die ursprüngliche Planung kann nicht fortgesetzt werden.' using errcode='22023'; end if;
  if p_editing then
    if v_job.state='paused' and v_job.error_code='editing' then return public.marketplace_listing_job_document(v_job); end if;
    update public.marketplace_listing_jobs set editing_previous_state=state,editing_previous_error_code=error_code,state='paused',error_code='editing' where id=v_job.id returning * into v_job;
  else
    -- Ältere unterbrochene Bearbeitungen ohne gesicherten Zustand bleiben angehalten.
    update public.marketplace_listing_jobs set state=coalesce(editing_previous_state,'paused'),error_code=editing_previous_error_code,
      editing_previous_state=null,editing_previous_error_code=null where id=v_job.id returning * into v_job;
  end if;
  return public.marketplace_listing_job_document(v_job);
end;
$$;
revoke all on function public.marketplace_edit_relisting_plan(text,bigint,boolean) from public,anon;
grant execute on function public.marketplace_edit_relisting_plan(text,bigint,boolean) to authenticated;

-- Nur der angenommene Bild- und Inhaltssatz gehört zur Planung, nicht der veränderliche Arbeitsentwurf.
create or replace function public.marketplace_listing_job_draft_document(p_job public.marketplace_listing_jobs)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',p_job.draft_id::text,'workspaceId',p_job.workspace_id,'connectionId',p_job.connection_id,'revision',p_job.draft_revision,
    'relistExternalId',p_job.snapshot->>'relistExternalId','inventoryItemId',p_job.snapshot->'inventoryItemId',
    'content',(p_job.snapshot->'content')||jsonb_build_object('aiPhoto',p_job.snapshot->'aiPhoto')
      || case when p_job.snapshot ? 'favoriteDiscountPercent' then jsonb_build_object('favoriteDiscountPercent',p_job.snapshot->'favoriteDiscountPercent') else '{}'::jsonb end,
    'images',p_job.snapshot->'images','photoOptions',p_job.snapshot->'photoOptions','createdAt',p_job.created_at,'updatedAt',p_job.created_at);
$$;
revoke all on function public.marketplace_listing_job_draft_document(public.marketplace_listing_jobs) from public,anon,authenticated;

-- Der Veröffentlichungsauftrag umfasst auch den lesenden Abgleich des bestätigten Ergebnisses.
create or replace function public.marketplace_request_relisting_import(p_job public.marketplace_listing_jobs)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_owner uuid:=public.marketplace_account_owner(p_job.workspace_id);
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
  -- Ohne gültige Berechtigung des Inhabers entsteht kein Auftrag, den der Worker nie übernehmen dürfte.
  if v_owner is null or not public.marketplace_sync_authorization_valid(p_job.workspace_id,v_owner) then return; end if;
  insert into public.marketplace_operations(workspace_id,connection_id,requested_by,authorization_kind,authorization_version,created_at)
    values(p_job.workspace_id,p_job.connection_id,v_owner,'manual_read',1,clock_timestamp())
    on conflict(workspace_id,connection_id) where state in ('queued','running') do nothing;
end;
$$;
revoke all on function public.marketplace_request_relisting_import(public.marketplace_listing_jobs) from public,anon,authenticated;
grant execute on function public.marketplace_request_relisting_import(public.marketplace_listing_jobs) to service_role;

-- Falls der vorhandene Kontoabruf schon vor der Veröffentlichung lief, folgt nach
-- seinem Abschluss ein Leseauftrag für inzwischen bestätigte, noch fehlende Artikel.
create or replace function public.marketplace_import_new_publication_after_sync()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs;
begin
  if new.state='failed' and (
    coalesce(new.error_code,'') not in ('publications','conversations','messages','sales','persist','transaction','parse','interrupted')
    or exists(select 1 from jsonb_each(coalesce(new.source_results,'{}')) source
      where source.value->>'failure' in ('unauthorized','forbidden','rate_limited','challenge'))
  ) then return new; end if;
  for v_job in select job.* from public.marketplace_listing_jobs job
    where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id
      and job.action='publish' and job.execution_mode='cloud' and job.finished_at>coalesce(new.started_at,new.created_at)
      and ((job.state='confirmed' and job.external_id is not null and not (job.snapshot ? 'relistExternalId'))
        or (job.state='outcome_unknown' and job.error_code='provider_unconfirmed_save_response' and job.provider_result ? 'uploadedPhotoFolders'))
    order by job.finished_at desc
  loop
    perform public.marketplace_request_relisting_import(v_job);
    if exists(select 1 from public.marketplace_operations operation
      where operation.workspace_id=v_job.workspace_id and operation.connection_id=v_job.connection_id
        and operation.state in ('queued','running')) then exit; end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.marketplace_import_new_publication_after_sync() from public,anon,authenticated;
grant execute on function public.marketplace_import_new_publication_after_sync() to service_role;
create trigger marketplace_import_new_publication_after_sync
  after update of state on public.marketplace_operations
  for each row when (old.state='running' and new.state in ('succeeded','failed'))
  execute function public.marketplace_import_new_publication_after_sync();

-- Sofortaufträge bleiben auch nach einem Seitenwechsel bis zur Übernahme der echten Karte sichtbar.
create or replace function public.marketplace_pending_publications(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'job',public.marketplace_listing_job_document(j),'draft',public.marketplace_listing_job_draft_document(j)
  ) order by j.created_at desc,j.id desc),'[]'::jsonb)
  from public.marketplace_listing_jobs j
  join public.marketplace_connections c on c.workspace_id=j.workspace_id and c.id=j.connection_id
    and c.external_account_id=j.external_account_id and c.marketplace='vinted' and c.execution_mode='cloud'
  where j.workspace_id=p_workspace_id and (p_connection_id is null or j.connection_id=p_connection_id)
    and j.action='publish' and j.execution_mode='cloud' and j.scheduled_at is null and not (j.snapshot ? 'relistExternalId')
    and j.state in ('queued','claimed','writing','outcome_unknown');
$$;
revoke all on function public.marketplace_pending_publications(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_pending_publications(uuid,uuid) to service_role;

create or replace function public.marketplace_read_relisting_plans(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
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
$$;
revoke all on function public.marketplace_read_relisting_plans(uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_relisting_plans(uuid,uuid) to authenticated;

-- Der angenommene Entwurfsrabatt gehört ab bestätigter Veröffentlichung zur Anbieterkennung.
create or replace function public.marketplace_remember_listing_favorite_discount()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and old.state='confirmed' then return new; end if;
  if not exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id=new.workspace_id and c.id=new.connection_id
      and c.marketplace='vinted' and c.external_account_id=new.external_account_id
  ) then return new; end if;

  insert into public.marketplace_listing_favorite_discounts(workspace_id,connection_id,external_account_id,item_id,discount_percent)
  values(new.workspace_id,new.connection_id,new.external_account_id,new.external_id,(new.snapshot->>'favoriteDiscountPercent')::numeric)
  on conflict(workspace_id,connection_id,external_account_id,item_id) do nothing;
  return new;
end;
$$;
revoke all on function public.marketplace_remember_listing_favorite_discount() from public,anon,authenticated;
grant execute on function public.marketplace_remember_listing_favorite_discount() to service_role;

create trigger marketplace_remember_listing_favorite_discount
after insert or update of state on public.marketplace_listing_jobs
for each row when (
  new.state='confirmed' and new.action='publish' and new.external_id is not null
  and jsonb_typeof(new.snapshot->'favoriteDiscountPercent')='number'
) execute function public.marketplace_remember_listing_favorite_discount();
