-- Öffentliche Kündigungserklärungen und Versandstand der beiden Bestätigungen.
create table public.subscription_cancellations (
  id bigint generated always as identity primary key,
  request_id uuid not null unique,
  email text not null check (char_length(email) between 3 and 254),
  full_name text check (char_length(full_name) between 1 and 200),
  kind text not null check (kind in ('ordinary', 'extraordinary')),
  contract_details text not null default '' check (char_length(contract_details) <= 300),
  reason text not null default '' check (char_length(reason) <= 500),
  requested_end date,
  received_at timestamptz not null default now(),
  receipt_sent_at timestamptz,
  operator_notified_at timestamptz,
  next_mail_attempt_at timestamptz not null default now()
);

comment on table public.subscription_cancellations is 'Öffentliche Kündigungserklärungen für Flipbase-Abos mit serverseitigem Eingangs- und Versandnachweis.';

alter table public.subscription_cancellations enable row level security;
revoke all on table public.subscription_cancellations from public, anon, authenticated, service_role;
grant select, insert, update on table public.subscription_cancellations to service_role;
grant usage on sequence public.subscription_cancellations_id_seq to service_role;

create index subscription_cancellations_pending_mail
  on public.subscription_cancellations (next_mail_attempt_at)
  where receipt_sent_at is null or operator_notified_at is null;
