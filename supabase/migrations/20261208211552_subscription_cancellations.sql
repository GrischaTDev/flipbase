-- Speichert öffentliche Kündigungserklärungen und den Versand ihrer Bestätigungen.

create table public.subscription_cancellations (
  id                   bigint                   generated always as identity not null,
  request_id           uuid                     not null,
  email                text                     not null,
  kind                 text                     not null,
  contract_details     text                     default ''::text not null,
  reason               text                     default ''::text not null,
  requested_end        date,
  received_at          timestamp with time zone default now() not null,
  receipt_sent_at      timestamp with time zone,
  operator_notified_at timestamp with time zone,
  next_mail_attempt_at timestamp with time zone default now() not null
);

comment on table public.subscription_cancellations is 'Öffentliche Kündigungserklärungen für Flipbase-Abos mit serverseitigem Eingangs- und Versandnachweis.';

alter table public.subscription_cancellations
  enable row level security;

alter table public.subscription_cancellations
  add constraint subscription_cancellations_contract_details_check check (char_length(contract_details) <= 300);

alter table public.subscription_cancellations
  add constraint subscription_cancellations_email_check check (char_length(email) >= 3 and char_length(email) <= 254);

alter table public.subscription_cancellations
  add constraint subscription_cancellations_kind_check check (kind = any (array['ordinary'::text, 'extraordinary'::text]));

alter table public.subscription_cancellations
  add constraint subscription_cancellations_pkey primary key (id);

alter table public.subscription_cancellations
  add constraint subscription_cancellations_reason_check check (char_length(reason) <= 500);

alter table public.subscription_cancellations
  add constraint subscription_cancellations_request_id_key unique (request_id);

revoke all on table public.subscription_cancellations from public, anon, authenticated, service_role;
grant select, insert, update on table public.subscription_cancellations to service_role;
grant usage on sequence public.subscription_cancellations_id_seq to service_role;

create index subscription_cancellations_pending_mail on public.subscription_cancellations (next_mail_attempt_at)
  where receipt_sent_at is null or operator_notified_at is null;
