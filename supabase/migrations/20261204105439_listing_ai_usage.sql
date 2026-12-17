-- Erfasst und begrenzt KI-Verbrauch für Inserate in listing_ai_usage.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET LOCAL check_function_bodies = false;

CREATE FUNCTION public.listing_ai_month_usage()
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  with entries as (
    select run_id, operation, credits, estimated_cost_usd, created_at from public.listing_ai_usage
    where user_id = (select auth.uid()) and created_at >= date_trunc('month', now(), 'UTC')
  ) select jsonb_build_object(
    'used', coalesce(sum(credits), 0),
    'estimatedUsd', coalesce(sum(estimated_cost_usd), 0),
    'unknown', count(*) filter (where estimated_cost_usd is null and credits > 0),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from
      (select min(created_at) as created_at, case when count(distinct operation) = 1 then min(operation) else 'photo-run' end as operation,
         count(*) as requests, sum(credits) as credits, sum(estimated_cost_usd) as estimated_cost_usd,
         count(*) filter (where estimated_cost_usd is null and credits > 0) as unknown
       from entries group by run_id order by min(created_at) desc limit 20) r), '[]'::jsonb)
  ) from entries;
$function$;

REVOKE ALL ON FUNCTION public.listing_ai_month_usage() FROM PUBLIC;

GRANT ALL ON FUNCTION public.listing_ai_month_usage() TO authenticated;

GRANT ALL ON FUNCTION public.listing_ai_month_usage() TO service_role;

CREATE FUNCTION public.reserve_listing_ai_credits (
  p_id            uuid,
  p_user_id       uuid,
  p_workspace_id  uuid,
  p_operation     text,
  p_model         text,
  p_credits       integer,
  p_monthly_limit integer,
  p_run_id        uuid    DEFAULT NULL::uuid
)
  RETURNS text
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
  if v_used + p_credits > p_monthly_limit then return 'credit_limit'; end if;
  insert into public.listing_ai_usage(id, run_id, user_id, workspace_id, operation, model, credits)
    values (p_id, coalesce(p_run_id,p_id), p_user_id, p_workspace_id, p_operation, p_model, p_credits);
  return 'reserved';
end;
$function$;

REVOKE ALL ON FUNCTION public.reserve_listing_ai_credits(uuid, uuid, uuid, text, text, integer, integer, uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.reserve_listing_ai_credits(uuid, uuid, uuid, text, text, integer, integer, uuid) TO service_role;

CREATE TABLE public.listing_ai_usage (
  id                  uuid                     NOT NULL,
  run_id              uuid                     NOT NULL,
  user_id             uuid                     NOT NULL,
  workspace_id        uuid,
  operation           text                     NOT NULL,
  model               text                     NOT NULL,
  credits             integer                  NOT NULL,
  created_at          timestamp with time zone DEFAULT now() NOT NULL,
  provider_request_id text,
  usage_tokens        jsonb,
  estimated_cost_usd  numeric(14,8)
);

COMMENT ON TABLE public.listing_ai_usage IS 'Reservierte Beta-Credits und gemeldeter OpenAI-Verbrauch je Inseratsaktion. Fehlende Kosten sind unbekannt.';

ALTER TABLE public.listing_ai_usage
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_credits_check CHECK (credits >= 0);

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_estimated_cost_usd_check CHECK (estimated_cost_usd >= 0::numeric);

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_operation_check
    CHECK (operation = ANY (ARRAY['details'::text, 'rewrite'::text, 'extract-foreground'::text, 'generate-background'::text, 'replace-background'::text]));

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_pkey PRIMARY KEY (id);

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.listing_ai_usage
  ADD CONSTRAINT listing_ai_usage_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE SET NULL;

GRANT SELECT ON public.listing_ai_usage TO authenticated;

GRANT ALL ON public.listing_ai_usage TO service_role;

CREATE INDEX listing_ai_usage_workspace_idx ON public.listing_ai_usage (workspace_id);

CREATE INDEX listing_ai_usage_user_month_idx ON public.listing_ai_usage (user_id, created_at DESC);

CREATE POLICY "Eigenen KI-Verbrauch lesen" ON public.listing_ai_usage
  FOR SELECT
  TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "KI-Verbrauch erhalten" ON public.listing_ai_usage
  FOR DELETE
  TO authenticated
  USING (false);

CREATE POLICY "KI-Verbrauch serverseitig aktualisieren" ON public.listing_ai_usage
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY "KI-Verbrauch serverseitig buchen" ON public.listing_ai_usage
  FOR INSERT
  TO authenticated
  WITH CHECK (false);
revoke all on public.listing_ai_usage from public, anon, authenticated;
grant select on public.listing_ai_usage to authenticated;
grant select, insert, update on public.listing_ai_usage to service_role;
revoke all on function public.reserve_listing_ai_credits(uuid,uuid,uuid,text,text,integer,integer,uuid) from public, anon, authenticated;
grant execute on function public.reserve_listing_ai_credits(uuid,uuid,uuid,text,text,integer,integer,uuid) to service_role;
revoke all on function public.listing_ai_month_usage() from public, anon;
grant execute on function public.listing_ai_month_usage() to authenticated;
