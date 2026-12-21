-- Behebt doppelte Favoritenmeldungen, Mitarbeiter-Benachrichtigungsspam und ergänzt direkte Nutzerdaten für Favoriten-Chats.
-- Betroffen: marketplace_native_favorite_notifications, marketplace_favorite_notifications, team_notifications sowie zugehörige Trigger und RPCs.

alter table public.marketplace_native_favorite_notifications
  add column if not exists actor_name text check (actor_name is null or (char_length(btrim(actor_name)) between 1 and 120 and actor_name !~ '[\x00-\x1f\x7f]')),
  add column if not exists actor_avatar_url text check (actor_avatar_url is null or (char_length(actor_avatar_url) <= 2048 and actor_avatar_url ~ '^https://')),
  add column if not exists actor_last_active_at timestamptz check (actor_last_active_at is null or isfinite(actor_last_active_at)),
  add column if not exists actor_feedback_count integer check (actor_feedback_count is null or actor_feedback_count >= 0),
  add column if not exists actor_feedback_reputation numeric check (actor_feedback_reputation is null or actor_feedback_reputation between 0 and 1);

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

create or replace function public.marketplace_read_favorite_chat_draft(p_workspace_id uuid, p_notification_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_native public.marketplace_native_favorite_notifications; v_connection public.marketplace_connections; v_publication public.marketplace_account_entries;
  v_event public.marketplace_favorite_message_events; v_conversation_id uuid; v_can_send boolean; v_available boolean; v_state text; v_offer_state text;
  v_actor_name text; v_actor_avatar_url text; v_actor_last_active_at timestamptz;
  v_fallback_name text; v_fallback_avatar_url text; v_fallback_last_active_at timestamptz;
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  select * into v_native from public.marketplace_native_favorite_notifications
    where workspace_id=p_workspace_id and id=p_notification_id and not cleared and not evidence_conflict;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_connection from public.marketplace_connections
    where workspace_id=p_workspace_id and id=v_native.connection_id and marketplace='vinted' and external_account_id=v_native.owner_account_id;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_publication from public.marketplace_account_entries
    where workspace_id=p_workspace_id and connection_id=v_native.connection_id and kind='publication' and external_id=v_native.item_id;
  if not found then raise exception 'Favorit nicht verfügbar' using errcode='P0002'; end if;
  select * into v_event from public.marketplace_favorite_message_events
    where workspace_id=p_workspace_id and connection_id=v_native.connection_id and actor_id=v_native.actor_id and item_id=v_native.item_id;
  -- Ein vorhandenes Gespräch hat immer Vorrang vor dem Entwurf.
  select case when count(*)=1 then min(chat.id::text)::uuid end into v_conversation_id from public.marketplace_account_entries chat
    where chat.workspace_id=p_workspace_id and chat.connection_id=v_native.connection_id and chat.kind='conversation'
      and chat.body->>'partnerId'=v_native.actor_id and chat.body->>'itemId'=v_native.item_id;
  if v_conversation_id is null and v_event.external_conversation_id is not null then
    select id into v_conversation_id from public.marketplace_account_entries
      where workspace_id=p_workspace_id and connection_id=v_native.connection_id and kind='conversation' and external_id=v_event.external_conversation_id;
  end if;
  v_actor_name := v_native.actor_name;
  v_actor_avatar_url := v_native.actor_avatar_url;
  v_actor_last_active_at := v_native.actor_last_active_at;
  if v_actor_name is null or v_actor_avatar_url is null or v_actor_last_active_at is null then
    select
      nullif(nullif(btrim(chat.body->>'title'), ''), 'Gespräch'),
      nullif(chat.body->>'imageUrl', ''),
      case when chat.body->>'lastActiveAt' ~ '^\d{4}-\d{2}-\d{2}T' then (chat.body->>'lastActiveAt')::timestamptz end
    into v_fallback_name, v_fallback_avatar_url, v_fallback_last_active_at
    from public.marketplace_account_entries chat
    where chat.workspace_id=p_workspace_id and chat.connection_id=v_native.connection_id
      and chat.kind='conversation' and chat.body->>'partnerId'=v_native.actor_id
    order by chat.sort_at desc, chat.id desc
    limit 1;
    if found then
      v_actor_name := coalesce(v_actor_name, v_fallback_name);
      v_actor_avatar_url := coalesce(v_actor_avatar_url, v_fallback_avatar_url);
      v_actor_last_active_at := coalesce(v_actor_last_active_at, v_fallback_last_active_at);
    end if;
  end if;
  v_available:=v_publication.body->'isClosed'='false'::jsonb and v_publication.body->'isReserved' is distinct from 'true'::jsonb;
  v_can_send:=v_connection.status='connected' and not v_connection.account_banned and case v_connection.execution_mode
    when 'local' then exists(select 1 from public.marketplace_local_extension_grants grant_row where grant_row.workspace_id=p_workspace_id and grant_row.connection_id=v_connection.id
      and grant_row.approved_by=(select auth.uid()) and grant_row.revoked_at is null and grant_row.expires_at>clock_timestamp()
      and grant_row.external_account_id=v_connection.external_account_id)
    when 'cloud' then public.team_message_permission_valid(p_workspace_id,v_connection.id,(select auth.uid()))
    else false end;
  v_state:=case when v_event.state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.state end;
  v_offer_state:=case when v_event.offer_state='sending' and v_event.lease_expires_at<=clock_timestamp() then 'outcome_unknown' else v_event.offer_state end;
  return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',v_connection.id,'notificationId',v_native.id,'accountName',v_connection.display_name,
    'itemId',v_native.item_id,'actorId',v_native.actor_id,'actorName',v_actor_name,'actorAvatarUrl',v_actor_avatar_url,
    'actorLastActiveAt',v_actor_last_active_at,'actorFeedbackCount',v_native.actor_feedback_count,'actorFeedbackReputation',v_native.actor_feedback_reputation,
    'favoritedAt',v_native.event_at,'entryId',v_publication.id,
    'title',coalesce(nullif(v_publication.body->>'title',''),v_native.title),'imageUrl',nullif(v_publication.body->>'imageUrl',''),
    'price',case when jsonb_typeof(v_publication.body->'price')='number' then v_publication.body->'price' end,
    'currency',case when v_publication.body->>'currency' ~ '^[A-Z]{3}$' then v_publication.body->>'currency' end,
    'available',v_available,'canSend',v_can_send,'conversationId',v_conversation_id,
    'canStart',v_available and v_can_send and v_conversation_id is null
      and (v_event.id is null or v_event.state in ('failed','skipped','cancelled') or (v_event.origin='automation' and v_event.state='queued')),
    'request',case when v_event.id is not null and (v_event.origin='manual' or v_event.state not in ('queued','cancelled')) then jsonb_build_object(
      'origin',v_event.origin,'state',v_state,'offerState',v_offer_state,'text',v_event.message_text,
      'offerPriceCents',coalesce(v_event.offer_price_cents,case when v_event.offer_config is not null and v_event.message_offer_base_price_cents is not null
        then public.marketplace_favorite_offer_price(v_event.offer_config,v_event.message_offer_base_price_cents) end),
      'originalPriceCents',v_event.message_offer_base_price_cents,'errorCode',v_event.error_code,'offerErrorCode',v_event.offer_error_code,'updatedAt',v_event.updated_at) end);
end;
$$;

create or replace function public.marketplace_record_favorite_events(p_workspace_id uuid,p_connection_id uuid,p_external_account_id text,p_execution_mode text,p_events jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare v_settings public.marketplace_favorite_message_settings; v_event jsonb; v_publication public.marketplace_account_entries; v_at timestamptz; v_id uuid;
begin
  select * into v_settings from public.marketplace_favorite_message_settings where workspace_id=p_workspace_id and connection_id=p_connection_id;
  if not coalesce(v_settings.enabled,false) or v_settings.execution_mode is distinct from p_execution_mode or v_settings.external_account_id is distinct from p_external_account_id then return jsonb_build_object('ok',true,'skipped',true); end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>200 or octet_length(p_events::text)>262144 then raise exception 'Ungültige Favoriten' using errcode='22023'; end if;
  for v_event in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(v_event) is distinct from 'object'
      or exists(select 1 from jsonb_object_keys(v_event) key where key not in ('externalId','actorId','itemId','eventAt','actorName','actorAvatarUrl','actorLastActiveAt','actorFeedbackCount','actorFeedbackReputation'))
      or not v_event ?& array['externalId','actorId','itemId','eventAt']
      or jsonb_typeof(v_event->'externalId') is distinct from 'string' or jsonb_typeof(v_event->'eventAt') is distinct from 'string'
      or jsonb_typeof(v_event->'actorId') is distinct from 'string' or jsonb_typeof(v_event->'itemId') is distinct from 'string'
      or v_event->>'actorId' !~ '^[1-9][0-9]{0,31}$' or v_event->>'itemId' !~ '^[1-9][0-9]{0,31}$' then raise exception 'Ungültiges Favoritenereignis' using errcode='22023'; end if;
    begin v_at:=(v_event->>'eventAt')::timestamptz; v_id:=(v_event->>'externalId')::uuid; exception when others then raise exception 'Ungültiges Favoritenereignis' using errcode='22023'; end;
    if v_at is null or v_id is null or not isfinite(v_at) or v_at>clock_timestamp()+interval '1 minute' then raise exception 'Ungültiges Favoritenereignis' using errcode='22023'; end if;
    if v_at<=v_settings.activated_at or v_event->>'actorId'=p_external_account_id then continue; end if;
    select * into v_publication from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id and kind='publication' and external_id=v_event->>'itemId';
    if not found or v_publication.body->'isClosed' is distinct from 'false'::jsonb or v_publication.body->'isReserved'='true'::jsonb then continue; end if;
    insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,execution_mode,external_account_id,cloud_authorization_version)
      values(p_workspace_id,p_connection_id,v_id,v_event->>'actorId',v_event->>'itemId',v_at,v_settings.version,coalesce(v_publication.body->>'title','Artikel'),p_execution_mode,p_external_account_id,v_settings.cloud_authorization_version) on conflict do nothing;
  end loop;
  update public.marketplace_favorite_message_settings set last_checked_at=clock_timestamp() where id=v_settings.id;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.marketplace_publish_confirmed_favorite_conversation()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_chat public.marketplace_account_entries;
  v_publication jsonb;
  v_actor_name text;
  v_actor_avatar_url text;
  v_actor_last_active_at timestamptz;
  v_published boolean:=false;
begin
  if new.state<>'sent' or old.state='sent'
    or new.external_conversation_id is null or new.external_conversation_id !~ '^[1-9][0-9]{0,31}$'
    or new.external_message_id is null or new.external_message_id !~ '^[1-9][0-9]{0,31}$'
    or new.message_text is null or char_length(new.message_text) not between 1 and 2000
    or not exists(select 1 from public.marketplace_connections c
      where c.workspace_id=new.workspace_id and c.id=new.connection_id and c.marketplace='vinted'
        and c.external_account_id=new.external_account_id and c.execution_mode=new.execution_mode
        and c.status='connected' and not c.account_banned) then return new; end if;
  -- Ein bereits importierter Anbieterbeleg soll weder dupliziert noch neu einsortiert werden.
  if exists(select 1 from public.marketplace_account_entries e
    where e.workspace_id=new.workspace_id and e.connection_id=new.connection_id
      and e.kind='message' and e.external_id=new.external_message_id) then return new; end if;
  begin
    select body into v_publication from public.marketplace_account_entries
      where workspace_id=new.workspace_id and connection_id=new.connection_id
        and kind='publication' and external_id=new.item_id;
    select f.actor_name, f.actor_avatar_url, f.actor_last_active_at
      into v_actor_name, v_actor_avatar_url, v_actor_last_active_at
      from public.marketplace_native_favorite_notifications f
      where f.workspace_id=new.workspace_id and f.connection_id=new.connection_id
        and f.actor_id=new.actor_id and not f.cleared and not f.evidence_conflict
      order by (f.actor_name is not null) desc, f.event_at desc
      limit 1;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
      values(new.workspace_id,new.connection_id,'conversation',new.external_conversation_id,
        jsonb_strip_nulls(jsonb_build_object('partnerId',new.actor_id,'title',coalesce(v_actor_name,'Gespräch'),
          'imageUrl',v_actor_avatar_url,'lastActiveAt',v_actor_last_active_at,
          'itemId',new.item_id,'itemTitle',new.title,'itemImageUrl',v_publication->'imageUrl',
          'itemPrice',v_publication->'price','itemCurrency',v_publication->'currency',
          'text',new.message_text,'occurredAt',new.updated_at,'unread',false,'favoriteReceiptPending',true)),
        new.updated_at,new.updated_at)
      on conflict (workspace_id,connection_id,kind,external_id) do nothing
      returning * into v_chat;
    if not found then
      select * into v_chat from public.marketplace_account_entries
        where workspace_id=new.workspace_id and connection_id=new.connection_id
          and kind='conversation' and external_id=new.external_conversation_id
          and body->>'partnerId'=new.actor_id and body->>'itemId'=new.item_id;
      if not found then return new; end if;
    end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at,observed_at)
      values(new.workspace_id,new.connection_id,'message',new.external_message_id,v_chat.id,
        jsonb_build_object('title','Nachricht','text',new.message_text,
          'occurredAt',new.updated_at,'direction','outbound','messageType','message'),
        new.updated_at,new.updated_at)
      on conflict (workspace_id,connection_id,kind,external_id) do nothing;
    v_published:=found;
  exception when others then
    -- Ein lokaler Cachefehler darf den bestätigten Versand nicht zurückrollen.
    raise warning 'Favorite conversation cache failed (%).',sqlstate;
    return new;
  end;
  if v_published then
    begin
      perform realtime.send(jsonb_build_object('workspaceId',new.workspace_id,'connectionId',new.connection_id,'conversationId',v_chat.id),
        'favorite_conversation_ready','workspace:' || new.workspace_id::text || ':marketplace_account:' || new.connection_id::text,true);
    exception when others then
      -- Das Postfach kann den Eintrag weiterhin normal lesen.
      raise warning 'Favorite conversation broadcast failed (%).',sqlstate;
    end;
  end if;
  return new;
end;
$$;

create or replace function public.notify_team_sale_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare market text:='vinted'; area text; label text; event text:=tg_table_name||':'||new.id;
begin
  case tg_table_name
    when 'marketplace_listing_jobs','kleinanzeigen_publication_jobs' then
      -- Bestätigte und noch geprüfte Inserate stehen in den laufenden Aktionen und brauchen keine Meldung.
      if new.state<>'failed' or (tg_op='UPDATE' and old.state=new.state) then return new; end if;
      if tg_table_name='kleinanzeigen_publication_jobs' then market:='kleinanzeigen'; end if;
      area:='listings';
      label:='Inserat fehlgeschlagen';
      event:=event||':'||new.state;
    when 'vinted_sale_draft_sources' then
      if tg_op='UPDATE' and old.sale_state=new.sale_state then return new; end if;
      area:='sales';
      label:=case new.sale_state when 'sold' then 'Neuer Verkauf' when 'completed' then 'Verkauf abgeschlossen'
        when 'shipped' then 'Artikel verschickt' else 'Verkauf storniert' end;
      event:=event||':'||new.sale_state;
    when 'ebay_sale_notifications' then market:='ebay';area:='sales';label:='Neuer Verkauf';
    when 'marketplace_message_notifications' then
      -- Nur tatsächlich freigegebene, aufgelöste Meldungen weitergeben; stille Verlaufsimporte bleiben verborgen.
      if new.notified_at is null or new.conversation_id is null or new.cleared_at is not null then return new; end if;
      if tg_op='UPDATE' and old.notified_at is not null and old.conversation_id is not null then return new; end if;
      if not exists(select 1 from public.marketplace_connections c
        where c.id=new.connection_id and c.workspace_id=new.workspace_id
          and c.external_account_id=new.external_account_id) then return new; end if;
      area:='messages';
      label:=public.marketplace_notification_title(coalesce(new.notification_kind,'message'));
    when 'marketplace_native_favorite_notifications' then
      if new.cleared or new.evidence_conflict then return new; end if;
      area:='favorites';label:='Neuer Favorit';
    when 'marketplace_feedback_notifications' then area:='feedback';label:='Neue Bewertung';
  end case;
  insert into public.team_notifications(member_id,marketplace,category,event_key,title)
    select m.id,market,area,event,label from public.workspace_members m
    left join public.team_notification_preferences pref on pref.member_id=m.id
    where m.workspace_id=new.workspace_id and market=any(public.team_permissions(m.workspace_id,m.user_id))
      and not (area=any(coalesce(pref.muted,'{}'))) on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists notify_team_sale_activity on public.marketplace_favorite_notifications;
drop trigger if exists notify_team_sale_activity on public.marketplace_message_notifications;
create trigger notify_team_sale_activity
  after insert or update of notified_at, conversation_id on public.marketplace_message_notifications
  for each row execute function public.notify_team_sale_activity();

-- Bestehende stille/unaufgelöste Nachrichten-Falschmeldungen und gedoppelte Zähler-Favoriten bereinigen.
delete from public.team_notifications tn
where tn.event_key like 'marketplace_message_notifications:%'
  and exists (
    select 1 from public.marketplace_message_notifications m
    where 'marketplace_message_notifications:' || m.id::text = tn.event_key
      and (m.notified_at is null or m.conversation_id is null or m.cleared_at is not null)
  );

delete from public.team_notifications tn
where tn.event_key like 'marketplace_favorite_notifications:%';

update public.marketplace_favorite_notification_events e
set native_shadowed = true
from public.marketplace_favorite_notification_settings s
join public.marketplace_connections c on (c.workspace_id, c.id) = (s.workspace_id, s.connection_id)
where (e.workspace_id, e.connection_id) = (s.workspace_id, s.connection_id)
  and not e.native_shadowed
  and s.native_baseline_at is not null
  and s.native_baseline_version = s.version
  and s.native_baseline_owner_id = c.external_account_id;

update public.marketplace_favorite_notifications n
set native_shadowed = true
from public.marketplace_favorite_notification_settings s
join public.marketplace_connections c on (c.workspace_id, c.id) = (s.workspace_id, s.connection_id)
where (n.workspace_id, n.connection_id) = (s.workspace_id, s.connection_id)
  and not n.native_shadowed
  and s.native_baseline_at is not null
  and s.native_baseline_version = s.version
  and s.native_baseline_owner_id = c.external_account_id;
