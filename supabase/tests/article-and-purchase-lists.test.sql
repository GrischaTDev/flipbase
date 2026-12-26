\set ON_ERROR_STOP on
-- Rechte und Aufbau der seitenweisen Artikel- und Einkaufsliste sowie des Prüfwerts ganzer Listen.
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('79600000-0000-4000-8000-000000000001','authenticated','authenticated','article-list-owner@example.test','{}','{}'),
 ('79600000-0000-4000-8000-000000000004','authenticated','authenticated','article-list-stranger@example.test','{}','{}');
insert into public.workspaces(shop_enabled,id,name) values (true,'79600000-0000-4000-8000-000000000011','Artikel und Einkäufe');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('79600000-0000-4000-8000-000000000011','79600000-0000-4000-8000-000000000001','owner');

-- Je 1001 gleichwertige Zeilen: mehr als eine PostgREST-Antwort und nur über id unterscheidbar.
insert into public.catalog_products(id,workspace_id,title,created_at)
select ('79600000-0000-4000-9000-' || lpad(n::text,12,'0'))::uuid,'79600000-0000-4000-8000-000000000011','Konsole','2026-06-01T10:00:00Z'
from generate_series(1,1001) as n;
insert into public.purchases(id,workspace_id,type,purchase_date,purchase_price,title,notes,created_at,receiving_status,supplier_reference)
select ('79600000-0000-4000-a000-' || lpad(n::text,12,'0'))::uuid,'79600000-0000-4000-8000-000000000011','single','2026-06-01',10.01,'Konsole','Konsole','2026-06-01T10:00:00Z',
  case when n = 1001 then 'archived' else 'ordered' end,'BESTELLUNG-' || n
from generate_series(1,1001) as n;
insert into public.purchase_costs(workspace_id,purchase_id,type,amount) values
 ('79600000-0000-4000-8000-000000000011','79600000-0000-4000-a000-000000000001','shipping',4.99);
-- Zwei Stück mit bekanntem Einstandswert und ein Stück ohne.
insert into public.purchase_lines(id,workspace_id,purchase_id,catalog_product_id,title_snapshot,line_kind,ordered_quantity,received_quantity,unit_purchase_price,line_total)
values ('79600000-0000-4000-b000-000000000001','79600000-0000-4000-8000-000000000011','79600000-0000-4000-a000-000000000001','79600000-0000-4000-9000-000000000001','Konsole','quantity',2,2,7.5,15),
 ('79600000-0000-4000-b000-000000000002','79600000-0000-4000-8000-000000000011','79600000-0000-4000-a000-000000000002','79600000-0000-4000-9000-000000000002','Konsole','quantity',1,1,5,5);
insert into public.stock_lots(workspace_id,purchase_id,purchase_line_id,catalog_product_id,received_quantity,remaining_quantity,unit_cost) values
 ('79600000-0000-4000-8000-000000000011','79600000-0000-4000-a000-000000000001','79600000-0000-4000-b000-000000000001','79600000-0000-4000-9000-000000000001',2,2,7.5),
 ('79600000-0000-4000-8000-000000000011','79600000-0000-4000-a000-000000000002','79600000-0000-4000-b000-000000000002','79600000-0000-4000-9000-000000000002',1,1,null);

create function pg_temp.articles_page(
  p_page integer default 1, p_search text default null, p_view text default 'all', p_sort text default 'title'
) returns jsonb language sql as $$
  select public.read_articles_page('79600000-0000-4000-8000-000000000011',
    p_search => p_search, p_view => p_view, p_sort => p_sort, p_page => p_page);
$$;
create function pg_temp.purchases_page(
  p_page integer default 1, p_search text default null, p_status text default 'all', p_purchase_id uuid default null,
  p_sort text default 'purchase_date'
) returns jsonb language sql as $$
  select public.read_purchases_page('79600000-0000-4000-8000-000000000011',
    p_search => p_search, p_status => p_status, p_sort => p_sort, p_page => p_page, p_purchase_id => p_purchase_id);
$$;
create function pg_temp.revision(p_list text) returns text language sql as $$
  select public.read_list_revision('79600000-0000-4000-8000-000000000011', p_list);
$$;

select is(
  (select count(*)::integer from pg_proc as f
    where f.pronamespace = 'public'::regnamespace
      and f.proname in ('article_list_figures','read_articles_page','read_purchases_page','read_list_revision')
      and not f.prosecdef and f.provolatile = 's'
      and has_function_privilege('authenticated', f.oid, 'execute')
      and not has_function_privilege('anon', f.oid, 'execute')),
  4, 'Alle vier Funktionen lesen nur, laufen mit Nutzerrechten und sind ohne Anmeldung gesperrt');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"79600000-0000-4000-8000-000000000001","role":"authenticated"}',true);

select is(pg_temp.articles_page()->>'total','1001','Trefferzahl zählt alle Artikel');
select is(pg_temp.articles_page()->>'onHand','3','Bestand summiert alle Artikel, nicht nur die Seite');
select is(pg_temp.articles_page()->'inventoryValue','null'::jsonb,'Ein offener Einstandswert lässt die Summe offen');
select is(jsonb_array_length(pg_temp.articles_page()->'rows'),50,'Eine Seite enthält 50 Artikel');
select is(
  (select count(distinct entry->>'id')::integer from generate_series(1,21) as n,
    lateral jsonb_array_elements(pg_temp.articles_page(n)->'rows') as entry),
  1001, 'Alle Seiten zusammen zeigen jeden gleichwertigen Artikel genau einmal');
select is(pg_temp.articles_page(99)->>'page','21','Zu hohe Seitenzahl zeigt die letzte Artikelseite');
select is(pg_temp.articles_page(p_view => 'stock')->>'total','2','Die Ansicht Bestand zeigt nur Artikel mit Menge');
select is(
  (select entry->>'inventoryValue' from jsonb_array_elements(pg_temp.articles_page(p_view => 'stock')->'rows') as entry
    where entry->>'id' = '79600000-0000-4000-9000-000000000001'),
  '15.00','Der Bestandswert zählt Menge mal Einstandswert');
select is(pg_temp.articles_page(p_search => '%')->>'total','0','Platzhalterzeichen werden wörtlich gesucht');
select throws_ok($$ select pg_temp.articles_page(p_sort => 'id; drop table') $$,'22023',null,'Unbekannte Artikelsortierung wird abgelehnt');
select throws_ok($$ select pg_temp.articles_page(p_view => 'alles') $$,'22023',null,'Unbekannte Artikelansicht wird abgelehnt');

select is(pg_temp.purchases_page()->>'total','1000','Trefferzahl zählt alle nicht archivierten Einkäufe');
select is(pg_temp.purchases_page()->>'totalCost','10014.99','Gesamtkosten summieren alle Einkäufe samt Zusatzkosten');
select is(pg_temp.purchases_page()->>'totalUnits','3','Stückzahl summiert alle Einkäufe');
select is(pg_temp.purchases_page()->>'purchaseCount','1001','Die Kontoanzahl enthält auch archivierte Einkäufe');
select is(pg_temp.purchases_page(p_status => 'archived')->>'total','1','Das Archiv zeigt nur archivierte Einkäufe');
select is(
  (select count(distinct entry->>'id')::integer from generate_series(1,20) as n,
    lateral jsonb_array_elements(pg_temp.purchases_page(n)->'rows') as entry),
  1000, 'Alle Seiten zusammen zeigen jeden gleichwertigen Einkauf genau einmal');
select is(pg_temp.purchases_page(p_search => 'bestellung-777')->'rows'->0->>'id',
  '79600000-0000-4000-a000-000000000777','Suche findet jeden Einkauf über die Referenz');
select is(pg_temp.purchases_page(p_purchase_id => '79600000-0000-4000-a000-000000000001')->>'page','20',
  'Ein verlinkter Einkauf bestimmt die Seite');
select throws_ok($$ select pg_temp.purchases_page(p_sort => 'id; drop table') $$,'22023',null,'Unbekannte Einkaufssortierung wird abgelehnt');
select throws_ok($$ select pg_temp.purchases_page(p_status => 'alles') $$,'22023',null,'Unbekannter Einkaufsstatus wird abgelehnt');

select matches(pg_temp.revision('purchases'),'^1004:','Der Prüfwert der Einkäufe umfasst auch Positionen und Kosten');
select throws_ok($$ select pg_temp.revision('sales') $$,'22023',null,'Unbekannte Listen werden abgelehnt');
select set_config('test.purchases', pg_temp.revision('purchases'), true),
  set_config('test.products', pg_temp.revision('catalog_products'), true);
reset role;
-- Eine eigene Untertransaktion vergibt eine neue Zeilenversion wie ein späterer Schreibvorgang.
savepoint later_write;
update public.purchase_costs set amount = 5.99 where purchase_id = '79600000-0000-4000-a000-000000000001';
set local role authenticated;
select isnt(pg_temp.revision('purchases'),current_setting('test.purchases'),'Geänderte Zusatzkosten ändern den Prüfwert der Einkäufe');
select is(pg_temp.revision('catalog_products'),current_setting('test.products'),'Der Prüfwert anderer Listen bleibt gleich');

select set_config('request.jwt.claims','{"sub":"79600000-0000-4000-8000-000000000004","role":"authenticated"}',true);
select is(pg_temp.articles_page()->>'total','0','Fremde sehen keine Artikel');
select is(pg_temp.articles_page()->'rows','[]'::jsonb,'Fremde sehen keine Artikelzeilen');
select is(pg_temp.purchases_page()->>'total','0','Fremde sehen keine Einkäufe');
select is(pg_temp.purchases_page()->>'purchaseCount','0','Fremde erfahren keine Anzahl');
select is(pg_temp.purchases_page()->'suppliers','[]'::jsonb,'Fremde sehen keine Verkäufer');
select is(pg_temp.purchases_page(p_purchase_id => '79600000-0000-4000-a000-000000000001')->>'page','1','Fremde erfahren nicht, ob ein Einkauf besteht');
select is(pg_temp.revision('purchases'),'0:0','Fremde sehen keinen Prüfwert');

reset role;
select * from finish();
rollback;
