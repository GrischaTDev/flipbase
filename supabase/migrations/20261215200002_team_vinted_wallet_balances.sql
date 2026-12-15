-- Vinted-Guthaben und ausstehende Beträge aus marketplace_wallet_balances für freigegebene Konten lesen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

set check_function_bodies = false;

create function public.marketplace_read_wallet_balances (
  p_workspace_ids  uuid[],
  p_connection_ids uuid[]
)
  returns table (
    connection_id   uuid,
    available_cents bigint,
    pending_cents   bigint,
    currency        text,
    payout_allowed  boolean,
    observed_at     timestamp with time zone
  )
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  select b.connection_id, b.available_cents, b.pending_cents, b.currency,
    public.marketplace_can_manage(b.workspace_id) and b.has_bank_account,
    b.observed_at
  from public.marketplace_wallet_balances b
  join public.marketplace_connections c on c.workspace_id = b.workspace_id
    and c.id = b.connection_id and c.external_account_id = b.external_account_id
  where c.marketplace = 'vinted'
    and b.workspace_id = any(p_workspace_ids) and b.connection_id = any(p_connection_ids)
    and public.team_can_sell(b.workspace_id);
$function$;

revoke all on function public.marketplace_read_wallet_balances(uuid[],uuid[]) from public, anon, authenticated;
grant execute on function public.marketplace_read_wallet_balances(uuid[],uuid[]) to authenticated;
