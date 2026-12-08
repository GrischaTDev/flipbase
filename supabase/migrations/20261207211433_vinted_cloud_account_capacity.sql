-- Freie und belegte Vinted-Cloud-Plätze des berechtigten Arbeitsplatzes lesen.
create function public.vinted_cloud_account_capacity (
  p_workspace_id uuid
)
  returns table (
    used_slots integer,
    free_slots integer
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  if not public.marketplace_can_manage(p_workspace_id) then
    raise insufficient_privilege;
  end if;
  select count(*)::integer into used_slots from public.marketplace_cloud_setups s
    where s.workspace_id = p_workspace_id and s.state <> 'cancelled';
  free_slots := 0;
  if public.marketplace_can_manage_cloud(p_workspace_id) then
    select greatest(0, least(
      10 - used_slots,
      (select a.ip_limit from public.marketplace_cloud_ip_allowances a where a.workspace_id = p_workspace_id) - used_slots,
      case when public.cloud_beta_is_paid(p_workspace_id) then 1 - used_slots end,
      (select count(*)::integer from public.marketplace_cloud_ips ip
        where ip.enabled and ip.country_code = 'DE' and ip.is_dedicated_isp
          and ip.verified_at is not null and ip.retired_after_ban_at is null and ip.expires_at > now()
          and not exists (select 1 from public.marketplace_cloud_setups s where s.cloud_ip_id = ip.id and s.state <> 'cancelled')
          and not exists (select 1 from public.marketplace_cloud_ip_purchases p where p.provider_order_id = ip.order_reference and p.state = 'ordered'))
    )) into free_slots;
  end if;
  return next;
end;
$function$;

revoke all on function public.vinted_cloud_account_capacity(uuid) from public, anon, authenticated, service_role;
grant execute on function public.vinted_cloud_account_capacity(uuid) to authenticated;
