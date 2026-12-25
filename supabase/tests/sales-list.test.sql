\set ON_ERROR_STOP on
-- Rechte und Aufbau der seitenweisen Verkaufsliste.
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('79500000-0000-4000-8000-000000000001','authenticated','authenticated','sales-list-owner@example.test','{}','{}'),
 ('79500000-0000-4000-8000-000000000002','authenticated','authenticated','sales-list-member@example.test','{}','{}'),
 ('79500000-0000-4000-8000-000000000003','authenticated','authenticated','sales-list-accountant@example.test','{}','{}'),
 ('79500000-0000-4000-8000-000000000004','authenticated','authenticated','sales-list-stranger@example.test','{}','{}');
insert into public.workspaces(id,name) values ('79500000-0000-4000-8000-000000000011','Verkaufsliste');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('79500000-0000-4000-8000-000000000011','79500000-0000-4000-8000-000000000001','owner'),
 ('79500000-0000-4000-8000-000000000011','79500000-0000-4000-8000-000000000002','member'),
 ('79500000-0000-4000-8000-000000000011','79500000-0000-4000-8000-000000000003','accountant');
-- 1001 gleichwertige Verkäufe: mehr als eine PostgREST-Antwort und nur über id unterscheidbar.
insert into public.sales(id,workspace_id,platform,sale_date,sale_price,created_at,external_order_id)
select ('79500000-0000-4000-9000-' || lpad(n::text,12,'0'))::uuid,'79500000-0000-4000-8000-000000000011',
  case when n % 2 = 0 then 'ebay' else 'vinted' end,'2026-06-01',10.01,'2026-06-01T10:00:00Z','BESTELLUNG-' || n
from generate_series(1,1001) as n;

create function pg_temp.sales_page(
  p_page integer default 1, p_search text default null, p_sale_id uuid default null, p_sort text default 'sale_date'
) returns jsonb language sql as $$
  select public.read_sales_page('79500000-0000-4000-8000-000000000011',
    p_search => p_search, p_page => p_page, p_sale_id => p_sale_id, p_sort => p_sort);
$$;

select is(
  (select count(*)::integer from pg_proc as f
    where f.pronamespace = 'public'::regnamespace
      and f.proname in ('sale_list_figures','read_sales_page','read_sales_control_totals','list_used_sale_platforms')
      and not f.prosecdef and f.provolatile = 's'
      and has_function_privilege('authenticated', f.oid, 'execute')
      and not has_function_privilege('anon', f.oid, 'execute')),
  4, 'Alle vier Funktionen lesen nur, laufen mit Nutzerrechten und sind ohne Anmeldung gesperrt');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"79500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(pg_temp.sales_page()->>'total','1001','Trefferzahl zählt alle Verkäufe');
select is(pg_temp.sales_page()->>'revenue','10020.01','Umsatz summiert alle Verkäufe, nicht nur die Seite');
select is(pg_temp.sales_page()->'result','null'::jsonb,'Offene Einkaufskosten ergeben keinen Gewinn');
select is(jsonb_array_length(pg_temp.sales_page()->'rows'),50,'Eine Seite enthält 50 Verkäufe');
select is(
  (select count(distinct entry->>'id')::integer from generate_series(1,21) as n,
    lateral jsonb_array_elements(pg_temp.sales_page(n)->'rows') as entry),
  1001, 'Alle Seiten zusammen zeigen jeden gleichwertigen Verkauf genau einmal');
select is(pg_temp.sales_page(99)->>'page','21','Zu hohe Seitenzahl zeigt die letzte Seite');
select is(pg_temp.sales_page(p_search => 'bestellung-1001')->'rows'->0->>'id',
  '79500000-0000-4000-9000-000000001001','Suche findet jeden Verkauf über die Bestellnummer');
select is(pg_temp.sales_page(p_search => '%')->>'total','0','Platzhalterzeichen werden wörtlich gesucht');
select is(pg_temp.sales_page(p_sale_id => '79500000-0000-4000-9000-000000000001')->>'page','21',
  'Ein verlinkter Verkauf bestimmt die Seite');
select throws_ok($$ select pg_temp.sales_page(p_sort => 'id; drop table') $$,'22023',null,'Unbekannte Sortierung wird abgelehnt');
select is(public.read_sales_control_totals('79500000-0000-4000-8000-000000000011')->>'count','1001','Kontrollanzahl');
select is(public.list_used_sale_platforms('79500000-0000-4000-8000-000000000011'),array['ebay','vinted'],'Verwendete Plattformen');

select set_config('request.jwt.claims','{"sub":"79500000-0000-4000-8000-000000000004","role":"authenticated"}',true);
select is(pg_temp.sales_page()->>'total','0','Fremde sehen keine Verkäufe');
select is(pg_temp.sales_page()->'rows','[]'::jsonb,'Fremde sehen keine Zeilen');
select is(pg_temp.sales_page(p_sale_id => '79500000-0000-4000-9000-000000000001')->>'page','1','Fremde erfahren nicht, ob ein Verkauf besteht');
select is(public.read_sales_control_totals('79500000-0000-4000-8000-000000000011')->>'count','0','Fremde sehen keine Kontrollwerte');
select is(public.list_used_sale_platforms('79500000-0000-4000-8000-000000000011'),'{}'::text[],'Fremde sehen keine Plattformen');

select set_config('request.jwt.claims','{"sub":"79500000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is(pg_temp.sales_page()->>'total','0','Mitarbeiter ohne Bereichsfreigabe sehen keine Verkäufe');

select set_config('request.jwt.claims','{"sub":"79500000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select is(pg_temp.sales_page()->>'total','1001','Steuerberater lesen die Verkaufsliste');

reset role;
select * from finish();
rollback;
