-- Unterdrückt vorzeitige Hinweise (provider_unconfirmed_save_response) im Admin-Protokoll,
-- solange die automatische Nachprüfung eines neu gespeicherten Vinted-Inserats über
-- Fotobelege (uploadedPhotoFolders) noch läuft.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

create or replace function public.platform_error_log_state_change()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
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
  -- Solange die automatische Nachprüfung eines neu gespeicherten Vinted-Inserats über Fotobelege
  -- noch läuft, ist ein fehlendes Sofort-JSON kein Fehlerhinweis für das Admin-Protokoll.
  if tg_table_name = 'marketplace_listing_jobs'
    and v_state = 'outcome_unknown'
    and v_new->>'error_code' = 'provider_unconfirmed_save_response'
    and v_new->'provider_result' ? 'uploadedPhotoFolders' then
    return null;
  end if;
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
$$;
