-- Eigener Automatisierungsbereich „Nachrichten“ für Vinted (Verkauf, Versand, Abschluss, Bewertung)
-- mit Zeitregeln, Abwesenheitsmodus, sicherer Outbox-Anbindung und Übernahme bestehender Kaufnachrichten.

alter table public.marketplace_local_message_outbox
  add column if not exists is_automated boolean not null default false;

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

  if exists(select 1 from public.marketplace_automatic_message_jobs
    where workspace_id=p_settings.workspace_id and connection_id=p_settings.connection_id
      and external_account_id=p_settings.external_account_id and source_key=v_source_key) then return; end if;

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
drop trigger if exists marketplace_automatic_messages_on_notification on public.marketplace_message_notifications;
create trigger marketplace_automatic_messages_on_notification
  after insert or update of conversation_id on public.marketplace_message_notifications
  for each row when (new.conversation_id is not null and new.notification_kind in ('sale_sold','shipment_sent','order_completed','feedback_received','order_cancelled','transaction_cancelled'))
  execute function public.marketplace_automatic_messages_on_notification();

create or replace function public.marketplace_automatic_messages_on_manual_reply()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  if new.kind<>'message' or new.parent_id is null or new.body->>'direction' is distinct from 'outbound' then return null; end if;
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
drop trigger if exists marketplace_automatic_messages_on_manual_reply on public.marketplace_account_entries;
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

  update public.marketplace_automatic_message_jobs j
    set state='skipped', error_code='expired', finished_at=clock_timestamp(), updated_at=clock_timestamp()
  where j.state='queued' and j.outbox_message_id is null and j.due_at is not null
    and j.due_at+interval '1 day'<=clock_timestamp()
    and (p_workspace_id is null or j.workspace_id=p_workspace_id)
    and (p_connection_id is null or j.connection_id=p_connection_id);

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
drop trigger if exists marketplace_automatic_messages_sync_outbox on public.marketplace_local_message_outbox;
create trigger marketplace_automatic_messages_sync_outbox
  after update of state, external_message_id, error_code on public.marketplace_local_message_outbox
  for each row when (new.is_automated and (old.state, old.external_message_id, old.error_code) is distinct from (new.state, new.external_message_id, new.error_code))
  execute function public.marketplace_automatic_messages_sync_outbox();

-- Bestehende Funktionen an is_automated und fällige automatische Nachrichten anbinden.
create or replace function public.marketplace_read_local_messages (
  p_workspace_id    uuid,
  p_connection_id   uuid,
  p_conversation_id uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_messages jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted')
    or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='conversation' and id=p_conversation_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where m.workspace_id=p_workspace_id and m.connection_id=p_connection_id and m.execution_mode='local' and m.state in ('queued','claimed')
      and not exists(select 1 from public.marketplace_local_extension_grants g join public.marketplace_connections c on c.workspace_id=g.workspace_id and c.id=g.connection_id
        where g.workspace_id=m.workspace_id and g.connection_id=m.connection_id and g.revoked_at is null and g.expires_at>clock_timestamp()
          and g.grant_generation=m.grant_generation and g.external_account_id=m.external_account_id and c.external_account_id=m.external_account_id);
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='sending' and lease_expires_at<=clock_timestamp();
  select coalesce(jsonb_agg(public.marketplace_local_message_public(m) order by m.created_at desc,m.id desc),'[]'::jsonb) into v_messages
    from (select * from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and conversation_id=p_conversation_id and not is_automated order by created_at desc,id desc limit 50) m;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'messages',v_messages);
end;
$function$;
revoke all on function public.marketplace_read_local_messages(uuid,uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_local_messages(uuid,uuid,uuid) to authenticated;

create or replace function public.marketplace_local_message_claim(p_workspace_id uuid,p_connection_id uuid,p_token_hash text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_grant public.marketplace_local_extension_grants; v_message public.marketplace_local_message_outbox;
begin
  v_grant:=public.marketplace_local_message_authorized(p_workspace_id,p_connection_id,p_token_hash);
  if not public.platform_feature_enabled('vinted') then return jsonb_build_object('ok',true,'command',null); end if;
  perform public.marketplace_automatic_messages_dispatch_due(p_workspace_id,p_connection_id);
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='sending' and lease_expires_at<=clock_timestamp();
  update public.marketplace_local_message_outbox set state='queued',claim_token=null,lease_expires_at=null,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='claimed' and lease_expires_at<=clock_timestamp();
  select * into v_message from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='local' and state='queued'
    and grant_generation=v_grant.grant_generation and requested_by=v_grant.approved_by and external_account_id=v_grant.external_account_id order by created_at,id limit 1 for update skip locked;
  if not found then return jsonb_build_object('ok',true,'command',null); end if;
  update public.marketplace_local_message_outbox set state='claimed',claim_token=gen_random_uuid(),lease_expires_at=least(v_grant.expires_at,clock_timestamp()+interval '90 seconds'),updated_at=clock_timestamp() where id=v_message.id returning * into v_message;
  return jsonb_build_object('ok',true,'command',jsonb_build_object('id',v_message.id,'claimToken',v_message.claim_token,'externalConversationId',v_message.external_conversation_id,
    'text',v_message.message_text,'attachment',case when v_message.attachment_name is null then null else jsonb_build_object('name',v_message.attachment_name,'mimeType',v_message.attachment_mime_type,'base64',v_message.attachment_base64) end));
end;
$$;
revoke all on function public.marketplace_local_message_claim(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_local_message_claim(uuid,uuid,text) to service_role;

create or replace function public.marketplace_read_messages(p_workspace_id uuid,p_connection_id uuid,p_conversation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_messages jsonb;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted')
    or not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and id=p_conversation_id and kind='conversation')
    then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  perform public.marketplace_read_local_messages(p_workspace_id,p_connection_id,p_conversation_id);
  update public.marketplace_local_message_outbox message set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where message.workspace_id=p_workspace_id and message.connection_id=p_connection_id and message.execution_mode='cloud' and message.state in ('queued','claimed')
      and not public.team_message_permission_valid(message.workspace_id,message.connection_id,message.requested_by,message.cloud_authorization_version);
  update public.marketplace_local_message_outbox set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=p_connection_id and execution_mode='cloud' and state='sending' and lease_expires_at<=clock_timestamp();
  select coalesce(jsonb_agg(public.marketplace_local_message_public(message) order by message.created_at desc,message.id desc),'[]'::jsonb) into v_messages
    from (select * from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and conversation_id=p_conversation_id and not is_automated order by created_at desc,id desc limit 50) message;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'messages',v_messages);
end;
$$;
revoke all on function public.marketplace_read_messages(uuid,uuid,uuid) from public,anon;
grant execute on function public.marketplace_read_messages(uuid,uuid,uuid) to authenticated;

create or replace function public.marketplace_read_action_overview(p_workspace_id uuid,p_connection_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actions jsonb;
begin
  if not public.team_can_sell(p_workspace_id)
    or not exists(select 1 from auth.users where id=(select auth.uid()) and not is_anonymous)
    or not exists(select 1 from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted') then
    raise exception 'Kontozugriff verweigert' using errcode='42501';
  end if;
  with actions as (
    select 'negotiation:'||job.id as id,'negotiation'::text as source,job.id as source_id,job.action as kind,job.automated as is_automated,
      case when job.state='sending' and job.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when job.state in ('claimed','sending') then 'running' when job.state='sent' then 'succeeded' else job.state end as state,
      job.conversation_id,job.message_id,job.source_offer->>'offerId' as offer_id,conversation.body->>'title' as partner_name,
      coalesce(conversation.body->>'itemTitle',publication.body->>'title') as item_title,
      case when coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents') ~ '^[0-9]{1,9}$'
        then coalesce(job.command->>'priceCents',job.command->>'offeredPriceCents')::integer end as price_cents,
      job.command->>'currency' as currency,
      case when job.action='message' then left(job.command->>'text',160) end as text_preview,
      job.created_at,job.updated_at,job.error_code,
      coalesce(conversation.body->>'itemImageUrl',publication.body->>'imageUrl') as image_url
    from public.marketplace_negotiation_jobs job
    left join public.marketplace_account_entries conversation on conversation.workspace_id=job.workspace_id and conversation.connection_id=job.connection_id and conversation.id=job.conversation_id and conversation.kind='conversation'
    left join public.marketplace_negotiation_threads thread on thread.workspace_id=job.workspace_id and thread.connection_id=job.connection_id and thread.id=job.thread_id
    left join public.marketplace_account_entries publication on publication.workspace_id=job.workspace_id and publication.connection_id=job.connection_id and publication.kind='publication' and publication.external_id=coalesce(thread.item_id,job.command->>'itemId')
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id
    union all
    select 'message:'||outbox.id,'message',outbox.id,'message',outbox.is_automated,
      case when outbox.state='sending' and outbox.lease_expires_at<=statement_timestamp() then 'outcome_unknown'
        when outbox.state in ('claimed','sending') then 'running' when outbox.state='sent' then 'succeeded' else outbox.state end,
      outbox.conversation_id,message.id,null::text,conversation.body->>'title',conversation.body->>'itemTitle',null::integer,null::text,
      left(outbox.message_text,160),outbox.created_at,outbox.updated_at,outbox.error_code,conversation.body->>'itemImageUrl'
    from public.marketplace_local_message_outbox outbox
    left join public.marketplace_account_entries conversation on conversation.workspace_id=outbox.workspace_id and conversation.connection_id=outbox.connection_id and conversation.id=outbox.conversation_id and conversation.kind='conversation'
    left join public.marketplace_account_entries message on message.workspace_id=outbox.workspace_id and message.connection_id=outbox.connection_id and message.parent_id=outbox.conversation_id and message.kind='message' and message.external_id=outbox.external_message_id
    where outbox.workspace_id=p_workspace_id and outbox.connection_id=p_connection_id
    union all
    select 'sync:'||operation.id,'sync',operation.id,'sync',false,operation.state,null::uuid,null::uuid,null::text,null::text,null::text,null::integer,null::text,null::text,
      operation.created_at,coalesce(operation.finished_at,operation.heartbeat_at,operation.started_at,operation.created_at),operation.error_code,null::text
    from public.marketplace_operations operation where operation.workspace_id=p_workspace_id and operation.connection_id=p_connection_id
  ), selected as (
    select * from actions where state in ('queued','running','outcome_unknown')
    union all
    (select * from actions where state not in ('queued','running','outcome_unknown') order by updated_at desc,id desc limit 10)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source,'sourceId',source_id,'kind',kind,'isAutomated',is_automated,'state',state,
    'conversationId',conversation_id,'messageId',message_id,'offerId',offer_id,'partnerName',partner_name,'itemTitle',item_title,
    'priceCents',price_cents,'currency',currency,'textPreview',text_preview,'createdAt',created_at,'updatedAt',updated_at,'errorCode',error_code,'imageUrl',image_url,
    'waitReason',case when state='queued' then case when error_code='dependency_unresolved' then 'dependency_unresolved'
      when not public.marketplace_cloud_write_available(p_workspace_id,p_connection_id) then 'account_paused'
      else public.marketplace_browser_slot_status(p_workspace_id,p_connection_id,
        public.marketplace_browser_job_reads_directly(source,source_id::text,p_workspace_id,p_connection_id)) end end)
    order by created_at,id),'[]'::jsonb) into v_actions from selected;
  return jsonb_build_object('ok',true,'workspaceId',p_workspace_id,'connectionId',p_connection_id,'actions',v_actions);
end;
$$;
revoke all on function public.marketplace_read_action_overview(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_read_action_overview(uuid,uuid) to authenticated;

create or replace function public.marketplace_browser_queue_entries()
returns table(kind text,job_id text,workspace_id uuid,connection_id uuid,queue_order bigint,created_at timestamptz,is_user boolean,state text,resource_key text,is_write boolean)
language sql stable security invoker set search_path='' as $$
  select 'account_action'::text,a.public_id::text,a.workspace_id,a.connection_id,a.queue_order,a.created_at,true,a.state,a.resource_key,a.is_write
    from public.marketplace_account_actions a where a.state in ('queued','running','outcome_unknown')
  union all select 'sync',o.id::text,o.workspace_id,o.connection_id,o.queue_order,o.created_at,o.authorization_kind='manual_read',o.state,null,false
    from public.marketplace_operations o where o.state in ('queued','running')
  union all select 'message',m.id::text,m.workspace_id,m.connection_id,m.queue_order,m.created_at,not m.is_automated,
    case when m.state in ('claimed','sending') then 'running' else m.state end,null,true
    from public.marketplace_local_message_outbox m where m.execution_mode='cloud' and m.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'negotiation',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,not j.automated,
    case when j.state in ('claimed','sending') then 'running' else j.state end,
    case when j.action<>'message' then 'conversation_offer:'||coalesce(j.command->>'externalConversationId',j.conversation_id::text) end,true
    from public.marketplace_negotiation_jobs j where j.execution_mode='cloud' and j.state in ('queued','claimed','sending','outcome_unknown')
  union all select 'listing',j.id::text,j.workspace_id,j.connection_id,j.queue_order,j.created_at,true,
    case when j.state in ('claimed','writing') then 'running' else j.state end,
    'listing:'||coalesce(j.snapshot->>'relistExternalId',j.external_id,'draft:'||j.draft_id::text),true
    from public.marketplace_listing_jobs j where j.execution_mode='cloud' and j.state in ('queued','paused','claimed','writing','outcome_unknown')
  union all select case when e.state='sent' then 'favorite_offer' else 'favorite_message' end,e.id::text,e.workspace_id,e.connection_id,e.queue_order,e.event_at,e.origin='manual',
    case when e.state='sent' then case when e.offer_state='pending' then 'queued' when e.offer_state in ('claimed','sending') then 'running' else e.offer_state end
      when e.state in ('claimed','sending') then 'running' else e.state end,
    case when e.state='sent' and e.external_conversation_id is not null then 'conversation_offer:'||e.external_conversation_id else 'favorite:'||e.id::text end,true
    from public.marketplace_favorite_message_events e where e.execution_mode='cloud' and (e.state in ('queued','claimed','sending','outcome_unknown') or (e.state='sent' and e.offer_state in ('pending','claimed','sending','outcome_unknown')));
$$;
revoke all on function public.marketplace_browser_queue_entries() from public,anon,authenticated;
grant execute on function public.marketplace_browser_queue_entries() to service_role;

create or replace function public.marketplace_browser_prepare_work(p_worker_id uuid,p_worker_epoch bigint,p_include_scheduled boolean)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  perform public.marketplace_account_actions_recover(p_worker_id,p_worker_epoch);
  perform public.marketplace_account_actions_purge_history();
  update public.marketplace_operations o set state='failed',error_code='access',finished_at=clock_timestamp()
    where o.state='queued' and not public.marketplace_sync_authorization_valid(o.workspace_id,o.requested_by);
  if p_include_scheduled then perform public.marketplace_sync_prepare_scheduled(); end if;
  perform public.marketplace_expire_cloud_listing_attempts();
  update public.marketplace_local_message_outbox m set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed'));
  update public.marketplace_local_message_outbox m set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=m.cloud_browser_session_id and state='closed');
  update public.marketplace_local_message_outbox m set state='cancelled',error_code='authorization_expired',updated_at=clock_timestamp()
    where execution_mode='cloud' and state in ('queued','claimed') and not public.team_message_permission_valid(workspace_id,connection_id,requested_by,cloud_authorization_version);
  update public.marketplace_negotiation_jobs j set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed'));
  update public.marketplace_negotiation_jobs j set state='queued',claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and state='claimed' and exists(select 1 from public.marketplace_browser_sessions where public_id=j.cloud_browser_session_id and state='closed');
  update public.marketplace_negotiation_jobs j set state='cancelled',
    error_code=case when not public.marketplace_negotiation_authorized(j.workspace_id,j.connection_id,j.requested_by,j.execution_mode,j.external_account_id,j.grant_generation,j.cloud_authorization_version)
      then 'authorization_expired' else coalesce(j.error_code,'offer_invalidated') end,
    updated_at=clock_timestamp()
    where j.execution_mode='cloud' and j.state in ('queued','claimed') and j.due_at is not null
      and not public.marketplace_negotiation_job_valid(j)
      and not exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state='outcome_unknown');
  update public.marketplace_negotiation_jobs j set state='cancelled',error_code='predecessor_not_sent',updated_at=clock_timestamp()
    where j.execution_mode='cloud' and j.state in ('queued','claimed')
      and exists(select 1 from public.marketplace_negotiation_jobs predecessor where predecessor.id=j.predecessor_id and predecessor.state in ('cancelled','failed','skipped'));
  update public.marketplace_favorite_message_events e set state='outcome_unknown',error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set offer_state='outcome_unknown',offer_error_code='timeout',updated_at=clock_timestamp()
    where execution_mode='cloud' and offer_state='sending' and (lease_expires_at<=clock_timestamp() or exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed'));
  update public.marketplace_favorite_message_events e set state=case when state='claimed' then 'queued' else state end,offer_state=case when offer_state='claimed' then 'pending' else offer_state end,
    claim_token=null,lease_expires_at=null,cloud_browser_session_id=null,cloud_worker_id=null,cloud_worker_epoch=null,cloud_runner_id=null,updated_at=clock_timestamp()
    where execution_mode='cloud' and (state='claimed' or offer_state='claimed') and exists(select 1 from public.marketplace_browser_sessions where public_id=e.cloud_browser_session_id and state='closed');
  perform public.marketplace_expire_waiting_favorites();
  perform public.marketplace_automatic_messages_dispatch_due();
end;
$$;
revoke all on function public.marketplace_browser_prepare_work(uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.marketplace_browser_prepare_work(uuid,bigint,boolean) to service_role;

-- Doppelversand-Schutz: Wenn die neue Kaufnachricht aktiv ist, sendet die Verhandlung keine zweite Kaufnachricht.
create or replace function public.marketplace_record_negotiation_entry()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare v_settings public.marketplace_negotiation_settings; v_thread public.marketplace_negotiation_threads; v_offer jsonb:=new.body->'negotiationOffer'; v_event jsonb:=new.body->'negotiationEvent'; v_conversation uuid:=new.parent_id; v_item text; v_event_name text; v_action text; v_price bigint; v_original bigint; v_minimum bigint; v_event_offer jsonb; v_rule jsonb; v_band jsonb; v_stage_count integer; v_step_discount bigint;
begin
  perform pg_advisory_xact_lock(91731,1);
  if tg_op='UPDATE' and old.body->'negotiationOffer' is not null and new.body->'negotiationOffer' is distinct from old.body->'negotiationOffer' then
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='source_offer_changed',updated_at=clock_timestamp()
      where workspace_id=new.workspace_id and connection_id=new.connection_id and message_id=new.id and state in ('queued','claimed')
        and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action in ('accept','counter') and confirmed.state='sent'));
  end if;
  if new.kind='publication'
    and (new.body->'isClosed'='true'::jsonb or new.body->'isReserved'='true'::jsonb
      or (new.body ? 'publicationState' and new.body->>'publicationState' is distinct from 'active')) then
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='inactive_item',updated_at=clock_timestamp()
      where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.state in ('queued','claimed')
        and job.event_name<>'purchased'
        and (job.command->>'itemId'=new.external_id
          or exists(select 1 from public.marketplace_negotiation_threads thread where thread.id=job.thread_id and thread.item_id=new.external_id))
        and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action='accept' and confirmed.state='sent'));
    return null;
  end if;
  if new.kind='conversation'
    and coalesce(new.body->>'transactionStatus','') in ('sold','completed','transaction_completed','Verkauft','Versendet','Transaktion erfolgreich beendet.') then
    update public.marketplace_negotiation_threads set purchased=true
      where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=new.id and not purchased;
    update public.marketplace_negotiation_jobs job set state='cancelled',error_code='purchased',updated_at=clock_timestamp()
      where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.conversation_id=new.id
        and job.event_name<>'purchased' and job.state in ('queued','claimed');
    return null;
  end if;
  if new.kind='message'
    and coalesce(new.body->>'messageType','') in ('offer_request_message','offer_message')
    and new.body->>'offerStatus'='accepted' then
    if v_conversation is null then
      select id into v_conversation from public.marketplace_account_entries
        where workspace_id=new.workspace_id and connection_id=new.connection_id and kind='conversation' and external_id=new.body->>'externalConversationId';
    end if;
    if v_conversation is not null then
      update public.marketplace_negotiation_threads set accepted=true
        where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and not accepted;
      update public.marketplace_negotiation_jobs job set state='cancelled',error_code='offer_already_accepted',updated_at=clock_timestamp()
        where job.workspace_id=new.workspace_id and job.connection_id=new.connection_id and job.conversation_id=v_conversation
          and job.state in ('queued','claimed')
          and job.event_name not in ('purchased','after_acceptance')
          and not (job.action='message' and exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action='accept' and confirmed.state='sent'));
    end if;
  end if;
  if v_offer is null and v_event is null then return null; end if;
  if v_conversation is null then select id into v_conversation from public.marketplace_account_entries where workspace_id=new.workspace_id and connection_id=new.connection_id and kind='conversation' and external_id=new.body->>'externalConversationId'; end if;
  if v_conversation is null then return null; end if;
  if v_event->>'type' in ('buyer_accepted','purchased') and v_event->'confirmed'='true'::jsonb and jsonb_typeof(v_event->'id')='string' and jsonb_typeof(v_event->'transactionId')='string' and v_event->>'id' ~ '^[1-9][0-9]{0,31}$' and v_event->>'transactionId' ~ '^[1-9][0-9]{0,31}$' then
    select * into v_thread from public.marketplace_negotiation_threads where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and transaction_id=v_event->>'transactionId' for update;
    if not found then
      select body->>'itemId' into v_item from public.marketplace_account_entries where id=v_conversation and workspace_id=new.workspace_id and connection_id=new.connection_id and body->'isBundle' is distinct from 'true'::jsonb;
      if v_item is null or v_item !~ '^[1-9][0-9]{0,31}$' then return null; end if;
      if not exists(select 1 from public.marketplace_account_entries where workspace_id=new.workspace_id and connection_id=new.connection_id and kind='publication' and external_id=v_item) then return null; end if;
      insert into public.marketplace_negotiation_threads(workspace_id,connection_id,conversation_id,item_id,transaction_id) values(new.workspace_id,new.connection_id,v_conversation,v_item,v_event->>'transactionId') on conflict do nothing;
      select * into v_thread from public.marketplace_negotiation_threads where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and transaction_id=v_event->>'transactionId' for update;
      if not found then return null; end if;
    end if;
    if v_event->>'type'='purchased' then
      update public.marketplace_negotiation_threads set purchased=true where id=v_thread.id;
      update public.marketplace_negotiation_jobs set state='cancelled',error_code='purchased',updated_at=clock_timestamp() where thread_id=v_thread.id and event_name<>'purchased' and state in ('queued','claimed');
    else
      update public.marketplace_negotiation_threads set accepted=true where id=v_thread.id;
      update public.marketplace_negotiation_jobs job set state='cancelled',error_code='buyer_accepted',updated_at=clock_timestamp()
        where thread_id=v_thread.id and state in ('queued','claimed')
          and (action<>'message' or (automated and source_key like 'offer:%' and (event_name in ('counter','final')
            or (event_name='accepted' and not exists(select 1 from public.marketplace_negotiation_jobs confirmed where confirmed.thread_id=job.thread_id and confirmed.source_key=job.source_key and confirmed.action='accept' and confirmed.state='sent')))));
    end if;
  end if;
  select * into v_settings from public.marketplace_negotiation_settings where workspace_id=new.workspace_id and connection_id=new.connection_id for update;
  if not found or new.sort_at<v_settings.activated_at or not public.marketplace_automated_negotiation_authorized(new.workspace_id,new.connection_id,v_settings.approved_by,v_settings.execution_mode,v_settings.external_account_id,v_settings.grant_generation,v_settings.cloud_authorization_version) then return null; end if;
  if v_event is not null then
    if v_thread.id is null or v_event->'confirmed' is distinct from 'true'::jsonb or v_event->>'type' not in ('buyer_accepted','purchased') then return null; end if;
    if (v_event->>'type'='purchased' and (v_settings.config->>'purchaseEnabled')::boolean
        and not exists(select 1 from public.marketplace_automatic_message_settings ams
          where ams.workspace_id=new.workspace_id and ams.connection_id=new.connection_id
            and ams.enabled and coalesce((ams.config->'triggers'->'sold'->>'enabled')::boolean,false)))
      or (v_event->>'type'='buyer_accepted' and v_settings.enabled and not v_thread.purchased) then
      if jsonb_typeof(v_event->'originalPriceCents')='number' and jsonb_typeof(v_event->'priceCents')='number' and v_event->>'currency'='EUR'
        and (v_event->>'originalPriceCents')::numeric between 1 and 100000000 and trunc((v_event->>'originalPriceCents')::numeric)=(v_event->>'originalPriceCents')::numeric
        and (v_event->>'priceCents')::numeric between 1 and (v_event->>'originalPriceCents')::numeric and trunc((v_event->>'priceCents')::numeric)=(v_event->>'priceCents')::numeric then
        v_event_offer:=jsonb_build_object('originalPriceCents',v_event->'originalPriceCents','offeredPriceCents',v_event->'priceCents');
      elsif not (v_event ?| array['originalPriceCents','priceCents','currency']) then
        select jsonb_build_object('originalPriceCents',command->'originalPriceCents','offeredPriceCents',case when action='accept' then command->'offeredPriceCents' else command->'priceCents' end) into v_event_offer
          from public.marketplace_negotiation_jobs where thread_id=v_thread.id and state='sent' and action in ('accept','counter') order by finished_at desc,id desc limit 1;
      end if;
      perform public.marketplace_negotiation_plan(v_settings,v_thread,'event:'||(v_event->>'type')||':'||(v_event->>'transactionId'),v_event_offer,null,v_event->>'type',null,new.id);
    end if;
    return null;
  end if;
  if not v_settings.enabled or new.kind<>'message' or new.body->>'direction' is distinct from 'inbound' or not public.marketplace_negotiation_offer_valid(new.workspace_id,new.connection_id,v_conversation,v_offer) then return null; end if;
  insert into public.marketplace_negotiation_threads(workspace_id,connection_id,conversation_id,item_id,transaction_id) values(new.workspace_id,new.connection_id,v_conversation,v_offer->>'itemId',v_offer->>'transactionId') on conflict do nothing;
  select * into v_thread from public.marketplace_negotiation_threads where workspace_id=new.workspace_id and connection_id=new.connection_id and conversation_id=v_conversation and item_id=v_offer->>'itemId' for update;
  if not v_thread.accepted and exists(select 1 from public.marketplace_account_entries accepted_entry
    where accepted_entry.workspace_id=new.workspace_id and accepted_entry.connection_id=new.connection_id
      and accepted_entry.parent_id=v_conversation and accepted_entry.kind='message'
      and coalesce(accepted_entry.body->>'messageType','') in ('offer_request_message','offer_message')
      and accepted_entry.body->>'offerStatus'='accepted') then
    update public.marketplace_negotiation_threads set accepted=true where id=v_thread.id;
    v_thread.accepted:=true;
  end if;
  if v_thread.purchased or v_thread.transaction_id<>v_offer->>'transactionId' or v_thread.last_offer_id=v_offer->>'offerId' or new.sort_at<=v_thread.last_offer_at
    or exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and source_key='offer:'||(v_offer->>'offerId')) then return null; end if;
  if exists(select 1 from public.marketplace_negotiation_jobs where thread_id=v_thread.id and state in ('sending','outcome_unknown')) then return null; end if;
  update public.marketplace_negotiation_jobs set state='cancelled',error_code='new_offer',updated_at=clock_timestamp() where thread_id=v_thread.id and state in ('queued','claimed');
  update public.marketplace_negotiation_threads set last_offer_at=new.sort_at,last_offer_id=v_offer->>'offerId' where id=v_thread.id;
  v_original:=(v_offer->>'originalPriceCents')::bigint;
  begin v_minimum:=public.marketplace_negotiation_minimum_price(v_original,v_settings.config); exception when sqlstate '22023' then return null; end;
  v_rule:=v_settings.config;
  for v_band in select * from jsonb_array_elements(v_settings.config->'priceBands') loop
    if v_band->'upToCents'='null'::jsonb or v_original<=(v_band->>'upToCents')::bigint then v_rule:=v_band; exit; end if;
  end loop;
  v_stage_count:=case when v_rule ? 'stepValues' then jsonb_array_length(v_rule->'stepValues') else jsonb_array_length(v_settings.config->'stages') end;
  if v_thread.accepted then v_event_name:='after_acceptance';
  elsif (v_offer->>'offeredPriceCents')::bigint>=v_minimum then v_action:='accept'; v_event_name:='accepted';
  elsif v_thread.completed_stages>=v_stage_count then v_event_name:='after_final';
  else
    v_action:='counter';
    if v_rule ? 'stepValues' then
      v_step_discount:=round(case v_rule->>'discountType'
        when 'amount' then (v_rule->'stepValues'->>v_thread.completed_stages)::numeric*100
        else v_original*(v_rule->'stepValues'->>v_thread.completed_stages)::numeric/100 end);
      v_price:=v_original-v_step_discount;
    else
      v_price:=v_original-round((v_original-v_minimum)*(v_settings.config->'stages'->>v_thread.completed_stages)::numeric/100);
    end if;
    v_event_name:=case when v_thread.completed_stages+1=v_stage_count then 'final' else 'counter' end;
  end if;
  perform public.marketplace_negotiation_plan(v_settings,v_thread,'offer:'||(v_offer->>'offerId'),v_offer,v_action,v_event_name,v_price,new.id);
  return null;
end;
$function$;

-- Gemeinsame Vinted-Automatisierung um 'automatic_messages' erweitern.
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

create or replace function public.marketplace_apply_vinted_automation(
  p_workspace_id uuid, p_connection_id uuid, p_automation text default null
)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_connection public.marketplace_connections;
  v_grant public.marketplace_local_extension_grants;
  v_permission public.marketplace_cloud_message_permissions;
  v_rule public.marketplace_vinted_automation_settings;
  v_approver uuid;
  v_generation bigint;
  v_authorization_version bigint;
  v_enabled boolean;
  v_config jsonb;
begin
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted';
  if not found then return; end if;

  if v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'local' then
    select * into v_grant from public.marketplace_local_extension_grants
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id
        and messages_read and revoked_at is null and expires_at > clock_timestamp();
    v_approver := v_grant.approved_by;
    v_generation := v_grant.grant_generation;
  elsif v_connection.status = 'connected' and not v_connection.account_banned and v_connection.execution_mode = 'cloud' then
    select * into v_permission from public.marketplace_cloud_message_permissions
      where workspace_id = p_workspace_id and connection_id = p_connection_id
        and external_account_id = v_connection.external_account_id and revoked_at is null;
    v_approver := v_permission.approved_by;
    v_authorization_version := v_permission.authorization_version;
  end if;
  if not coalesce(public.marketplace_workspace_authorization_valid(p_workspace_id, v_approver)
    and public.marketplace_local_extension_user_valid(v_approver), false) then
    v_approver := null;
  end if;

  for v_rule in select * from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and (p_automation is null or automation = p_automation)
  loop
    v_enabled := v_rule.enabled and v_approver is not null;
    if v_rule.automation = 'favorite_messages' then
      v_enabled := v_enabled and not coalesce(
        (v_rule.config->'excludedConnectionIds') ? p_connection_id::text, false
      );
      v_config := v_rule.config - 'excludedConnectionIds';
      insert into public.marketplace_favorite_message_settings as current (
        workspace_id, connection_id, enabled, config, activated_at, external_account_id,
        execution_mode, approved_by, grant_generation, cloud_authorization_version
      ) values (
        p_workspace_id, p_connection_id, v_enabled, v_config, case when v_enabled then clock_timestamp() end,
        v_connection.external_account_id, v_connection.execution_mode, v_approver, v_generation, v_authorization_version
      )
      on conflict (workspace_id, connection_id) do update set
        enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
        activated_at = case when excluded.enabled then clock_timestamp() end,
        external_account_id = excluded.external_account_id, execution_mode = excluded.execution_mode,
        approved_by = excluded.approved_by, grant_generation = excluded.grant_generation,
        cloud_authorization_version = excluded.cloud_authorization_version
      where (current.enabled, current.config, current.external_account_id, current.execution_mode,
        current.approved_by, current.grant_generation, current.cloud_authorization_version)
        is distinct from (excluded.enabled, excluded.config, excluded.external_account_id, excluded.execution_mode,
        excluded.approved_by, excluded.grant_generation, excluded.cloud_authorization_version);
      if found then
        update public.marketplace_favorite_message_events set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and state in ('queued', 'claimed');
        update public.marketplace_favorite_message_events set offer_state = 'skipped',
          offer_error_code = 'configuration_changed', lease_expires_at = null, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and origin = 'automation' and offer_state in ('pending', 'claimed');
      end if;
    elsif v_rule.automation = 'automatic_messages' then
      v_enabled := v_enabled and not coalesce(
        (v_rule.config->'excludedConnectionIds') ? p_connection_id::text, false
      );
      if v_approver is null
        or (v_connection.execution_mode = 'local' and not v_grant.messages_send) then
        update public.marketplace_automatic_message_settings
          set enabled = false, version = version + 1, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id and enabled;
      else
        v_config := v_rule.config - 'excludedConnectionIds';
        insert into public.marketplace_automatic_message_settings as current (
          workspace_id, connection_id, enabled, config, approved_by, execution_mode,
          external_account_id, grant_generation, cloud_authorization_version
        ) values (
          p_workspace_id, p_connection_id, v_enabled, v_config, v_approver, v_connection.execution_mode,
          v_connection.external_account_id, v_generation, v_authorization_version
        )
        on conflict (workspace_id, connection_id) do update set
          enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
          activated_at = clock_timestamp(), updated_at = clock_timestamp(),
          approved_by = excluded.approved_by, execution_mode = excluded.execution_mode,
          external_account_id = excluded.external_account_id, grant_generation = excluded.grant_generation,
          cloud_authorization_version = excluded.cloud_authorization_version
        where (current.enabled, current.config, current.approved_by, current.execution_mode,
          current.external_account_id, current.grant_generation, current.cloud_authorization_version)
          is distinct from (excluded.enabled, excluded.config, excluded.approved_by, excluded.execution_mode,
          excluded.external_account_id, excluded.grant_generation, excluded.cloud_authorization_version);
      end if;
      if found then
        perform public.marketplace_automatic_messages_cancel_queued(
          p_workspace_id, p_connection_id, null, 'settings_changed', null
        );
      end if;
    else
      if v_approver is null
        or (v_connection.execution_mode = 'local' and not v_grant.messages_send)
        or (v_connection.execution_mode = 'cloud'
          and not coalesce((to_jsonb(v_permission)->>'legacy_negotiation_approval')::boolean, true)) then
        update public.marketplace_negotiation_settings
          set enabled = false, config = jsonb_set(config, '{purchaseEnabled}', 'false'),
            version = version + 1, updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and (enabled or (config->>'purchaseEnabled')::boolean);
      else
        v_config := v_rule.config;
        insert into public.marketplace_negotiation_settings as current (
          workspace_id, connection_id, enabled, config, approved_by, execution_mode,
          external_account_id, grant_generation, cloud_authorization_version
        ) values (
          p_workspace_id, p_connection_id, v_enabled, v_config, v_approver, v_connection.execution_mode,
          v_connection.external_account_id, v_generation, v_authorization_version
        )
        on conflict (workspace_id, connection_id) do update set
          enabled = excluded.enabled, config = excluded.config, version = current.version + 1,
          activated_at = clock_timestamp(), updated_at = clock_timestamp(),
          approved_by = excluded.approved_by, execution_mode = excluded.execution_mode,
          external_account_id = excluded.external_account_id, grant_generation = excluded.grant_generation,
          cloud_authorization_version = excluded.cloud_authorization_version
        where (current.enabled, current.config, current.approved_by, current.execution_mode,
          current.external_account_id, current.grant_generation, current.cloud_authorization_version)
          is distinct from (excluded.enabled, excluded.config, excluded.approved_by, excluded.execution_mode,
          excluded.external_account_id, excluded.grant_generation, excluded.cloud_authorization_version);
      end if;
      if found then
        update public.marketplace_negotiation_jobs set state = 'cancelled',
          error_code = 'settings_changed', updated_at = clock_timestamp()
          where workspace_id = p_workspace_id and connection_id = p_connection_id
            and automated and state in ('queued', 'claimed');
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.marketplace_apply_vinted_automation(uuid, uuid, text) from public, anon, authenticated, service_role;

create or replace function public.marketplace_read_vinted_automation (
  p_workspace_id    uuid,
  p_automation      text,
  p_include_history boolean default true
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_enabled boolean;
  v_config jsonb;
  v_active boolean;
  v_legacy_connections jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
  v_last_checked_at timestamptz;
begin
  if not public.team_can_sell(p_workspace_id)
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid())))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kein Zugriff auf die Vinted-Automatisierungen' using errcode = '42501';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;

  if p_automation = 'favorite_messages' then
    if v_rule.id is null then
      select settings.enabled, settings.config into v_enabled, v_config
        from public.marketplace_favorite_message_settings settings
        where settings.workspace_id = p_workspace_id
        order by settings.enabled desc, settings.activated_at desc nulls last, settings.id desc limit 1;
      select coalesce(jsonb_agg(settings.connection_id), '[]'::jsonb) into v_legacy_connections
        from public.marketplace_favorite_message_settings settings
        join public.marketplace_connections connection on (connection.workspace_id, connection.id, connection.external_account_id)
          = (settings.workspace_id, settings.connection_id, settings.external_account_id)
        where settings.workspace_id = p_workspace_id and settings.enabled;
    end if;
    if p_include_history then
      select max(settings.last_checked_at), coalesce(bool_or(settings.enabled and (
        public.marketplace_cloud_favorite_settings_valid(settings.workspace_id, settings.connection_id)
        or (settings.execution_mode = 'local' and exists (
          select 1 from public.marketplace_local_extension_grants grant_row
          join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (grant_row.workspace_id, grant_row.connection_id)
          where (grant_row.workspace_id, grant_row.connection_id, grant_row.external_account_id, grant_row.grant_generation)
            = (settings.workspace_id, settings.connection_id, settings.external_account_id, settings.grant_generation)
            and connection.external_account_id = grant_row.external_account_id and connection.status = 'connected'
            and connection.execution_mode = 'local' and grant_row.messages_read
            and grant_row.revoked_at is null and grant_row.expires_at > clock_timestamp()
        )))), false) into v_last_checked_at, v_active
        from public.marketplace_favorite_message_settings settings where settings.workspace_id = p_workspace_id;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', event.id, 'title', event.title, 'accountName', connection.display_name, 'eventAt', event.event_at,
        'state', case when event.state = 'sending' and event.lease_expires_at <= now() then 'outcome_unknown' else event.state end,
        'text', event.message_text, 'errorCode', event.error_code,
        'offerState', case when event.offer_state = 'sending' and event.lease_expires_at <= now() then 'outcome_unknown' else event.offer_state end,
        'offerPriceCents', event.offer_price_cents, 'offerErrorCode', event.offer_error_code
      ) order by event.event_at desc, event.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_favorite_message_events where workspace_id = p_workspace_id and origin = 'automation' order by event_at desc, id desc limit 30) event
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (event.workspace_id, event.connection_id);
    end if;
  elsif p_automation = 'negotiation' then
    if v_rule.id is null then
      select settings.enabled, settings.config into v_enabled, v_config
        from public.marketplace_negotiation_settings settings where settings.workspace_id = p_workspace_id
        order by (settings.enabled or (settings.config->>'purchaseEnabled')::boolean) desc,
          settings.updated_at desc, settings.connection_id limit 1;
    end if;
    if p_include_history then
      select exists(select 1 from public.marketplace_negotiation_settings settings
        where settings.workspace_id = p_workspace_id and (settings.enabled or (settings.config->>'purchaseEnabled')::boolean)
        and public.marketplace_automated_negotiation_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
          settings.execution_mode, settings.external_account_id, settings.grant_generation, settings.cloud_authorization_version)) into v_active;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', job.id, 'action', job.action, 'accountName', connection.display_name, 'createdAt', job.created_at, 'errorCode', job.error_code,
        'state', case when job.state = 'sending' and job.lease_expires_at <= now() then 'outcome_unknown' else job.state end
      ) order by job.created_at desc, job.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_negotiation_jobs where workspace_id = p_workspace_id order by created_at desc, id desc limit 50) job
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (job.workspace_id, job.connection_id);
    end if;
  elsif p_automation = 'automatic_messages' then
    if p_include_history then
      select exists(select 1 from public.marketplace_automatic_message_settings settings
        where settings.workspace_id = p_workspace_id and settings.enabled
          and (coalesce((settings.config->'triggers'->'sold'->>'enabled')::boolean, false)
            or coalesce((settings.config->'triggers'->'shipment_sent'->>'enabled')::boolean, false)
            or coalesce((settings.config->'triggers'->'order_completed'->>'enabled')::boolean, false)
            or coalesce((settings.config->'triggers'->'feedback_received'->>'enabled')::boolean, false))
          and public.marketplace_automatic_message_authorized(settings.workspace_id, settings.connection_id, settings.approved_by,
            settings.execution_mode, settings.external_account_id, settings.grant_generation, settings.cloud_authorization_version)) into v_active;
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', job.id, 'triggerEvent', job.trigger_event, 'accountName', connection.display_name,
        'itemTitle', job.item_title, 'text', nullif(job.message_text, ''),
        'createdAt', job.created_at, 'dueAt', job.due_at, 'errorCode', job.error_code,
        'state', case
          when job.state = 'sending' and outbox.lease_expires_at <= now() then 'outcome_unknown'
          else job.state
        end
      ) order by job.created_at desc, job.id desc), '[]'::jsonb) into v_events
        from (select * from public.marketplace_automatic_message_jobs where workspace_id = p_workspace_id order by created_at desc, id desc limit 50) job
        join public.marketplace_connections connection on (connection.workspace_id, connection.id) = (job.workspace_id, job.connection_id)
        left join public.marketplace_local_message_outbox outbox on outbox.id = job.outbox_message_id;
    end if;
  else
    raise exception 'Unbekannte Vinted-Automatisierung' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'ok', true, 'workspaceId', p_workspace_id, 'version', coalesce(v_rule.version, 0),
    'enabled', coalesce(v_rule.enabled, v_enabled, false), 'active', coalesce(v_active, false),
    'config', coalesce(v_rule.config, v_config,
      case p_automation
        when 'negotiation' then public.marketplace_negotiation_default_config()
        when 'automatic_messages' then public.marketplace_automatic_message_default_config()
      end),
    'legacy', v_rule.id is null and v_config is not null, 'legacyEnabledConnectionIds', v_legacy_connections,
    'lastCheckedAt', v_last_checked_at, 'events', v_events
  );
end;
$function$;
revoke all on function public.marketplace_read_vinted_automation(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.marketplace_read_vinted_automation(uuid, text, boolean) to authenticated;

create or replace function public.marketplace_save_vinted_automation (
  p_workspace_id     uuid,
  p_automation       text,
  p_enabled          boolean,
  p_config           jsonb,
  p_expected_version bigint
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_rule public.marketplace_vinted_automation_settings;
  v_connection_id uuid;
  v_exclusions jsonb;
begin
  perform pg_advisory_xact_lock(91731, 1);
  if not (public.marketplace_can_manage(p_workspace_id) or (public.team_can_sell(p_workspace_id)
          and p_automation in ('favorite_messages','negotiation')
          and not coalesce((p_config->>'purchaseEnabled')::boolean,false)))
    or not (public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid()))
        or public.team_seller_valid(p_workspace_id,(select auth.uid())))
    or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kein Zugriff auf die Vinted-Automatisierungen' using errcode = '42501';
  end if;
  if p_enabled is null or p_expected_version is null or p_expected_version < 0
    or not coalesce(case p_automation
      when 'favorite_messages' then public.marketplace_favorite_message_config_valid(p_config - 'excludedConnectionIds')
      when 'negotiation' then public.marketplace_negotiation_config_valid(p_config)
      when 'automatic_messages' then public.marketplace_automatic_message_config_valid(p_config - 'excludedConnectionIds')
    end, false) then
    raise exception 'Ungültige Vinted-Automatisierung' using errcode = '22023';
  end if;
  select * into v_rule from public.marketplace_vinted_automation_settings
    where workspace_id = p_workspace_id and automation = p_automation;
  if coalesce(v_rule.version, 0) <> p_expected_version then
    raise exception 'Einstellung inzwischen geändert' using errcode = '40001';
  end if;
  if p_automation in ('favorite_messages', 'automatic_messages') then
    v_exclusions := coalesce(p_config->'excludedConnectionIds', v_rule.config->'excludedConnectionIds');
    if v_exclusions is not null then
      if jsonb_typeof(v_exclusions) is distinct from 'array' then
        raise exception 'Ungültige Kontenauswahl' using errcode = '22023';
      end if;
      if jsonb_array_length(v_exclusions) > 100 or exists (
        select 1 from jsonb_array_elements(v_exclusions) e(value)
        where jsonb_typeof(e.value) <> 'string'
          or (e.value #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      ) or (select count(distinct value) from jsonb_array_elements(v_exclusions)) <> jsonb_array_length(v_exclusions) then
        raise exception 'Ungültige Kontenauswahl' using errcode = '22023';
      end if;
      if p_config ? 'excludedConnectionIds' and exists (
        select 1 from jsonb_array_elements_text(v_exclusions) e(id)
        where not exists (select 1 from public.marketplace_connections c
          where c.id::text = e.id and c.workspace_id = p_workspace_id and c.marketplace = 'vinted')
          and not coalesce((v_rule.config->'excludedConnectionIds') ? e.id, false)
      ) then
        raise exception 'Ungültige Kontenauswahl' using errcode = '22023';
      end if;
      if jsonb_array_length(v_exclusions) > 0 then
        p_config := jsonb_set(p_config, '{excludedConnectionIds}', v_exclusions);
      else
        p_config := p_config - 'excludedConnectionIds';
      end if;
    end if;
  end if;
  if (v_rule.enabled, v_rule.config) is distinct from (p_enabled, p_config) then
    insert into public.marketplace_vinted_automation_settings as settings (workspace_id, automation, enabled, config)
      values (p_workspace_id, p_automation, p_enabled, p_config)
      on conflict (workspace_id, automation) do update set
        enabled = excluded.enabled, config = excluded.config, version = settings.version + 1;
    for v_connection_id in select id from public.marketplace_connections
      where workspace_id = p_workspace_id and marketplace = 'vinted' order by id
    loop
      perform public.marketplace_apply_vinted_automation(p_workspace_id, v_connection_id, p_automation);
    end loop;
  end if;
  return public.marketplace_read_vinted_automation(p_workspace_id, p_automation);
end;
$function$;
revoke all on function public.marketplace_save_vinted_automation(uuid, text, boolean, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_automation(uuid, text, boolean, jsonb, bigint) to authenticated;

-- Bestehende Kaufnachrichten aus Verhandlung einmalig in den neuen Bereich „Nachrichten“ übernehmen.
do $$
declare
  v_row record;
  v_steps jsonb;
  v_base_delay integer;
  v_first_delay integer;
  v_enabled boolean;
  v_config jsonb;
  v_connection_id uuid;
begin
  for v_row in
    select s.workspace_id, s.config
    from public.marketplace_vinted_automation_settings s
    where s.automation = 'negotiation'
      and ((s.config->>'purchaseEnabled')::boolean
        or jsonb_array_length(coalesce(s.config->'messages'->'purchased', '[]'::jsonb)) > 0)
      and not exists (
        select 1 from public.marketplace_vinted_automation_settings existing
        where existing.workspace_id = s.workspace_id and existing.automation = 'automatic_messages'
      )
  loop
    v_enabled := coalesce((v_row.config->>'purchaseEnabled')::boolean, false);
    v_steps := coalesce(v_row.config->'messages'->'purchased', '[]'::jsonb);
    v_base_delay := coalesce((v_row.config->>'delaySeconds')::integer, 0);
    if jsonb_array_length(v_steps) > 0 and v_base_delay > 0 then
      v_first_delay := least(604800, coalesce((v_steps->0->>'delaySeconds')::integer, 0) + v_base_delay);
      v_steps := jsonb_set(v_steps, '{0,delaySeconds}', to_jsonb(v_first_delay));
    end if;
    v_config := jsonb_set(
      jsonb_set(public.marketplace_automatic_message_default_config(), '{triggers,sold,enabled}', to_jsonb(v_enabled)),
      '{triggers,sold,steps}',
      v_steps
    );
    if public.marketplace_automatic_message_config_valid(v_config) then
      insert into public.marketplace_vinted_automation_settings(workspace_id, automation, enabled, config)
      values (v_row.workspace_id, 'automatic_messages', v_enabled, v_config)
      on conflict (workspace_id, automation) do nothing;

      update public.marketplace_vinted_automation_settings
        set config = jsonb_set(config, '{purchaseEnabled}', 'false'::jsonb), version = version + 1
      where workspace_id = v_row.workspace_id and automation = 'negotiation'
        and (config->>'purchaseEnabled')::boolean;

      for v_connection_id in
        select id from public.marketplace_connections
        where workspace_id = v_row.workspace_id and marketplace = 'vinted' order by id
      loop
        perform public.marketplace_apply_vinted_automation(v_row.workspace_id, v_connection_id, 'automatic_messages');
        perform public.marketplace_apply_vinted_automation(v_row.workspace_id, v_connection_id, 'negotiation');
      end loop;
    end if;
  end loop;
end $$;
