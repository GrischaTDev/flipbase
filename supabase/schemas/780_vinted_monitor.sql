-- Tagesaggregate der EU und kurzlebige Rückmeldungen zum deutschen Vinted-Marktplatz.
create table public.vinted_dsa_days (
  id bigint generated always as identity primary key,
  day date not null unique check (isfinite(day)),
  archive_id bigint not null check (archive_id > 0),
  total integer not null check (total > 0),
  bans integer not null check (bans between 0 and total),
  products integer not null check (products between 0 and total),
  automated integer not null check (automated between 0 and total),
  partial integer not null check (partial between 0 and total - automated),
  unautomated integer not null check (unautomated between 0 and total - automated - partial),
  automated_bans integer not null check (automated_bans between 0 and least(bans, automated)),
  top_category text not null check (char_length(top_category) between 1 and 150),
  top_count integer not null check (top_count between 0 and bans)
);
comment on table public.vinted_dsa_days is 'Vinted UAB nach EU-Eingangstag. Ein Datensatz kann Sperre und Produktentfernung zugleich enthalten.';
alter table public.vinted_dsa_days enable row level security;
revoke all on public.vinted_dsa_days from public, anon, authenticated, service_role;
grant select on public.vinted_dsa_days to authenticated;
grant select,insert,update on public.vinted_dsa_days to service_role;
revoke all on sequence public.vinted_dsa_days_id_seq from public, anon, authenticated, service_role;
grant usage,select on sequence public.vinted_dsa_days_id_seq to service_role;
create policy "Read EU daily aggregates" on public.vinted_dsa_days for select to authenticated using (true);
create policy "Import reads daily aggregates" on public.vinted_dsa_days for select to service_role using (true);
create policy "Import adds daily aggregates" on public.vinted_dsa_days for insert to service_role with check (true);
create policy "Import updates daily aggregates" on public.vinted_dsa_days for update to service_role using (true) with check (true);

create table public.vinted_monitor_votes (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  category text not null check (category in ('stable','shipping','visibility','login','messages','payouts')),
  voted_at timestamptz not null default now()
);
comment on table public.vinted_monitor_votes is 'Eine aktuelle Rückmeldung zu Vinted DE pro Flipbase-Nutzer. Nur aggregiert auslesbar.';
create index vinted_monitor_votes_time on public.vinted_monitor_votes(voted_at);
alter table public.vinted_monitor_votes enable row level security;
revoke all on public.vinted_monitor_votes from public, anon, authenticated, service_role;
revoke all on sequence public.vinted_monitor_votes_id_seq from public, anon, authenticated, service_role;

-- Einzelstimmen bleiben auch für andere Mitglieder desselben Arbeitsbereichs unlesbar.
create function public.vinted_monitor_feedback(p_workspace_id uuid, p_category text default null)
returns table(category text, votes bigint, mine boolean)
language plpgsql volatile security definer set search_path='' as $$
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
$$;
revoke all on function public.vinted_monitor_feedback(uuid,text) from public, anon, service_role;
grant execute on function public.vinted_monitor_feedback(uuid,text) to authenticated;

-- Nur aggregierte Werte der administrierbaren Konten. Keine Käufer oder Gesprächsinhalte.
-- Die Belegprüfung und die Favoritenereignisse sind für Clients nicht direkt freigegeben.
create function public.vinted_monitor_market(p_workspace_id uuid, p_days integer)
returns table(kind text, label text, recent bigint, previous bigint, price numeric,
  previous_price numeric, duration numeric, mature bigint, sold_fast bigint)
language plpgsql stable security definer set search_path='' as $$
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
$$;
revoke all on function public.vinted_monitor_market(uuid,integer) from public, anon, service_role;
grant execute on function public.vinted_monitor_market(uuid,integer) to authenticated;
