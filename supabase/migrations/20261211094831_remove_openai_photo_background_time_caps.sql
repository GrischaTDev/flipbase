-- Entfernt die zusätzlichen OpenAI-Zeitkontingente und deaktiviert neue Glättungsmasken.
-- Bestehende Masken, Berechtigungen und Schutz für laufende Aufträge bleiben erhalten.

create or replace function public.reserve_vinted_photo_background_mask (
  p_user_id      uuid,
  p_workspace_id uuid,
  p_input_hash   text,
  p_provider     text,
  p_model        text
)
  returns jsonb
  language plpgsql
  security invoker
  set search_path = ''
  as $function$
declare
  v_mask public.vinted_photo_background_masks;
  v_id uuid;
  v_path text;
begin
  if p_user_id is null or p_workspace_id is null
    or not public.user_can_access_workspace(p_workspace_id, p_user_id)
    or not exists (
      select 1 from public.workspace_members m
      join public.workspaces w on w.id = m.workspace_id
      where m.workspace_id = p_workspace_id and m.user_id = p_user_id
        and m.role in ('owner', 'admin') and w.archived_at is null
    ) then
    raise exception 'Kein Zugriff auf diesen Arbeitsbereich.' using errcode = '42501';
  end if;
  if p_input_hash is null or p_input_hash !~ '^[a-f0-9]{64}$'
    or p_provider is distinct from 'openai'
    or p_model is null or length(btrim(p_model)) not between 1 and 120 then
    raise exception 'Ungueltige Maskendaten.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text, 460));
  select * into v_mask from public.vinted_photo_background_masks m
    where m.workspace_id = p_workspace_id and m.input_hash = p_input_hash and m.status = 'completed'
      and m.provider = 'openai' and m.model = btrim(p_model)
      and m.storage_path is not null
      and exists (select 1 from storage.objects o where o.bucket_id = 'marketplace-listing-masks' and o.name = m.storage_path)
    order by m.created_at desc limit 1;
  if found then
    return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', true);
  end if;
  if exists (select 1 from public.vinted_photo_background_masks where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending' and created_at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'mask_busy');
  end if;
  update public.vinted_photo_background_masks set status = 'unknown', error_code = 'interrupted', finished_at = now()
    where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending';
  v_id := gen_random_uuid();
  v_path := p_workspace_id::text || '/' || v_id::text || '.png';
  insert into public.vinted_photo_background_masks(id, workspace_id, user_id, input_hash, provider, model, storage_path)
    values (v_id, p_workspace_id, p_user_id, p_input_hash, p_provider, btrim(p_model), v_path) returning * into v_mask;
  return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', false);
end;
$function$;
