-- Zweck: Ein auf Vinted vorhandenes Inserat auch dann zuordnen, wenn die Sofortprüfung nach dem
-- Absenden kein eindeutiges Ergebnis hatte oder Vinteds Detailangaben noch fehlen.
-- Betroffen: Funktion marketplace_reconcile_existing_publication; keine Tabellen- oder Datenänderung.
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
revoke all on function public.marketplace_reconcile_existing_publication(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.marketplace_reconcile_existing_publication(uuid,text,bigint,text) to authenticated;
