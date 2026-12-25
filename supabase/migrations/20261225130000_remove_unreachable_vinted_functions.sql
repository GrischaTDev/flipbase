-- Zweck: Unerreichbare Altlasten der Vinted-Anbindung entfernen.
-- 1. Inserieren über die Browser-Erweiterung: Die Erweiterung holt solche Aufträge seit Langem nicht mehr ab.
--    Eine Freigabe für ein lokales Konto hätte nur Aufträge erzeugt, die nie ausgeführt werden. Sie wird jetzt
--    abgelehnt; Chat, Favoriten und Angebote der Erweiterung bleiben unverändert.
-- 2. Einzelne Funktionen ohne Aufrufer und die wirkungslose Tabelle vinted_shipping_settings.
-- 3. Simulierte Browser-Testsitzungen: Die Seite /marketplaces/vinted/session-test war nirgends verlinkt.
-- Betroffen: public.marketplace_listing_permissions (entfällt: local_grant_generation),
-- public.marketplace_listing_jobs (entfällt: claim_local_token_hash, claim_local_grant_generation),
-- public.vinted_shipping_settings und public.marketplace_browser_test_sessions (entfallen) und die unten genannten Funktionen.
-- Lesend in der Produktion geprüft am 25.12.2026: keine lokalen Aufträge oder Freigaben, vinted_shipping_settings und
-- marketplace_browser_test_sessions leer.
-- Die Vorbedingung bricht ab, statt unerwartete Bestandsdaten zu löschen.

set local lock_timeout='15s';
select pg_advisory_xact_lock(91731,1);

do $$
begin
  if exists(select 1 from public.marketplace_listing_permissions where execution_mode<>'cloud')
    or exists(select 1 from public.marketplace_listing_jobs where execution_mode<>'cloud')
    or exists(select 1 from public.vinted_shipping_settings)
    or exists(select 1 from public.marketplace_browser_test_sessions) then
    raise exception 'Unerwartete Altdaten: Bereinigung abgebrochen.' using errcode='55000';
  end if;
end;
$$;

create or replace function public.marketplace_listing_permission_valid(p_permission_id bigint,p_user_id uuid,p_version bigint default null)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_permission public.marketplace_listing_permissions; v_connection public.marketplace_connections;
begin
  select * into v_permission from public.marketplace_listing_permissions where id=p_permission_id and approved_by=p_user_id and revoked_at is null;
  if not found or (p_version is not null and v_permission.authorization_version<>p_version)
    or not public.marketplace_local_extension_user_valid(p_user_id)
    or not public.marketplace_workspace_authorization_valid(v_permission.workspace_id,p_user_id) then return false; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=v_permission.workspace_id and id=v_permission.connection_id
    and marketplace='vinted' and status='connected' and not account_banned and execution_mode='cloud' and external_account_id=v_permission.external_account_id;
  if not found then return false; end if;
  return public.marketplace_sync_authorization_valid(v_permission.workspace_id,p_user_id)
    and exists(select 1 from public.marketplace_browser_profiles where id=v_permission.browser_profile_id and workspace_id=v_permission.workspace_id
    and connection_id=v_permission.connection_id and provider_profile_id=v_permission.provider_profile_id)
    and public.marketplace_cloud_network_valid(v_permission.workspace_id,v_permission.connection_id);
end;
$$;

create or replace function public.marketplace_approve_listings(p_workspace_id uuid,p_connection_id uuid,p_expected_external_account_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_profile public.marketplace_browser_profiles; v_permission public.marketplace_listing_permissions;
begin
  perform pg_advisory_xact_lock(91731,1);
  perform public.marketplace_lock_listing_workspace(p_workspace_id);
  if not public.marketplace_local_extension_user_valid((select auth.uid())) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
  if not found or v_connection.status<>'connected' or p_expected_external_account_id is null or v_connection.external_account_id is distinct from p_expected_external_account_id then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  if v_connection.account_banned then raise exception 'Dieses Vinted-Konto ist bei Vinted gesperrt.' using errcode='42501'; end if;
  if v_connection.execution_mode<>'cloud' then raise exception 'Inserieren ist nur mit einer Cloud-Verbindung möglich.' using errcode='42501'; end if;
  if not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert.' using errcode='42501'; end if;
  select * into v_profile from public.marketplace_browser_profiles where workspace_id=p_workspace_id and connection_id=p_connection_id for share;
  if not found or not public.marketplace_cloud_network_valid(p_workspace_id,p_connection_id) then raise exception 'Cloud-Verbindung nicht verfügbar.' using errcode='42501'; end if;
  select * into v_permission from public.marketplace_listing_permissions where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if public.marketplace_listing_permission_valid(v_permission.id,(select auth.uid())) then return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id); end if;
  insert into public.marketplace_listing_permissions(workspace_id,connection_id,approved_by,external_account_id,execution_mode,browser_profile_id,provider_profile_id)
    values(p_workspace_id,p_connection_id,(select auth.uid()),p_expected_external_account_id,v_connection.execution_mode,v_profile.id,v_profile.provider_profile_id)
    on conflict (workspace_id,connection_id) do update set approved_by=excluded.approved_by,external_account_id=excluded.external_account_id,execution_mode=excluded.execution_mode,
      browser_profile_id=excluded.browser_profile_id,provider_profile_id=excluded.provider_profile_id,
      authorization_version=public.marketplace_listing_permissions.authorization_version+1,revoked_at=null,updated_at=clock_timestamp();
  return public.marketplace_read_listing_permission(p_workspace_id,p_connection_id);
end;
$$;

drop function public.marketplace_local_listing_finish(uuid,uuid,text,text,uuid,jsonb);
drop function public.marketplace_local_listing_begin(uuid,uuid,text,text,uuid);
drop function public.marketplace_local_listing_check(uuid,uuid,text,text,uuid);
drop function public.marketplace_local_listing_claim(uuid,uuid,text);
drop function public.marketplace_expire_local_listing_attempts(uuid,uuid);
drop function public.marketplace_local_listing_authorized(uuid,uuid,text);

-- Mit der Spalte entfällt auch die bisherige gemeinsame Prüfung für lokale und Cloud-Freigaben.
alter table public.marketplace_listing_permissions drop column local_grant_generation;
alter table public.marketplace_listing_permissions
  add constraint marketplace_listing_permissions_cloud_only check (execution_mode='cloud' and provider_profile_id is not null);
comment on table public.marketplace_listing_permissions is 'Ausdrückliche Inseratfreigabe für Nutzer, Kontoidentität und Cloud-Browserprofil; keine Ableitung aus Nachrichtenrechten.';
alter table public.marketplace_listing_jobs drop column claim_local_token_hash, drop column claim_local_grant_generation;

drop function public.marketplace_browser_session_revoke(uuid,uuid,uuid);
drop function public.vinted_photo_background_mask_usage(uuid);
drop function public.marketplace_refresh_connected_favorite_automations();
drop table public.vinted_shipping_settings;

drop trigger marketplace_revoke_browser_tests_on_pause on public.marketplace_connections;
drop function public.marketplace_revoke_browser_tests_on_pause();
drop function public.marketplace_test_session_action(uuid,uuid,uuid,text);
drop function public.marketplace_test_session_status(uuid,uuid,uuid);
drop function public.marketplace_test_session_start(uuid,uuid);
drop table public.marketplace_browser_test_sessions;
