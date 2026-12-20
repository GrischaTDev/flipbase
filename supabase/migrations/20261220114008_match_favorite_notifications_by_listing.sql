-- Favoriten pro Inserat abgleichen und Lesestatus bei verspäteten Vinted-Meldungen erhalten.
-- marketplace_favorite_notification_events speichert vorherigen Beobachtungszeitpunkt und Ersatz durch Einzelmeldungen.
SET local check_function_bodies = off;

ALTER TABLE "public"."marketplace_favorite_notification_events"
  ADD COLUMN "previous_observed_at" timestamp WITH time zone;

ALTER TABLE "public"."marketplace_favorite_notification_events"
  ADD COLUMN "native_shadowed" boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.marketplace_read_favorite_notifications (
  p_workspace_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
declare v_items jsonb; v_unread bigint;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  with sources as (
    select n.id::text as id,n.id as legacy_id,null::uuid as native_id,n.workspace_id,n.connection_id,n.observed_at,n.read
    from public.marketplace_favorite_notifications n where n.workspace_id=p_workspace_id and not n.native_shadowed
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
    select id, connection_id, body->>'partnerId' as partner_id, body->>'itemId' as item_id
    from public.marketplace_account_entries
    where workspace_id=p_workspace_id and kind='conversation'
      and connection_id in (select connection_id from latest where native_id is not null)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'connectionId',n.connection_id,'accountName',n.display_name,'observedAt',n.observed_at,'read',n.read,
    'listings',case when f.id is not null then jsonb_build_array(jsonb_build_object('entryId',f.entry_id,'title',f.title,'previousFavorites',0,'favorites',1))
      else coalesce((select jsonb_agg(jsonb_build_object('entryId',e.entry_id,'title',e.title,'previousFavorites',e.previous_favorites,'favorites',e.favorites) order by e.id)
        from public.marketplace_favorite_notification_events e where (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.legacy_id) and not e.native_shadowed),'[]'::jsonb) end,
    'nativeFavorite',case when f.id is not null and not f.evidence_conflict and n.status='connected' and exists (
      select 1 from public.marketplace_account_entries p where (p.workspace_id,p.connection_id,p.id)=(n.workspace_id,n.connection_id,f.entry_id)
        and p.kind='publication' and p.external_id=f.item_id
    ) then jsonb_build_object('itemId',f.item_id,'actorId',f.actor_id,'conversationId',(
      select case when count(*)=1 then min(chat.id::text) end from chats chat
      where chat.connection_id=n.connection_id and chat.partner_id=f.actor_id and chat.item_id=f.item_id
    )) end) order by n.observed_at desc,n.id desc),'[]'::jsonb), (select count(*) from sources where not read)
    into v_items,v_unread from latest n left join public.marketplace_native_favorite_notifications f on (f.workspace_id,f.connection_id,f.id)=(n.workspace_id,n.connection_id,n.native_id);
  return jsonb_build_object('workspaceId',p_workspace_id,'items',v_items,'unreadCount',v_unread);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_record_favorite_notification_event()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_record_native_favorite_notifications (
  p_workspace_id        uuid,
  p_connection_id       uuid,
  p_external_account_id text,
  p_events              jsonb
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
declare v_settings public.marketplace_favorite_notification_settings; v_event jsonb; v_at timestamptz; v_inserted integer := 0; v_rowcount integer; v_now timestamptz := clock_timestamp();
begin
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>200
    or octet_length(p_events::text)>131072 then raise exception 'Ungültige Favoritenmeldungen' using errcode='22023'; end if;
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
    insert into public.marketplace_native_favorite_notifications as saved(workspace_id,connection_id,external_event_id,owner_account_id,entry_id,item_id,actor_id,title,event_at)
    select p_workspace_id,p_connection_id,(v_event->>'externalId')::uuid,p_external_account_id,p.id,p.external_id,v_event->>'actorId',coalesce(p.body->>'title','Inserat'),v_at
    from public.marketplace_account_entries p where (p.workspace_id,p.connection_id)=(p_workspace_id,p_connection_id)
      and p.kind='publication' and p.external_id=v_event->>'itemId'
    on conflict (workspace_id,connection_id,external_event_id) do update set evidence_conflict=true
      where not saved.cleared and not saved.evidence_conflict
        and (saved.owner_account_id,saved.item_id,saved.actor_id)<>(excluded.owner_account_id,excluded.item_id,excluded.actor_id);
    get diagnostics v_rowcount = row_count;
    v_inserted:=v_inserted+v_rowcount;
  end loop;
  -- Gelöschte Ereignisse innerhalb des Importfensters bleiben als Deduplizierbeleg bestehen.
  delete from public.marketplace_native_favorite_notifications where (workspace_id,connection_id)=(p_workspace_id,p_connection_id)
    and cleared and event_at<=v_now-interval '30 days';
  -- Eine verspätete Einzelmeldung ersetzt nur den passenden Artikel im Beobachtungszeitraum.
  -- Die ursprüngliche Sammelmeldung bleibt für den Push vollständig erhalten.
  with matches as (
    select e.id as event_id, f.id as native_id, n.read
    from public.marketplace_favorite_notifications n
    join public.marketplace_favorite_notification_events e
      on (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.id)
    join public.marketplace_native_favorite_notifications f
      on (f.workspace_id,f.connection_id,f.owner_account_id,f.item_id)=
         (e.workspace_id,e.connection_id,p_external_account_id,e.external_listing_id)
      and f.event_at>greatest(v_settings.native_baseline_at,e.previous_observed_at,v_now-interval '30 minutes')
      and f.event_at<=e.observed_at
    where (n.workspace_id,n.connection_id)=(p_workspace_id,p_connection_id) and not n.native_shadowed
      and not e.native_shadowed
      and e.setting_version=v_settings.version
      and n.observed_at>greatest(v_settings.native_baseline_at,v_now-interval '30 minutes')
      and n.observed_at<=v_now
  ), keep_read as (
    update public.marketplace_native_favorite_notifications f set read=true
    from matches m where f.id=m.native_id and m.read and not f.read
  )
  update public.marketplace_favorite_notification_events e set native_shadowed=true
    from matches m where e.id=m.event_id;
  get diagnostics v_rowcount = row_count;
  if v_rowcount>0 then
    v_inserted:=v_inserted+v_rowcount;
    update public.marketplace_favorite_notifications n set native_shadowed=true
    where (n.workspace_id,n.connection_id)=(p_workspace_id,p_connection_id) and not n.native_shadowed
      and n.observed_at>greatest(v_settings.native_baseline_at,v_now-interval '30 minutes')
      and n.observed_at<=v_now
      and not exists (
        select 1 from public.marketplace_favorite_notification_events e
        where (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.id)
          and not e.native_shadowed
      );
  end if;
  update public.marketplace_favorite_notification_settings set native_last_checked_at=v_now where id=v_settings.id;
  if v_inserted>0 then perform realtime.send('{}'::jsonb,'favorite_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_notifications',true); end if;
end;
$function$;
