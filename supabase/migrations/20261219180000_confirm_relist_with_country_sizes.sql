-- Der Fotobeleg bestätigt ein neues Inserat auch dann, wenn Vinted die Größe nur als Ländergrößen zeigt.
-- Betrifft ausschließlich marketplace_confirm_imported_relist_photos(); keine Tabellen- oder Datenänderung.
-- Offene Aufträge mit passendem Fotobeleg bestätigt der nächste vollständige Kontoabruf.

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
      and public.marketplace_workspace_authorization_valid(job.workspace_id,public.marketplace_account_owner(job.workspace_id))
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
