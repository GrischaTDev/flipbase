-- Zweck: Kennzahlen, Verlauf und letzte Verkäufe der Übersicht in der Datenbank berechnen.
-- Betroffen: zwei Indizes auf public.sales und zwei neue, nur lesende Funktionen.
-- Kennzahlen, Verlauf und letzte Verkäufe der Übersicht. Beide Funktionen lesen nur und laufen
-- mit den Rechten des angemeldeten Nutzers, die Zeilenrechte der Tabellen gelten unverändert.
-- Erlös, Kosten und Ergebnis stammen aus sale_list_figures in 795_sales_list.sql.
-- supabase/test-support/dashboard-overview-parity.mjs vergleicht sie mit den Regeln der App.
create index if not exists sales_workspace_date_idx
  on public.sales (workspace_id, sale_date desc, created_at desc);
create index if not exists sales_workspace_platform_idx
  on public.sales (workspace_id, platform);

-- Eine Seite der letzten Verkäufe im Zeitraum, neueste zuerst, mit Versandstand.
create function public.dashboard_sale_page(
  p_workspace_id uuid, p_platform text, p_from date, p_to date, p_page integer, p_page_size integer
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'saleId', sale.entry->'id', 'date', sale.entry->'saleDate', 'platform', sale.entry->'platform',
    'articles', sale.entry->'title', 'imagePath', sale.entry->'imagePath',
    'shippingStatus', shipping.status,
    'revenue', sale.entry->'revenue', 'resultAfterDirectCosts', sale.entry->'result'
  ) order by sale.position), '[]'::jsonb)
  from jsonb_array_elements(public.read_sales_page(
    p_workspace_id, p_platform => p_platform, p_from => p_from, p_to => p_to,
    p_page => p_page, p_page_size => p_page_size
  )->'rows') with ordinality as sale(entry, position)
  cross join lateral (
    select case when count(distinct packed.status) = 1 then min(packed.status) end as status
    from public.shipping_orders as packed where packed.sale_id = (sale.entry->>'id')::uuid
  ) as shipping;
$$;
comment on function public.dashboard_sale_page(uuid, text, date, date, integer, integer) is
  'Eine Seite der letzten Verkäufe im Zeitraum mit einheitlichem Versandstand, neueste zuerst.';

-- Die App nennt die Kalendergrenzen des Geräts, dadurch braucht die Datenbank keine Zeitzone.
create function public.read_dashboard_overview(
  p_workspace_id uuid, p_platform text, p_from date, p_to date,
  p_previous_from date, p_previous_to date,
  p_monthly boolean, p_row_limit integer
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with counted as (
    select false as is_previous, figure.*
    from public.sale_list_figures(p_workspace_id, p_from, p_to) as figure
    union all
    select true, figure.*
    from public.sale_list_figures(p_workspace_id, p_previous_from, p_previous_to) as figure
  ),
  figures as materialized (
    select counted.*, sale.platform,
      case when p_monthly then date_trunc('month', sale.sale_date)::date else sale.sale_date end as bucket
    from counted
    join public.sales as sale on sale.id = counted.sale_id
    where sale.workspace_id = p_workspace_id and (p_platform is null or sale.platform = p_platform)
  ),
  totals as (
    select is_previous, count(*) as sales, count(*) filter (where result is null) as without_cost,
      sum(revenue) as revenue, sum(result) as result
    from figures group by is_previous
  ),
  buckets as (
    select is_previous, jsonb_agg(jsonb_build_object(
      'date', bucket, 'sales', sales, 'revenue', revenue,
      -- Ein Verkauf mit offenen Kosten macht auch die Summe unbekannt.
      'result', case when cost_known then result end) order by bucket) as entries
    from (
      select is_previous, bucket, count(*) as sales, sum(revenue) as revenue,
        sum(result) as result, bool_and(result is not null) as cost_known
      from figures group by is_previous, bucket
    ) as grouped
    group by is_previous
  ),
  platforms as (
    select is_previous, jsonb_agg(jsonb_build_object(
      'platform', platform, 'sales', sales, 'revenue', revenue) order by platform collate "C") as entries
    from (
      select is_previous, platform, count(*) as sales, sum(revenue) as revenue
      from figures group by is_previous, platform
    ) as grouped
    group by is_previous
  ),
  periods as (
    select period.is_previous, jsonb_build_object(
      'sales', coalesce(total.sales, 0),
      'salesWithoutCost', coalesce(total.without_cost, 0),
      'revenue', coalesce(total.revenue, 0),
      'grossProfit', case when coalesce(total.without_cost, 0) = 0 then coalesce(total.result, 0) end,
      'buckets', coalesce(bucket.entries, '[]'::jsonb),
      'platforms', coalesce(platform.entries, '[]'::jsonb)) as figures
    from (values (false), (true)) as period(is_previous)
    left join totals as total using (is_previous)
    left join buckets as bucket using (is_previous)
    left join platforms as platform using (is_previous)
  )
  select jsonb_build_object(
    'current', (select figures from periods where not is_previous),
    'previous', (select figures from periods where is_previous),
    'rows', public.dashboard_sale_page(p_workspace_id, p_platform, p_from, p_to, 1, p_row_limit),
    'hasSales', exists (select 1 from public.sales as sale where sale.workspace_id = p_workspace_id),
    'soldPlatforms', (
      select coalesce(jsonb_agg(used.platform order by used.platform collate "C"), '[]'::jsonb)
      from unnest(public.list_used_sale_platforms(p_workspace_id)) as used(platform)
      where exists (select 1 from public.sales as sale
        where sale.workspace_id = p_workspace_id and sale.platform = used.platform
          and sale.voided_at is null)),
    'purchaseDrafts', (
      select count(*) from public.purchases as purchase
      where purchase.workspace_id = p_workspace_id
        and purchase.entry_status = 'draft' and purchase.receiving_status <> 'archived'),
    'openPackages', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', shipping.id, 'platform', shipping.platform,
        'order_number', shipping.order_number, 'item_title', shipping.item_title
      ) order by shipping.created_at desc, shipping.id), '[]'::jsonb)
      from public.shipping_orders as shipping
      where shipping.workspace_id = p_workspace_id
        and shipping.status in ('ready_to_pack', 'label_printed'))
  );
$$;
comment on function public.read_dashboard_overview(uuid, text, date, date, date, date, boolean, integer) is
  'Alle Werte der Übersicht für ein Konto, einen Zeitraum und eine Plattform (null = alle) in einer Antwort.';

revoke all on function
  public.dashboard_sale_page(uuid, text, date, date, integer, integer),
  public.read_dashboard_overview(uuid, text, date, date, date, date, boolean, integer)
from public, anon, authenticated;
grant execute on function
  public.dashboard_sale_page(uuid, text, date, date, integer, integer),
  public.read_dashboard_overview(uuid, text, date, date, date, date, boolean, integer)
to authenticated, service_role;
