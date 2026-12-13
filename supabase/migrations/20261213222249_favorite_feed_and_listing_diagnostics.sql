-- Favoriten schneller laden und fehlgeschlagene Inserate ohne Kundentexte in platform_error_events einordnen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

set local check_function_bodies = off;

create or replace function public.marketplace_check_vinted_listing_catalog()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_content jsonb := new.snapshot->'content';
  v_category public.vinted_listing_categories;
  v_field record;
  v_value text;
  v_size_id bigint;
begin
  if new.action <> 'publish' then return new; end if;
  select * into v_category from public.vinted_listing_categories
    where id = (v_content->>'categoryId')::bigint;
  if not found then
    -- Ohne synchronisierten Verkaufsbaum bleibt die Prüfung im Anbieterformular zuständig.
    if not exists(select 1 from public.vinted_listing_categories) then return new; end if;
    raise exception 'Wähle im Entwurf eine aktuelle Vinted-Kategorie.' using errcode = 'PV001';
  end if;
  if not v_category.is_leaf then
    raise exception 'Wähle im Entwurf eine Vinted-Unterkategorie.' using errcode = 'PV001';
  end if;
  if v_category.fields_observed_at is null then return new; end if;

  v_size_id := (v_content->>'sizeId')::bigint;
  if exists(select 1 from public.vinted_listing_category_fields
    where category_id = v_category.id and field_code = 'size' and required)
    and v_size_id is null then
    raise exception 'Wähle eine Vinted-Größe für diese Kategorie.' using errcode = 'PV001';
  end if;
  if v_size_id is not null
    and exists(select 1 from public.vinted_listing_category_size_groups where category_id = v_category.id)
    and not exists(select 1 from public.vinted_listing_category_size_groups g
      join public.vinted_listing_sizes s using (size_group_id)
      where g.category_id = v_category.id and s.id = v_size_id) then
    raise exception 'Die gewählte Größe passt nicht zur Vinted-Kategorie.' using errcode = 'PV001';
  end if;

  for v_field in
    select f.required, f.option_ids, field.content_key, field.label
    from public.vinted_listing_category_fields f
    join (values ('condition', 'conditionId', 'Zustand'),
                 ('package', 'packageSizeId', 'Paketgröße'),
                 ('accessory_department', 'accessory_department', 'Zielgruppe'))
      field(code, content_key, label) on field.code = f.field_code
    where f.category_id = v_category.id
    order by f.position
  loop
    v_value := case when v_field.content_key = 'accessory_department'
      then v_content->'attributes'->>v_field.content_key else v_content->>v_field.content_key end;
    if (v_field.required and nullif(v_value, '') is null)
      or (nullif(v_value, '') is not null and v_field.option_ids is not null
        and not exists(select 1 from unnest(v_field.option_ids) id where id::text = v_value)) then
      raise exception 'Wähle im Entwurf einen gültigen Wert für „%“.', v_field.label using errcode = 'PV001';
    end if;
  end loop;

  -- Ohne ausdrückliche Pflicht sind leere Mehrfachauswahlen zulässig.
  for v_field in
    select field.code, field.label from public.vinted_listing_category_fields f
    join (values ('color','Farbe'),('material','Material')) field(code,label) on f.field_code=field.code
    where f.category_id=v_category.id and f.required is true
  loop
    if nullif(btrim(v_content->(v_field.code||'Labels')->>0),'') is null
      and nullif(v_content->(v_field.code||'Ids')->>0,'') is null then
      raise exception 'Ergänze im Entwurf „%“ für diese Vinted-Kategorie.', v_field.label using errcode = 'PV001';
    end if;
  end loop;

  -- Marken werden bei Vinted gesucht; der lokale Katalog enthält keine vollständige Markenliste.
  if nullif(btrim(v_content->>'brandLabel'), '') is null and (
    v_content->>'brandId' is not null or exists(select 1 from public.vinted_listing_category_fields
      where category_id = v_category.id and field_code = 'brand' and required)
  ) then
    raise exception 'Wähle die Marke im Entwurf erneut aus.' using errcode = 'PV001';
  end if;
  return new;
end;
$function$;

create or replace function public.marketplace_read_favorite_notifications (
  p_workspace_id uuid
)
  returns jsonb
  language plpgsql
  stable
  set search_path to ''
  as $function$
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
        from public.marketplace_favorite_notification_events e where (e.workspace_id,e.connection_id,e.notification_id)=(n.workspace_id,n.connection_id,n.legacy_id)),'[]'::jsonb) end,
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

create or replace function public.platform_error_events_list (
  p_area      text,
  p_before_id bigint  DEFAULT NULL::bigint,
  p_limit     integer DEFAULT 100
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  if p_area not in ('all','vinted_sync','vinted_actions','kleinanzeigen','push','feed_bot','app') then raise exception 'Ungültiger Bereich' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'occurredAt',e.occurred_at,'severity',e.severity,'source',e.source,'code',e.code,
      'area',e.area,'message',e.message,'accountLabel',e.account_label,'workspaceName',w.name,'userEmail',u.email,'referenceId',e.reference_id,
      'detail',case when j.state in ('confirmed','cancelled') then e.detail || jsonb_build_object('current_state',j.state) else e.detail end)
      order by e.occurred_at desc, e.id desc)
    from (select * from public.platform_error_events
      where (p_area='all' or area=p_area) and (p_before_id is null or id < p_before_id)
        and occurred_at >= now() - interval '30 days'
      order by occurred_at desc, id desc limit least(greatest(coalesce(p_limit,100),1),200)) e
    left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
      and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
    left join public.workspaces w on w.id = e.workspace_id
    left join auth.users u on u.id = e.user_id), '[]'::jsonb);
end;
$function$;

create or replace function public.platform_error_events_summary()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(s.area, jsonb_build_object('lastDay', s.last_day, 'errorsLastDay', s.errors_last_day, 'lastAt', s.last_at))
    from (select area,
        count(*) filter (where occurred_at > clock_timestamp() - interval '24 hours') as last_day,
        count(*) filter (where severity = 'error' and occurred_at > clock_timestamp() - interval '24 hours') as errors_last_day,
        max(occurred_at) as last_at
      from public.platform_error_events group by area) s), '{}'::jsonb)
    || jsonb_build_object('openApplications',(select count(*) from public.beta_applications where status='open'),
      'openTickets',(select count(*) from public.support_tickets where status in ('new','open','waiting')));
end;
$function$;

create or replace function public.platform_error_log_state_change()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_new jsonb := to_jsonb(new);
  v_state text := v_new->>tg_argv[1];
  v_severity text;
  v_connection text := v_new->>'connection_id';
  v_workspace uuid;
  v_label text;
  v_detail jsonb := '{}'::jsonb;
  v_key text;
  v_content jsonb;
  v_fields jsonb;
begin
  if v_state is null then return null; end if;
  if tg_op = 'UPDATE' and (to_jsonb(old)->>tg_argv[1]) is not distinct from v_state then return null; end if;
  if v_state = any(string_to_array(tg_argv[2], ',')) then v_severity := 'error';
  elsif v_state = any(string_to_array(tg_argv[3], ',')) then v_severity := 'warning';
  else return null; end if;
  if v_new ? 'workspace_id' then v_workspace := (v_new->>'workspace_id')::uuid; end if;
  if v_connection is not null and v_workspace is not null then
    if tg_argv[0] = 'kleinanzeigen' then
      select display_name into v_label from public.kleinanzeigen_connections where workspace_id = v_workspace and id::text = v_connection;
    else
      select display_name into v_label from public.marketplace_connections where workspace_id = v_workspace and id::text = v_connection;
    end if;
  end if;
  -- Nur technische Merkmale übernehmen, niemals Nachrichtentexte oder Titel.
  foreach v_key in array array['kind','stage','action','authorization_kind','execution_mode','event_name','cloud_phase','attempts','consecutive_failures','retry_after','error_code','offer_error_code','stop_reason'] loop
    if v_new ? v_key and v_new->v_key <> 'null'::jsonb and v_key <> tg_argv[4] then v_detail := v_detail || jsonb_build_object(v_key, v_new->v_key); end if;
  end loop;
  if tg_argv[1] <> tg_argv[4] then v_detail := v_detail || jsonb_build_object('state', v_state); end if;
  if tg_table_name = 'marketplace_listing_jobs' then
    -- Feldbelegung des tatsächlichen Versuchs. Keine Fotos, Beschreibungen, Titel oder freien Schlüssel.
    v_content := v_new#>'{snapshot,content}';
    v_fields := jsonb_build_object(
      'title', nullif(btrim(v_content->>'title'),'') is not null,
      'description', nullif(btrim(v_content->>'description'),'') is not null,
      'price', v_content->>'priceCents' is not null,
      'currency', v_content->>'currency' is not null,
      'brand', nullif(v_content->>'brandLabel','') is not null or v_content->>'brandId' is not null,
      'size', v_content->>'sizeId' is not null or nullif(v_content->>'sizeLabel','') is not null,
      'condition', v_content->>'conditionId' is not null or nullif(v_content->>'conditionLabel','') is not null,
      'package', v_content->>'packageSizeId' is not null,
      'color', v_content#>>'{colorIds,0}' is not null or v_content#>>'{colorLabels,0}' is not null,
      'material', v_content#>>'{materialIds,0}' is not null or v_content#>>'{materialLabels,0}' is not null,
      'ai_photo', v_new#>>'{snapshot,aiPhoto}'='true',
      'photos', case when jsonb_typeof(v_new#>'{snapshot,images}')='array' then jsonb_array_length(v_new#>'{snapshot,images}') end);
    if v_content->>'categoryId' ~ '^[1-9][0-9]{0,8}$' then
      v_detail := v_detail || jsonb_build_object('category_id', (v_content->>'categoryId')::integer);
      for v_key in select field_code from public.vinted_listing_category_fields
        where category_id=(v_content->>'categoryId')::integer and not (v_fields ? field_code)
      loop
        if v_key='measurements' then
          v_fields := v_fields || jsonb_build_object('shoulder_width',v_content#>>'{attributes,text_shoulder_width}' is not null,
            'height',v_content#>>'{attributes,text_height}' is not null);
        else
          v_fields := v_fields || jsonb_build_object(v_key,coalesce(v_content->'attributes'->>v_key,v_content->'attributes'->>('text_'||v_key)) is not null);
        end if;
      end loop;
    end if;
    v_detail := v_detail || jsonb_build_object('fields',jsonb_strip_nulls(v_fields));
  end if;
  perform public.platform_record_error(tg_argv[0], v_severity, tg_table_name,
    coalesce(v_new->>tg_argv[4], v_state), null, v_workspace, v_label,
    coalesce((v_new->>'requested_by')::uuid, (v_new->>'started_by')::uuid, (v_new->>'activated_by')::uuid),
    coalesce(v_new->>'public_id', v_new->>'id'), v_detail);
  return null;
end;
$function$;
