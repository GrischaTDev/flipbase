-- Einzelne Anbieteraufrufe der Inseratshilfe und Hintergrundbearbeitung.
create table public.listing_ai_usage (
  id uuid primary key,
  run_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete set null,
  operation text not null check (operation in ('details', 'rewrite', 'extract-foreground', 'generate-background', 'replace-background', 'generate-tryon')),
  model text not null,
  credits integer not null check (credits >= 0),
  created_at timestamptz not null default now(),
  provider_request_id text,
  usage_tokens jsonb,
  estimated_cost_usd numeric(14,8) check (estimated_cost_usd >= 0)
);
comment on table public.listing_ai_usage is 'Reservierte Beta-Credits und gemeldeter OpenAI-Verbrauch je Inseratsaktion. Fehlende Kosten sind unbekannt.';
create index listing_ai_usage_user_month_idx on public.listing_ai_usage(user_id, created_at desc);
create index listing_ai_usage_workspace_idx on public.listing_ai_usage(workspace_id);
alter table public.listing_ai_usage enable row level security;
create policy "Eigenen KI-Verbrauch lesen" on public.listing_ai_usage for select to authenticated using (user_id = (select auth.uid()));
create policy "KI-Verbrauch serverseitig buchen" on public.listing_ai_usage for insert to authenticated with check (false);
create policy "KI-Verbrauch serverseitig aktualisieren" on public.listing_ai_usage for update to authenticated using (false) with check (false);
create policy "KI-Verbrauch erhalten" on public.listing_ai_usage for delete to authenticated using (false);
revoke all on public.listing_ai_usage from public, anon, authenticated;
grant select on public.listing_ai_usage to authenticated;
grant select, insert, update on public.listing_ai_usage to service_role;

create or replace function public.reserve_listing_ai_credits(
  p_id uuid, p_user_id uuid, p_workspace_id uuid, p_operation text, p_model text,
  p_credits integer, p_monthly_limit integer, p_run_id uuid default null
) returns text language plpgsql security invoker set search_path = '' as $$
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
$$;
revoke all on function public.reserve_listing_ai_credits(uuid,uuid,uuid,text,text,integer,integer,uuid) from public, anon, authenticated;
grant execute on function public.reserve_listing_ai_credits(uuid,uuid,uuid,text,text,integer,integer,uuid) to service_role;

create or replace function public.listing_ai_month_usage()
returns jsonb language sql stable security invoker set search_path = '' as $$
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
$$;
revoke all on function public.listing_ai_month_usage() from public, anon;
grant execute on function public.listing_ai_month_usage() to authenticated;
