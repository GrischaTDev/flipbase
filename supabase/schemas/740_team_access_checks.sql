-- Ein freigegebener Marktplatz erlaubt keinen Einblick in Rechnungen, Einkauf oder andere Marktplätze.
do $$
declare t text; area text;
begin
  foreach area in array array['inventory','management'] loop
    foreach t in array case area when 'inventory' then array['article_media_cleanup_jobs','ebay_sale_reservations','sale_drafts',
      'vinted_sale_draft_sources','listings','listing_images','store_orders']
      else array['price_tracked_items','sale_platform_settings'] end
    loop
      execute format('create policy "Bereichsfreigabe des Teams" on public.%I as restrictive for select to authenticated
        using (public.team_can_read_settings(workspace_id) or public.team_has_permission(workspace_id,%L))',t,area);
    end loop;
  end loop;
end;
$$;
