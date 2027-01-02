-- vinted_account_phones speichert die manuelle Zuordnung getrennt vom geteilten Vinted-Profil.
create table public.vinted_account_phones (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  user_id uuid not null default auth.uid(),
  phone_number text not null check (phone_number ~ '^\+?[0-9]{7,15}$'),
  unique (connection_id, user_id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade,
  foreign key (workspace_id, user_id) references public.workspace_members(workspace_id, user_id) on delete cascade
);
comment on table public.vinted_account_phones is 'Private Telefonnummer des Inhabers zur Zuordnung eines Vinted-Kontos in Flipbase.';
create index vinted_account_phones_owner on public.vinted_account_phones (workspace_id, user_id);
alter table public.vinted_account_phones enable row level security;
revoke all on public.vinted_account_phones from public, anon, authenticated;
grant select, insert, delete, update (phone_number) on public.vinted_account_phones to authenticated;
grant all on public.vinted_account_phones to service_role;
revoke all on sequence public.vinted_account_phones_id_seq from public, anon, authenticated;
grant usage on sequence public.vinted_account_phones_id_seq to authenticated, service_role;

create or replace function public.can_manage_vinted_account_phone(p_workspace_id uuid, p_connection_id uuid, p_user_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_user_id = (select auth.uid()) and public.marketplace_can_manage(p_workspace_id)
    and exists (select 1 from public.workspace_members m
      where m.workspace_id = p_workspace_id and m.user_id = p_user_id and m.role = 'owner')
    and exists (select 1 from public.marketplace_connections c
      where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted');
$$;
revoke all on function public.can_manage_vinted_account_phone(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_manage_vinted_account_phone(uuid, uuid, uuid) to authenticated;

create policy "Eigene Vinted-Telefonnummern lesen" on public.vinted_account_phones for select to authenticated
  using (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id));
create policy "Eigene Vinted-Telefonnummer hinzufügen" on public.vinted_account_phones for insert to authenticated
  with check (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id));
create policy "Eigene Vinted-Telefonnummer ändern" on public.vinted_account_phones for update to authenticated
  using (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id))
  with check (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id));
create policy "Eigene Vinted-Telefonnummer löschen" on public.vinted_account_phones for delete to authenticated
  using (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id));
