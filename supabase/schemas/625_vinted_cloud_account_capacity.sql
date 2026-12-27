-- Sofort nutzbare Cloud-Plätze im Arbeitsplatz, einschließlich laufender Reservierungen.
create or replace function public.vinted_cloud_account_capacity(p_workspace_id uuid)
returns table(used_slots integer,free_slots integer) language plpgsql stable security definer set search_path='' as $$
 declare b public.cloud_beta_subscriptions;
         capacity integer:=public.marketplace_cloud_ip_capacity((select auth.uid()));
 begin
   if not public.marketplace_can_manage(p_workspace_id) then raise insufficient_privilege; end if;
   select * into b from public.cloud_beta_subscriptions s where s.account_id=(select auth.uid()) and public.account_beta_has_access(s)
     and public.account_beta_owns_workspace(s.account_id,p_workspace_id);
   if found then used_slots:=public.account_beta_used(b.id); free_slots:=greatest(0,b.seats+public.account_cloud_addon_seats(b)-used_slots);
   else
     select count(*)::integer into used_slots from public.marketplace_cloud_setups where workspace_id=p_workspace_id and state<>'cancelled';
     free_slots:=0;
     if public.marketplace_can_manage_cloud(p_workspace_id) then free_slots:=greatest(0,least(10-used_slots,
       (select a.ip_limit from public.marketplace_cloud_ip_allowances a where a.workspace_id=p_workspace_id)-used_slots,
       case when public.cloud_beta_is_paid(p_workspace_id) then 1-used_slots else
         capacity*public.account_beta_free_inventory() + (select coalesce(sum(greatest(0,capacity-public.marketplace_cloud_ip_load(ip.id,ip.slot_owner_id))),0)::integer
           from public.marketplace_cloud_ips ip where ip.slot_owner_id=(select auth.uid())
             and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE'
             and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>now()
             and not exists(select from public.marketplace_cloud_ip_purchases p where p.state='ordered' and p.provider_order_id=ip.order_reference))
       end)); end if;
   end if;
   return next;
 end;
$$;
revoke all on function public.vinted_cloud_account_capacity(uuid) from public, anon, authenticated, service_role;
grant execute on function public.vinted_cloud_account_capacity(uuid) to authenticated;
