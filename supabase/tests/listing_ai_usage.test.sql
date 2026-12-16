begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
insert into auth.users(id,aud,role,email) values ('59600000-0000-4000-8000-000000000001','authenticated','authenticated','ai@example.test');
insert into public.workspaces(id,name) values ('59600000-0000-4000-8000-000000000011','KI-Test');
create function pg_temp.reserve(id integer, credits integer) returns text language sql as $$
 select public.reserve_listing_ai_credits(('59600000-0000-4000-8000-' || lpad(id::text,12,'0'))::uuid,
 '59600000-0000-4000-8000-000000000001','59600000-0000-4000-8000-000000000011','details','test',credits,4,'59600000-0000-4000-8000-000000000022')
$$;
select is(pg_temp.reserve(21,2),'reserved','Ersten Aufruf reservieren');
select is(pg_temp.reserve(21,2),'already_requested','Wiederholung derselben Anfrage kostet keine weiteren Credits');
select is(pg_temp.reserve(22,3),'credit_limit','Aufruf über dem verfügbaren Rest ablehnen');
select is(pg_temp.reserve(23,2),'reserved','Exakten Restbetrag reservieren');
select ok(not has_function_privilege('authenticated','public.reserve_listing_ai_credits(uuid,uuid,uuid,text,text,integer,integer,uuid)','execute'),'Kein Selbstbuchen');
select ok(not has_table_privilege('anon','public.listing_ai_usage','select'),'Anonyme sehen keine Aufrufe');
delete from public.workspaces where id='59600000-0000-4000-8000-000000000011';
select is((select sum(credits) from public.listing_ai_usage where workspace_id is null and user_id='59600000-0000-4000-8000-000000000001'),4::bigint,'Ein gelöschter Arbeitsbereich erneuert das persönliche Kontingent nicht');
set local role authenticated;
select set_config('request.jwt.claim.sub','59600000-0000-4000-8000-000000000001',true);
select is((public.listing_ai_month_usage()->>'used')::integer,4,'Eigene Credits lesbar');
select is((public.listing_ai_month_usage()->'recent'->0->>'requests')::integer,2,'Mehrere Aufrufe derselben Aktion werden gemeinsam angezeigt');
select set_config('request.jwt.claim.sub','59600000-0000-4000-8000-000000000002',true);
select is((public.listing_ai_month_usage()->>'used')::integer,0,'Fremder Verbrauch bleibt privat');
select is((public.listing_ai_month_usage()->>'unlimited')::boolean,false,'Monatslimit gilt für reguläre Nutzer');
reset role;
insert into public.platform_operators(user_id) values ('59600000-0000-4000-8000-000000000001');
set local role service_role;
select is(public.reserve_listing_ai_credits('59600000-0000-4000-8000-000000000024','59600000-0000-4000-8000-000000000001',null,'generate-background','test',25,0),'reserved','Plattformbetreiber können auch über dem Limit Bild-Credits buchen');
select is(public.reserve_listing_ai_credits('59600000-0000-4000-8000-000000000024','59600000-0000-4000-8000-000000000001',null,'generate-background','test',25,0),'already_requested','Auch für Betreiber nur eine Buchung je Anfrage');
set local role authenticated;
select set_config('request.jwt.claim.sub','59600000-0000-4000-8000-000000000001',true);
select is((public.listing_ai_month_usage()->>'used')::integer,29,'Auch oberhalb des Limits erfasst der Betreiberbericht alle Credits');
select is((public.listing_ai_month_usage()->>'unlimited')::boolean,true,'Der Betreiber sieht das aufgehobene Monatslimit');
reset role;
delete from public.platform_operators where user_id = '59600000-0000-4000-8000-000000000001';
select is(public.reserve_listing_ai_credits('59600000-0000-4000-8000-000000000025','59600000-0000-4000-8000-000000000001',null,'rewrite','test',1,4),'credit_limit','Nach Entzug der Betreiberrolle gilt das Monatslimit sofort');
select * from finish();
rollback;
