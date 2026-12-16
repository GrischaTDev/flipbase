-- Plattformbetreiber dürfen Inserats- und Foto-Credits ohne Monatsgrenze buchen.
-- Betroffen: public.listing_ai_usage und public.platform_operators.
set check_function_bodies = false;

create or replace function public.listing_ai_month_usage()
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  with entries as (
    select run_id, operation, credits, estimated_cost_usd, created_at from public.listing_ai_usage
    where user_id = (select auth.uid()) and created_at >= date_trunc('month', now(), 'UTC')
  ) select jsonb_build_object(
    'used', coalesce(sum(credits), 0),
    'unlimited', public.is_platform_operator(),
    'estimatedUsd', coalesce(sum(estimated_cost_usd), 0),
    'unknown', count(*) filter (where estimated_cost_usd is null and credits > 0),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from
      (select min(created_at) as created_at, case when count(distinct operation) = 1 then min(operation) else 'photo-run' end as operation,
         count(*) as requests, sum(credits) as credits, sum(estimated_cost_usd) as estimated_cost_usd,
         count(*) filter (where estimated_cost_usd is null and credits > 0) as unknown
       from entries group by run_id order by min(created_at) desc limit 20) r), '[]'::jsonb)
  ) from entries;
$function$;

create or replace function public.reserve_listing_ai_credits (
  p_id            uuid,
  p_user_id       uuid,
  p_workspace_id  uuid,
  p_operation     text,
  p_model         text,
  p_credits       integer,
  p_monthly_limit integer,
  p_run_id        uuid    default null::uuid
)
  returns text
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_start timestamptz := date_trunc('month', now(), 'UTC');
  v_used bigint;
begin
  if p_credits is null or p_credits < 1 or p_monthly_limit is null or p_monthly_limit < 0 then
    raise exception 'Ungültiges Kontingent' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 596));
  if exists (select 1 from public.listing_ai_usage where id = p_id) then return 'already_requested'; end if;
  select coalesce(sum(credits), 0) into v_used from public.listing_ai_usage where user_id = p_user_id and created_at >= v_start;
  if v_used + p_credits > p_monthly_limit and not exists (
    select 1 from public.platform_operators o where o.user_id = p_user_id
  ) then return 'credit_limit'; end if;
  insert into public.listing_ai_usage(id, run_id, user_id, workspace_id, operation, model, credits)
    values (p_id, coalesce(p_run_id,p_id), p_user_id, p_workspace_id, p_operation, p_model, p_credits);
  return 'reserved';
end;
$function$;