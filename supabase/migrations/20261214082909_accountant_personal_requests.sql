-- Persönliche Support- und Datenschutzanfragen für Steuerberater zulassen.
-- Die Schreibsperre für Geschäftsdaten und alle Plattformrechte bleiben bestehen.
create or replace function public.guard_accountant_writes()
  returns void
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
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
end $function$;
