-- Vinted-Monitor mit EU-Tageswerten, Rückmeldungen und Marktauswertung im eigenen Arbeitsbereich.
SET local check_function_bodies = off;

CREATE TABLE "public"."vinted_dsa_days" (
  "id"             bigint  GENERATED ALWAYS AS IDENTITY NOT NULL,
  "day"            date    NOT NULL,
  "archive_id"     bigint  NOT NULL,
  "total"          integer NOT NULL,
  "bans"           integer NOT NULL,
  "products"       integer NOT NULL,
  "automated"      integer NOT NULL,
  "partial"        integer NOT NULL,
  "unautomated"    integer NOT NULL,
  "automated_bans" integer NOT NULL,
  "top_category"   text    NOT NULL,
  "top_count"      integer NOT NULL,
  CONSTRAINT "vinted_dsa_days_archive_id_check" CHECK ((archive_id > 0)),
  CONSTRAINT "vinted_dsa_days_check1" CHECK (((products >= 0) AND (products <= total))),
  CONSTRAINT "vinted_dsa_days_check2" CHECK (((automated >= 0) AND (automated <= total))),
  CONSTRAINT "vinted_dsa_days_check3" CHECK (((partial >= 0) AND (partial <= (total - automated)))),
  CONSTRAINT "vinted_dsa_days_check4" CHECK (((unautomated >= 0) AND (unautomated <= ((total - automated) - partial)))),
  CONSTRAINT "vinted_dsa_days_check5" CHECK (((automated_bans >= 0) AND (automated_bans <= LEAST(bans, automated)))),
  CONSTRAINT "vinted_dsa_days_check6" CHECK (((top_count >= 0) AND (top_count <= bans))),
  CONSTRAINT "vinted_dsa_days_check" CHECK (((bans >= 0) AND (bans <= total))),
  CONSTRAINT "vinted_dsa_days_day_check" CHECK (isfinite(day)),
  CONSTRAINT "vinted_dsa_days_day_key" UNIQUE (day),
  CONSTRAINT "vinted_dsa_days_pkey" PRIMARY KEY (id),
  CONSTRAINT "vinted_dsa_days_top_category_check" CHECK (((char_length(top_category) >= 1) AND (char_length(top_category) <= 150))),
  CONSTRAINT "vinted_dsa_days_total_check" CHECK ((total > 0))
);

ALTER TABLE "public"."vinted_dsa_days"
  ENABLE ROW LEVEL SECURITY;

CREATE TABLE "public"."vinted_monitor_votes" (
  "id"       bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  "user_id"  uuid                     NOT NULL,
  "category" text                     NOT NULL,
  "voted_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "vinted_monitor_votes_category_check"
    CHECK ((category = ANY (ARRAY['stable'::text, 'shipping'::text, 'visibility'::text, 'login'::text, 'messages'::text, 'payouts'::text]))),
  CONSTRAINT "vinted_monitor_votes_pkey" PRIMARY KEY (id),
  CONSTRAINT "vinted_monitor_votes_user_id_key" UNIQUE (user_id)
);

ALTER TABLE "public"."vinted_monitor_votes"
  ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.vinted_monitor_feedback (
  p_workspace_id uuid,
  p_category     text DEFAULT NULL::text
)
  RETURNS TABLE (
    category text,
    votes    bigint,
    mine     boolean
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_user uuid := (select auth.uid());
  v_cutoff timestamptz := statement_timestamp() - interval '60 minutes';
begin
  if v_user is null or public.team_can_sell(p_workspace_id) is not true then
    raise insufficient_privilege;
  end if;
  delete from public.vinted_monitor_votes v where v.voted_at <= v_cutoff;
  if p_category is not null then
    insert into public.vinted_monitor_votes(user_id,category,voted_at)
    values (v_user,p_category,statement_timestamp())
    on conflict (user_id) do update set category=excluded.category,voted_at=excluded.voted_at;
  end if;
  return query select v.category,count(*),bool_or(v.user_id=v_user)
    from public.vinted_monitor_votes v where v.voted_at > v_cutoff group by v.category;
end;
$function$;

CREATE OR REPLACE FUNCTION public.vinted_monitor_market (
  p_workspace_id uuid,
  p_days         integer
)
  RETURNS TABLE (
    kind           text,
    label          text,
    recent         bigint,
    previous       bigint,
    price          numeric,
    previous_price numeric,
    duration       numeric,
    mature         bigint,
    sold_fast      bigint
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_now timestamptz := statement_timestamp();
  v_start timestamptz := v_now - p_days * interval '24 hours';
begin
  if public.marketplace_can_manage(p_workspace_id) is not true then raise insufficient_privilege; end if;
  if p_days is null or p_days not in (7,30) then raise invalid_parameter_value; end if;
  return query
  with accounts as (
    select c.id,c.external_account_id from public.marketplace_connections c
    where c.workspace_id=p_workspace_id and c.marketplace='vinted' and c.external_account_id is not null
  ), sales as (
    select e.connection_id, e.body,
      case when public.marketplace_publication_time_valid(e.body->>'occurredAt',e.observed_at)
        then (e.body->>'occurredAt')::timestamptz end as sold_at
    from public.marketplace_account_entries e join accounts a on a.id=e.connection_id
    where e.workspace_id=p_workspace_id and e.kind='sale' and e.body->>'sellerId'=a.external_account_id
      and e.body->>'saleState' in ('sold','shipped','completed')
  ), items as (
    select distinct on (s.connection_id,i.item_id) s.connection_id, i.item_id, s.sold_at,
      case when s.body @> '{"isBundle":false,"currency":"EUR","currencyConfirmed":true,"itemCount":1}'
        and jsonb_array_length(s.body->'itemIds')=1 and jsonb_typeof(s.body->'price')='number'
        then (s.body->>'price')::numeric end as amount
    from sales s cross join lateral jsonb_array_elements_text(s.body->'itemIds') i(item_id)
    where s.sold_at >= v_start - p_days * interval '24 hours'
    order by s.connection_id,i.item_id,s.sold_at
  ), published as (
    select distinct on (j.connection_id,j.external_id) j.connection_id, j.external_id,
      j.snapshot#>>'{content,brandLabel}' as brand, j.snapshot#>>'{content,categoryLabel}' as category,
      j.verified_at as published_at
    from public.marketplace_listing_jobs j join accounts a on a.id=j.connection_id and a.external_account_id=j.external_account_id
    where j.workspace_id=p_workspace_id and j.action='publish' and j.state='confirmed'
      and j.provider_state='active' and j.external_id is not null and j.relist_entry_id is null
      and (j.verified_at between v_start - interval '168 hours' and v_now
        or exists (select from items i where i.connection_id=j.connection_id and i.item_id=j.external_id))
      and j.verified_at=public.marketplace_confirmed_publication_time(p_workspace_id,j.connection_id,j.external_id)
    order by j.connection_id,j.external_id,j.verified_at,j.id
  ), matched as (
    select coalesce(nullif(p.brand,''),e.body->>'brand') as brand, p.category,
      p.published_at,i.sold_at,i.amount,
      p.published_at between v_start - interval '168 hours' and v_now - interval '168 hours' as mature
    from published p full join items i on p.connection_id=i.connection_id and p.external_id=i.item_id
    left join public.marketplace_account_entries e on e.workspace_id=p_workspace_id
      and e.connection_id=i.connection_id and e.kind='publication' and e.external_id=i.item_id
  ), stats as (
    select d.dimension, btrim(d.name) as name,
      count(*) filter(where m.sold_at>=v_start) as n,
      count(*) filter(where m.sold_at<v_start) as old_n,
      round(avg(m.amount) filter(where m.sold_at>=v_start),2) as avg_price,
      round(avg(m.amount) filter(where m.sold_at<v_start),2) as old_price,
      round(avg(extract(epoch from m.sold_at-m.published_at)/86400)
        filter(where m.sold_at>=v_start and m.sold_at>=m.published_at),1) as days,
      count(*) filter(where m.mature) as eligible,
      count(*) filter(where m.mature and m.sold_at between m.published_at and m.published_at+interval '168 hours') as fast
    from matched m cross join lateral (values ('brand',m.brand),('category',m.category)) d(dimension,name)
    where nullif(btrim(d.name),'') is not null
    group by d.dimension,btrim(d.name)
    having count(m.sold_at)>0 or bool_or(m.mature)
    order by n desc,eligible desc,d.dimension,btrim(d.name) limit 800
  ), events as (
    select 'sale' as event,s.sold_at at time zone 'Europe/Berlin' as stamp from sales s where s.sold_at>=v_start
    union all
    select 'favorite',f.event_at at time zone 'Europe/Berlin'
    from public.marketplace_favorite_message_events f join accounts a on a.id=f.connection_id
    where f.workspace_id=p_workspace_id and f.event_at between v_start and v_now
  )
  select * from stats
  union all
  select event,((extract(isodow from stamp)::int-1)*8+extract(hour from stamp)::int/3)::text,
    count(*),0::bigint,null::numeric,null::numeric,null::numeric,0::bigint,0::bigint
    from events group by 1,2;
end;
$function$;

ALTER TABLE "public"."vinted_monitor_votes"
  ADD CONSTRAINT "vinted_monitor_votes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX vinted_monitor_votes_time ON public.vinted_monitor_votes USING btree (voted_at);

CREATE POLICY "Import adds daily aggregates" ON "public"."vinted_dsa_days"
  FOR INSERT
  TO "service_role"
  WITH CHECK (true);

CREATE POLICY "Import reads daily aggregates" ON "public"."vinted_dsa_days"
  FOR SELECT
  TO "service_role"
  USING (true);

CREATE POLICY "Import updates daily aggregates" ON "public"."vinted_dsa_days"
  FOR UPDATE
  TO "service_role"
  USING (true)
  WITH CHECK (true);

CREATE POLICY "Read EU daily aggregates" ON "public"."vinted_dsa_days"
  FOR SELECT
  TO "authenticated"
  USING (true);

COMMENT ON TABLE "public"."vinted_dsa_days" IS 'Vinted UAB nach EU-Eingangstag. Ein Datensatz kann Sperre und Produktentfernung zugleich enthalten.';

COMMENT ON TABLE "public"."vinted_monitor_votes" IS 'Eine aktuelle Rückmeldung zu Vinted DE pro Flipbase-Nutzer. Nur aggregiert auslesbar.';

revoke all on public.vinted_dsa_days from public, anon, authenticated, service_role;
grant select on public.vinted_dsa_days to authenticated;
grant select,insert,update on public.vinted_dsa_days to service_role;
revoke all on sequence public.vinted_dsa_days_id_seq from public, anon, authenticated, service_role;
grant usage,select on sequence public.vinted_dsa_days_id_seq to service_role;
revoke all on public.vinted_monitor_votes from public, anon, authenticated, service_role;
revoke all on sequence public.vinted_monitor_votes_id_seq from public, anon, authenticated, service_role;
revoke all on function public.vinted_monitor_feedback(uuid,text) from public, anon, service_role;
grant execute on function public.vinted_monitor_feedback(uuid,text) to authenticated;
revoke all on function public.vinted_monitor_market(uuid,integer) from public, anon, service_role;
grant execute on function public.vinted_monitor_market(uuid,integer) to authenticated;
