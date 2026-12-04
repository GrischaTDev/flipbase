-- Zweck: Vinted-Geldbeutel (verfügbares Guthaben, ausstehender Betrag) je verbundenem Konto speichern.
-- Neu: Tabelle public.marketplace_wallet_balances, Funktion public.marketplace_save_vinted_wallet_balance.
-- Rein additiv; keine bestehenden Tabellen oder Daten werden verändert.
-- Vinted-Geldbeutel je verbundenem Konto: verfügbares Guthaben und ausstehender Betrag.
-- Nur Beträge, Währung und Bankkontohinweis; keine Buchungen, Referenzen oder Bankdaten.
-- Schreiben ausschließlich über den Worker (Service-Rolle); Lesen wie alle Marktplatzdaten.
create table public.marketplace_wallet_balances (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  external_account_id text not null check (external_account_id ~ '^[1-9][0-9]{0,31}$'),
  available_cents bigint not null check (available_cents between 0 and 100000000000),
  pending_cents bigint not null check (pending_cents between 0 and 100000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  has_bank_account boolean not null,
  observed_at timestamptz not null,
  updated_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, connection_id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade
);
comment on table public.marketplace_wallet_balances is 'Letzter gelesener Vinted-Geldbeutelstand je Konto; ein älterer Abruf überschreibt nie einen neueren.';
alter table public.marketplace_wallet_balances enable row level security;
revoke all on public.marketplace_wallet_balances from public, anon, authenticated;
grant select on public.marketplace_wallet_balances to authenticated;
grant all on public.marketplace_wallet_balances to service_role;
revoke all on sequence public.marketplace_wallet_balances_id_seq from public, anon, authenticated;
grant usage, select on sequence public.marketplace_wallet_balances_id_seq to service_role;
-- Nur der Stand des aktuell gebundenen Vinted-Kontos ist sichtbar.
create policy "Administrators read wallet balances" on public.marketplace_wallet_balances for select to authenticated using (
  public.marketplace_can_manage(workspace_id) and exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id = marketplace_wallet_balances.workspace_id
      and c.id = marketplace_wallet_balances.connection_id
      and c.marketplace = 'vinted'
      and c.external_account_id = marketplace_wallet_balances.external_account_id
  )
);
create policy "Worker reads wallet balances" on public.marketplace_wallet_balances for select to service_role using (true);
create policy "Worker inserts wallet balances" on public.marketplace_wallet_balances for insert to service_role with check (true);
create policy "Worker updates wallet balances" on public.marketplace_wallet_balances for update to service_role using (true) with check (true);
create policy "Worker deletes wallet balances" on public.marketplace_wallet_balances for delete to service_role using (true);
create trigger "01_protect_workspace_access" before insert or update or delete on public.marketplace_wallet_balances for each row execute function public.protect_expired_workspace_business();

create or replace function public.marketplace_save_vinted_wallet_balance(
  p_workspace_id uuid, p_connection_id uuid, p_external_account_id text, p_observed_at timestamptz,
  p_available_cents bigint, p_pending_cents bigint, p_currency text, p_has_bank_account boolean
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.marketplace_connections c where c.workspace_id = p_workspace_id
    and c.id = p_connection_id and c.external_account_id = p_external_account_id
    and c.marketplace = 'vinted' and c.status = 'connected' for share;
  if not found then raise exception 'Vinted account binding changed'; end if;
  if p_observed_at is null or p_observed_at > clock_timestamp() + interval '5 minutes'
    or p_available_cents is null or p_pending_cents is null or p_currency is null or p_has_bank_account is null
  then raise exception 'Invalid wallet balance'; end if;
  insert into public.marketplace_wallet_balances(workspace_id, connection_id, external_account_id, available_cents,
    pending_cents, currency, has_bank_account, observed_at)
  values (p_workspace_id, p_connection_id, p_external_account_id, p_available_cents,
    p_pending_cents, p_currency, p_has_bank_account, p_observed_at)
  on conflict (workspace_id, connection_id) do update set external_account_id = excluded.external_account_id,
    available_cents = excluded.available_cents, pending_cents = excluded.pending_cents, currency = excluded.currency,
    has_bank_account = excluded.has_bank_account, observed_at = excluded.observed_at, updated_at = clock_timestamp()
  -- Ein neu gebundenes Konto ersetzt den alten Stand immer; sonst nur ein neuerer Abruf.
  where marketplace_wallet_balances.external_account_id <> excluded.external_account_id
    or marketplace_wallet_balances.observed_at <= excluded.observed_at;
end;
$$;
revoke all on function public.marketplace_save_vinted_wallet_balance(uuid,uuid,text,timestamptz,bigint,bigint,text,boolean) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_wallet_balance(uuid,uuid,text,timestamptz,bigint,bigint,text,boolean) to service_role;
