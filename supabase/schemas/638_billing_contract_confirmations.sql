-- Beleg für die angenommene Fassung und wiederholbare Bestätigung nach Zahlung.
create table public.billing_contract_confirmations (
  id bigint generated always as identity primary key,
  reference text not null unique check (char_length(reference) between 1 and 512),
  account_id uuid not null,
  email text not null check (char_length(email) between 3 and 254),
  legal_version text not null check (char_length(legal_version) between 1 and 100),
  accepted_at timestamptz not null default now(),
  immediate_start boolean not null,
  contract_text text not null check (char_length(contract_text) > 0),
  confirmed_at timestamptz,
  sent_at timestamptz,
  next_mail_attempt_at timestamptz not null default now()
);
comment on table public.billing_contract_confirmations is 'Vertragsstand bei Buchung, Sofortstart und Versand der Bestätigung. Zugriff nur über den Abrechnungsdienst.';
alter table public.billing_contract_confirmations enable row level security;
revoke all on table public.billing_contract_confirmations from public, anon, authenticated, service_role;
revoke all on sequence public.billing_contract_confirmations_id_seq from public, anon, authenticated, service_role;
grant select, insert, update on table public.billing_contract_confirmations to service_role;
grant usage on sequence public.billing_contract_confirmations_id_seq to service_role;

create index billing_contract_confirmations_pending_mail
  on public.billing_contract_confirmations (next_mail_attempt_at)
  where confirmed_at is not null and sent_at is null;
create index billing_contract_confirmations_account on public.billing_contract_confirmations (account_id);
create policy "Deny anon select" on public.billing_contract_confirmations for select to anon using (false);
create policy "Deny authenticated select" on public.billing_contract_confirmations for select to authenticated using (false);
create policy "Deny anon insert" on public.billing_contract_confirmations for insert to anon with check (false);
create policy "Deny authenticated insert" on public.billing_contract_confirmations for insert to authenticated with check (false);
create policy "Deny anon update" on public.billing_contract_confirmations for update to anon using (false) with check (false);
create policy "Deny authenticated update" on public.billing_contract_confirmations for update to authenticated using (false) with check (false);
create policy "Deny anon delete" on public.billing_contract_confirmations for delete to anon using (false);
create policy "Deny authenticated delete" on public.billing_contract_confirmations for delete to authenticated using (false);
