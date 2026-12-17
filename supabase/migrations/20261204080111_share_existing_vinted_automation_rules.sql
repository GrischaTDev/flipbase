-- Übernimmt frühere Favoriten-, Verhandlungs- und Kaufnachrichtenregeln einmal je
-- Arbeitsbereich. Bereits gemeinsam gespeicherte Regeln haben Vorrang. Die
-- bestehenden Versandfreigaben werden weiterhin für jedes Konto geprüft.
do $$
declare
  v_account record;
begin
  perform pg_advisory_xact_lock(91731, 1);
  for v_account in
    with favorites as (
      select distinct on (f.workspace_id) f.workspace_id, f.enabled, f.config
      from public.marketplace_favorite_message_settings f
      join public.marketplace_connections c on (c.workspace_id, c.id) = (f.workspace_id, f.connection_id)
        and c.external_account_id is not distinct from f.external_account_id
      order by f.workspace_id, f.enabled desc, f.activated_at desc nulls last, f.id desc
    ), legacy_negotiations as (
      select n.* from public.marketplace_negotiation_settings n
      join public.marketplace_connections c on (c.workspace_id, c.id) = (n.workspace_id, n.connection_id)
        and c.external_account_id is not distinct from n.external_account_id
    ), negotiations as (
      select distinct on (workspace_id) workspace_id, enabled, config
      from legacy_negotiations order by workspace_id, enabled desc, updated_at desc, connection_id
    ), purchases as (
      -- Die Kaufnachricht kann in einem anderen Konto als die Verhandlung aktiv sein.
      select distinct on (workspace_id) workspace_id, config
      from legacy_negotiations
      where (config->>'purchaseEnabled')::boolean
      order by workspace_id, updated_at desc, connection_id
    ), new_rules as (
      insert into public.marketplace_vinted_automation_settings (workspace_id, automation, enabled, config)
      select workspace_id, 'favorite_messages', enabled, config from favorites
      union all
      select n.workspace_id, 'negotiation', n.enabled, case when p.workspace_id is null then n.config
        else jsonb_set(jsonb_set(n.config, '{purchaseEnabled}', 'true'), '{messages,purchased}', p.config#>'{messages,purchased}') end
      from negotiations n left join purchases p using (workspace_id)
      on conflict (workspace_id, automation) do nothing
      returning workspace_id, automation
    )
    select c.workspace_id, c.id, r.automation
    from new_rules r join public.marketplace_connections c using (workspace_id)
    where c.marketplace = 'vinted'
    order by c.workspace_id, c.id, r.automation
  loop
    perform public.marketplace_apply_vinted_automation(v_account.workspace_id, v_account.id, v_account.automation);
  end loop;
end;
$$;
