-- Ergänzt einen datenfreien Fortschrittszähler (current / total) für laufende Vinted-Synchronisationen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

alter table public.marketplace_operations
  add column if not exists stage_progress jsonb check (stage_progress is null or jsonb_typeof(stage_progress) = 'object');

drop function if exists public.marketplace_sync_progress(uuid, uuid, bigint, text);

create or replace function public.marketplace_sync_progress(
  p_operation_id uuid,
  p_runner_id uuid,
  p_worker_epoch bigint,
  p_stage text,
  p_stage_progress jsonb default null
)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
begin
  if public.marketplace_sync_validate(p_operation_id,p_runner_id,p_worker_epoch,false)->>'active'<>'true' then return false; end if;
  update public.marketplace_operations set stage=p_stage,stage_progress=p_stage_progress where id=p_operation_id;
  return found;
end;
$$;

revoke all on function public.marketplace_sync_progress(uuid, uuid, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_sync_progress(uuid, uuid, bigint, text, jsonb) to service_role;
