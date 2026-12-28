-- Geöffnete Browserfenster: Einrichtung und Anmeldung melden sich regelmäßig als anwesend.

alter table public.marketplace_cloud_setups
  add column browser_dialog_id uuid,
  add column browser_presence_expires_at timestamptz;
alter table public.marketplace_connections
  add column browser_dialog_id uuid,
  add column browser_dialog_user_id uuid references auth.users(id) on delete set null,
  add column browser_presence_expires_at timestamptz;
create index marketplace_connections_browser_dialog_user on public.marketplace_connections(browser_dialog_user_id);

create or replace function public.marketplace_cloud_setup_presence(p_workspace_id uuid,p_setup_id uuid,p_dialog_id uuid,p_connected boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_setup public.marketplace_cloud_setups; v_expiry timestamptz;
begin
  if p_dialog_id is null or p_connected is null or not public.marketplace_can_manage_cloud(p_workspace_id) then raise exception 'Einrichtungszugriff verweigert' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731,1);
  select * into v_setup from public.marketplace_cloud_setups where public_id=p_setup_id and workspace_id=p_workspace_id and requested_by=(select auth.uid()) for update;
  if not found or v_setup.state not in ('reserved','login','verified') then raise exception 'Einrichtung nicht verfügbar' using errcode='22023'; end if;
  if p_connected then
    if v_setup.browser_presence_expires_at>clock_timestamp() and v_setup.browser_dialog_id is distinct from p_dialog_id then raise exception 'Einrichtung ist bereits geöffnet' using errcode='55P03'; end if;
    v_expiry:=clock_timestamp()+interval '30 seconds';
    update public.marketplace_cloud_setups set browser_dialog_id=p_dialog_id,browser_presence_expires_at=v_expiry where id=v_setup.id;
  elsif v_setup.browser_dialog_id=p_dialog_id then
    update public.marketplace_cloud_setups set browser_dialog_id=null,browser_presence_expires_at=null where id=v_setup.id;
    update public.marketplace_account_actions set state='cancelled',error_code='dialog_closed',finished_at=clock_timestamp()
      where kind='cloud_setup_open' and payload->>'setupId'=p_setup_id::text and payload->>'dialogId'=p_dialog_id::text and state='queued';
  end if;
  select * into v_setup from public.marketplace_cloud_setups where id=v_setup.id;
  return public.marketplace_cloud_setup_public(v_setup);
end;
$$;
revoke all on function public.marketplace_cloud_setup_presence(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_cloud_setup_presence(uuid,uuid,uuid,boolean) to authenticated,service_role;

create or replace function public.marketplace_browser_dialog_presence(p_workspace_id uuid,p_connection_id uuid,p_dialog_id uuid,p_connected boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_connection public.marketplace_connections; v_expiry timestamptz;
begin
  if p_dialog_id is null or p_connected is null or not public.marketplace_can_manage_cloud(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731,1);
  select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' and execution_mode='cloud' for update;
  if not found then raise exception 'Cloudkonto ist nicht verfügbar' using errcode='22023'; end if;
  if p_connected then
    if v_connection.browser_presence_expires_at>clock_timestamp() and (v_connection.browser_dialog_id is distinct from p_dialog_id or v_connection.browser_dialog_user_id is distinct from (select auth.uid())) then
      raise exception 'Anmeldung ist bereits geöffnet' using errcode='55P03';
    end if;
    v_expiry:=clock_timestamp()+interval '30 seconds';
    update public.marketplace_connections set browser_dialog_id=p_dialog_id,browser_dialog_user_id=(select auth.uid()),browser_presence_expires_at=v_expiry where id=v_connection.id;
  elsif v_connection.browser_dialog_id=p_dialog_id and v_connection.browser_dialog_user_id=(select auth.uid()) then
    update public.marketplace_connections set browser_dialog_id=null,browser_dialog_user_id=null,browser_presence_expires_at=null where id=v_connection.id;
    update public.marketplace_account_actions set state='cancelled',error_code='dialog_closed',finished_at=clock_timestamp()
      where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='cloud_session_open' and payload->>'dialogId'=p_dialog_id::text and state='queued';
  end if;
  return jsonb_build_object('connected',p_connected,'expiresAt',v_expiry);
end;
$$;
revoke all on function public.marketplace_browser_dialog_presence(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_browser_dialog_presence(uuid,uuid,uuid,boolean) to authenticated,service_role;
