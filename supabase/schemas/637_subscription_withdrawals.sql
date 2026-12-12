-- Öffentliche Widerrufserklärungen mit Eingangs- und Versandnachweis.
create table public.subscription_withdrawals (
  id bigint generated always as identity primary key,
  request_id uuid not null unique,
  email text not null check (char_length(email) between 3 and 254),
  full_name text not null check (char_length(full_name) between 1 and 200),
  contract_details text not null default '' check (char_length(contract_details) <= 300),
  received_at timestamptz not null default now(),
  receipt_sent_at timestamptz,
  operator_notified_at timestamptz,
  next_mail_attempt_at timestamptz not null default now()
);

comment on table public.subscription_withdrawals is 'Öffentliche Widerrufserklärungen für Flipbase-Abos mit serverseitigem Eingangs- und Versandnachweis.';

alter table public.subscription_withdrawals enable row level security;
revoke all on table public.subscription_withdrawals from public, anon, authenticated, service_role;
revoke all on sequence public.subscription_withdrawals_id_seq from public, anon, authenticated, service_role;
grant select, insert, update on table public.subscription_withdrawals to service_role;
grant usage on sequence public.subscription_withdrawals_id_seq to service_role;

create index subscription_withdrawals_pending_mail
  on public.subscription_withdrawals (next_mail_attempt_at)
  where receipt_sent_at is null or operator_notified_at is null;
create policy "Deny anon select" on public.subscription_withdrawals for select to anon using (false);
create policy "Deny authenticated select" on public.subscription_withdrawals for select to authenticated using (false);
create policy "Deny anon insert" on public.subscription_withdrawals for insert to anon with check (false);
create policy "Deny authenticated insert" on public.subscription_withdrawals for insert to authenticated with check (false);
create policy "Deny anon update" on public.subscription_withdrawals for update to anon using (false) with check (false);
create policy "Deny authenticated update" on public.subscription_withdrawals for update to authenticated using (false) with check (false);
create policy "Deny anon delete" on public.subscription_withdrawals for delete to anon using (false);
create policy "Deny authenticated delete" on public.subscription_withdrawals for delete to authenticated using (false);
