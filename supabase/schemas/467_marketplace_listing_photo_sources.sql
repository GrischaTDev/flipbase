-- Inseratsbilder bleiben über wechselnde Vinted-Artikelkennungen lesbar.
create table public.marketplace_listing_photo_sources (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  connection_id uuid not null,
  external_account_id text not null check (external_account_id ~ '^[1-9][0-9]{0,31}$'),
  external_id text not null check (external_id ~ '^[1-9][0-9]{0,31}$'),
  draft_id bigint not null,
  images jsonb not null check (jsonb_typeof(images)='array' and jsonb_array_length(images) between 1 and 20),
  -- Nach einem dauerhaften Zuschnitt gelten nur die Optionen der übrigen Bilder.
  saved_photo_options jsonb,
  saved_draft_revision bigint,
  current_images jsonb check (jsonb_typeof(current_images)='array' and jsonb_array_length(current_images) between 1 and 20),
  current_provider_urls text[] check (cardinality(current_provider_urls)=jsonb_array_length(coalesce(current_images,images))),
  created_at timestamptz not null default now(),
  foreign key(workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade,
  foreign key(workspace_id,draft_id) references public.marketplace_listing_drafts(workspace_id,id) on delete cascade,
  unique(connection_id,external_account_id,external_id)
);
comment on table public.marketplace_listing_photo_sources is 'Gesicherte Fotos je Vinted-Inserat. Dauerhafte Zuschnitte ersetzen das Ausgangsfoto, ein Anbieterabgleich verändert die Sicherung nicht.';
create index marketplace_listing_photo_sources_workspace on public.marketplace_listing_photo_sources(workspace_id);
create index marketplace_listing_photo_sources_draft on public.marketplace_listing_photo_sources(draft_id);
alter table public.marketplace_listing_photo_sources enable row level security;
create policy "Inseratoriginale lesen" on public.marketplace_listing_photo_sources for select to authenticated using(public.marketplace_can_manage(workspace_id));
create policy "Inseratoriginale nur per Auftrag anlegen" on public.marketplace_listing_photo_sources for insert to authenticated with check(false);
create policy "Inseratoriginale unverändert erhalten" on public.marketplace_listing_photo_sources for update to authenticated using(false) with check(false);
create policy "Inseratoriginale nicht direkt löschen" on public.marketplace_listing_photo_sources for delete to authenticated using(false);
revoke all on public.marketplace_listing_photo_sources from public,anon,authenticated;
grant select on public.marketplace_listing_photo_sources to authenticated;
grant all on public.marketplace_listing_photo_sources to service_role;
grant usage,select on sequence public.marketplace_listing_photo_sources_id_seq to service_role;

create or replace function public.marketplace_remember_listing_photo_source(p_job public.marketplace_listing_jobs,p_external_id text)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_job.connection_id is null or p_external_id is null or p_external_id !~ '^[1-9][0-9]{0,31}$' then return; end if;
  -- Ältere bestätigte Aufträge können keine Bildaufnahme enthalten. Die bestätigte Veröffentlichung bleibt gültig; keine Originale erfinden.
  if jsonb_typeof(p_job.snapshot->'images') is distinct from 'array' then return; end if;
  if jsonb_array_length(p_job.snapshot->'images') not between 1 and 20 then return; end if;
  insert into public.marketplace_listing_photo_sources(workspace_id,connection_id,external_account_id,external_id,draft_id,images)
    values(p_job.workspace_id,p_job.connection_id,p_job.external_account_id,p_external_id,p_job.draft_id,p_job.snapshot->'images')
    on conflict(connection_id,external_account_id,external_id) do nothing;
end;
$$;
revoke all on function public.marketplace_remember_listing_photo_source(public.marketplace_listing_jobs,text) from public,anon,authenticated;
grant execute on function public.marketplace_remember_listing_photo_source(public.marketplace_listing_jobs,text) to service_role;

-- Nur der unveränderliche Veröffentlichungsauftrag belegt den damaligen Zuschnitt.
-- Derselbe Entwurf kann inzwischen andere Bilder haben oder zu weiteren Inseraten gehören.
create or replace function public.marketplace_listing_source_options(p_source public.marketplace_listing_photo_sources)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(p_source.saved_photo_options, (select nullif(j.snapshot->'photoOptions', 'null'::jsonb)
  from public.marketplace_listing_jobs j
  where j.draft_id = p_source.draft_id and j.workspace_id = p_source.workspace_id
    and j.connection_id = p_source.connection_id and j.external_account_id = p_source.external_account_id
    and j.external_id = p_source.external_id and j.action = 'publish' and j.state = 'confirmed'
    and j.snapshot->'images' = p_source.images
  order by j.created_at, j.id limit 1))
$$;
revoke all on function public.marketplace_listing_source_options(public.marketplace_listing_photo_sources)
  from public, anon, authenticated;
grant execute on function public.marketplace_listing_source_options(public.marketplace_listing_photo_sources)
  to service_role;

-- Kontrollierter Lesezugriff auf privat gesicherte Originale, auch wenn der Arbeitsentwurf archiviert wurde.
create or replace function public.marketplace_read_listing_photo_sources(p_workspace_id uuid,p_connection_id uuid,p_external_ids text[])
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_account text; v_items jsonb;
begin
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if p_external_ids is null or cardinality(p_external_ids)>50 or exists(select 1 from unnest(p_external_ids) id where id is null or id !~ '^[1-9][0-9]{0,31}$') then raise exception 'Ungültige Artikelzuordnung.' using errcode='22023'; end if;
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  if not found then raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501'; end if;
  -- Frühere bestätigte Aufträge sind die früheste noch verfügbare Sicherung. Nur einmal zuordnen.
  insert into public.marketplace_listing_photo_sources(workspace_id,connection_id,external_account_id,external_id,draft_id,images)
    select distinct on (external_id) workspace_id,connection_id,external_account_id,external_id,draft_id,snapshot->'images'
    from public.marketplace_listing_jobs where workspace_id=p_workspace_id and connection_id=p_connection_id and external_account_id=v_account
      and external_id=any(p_external_ids) and action='publish' and state='confirmed'
      and case when jsonb_typeof(snapshot->'images')='array' then jsonb_array_length(snapshot->'images') between 1 and 20 else false end
    order by external_id,created_at,id on conflict(connection_id,external_account_id,external_id) do nothing;

  select coalesce(jsonb_agg(jsonb_build_object(
      'externalId',source.external_id,'currentImages',source.current_images,
      'currentPhotoOptions',case when source.current_images is null then saved.options
        else public.marketplace_keep_photo_option_images(saved.options,
          array(select img->>'id' from jsonb_array_elements(source.current_images) img)) end,
      'draft',public.marketplace_listing_draft_document(draft)||jsonb_build_object('images',source.images,'photoOptions',saved.options,'connectionId',source.connection_id)
    )),'[]'::jsonb) into v_items
    from public.marketplace_listing_photo_sources source join public.marketplace_listing_drafts draft on draft.id=source.draft_id and draft.workspace_id=source.workspace_id
    cross join lateral public.marketplace_listing_source_options(source) saved(options)
    where source.workspace_id=p_workspace_id and source.connection_id=p_connection_id and source.external_account_id=v_account and source.external_id=any(p_external_ids);
  return jsonb_build_object('items',v_items);
end;
$$;
revoke all on function public.marketplace_read_listing_photo_sources(uuid,uuid,text[]) from public,anon;
grant execute on function public.marketplace_read_listing_photo_sources(uuid,uuid,text[]) to authenticated;
