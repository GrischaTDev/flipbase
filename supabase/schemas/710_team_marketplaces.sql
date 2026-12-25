-- Verkauf mit bestehenden Verbindungen und Verbrauch des Vertragsinhabers.
create function public.team_can_sell(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.marketplace_can_manage(p_workspace_id) or (
    public.team_role(p_workspace_id) is not distinct from 'member' and public.team_has_permission(p_workspace_id,'vinted')
    and exists(select from auth.users where id=(select auth.uid()) and not is_anonymous and deleted_at is null
      and coalesce(banned_until<=now(),true)));
$$;
revoke all on function public.team_can_sell(uuid) from public,anon;
grant execute on function public.team_can_sell(uuid) to authenticated,service_role;

-- Die Übersicht benötigt Beträge, aber keinen direkten Zugriff auf die Bankkontoangabe.
create function public.marketplace_read_wallet_balances(p_workspace_ids uuid[], p_connection_ids uuid[])
returns table (
  connection_id uuid,
  available_cents bigint,
  pending_cents bigint,
  currency text,
  payout_allowed boolean,
  observed_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select b.connection_id, b.available_cents, b.pending_cents, b.currency,
    public.marketplace_can_manage(b.workspace_id) and b.has_bank_account,
    b.observed_at
  from public.marketplace_wallet_balances b
  join public.marketplace_connections c on c.workspace_id = b.workspace_id
    and c.id = b.connection_id and c.external_account_id = b.external_account_id
  where c.marketplace = 'vinted'
    and b.workspace_id = any(p_workspace_ids) and b.connection_id = any(p_connection_ids)
    and public.team_can_sell(b.workspace_id);
$$;
revoke all on function public.marketplace_read_wallet_balances(uuid[],uuid[]) from public, anon, authenticated;
grant execute on function public.marketplace_read_wallet_balances(uuid[],uuid[]) to authenticated;

create function public.team_seller_valid(p_workspace_id uuid,p_actor uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists(select from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=p_workspace_id and m.user_id=p_actor and m.role='member'
      and not u.is_anonymous and u.deleted_at is null and coalesce(u.banned_until<=clock_timestamp(),true)
      and 'vinted'=any(public.team_permissions(p_workspace_id,p_actor)) for share of m,u);
$$;
revoke all on function public.team_seller_valid(uuid,uuid) from public,anon,authenticated;
grant execute on function public.team_seller_valid(uuid,uuid) to service_role;

alter table public.listing_ai_usage add column actor_id uuid references auth.users(id) on delete set null;
create index listing_ai_usage_actor on public.listing_ai_usage(actor_id);
comment on column public.listing_ai_usage.actor_id is 'Ausführende Person. user_id bleibt der Kostenträger.';

create function public.team_credit_owner(p_workspace_id uuid,p_actor uuid)
returns uuid language plpgsql stable security invoker set search_path = '' as $$
declare payer uuid;
begin
  if not coalesce('vinted'=any(public.team_permissions(p_workspace_id,p_actor)),false) then
    raise exception 'team_forbidden' using errcode='42501'; end if;
  select user_id into strict payer from public.workspace_members where workspace_id=p_workspace_id and role='owner';
  return payer;
end;
$$;
revoke all on function public.team_credit_owner(uuid,uuid) from public,anon,authenticated;
grant execute on function public.team_credit_owner(uuid,uuid) to service_role;

create function public.reserve_team_listing_credits(
  p_id uuid,p_user_id uuid,p_workspace_id uuid,p_operation text,p_model text,p_credits integer,
  p_monthly_limit integer,p_run_id uuid)
returns text language plpgsql security invoker set search_path = '' as $$
declare payer uuid; result text;
begin
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and (user_id=p_user_id or role='owner') for share;
  payer:=public.team_credit_owner(p_workspace_id,p_user_id);
  result:=public.reserve_listing_ai_credits(p_id,payer,p_workspace_id,p_operation,p_model,p_credits,p_monthly_limit,p_run_id);
  if result='reserved' then update public.listing_ai_usage set actor_id=p_user_id where id=p_id; end if;
  return result;
end;
$$;
revoke all on function public.reserve_team_listing_credits(uuid,uuid,uuid,text,text,integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.reserve_team_listing_credits(uuid,uuid,uuid,text,text,integer,integer,uuid) to service_role;

create function public.team_credit_balance(p_workspace_id uuid,p_actor uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with payer as (select public.team_credit_owner(p_workspace_id,p_actor) as id),
    balance as (select id,public.account_beta_credit_balance(id,p_workspace_id) as value from payer)
  select value || jsonb_build_object('purchasedAvailable',public.listing_ai_purchased_credit_balance(id),
    'purchasedUsed',coalesce((select sum(least(u.credits,u.purchased_credits)) from public.listing_ai_usage u
      where u.user_id=balance.id and u.created_at>=coalesce((value->>'periodStart')::timestamptz,date_trunc('month',now(),'UTC'))),0),
    'unlimited',exists(select from public.platform_operators o where o.user_id=balance.id),
    'isOwner',id=p_actor) from balance;
$$;
revoke all on function public.team_credit_balance(uuid,uuid) from public,anon,authenticated;
grant execute on function public.team_credit_balance(uuid,uuid) to service_role;

-- Die ursprüngliche Freigabe und ihre Version gelten weiter. Ein Teammitglied wird nie Freigabeinhaber.
create function public.team_listing_permission_valid(p_permission_id bigint,p_user_id uuid,p_version bigint default null)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists(select from public.marketplace_listing_permissions p where p.id=p_permission_id
    and (p.approved_by=p_user_id or (p.execution_mode='cloud' and public.team_seller_valid(p.workspace_id,p_user_id)))
    and public.marketplace_listing_permission_valid(p.id,p.approved_by,p_version));
$$;
revoke all on function public.team_listing_permission_valid(bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.team_listing_permission_valid(bigint,uuid,bigint) to service_role;

create function public.team_lock_listing_workspace(p_workspace_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.workspaces where id=p_workspace_id for share;
  if not coalesce(public.team_can_sell(p_workspace_id),false) then raise exception 'team_forbidden' using errcode='42501'; end if;
end;
$$;
revoke all on function public.team_lock_listing_workspace(uuid) from public,anon,authenticated;

-- Nur fachliche Verkaufsfunktionen erhalten den zusätzlichen Zugriff. Verwaltung und lokale Geräte bleiben personengebunden.
do $$
declare routine record;
begin
  for routine in select pg_get_functiondef(oid) as body from pg_proc where pronamespace='public'::regnamespace
    and proname in ('marketplace_list_connections','marketplace_read_page','marketplace_read_snapshot',
      'marketplace_read_listing_statistics_overview','marketplace_read_listing_metric_changes','marketplace_read_vinted_list',
      'marketplace_read_action_overview','marketplace_read_favorite_messages','marketplace_read_negotiation',
      'marketplace_read_conversation_offer','marketplace_read_favorite_chat_draft','marketplace_read_vinted_automation',
      'marketplace_list_listing_drafts_scoped','marketplace_read_listing_draft','marketplace_list_listing_templates',
      'marketplace_create_listing_draft','marketplace_lock_listing_draft','marketplace_save_listing_template',
      'marketplace_delete_listing_template','marketplace_discard_listing_image','marketplace_read_listing_photo_sources',
      'marketplace_create_relisting_draft','marketplace_read_relisting_plans','marketplace_read_vinted_relisting_plans',
      'marketplace_read_listing_permission','marketplace_read_listing_jobs','marketplace_enqueue_listing_internal',
      'marketplace_release_uncertain_listing_draft','marketplace_discard_uncertain_listing_draft','marketplace_reconcile_existing_publication',
      'marketplace_edit_relisting_plan','marketplace_reschedule_listing','marketplace_cancel_listing_job',
      'marketplace_listing_job_valid','marketplace_read_listing_favorite_discount','marketplace_save_listing_favorite_discount',
      'marketplace_read_message_permission','marketplace_read_messages','marketplace_read_local_messages',
      'marketplace_enqueue_message','marketplace_retry_message',
      'marketplace_mark_conversation_read','marketplace_conversation_read_version','marketplace_enqueue_negotiation',
      'marketplace_enqueue_conversation_offer','marketplace_start_favorite_chat','vinted_photo_background_mask_usage')
  loop
    execute replace(replace(replace(routine.body,'public.marketplace_can_manage(','public.team_can_sell('),
      'public.marketplace_lock_listing_workspace(','public.team_lock_listing_workspace('),
      'public.marketplace_listing_permission_valid(','public.team_listing_permission_valid(');
  end loop;
end;
$$;

-- Verbindungsverwaltung bleibt persönlich. Für freigegebene eBay-Verkäufe gilt die Verbindung des Inhabers.
create function public.team_ebay_seller(p_workspace_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when public.team_role(p_workspace_id) in ('owner','admin') then (select auth.uid())
    when public.team_role(p_workspace_id)='member' and public.team_has_permission(p_workspace_id,'ebay') then
      (select user_id from public.workspace_members where workspace_id=p_workspace_id and role='owner') end;
$$;
revoke all on function public.team_ebay_seller(uuid) from public,anon;
grant execute on function public.team_ebay_seller(uuid) to authenticated;

-- Der Freigabeinhaber bleibt für die Verbindung zuständig. Mitarbeiter brauchen zusätzlich ihre aktuelle Rolle.
create function public.team_cloud_seller(p_workspace_id uuid,p_actor uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select public.team_seller_valid(p_workspace_id,p_actor) and exists(
    select from public.workspace_members owner where owner.workspace_id=p_workspace_id and owner.role='owner'
      and public.marketplace_sync_authorization_valid(p_workspace_id,owner.user_id));
$$;
revoke all on function public.team_cloud_seller(uuid,uuid) from public,anon,authenticated;

create function public.team_message_permission_valid(p_workspace_id uuid,p_connection_id uuid,p_user_id uuid,p_version bigint default null)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists(select from public.marketplace_cloud_message_permissions grantor
    where grantor.workspace_id=p_workspace_id and grantor.connection_id=p_connection_id
      and (grantor.approved_by=p_user_id or public.team_cloud_seller(p_workspace_id,p_user_id))
      and public.marketplace_cloud_message_permission_valid(p_workspace_id,p_connection_id,grantor.approved_by,p_version));
$$;
revoke all on function public.team_message_permission_valid(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.team_message_permission_valid(uuid,uuid,uuid,bigint) to service_role;

create function public.team_action_allowed(p_workspace_id uuid,p_actor uuid,p_kind text)
returns boolean language sql volatile security definer set search_path = '' as $$
  select coalesce(p_kind in ('listing_category_read','listing_content_read','listing_content_save','listing_edit_read',
    'listing_edit_save','listing_edit_intent','listing_delete','price_save','conversations_read','shipping_label_request')
    and public.team_cloud_seller(p_workspace_id,p_actor),false);
$$;
revoke all on function public.team_action_allowed(uuid,uuid,text) from public,anon,authenticated;

do $$
declare routine record; body text;
begin
  for routine in select proname,pg_get_functiondef(oid) as body from pg_proc where pronamespace='public'::regnamespace
    and proname in ('marketplace_account_action_enqueue','marketplace_account_action_authorized','marketplace_account_action_read',
      'marketplace_account_action_find','marketplace_account_actions_read','marketplace_read_message_permission',
      'marketplace_negotiation_authorized','marketplace_read_favorite_chat_draft','marketplace_start_favorite_chat',
      'marketplace_enqueue_message','marketplace_read_messages','marketplace_retry_message','marketplace_cancel_invalid_cloud_messages',
      'marketplace_cloud_message_check','marketplace_browser_job_ready','marketplace_browser_prepare_work',
      'marketplace_cloud_message_claim','marketplace_record_cloud_write_failure','marketplace_request_relisting_import',
      'ebay_cache_can_read','ebay_cache_read','ebay_cache_refresh','ebay_begin_authorization','ebay_consume_authorization',
      'ebay_complete_authorization','reserve_vinted_photo_background_mask','kleinanzeigen_read_accounts','kleinanzeigen_read_publications')
  loop
    body:=replace(routine.body,'public.marketplace_cloud_message_permission_valid(','public.team_message_permission_valid(');
    if routine.proname='marketplace_account_action_enqueue' then
      body:=replace(body,'not public.marketplace_can_manage_cloud(p_workspace_id)',
        'not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),p_kind))');
    elsif routine.proname='marketplace_account_action_authorized' then
      body:=replace(body,'not public.marketplace_account_action_user_authorized(p_action.workspace_id,p_action.requested_by)',
        'not (public.marketplace_account_action_user_authorized(p_action.workspace_id,p_action.requested_by)
           or public.team_action_allowed(p_action.workspace_id,p_action.requested_by,p_action.kind))');
    elsif routine.proname in ('marketplace_account_action_read','marketplace_account_actions_read','marketplace_account_action_find') then
      body:=replace(body,'not public.marketplace_can_manage_cloud(p_workspace_id)',
        'not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_cloud_seller(p_workspace_id,(select auth.uid())))');
      body:=replace(body,'and action.history_purged_at is null','and action.history_purged_at is null
        and (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),action.kind))');
      body:=replace(body,'if not found then raise exception ''Auftrag nicht gefunden''',
        'if not found or not (public.marketplace_can_manage_cloud(p_workspace_id) or public.team_action_allowed(p_workspace_id,(select auth.uid()),v_action.kind)) then raise exception ''Auftrag nicht gefunden''');
    elsif routine.proname in ('marketplace_enqueue_message','marketplace_retry_message') then
      body:=replace(body,'public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid()))',
        '(public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) or public.team_cloud_seller(p_workspace_id,(select auth.uid())))');
    elsif routine.proname='marketplace_read_message_permission' then
      body:=replace(body,'from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=(select auth.uid())',
        'from public.marketplace_cloud_message_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id and (approved_by=(select auth.uid()) or v_allowed)');
    elsif routine.proname='marketplace_negotiation_authorized' then
      body:=replace(body,'public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id)',
        '(public.marketplace_workspace_authorization_valid(p_workspace_id,p_user_id) or (p_mode=''cloud'' and public.team_cloud_seller(p_workspace_id,p_user_id)))');
    elsif routine.proname='marketplace_request_relisting_import' then
      body:=replace(body,'public.marketplace_workspace_authorization_valid(p_job.workspace_id,p_job.requested_by)',
        '(public.marketplace_workspace_authorization_valid(p_job.workspace_id,p_job.requested_by) or public.team_cloud_seller(p_job.workspace_id,p_job.requested_by))');
    elsif routine.proname='ebay_cache_can_read' then
      body:=replace(body,'c.user_id=(select auth.uid())','(c.user_id=public.team_ebay_seller(p_workspace_id)
        or (c.user_id=(select auth.uid()) and public.team_has_permission(p_workspace_id,''ebay'')))');
    elsif routine.proname in ('ebay_cache_read','ebay_cache_refresh') then
      body:=replace(body,'user_id=(select auth.uid())','user_id=public.team_ebay_seller(p_workspace_id)');
    elsif routine.proname in ('ebay_begin_authorization','ebay_consume_authorization','ebay_complete_authorization') then
      body:=replace(body,'and w.archived_at is null)','and m.role in (''owner'',''admin'') and w.archived_at is null)');
    elsif routine.proname='reserve_vinted_photo_background_mask' then
      body:=replace(body,'m.role in (''owner'', ''admin'')','''vinted''=any(public.team_permissions(p_workspace_id,p_user_id))');
    elsif routine.proname like 'kleinanzeigen_%' then
      body:=replace(body,'public.marketplace_can_manage(p_workspace_id)','public.team_has_permission(p_workspace_id,''kleinanzeigen'')');
      body:=replace(body,'public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid()))',
        '(public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) or public.team_role(p_workspace_id)=''member'')');
    end if;
    execute body;
  end loop;
end;
$$;

-- Die Teamprüfung sperrt die aktuelle Freigabe mit FOR SHARE. PostgREST
-- benötigt dafür auch bei den drei lesenden RPCs eine schreibfähige Transaktion.
alter function public.marketplace_account_actions_read(uuid,uuid) volatile;
alter function public.marketplace_account_action_read(uuid,uuid,uuid) volatile;
alter function public.marketplace_account_action_find(uuid,uuid,uuid) volatile;

-- Kontoliste und Momentaufnahme lesen mit den Rechten des Aufrufers.
-- Nur freigegebene Vinted-Verbindungen und ihre Verkaufsdaten sind sichtbar.
create policy "Team liest freigegebene Vinted-Konten" on public.marketplace_connections
  for select to authenticated
  using (marketplace='vinted' and public.team_can_sell(workspace_id));

create policy "Team liest Vinted-Einträge" on public.marketplace_account_entries
  for select to authenticated
  using (exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id=marketplace_account_entries.workspace_id
      and c.id=marketplace_account_entries.connection_id and c.marketplace='vinted'
  ));

create policy "Team erkennt neu eingestellte Vinted-Artikel" on public.marketplace_reposted_account_entries
  for select to authenticated
  using (exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id=marketplace_reposted_account_entries.workspace_id
      and c.id=marketplace_reposted_account_entries.connection_id and c.marketplace='vinted'
  ));

create policy "Team liest Vinted-Versandscheine" on public.marketplace_shipping_labels
  for select to authenticated
  using (exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id=marketplace_shipping_labels.workspace_id
      and c.id=marketplace_shipping_labels.connection_id and c.marketplace='vinted'
  ));

-- Die ursprünglichen Pfad- und Dateiprüfungen bleiben auch für Teammitglieder wirksam.
do $$
declare rule record;
begin
  for rule in select * from pg_policies where
    ((schemaname='public' and tablename in ('vinted_media_folders','vinted_media_library','vinted_photo_background_templates',
      'marketplace_listing_images','marketplace_listing_templates','marketplace_listing_statistic_items',
      'marketplace_listing_metric_observations','marketplace_listing_jobs','marketplace_listing_drafts',
      'marketplace_listing_photo_sources','vinted_selling_category_snapshots','vinted_category_field_snapshots','vinted_photo_background_masks'))
      or (schemaname='storage' and tablename='objects' and policyname ~ 'Mediathek|Inseratfotos|Versandschein|Fotomasken'))
      and (coalesce(qual,'')||coalesce(with_check,'')) like '%marketplace_can_manage(%'
  loop
    execute format('alter policy %I on %I.%I ',rule.policyname,rule.schemaname,rule.tablename)
      ||coalesce('using ('||replace(rule.qual,'marketplace_can_manage(','team_can_sell(')||') ','')
      ||coalesce('with check ('||replace(rule.with_check,'marketplace_can_manage(','team_can_sell(')||')','');
  end loop;
end;
$$;
