-- Die gemeinsamen Einstellungen dürfen Kontenausnahmen speichern.
-- Die daraus gebildeten kontobezogenen Nachrichtenregeln behalten das alte Format.
create function public.marketplace_favorite_account_selection_valid(p_config jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_exclusions jsonb := p_config->'excludedConnectionIds';
begin
  if not public.marketplace_favorite_message_config_valid(p_config - 'excludedConnectionIds') then
    return false;
  end if;
  if v_exclusions is null then return true; end if;
  if jsonb_typeof(v_exclusions) is distinct from 'array' then return false; end if;
  return jsonb_array_length(v_exclusions) <= 100
    and not exists (
      select 1 from jsonb_array_elements(v_exclusions) element(value)
      where jsonb_typeof(element.value) <> 'string'
        or (element.value #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    )
    and (select count(distinct value) from jsonb_array_elements(v_exclusions)) = jsonb_array_length(v_exclusions);
end;
$$;
revoke all on function public.marketplace_favorite_account_selection_valid(jsonb) from public, anon, authenticated;

alter table public.marketplace_vinted_automation_settings
  drop constraint marketplace_vinted_automation_settings_check,
  add constraint marketplace_vinted_automation_settings_check check (
    case automation
      when 'favorite_messages' then public.marketplace_favorite_account_selection_valid(config)
      when 'negotiation' then public.marketplace_negotiation_config_valid(config)
      when 'automatic_messages' then public.marketplace_automatic_message_config_valid(config)
      else false
    end
  );
