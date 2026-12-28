-- Gezielte Statusprüfung frisch veröffentlichter Inserate, die Vinted noch prüft.

-- Plant für ein frisch veröffentlichtes Inserat, das Vinted noch prüft, eine gezielte lesende Statusprüfung
-- genau dieses Eintrags. Beim Freigeben der Sitzung sofort nachsehen, danach höchstens zweimal nachfragen.
create or replace function public.marketplace_schedule_listing_state_read(p_entry_id uuid,p_requested_by uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries; v_connection public.marketplace_connections; v_profile text; v_attempts integer;
  v_payload jsonb; v_owner uuid;
begin
  select * into v_entry from public.marketplace_account_entries where id=p_entry_id and kind='publication';
  if not found or v_entry.body->>'publicationState' is distinct from 'processing' or v_entry.external_id !~ '^[1-9][0-9]{0,31}$' then return; end if;
  select * into v_connection from public.marketplace_connections where workspace_id=v_entry.workspace_id and id=v_entry.connection_id
    and marketplace='vinted' and execution_mode='cloud' and status='connected' and not account_banned;
  if not found or v_connection.external_account_id is null then return; end if;
  select provider_profile_id into v_profile from public.marketplace_browser_profiles where workspace_id=v_entry.workspace_id and connection_id=v_entry.connection_id;
  if v_profile is null then return; end if;
  if exists(select 1 from public.marketplace_account_actions where entry_id=v_entry.id and kind='listing_state_read' and state in ('queued','running')) then return; end if;
  select count(*) into v_attempts from public.marketplace_account_actions where entry_id=v_entry.id and kind='listing_state_read'
    and created_at>clock_timestamp()-interval '1 hour';
  if v_attempts>=3 then return; end if;
  -- Auftraggeber ist immer der Inhaber; p_requested_by bleibt nur für bestehende Aufrufer erhalten.
  v_owner:=public.marketplace_account_owner(v_entry.workspace_id);
  if v_owner is null then return; end if;
  v_payload:=jsonb_build_object('entryId',v_entry.id);
  insert into public.marketplace_account_actions(workspace_id,connection_id,requested_by,request_id,request_hash,kind,payload,external_account_id,provider_profile_id,
      entry_id,entry_kind,external_id,title,is_write,not_before)
    values(v_entry.workspace_id,v_entry.connection_id,v_owner,gen_random_uuid(),
      encode(pg_catalog.sha256(convert_to(jsonb_build_array('listing_state_read',v_payload)::text,'utf8')),'hex'),
      'listing_state_read',v_payload,v_connection.external_account_id,v_profile,v_entry.id,'publication',v_entry.external_id,left(v_entry.body->>'title',500),false,
      case v_attempts when 0 then null when 1 then clock_timestamp()+interval '5 seconds' else clock_timestamp()+interval '15 seconds' end);
end;
$$;
revoke all on function public.marketplace_schedule_listing_state_read(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_schedule_listing_state_read(uuid,uuid) to service_role;

-- Übernimmt nur einen belegten Aktivstatus in die Karte, solange sie noch denselben Prüfstand zeigt und kein
-- neuerer Abgleich sie überschrieben hat. Sonst folgt höchstens der nächste geplante Versuch.
create or replace function public.marketplace_apply_listing_state_read(p_action public.marketplace_account_actions,p_verified_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries;
begin
  if p_action.kind<>'listing_state_read' or p_action.entry_id is null then return; end if;
  if p_action.error_code in ('rate_limited','login_required','challenge_required') then return; end if;
  if p_action.state='succeeded' and p_action.result->>'publicationState'='active' and p_verified_at is not null then
    update public.marketplace_account_entries set body=body||jsonb_build_object('publicationState','active'),
        observed_at=greatest(observed_at,p_verified_at)
      where id=p_action.entry_id and workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and kind='publication'
        and external_id=p_action.external_id and body->>'publicationState'='processing' and observed_at<=p_verified_at
      returning * into v_entry;
    if found then
      perform public.marketplace_settle_published_listing_job(v_entry.workspace_id,v_entry.connection_id,v_entry.external_id);
      perform realtime.send(jsonb_build_object('workspaceId',v_entry.workspace_id,'connectionId',v_entry.connection_id,'externalId',v_entry.external_id),
        'listing_entry_confirmed','workspace:' || v_entry.workspace_id::text || ':marketplace_account:' || v_entry.connection_id::text,true);
    end if;
    return;
  end if;
  if p_action.state in ('succeeded','failed') then perform public.marketplace_schedule_listing_state_read(p_action.entry_id,p_action.requested_by); end if;
end;
$$;
revoke all on function public.marketplace_apply_listing_state_read(public.marketplace_account_actions,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_apply_listing_state_read(public.marketplace_account_actions,timestamptz) to service_role;
