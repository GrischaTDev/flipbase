-- Feed-Zugriff folgt dem bezahlten Tarif der Eigentümer des jeweiligen Bereichs.
-- Bisherige Beta-/Legacy-Berechtigungen bleiben bestehen, bis ein regulärer
-- Accounttarif bezahlt wurde. Sein Ende schaltet keinen kostenlosen Feed frei.
create function public.sniper_user_workspace_access_status(p_workspace_id uuid,p_user_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  with owner_bookings as (
    select booking.*,
      public.account_beta_has_access(booking) as paid,
      ((booking.plan_key in ('standard','pro','ultra')
          and booking.first_paid_at is not null and booking.paid_from is not null)
        or exists(select 1 from public.account_subscription_credit_grants credit
          where credit.booking_id = booking.id and credit.plan_key in ('standard','pro','ultra'))
      ) as previously_regular
    from public.cloud_beta_subscriptions booking
    join public.workspace_members member on member.user_id = booking.account_id
      and member.workspace_id = p_workspace_id and member.role = 'owner'
  )
  select case
    when p_user_id is null or not public.user_can_access_workspace(p_workspace_id,p_user_id)
      or not exists(select 1 from public.workspaces where id = p_workspace_id and archived_at is null)
      then 'workspace_denied'
    when exists(select 1 from public.platform_operators where user_id = p_user_id) then 'allowed'
    when exists(select 1 from owner_bookings where paid and plan_key in ('beta','pro','ultra'))
      then 'allowed'
    when exists(select 1 from owner_bookings where previously_regular or (paid and plan_key = 'standard'))
      then 'plan_required'
    else 'allowed'
  end;
$$;
comment on function public.sniper_user_workspace_access_status(uuid,uuid) is
  'Dienstprüfung für den Feed-Besitzer: gültiger Workspace, Betreiberzugang und bezahlter Tarif eines Eigentümers; Admins anderer Konten gewähren keinen Tarifzugriff.';
revoke all on function public.sniper_user_workspace_access_status(uuid,uuid) from public,anon,authenticated;
grant execute on function public.sniper_user_workspace_access_status(uuid,uuid) to service_role;

create function public.sniper_feed_access_status(p_workspace_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select public.sniper_user_workspace_access_status(p_workspace_id,(select auth.uid()));
$$;
revoke all on function public.sniper_feed_access_status(uuid) from public,anon,authenticated;
grant execute on function public.sniper_feed_access_status(uuid) to authenticated;

create or replace function public.sniper_can_access_workspace(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.sniper_user_workspace_access_status(p_workspace_id,(select auth.uid())) = 'allowed';
$$;
revoke all on function public.sniper_can_access_workspace(uuid) from public,anon,authenticated;
grant execute on function public.sniper_can_access_workspace(uuid) to authenticated,service_role;

-- Dieselbe Prüfung gilt für gespeicherte Feeds, Artikel-RPCs und den Sammlerbedarf.
-- Gespeicherte Filter und Watchlists werden durch einen Tarifwechsel nicht gelöscht.
create or replace view public.sniper_needed_feed_sources with (security_invoker = true) as
select source.key,count(*)::integer as feed_count
from public.sniper_watchlists feed
cross join lateral unnest(
  public.sniper_watchlist_source_keys(feed.catalog_id,feed.audience,feed.brand_id)
) as source(key)
where feed.is_active
  and public.sniper_user_workspace_access_status(feed.workspace_id,feed.user_id) = 'allowed'
group by source.key;
revoke all on public.sniper_needed_feed_sources from public,anon,authenticated,service_role;
grant select on public.sniper_needed_feed_sources to service_role;

create or replace function public.sniper_can_access_feed_topic(p_topic text)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare v_workspace_id uuid;
begin
  if cardinality(string_to_array(p_topic,':')) <> 3 or split_part(p_topic,':',1) <> 'workspace'
    or split_part(p_topic,':',3) <> 'sniper_feed' then return false; end if;
  begin
    v_workspace_id := split_part(p_topic,':',2)::uuid;
  exception when invalid_text_representation then return false;
  end;
  return p_topic = 'workspace:' || v_workspace_id::text || ':sniper_feed'
    and public.sniper_can_access_workspace(v_workspace_id);
end;
$$;
revoke all on function public.sniper_can_access_feed_topic(text) from public,anon,authenticated;
grant execute on function public.sniper_can_access_feed_topic(text) to authenticated,service_role;

create or replace function public.sniper_notify_feed_updates(p_query_id uuid)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare v_key text; v_workspace_id uuid;
begin
  select query_key into v_key from public.sniper_queries where id = p_query_id;
  if v_key is null then return; end if;
  for v_workspace_id in
    select distinct feed.workspace_id from public.sniper_watchlists feed
    where feed.is_active
      and v_key = any(public.sniper_watchlist_source_keys(feed.catalog_id,feed.audience,feed.brand_id))
      and public.sniper_user_workspace_access_status(feed.workspace_id,feed.user_id) = 'allowed'
  loop
    perform realtime.send(jsonb_build_object('refresh',true),'feed_updated',
      'workspace:' || v_workspace_id::text || ':sniper_feed',true);
  end loop;
end;
$$;
revoke all on function public.sniper_notify_feed_updates(uuid) from public,anon,authenticated;
grant execute on function public.sniper_notify_feed_updates(uuid) to service_role;
