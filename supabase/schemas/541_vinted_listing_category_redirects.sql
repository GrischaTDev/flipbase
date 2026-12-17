-- Übernimmt nur lokale Nutzereinstellungen, keine Veröffentlichung bei Vinted.
create function public.marketplace_apply_vinted_listing_category_redirects()
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.marketplace_listing_drafts d
  set content = d.content || jsonb_build_object('categoryId', c.id, 'categoryLabel', c.full_title),
      revision = d.revision + 1, updated_at = clock_timestamp()
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where d.deleted_at is null and d.content->'categoryId' = to_jsonb(r.old_id)
    and not exists (select 1 from public.marketplace_listing_jobs j where j.draft_id = d.id
      and j.state in ('queued', 'paused', 'claimed', 'writing', 'outcome_unknown'));

  update public.marketplace_listing_templates t
  set fields = t.fields || jsonb_build_object('categoryId', c.id, 'categoryLabel', c.full_title),
      revision = t.revision + 1, updated_at = clock_timestamp()
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where t.fields->'categoryId' = to_jsonb(r.old_id);

  update public.marketplace_account_entries e
  set body = jsonb_set(e.body, '{listingContent}', e.body->'listingContent'
      || jsonb_build_object('categoryId', c.id, 'categoryLabel', c.full_title))
    || jsonb_build_object('listingProviderCategoryId',
      coalesce(e.body->'listingProviderCategoryId', e.body->'listingContent'->'categoryId'))
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where e.kind = 'publication' and e.body->'listingContent'->'categoryId' = to_jsonb(r.old_id)
    and exists (select 1 from public.marketplace_connections m
      where m.workspace_id = e.workspace_id and m.id = e.connection_id and m.marketplace = 'vinted');

  -- Quellwechsel und Filterwechsel werden zusammen sichtbar. Alte Treffer und ihre
  -- Herkunft bleiben unverändert. Mehrere Feeds nutzen weiterhin dieselbe Quelle.
  perform public.lock_sniper_feed_changes();
  update public.sniper_watchlists f set catalog_id = r.target_id
  from public.vinted_listing_category_redirects r
  where f.catalog_id = r.old_id and r.target_id is not null;
  -- Bei weggefallener oder geteilter Kategorie bleiben die Filterwerte sichtbar,
  -- aber die alte Quelle wird bis zur Wahl einer gültigen Kategorie nicht mehr abgefragt.
  update public.sniper_watchlists f set is_active = false, started_at = null
  from public.vinted_listing_category_redirects r
  where f.catalog_id = r.old_id and r.target_id is null and f.is_active;
  perform public.ensure_sniper_feed_sources(array(
    select needed.key from public.sniper_needed_feed_sources needed
    where needed.key in (
      select key from public.vinted_listing_category_redirects r
      join public.sniper_watchlists f on f.catalog_id = r.target_id and f.is_active
      cross join lateral unnest(public.sniper_watchlist_source_keys(f.catalog_id, f.audience, f.brand_id)) as source(key)
      where r.target_id is not null
    ) and not exists (
      select 1 from public.sniper_queries q where q.query_key = needed.key
        and q.is_active and q.deleted_at is null
    )
  ));
end;
$$;
revoke all on function public.marketplace_apply_vinted_listing_category_redirects() from public, anon, authenticated;
grant execute on function public.marketplace_apply_vinted_listing_category_redirects() to service_role;

-- Der Kontoimport kann dieselbe Kategorie noch mit der letzten Anbieter-ID liefern.
create function public.marketplace_normalize_vinted_cached_category()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id jsonb := new.body->'listingContent'->'categoryId';
  v_category public.vinted_listing_categories;
begin
  if new.kind <> 'publication' or jsonb_typeof(v_id) is distinct from 'number'
    or not pg_input_is_valid(v_id #>> '{}', 'integer')
    or not exists (select 1 from public.marketplace_connections m
      where m.workspace_id = new.workspace_id and m.id = new.connection_id and m.marketplace = 'vinted')
  then return new; end if;

  select c.* into v_category
  from public.vinted_listing_category_redirects r
  join public.vinted_listing_categories c on c.id = r.target_id and c.is_leaf
  where r.old_id = (v_id #>> '{}')::integer;
  if found then
    new.body := jsonb_set(new.body, '{listingContent}', new.body->'listingContent'
        || jsonb_build_object('categoryId', v_category.id, 'categoryLabel', v_category.full_title))
      || jsonb_build_object('listingProviderCategoryId', v_id);
  elsif tg_op = 'UPDATE' then
    if row(new.workspace_id, new.connection_id, new.external_id, v_id) is not distinct from
      row(old.workspace_id, old.connection_id, old.external_id, old.body->'listingContent'->'categoryId')
      and old.body ? 'listingProviderCategoryId' and not (new.body ? 'listingProviderCategoryId')
    then
      new.body := new.body || jsonb_build_object('listingProviderCategoryId', old.body->'listingProviderCategoryId');
    elsif v_id is distinct from old.body->'listingContent'->'categoryId'
      and new.body->'listingProviderCategoryId' is not distinct from old.body->'listingProviderCategoryId'
      and not exists (
        select 1 from public.vinted_listing_category_redirects r
        where to_jsonb(r.old_id) = old.body->'listingProviderCategoryId' and to_jsonb(r.target_id) = v_id
      )
    then
      new.body := new.body - 'listingProviderCategoryId';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_normalize_vinted_cached_category() from public, anon, authenticated;
-- Läuft nach marketplace_preserve_listing_text, damit ein alter Teilimport nicht vorgeht.
create trigger marketplace_sync_cached_category
before insert or update of body on public.marketplace_account_entries
for each row execute function public.marketplace_normalize_vinted_cached_category();
