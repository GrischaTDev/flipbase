-- Dauerhafte Favoritenmeldungen aus tatsächlich übernommenen Inseratbeobachtungen.
-- Betroffen: neue Meldungs-/Einstellungs-/Ereignistabellen sowie interne Inseratfassung.
create table public.marketplace_favorite_notification_settings (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  enabled boolean not null default true,
  version bigint not null default 1 check (version > 0),
  baseline_pending boolean not null default true,
  native_baseline_at timestamptz,
  native_baseline_version bigint,
  native_baseline_owner_id text,
  native_last_checked_at timestamptz,
  unique (workspace_id, connection_id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade
);
comment on table public.marketplace_favorite_notification_settings is 'Kontoweise In-App-Favoritenmeldungen ohne Ton; erste Beobachtung nach Aktivierung setzt nur die Basis.';

create table public.marketplace_favorite_notifications (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  observed_at timestamptz not null check (isfinite(observed_at)),
  read boolean not null default false,
  native_shadowed boolean not null default false,
  unique (workspace_id, connection_id, observed_at),
  unique (workspace_id, connection_id, id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade
);
comment on table public.marketplace_favorite_notifications is 'Eine dauerhafte Glockenmeldung pro Konto und übernommenem Beobachtungsbatch; Lesestatus gilt workspaceweit.';
create index marketplace_favorite_notifications_feed on public.marketplace_favorite_notifications(workspace_id, observed_at desc, id desc);
create index marketplace_favorite_notifications_unread on public.marketplace_favorite_notifications(workspace_id) where not read;

create table public.marketplace_favorite_notification_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  notification_id bigint not null,
  entry_id uuid not null,
  external_listing_id text not null,
  title text not null,
  previous_favorites bigint not null check (previous_favorites >= 0 and previous_favorites <= 9007199254740991),
  favorites bigint not null check (favorites > previous_favorites and favorites <= 9007199254740991),
  previous_observed_at timestamptz,
  native_shadowed boolean not null default false,
  observed_at timestamptz not null check (isfinite(observed_at)),
  setting_version bigint not null check (setting_version > 0),
  unique (workspace_id, connection_id, external_listing_id, observed_at),
  foreign key (workspace_id, connection_id, notification_id) references public.marketplace_favorite_notifications(workspace_id, connection_id, id) on delete cascade
);
comment on table public.marketplace_favorite_notification_events is 'Bekannte Nettoanstiege akzeptierter Inseratzeilen; Eintragskennung bleibt auch bei später entferntem Inserat für Direktlinks erhalten.';
create index marketplace_favorite_notification_events_summary on public.marketplace_favorite_notification_events(workspace_id, connection_id, notification_id, id);

-- Die native Vinted-Meldung ist der Beleg für genau einen Interessenten und Artikel.
-- Dieser Speicher besitzt keine Nachrichtenvorlagen, Claims oder Versandbefugnisse.
create table public.marketplace_native_favorite_notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  connection_id uuid not null,
  external_event_id uuid not null,
  owner_account_id text not null,
  entry_id uuid not null,
  item_id text not null check (item_id ~ '^[1-9][0-9]{0,31}$'),
  actor_id text check (actor_id ~ '^[1-9][0-9]{0,31}$'),
  actor_name text check (actor_name is null or (char_length(btrim(actor_name)) between 1 and 120 and actor_name !~ '[\x00-\x1f\x7f]')),
  actor_avatar_url text check (actor_avatar_url is null or (char_length(actor_avatar_url) <= 2048 and actor_avatar_url ~ '^https://')),
  actor_last_active_at timestamptz check (actor_last_active_at is null or isfinite(actor_last_active_at)),
  actor_feedback_count integer check (actor_feedback_count is null or actor_feedback_count >= 0),
  actor_feedback_reputation numeric check (actor_feedback_reputation is null or actor_feedback_reputation between 0 and 1),
  title text not null,
  event_at timestamptz not null check (isfinite(event_at)),
  read boolean not null default false,
  cleared boolean not null default false,
  evidence_conflict boolean not null default false,
  check (cleared = (actor_id is null)),
  unique (workspace_id, connection_id, external_event_id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade
);
comment on table public.marketplace_native_favorite_notifications is 'Kontoidentifizierte, lesend importierte einzelne Vinted-Favoritenmeldungen; nie Versandaufträge.';
create index marketplace_native_favorite_notifications_feed on public.marketplace_native_favorite_notifications(workspace_id,event_at desc,id desc) where not cleared;
alter table public.marketplace_native_favorite_notifications enable row level security;
revoke all on public.marketplace_native_favorite_notifications from public, anon, authenticated;
grant select on public.marketplace_native_favorite_notifications to authenticated;
grant all on public.marketplace_native_favorite_notifications to service_role;
create policy "Administrators read their native favorite notifications" on public.marketplace_native_favorite_notifications for select to authenticated using (
  not cleared and public.marketplace_can_manage(workspace_id)
  and exists(select 1 from public.marketplace_connections c
    where (c.workspace_id,c.id,c.external_account_id)=(marketplace_native_favorite_notifications.workspace_id,marketplace_native_favorite_notifications.connection_id,marketplace_native_favorite_notifications.owner_account_id))
);
create policy "Worker reads native favorite notifications" on public.marketplace_native_favorite_notifications for select to service_role using (true);
create policy "Worker inserts native favorite notifications" on public.marketplace_native_favorite_notifications for insert to service_role with check (true);
create policy "Worker updates native favorite notifications" on public.marketplace_native_favorite_notifications for update to service_role using (true) with check (true);
create policy "Worker deletes native favorite notifications" on public.marketplace_native_favorite_notifications for delete to service_role using (true);

-- Die Fassung gehört zur internen Meldungsbasis, nicht zu Vinted-Merkmalen im JSON.
-- Teilabrufe dürfen nach Aktivierung später erstmals wieder auftauchende alte
-- Inserate nicht mit historischen Anstiegen melden.
alter table public.marketplace_account_entries add column favorite_notification_version bigint;
comment on column public.marketplace_account_entries.favorite_notification_version is 'Einstellungsfassung der letzten akzeptierten Inseratbeobachtung; verhindert nachträgliche Meldungen nach Teilabrufen.';

alter table public.marketplace_favorite_notification_settings enable row level security;
alter table public.marketplace_favorite_notifications enable row level security;
alter table public.marketplace_favorite_notification_events enable row level security;
revoke all on public.marketplace_favorite_notification_settings, public.marketplace_favorite_notifications, public.marketplace_favorite_notification_events from public, anon, authenticated;
grant select on public.marketplace_favorite_notification_settings, public.marketplace_favorite_notifications, public.marketplace_favorite_notification_events to authenticated;
grant all on public.marketplace_favorite_notification_settings, public.marketplace_favorite_notifications, public.marketplace_favorite_notification_events to service_role;
revoke all on sequence public.marketplace_favorite_notification_settings_id_seq, public.marketplace_favorite_notifications_id_seq, public.marketplace_favorite_notification_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.marketplace_favorite_notification_settings_id_seq, public.marketplace_favorite_notifications_id_seq, public.marketplace_favorite_notification_events_id_seq to service_role;

create policy "Administrators read favorite settings" on public.marketplace_favorite_notification_settings for select to authenticated using (public.marketplace_can_manage(workspace_id));
create policy "Worker reads favorite settings" on public.marketplace_favorite_notification_settings for select to service_role using (true);
create policy "Worker inserts favorite settings" on public.marketplace_favorite_notification_settings for insert to service_role with check (true);
create policy "Worker updates favorite settings" on public.marketplace_favorite_notification_settings for update to service_role using (true) with check (true);
create policy "Worker deletes favorite settings" on public.marketplace_favorite_notification_settings for delete to service_role using (true);
create policy "Administrators read favorite notifications" on public.marketplace_favorite_notifications for select to authenticated using (public.marketplace_can_manage(workspace_id));
create policy "Worker reads favorite notifications" on public.marketplace_favorite_notifications for select to service_role using (true);
create policy "Worker inserts favorite notifications" on public.marketplace_favorite_notifications for insert to service_role with check (true);
create policy "Worker updates favorite notifications" on public.marketplace_favorite_notifications for update to service_role using (true) with check (true);
create policy "Worker deletes favorite notifications" on public.marketplace_favorite_notifications for delete to service_role using (true);
create policy "Administrators read favorite events" on public.marketplace_favorite_notification_events for select to authenticated using (public.marketplace_can_manage(workspace_id));
create policy "Worker reads favorite events" on public.marketplace_favorite_notification_events for select to service_role using (true);
create policy "Worker inserts favorite events" on public.marketplace_favorite_notification_events for insert to service_role with check (true);
create policy "Worker updates favorite events" on public.marketplace_favorite_notification_events for update to service_role using (true) with check (true);
create policy "Worker deletes favorite events" on public.marketplace_favorite_notification_events for delete to service_role using (true);

create or replace function public.marketplace_preserve_favorite_notification_scope()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.workspace_id is distinct from old.workspace_id or new.connection_id is distinct from old.connection_id then
    raise exception 'Meldungszuordnung darf nicht geändert werden' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger marketplace_preserve_favorite_settings_scope before update on public.marketplace_favorite_notification_settings for each row execute function public.marketplace_preserve_favorite_notification_scope();
create trigger marketplace_preserve_favorite_notifications_scope before update on public.marketplace_favorite_notifications for each row execute function public.marketplace_preserve_favorite_notification_scope();
create trigger marketplace_preserve_favorite_events_scope before update on public.marketplace_favorite_notification_events for each row execute function public.marketplace_preserve_favorite_notification_scope();

create or replace function public.marketplace_known_favorite_count(p_body jsonb)
returns bigint language plpgsql immutable security invoker set search_path = '' as $$
declare v_count numeric;
begin
  if jsonb_typeof(p_body->'metrics'->'favorites') is distinct from 'number' then return null; end if;
  v_count := (p_body->'metrics'->>'favorites')::numeric;
  if v_count < 0 or v_count > 9007199254740991 or trunc(v_count) <> v_count then return null; end if;
  return v_count::bigint;
end;
$$;

-- Nur die Import-RPC darf diesen transaktionslokalen Kontext vorbereiten.
-- Sie hält bereits dieselbe Kontosperre wie der Einstellungswechsel.
create or replace function public.marketplace_prepare_favorite_import(p_workspace_id uuid, p_connection_id uuid, p_observed_at timestamptz)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare v_version bigint;
begin
  insert into public.marketplace_favorite_notification_settings(workspace_id, connection_id)
    values(p_workspace_id, p_connection_id) on conflict (workspace_id, connection_id) do nothing;
  select version into v_version from public.marketplace_favorite_notification_settings
    where workspace_id = p_workspace_id and connection_id = p_connection_id for update;
  perform set_config('flipbase.favorite_notification_import', jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'observedAt',p_observed_at,'version',v_version)::text, true);
end;
$$;

create or replace function public.marketplace_stamp_favorite_notification_version()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
declare v_context jsonb;
begin
  v_context := nullif(current_setting('flipbase.favorite_notification_import',true),'')::jsonb;
  if new.kind = 'publication' and v_context->>'workspaceId' = new.workspace_id::text
    and v_context->>'connectionId' = new.connection_id::text
    and (v_context->>'observedAt')::timestamptz = new.observed_at then
    new.favorite_notification_version := (v_context->>'version')::bigint;
  end if;
  return new;
end;
$$;
create trigger marketplace_stamp_favorite_notification_version before insert or update on public.marketplace_account_entries for each row execute function public.marketplace_stamp_favorite_notification_version();

-- AFTER UPDATE läuft ausschließlich für Zeilen, die der bedingte Upsert wirklich
-- übernommen hat; der BEFORE-Trigger allein würde auch verworfene INSERT-Versuche sehen.
create or replace function public.marketplace_record_favorite_notification_event()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
declare v_context jsonb; v_setting public.marketplace_favorite_notification_settings;
  v_previous bigint; v_favorites bigint; v_notification_id bigint;
begin
  v_context := nullif(current_setting('flipbase.favorite_notification_import',true),'')::jsonb;
  if old.kind <> 'publication' or new.kind <> 'publication' or new.observed_at <= old.observed_at
    or new.workspace_id is distinct from old.workspace_id or new.connection_id is distinct from old.connection_id or new.external_id is distinct from old.external_id
    or v_context is null or v_context->>'workspaceId' <> new.workspace_id::text
    or v_context->>'connectionId' <> new.connection_id::text
    or (v_context->>'observedAt')::timestamptz <> new.observed_at then return new; end if;
  select * into v_setting from public.marketplace_favorite_notification_settings
    where workspace_id = new.workspace_id and connection_id = new.connection_id;
  if not found or not v_setting.enabled or v_setting.baseline_pending
    or v_setting.version is distinct from (v_context->>'version')::bigint
    or old.favorite_notification_version is distinct from v_setting.version then return new; end if;
  -- Sobald die native Einzelquelle für dieses Konto aktiv ist, erzeugt der Zählervergleich keine zweite Meldung mehr.
  if v_setting.native_baseline_at is not null
    and v_setting.native_baseline_version = v_setting.version
    and exists (
      select 1 from public.marketplace_connections c
      where (c.workspace_id, c.id, c.external_account_id) = (new.workspace_id, new.connection_id, v_setting.native_baseline_owner_id)
    ) then return new; end if;
  v_previous := public.marketplace_known_favorite_count(old.body);
  v_favorites := public.marketplace_known_favorite_count(new.body);
  if v_previous is null or v_favorites is null or v_favorites <= v_previous then return new; end if;
  insert into public.marketplace_favorite_notifications(workspace_id,connection_id,observed_at)
    values(new.workspace_id,new.connection_id,new.observed_at)
    on conflict (workspace_id,connection_id,observed_at) do nothing returning id into v_notification_id;
  if v_notification_id is not null then
    perform set_config('flipbase.favorite_notification_import',(v_context||jsonb_build_object('notificationId',v_notification_id))::text,true);
  else
    select id into v_notification_id from public.marketplace_favorite_notifications
      where workspace_id = new.workspace_id and connection_id = new.connection_id and observed_at = new.observed_at;
  end if;
  insert into public.marketplace_favorite_notification_events(workspace_id,connection_id,notification_id,entry_id,external_listing_id,title,previous_favorites,favorites,previous_observed_at,observed_at,setting_version)
    values(new.workspace_id,new.connection_id,v_notification_id,new.id,new.external_id,coalesce(new.body->>'title','Inserat'),v_previous,v_favorites,old.observed_at,new.observed_at,v_setting.version)
    on conflict (workspace_id,connection_id,external_listing_id,observed_at) do nothing;
  return new;
end;
$$;
create trigger marketplace_record_favorite_notification_event after update on public.marketplace_account_entries for each row execute function public.marketplace_record_favorite_notification_event();

create or replace function public.marketplace_finalize_favorite_import(p_workspace_id uuid, p_connection_id uuid, p_observed_at timestamptz, p_publications_success boolean)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare v_context jsonb; v_notification_id bigint;
begin
  v_context := nullif(current_setting('flipbase.favorite_notification_import',true),'')::jsonb;
  if p_publications_success then
    update public.marketplace_favorite_notification_settings set baseline_pending = false
      where workspace_id = p_workspace_id and connection_id = p_connection_id and enabled
        and version = (v_context->>'version')::bigint;
  end if;
  if exists(select 1 from public.marketplace_favorite_notifications where workspace_id = p_workspace_id and connection_id = p_connection_id and observed_at = p_observed_at) then
    -- Ausschließlich Invalidierung: keine Inserat-, Konto- oder Kennzahlendetails.
    if v_context->>'workspaceId'=p_workspace_id::text and v_context->>'connectionId'=p_connection_id::text and (v_context->>'observedAt')::timestamptz=p_observed_at then
        select id into v_notification_id from public.marketplace_favorite_notifications where workspace_id=p_workspace_id and connection_id=p_connection_id and observed_at=p_observed_at;
      if v_context->>'notificationId'=v_notification_id::text then
        perform public.web_push_enqueue_event('vinted-favorites:'||v_notification_id::text,p_workspace_id,'favorite',p_connection_id,jsonb_build_object('kind','vinted_favorites','connectionId',p_connection_id));
      end if;
    end if;
    perform realtime.send('{}'::jsonb,'favorite_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_notifications',true);
  end if;
  perform set_config('flipbase.favorite_notification_import','',true);
end;
$$;

create or replace function public.marketplace_read_favorite_notification_settings(p_workspace_id uuid, p_connection_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_setting public.marketplace_favorite_notification_settings;
begin
  if not public.marketplace_can_manage(p_workspace_id) or not exists(select 1 from public.marketplace_connections where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted') then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  select * into v_setting from public.marketplace_favorite_notification_settings where workspace_id = p_workspace_id and connection_id = p_connection_id;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id,'enabled',coalesce(v_setting.enabled,true),'version',coalesce(v_setting.version,0));
end;
$$;

-- SECURITY DEFINER ist nur für kontrollierte Einstellungen nötig; direkte
-- Client-Schreibrechte würden Importfassungen und Ausgangsbasis manipulierbar machen.
create or replace function public.marketplace_set_favorite_notification_settings(p_workspace_id uuid, p_connection_id uuid, p_enabled boolean, p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_setting public.marketplace_favorite_notification_settings;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  perform 1 from public.marketplace_connections where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_enabled is null or p_expected_version is null or p_expected_version < 0 then raise exception 'Ungültige Meldungseinstellung' using errcode = '22023'; end if;
  select * into v_setting from public.marketplace_favorite_notification_settings where workspace_id = p_workspace_id and connection_id = p_connection_id for update;
  if coalesce(v_setting.version,0) <> p_expected_version then raise exception 'Meldungseinstellung wurde zwischenzeitlich geändert' using errcode = '40001'; end if;
  if not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if v_setting.id is null then
    insert into public.marketplace_favorite_notification_settings(workspace_id,connection_id,enabled) values(p_workspace_id,p_connection_id,p_enabled);
  elsif v_setting.enabled <> p_enabled then
    update public.marketplace_favorite_notification_settings set enabled = p_enabled, version = version + 1, baseline_pending = true where id = v_setting.id;
  end if;
  perform public.marketplace_share_notification_preferences(p_workspace_id,'favorites',jsonb_build_object('favorites',p_enabled),p_connection_id);
  return public.marketplace_read_favorite_notification_settings(p_workspace_id,p_connection_id);
end;
$$;

create or replace function public.marketplace_native_favorites_read_enabled(p_workspace_id uuid, p_connection_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.marketplace_connections c
    left join public.marketplace_favorite_notification_settings s on (s.workspace_id,s.connection_id)=(c.workspace_id,c.id)
    where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted'
      and c.external_account_id is not null and c.status='connected'
      and coalesce(s.enabled,true)
  );
$$;
revoke all on function public.marketplace_native_favorites_read_enabled(uuid,uuid) from public, anon, authenticated;
grant execute on function public.marketplace_native_favorites_read_enabled(uuid,uuid) to service_role;

create or replace function public.marketplace_record_native_favorite_notifications(p_workspace_id uuid, p_connection_id uuid, p_external_account_id text, p_events jsonb)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_settings public.marketplace_favorite_notification_settings;
  v_event jsonb;
  v_at timestamptz;
  v_actor_name text;
  v_actor_avatar_url text;
  v_actor_last_active_at timestamptz;
  v_actor_feedback_count integer;
  v_actor_feedback_reputation numeric;
  v_native_id uuid;
  v_was_inserted boolean;
  v_inserted integer := 0;
  v_rowcount integer;
  v_now timestamptz := clock_timestamp();
begin
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>200
    or octet_length(p_events::text)>262144 then raise exception 'Ungültige Favoritenmeldungen' using errcode='22023'; end if;
  if not exists (select 1 from public.marketplace_connections c where (c.workspace_id,c.id)=(p_workspace_id,p_connection_id)
    and c.marketplace='vinted' and c.external_account_id=p_external_account_id
    and c.status='connected') then return; end if;
  insert into public.marketplace_favorite_notification_settings(workspace_id,connection_id)
    values(p_workspace_id,p_connection_id) on conflict(workspace_id,connection_id) do nothing;
  select * into v_settings from public.marketplace_favorite_notification_settings
    where (workspace_id,connection_id)=(p_workspace_id,p_connection_id) for update;
  if not v_settings.enabled then return; end if;
  if v_settings.native_baseline_at is null or v_settings.native_baseline_version is distinct from v_settings.version
    or v_settings.native_baseline_owner_id is distinct from p_external_account_id then
    update public.marketplace_favorite_notification_settings set native_baseline_at=v_now,native_baseline_version=version,native_baseline_owner_id=p_external_account_id,native_last_checked_at=v_now where id=v_settings.id;
    return;
  end if;
  for v_event in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(v_event) is distinct from 'object'
      or coalesce(v_event->>'externalId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(v_event->>'actorId','') !~ '^[1-9][0-9]{0,31}$'
      or coalesce(v_event->>'itemId','') !~ '^[1-9][0-9]{0,31}$'
      or (v_event->>'actorId')=p_external_account_id
      or coalesce(v_event->>'eventAt','') !~ '^\d{4}-\d{2}-\d{2}T' then continue; end if;
    begin
      v_at:=(v_event->>'eventAt')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
      continue;
    end;
    if not isfinite(v_at) or v_at<=greatest(v_settings.native_baseline_at,v_now-interval '30 days') or v_at>v_now+interval '1 minute' then continue; end if;
    v_actor_name := null;
    if jsonb_typeof(v_event->'actorName') = 'string' then
      v_actor_name := btrim(v_event->>'actorName');
      if char_length(v_actor_name) not between 1 and 120 or v_actor_name ~ '[\x00-\x1f\x7f]' then
        v_actor_name := null;
      end if;
    end if;
    v_actor_avatar_url := null;
    if jsonb_typeof(v_event->'actorAvatarUrl') = 'string'
      and char_length(v_event->>'actorAvatarUrl') <= 2048
      and (v_event->>'actorAvatarUrl') ~ '^https://'
      and (v_event->>'actorAvatarUrl') !~ '[\x00-\x1f\x7f]' then
      v_actor_avatar_url := v_event->>'actorAvatarUrl';
    end if;
    v_actor_last_active_at := null;
    if jsonb_typeof(v_event->'actorLastActiveAt') = 'string'
      and (v_event->>'actorLastActiveAt') ~ '^\d{4}-\d{2}-\d{2}T' then
      begin
        v_actor_last_active_at := (v_event->>'actorLastActiveAt')::timestamptz;
        if not isfinite(v_actor_last_active_at) then v_actor_last_active_at := null; end if;
      exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
        v_actor_last_active_at := null;
      end;
    end if;
    v_actor_feedback_count := null;
    if jsonb_typeof(v_event->'actorFeedbackCount') = 'number' then
      begin
        if (v_event->>'actorFeedbackCount')::numeric = trunc((v_event->>'actorFeedbackCount')::numeric)
          and (v_event->>'actorFeedbackCount')::numeric between 0 and 10000000 then
          v_actor_feedback_count := (v_event->>'actorFeedbackCount')::integer;
        end if;
      exception when numeric_value_out_of_range or invalid_text_representation then
        v_actor_feedback_count := null;
      end;
    end if;
    v_actor_feedback_reputation := null;
    if jsonb_typeof(v_event->'actorFeedbackReputation') = 'number' then
      begin
        if (v_event->>'actorFeedbackReputation')::numeric between 0 and 1 then
          v_actor_feedback_reputation := (v_event->>'actorFeedbackReputation')::numeric;
        end if;
      exception when numeric_value_out_of_range or invalid_text_representation then
        v_actor_feedback_reputation := null;
      end;
    end if;
    v_native_id := null;
    v_was_inserted := false;
    insert into public.marketplace_native_favorite_notifications as saved(
      workspace_id,connection_id,external_event_id,owner_account_id,entry_id,item_id,actor_id,
      actor_name,actor_avatar_url,actor_last_active_at,actor_feedback_count,actor_feedback_reputation,title,event_at
    )
    select p_workspace_id,p_connection_id,(v_event->>'externalId')::uuid,p_external_account_id,p.id,p.external_id,v_event->>'actorId',
      v_actor_name,v_actor_avatar_url,v_actor_last_active_at,v_actor_feedback_count,v_actor_feedback_reputation,coalesce(p.body->>'title','Inserat'),v_at
    from public.marketplace_account_entries p where (p.workspace_id,p.connection_id)=(p_workspace_id,p_connection_id)
      and p.kind='publication' and p.external_id=v_event->>'itemId'
    on conflict (workspace_id,connection_id,external_event_id) do update set
      evidence_conflict = case
        when (saved.owner_account_id,saved.item_id,saved.actor_id)<>(excluded.owner_account_id,excluded.item_id,excluded.actor_id) then true
        else saved.evidence_conflict end,
      actor_name = case
        when (saved.owner_account_id,saved.item_id,saved.actor_id)=(excluded.owner_account_id,excluded.item_id,excluded.actor_id)
          then coalesce(saved.actor_name,excluded.actor_name)
        else saved.actor_name end,
      actor_avatar_url = case
        when (saved.owner_account_id,saved.item_id,saved.actor_id)=(excluded.owner_account_id,excluded.item_id,excluded.actor_id)
          then coalesce(saved.actor_avatar_url,excluded.actor_avatar_url)
        else saved.actor_avatar_url end,
      actor_last_active_at = case
        when (saved.owner_account_id,saved.item_id,saved.actor_id)=(excluded.owner_account_id,excluded.item_id,excluded.actor_id)
          then coalesce(saved.actor_last_active_at,excluded.actor_last_active_at)
        else saved.actor_last_active_at end,
      actor_feedback_count = case
        when (saved.owner_account_id,saved.item_id,saved.actor_id)=(excluded.owner_account_id,excluded.item_id,excluded.actor_id)
          then coalesce(saved.actor_feedback_count,excluded.actor_feedback_count)
        else saved.actor_feedback_count end,
      actor_feedback_reputation = case
        when (saved.owner_account_id,saved.item_id,saved.actor_id)=(excluded.owner_account_id,excluded.item_id,excluded.actor_id)
          then coalesce(saved.actor_feedback_reputation,excluded.actor_feedback_reputation)
        else saved.actor_feedback_reputation end
      where not saved.cleared and not saved.evidence_conflict
        and (
          (saved.owner_account_id,saved.item_id,saved.actor_id)<>(excluded.owner_account_id,excluded.item_id,excluded.actor_id)
          or (saved.actor_name is null and excluded.actor_name is not null)
          or (saved.actor_avatar_url is null and excluded.actor_avatar_url is not null)
          or (saved.actor_last_active_at is null and excluded.actor_last_active_at is not null)
          or (saved.actor_feedback_count is null and excluded.actor_feedback_count is not null)
          or (saved.actor_feedback_reputation is null and excluded.actor_feedback_reputation is not null)
        )
    returning id, (xmax = 0) into v_native_id, v_was_inserted;
    if v_native_id is not null then
      v_inserted := v_inserted + 1;
      if v_was_inserted then
        perform public.web_push_enqueue_event(
          'vinted-native-favorite:' || v_native_id::text,
          p_workspace_id,
          'favorite',
          p_connection_id,
          jsonb_build_object('kind', 'vinted_favorites', 'connectionId', p_connection_id)
        );
      end if;
    end if;
  end loop;
  -- Gelöschte Ereignisse innerhalb des Importfensters bleiben als Deduplizierbeleg bestehen.
  delete from public.marketplace_native_favorite_notifications where (workspace_id,connection_id)=(p_workspace_id,p_connection_id)
    and cleared and event_at<=v_now-interval '30 days';
  -- Bestehende zählerbasierte Altzeilen übergeben ihren Lesestatus an die Einzelmeldung und verschwinden danach dauerhaft aus der Glocke.
  with matches as (
    select e.id as event_id, f.id as native_id, n.read
    from public.marketplace_favorite_notifications n
    join public.marketplace_favorite_notification_events e
      on (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.id)
    join public.marketplace_native_favorite_notifications f
      on (f.workspace_id,f.connection_id,f.owner_account_id,f.item_id)=
         (e.workspace_id,e.connection_id,p_external_account_id,e.external_listing_id)
      and f.event_at>=greatest(v_settings.native_baseline_at,coalesce(e.previous_observed_at,e.observed_at)-interval '15 minutes',v_now-interval '30 minutes')
      and f.event_at<=e.observed_at+interval '2 minutes'
    where (n.workspace_id,n.connection_id)=(p_workspace_id,p_connection_id) and not n.native_shadowed
      and not e.native_shadowed
      and e.setting_version=v_settings.version
      and n.observed_at>greatest(v_settings.native_baseline_at,v_now-interval '30 minutes')
      and n.observed_at<=v_now
  )
  update public.marketplace_native_favorite_notifications f set read=true
  from matches m where f.id=m.native_id and m.read and not f.read;
  update public.marketplace_favorite_notification_events e set native_shadowed=true
  where (e.workspace_id,e.connection_id)=(p_workspace_id,p_connection_id)
    and not e.native_shadowed
    and e.setting_version=v_settings.version;
  update public.marketplace_favorite_notifications n set native_shadowed=true
  where (n.workspace_id,n.connection_id)=(p_workspace_id,p_connection_id)
    and not n.native_shadowed
    and not exists (
      select 1 from public.marketplace_favorite_notification_events e
      where (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.id)
        and not e.native_shadowed
    );
  get diagnostics v_rowcount = row_count;
  v_inserted:=v_inserted+v_rowcount;
  update public.marketplace_favorite_notification_settings set native_last_checked_at=v_now where id=v_settings.id;
  if v_inserted>0 then perform realtime.send('{}'::jsonb,'favorite_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_notifications',true); end if;
end;
$$;
revoke all on function public.marketplace_record_native_favorite_notifications(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_record_native_favorite_notifications(uuid,uuid,text,jsonb) to service_role;

create or replace function public.marketplace_read_favorite_notifications(p_workspace_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_items jsonb; v_unread bigint;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  with sources as (
    select n.id::text as id,n.id as legacy_id,null::uuid as native_id,n.workspace_id,n.connection_id,n.observed_at,n.read
    from public.marketplace_favorite_notifications n
    where n.workspace_id=p_workspace_id and not n.native_shadowed
      and not exists (
        select 1 from public.marketplace_favorite_notification_settings s
        join public.marketplace_connections c on (c.workspace_id,c.id)=(s.workspace_id,s.connection_id)
        where (s.workspace_id,s.connection_id)=(n.workspace_id,n.connection_id)
          and s.native_baseline_at is not null
          and s.native_baseline_version=s.version
          and s.native_baseline_owner_id=c.external_account_id
      )
    union all
    select 'native:'||f.id::text,null::bigint,f.id,f.workspace_id,f.connection_id,f.event_at,f.read
    from public.marketplace_native_favorite_notifications f join public.marketplace_connections c
      on (c.workspace_id,c.id,c.external_account_id)=(f.workspace_id,f.connection_id,f.owner_account_id)
    where f.workspace_id=p_workspace_id and not f.cleared
  ), latest as (
    select s.*, c.display_name,c.status from sources s
    join public.marketplace_connections c on (c.workspace_id,c.id)=(s.workspace_id,s.connection_id) and c.marketplace='vinted'
    order by s.observed_at desc,s.id desc limit 50
  ), chats as materialized (
    -- Die Leserechte nur einmal je Gespräch prüfen, nicht erneut für jede Meldung.
    select id, connection_id, external_id, body->>'partnerId' as partner_id, body->>'itemId' as item_id
    from public.marketplace_account_entries
    where workspace_id=p_workspace_id and kind='conversation'
      and connection_id in (select connection_id from latest where native_id is not null)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'connectionId',n.connection_id,'accountName',n.display_name,'observedAt',n.observed_at,'read',n.read,
    'listings',case when f.id is not null then jsonb_build_array(jsonb_build_object('entryId',f.entry_id,'title',f.title,'previousFavorites',0,'favorites',1))
      else coalesce((select jsonb_agg(jsonb_build_object('entryId',e.entry_id,'title',e.title,'previousFavorites',e.previous_favorites,'favorites',e.favorites) order by e.id)
        from public.marketplace_favorite_notification_events e where (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.legacy_id) and not e.native_shadowed),'[]'::jsonb) end,
    'nativeFavorite',case when f.id is not null and not f.evidence_conflict then jsonb_build_object(
      'itemId',f.item_id,
      'actorId',f.actor_id,
      'actorName',f.actor_name,
      'actorAvatarUrl',f.actor_avatar_url,
      'conversationId',coalesce(
        (select case when count(*)=1 then min(chat.id::text) end from chats chat
          where chat.connection_id=n.connection_id and chat.partner_id=f.actor_id and chat.item_id=f.item_id),
        (select case when count(*)=1 then min(chat.id::text) end from chats chat
          where chat.connection_id=n.connection_id and chat.partner_id=f.actor_id and chat.item_id is null)
      )
    ) end) order by n.observed_at desc,n.id desc),'[]'::jsonb), (select count(*) from sources where not read)
    into v_items,v_unread from latest n left join public.marketplace_native_favorite_notifications f on (f.workspace_id,f.connection_id,f.id)=(n.workspace_id,n.connection_id,n.native_id);
  return jsonb_build_object('workspaceId',p_workspace_id,'items',v_items,'unreadCount',v_unread);
end;
$$;

-- Der kontrollierte Schreibweg erlaubt ausschließlich gelesen markieren/löschen.
-- Ereignisdetails und Zuordnung bleiben für Browserclients unveränderbar.
create or replace function public.marketplace_mark_favorite_notifications(p_workspace_id uuid, p_notification_id text default null, p_clear boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_legacy_changed boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id)
    or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_clear is null then raise exception 'Ungültige Meldungsaktion' using errcode = '22023'; end if;
  if p_clear then
    delete from public.marketplace_favorite_notifications where workspace_id = p_workspace_id and (p_notification_id is null or id::text = p_notification_id);
  else
    update public.marketplace_favorite_notifications set read = true where workspace_id = p_workspace_id and not read and (p_notification_id is null or id::text = p_notification_id);
  end if;
  v_legacy_changed:=found;
  update public.marketplace_native_favorite_notifications
    set read=true,cleared=p_clear,
      actor_id=case when p_clear then null else actor_id end,
      actor_name=case when p_clear then null else actor_name end,
      actor_avatar_url=case when p_clear then null else actor_avatar_url end,
      actor_last_active_at=case when p_clear then null else actor_last_active_at end,
      actor_feedback_count=case when p_clear then null else actor_feedback_count end,
      actor_feedback_reputation=case when p_clear then null else actor_feedback_reputation end
    where workspace_id=p_workspace_id and not cleared and (p_clear or not read)
      and (p_notification_id is null or 'native:'||id::text=p_notification_id);
  if found or v_legacy_changed then perform realtime.send('{}'::jsonb,'favorite_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_notifications',true); end if;
  return jsonb_build_object('ok',true);
end;
$$;

revoke all on function public.marketplace_preserve_favorite_notification_scope(), public.marketplace_known_favorite_count(jsonb), public.marketplace_stamp_favorite_notification_version(), public.marketplace_record_favorite_notification_event(), public.marketplace_prepare_favorite_import(uuid,uuid,timestamptz), public.marketplace_finalize_favorite_import(uuid,uuid,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.marketplace_known_favorite_count(jsonb), public.marketplace_prepare_favorite_import(uuid,uuid,timestamptz), public.marketplace_finalize_favorite_import(uuid,uuid,timestamptz,boolean) to service_role;
revoke all on function public.marketplace_read_favorite_notification_settings(uuid,uuid), public.marketplace_set_favorite_notification_settings(uuid,uuid,boolean,bigint), public.marketplace_read_favorite_notifications(uuid), public.marketplace_mark_favorite_notifications(uuid,text,boolean) from public, anon;
grant execute on function public.marketplace_read_favorite_notification_settings(uuid,uuid), public.marketplace_set_favorite_notification_settings(uuid,uuid,boolean,bigint), public.marketplace_read_favorite_notifications(uuid), public.marketplace_mark_favorite_notifications(uuid,text,boolean) to authenticated;

-- Kein Senderecht für Clients: nur der Server invalidiert den privaten Kanal.
create policy "Administrators receive favorite notifications" on realtime.messages for select to authenticated
using (extension = 'broadcast' and topic = (select realtime.topic()) and exists(
  select 1 from public.workspaces w where realtime.messages.topic = 'workspace:' || w.id::text || ':marketplace_notifications' and public.marketplace_can_manage(w.id)
));
