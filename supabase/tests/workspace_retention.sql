\set ON_ERROR_STOP on
begin;
select no_plan();
select has_column('public', 'workspaces', 'archived_at', 'Historischer Archivstatus bleibt erhalten');
select ok(not exists (
  select 1 from pg_proc where pronamespace='public'::regnamespace and proname=removed.name
), removed.name || ' ist in keiner Variante mehr vorhanden')
from (values ('create_workspace'), ('archive_workspace'), ('restore_workspace'), ('set_workspace_archive_state')) removed(name);
select ok(not has_table_privilege(client.name::name,'public.workspaces','insert,delete,truncate'),
  client.name || ' kann Konten weder anlegen noch löschen')
from (values ('authenticated'), ('anon')) client(name);
select ok(not exists (
  select 1 from pg_policies where schemaname='public' and tablename='workspaces' and cmd in ('INSERT','DELETE','ALL')
), 'Keine Einfüge- oder Löschpolicy für Konten');
select ok(not has_function_privilege('authenticated','public.protect_archived_workspace_data()','execute'),'Operativer Trigger bleibt intern');

-- Eigene Identitäten pro Rolle. Kein Schutztrigger wird für Rollenwechsel abgeschaltet.
insert into auth.users (id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('86000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'retention@example.test', 'unused', '{}', '{}', now(), now()),
 ('86000000-0000-4000-8000-000000000091', 'authenticated', 'authenticated', 'retention-admin@example.test', 'unused', '{}', '{}', now(), now()),
 ('86000000-0000-4000-8000-000000000092', 'authenticated', 'authenticated', 'retention-accountant@example.test', 'unused', '{}', '{}', now(), now()),
 ('86000000-0000-4000-8000-000000000093', 'authenticated', 'authenticated', 'retention-member@example.test', 'unused', '{}', '{}', now(), now()),
 ('86000000-0000-4000-8000-000000000099', 'authenticated', 'authenticated', 'retention-foreign@example.test', 'unused', '{}', '{}', now(), now());
insert into public.workspaces (shop_enabled, id, name) values
 (true, '86000000-0000-4000-8000-000000000002', 'Archiv'),
 (true, '86000000-0000-4000-8000-000000000003', 'Aktiv');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('86000000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000001','owner'),
 ('86000000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000091','admin'),
 ('86000000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000092','accountant'),
 ('86000000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000093','member'),
 ('86000000-0000-4000-8000-000000000003','86000000-0000-4000-8000-000000000001','owner');
insert into public.inventory_items(id,workspace_id,title,status) values
 ('86000000-0000-4000-8000-000000000004','86000000-0000-4000-8000-000000000002','Artikel','ready'),
 ('86000000-0000-4000-8000-000000000005','86000000-0000-4000-8000-000000000003','Aktiver Artikel','ready');
insert into public.item_costs(id,inventory_item_id,type,amount) values
 ('86000000-0000-4000-8000-000000000006','86000000-0000-4000-8000-000000000004','repair',12);
insert into public.purchases(id,workspace_id,type,title) values
 ('86000000-0000-4000-8000-000000000007','86000000-0000-4000-8000-000000000002','single','Entwurf');
insert into public.expense_categories(id,workspace_id,name,sort_order,is_default,created_by) values
 ('86000000-0000-4000-8000-000000000015','86000000-0000-4000-8000-000000000002','Eigene Ausgaben',900,false,'86000000-0000-4000-8000-000000000001');
insert into public.expense_recurring_rules(
  id,workspace_id,category_id,title,gross_amount,frequency,start_date,created_by
) values (
  '86000000-0000-4000-8000-000000000016',
  '86000000-0000-4000-8000-000000000002',
  '86000000-0000-4000-8000-000000000015',
  'Hosting',
  12,
  'monthly',
  '2026-09-01',
  '86000000-0000-4000-8000-000000000001'
);
insert into public.expenses(
  id,workspace_id,category_id,recurring_rule_id,occurrence_date,title,gross_amount,
  expense_date,status,payment_date,created_by
) values (
  '86000000-0000-4000-8000-000000000017',
  '86000000-0000-4000-8000-000000000002',
  '86000000-0000-4000-8000-000000000015',
  '86000000-0000-4000-8000-000000000016',
  '2026-09-01',
  'Hosting September',
  12,
  '2026-09-01',
  'open',
  null,
  '86000000-0000-4000-8000-000000000001'
);
insert into public.purchase_documents(
  id,workspace_id,purchase_id,document_type,original_file_name,storage_path,mime_type,file_size,created_by
) values (
  '86000000-0000-4000-8000-000000000018',
  '86000000-0000-4000-8000-000000000002',
  '86000000-0000-4000-8000-000000000007',
  'invoice',
  'Einkauf.pdf',
  'purchase-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000007/86000000-0000-4000-8000-000000000018.pdf',
  'application/pdf',
  12,
  '86000000-0000-4000-8000-000000000001'
);
insert into public.expense_documents(
  id,workspace_id,expense_id,document_type,original_file_name,storage_path,mime_type,file_size,created_by
) values (
  '86000000-0000-4000-8000-000000000019',
  '86000000-0000-4000-8000-000000000002',
  '86000000-0000-4000-8000-000000000017',
  'invoice',
  'Hosting.pdf',
  'expense-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000017/86000000-0000-4000-8000-000000000019.pdf',
  'application/pdf',
  12,
  '86000000-0000-4000-8000-000000000001'
);
insert into storage.objects(bucket_id,name) values
 ('purchase-documents','purchase-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000007/86000000-0000-4000-8000-000000000018.pdf'),
 ('expense-documents','expense-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000017/86000000-0000-4000-8000-000000000019.pdf');
insert into public.catalog_products(id,workspace_id,title,tracking_mode) values
 ('86000000-0000-4000-8000-000000000010','86000000-0000-4000-8000-000000000002','Mengenartikel','quantity');
insert into public.purchase_lines(id,workspace_id,purchase_id,catalog_product_id,title_snapshot,line_kind,ordered_quantity,unit_purchase_price,line_total) values
 ('86000000-0000-4000-8000-000000000011','86000000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000007','86000000-0000-4000-8000-000000000010','Mengenartikel','quantity',2,10,20);
-- Neue Rechnungen benötigen vollständige Unternehmensdaten im Test-Workspace.
insert into public.workspace_company_profiles(workspace_id, legal_name, street, house_number, postal_code, city, country_code, tax_number)
select id, 'Testinhaber', 'Testweg', '1', '12345', 'Bonn', 'DE', '123/456/789'
from public.workspaces where id::text like '86000000%'
on conflict (workspace_id) do update set legal_name = excluded.legal_name, street = excluded.street,
  house_number = excluded.house_number, postal_code = excluded.postal_code, city = excluded.city,
  country_code = excluded.country_code, tax_number = excluded.tax_number;
insert into public.invoices(id,workspace_id,invoice_number,order_number) values
 ('86000000-0000-4000-8000-000000000012','86000000-0000-4000-8000-000000000002','RE-1','ORD-1');
insert into public.store_orders(id,workspace_id,order_number) values
 ('86000000-0000-4000-8000-000000000013','86000000-0000-4000-8000-000000000002','ORD-1');
insert into public.market_research(id,workspace_id,query) values
 ('86000000-0000-4000-8000-000000000014','86000000-0000-4000-8000-000000000002','Artikel');
insert into public.invoice_items(invoice_id,title) values ('86000000-0000-4000-8000-000000000012','Belegposition');
insert into public.item_media(inventory_item_id,storage_path) values ('86000000-0000-4000-8000-000000000004','images/test.webp');
insert into public.store_order_items(store_order_id,inventory_item_id,item_title) values ('86000000-0000-4000-8000-000000000013','86000000-0000-4000-8000-000000000004','Artikel');
insert into public.research_comparables(research_id,platform,title,price) values ('86000000-0000-4000-8000-000000000014','ebay','Artikel',20);
set local role authenticated;
select set_config('request.jwt.claim.sub','86000000-0000-4000-8000-000000000001',true);
select throws_ok($$insert into public.workspaces(name) values ('Zusätzlich')$$,'42501',null,'Inhaber darf kein weiteres Konto anlegen');
select throws_ok($$update public.workspaces set archived_at=now() where id='86000000-0000-4000-8000-000000000002'$$,'42501','Der Archivstatus kann nicht geändert werden.','Direkte Archivierung ist gesperrt');
reset role;
-- Früher archiviertes Konto mit dem damals geschriebenen Journaleintrag.
update public.workspaces set archived_at=now() where id='86000000-0000-4000-8000-000000000002';
insert into public.business_events(workspace_id,entity_type,entity_id,event_type,actor_id,changes)
select id,'workspace',id,'workspace_archived','86000000-0000-4000-8000-000000000001',
  jsonb_build_object('archived_at',jsonb_build_object('before',null,'after',archived_at))
from public.workspaces where id='86000000-0000-4000-8000-000000000002';
set local role authenticated;
select is((select count(*)::int from public.list_business_events('86000000-0000-4000-8000-000000000002',
  '{"event_type":"workspace_archived"}',null,null,100)),1,'Inhaber kann die historische Archivierung im Journal lesen');
select throws_ok($$update public.workspaces set archived_at=null where id='86000000-0000-4000-8000-000000000002'$$,'42501','Der Archivstatus kann nicht geändert werden.','Direkte Wiederherstellung gesperrt');
select throws_ok($$select public.create_purchase('86000000-0000-4000-8000-000000000002','{"type":"single","title":"RPC-Einkauf","purchase_price":10}')$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','SECURITY DEFINER Einkauf-RPC gesperrt');
select throws_ok($$select public.record_sale('86000000-0000-4000-8000-000000000002','{"platform":"ebay","sale_date":"2026-09-04"}','[{"inventory_item_id":"86000000-0000-4000-8000-000000000004","title_snapshot":"Artikel","quantity":1,"unit_sale_price":20}]')$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','SECURITY DEFINER Verkauf-RPC gesperrt');
select throws_ok($$select public.receive_purchase_lines('86000000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000007','[{"purchase_line_id":"86000000-0000-4000-8000-000000000011","received_quantity":1,"received_at":"2026-09-04T12:00:00Z"}]')$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','SECURITY DEFINER Wareneingang-RPC gesperrt');
select ok((select archived_at is not null from public.workspaces where id='86000000-0000-4000-8000-000000000002'),'Archiv bleibt sichtbar');
select is((select count(*)::int from public.inventory_items where workspace_id='86000000-0000-4000-8000-000000000002'),1,'Artikel bleibt lesbar');
select is((select count(*)::int from public.expenses where workspace_id='86000000-0000-4000-8000-000000000002'),1,'Ausgaben bleiben lesbar');
select lives_ok($$select public.export_audit_snapshot('86000000-0000-4000-8000-000000000002','{}')$$,'Archivierter Workspace bleibt exportierbar');
select throws_ok($$update public.inventory_items set title='Neu' where id='86000000-0000-4000-8000-000000000004'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Update gesperrt');
select throws_ok($$delete from public.inventory_items where id='86000000-0000-4000-8000-000000000004'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Delete gesperrt');
select throws_ok($$update public.inventory_items set workspace_id='86000000-0000-4000-8000-000000000003' where id='86000000-0000-4000-8000-000000000004'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Verschieben aus Archiv gesperrt');
select throws_ok($$update public.item_costs set amount=13 where id='86000000-0000-4000-8000-000000000006'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Elternbezogene Kosten gesperrt');
select throws_ok($$update public.item_costs set inventory_item_id='86000000-0000-4000-8000-000000000005' where id='86000000-0000-4000-8000-000000000006'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Kind aus Archiv verschieben gesperrt');
select throws_ok($$update public.expenses set gross_amount=13 where id='86000000-0000-4000-8000-000000000017'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Ausgabenänderung gesperrt');
select throws_ok($$delete from public.purchase_documents where id='86000000-0000-4000-8000-000000000018'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Einkaufsbelegmetadaten gesperrt');
select throws_ok($$delete from public.expense_documents where id='86000000-0000-4000-8000-000000000019'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Ausgabenbelegmetadaten gesperrt');
select throws_ok($$insert into storage.objects(bucket_id,name) values ('purchase-documents','purchase-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000007/86000000-0000-4000-8000-000000000021.pdf')$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Einkaufsbeleg-Upload gesperrt');
select throws_ok($$insert into storage.objects(bucket_id,name) values ('expense-documents','expense-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000017/86000000-0000-4000-8000-000000000021.pdf')$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Ausgabenbeleg-Upload gesperrt');
select set_config('storage.allow_delete_query','true',true);
select throws_ok($$delete from storage.objects where bucket_id='purchase-documents' and name='purchase-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000007/86000000-0000-4000-8000-000000000018.pdf'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Einkaufsbeleg-Löschen gesperrt');
select throws_ok($$delete from storage.objects where bucket_id='expense-documents' and name='expense-documents/86000000-0000-4000-8000-000000000002/86000000-0000-4000-8000-000000000017/86000000-0000-4000-8000-000000000019.pdf'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Ausgabenbeleg-Löschen gesperrt');
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000002'$$,'42501',null,'Inhaber kann das Archiv nicht löschen');
select lives_ok($$update public.inventory_items set title='Neu' where id='86000000-0000-4000-8000-000000000005'$$,'Anderes Konto bleibt aktiv');
select is((select title from public.inventory_items where id='86000000-0000-4000-8000-000000000005'),'Neu','Aktiver Artikel wurde tatsächlich geändert');
reset role;
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000002'$$,'P0001','Das Konto enthält Geschäftsdaten und kann nicht gelöscht werden. Erfasste Belege und Buchungen müssen erhalten bleiben.','Auch ein privilegierter Aufruf darf das Archiv nicht löschen');
select is((select count(*)::int from public.purchase_documents where workspace_id='86000000-0000-4000-8000-000000000002'),1,'Einkaufsbeleg bleibt erhalten');
select is((select count(*)::int from public.expense_documents where workspace_id='86000000-0000-4000-8000-000000000002'),1,'Ausgabenbeleg bleibt erhalten');
select is((select count(*)::int from storage.objects where bucket_id in ('purchase-documents','expense-documents')
  and split_part(name,'/',2)='86000000-0000-4000-8000-000000000002'),2,'Beide gespeicherten Dateien bleiben erhalten');
select throws_ok($$delete from public.business_events where workspace_id='86000000-0000-4000-8000-000000000002'
  and event_type='workspace_archived'$$,'P0001','Fachliche Ereignisse sind unveränderbar.','Der historische Archivierungseintrag lässt sich nicht löschen');
select is((select count(*)::int from public.business_events where workspace_id='86000000-0000-4000-8000-000000000002' and event_type='workspace_archived'),1,'Genau ein Archivierungseintrag');
select is((select actor_id from public.business_events where workspace_id='86000000-0000-4000-8000-000000000002' and event_type='workspace_archived'),'86000000-0000-4000-8000-000000000001'::uuid,'Journal nennt Akteur');

-- Fehlende Pflichtfelder sind absichtlich egal: der Archivschutz muss vor
-- Elternbezogene Schreibwege einschließlich Medien und Belegpositionen.
select throws_ok(format('insert into public.%I(%I) values (%L)',table_name,parent_column,parent_id),'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.',table_name || ' blockiert Einfügen über Eltern')
from (values
 ('item_costs','inventory_item_id','86000000-0000-4000-8000-000000000004'),
 ('item_media','inventory_item_id','86000000-0000-4000-8000-000000000004'),
 ('invoice_items','invoice_id','86000000-0000-4000-8000-000000000012'),
 ('store_order_items','store_order_id','86000000-0000-4000-8000-000000000013'),
 ('research_comparables','research_id','86000000-0000-4000-8000-000000000014')
) children(table_name,parent_column,parent_id);
select throws_ok(format('update public.%I set %I=%I where %I=%L',table_name,parent_column,parent_column,parent_column,parent_id),'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.',table_name || ' blockiert Änderung über Eltern')
from (values
 ('item_costs','inventory_item_id','86000000-0000-4000-8000-000000000004'),
 ('item_media','inventory_item_id','86000000-0000-4000-8000-000000000004'),
 ('invoice_items','invoice_id','86000000-0000-4000-8000-000000000012'),
 ('store_order_items','store_order_id','86000000-0000-4000-8000-000000000013'),
 ('research_comparables','research_id','86000000-0000-4000-8000-000000000014')
) children(table_name,parent_column,parent_id);
select throws_ok(format('delete from public.%I where %I=%L',table_name,parent_column,parent_id),'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.',table_name || ' blockiert Löschen über Eltern')
from (values
 ('item_costs','inventory_item_id','86000000-0000-4000-8000-000000000004'),
 ('item_media','inventory_item_id','86000000-0000-4000-8000-000000000004'),
 ('invoice_items','invoice_id','86000000-0000-4000-8000-000000000012'),
 ('store_order_items','store_order_id','86000000-0000-4000-8000-000000000013'),
 ('research_comparables','research_id','86000000-0000-4000-8000-000000000014')
) children(table_name,parent_column,parent_id);
-- Fehlende Pflichtfelder sind absichtlich egal: der Archivschutz muss vor
-- Fachtriggern und Constraints greifen, auch bei privilegierten RPC-Schreibrechten.
select throws_ok(format('insert into public.%I(workspace_id) values (%L)',table_name,'86000000-0000-4000-8000-000000000002'),'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.',table_name || ' blockiert neue Zeilen')
from unnest(array['purchases','purchase_lines','purchase_costs','inventory_items','inventory_reconciliation_events','sales','sale_lines','sale_cost_entries','sale_line_lot_allocations','stock_lots','stock_movements','returns','invoices','shipping_orders','store_orders','bank_transactions','offline_purchase_entries','cash_wallet_sessions','catalog_products','email_confirmations','market_research','activity_logs','purchase_documents','expense_categories','expense_recurring_rules','expenses','expense_documents']) table_name;
set local role service_role;
select throws_ok($$update public.inventory_items set title='Service' where id='86000000-0000-4000-8000-000000000004'$$,'55000','Dieses Konto ist archiviert. Änderungen sind gesperrt.','Service-Rolle hat keinen operativen Bypass');
select throws_ok($$update public.workspaces set archived_at=null where id='86000000-0000-4000-8000-000000000002'$$,'42501','Der Archivstatus kann nicht geändert werden.','Service-Rolle darf das Archiv nicht öffnen');
reset role;

-- Admins erreichen den Status-Trigger. Für andere Rollen lässt RLS keine
-- änderbare Zeile zu. Eine fehlerfreie Anweisung allein belegt das nicht.
set local role authenticated;
select set_config('request.jwt.claim.sub','86000000-0000-4000-8000-000000000091',true);
select throws_ok($$update public.workspaces set archived_at=null where id='86000000-0000-4000-8000-000000000002'$$,'42501','Der Archivstatus kann nicht geändert werden.','Admin darf Status nicht direkt umgehen');
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000002'$$,'42501',null,'Admin darf das Archiv nicht löschen');
select lives_ok($$select public.export_audit_snapshot('86000000-0000-4000-8000-000000000002','{}')$$,'Admin kann Archiv exportieren');

select set_config('request.jwt.claim.sub','86000000-0000-4000-8000-000000000092',true);
with changed as (
  update public.workspaces set archived_at=null where id='86000000-0000-4000-8000-000000000002' returning id
)
select is((select count(*)::int from changed),0,'Buchhaltung kann das Archiv nicht öffnen');
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000002'$$,'42501',null,'Buchhaltung darf das Archiv nicht löschen');
select lives_ok($$select public.export_audit_snapshot('86000000-0000-4000-8000-000000000002','{}')$$,'Buchhaltung kann Archiv exportieren');

select set_config('request.jwt.claim.sub','86000000-0000-4000-8000-000000000093',true);
with changed as (
  update public.workspaces set archived_at=null where id='86000000-0000-4000-8000-000000000002' returning id
)
select is((select count(*)::int from changed),0,'Mitglied kann das Archiv nicht öffnen');
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000002'$$,'42501',null,'Mitglied darf das Archiv nicht löschen');
select is((select count(*)::int from public.inventory_items where workspace_id='86000000-0000-4000-8000-000000000002'),0,'Ohne Warenwirtschaftsfreigabe bleiben Artikel auch im Archiv gesperrt');
select throws_ok($$select public.list_business_events('86000000-0000-4000-8000-000000000002','{}',null,null,100)$$,'42501',null,'Mitglied darf nicht das gesamte Kontojournal lesen');

select set_config('request.jwt.claim.sub','86000000-0000-4000-8000-000000000099',true);
select is((select count(*)::int from public.workspaces where id='86000000-0000-4000-8000-000000000002'),0,'Fremder Nutzer sieht das Archiv nicht');
select is((select count(*)::int from public.inventory_items where workspace_id='86000000-0000-4000-8000-000000000002'),0,'Fremder Nutzer sieht keine archivierten Artikel');
with changed as (
  update public.workspaces set archived_at=null where id='86000000-0000-4000-8000-000000000002' returning id
)
select is((select count(*)::int from changed),0,'Fremder Nutzer kann das Archiv nicht öffnen');
select throws_ok($$select public.export_audit_snapshot('86000000-0000-4000-8000-000000000002','{}')$$,'42501',null,'Fremder Nutzer kann das Archiv nicht exportieren');
reset role;
select set_config('request.jwt.claim.sub','86000000-0000-4000-8000-000000000001',true);
select ok((select archived_at is not null from public.workspaces where id='86000000-0000-4000-8000-000000000002'),'Das historische Konto bleibt archiviert');
select is((select title from public.inventory_items where id='86000000-0000-4000-8000-000000000004'),'Artikel','Der archivierte Artikel bleibt unverändert');
select is((select count(*)::int from public.business_events where workspace_id='86000000-0000-4000-8000-000000000002' and event_type='workspace_restored'),0,'Kein neuer Wiederherstellungseintrag');

-- Leere Konten und bereits vor der Umstellung wiederhergestellte Konten.
insert into public.workspaces(shop_enabled, id,name) values (true, '86000000-0000-4000-8000-000000000020','Leer mit Journal'),(true, '86000000-0000-4000-8000-000000000021','Wirklich leer');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('86000000-0000-4000-8000-000000000020','86000000-0000-4000-8000-000000000001','owner'),
 ('86000000-0000-4000-8000-000000000021','86000000-0000-4000-8000-000000000001','owner');
insert into public.business_events(workspace_id,entity_type,entity_id,event_type,actor_id,created_at)
select id,'workspace',id,event_type,'86000000-0000-4000-8000-000000000001',occurred_at
from public.workspaces cross join (values
  ('workspace_archived',now()-interval '2 days'),
  ('workspace_restored',now()-interval '1 day')
) history(event_type,occurred_at)
where id='86000000-0000-4000-8000-000000000020';
set local role authenticated;
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000021'$$,'42501',null,'Inhaber darf auch ein leeres Konto nicht direkt löschen');
select is((select count(*)::int from public.workspaces where id='86000000-0000-4000-8000-000000000021'),1,'Leeres Konto bleibt erhalten');
select is((select count(*)::int from public.list_business_events('86000000-0000-4000-8000-000000000020',
  '{"event_type":"workspace_restored"}',null,null,100)),1,'Frühere Wiederherstellung bleibt lesbar');
reset role;
select lives_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000021'$$,'Privilegierte Bereinigung eines leeren Kontos bleibt möglich');
select is((select count(*)::int from public.workspaces where id='86000000-0000-4000-8000-000000000021'),0,'Leeres Konto tatsächlich gelöscht');
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000020'$$,'P0001','Das Konto enthält Geschäftsdaten und kann nicht gelöscht werden. Erfasste Belege und Buchungen müssen erhalten bleiben.','Journal allein verhindert Löschen auch nach früherer Wiederherstellung');
insert into public.workspaces(shop_enabled, id,name) values
 (true, '86000000-0000-4000-8000-000000000030','Nur eigene Kategorien'),
 (true, '86000000-0000-4000-8000-000000000040','Nur Ausgaben');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('86000000-0000-4000-8000-000000000030','86000000-0000-4000-8000-000000000001','owner'),
 ('86000000-0000-4000-8000-000000000040','86000000-0000-4000-8000-000000000001','owner');
insert into public.expense_categories(id,workspace_id,name,sort_order,is_default,created_by) values
 ('86000000-0000-4000-8000-000000000031','86000000-0000-4000-8000-000000000030','Leer',900,false,'86000000-0000-4000-8000-000000000001'),
 ('86000000-0000-4000-8000-000000000041','86000000-0000-4000-8000-000000000040','Laufend',900,false,'86000000-0000-4000-8000-000000000001');
insert into public.expenses(id,workspace_id,category_id,title,gross_amount,expense_date,status,created_by) values
 ('86000000-0000-4000-8000-000000000042','86000000-0000-4000-8000-000000000040','86000000-0000-4000-8000-000000000041','Hosting',12,'2026-09-01','open','86000000-0000-4000-8000-000000000001');
-- Auch die privilegierte Bereinigung muss die Aufbewahrungspflicht prüfen.
select lives_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000030'$$,'Leere eigene Kategorien verhindern die Löschung nicht');
select is((select count(*)::int from public.workspaces where id='86000000-0000-4000-8000-000000000030'),0,'Konto mit ausschließlich leeren Kategorien wurde tatsächlich entfernt');
select throws_ok($$delete from public.workspaces where id='86000000-0000-4000-8000-000000000040'$$,'P0001','Das Konto enthält Geschäftsdaten und kann nicht gelöscht werden. Erfasste Belege und Buchungen müssen erhalten bleiben.','Reine Ausgaben führen zur Archivierungsentscheidung');
select * from finish();
rollback;
