-- Inserate gesperrter Vinted-Konten, die über „Neu einstellen“ in einem anderen Konto
-- erneut veröffentlicht wurden. Die Lesekopie bleibt erhalten; sie wird nur ausgeblendet.
create table public.marketplace_reposted_account_entries (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  entry_id uuid not null,
  reposted_at timestamptz not null default now(),
  unique (workspace_id, connection_id, entry_id),
  foreign key (workspace_id, connection_id, entry_id)
    references public.marketplace_account_entries(workspace_id, connection_id, id) on delete cascade
);
comment on table public.marketplace_reposted_account_entries is 'Als „Neu eingestellt“ markierte Inserate gesperrter Vinted-Konten. Sie werden im Kleiderschrank ausgeblendet; die Lesekopie selbst bleibt unverändert.';
alter table public.marketplace_reposted_account_entries enable row level security;
revoke all on public.marketplace_reposted_account_entries from public, anon, authenticated;
grant select on public.marketplace_reposted_account_entries to authenticated;
grant all on public.marketplace_reposted_account_entries to service_role;

create policy "Administrators read reposted marketplace entries" on public.marketplace_reposted_account_entries
for select to authenticated using (public.marketplace_can_manage(workspace_id));
