-- Zweite Cache-Seite für große Kleiderschränke; bestehender RPC für frühere Worker kompatibel.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

create or replace function public.marketplace_publication_versions(p_workspace_id uuid,p_connection_id uuid,p_session_id uuid,p_offset integer)
returns table(external_id text,body jsonb,flipbase_published_at timestamptz)
language plpgsql volatile security invoker set search_path='' as $$
declare v_session public.marketplace_browser_sessions; v_account_id text;
begin
  if p_offset is null or p_offset not in (0,1000)
  then raise exception 'Ungültige Cache-Seite' using errcode='22023'; end if;
  select c.external_account_id into v_account_id from public.marketplace_connections c
    where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted'
      and c.execution_mode='cloud' and c.status='connected' and c.external_account_id is not null;
  if not found then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select s.* into v_session from public.marketplace_browser_sessions s
    where s.public_id=p_session_id and s.workspace_id=p_workspace_id and s.connection_id=p_connection_id
      and s.state='active' and s.expires_at>statement_timestamp()
      and (s.absolute_expires_at is null or s.absolute_expires_at>statement_timestamp());
  if not found then raise exception 'Sitzungszugriff verweigert' using errcode='42501'; end if;
  if not public.marketplace_sync_authorization_valid(p_workspace_id,v_session.started_by)
    or not exists(select 1 from public.workspace_members m where m.workspace_id=p_workspace_id and m.user_id=v_session.started_by and m.role in ('owner','admin'))
    or not exists(select 1 from public.workspaces w where w.id=p_workspace_id and w.archived_at is null)
  then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if v_session.worker_epoch is not null and not exists (
    select 1 from public.marketplace_worker_runtime r where r.worker_id=v_session.worker_id
      and r.worker_epoch=v_session.worker_epoch and r.expires_at>statement_timestamp()
  ) then raise exception 'Worker nicht mehr aktiv' using errcode='42501'; end if;
  if v_session.operation_id is not null and not exists (
    select 1 from public.marketplace_operations o
    left join public.marketplace_sync_schedules s on s.id=o.schedule_id and s.workspace_id=o.workspace_id and s.connection_id=o.connection_id
    where o.id=v_session.operation_id and o.browser_session_id=v_session.public_id and o.state='running'
      and o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.requested_by=v_session.started_by
      and o.worker_epoch=v_session.worker_epoch and o.authorization_version=1 and o.lease_expires_at>statement_timestamp()
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled
        and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by))
  ) then raise exception 'Auftragsfreigabe widerrufen' using errcode='42501'; end if;
  -- Kontowechsel werden im regulären Import verhindert. Ein widersprechendes Profil wird nie ausgegeben.
  if exists(select 1 from public.marketplace_account_entries e where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
    and e.kind='profile' and e.external_id<>v_account_id)
  then raise exception 'Kontoidentität stimmt nicht überein' using errcode='42501'; end if;
  return query
  with publication_ids as (
    select e.external_id from public.marketplace_account_entries e
      where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.kind='publication'
    union
    select j.external_id from public.marketplace_listing_jobs j
      where j.workspace_id=p_workspace_id and j.connection_id=p_connection_id and j.external_account_id=v_account_id
        and j.state='confirmed' and j.action='publish' and j.provider_state='active' and j.external_id is not null and isfinite(j.verified_at)
  )
  select ids.external_id,coalesce(e.body,'{}'::jsonb),publication.confirmed_at
  from publication_ids ids
  left join public.marketplace_account_entries e on e.workspace_id=p_workspace_id and e.connection_id=p_connection_id
    and e.kind='publication' and e.external_id=ids.external_id
  cross join lateral (select public.marketplace_confirmed_publication_time(p_workspace_id,p_connection_id,ids.external_id) as confirmed_at) publication
  order by coalesce(e.sort_at,publication.confirmed_at) desc nulls last,ids.external_id
  limit 1000 offset p_offset;
end;
$$;
comment on function public.marketplace_publication_versions(uuid,uuid,uuid,integer) is 'Kontogebundene Veröffentlichungsversionen für eine aktive autorisierte Cloud-Sitzung; ergänzt bestätigte eigene Inserate ohne Cache und gibt keine Auftragsinhalte aus.';
revoke all on function public.marketplace_publication_versions(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.marketplace_publication_versions(uuid,uuid,uuid,integer) to service_role;

create or replace function public.marketplace_publication_versions(p_workspace_id uuid,p_connection_id uuid,p_session_id uuid)
returns table(external_id text,body jsonb,flipbase_published_at timestamptz)
language sql volatile security invoker set search_path='' as $$
  select * from public.marketplace_publication_versions(p_workspace_id,p_connection_id,p_session_id,0);
$$;
comment on function public.marketplace_publication_versions(uuid,uuid,uuid) is 'Erste Seite der kontogebundenen Veröffentlichungsversionen für eine aktive autorisierte Cloud-Sitzung.';
revoke all on function public.marketplace_publication_versions(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_publication_versions(uuid,uuid,uuid) to service_role;
