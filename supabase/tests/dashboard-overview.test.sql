\set ON_ERROR_STOP on
-- Rechte und Aufbau der Übersichtsfunktionen. Dass jeder Betrag den Kostenregeln der App
-- entspricht, prüft supabase/test-support/dashboard-overview-parity.mjs.
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('79000000-0000-4000-8000-000000000001','authenticated','authenticated','overview-owner@example.test','{}','{}'),
 ('79000000-0000-4000-8000-000000000002','authenticated','authenticated','overview-member@example.test','{}','{}'),
 ('79000000-0000-4000-8000-000000000003','authenticated','authenticated','overview-accountant@example.test','{}','{}'),
 ('79000000-0000-4000-8000-000000000004','authenticated','authenticated','overview-stranger@example.test','{}','{}');
insert into public.workspaces(id,name) values ('79000000-0000-4000-8000-000000000011','Übersicht');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('79000000-0000-4000-8000-000000000011','79000000-0000-4000-8000-000000000001','owner'),
 ('79000000-0000-4000-8000-000000000011','79000000-0000-4000-8000-000000000002','member'),
 ('79000000-0000-4000-8000-000000000011','79000000-0000-4000-8000-000000000003','accountant');
insert into public.sales(id,workspace_id,platform,sale_date,sale_price,created_at) values
 ('79000000-0000-4000-8000-000000000021','79000000-0000-4000-8000-000000000011','vinted','2026-12-20',30,'2026-12-20T10:00:00Z'),
 ('79000000-0000-4000-8000-000000000022','79000000-0000-4000-8000-000000000011','ebay','2026-12-21',12.5,'2026-12-21T10:00:00Z'),
 ('79000000-0000-4000-8000-000000000023','79000000-0000-4000-8000-000000000011','vinted','2026-11-05',7,'2026-11-05T10:00:00Z');

create function pg_temp.overview(p_platform text default null) returns jsonb language sql as $$
  select public.read_dashboard_overview('79000000-0000-4000-8000-000000000011', p_platform,
    '2026-12-01','2026-12-24','2026-11-01','2026-11-24',false,1);
$$;

select is(
  (select count(*)::integer from pg_proc as f
    where f.pronamespace = 'public'::regnamespace
      and f.proname in ('dashboard_sale_page','read_dashboard_overview')
      and not f.prosecdef and f.provolatile = 's'
      and has_function_privilege('authenticated', f.oid, 'execute')
      and not has_function_privilege('anon', f.oid, 'execute')),
  2, 'Beide Funktionen lesen nur, laufen mit Nutzerrechten und sind ohne Anmeldung gesperrt');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"79000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(pg_temp.overview()->'current'->>'revenue','42.50','Umsatz des Zeitraums');
select is(pg_temp.overview()->'previous'->>'revenue','7.00','Umsatz des Vergleichszeitraums');
select is(pg_temp.overview()->'current'->'grossProfit','null'::jsonb,'Offene Einkaufskosten ergeben keinen Gewinn');
select is(pg_temp.overview('ebay')->'current'->>'sales','1','Plattformfilter');
select is(pg_temp.overview()->'soldPlatforms','["ebay","vinted"]'::jsonb,'Plattformen aller Verkäufe');
select is(pg_temp.overview()->'rows'->0->>'saleId','79000000-0000-4000-8000-000000000022','Neuester Verkauf zuerst');
select is(jsonb_array_length(pg_temp.overview()->'rows'),1,'Nur die angeforderten Zeilen');
select is(public.dashboard_sale_page('79000000-0000-4000-8000-000000000011',null,'2026-12-01','2026-12-24',2,1)->0->>'saleId',
  '79000000-0000-4000-8000-000000000021','Folgeseite schließt an');

select set_config('request.jwt.claims','{"sub":"79000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
select is(pg_temp.overview()->'current'->>'sales','0','Fremde sehen keine Verkäufe');
select is(pg_temp.overview()->>'hasSales','false','Fremde erfahren nicht, ob es Verkäufe gibt');
select is(pg_temp.overview()->'rows','[]'::jsonb,'Fremde sehen keine Zeilen');

select set_config('request.jwt.claims','{"sub":"79000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is(pg_temp.overview()->'current'->>'sales','0','Mitarbeiter ohne Bereichsfreigabe sehen keine Verkäufe');

-- PostgREST ruft vor jeder Anfrage den Schreibschutz für Steuerberater auf.
select set_config('request.jwt.claims','{"sub":"79000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select is(pg_temp.overview()->'current'->>'revenue','42.50','Steuerberater lesen die Übersicht');

reset role;
select * from finish();
rollback;
