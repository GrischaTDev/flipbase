-- Steuerberater haben nur Lesezugriff. Statt jede Schreibregel einzeln zu ändern,
-- prüft PostgREST vor jeder Anfrage zentral: Lesende Anfragen laufen in einer
-- schreibgeschützten Transaktion und bleiben erlaubt; jede schreibende Anfrage
-- eines Steuerberaters wird abgelehnt. Datei-Uploads laufen nicht über PostgREST
-- und werden deshalb zusätzlich an storage.objects gesperrt.

create function public.current_user_is_accountant()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.workspace_members
    where user_id=(select auth.uid()) and role='accountant');
$$;
comment on function public.current_user_is_accountant() is
  'Ob der angemeldete Nutzer als Steuerberater (nur Lesezugriff) in einem Konto ist.';
revoke all on function public.current_user_is_accountant() from public,anon,authenticated;
grant execute on function public.current_user_is_accountant() to authenticated,service_role;

create function public.guard_accountant_writes()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('transaction_read_only', true) = 'on' then return; end if;
  -- Profil, Support und Datenschutz betreffen die eigene Person. Die RPCs prüfen
  -- Plattformrechte selbst. Die KI beschränkt Geschäftsdaten auf Lesezugriff.
  if current_setting('request.path', true) in ('/profiles','/rpc/ai_connection_grant',
    '/rpc/ai_connection_update','/rpc/ai_connection_revoke','/rpc/platform_report_app_error',
    '/rpc/community_request','/rpc/privacy_request') then
    return;
  end if;
  if public.current_user_is_accountant() then
    raise exception 'accountant_read_only' using errcode='42501',
      hint='Steuerberater haben nur Lesezugriff.';
  end if;
end $$;
comment on function public.guard_accountant_writes() is
  'PostgREST-Vorabprüfung: lehnt schreibende Anfragen von Steuerberatern ab.';
-- Läuft vor jeder Anfrage in der Rolle der Anfrage, daher für alle API-Rollen.
revoke all on function public.guard_accountant_writes() from public;
grant execute on function public.guard_accountant_writes() to anon,authenticated,service_role;

alter role authenticator set pgrst.db_pre_request = 'public.guard_accountant_writes';
notify pgrst, 'reload config';

create function public.block_accountant_storage_writes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.bucket_id, old.bucket_id) <> 'profile-avatars'
    and public.current_user_is_accountant() then
    raise exception 'accountant_read_only' using errcode='42501',
      hint='Steuerberater haben nur Lesezugriff.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.block_accountant_storage_writes() from public,anon,authenticated;

create trigger block_accountant_storage_writes
  before insert or update or delete on storage.objects
  for each row execute function public.block_accountant_storage_writes();
