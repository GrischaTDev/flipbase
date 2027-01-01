-- Telefonnummern bestehender und neuer Vinted-Konten verschlüsselt ablegen.

-- Der Schlüssel wird nur bei der Einrichtung erzeugt. Ein fehlender Schlüssel muss später auffallen.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'flipbase_vinted_account_phone_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'flipbase_vinted_account_phone_key');
  end if;
end;
$$;

create or replace function public.vinted_account_phone_key()
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  v_key text;
begin
  select decrypted_secret into strict v_key from vault.decrypted_secrets
    where name = 'flipbase_vinted_account_phone_key' and length(decrypted_secret) = 64;
  return v_key;
end;
$$;
revoke all on function public.vinted_account_phone_key() from public, anon, authenticated, service_role;

-- Die Tabelle behält IDs, Zuordnungen und Löschregeln. Die Typänderung schreibt alle Nummern
-- unter exklusiver Sperre verschlüsselt neu. Jeder Fehler bricht die gesamte Umstellung ab.
alter table public.vinted_account_phones rename to vinted_account_phone_entries;
alter sequence public.vinted_account_phones_id_seq rename to vinted_account_phone_entries_id_seq;
alter table public.vinted_account_phone_entries
  rename constraint vinted_account_phones_pkey to vinted_account_phone_entries_pkey;
alter table public.vinted_account_phone_entries
  rename constraint vinted_account_phones_connection_id_user_id_key to vinted_account_phone_entries_connection_id_user_id_key;
alter table public.vinted_account_phone_entries
  rename constraint vinted_account_phones_workspace_id_connection_id_fkey to vinted_account_phone_entries_workspace_id_connection_id_fkey;
alter table public.vinted_account_phone_entries
  rename constraint vinted_account_phones_workspace_id_user_id_fkey to vinted_account_phone_entries_workspace_id_user_id_fkey;

-- Die Prüfung des Klartextformats erfolgt vor dem Verschlüsseln im Schreibtrigger.
alter table public.vinted_account_phone_entries drop constraint vinted_account_phones_phone_number_check;
alter table public.vinted_account_phone_entries alter column phone_number type bytea
  using extensions.pgp_sym_encrypt(phone_number, public.vinted_account_phone_key(), 'cipher-algo=aes256');
alter table public.vinted_account_phone_entries rename column phone_number to encrypted_phone_number;
comment on table public.vinted_account_phone_entries is 'Verschlüsselte Telefonnummer des Inhabers zur Zuordnung eines Vinted-Kontos in Flipbase.';
revoke all on public.vinted_account_phone_entries from public, anon, authenticated;
grant select (id, workspace_id, connection_id, user_id), delete on public.vinted_account_phone_entries to authenticated;
grant all on public.vinted_account_phone_entries to service_role;
revoke all on sequence public.vinted_account_phone_entries_id_seq from public, anon, authenticated;
grant usage on sequence public.vinted_account_phone_entries_id_seq to service_role;

-- Schreiben ist ausschließlich über den Trigger der Ansicht möglich.
drop policy "Eigene Vinted-Telefonnummer hinzufügen" on public.vinted_account_phone_entries;
drop policy "Eigene Vinted-Telefonnummer ändern" on public.vinted_account_phone_entries;

-- Nur der Inhaber darf die Nummer der angefragten Zeile entschlüsseln, auch beim direkten Funktionsaufruf.
create or replace function public.read_vinted_account_phone(p_id bigint)
returns text language sql stable security definer set search_path = '' as $$
  select extensions.pgp_sym_decrypt(p.encrypted_phone_number, public.vinted_account_phone_key())
  from public.vinted_account_phone_entries p
  where p.id = p_id and public.can_manage_vinted_account_phone(p.workspace_id, p.connection_id, p.user_id);
$$;
revoke all on function public.read_vinted_account_phone(bigint) from public, anon, authenticated, service_role;
grant execute on function public.read_vinted_account_phone(bigint) to authenticated;

-- Auch bereits geöffnete Flipbase-Versionen verwenden weiterhin dieselben Felder.
create view public.vinted_account_phones with (security_invoker = true) as
  select id, workspace_id, connection_id, user_id, public.read_vinted_account_phone(id) as phone_number
  from public.vinted_account_phone_entries;
alter view public.vinted_account_phones alter column user_id set default auth.uid();
revoke all on public.vinted_account_phones from public, anon, authenticated, service_role;
grant select, insert (workspace_id, connection_id, user_id, phone_number), update (phone_number), delete
  on public.vinted_account_phones to authenticated;

create or replace function public.write_vinted_account_phone()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_encrypted bytea;
begin
  if public.can_manage_vinted_account_phone(new.workspace_id, new.connection_id, new.user_id) is not true then
    raise exception 'Kein Zugriff auf die Telefonnummer.' using errcode = '42501';
  end if;
  if new.phone_number is null or new.phone_number !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Ungültige Telefonnummer.' using errcode = '23514';
  end if;
  v_encrypted := extensions.pgp_sym_encrypt(new.phone_number, public.vinted_account_phone_key(), 'cipher-algo=aes256');
  if tg_op = 'INSERT' then
    insert into public.vinted_account_phone_entries (workspace_id, connection_id, user_id, encrypted_phone_number)
    values (new.workspace_id, new.connection_id, new.user_id, v_encrypted)
    returning id into new.id;
  else
    update public.vinted_account_phone_entries set encrypted_phone_number = v_encrypted
    where id = old.id and user_id = new.user_id and connection_id = new.connection_id and workspace_id = new.workspace_id;
    if not found then return null; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.write_vinted_account_phone() from public, anon, authenticated, service_role;
create trigger write_vinted_account_phone instead of insert or update on public.vinted_account_phones
  for each row execute function public.write_vinted_account_phone();
