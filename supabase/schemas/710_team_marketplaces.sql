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

-- Die Cloud-Freigabe eines Kontos gilt für jeden berechtigten Nutzer, nicht nur für den, der sie erteilt hat.
-- Sonst müsste jeder Verwalter neu freigeben und würde damit wartende Aufträge der anderen ungültig machen.
create or replace function public.team_listing_permission_valid(p_permission_id bigint,p_user_id uuid,p_version bigint default null)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists(select from public.marketplace_listing_permissions p where p.id=p_permission_id
    and (p.approved_by=p_user_id or (p.execution_mode='cloud' and (public.team_seller_valid(p.workspace_id,p_user_id)
      or public.marketplace_sync_authorization_valid(p.workspace_id,p_user_id))))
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

create or replace function public.team_message_permission_valid(p_workspace_id uuid,p_connection_id uuid,p_user_id uuid,p_version bigint default null)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists(select from public.marketplace_cloud_message_permissions grantor
    where grantor.workspace_id=p_workspace_id and grantor.connection_id=p_connection_id
      and (grantor.approved_by=p_user_id or public.team_cloud_seller(p_workspace_id,p_user_id)
        or public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id))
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
