-- Automatische Vinted-Nachrichten für Verkauf, Versand, Abschluss und Bewertung mit Zeitregeln und Abwesenheitsmodus.
create or replace function public.marketplace_automatic_message_local_datetime_valid(p_value text)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare v_parsed timestamp;
begin
  if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' then return false; end if;
  v_parsed:=to_timestamp(p_value,'YYYY-MM-DD"T"HH24:MI')::timestamp;
  return to_char(v_parsed,'YYYY-MM-DD"T"HH24:MI')=p_value
    and extract(year from v_parsed) between 2000 and 2100;
exception when others then return false;
end;
$$;
revoke all on function public.marketplace_automatic_message_local_datetime_valid(text) from public,anon;
grant execute on function public.marketplace_automatic_message_local_datetime_valid(text) to authenticated,service_role;

create or replace function public.marketplace_automatic_message_config_valid(p_config jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  v_absence jsonb;
  v_triggers jsonb;
  v_trigger_name text;
  v_trigger jsonb;
  v_step jsonb;
  v_rule jsonb;
  v_day jsonb;
  v_text jsonb;
  v_excl jsonb;
  v_absence_enabled boolean;
  v_absence_mode text;
begin
  if p_config is null or jsonb_typeof(p_config)<>'object'
    or not (p_config ?& array['timezone','absence','triggers'])
    or exists(select 1 from jsonb_object_keys(p_config) field where field<>all(array['timezone','absence','triggers','excludedConnectionIds']))
    or p_config->>'timezone'<>'Europe/Berlin' then return false; end if;

  if p_config ? 'excludedConnectionIds' then
    v_excl:=p_config->'excludedConnectionIds';
    if jsonb_typeof(v_excl)<>'array' or jsonb_array_length(v_excl)>100
      or exists(select 1 from jsonb_array_elements(v_excl) e(value)
        where jsonb_typeof(e.value)<>'string' or (e.value#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
      or (select count(distinct value) from jsonb_array_elements(v_excl))<>jsonb_array_length(v_excl)
    then return false; end if;
  end if;

  v_absence:=p_config->'absence';
  if jsonb_typeof(v_absence)<>'object' or (select count(*) from jsonb_object_keys(v_absence))<>5
    or not (v_absence ?& array['enabled','startsAt','endsAt','mode','templates'])
    or jsonb_typeof(v_absence->'enabled')<>'boolean'
    or jsonb_typeof(v_absence->'mode')<>'string'
    or v_absence->>'mode' not in ('message','pause','delay')
    or jsonb_typeof(v_absence->'templates')<>'array'
    or jsonb_array_length(v_absence->'templates')>10 then return false; end if;
  v_absence_enabled:=(v_absence->>'enabled')::boolean;
  v_absence_mode:=v_absence->>'mode';
  if v_absence->'startsAt'<>'null'::jsonb and (jsonb_typeof(v_absence->'startsAt')<>'string'
    or not public.marketplace_automatic_message_local_datetime_valid(v_absence->>'startsAt')) then return false; end if;
  if v_absence->'endsAt'<>'null'::jsonb and (jsonb_typeof(v_absence->'endsAt')<>'string'
    or not public.marketplace_automatic_message_local_datetime_valid(v_absence->>'endsAt')) then return false; end if;
  if v_absence->'startsAt'<>'null'::jsonb and v_absence->'endsAt'<>'null'::jsonb
    and v_absence->>'startsAt'>=v_absence->>'endsAt' then return false; end if;
  if v_absence_enabled and v_absence_mode='delay' and v_absence->'endsAt'='null'::jsonb then return false; end if;
  if v_absence_enabled and v_absence_mode='message' and jsonb_array_length(v_absence->'templates')<1 then return false; end if;
  for v_text in select value from jsonb_array_elements(v_absence->'templates') loop
    if jsonb_typeof(v_text)<>'string' or char_length(btrim(v_text#>>'{}')) not between 1 and 2000
      or (v_text#>>'{}') ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then return false; end if;
  end loop;

  v_triggers:=p_config->'triggers';
  if jsonb_typeof(v_triggers)<>'object' or (select count(*) from jsonb_object_keys(v_triggers))<>4 then return false; end if;
  foreach v_trigger_name in array array['sold','shipment_sent','order_completed','feedback_received'] loop
    v_trigger:=v_triggers->v_trigger_name;
    if v_trigger is null or jsonb_typeof(v_trigger)<>'object'
      or (select count(*) from jsonb_object_keys(v_trigger))<>3
      or not (v_trigger ?& array['enabled','steps','timeRules'])
      or jsonb_typeof(v_trigger->'enabled')<>'boolean'
      or jsonb_typeof(v_trigger->'steps')<>'array' or jsonb_array_length(v_trigger->'steps')>5
      or jsonb_typeof(v_trigger->'timeRules')<>'array' or jsonb_array_length(v_trigger->'timeRules')>20 then return false; end if;
    for v_step in select value from jsonb_array_elements(v_trigger->'steps') loop
      if jsonb_typeof(v_step)<>'object' or (select count(*) from jsonb_object_keys(v_step))<>2
        or not (v_step ?& array['delaySeconds','templates'])
        or jsonb_typeof(v_step->'delaySeconds')<>'number'
        or (v_step->>'delaySeconds')::numeric not between 0 and 604800
        or trunc((v_step->>'delaySeconds')::numeric)<>(v_step->>'delaySeconds')::numeric
        or jsonb_typeof(v_step->'templates')<>'array'
        or jsonb_array_length(v_step->'templates') not between 1 and 10 then return false; end if;
      for v_text in select value from jsonb_array_elements(v_step->'templates') loop
        if jsonb_typeof(v_text)<>'string' or char_length(btrim(v_text#>>'{}')) not between 1 and 2000
          or (v_text#>>'{}') ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then return false; end if;
      end loop;
    end loop;
    for v_rule in select value from jsonb_array_elements(v_trigger->'timeRules') loop
      if jsonb_typeof(v_rule)<>'object' or (select count(*) from jsonb_object_keys(v_rule))<>5
        or not (v_rule ?& array['name','days','startHour','endHour','templates'])
        or jsonb_typeof(v_rule->'name')<>'string' or char_length(btrim(v_rule->>'name')) not between 1 and 80
        or jsonb_typeof(v_rule->'days')<>'array' or jsonb_array_length(v_rule->'days')>7
        or (select count(distinct value) from jsonb_array_elements(v_rule->'days'))<>jsonb_array_length(v_rule->'days')
        or jsonb_typeof(v_rule->'templates')<>'array'
        or jsonb_array_length(v_rule->'templates') not between 1 and 10 then return false; end if;
      if (v_rule->'startHour'='null'::jsonb)<>(v_rule->'endHour'='null'::jsonb) then return false; end if;
      if v_rule->'startHour'<>'null'::jsonb and (
        jsonb_typeof(v_rule->'startHour')<>'number' or jsonb_typeof(v_rule->'endHour')<>'number'
        or (v_rule->>'startHour')::numeric not between 0 and 23 or (v_rule->>'endHour')::numeric not between 0 and 23
        or trunc((v_rule->>'startHour')::numeric)<>(v_rule->>'startHour')::numeric
        or trunc((v_rule->>'endHour')::numeric)<>(v_rule->>'endHour')::numeric
        or v_rule->>'startHour'=v_rule->>'endHour') then return false; end if;
      for v_day in select value from jsonb_array_elements(v_rule->'days') loop
        if jsonb_typeof(v_day)<>'number' or v_day::numeric not between 1 and 7 or trunc(v_day::numeric)<>v_day::numeric then return false; end if;
      end loop;
      for v_text in select value from jsonb_array_elements(v_rule->'templates') loop
        if jsonb_typeof(v_text)<>'string' or char_length(btrim(v_text#>>'{}')) not between 1 and 2000
          or (v_text#>>'{}') ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' then return false; end if;
      end loop;
    end loop;
  end loop;
  return true;
exception when others then return false;
end;
$$;
revoke all on function public.marketplace_automatic_message_config_valid(jsonb) from public,anon;
grant execute on function public.marketplace_automatic_message_config_valid(jsonb) to authenticated,service_role;

create or replace function public.marketplace_automatic_message_default_config()
returns jsonb language sql immutable security invoker set search_path='' as $$
  select '{"timezone":"Europe/Berlin","absence":{"enabled":false,"startsAt":null,"endsAt":null,"mode":"message","templates":[]},"triggers":{"sold":{"enabled":false,"steps":[],"timeRules":[]},"shipment_sent":{"enabled":false,"steps":[],"timeRules":[]},"order_completed":{"enabled":false,"steps":[],"timeRules":[]},"feedback_received":{"enabled":false,"steps":[],"timeRules":[]}}}'::jsonb;
$$;
revoke all on function public.marketplace_automatic_message_default_config() from public,anon;
grant execute on function public.marketplace_automatic_message_default_config() to authenticated,service_role;

create table public.marketplace_automatic_message_settings (
  workspace_id uuid not null,
  connection_id uuid not null,
  enabled boolean not null default false,
  config jsonb not null default public.marketplace_automatic_message_default_config() check(public.marketplace_automatic_message_config_valid(config)),
  version bigint not null default 1 check(version>0),
  activated_at timestamptz not null default clock_timestamp(),
  approved_by uuid not null references auth.users(id),
  execution_mode text not null check(execution_mode in ('local','cloud')),
  external_account_id text,
  grant_generation bigint,
  cloud_authorization_version bigint,
  updated_at timestamptz not null default now(),
  primary key(workspace_id,connection_id),
  foreign key(workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade
);
comment on table public.marketplace_automatic_message_settings is 'Kontogebundene aktive Regeln für automatische Vinted-Nachrichten; Zeiten gelten in Europe/Berlin.';
create index marketplace_automatic_message_settings_authorizer on public.marketplace_automatic_message_settings(approved_by);
alter table public.marketplace_automatic_message_settings enable row level security;
revoke all on public.marketplace_automatic_message_settings from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.marketplace_automatic_message_settings to service_role;
create policy "Worker reads automatic message settings" on public.marketplace_automatic_message_settings for select to service_role using(true);
create policy "Worker inserts automatic message settings" on public.marketplace_automatic_message_settings for insert to service_role with check(true);
create policy "Worker updates automatic message settings" on public.marketplace_automatic_message_settings for update to service_role using(true) with check(true);
create policy "Worker deletes automatic message settings" on public.marketplace_automatic_message_settings for delete to service_role using(true);

create table public.marketplace_automatic_message_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  connection_id uuid not null,
  conversation_id uuid not null,
  external_conversation_id text not null check(external_conversation_id ~ '^[1-9][0-9]{0,31}$'),
  external_account_id text not null check(external_account_id ~ '^[1-9][0-9]{0,31}$'),
  trigger_event text not null check(trigger_event in ('sold','shipment_sent','order_completed','feedback_received')),
  source_key text not null,
  step_index integer not null check(step_index between 0 and 4),
  setting_version bigint not null check(setting_version>0),
  requested_by uuid not null references auth.users(id),
  execution_mode text not null check(execution_mode in ('local','cloud')),
  grant_generation bigint,
  cloud_authorization_version bigint,
  predecessor_id uuid references public.marketplace_automatic_message_jobs(id) on delete set null,
  outbox_message_id uuid references public.marketplace_local_message_outbox(id) on delete set null,
  item_title text,
  message_text text not null check(char_length(message_text) <= 2000),
  delay_seconds integer not null default 0 check(delay_seconds between 0 and 604800),
  due_at timestamptz,
  state text not null default 'queued' check(state in ('queued','claimed','sending','sent','failed','outcome_unknown','skipped','cancelled')),
  external_message_id text check(external_message_id ~ '^[1-9][0-9]{0,31}$'),
  error_code text check(error_code ~ '^[a-z_]{1,80}$'),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,connection_id,external_account_id,source_key,step_index),
  foreign key(workspace_id,connection_id) references public.marketplace_connections(workspace_id,id) on delete cascade,
  foreign key(workspace_id,connection_id,conversation_id) references public.marketplace_account_entries(workspace_id,connection_id,id) on delete cascade,
  check((execution_mode='local' and grant_generation is not null and cloud_authorization_version is null)
    or (execution_mode='cloud' and grant_generation is null and cloud_authorization_version>0))
);
comment on table public.marketplace_automatic_message_jobs is 'Geplante und ausgeführte automatische Nachrichten je Ereignis und Schritt; Übergabe an die Outbox erst bei Fälligkeit.';
create index marketplace_automatic_message_jobs_due on public.marketplace_automatic_message_jobs(state,due_at,created_at,id) where state='queued' and outbox_message_id is null;
create index marketplace_automatic_message_jobs_workspace on public.marketplace_automatic_message_jobs(workspace_id,created_at desc,id desc);
create index marketplace_automatic_message_jobs_conversation on public.marketplace_automatic_message_jobs(workspace_id,connection_id,conversation_id,state);
create index marketplace_automatic_message_jobs_outbox on public.marketplace_automatic_message_jobs(outbox_message_id) where outbox_message_id is not null;
create index marketplace_automatic_message_jobs_predecessor on public.marketplace_automatic_message_jobs(predecessor_id) where predecessor_id is not null;
alter table public.marketplace_automatic_message_jobs enable row level security;
revoke all on public.marketplace_automatic_message_jobs from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.marketplace_automatic_message_jobs to service_role;
create policy "Worker reads automatic message jobs" on public.marketplace_automatic_message_jobs for select to service_role using(true);
create policy "Worker inserts automatic message jobs" on public.marketplace_automatic_message_jobs for insert to service_role with check(true);
create policy "Worker updates automatic message jobs" on public.marketplace_automatic_message_jobs for update to service_role using(true) with check(true);
create policy "Worker deletes automatic message jobs" on public.marketplace_automatic_message_jobs for delete to service_role using(true);

create or replace function public.marketplace_automatic_message_authorized(
  p_workspace_id uuid, p_connection_id uuid, p_user_id uuid, p_mode text,
  p_account_id text, p_grant_generation bigint, p_authorization_version bigint
)
returns boolean language sql volatile security invoker set search_path='' as $$
  select public.marketplace_negotiation_authorized(
    p_workspace_id, p_connection_id, p_user_id, p_mode, p_account_id,
    p_grant_generation, p_authorization_version
  );
$$;
revoke all on function public.marketplace_automatic_message_authorized(uuid,uuid,uuid,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_message_authorized(uuid,uuid,uuid,text,text,bigint,bigint) to service_role;

create or replace function public.marketplace_automatic_message_absence_active(p_absence jsonb, p_at timestamptz)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare v_local timestamp; v_start timestamp; v_end timestamp;
begin
  if p_absence is null or coalesce((p_absence->>'enabled')::boolean,false) is not true then return false; end if;
  v_local:=p_at at time zone 'Europe/Berlin';
  if p_absence->'startsAt'<>'null'::jsonb and p_absence->>'startsAt' is not null then
    v_start:=to_timestamp(p_absence->>'startsAt','YYYY-MM-DD"T"HH24:MI')::timestamp;
    if v_local<v_start then return false; end if;
  end if;
  if p_absence->'endsAt'<>'null'::jsonb and p_absence->>'endsAt' is not null then
    v_end:=to_timestamp(p_absence->>'endsAt','YYYY-MM-DD"T"HH24:MI')::timestamp;
    if v_local>=v_end then return false; end if;
  end if;
  return true;
end;
$$;
revoke all on function public.marketplace_automatic_message_absence_active(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_message_absence_active(jsonb,timestamptz) to service_role;

create or replace function public.marketplace_automatic_message_match_time_rule(p_rules jsonb, p_at timestamptz)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare v_local timestamp; v_day integer; v_hour integer; v_rule jsonb; v_start integer; v_end integer;
begin
  if p_rules is null or jsonb_typeof(p_rules)<>'array' then return null; end if;
  v_local:=p_at at time zone 'Europe/Berlin';
  v_day:=extract(isodow from v_local)::integer;
  v_hour:=extract(hour from v_local)::integer;
  for v_rule in select value from jsonb_array_elements(p_rules) loop
    if jsonb_array_length(v_rule->'days')>0
      and not exists(select 1 from jsonb_array_elements(v_rule->'days') d(val) where d.val::integer=v_day) then
      continue;
    end if;
    if v_rule->'startHour'<>'null'::jsonb then
      v_start:=(v_rule->>'startHour')::integer;
      v_end:=(v_rule->>'endHour')::integer;
      if v_start<v_end then
        if v_hour<v_start or v_hour>=v_end then continue; end if;
      else
        if v_hour<v_start and v_hour>=v_end then continue; end if;
      end if;
    end if;
    return v_rule->'templates';
  end loop;
  return null;
end;
$$;
revoke all on function public.marketplace_automatic_message_match_time_rule(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_message_match_time_rule(jsonb,timestamptz) to service_role;

create or replace function public.marketplace_automatic_message_format_price(p_amount numeric)
returns text language sql immutable security invoker set search_path='' as $$
  select case when p_amount is null or p_amount<=0 then null
    else replace(to_char(round(p_amount,2),'FM999999990.00'),'.',',') || ' €' end;
$$;
revoke all on function public.marketplace_automatic_message_format_price(numeric) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_message_format_price(numeric) to service_role;

create or replace function public.marketplace_automatic_messages_plan(
  p_settings public.marketplace_automatic_message_settings,
  p_conversation_id uuid,
  p_external_conversation_id text,
  p_trigger text,
  p_occurred_at timestamptz
)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare
  v_trigger_cfg jsonb;
  v_absence jsonb;
  v_absence_active boolean;
  v_absence_mode text;
  v_base_due timestamptz:=clock_timestamp();
  v_steps jsonb;
  v_first_templates jsonb;
  v_step jsonb;
  v_templates jsonb;
  v_text text;
  v_conversation jsonb;
  v_publication jsonb;
  v_sale_price numeric;
  v_title text;
  v_price text;
  v_original text;
  v_missing_price boolean;
  v_source_key text;
  v_index integer:=0;
  v_previous uuid;
  v_id uuid;
  v_delay integer;
begin
  v_trigger_cfg:=p_settings.config->'triggers'->p_trigger;
  if v_trigger_cfg is null or coalesce((v_trigger_cfg->>'enabled')::boolean,false) is not true then return; end if;
  v_source_key:=p_trigger||':'||p_external_conversation_id;

  -- Bereits geplante oder versendete Nachrichten für denselben Auslöser in diesem Gespräch nicht doppelt anlegen.
  if exists(select 1 from public.marketplace_automatic_message_jobs
    where workspace_id=p_settings.workspace_id and connection_id=p_settings.connection_id
      and external_account_id=p_settings.external_account_id and source_key=v_source_key) then return; end if;

  -- Wenn nach dem Ereignis bereits manuell geantwortet wurde, keine automatische Nachricht mehr senden.
  if exists(select 1 from public.marketplace_account_entries m
    where m.workspace_id=p_settings.workspace_id and m.connection_id=p_settings.connection_id
      and m.parent_id=p_conversation_id and m.kind='message' and m.body->>'direction'='outbound'
      and m.sort_at>=p_occurred_at
      and not exists(select 1 from public.marketplace_local_message_outbox o
        where o.workspace_id=m.workspace_id and o.connection_id=m.connection_id and o.is_automated and o.external_message_id=m.external_id)
      and not exists(select 1 from public.marketplace_negotiation_jobs j
        where j.workspace_id=m.workspace_id and j.connection_id=m.connection_id and j.automated and j.external_id=m.external_id)) then
    return;
  end if;

  select body into v_conversation from public.marketplace_account_entries
    where workspace_id=p_settings.workspace_id and connection_id=p_settings.connection_id and id=p_conversation_id and kind='conversation';
  if v_conversation is null then return; end if;

  if v_conversation->>'itemId' ~ '^[1-9][0-9]{0,31}$' then
    select body into v_publication from public.marketplace_account_entries
      where workspace_id=p_settings.workspace_id and connection_id=p_settings.connection_id and kind='publication' and external_id=v_conversation->>'itemId';
  end if;

  select case when jsonb_typeof(s.body->'price')='number' then (s.body->>'price')::numeric end into v_sale_price
    from public.marketplace_account_entries s
    where s.workspace_id=p_settings.workspace_id and s.connection_id=p_settings.connection_id and s.kind='sale'
      and s.body->>'externalConversationId'=p_external_conversation_id
    order by s.sort_at desc, s.id desc limit 1;

  v_title:=coalesce(nullif(btrim(v_conversation->>'itemTitle'),''), nullif(btrim(v_publication->>'title'),''), 'Artikel');
  v_price:=public.marketplace_automatic_message_format_price(coalesce(
    v_sale_price,
    case when jsonb_typeof(v_conversation->'itemPrice')='number' then (v_conversation->>'itemPrice')::numeric end,
    case when jsonb_typeof(v_publication->'price')='number' then (v_publication->>'price')::numeric end
  ));
  v_original:=public.marketplace_automatic_message_format_price(coalesce(
    case when jsonb_typeof(v_publication->'price')='number' then (v_publication->>'price')::numeric end,
    case when jsonb_typeof(v_conversation->'itemPrice')='number' then (v_conversation->>'itemPrice')::numeric end
  ));

  v_absence:=p_settings.config->'absence';
  v_absence_active:=public.marketplace_automatic_message_absence_active(v_absence, clock_timestamp());
  v_absence_mode:=v_absence->>'mode';

  if v_absence_active and v_absence_mode='pause' then
    insert into public.marketplace_automatic_message_jobs(
      workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,
      trigger_event,source_key,step_index,setting_version,requested_by,execution_mode,
      grant_generation,cloud_authorization_version,item_title,message_text,delay_seconds,due_at,state,error_code,finished_at
    ) values (
      p_settings.workspace_id,p_settings.connection_id,p_conversation_id,p_external_conversation_id,p_settings.external_account_id,
      p_trigger,v_source_key,0,p_settings.version,p_settings.approved_by,p_settings.execution_mode,
      p_settings.grant_generation,p_settings.cloud_authorization_version,v_title,'',0,null,'skipped','absence_paused',clock_timestamp()
    ) on conflict do nothing;
    return;
  end if;

  if v_absence_active and v_absence_mode='delay' and v_absence->>'endsAt' is not null then
    v_base_due:=greatest(clock_timestamp(), to_timestamp(v_absence->>'endsAt','YYYY-MM-DD"T"HH24:MI')::timestamp at time zone 'Europe/Berlin');
  end if;

  v_steps:=coalesce(v_trigger_cfg->'steps','[]'::jsonb);
  if v_absence_active and v_absence_mode='message' and jsonb_array_length(v_absence->'templates')>0 then
    v_first_templates:=v_absence->'templates';
  else
    v_first_templates:=public.marketplace_automatic_message_match_time_rule(v_trigger_cfg->'timeRules', clock_timestamp());
  end if;

  -- Wenn keine Standardschritte hinterlegt sind, aber eine Abwesenheits- oder Zeitregel greift, als Schritt 1 senden.
  if jsonb_array_length(v_steps)=0 then
    if v_first_templates is null or jsonb_array_length(v_first_templates)=0 then return; end if;
    v_steps:=jsonb_build_array(jsonb_build_object('delaySeconds',0,'templates',v_first_templates));
    v_first_templates:=null;
  end if;

  for v_step in select value from jsonb_array_elements(v_steps) loop
    v_templates:=case when v_index=0 and v_first_templates is not null then v_first_templates else v_step->'templates' end;
    v_text:=v_templates->>floor(random()*jsonb_array_length(v_templates))::integer;
    v_missing_price:=(v_text like '%{price}%' and v_price is null) or (v_text like '%{original_price}%' and v_original is null);
    if not v_missing_price then
      v_text:=replace(replace(replace(v_text,'{price}',coalesce(v_price,'')),'{original_price}',coalesce(v_original,'')),'{article}',v_title);
    end if;
    if char_length(v_text)>2000 then return; end if;
    v_delay:=(v_step->>'delaySeconds')::integer;
    insert into public.marketplace_automatic_message_jobs(
      workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,
      trigger_event,source_key,step_index,setting_version,requested_by,execution_mode,
      grant_generation,cloud_authorization_version,predecessor_id,item_title,message_text,
      delay_seconds,due_at,state,error_code,finished_at
    ) values (
      p_settings.workspace_id,p_settings.connection_id,p_conversation_id,p_external_conversation_id,p_settings.external_account_id,
      p_trigger,v_source_key,v_index,p_settings.version,p_settings.approved_by,p_settings.execution_mode,
      p_settings.grant_generation,p_settings.cloud_authorization_version,v_previous,v_title,v_text,
      v_delay,
      case when v_missing_price then null when v_previous is null then v_base_due+make_interval(secs=>v_delay) end,
      case when v_missing_price then 'skipped' else 'queued' end,
      case when v_missing_price then 'missing_event_price' end,
      case when v_missing_price then clock_timestamp() end
    ) on conflict do nothing returning id into v_id;
    if v_id is null then return; end if;
    if not v_missing_price then v_previous:=v_id; end if;
    v_index:=v_index+1;
  end loop;
end;
$$;
revoke all on function public.marketplace_automatic_messages_plan(public.marketplace_automatic_message_settings,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_messages_plan(public.marketplace_automatic_message_settings,uuid,text,text,timestamptz) to service_role;

create or replace function public.marketplace_automatic_messages_cancel_queued(
  p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid,
  p_error_code text, p_triggers text[] default null
)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_outbox_ids uuid[];
begin
  with cancelled as (
    update public.marketplace_automatic_message_jobs j
      set state='cancelled', error_code=p_error_code, finished_at=clock_timestamp(), updated_at=clock_timestamp()
    where j.workspace_id=p_workspace_id and j.connection_id=p_connection_id
      and (p_conversation_id is null or j.conversation_id=p_conversation_id)
      and (p_triggers is null or j.trigger_event=any(p_triggers))
      and j.state='queued'
    returning j.outbox_message_id
  )
  select coalesce(array_agg(outbox_message_id) filter(where outbox_message_id is not null), array[]::uuid[])
    into v_outbox_ids from cancelled;

  if coalesce(array_length(v_outbox_ids,1),0)>0 then
    update public.marketplace_local_message_outbox
      set state='cancelled', error_code=p_error_code, lease_expires_at=null, updated_at=clock_timestamp()
    where id=any(v_outbox_ids) and is_automated and state='queued';
  end if;
end;
$$;
revoke all on function public.marketplace_automatic_messages_cancel_queued(uuid,uuid,uuid,text,text[]) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_messages_cancel_queued(uuid,uuid,uuid,text,text[]) to service_role;

create or replace function public.marketplace_automatic_messages_on_notification()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_trigger text; v_settings public.marketplace_automatic_message_settings;
begin
  if new.conversation_id is null then return null; end if;

  if new.notification_kind in ('order_cancelled','transaction_cancelled') then
    perform public.marketplace_automatic_messages_cancel_queued(
      new.workspace_id, new.connection_id, new.conversation_id, 'order_cancelled', array['sold','shipment_sent']
    );
    return null;
  end if;

  v_trigger:=case new.notification_kind
    when 'sale_sold' then 'sold'
    when 'shipment_sent' then 'shipment_sent'
    when 'order_completed' then 'order_completed'
    when 'feedback_received' then 'feedback_received'
    else null end;
  if v_trigger is null then return null; end if;

  select * into v_settings from public.marketplace_automatic_message_settings
    where workspace_id=new.workspace_id and connection_id=new.connection_id for share;
  if not found or not v_settings.enabled
    or v_settings.external_account_id is distinct from new.external_account_id
    or new.occurred_at<v_settings.activated_at
    or not public.marketplace_automatic_message_authorized(
      v_settings.workspace_id, v_settings.connection_id, v_settings.approved_by,
      v_settings.execution_mode, v_settings.external_account_id, v_settings.grant_generation, v_settings.cloud_authorization_version
    ) then return null; end if;

  perform public.marketplace_automatic_messages_plan(
    v_settings, new.conversation_id, new.external_conversation_id, v_trigger, new.occurred_at
  );
  return null;
end;
$$;
revoke all on function public.marketplace_automatic_messages_on_notification() from public,anon,authenticated;
create trigger marketplace_automatic_messages_on_notification
  after insert or update of conversation_id on public.marketplace_message_notifications
  for each row when (new.conversation_id is not null and new.notification_kind in ('sale_sold','shipment_sent','order_completed','feedback_received','order_cancelled','transaction_cancelled'))
  execute function public.marketplace_automatic_messages_on_notification();

create or replace function public.marketplace_automatic_messages_on_manual_reply()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if new.kind<>'message' or new.parent_id is null or new.body->>'direction' is distinct from 'outbound' then return null; end if;
  -- Eigene automatische Nachrichten lösen keine manuelle Übernahme aus.
  if exists(select 1 from public.marketplace_local_message_outbox o
      where o.workspace_id=new.workspace_id and o.connection_id=new.connection_id and o.is_automated and o.external_message_id=new.external_id)
    or exists(select 1 from public.marketplace_negotiation_jobs j
      where j.workspace_id=new.workspace_id and j.connection_id=new.connection_id and j.automated and j.external_id=new.external_id) then
    return null;
  end if;
  perform public.marketplace_automatic_messages_cancel_queued(
    new.workspace_id, new.connection_id, new.parent_id, 'manual_takeover', null
  );
  return null;
end;
$$;
revoke all on function public.marketplace_automatic_messages_on_manual_reply() from public,anon,authenticated;
create trigger marketplace_automatic_messages_on_manual_reply
  after insert on public.marketplace_account_entries
  for each row when (new.kind='message' and new.parent_id is not null and new.body->>'direction'='outbound')
  execute function public.marketplace_automatic_messages_on_manual_reply();

create or replace function public.marketplace_automatic_messages_dispatch_due(
  p_workspace_id uuid default null,
  p_connection_id uuid default null
)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare
  v_job public.marketplace_automatic_message_jobs;
  v_settings public.marketplace_automatic_message_settings;
  v_outbox_id uuid;
  v_hash text;
  v_count integer:=0;
begin
  perform pg_advisory_xact_lock(91731,1);

  -- Abgelaufene wartende Nachrichten (> 24 Stunden nach Fälligkeit) nicht mehr verspätet versenden.
  update public.marketplace_automatic_message_jobs j
    set state='skipped', error_code='expired', finished_at=clock_timestamp(), updated_at=clock_timestamp()
  where j.state='queued' and j.outbox_message_id is null and j.due_at is not null
    and j.due_at+interval '1 day'<=clock_timestamp()
    and (p_workspace_id is null or j.workspace_id=p_workspace_id)
    and (p_connection_id is null or j.connection_id=p_connection_id);

  -- Abhängige Folgeschritte abbrechen, wenn der Vorgänger nicht gesendet wurde.
  update public.marketplace_automatic_message_jobs j
    set state='cancelled', error_code='predecessor_not_sent', finished_at=clock_timestamp(), updated_at=clock_timestamp()
  where j.state='queued' and j.predecessor_id is not null
    and (p_workspace_id is null or j.workspace_id=p_workspace_id)
    and (p_connection_id is null or j.connection_id=p_connection_id)
    and exists(select 1 from public.marketplace_automatic_message_jobs p
      where p.id=j.predecessor_id and p.state in ('cancelled','failed','skipped'));

  for v_job in
    select * from public.marketplace_automatic_message_jobs j
    where j.state='queued' and j.outbox_message_id is null and j.due_at is not null and j.due_at<=clock_timestamp()
      and (p_workspace_id is null or j.workspace_id=p_workspace_id)
      and (p_connection_id is null or j.connection_id=p_connection_id)
    order by j.due_at, j.created_at, j.id
    limit 50
    for update skip locked
  loop
    select * into v_settings from public.marketplace_automatic_message_settings
      where workspace_id=v_job.workspace_id and connection_id=v_job.connection_id;
    if not found or not v_settings.enabled or v_settings.version<>v_job.setting_version
      or coalesce((v_settings.config->'triggers'->v_job.trigger_event->>'enabled')::boolean,false) is not true then
      update public.marketplace_automatic_message_jobs
        set state='cancelled', error_code='settings_changed', finished_at=clock_timestamp(), updated_at=clock_timestamp()
      where id=v_job.id;
      continue;
    end if;
    if not public.marketplace_automatic_message_authorized(
      v_job.workspace_id, v_job.connection_id, v_job.requested_by, v_job.execution_mode,
      v_job.external_account_id, v_job.grant_generation, v_job.cloud_authorization_version
    ) then
      update public.marketplace_automatic_message_jobs
        set state='cancelled', error_code='authorization_expired', finished_at=clock_timestamp(), updated_at=clock_timestamp()
      where id=v_job.id;
      continue;
    end if;
    if v_job.predecessor_id is not null and not exists(
      select 1 from public.marketplace_automatic_message_jobs p where p.id=v_job.predecessor_id and p.state='sent'
    ) then
      continue;
    end if;

    v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(v_job.conversation_id,v_job.message_text,null,null,null)::text,'utf8'),'sha256'),'hex');
    insert into public.marketplace_local_message_outbox(
      workspace_id,connection_id,conversation_id,external_conversation_id,external_account_id,
      execution_mode,grant_generation,cloud_authorization_version,requested_by,request_id,
      payload_hash,message_text,is_automated
    ) values (
      v_job.workspace_id,v_job.connection_id,v_job.conversation_id,v_job.external_conversation_id,v_job.external_account_id,
      v_job.execution_mode,v_job.grant_generation,v_job.cloud_authorization_version,v_job.requested_by,v_job.id,
      v_hash,v_job.message_text,true
    ) on conflict(workspace_id,connection_id,request_id) do nothing returning id into v_outbox_id;

    if v_outbox_id is null then
      select id into v_outbox_id from public.marketplace_local_message_outbox
        where workspace_id=v_job.workspace_id and connection_id=v_job.connection_id and request_id=v_job.id;
    end if;
    if v_outbox_id is not null then
      update public.marketplace_automatic_message_jobs
        set outbox_message_id=v_outbox_id, updated_at=clock_timestamp()
      where id=v_job.id;
      v_count:=v_count+1;
    end if;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.marketplace_automatic_messages_dispatch_due(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_automatic_messages_dispatch_due(uuid,uuid) to service_role;

create or replace function public.marketplace_automatic_messages_sync_outbox()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_automatic_message_jobs;
begin
  if not new.is_automated then return null; end if;
  update public.marketplace_automatic_message_jobs
    set state=new.state,
        external_message_id=coalesce(new.external_message_id,external_message_id),
        error_code=new.error_code,
        started_at=coalesce(started_at,new.started_at),
        finished_at=case when new.state in ('sent','failed','outcome_unknown','cancelled') then coalesce(finished_at,clock_timestamp()) else finished_at end,
        updated_at=clock_timestamp()
  where outbox_message_id=new.id
  returning * into v_job;
  if not found then return null; end if;

  if new.state='sent' then
    update public.marketplace_automatic_message_jobs
      set due_at=clock_timestamp()+make_interval(secs=>delay_seconds), updated_at=clock_timestamp()
    where predecessor_id=v_job.id and state='queued' and due_at is null;
  elsif new.state in ('failed','cancelled') then
    update public.marketplace_automatic_message_jobs
      set state='cancelled', error_code='predecessor_not_sent', finished_at=clock_timestamp(), updated_at=clock_timestamp()
    where predecessor_id=v_job.id and state='queued';
  end if;
  return null;
end;
$$;
revoke all on function public.marketplace_automatic_messages_sync_outbox() from public,anon,authenticated;
create trigger marketplace_automatic_messages_sync_outbox
  after update of state, external_message_id, error_code on public.marketplace_local_message_outbox
  for each row when (new.is_automated and (old.state, old.external_message_id, old.error_code) is distinct from (new.state, new.external_message_id, new.error_code))
  execute function public.marketplace_automatic_messages_sync_outbox();
