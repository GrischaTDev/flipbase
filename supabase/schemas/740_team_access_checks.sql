-- Auch die zweite Prüfung vor einer Verkaufsaktion muss das Teamkonto berücksichtigen.
do $$
declare routine record; body text;
begin
  for routine in select proname,pg_get_functiondef(oid) as body from pg_proc where pronamespace='public'::regnamespace
    and proname in ('marketplace_mark_conversation_read','marketplace_read_vinted_automation',
      'marketplace_save_listing_favorite_discount','marketplace_start_favorite_chat',
      'marketplace_cloud_favorite_event_authorized','marketplace_save_vinted_automation')
  loop
    body:=replace(routine.body,'public.marketplace_cloud_message_permission_valid(','public.team_message_permission_valid(');
    if routine.proname='marketplace_save_vinted_automation' then
      body:=replace(body,'public.marketplace_can_manage(p_workspace_id)',
        '(public.marketplace_can_manage(p_workspace_id) or (public.team_can_sell(p_workspace_id)
          and p_automation in (''favorite_messages'',''negotiation'')
          and not coalesce((p_config->>''purchaseEnabled'')::boolean,false)))');
    end if;
    body:=replace(body,'public.marketplace_workspace_authorization_valid(p_workspace_id, (select auth.uid()))',
      'public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))');
    body:=replace(body,'public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))',
      '(public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid())))');
    body:=replace(body,'public.marketplace_workspace_authorization_valid(p_workspace_id,v_user)',
      '(public.marketplace_workspace_authorization_valid(p_workspace_id,v_user) or public.team_seller_valid(p_workspace_id,v_user))');
    execute body;
  end loop;
end;
$$;

-- Ein freigegebener Marktplatz erlaubt keinen Einblick in Rechnungen, Einkauf oder andere Marktplätze.
do $$
declare t text; area text; routine record;
begin
  foreach area in array array['inventory','management'] loop
    foreach t in array case area when 'inventory' then array['article_media_cleanup_jobs','ebay_sale_reservations','sale_drafts',
      'vinted_sale_draft_sources','listings','listing_images','store_orders']
      else array['price_tracked_items','sale_platform_settings'] end
    loop
      execute format('create policy "Bereichsfreigabe des Teams" on public.%I as restrictive for select to authenticated
        using (public.team_role(workspace_id) in (''owner'',''admin'',''accountant'') or public.team_has_permission(workspace_id,%L))',t,area);
    end loop;
  end loop;
  for routine in select proname,pg_get_functiondef(oid) as body from pg_proc where pronamespace='public'::regnamespace
    and proname in ('list_record_timeline','get_purchase_sale_history_state','ebay_reservations_read',
      'ebay_sale_drafts_read','ebay_existing_sales_read','record_sale_return','record_sale_refund','create_or_get_invoice')
  loop
    area:=case when routine.proname in ('record_sale_return','record_sale_refund') then 'management'
      when routine.proname='create_or_get_invoice' then 'finance' else 'inventory' end;
    execute replace(routine.body,'public.can_access_workspace(p_workspace_id)',
      format('(public.team_can_read_settings(p_workspace_id) or public.team_has_permission(p_workspace_id,%L))',area));
  end loop;
end;
$$;

-- Mitgliedschaftskennungen sind zugleich Schlüssel der persönlichen Glocke und der Abrechnung.
do $$
declare body text;
begin
  select pg_get_functiondef('public.protect_workspace_member_changes()'::regprocedure) into body;
  execute replace(body,'if new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then',
    'if new.id is distinct from old.id or new.created_at is distinct from old.created_at
      or new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then');
end;
$$;
