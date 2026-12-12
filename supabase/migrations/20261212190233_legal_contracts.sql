-- Widerrufe und Bestellnachweise speichern, Kündigungen um den Namen ergänzen.
-- migration unit 1: schema_changes
-- transaction mode: transactional
-- boundary reason: default

create table public.billing_contract_confirmations (
  id                   bigint                   generated always as identity not null,
  reference            text                     not null,
  account_id           uuid                     not null,
  email                text                     not null,
  legal_version        text                     not null,
  accepted_at          timestamp with time zone default now() not null,
  immediate_start      boolean                  not null,
  contract_text        text                     not null,
  confirmed_at         timestamp with time zone,
  sent_at              timestamp with time zone,
  next_mail_attempt_at timestamp with time zone default now() not null
);

comment on table public.billing_contract_confirmations is 'Vertragsstand bei Buchung, Sofortstart und Versand der Bestätigung. Zugriff nur über den Abrechnungsdienst.';

alter table public.billing_contract_confirmations
  enable row level security;

alter table public.billing_contract_confirmations
  add constraint billing_contract_confirmations_contract_text_check check (char_length(contract_text) > 0);

alter table public.billing_contract_confirmations
  add constraint billing_contract_confirmations_email_check check (char_length(email) >= 3 and char_length(email) <= 254);

alter table public.billing_contract_confirmations
  add constraint billing_contract_confirmations_legal_version_check check (char_length(legal_version) >= 1 and char_length(legal_version) <= 100);

alter table public.billing_contract_confirmations
  add constraint billing_contract_confirmations_pkey primary key (id);

alter table public.billing_contract_confirmations
  add constraint billing_contract_confirmations_reference_check check (char_length(reference) >= 1 and char_length(reference) <= 512);

alter table public.billing_contract_confirmations
  add constraint billing_contract_confirmations_reference_key unique (reference);

revoke all on table public.billing_contract_confirmations from public, anon, authenticated, service_role;
revoke all on sequence public.billing_contract_confirmations_id_seq from public, anon, authenticated, service_role;
grant select, insert, update on table public.billing_contract_confirmations to service_role;
grant usage on sequence public.billing_contract_confirmations_id_seq to service_role;

create index billing_contract_confirmations_pending_mail on public.billing_contract_confirmations (next_mail_attempt_at)
  where confirmed_at is not null and sent_at is null;

create index billing_contract_confirmations_account on public.billing_contract_confirmations (account_id);

create policy "Deny anon delete" on public.billing_contract_confirmations
  for delete
  to anon
  using (false);

create policy "Deny anon insert" on public.billing_contract_confirmations
  for insert
  to anon
  with check (false);

create policy "Deny anon select" on public.billing_contract_confirmations
  for select
  to anon
  using (false);

create policy "Deny anon update" on public.billing_contract_confirmations
  for update
  to anon
  using (false)
  with check (false);

create policy "Deny authenticated delete" on public.billing_contract_confirmations
  for delete
  to authenticated
  using (false);

create policy "Deny authenticated insert" on public.billing_contract_confirmations
  for insert
  to authenticated
  with check (false);

create policy "Deny authenticated select" on public.billing_contract_confirmations
  for select
  to authenticated
  using (false);

create policy "Deny authenticated update" on public.billing_contract_confirmations
  for update
  to authenticated
  using (false)
  with check (false);

alter table public.subscription_cancellations
  add column full_name text;

alter table public.subscription_cancellations
  add constraint subscription_cancellations_full_name_check check (char_length(full_name) >= 1 and char_length(full_name) <= 200);

create table public.subscription_withdrawals (
  id                   bigint                   generated always as identity not null,
  request_id           uuid                     not null,
  email                text                     not null,
  full_name            text                     not null,
  contract_details     text                     default ''::text not null,
  received_at          timestamp with time zone default now() not null,
  receipt_sent_at      timestamp with time zone,
  operator_notified_at timestamp with time zone,
  next_mail_attempt_at timestamp with time zone default now() not null
);

comment on table public.subscription_withdrawals is 'Öffentliche Widerrufserklärungen für Flipbase-Abos mit serverseitigem Eingangs- und Versandnachweis.';

alter table public.subscription_withdrawals
  enable row level security;

alter table public.subscription_withdrawals
  add constraint subscription_withdrawals_contract_details_check check (char_length(contract_details) <= 300);

alter table public.subscription_withdrawals
  add constraint subscription_withdrawals_email_check check (char_length(email) >= 3 and char_length(email) <= 254);

alter table public.subscription_withdrawals
  add constraint subscription_withdrawals_full_name_check check (char_length(full_name) >= 1 and char_length(full_name) <= 200);

alter table public.subscription_withdrawals
  add constraint subscription_withdrawals_pkey primary key (id);

alter table public.subscription_withdrawals
  add constraint subscription_withdrawals_request_id_key unique (request_id);

revoke all on table public.subscription_withdrawals from public, anon, authenticated, service_role;
revoke all on sequence public.subscription_withdrawals_id_seq from public, anon, authenticated, service_role;
grant select, insert, update on table public.subscription_withdrawals to service_role;
grant usage on sequence public.subscription_withdrawals_id_seq to service_role;

create index subscription_withdrawals_pending_mail on public.subscription_withdrawals (next_mail_attempt_at)
  where receipt_sent_at is null or operator_notified_at is null;

create policy "Deny anon delete" on public.subscription_withdrawals
  for delete
  to anon
  using (false);

create policy "Deny anon insert" on public.subscription_withdrawals
  for insert
  to anon
  with check (false);

create policy "Deny anon select" on public.subscription_withdrawals
  for select
  to anon
  using (false);

create policy "Deny anon update" on public.subscription_withdrawals
  for update
  to anon
  using (false)
  with check (false);

create policy "Deny authenticated delete" on public.subscription_withdrawals
  for delete
  to authenticated
  using (false);

create policy "Deny authenticated insert" on public.subscription_withdrawals
  for insert
  to authenticated
  with check (false);

create policy "Deny authenticated select" on public.subscription_withdrawals
  for select
  to authenticated
  using (false);

create policy "Deny authenticated update" on public.subscription_withdrawals
  for update
  to authenticated
  using (false)
  with check (false);
