\set on_error_stop on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
-- Synthetischer Job innerhalb der zurückgerollten Testtransaktion, ohne Katalogprüfung.
delete from public.vinted_listing_categories;
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
values ('78000000-0000-4000-8000-000000000001','authenticated','authenticated','monitor@example.test','{}','{}'),
       ('78000000-0000-4000-8000-000000000002','authenticated','authenticated','other@example.test','{}','{}');
insert into public.workspaces(id,name) values
 ('78000000-0000-4000-8000-000000000011','Monitor'),('78000000-0000-4000-8000-000000000012','Andere');
insert into public.workspace_members(workspace_id,user_id,role)
values ('78000000-0000-4000-8000-000000000011','78000000-0000-4000-8000-000000000001','owner');
insert into public.vinted_monitor_votes(user_id,category,voted_at)
values ('78000000-0000-4000-8000-000000000002','messages',now()-interval '61 minutes');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id)
values ('78000000-0000-4000-8000-000000000021','78000000-0000-4000-8000-000000000011','Konto','connected','78001');
insert into public.marketplace_listing_drafts(workspace_id,created_by)
values ('78000000-0000-4000-8000-000000000011','78000000-0000-4000-8000-000000000001') returning id as draft_id \gset
insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,requested_by,request_id,request_hash,draft_revision,authorization_version,external_account_id,execution_mode,action,snapshot,state,external_id,provider_state,verified_at)
values ('78000000-0000-4000-8000-000000000011','78000000-0000-4000-8000-000000000021',:draft_id,'78000000-0000-4000-8000-000000000001',gen_random_uuid(),repeat('a',64),1,1,'78001','cloud','publish','{"content":{"brandLabel":"A","categoryLabel":"Jeans"}}','confirmed','123','active',now()-interval '8 days');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at)
select '78000000-0000-4000-8000-000000000011','78000000-0000-4000-8000-000000000021','sale',id,
 jsonb_build_object('sellerId','78001','itemIds',array[id],'saleState',state,'itemCount',1,'isBundle',false,
 'price',19.95,'currency','EUR','currencyConfirmed',true,'externalConversationId',id,'occurredAt',now()-interval '2 days'),now()
 from (values ('123','completed'),('124','cancelled')) t(id,state);

select ok(not has_table_privilege('authenticated','public.vinted_monitor_votes','select'),'Keine Einzelstimmen');
select ok(not has_table_privilege('authenticated','public.vinted_dsa_days','insert'),'Kein EU-Import über den Client');
select ok(not has_function_privilege('anon','public.vinted_monitor_feedback(uuid,text)','execute'),'Kein Gastzugriff');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"78000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.vinted_monitor_feedback('78000000-0000-4000-8000-000000000011')),0::bigint,'Abgelaufene Stimme ignoriert');
select is((select votes from public.vinted_monitor_feedback('78000000-0000-4000-8000-000000000011','stable') where mine),1::bigint,'Eine Stimme');
select is((select category from public.vinted_monitor_feedback('78000000-0000-4000-8000-000000000011','shipping')),'shipping','Stimme ersetzt');
select throws_ok($$select * from public.vinted_monitor_feedback('78000000-0000-4000-8000-000000000012','login')$$,'42501',null,'Kein fremder Zugriff');
select throws_ok($$select * from public.vinted_monitor_feedback('78000000-0000-4000-8000-000000000011','other')$$,'23514',null,'Nur bekannte Kategorien');
select throws_ok($$select * from public.vinted_monitor_market('78000000-0000-4000-8000-000000000012',7)$$,'42501',null,'Keine fremden Marktdaten');
select throws_ok($$select * from public.vinted_monitor_market('78000000-0000-4000-8000-000000000011',8)$$,'22023',null,'Nur zulässige Zeiträume');
select is((select sum(recent) from public.vinted_monitor_market('78000000-0000-4000-8000-000000000011',7) where kind='sale'),1::numeric,'Storno nicht gezählt');
select results_eq($$select label, recent, price, duration, mature, sold_fast from public.vinted_monitor_market('78000000-0000-4000-8000-000000000011',7) where kind='brand'$$,
 $$values ('A'::text,1::bigint,19.95,6.0,1::bigint,1::bigint)$$,'Preis, Alter und Abverkauf nur für zugeordnete Einzelartikel');
select * from finish();
rollback;
