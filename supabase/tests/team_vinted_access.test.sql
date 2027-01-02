\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set owner '71000000-0000-4000-8000-000000000001'
\set seller '71000000-0000-4000-8000-000000000002'
\set team '71000000-0000-4000-8000-000000000011'
\set other '71000000-0000-4000-8000-000000000012'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','vinted-owner@example.test'),
  (:'seller','authenticated','authenticated','vinted-seller@example.test');
insert into public.platform_operators(user_id) values (:'owner');
insert into public.workspaces(id,name) values (:'team','Verkauf'),(:'other','Fremdes Team');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'seller','member');
insert into public.marketplace_connections(workspace_id,display_name,status,external_account_id)
  values (:'team','Kleiderschrank','connected','6601') returning id as connection \gset
insert into public.marketplace_connections(workspace_id,display_name,marketplace,external_account_id) values
  (:'team','Auktionen','ebay','6602'),(:'other','Fremdes Konto','vinted','6603');
insert into public.marketplace_wallet_balances(workspace_id,connection_id,external_account_id,
  available_cents,pending_cents,currency,has_bank_account,observed_at)
  select workspace_id,id,external_account_id,1250,11500,'EUR',true,now()
  from public.marketplace_connections where workspace_id in (:'team',:'other');
select array_agg(id) as requested from public.marketplace_connections
  where workspace_id in (:'team',:'other') \gset
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,body) values
  (:'team',:'connection','conversation','1',now(),'{"title":"Postfach","unread":true}'),
  (:'team',:'connection','publication','2',now(),'{"title":"Jacke","publicationState":"active"}'),
  (:'team',:'connection','sale','3',now(),'{"title":"Hose","sellerId":"6601","saleState":"sold","itemIds":["99"],"itemCount":1,"externalConversationId":"1","occurredAt":"2026-11-15T10:00:00Z"}');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,body)
  select workspace_id,id,'publication','4',now(),'{"title":"Alt","publicationState":"active"}'
  from public.marketplace_connections where workspace_id in (:'team',:'other');
insert into public.marketplace_reposted_account_entries(workspace_id,connection_id,entry_id)
  select workspace_id,connection_id,id from public.marketplace_account_entries
  where connection_id=:'connection' and external_id='4';

insert into public.marketplace_listing_drafts(workspace_id,connection_id,created_by)
  values (:'team',:'connection',:'owner') returning id as draft \gset
insert into public.marketplace_listing_images(workspace_id,draft_id,storage_path,file_name,mime_type,byte_size,state,created_by)
  values (:'team',:draft,:'team'||'/original.png','Jacke.png','image/png',100,'ready',:'owner');
insert into public.marketplace_shipping_labels(workspace_id,connection_id,external_transaction_id,
  external_shipment_id,title,storage_path,mime_type,byte_size)
  values (:'team',:'connection','3','12','Hose',:'team'||'/label.pdf','application/pdf',100);
insert into storage.objects(bucket_id,name) values
  ('vinted-media-library',:'team'||'/'||gen_random_uuid()||'.png'),
  ('vinted-media-library',:'other'||'/'||gen_random_uuid()||'.png'),
  ('vinted-media-library',:'team'||'/invalid.png'),
  ('marketplace-listing-media',:'team'||'/original.png'),
  ('marketplace-shipping-labels',:'team'||'/label.pdf');

set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
insert into public.vinted_account_phones(workspace_id,connection_id,phone_number)
  values (:'team',:'connection','01700000001');
select is((select phone_number from public.vinted_account_phones),'01700000001',
  'Die private Nummer behält die führende Null');
select id as phone_id from public.vinted_account_phones where connection_id=:'connection' \gset
select throws_ok($$select public.vinted_account_phone_key()$$,'42501',null,
  'Auch der Inhaber kann den Schlüssel nicht abrufen');
select throws_ok($$select encrypted_phone_number from public.vinted_account_phone_entries$$,'42501',null,
  'Die Anwendung liest keine verschlüsselten Rohdaten');
select throws_ok($$update public.vinted_account_phone_entries set encrypted_phone_number='abc'$$,'42501',null,
  'Die Anwendung kann die Verschlüsselung beim Schreiben nicht umgehen');
reset role;
select ok((select position(convert_to('01700000001','utf8') in encrypted_phone_number)=0
  and extensions.pgp_sym_decrypt(encrypted_phone_number,public.vinted_account_phone_key())='01700000001'
  from public.vinted_account_phone_entries where id=:phone_id),
  'Die gespeicherte Nummer ist verschlüsselt und vollständig wiederherstellbar');
set local role authenticated;
update public.vinted_account_phones set phone_number='+491700000002' where connection_id=:'connection';
select is((select phone_number from public.vinted_account_phones),'+491700000002',
  'Der Inhaber kann seine Zuordnung ändern');
select throws_ok($$update public.vinted_account_phones set phone_number='123'$$,'23514',null,
  'Unvollständige Nummern werden abgewiesen');
select throws_ok($$insert into public.vinted_account_phones(workspace_id,connection_id,phone_number)
  select workspace_id,id,'01700000003' from public.marketplace_connections where marketplace='ebay'$$,
  '42501',null,'Die Zuordnung ist auf Vinted beschränkt');
select ok(not (public.marketplace_list_connections(:'team')::text like '%491700000002%'),
  'Die allgemeine Kontoliste bleibt frei von privaten Telefonnummern');
select is((select payout_allowed from public.marketplace_read_wallet_balances(
  array[:'team'::uuid],:'requested')),true,'Beim Inhaber bleibt Auszahlen verfügbar');
select set_config('request.jwt.claim.sub',:'seller',true);
select ok(not public.marketplace_can_manage(:'team'),'Verkauf gewährt keine Kontoverwaltung');
select is_empty($$select 1 from public.vinted_account_phones$$,'Das Team sieht keine Telefonnummern');
select is(public.read_vinted_account_phone(:phone_id),null::text,
  'Auch mit bekannter Zeilen-ID kann das Team die Nummer nicht entschlüsseln');
select is_empty($$update public.vinted_account_phones set phone_number='01700000004' returning id$$,
  'Das Team kann die Nummer nicht ändern');
select is_empty($$delete from public.vinted_account_phones returning id$$,'Das Team kann die Nummer nicht löschen');
select throws_ok(format('insert into public.vinted_account_phones(workspace_id,connection_id,phone_number)
  values (%L,%L,''01700000004'')',:'team',:'connection'),'42501',null,
  'Teammitglieder können keine Nummer zuordnen');
select is_empty($$select 1 from public.marketplace_wallet_balances$$,
  'Die Bankkontoangabe bleibt für Mitarbeiter gesperrt');
select results_eq(format('select connection_id,available_cents,pending_cents,currency,payout_allowed
  from public.marketplace_read_wallet_balances(array[%L::uuid,%L::uuid],%L)',:'team',:'other',:'requested'),
  format('values (%L::uuid,1250::bigint,11500::bigint,''EUR''::text,false)',:'connection'),
  'Der Mitarbeiter sieht beide Beträge nur für Vinted im freigegebenen Team und darf nicht auszahlen');
select is_empty(format('select 1 from public.marketplace_read_wallet_balances(array[%L::uuid],%L)',
  :'other',:'requested'),'Eine falsche Kontoauswahl gibt keine Beträge zurück');
select is((select array_agg(id) from public.marketplace_connections),array[:'connection'::uuid],
  'Mitarbeiter sehen nur Vinted im eigenen Team');
select is(public.marketplace_list_connections(:'team')#>>'{connections,0,connectionId}',:'connection',
  'Die Kontoauswahl enthält das Vinted-Konto des Inhabers');
select is((select count(*) from public.marketplace_account_entries),4::bigint,
  'Einträge anderer Konten und Marktplätze bleiben verborgen');
select is((select count(*) from public.marketplace_visible_account_entries),3::bigint,
  'Neu eingestellte Inserate erscheinen nicht doppelt');
select is(public.marketplace_read_messages(:'team',:'connection',id)->'messages','[]'::jsonb,
  'Beim Öffnen eines Gesprächs sind auch die Versandstatus der Nachrichten lesbar')
  from public.marketplace_account_entries where connection_id=:'connection' and kind='conversation';
select is(array[snapshot#>>'{conversations,items,0,title}',snapshot#>>'{publications,items,0,title}',
  snapshot#>>'{sales,items,0,title}'],array['Postfach','Jacke','Hose'],
  'Postfach, Kleiderschrank und Verkäufe enthalten bestehende Daten')
  from public.marketplace_read_snapshot(:'team',:'connection') snapshot;
select is((select array_agg(bucket_id order by bucket_id) from storage.objects
  where split_part(name,'/',1) in (:'team',:'other')),
  array['marketplace-listing-media','marketplace-shipping-labels','vinted-media-library'],
  'Original, Versandschein und Mediathekbild sind lesbar, fremde und fehlerhafte Pfade bleiben gesperrt');
select is(public.marketplace_account_actions_read(:'team',:'connection')->'actions','[]'::jsonb,
  'Der Mitarbeiter kann Verkaufsaktionen laden');
select is(public.marketplace_list_listing_drafts_scoped(:'team','',null,20,null)#>>'{items,0,id}',:'draft',
  'Der Mitarbeiter sieht die Entwürfe des Kontos');
select is(public.marketplace_read_vinted_relisting_plans(:'team')->'items','[]'::jsonb,
  'Der Mitarbeiter lädt die Relist-Pläne aller Vinted-Konten');
select is(public.marketplace_read_relisting_plans(:'team',:'connection')->'items','[]'::jsonb,
  'Der Mitarbeiter lädt die Relist-Pläne eines Kontos');
select is(public.marketplace_read_action_overview(:'team',:'connection')->'actions','[]'::jsonb,
  'Der Mitarbeiter lädt die Aktionsübersicht');
-- Der Teamzugriff ist erteilt; abgelehnt wird erst der unbekannte Auftrag.
select throws_ok(format('select public.marketplace_reconcile_existing_publication(%L,''999999999'',1)',:'team'),
  '42501','Kein Zugriff auf diesen Inseratauftrag.','Der Mitarbeiter darf veröffentlichte Inserate zuordnen');
select throws_ok(format('select public.marketplace_list_listing_drafts_scoped(%L,'''',null,20,null)',:'other'),
  '42501',null,'Entwürfe eines fremden Teams bleiben gesperrt');
select is((select count(*) from pg_proc where pronamespace='public'::regnamespace and provolatile='v'
  and proname in ('marketplace_account_actions_read','marketplace_account_action_read','marketplace_account_action_find')),
  3::bigint,'PostgREST darf die Freigabe bei allen Aktionsabfragen mit FOR SHARE prüfen');

reset role;
insert into public.team_roles(workspace_id,name,permissions)
  values (:'team','Nur eBay',array['ebay']) returning id as role_id \gset
update public.workspace_members set team_role_id=:role_id where user_id=:'seller' and workspace_id=:'team';
set local role authenticated;
select throws_ok(format('select public.marketplace_read_snapshot(%L,%L)',:'team',:'connection'),
  '42501','Kontozugriff verweigert','Der Rollenwechsel sperrt die Vinted-Übersicht');
select throws_ok(format('select public.marketplace_list_listing_drafts_scoped(%L,'''',null,20,null)',:'team'),
  '42501',null,'Der Rollenwechsel sperrt die Entwürfe');
select throws_ok(format('select public.marketplace_read_vinted_relisting_plans(%L)',:'team'),
  '42501',null,'Der Rollenwechsel sperrt die Relist-Pläne aller Konten');
select throws_ok(format('select public.marketplace_read_relisting_plans(%L,%L)',:'team',:'connection'),
  '42501',null,'Der Rollenwechsel sperrt die Relist-Pläne eines Kontos');
select throws_ok(format('select public.marketplace_read_action_overview(%L,%L)',:'team',:'connection'),
  '42501',null,'Der Rollenwechsel sperrt die Aktionsübersicht');
select throws_ok(format('select public.marketplace_reconcile_existing_publication(%L,''999999999'',1)',:'team'),
  '42501','team_forbidden','Der Rollenwechsel sperrt die Zuordnung');
select is_empty($$select 1 from public.marketplace_connections where marketplace='vinted'$$,
  'Nach Entzug der Freigabe bleiben Vinted-Konten verborgen');
select is_empty($$select 1 from public.marketplace_account_entries$$,
  'Nach Entzug der Freigabe bleiben die Einträge verborgen');
select is_empty(format('select 1 from public.marketplace_read_wallet_balances(array[%L::uuid],%L)',
  :'team',:'requested'),'Nach Entzug der Vinted-Freigabe bleiben die Beträge verborgen');
select is_empty(format('select 1 from storage.objects where split_part(name,''/'',1)=%L',:'team'),
  'Nach Entzug der Freigabe lassen sich keine Dateien mehr abrufen');
select set_config('request.jwt.claim.sub',:'owner',true);
select results_eq($$delete from public.vinted_account_phones returning phone_number$$,
  $$values ('+491700000002'::text)$$,'Der Inhaber kann die eigene Nummer entfernen');
reset role;
insert into public.marketplace_connections(workspace_id,display_name) values (:'team','Entfernen')
  returning id as temporary_connection \gset
insert into public.vinted_account_phones(workspace_id,connection_id,user_id,phone_number)
  values (:'team',:'temporary_connection',:'owner','01700000005');
delete from public.marketplace_connections where id=:'temporary_connection';
select is_empty(format('select 1 from public.vinted_account_phone_entries where connection_id=%L',:'temporary_connection'),
  'Das Entfernen der Kontoverbindung löscht auch die Telefonnummer');
select * from finish();
rollback;
