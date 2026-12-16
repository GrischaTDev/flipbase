begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
('57300000-0000-4000-8000-000000000001','authenticated','authenticated','vinted-combined@example.test','{}','{}'),
('57300000-0000-4000-8000-000000000002','authenticated','authenticated','vinted-combined-member@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('57300000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values
('57300000-0000-4000-8000-000000000011','Gemeinsames Postfach'),
('57300000-0000-4000-8000-000000000012','Fremder Workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000001','owner'),
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000002','member');
with assigned as (
  insert into public.team_roles(workspace_id,name,permissions)
  values('57300000-0000-4000-8000-000000000011','Testrolle',array['ebay']) returning workspace_id,id
)
update public.workspace_members m set team_role_id=r.id from assigned r
where m.workspace_id=r.workspace_id and m.role='member';
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values
('57300000-0000-4000-8000-000000000021','57300000-0000-4000-8000-000000000011','Konto A','connected','123'),
('57300000-0000-4000-8000-000000000022','57300000-0000-4000-8000-000000000011','Konto B','paused','456'),
('57300000-0000-4000-8000-000000000023','57300000-0000-4000-8000-000000000012','Fremdes Konto','connected','789');

insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,body)
select '57300000-0000-4000-8000-000000000011',
  '57300000-0000-4000-8000-000000000021','conversation',n::text,'2026-11-15T10:00:00Z',
  jsonb_build_object('title','Gespräch '||n,'occurredAt','2026-11-15T10:00:00Z','unread',false)
from generate_series(1,51) n;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,body) values
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000022','conversation','1','2026-11-01T10:00:00Z','{"title":"Ältere Anfrage","text":"Ist die Jacke noch da?","unread":true,"itemId":"80"}'),
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000022','publication','80','2026-11-01T10:00:00Z','{"title":"Jacke","publicationState":"active","price":25,"currency":"EUR"}'),
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000021','publication','80','2026-11-15T10:00:00Z','{"title":"Jacke","publicationState":"active","price":70,"currency":"EUR"}'),
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000022','publication','81','2026-11-01T10:00:00Z','{"title":"Importierter Entwurf","publicationState":"draft"}'),
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000022','sale','60','2026-11-20T10:00:00Z','{"title":"Heute versendet","saleState":"shipped","sellerId":"456","itemIds":["90"],"itemCount":1,"externalConversationId":"1","occurredAt":"2026-11-10T10:00:00Z"}'),
('57300000-0000-4000-8000-000000000011','57300000-0000-4000-8000-000000000021','sale','60','2026-11-15T10:00:00Z','{"title":"Später verkauft","saleState":"sold","sellerId":"123","itemIds":["90"],"itemCount":1,"externalConversationId":"1","occurredAt":"2026-11-15T10:00:00Z"}'),
('57300000-0000-4000-8000-000000000012','57300000-0000-4000-8000-000000000023','conversation','1','2026-11-20T10:00:00Z','{"title":"Fremde Anfrage","unread":true}');

select set_config('request.jwt.claim.sub','57300000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"57300000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
create function pg_temp.vinted_list(p_kind text,p_cursor text default null,p_query text default '',
  p_filter text default 'all',p_oldest_first boolean default false,p_connection_id uuid default null,p_entry_id uuid default null)
returns jsonb language sql stable as $$
  select public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011',
    p_kind,p_cursor,p_query,p_filter,p_oldest_first,p_connection_id,p_entry_id);
$$;

select is((pg_temp.vinted_list('conversation')->>'total')::integer,52,
  'Gemeinsame Liste zählt beide berechtigten Konten, einschließlich gespeicherter Daten bei Pause');
select is(jsonb_array_length(pg_temp.vinted_list('conversation')->'items'),50,
  'Auch bei mehr als 50 Treffern bleibt die erste Seite begrenzt');
select is(jsonb_array_length(pg_temp.vinted_list('conversation',pg_temp.vinted_list('conversation')->>'nextCursor')->'items'),2,
  'Gleiche Sortierzeiten lassen sich ohne Lücken und Dopplungen nachladen');
select is((pg_temp.vinted_list('conversation',p_query=>'ältere')->>'total')::integer,1,
  'Serverseitige Suche findet einen Treffer hinter der ersten Seite');
select is(pg_temp.vinted_list('conversation',p_oldest_first=>true)->'items'->0->>'title','Ältere Anfrage',
  'Älteste zuerst beginnt beim global ältesten Eintrag');
select is((pg_temp.vinted_list('conversation',p_filter=>'questions')->>'total')::integer,1,
  'Fragenfilter und Zähler gelten für die gemeinsame Liste');
select is((pg_temp.vinted_list('conversation',p_filter=>'unread')->'filterCounts'->>'unread')::integer,1,
  'Ungelesen-Zähler enthält auch frühere Seiten');
select is(pg_temp.vinted_list('conversation',p_query=>'ältere')->'items'->0->>'itemPrice','25',
  'Artikelpreis stammt aus dem zugehörigen Konto trotz identischer Anbieterkennung');
select is(pg_temp.vinted_list('sale')->'items'->0->>'title','Heute versendet',
  'Verkaufsliste verwendet den echten Status-Sortierschlüssel');
select is(pg_temp.vinted_list('sale')->'items'->0->>'conversationId',
  pg_temp.vinted_list('conversation',p_query=>'ältere')->'items'->0->>'id',
  'Verkauf verweist auf das zugehörige Konto und Gespräch');
select is((pg_temp.vinted_list('publication')->>'total')::integer,2,
  'Gleichnamige Artikel mit identischer Anbieterkennung bleiben beide sichtbar');
select is((pg_temp.vinted_list('provider_draft')->>'total')::integer,1,
  'Anbieterentwürfe sind von der sichtbaren Publikationsliste getrennt');
select throws_ok(
  $$ select pg_temp.vinted_list('conversation',pg_temp.vinted_list('conversation')->>'nextCursor',p_query=>'ältere') $$,
  '22023','Ungültiger Vinted-Listenzeiger','Cursor gehört zur aktiven Suche');
select throws_ok(
  $$ select pg_temp.vinted_list('conversation',p_connection_id=>'57300000-0000-4000-8000-000000000023') $$,
  '42501','Kontozugriff verweigert','Fremdes Konto ist als Einzelziel gesperrt');
select throws_ok(
  $$ select public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000012','conversation') $$,
  '42501','Kontozugriff verweigert','Fremder Workspace ist auch ohne Kontoauswahl gesperrt');

select ok(not exists(
  select 1 from jsonb_array_elements(pg_temp.vinted_list('conversation')->'items') item
  where item->>'readVersion' is distinct from public.marketplace_conversation_read_version(
    (item->>'workspaceId')::uuid,(item->>'connectionId')::uuid,(item->>'id')::uuid)),
  'Alle angezeigten Gespräche erhalten ihre vollständige Version, auch ohne Ungelesen-Markierung');
select ok(not exists(
  select 1 from jsonb_array_elements(pg_temp.vinted_list('conversation',
    pg_temp.vinted_list('conversation')->>'nextCursor')->'items') item
  where item->>'readVersion' is distinct from public.marketplace_conversation_read_version(
    (item->>'workspaceId')::uuid,(item->>'connectionId')::uuid,(item->>'id')::uuid)),
  'Auch die zweite gemeinsame Seite liefert die Version des jeweils richtigen Kontos');

-- Eine Lesebestätigung hinter der ersten Seite muss den globalen Filterzähler verändern.
reset role;
update public.marketplace_account_entries set body=body||'{"sourceUpdatedAt":"2026-11-01T10:00:00Z"}'::jsonb
where connection_id='57300000-0000-4000-8000-000000000022' and kind='conversation' and external_id='1';
update public.marketplace_account_entries e set conversation_read_version=
  public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id)
where e.connection_id='57300000-0000-4000-8000-000000000022' and e.kind='conversation' and e.external_id='1';
set local role authenticated;
select is((pg_temp.vinted_list('conversation')->'filterCounts'->>'unread')::integer,0,
  'Gelesenes Gespräch ohne gespeicherte Nachrichten fehlt auch hinter Seite eins im globalen Ungelesen-Zähler');
select is((pg_temp.vinted_list('conversation',p_filter=>'unread')->>'total')::integer,0,
  'Die passende Lesebestätigung entfernt das ältere Gespräch aus dem Ungelesen-Filter');
select is(pg_temp.vinted_list('conversation',p_query=>'ältere')->'items'->0->>'unread','false',
  'Der angezeigte Lesestatus stimmt trotz weiterhin gesetzter Anbieter-Markierung');

reset role;
update public.marketplace_account_entries set body=body||'{"sourceUpdatedAt":"2026-11-01T10:01:00Z"}'::jsonb
where connection_id='57300000-0000-4000-8000-000000000022' and kind='conversation' and external_id='1';
set local role authenticated;
select is((pg_temp.vinted_list('conversation')->'filterCounts'->>'unread')::integer,1,
  'Ohne gespeicherte Eingänge macht eine neue Anbieterzeit den bestätigten Stand wieder ungelesen');

reset role;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,parent_id,external_id,body,sort_at)
select workspace_id,connection_id,'message',id,'701','{"direction":"inbound","text":"Neue Frage"}',
  '2026-11-01T10:02:00Z'
from public.marketplace_account_entries
where connection_id='57300000-0000-4000-8000-000000000022' and kind='conversation' and external_id='1';
update public.marketplace_account_entries e set conversation_read_version=
  public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id)
where e.connection_id='57300000-0000-4000-8000-000000000022' and e.kind='conversation' and e.external_id='1';
set local role authenticated;
select is((pg_temp.vinted_list('conversation')->'filterCounts'->>'unread')::integer,0,
  'Die bestätigte Nachrichtenmenge entfernt den älteren Chat aus dem globalen Ungelesen-Zähler');

reset role;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,parent_id,external_id,body,sort_at)
select workspace_id,connection_id,'message',id,'801','{"direction":"outbound","text":"Eigene Antwort"}',
  '2026-11-01T10:03:00Z'
from public.marketplace_account_entries
where connection_id='57300000-0000-4000-8000-000000000022' and kind='conversation' and external_id='1';
set local role authenticated;
select is((pg_temp.vinted_list('conversation',p_filter=>'unread')->>'total')::integer,0,
  'Eine eigene Antwort ändert die gemeinsame Lesebestätigung nicht');

reset role;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,parent_id,external_id,body,sort_at)
select workspace_id,connection_id,'message',id,'702','{"direction":"inbound","text":"Noch eine Frage"}',
  '2026-11-01T10:04:00Z'
from public.marketplace_account_entries
where connection_id='57300000-0000-4000-8000-000000000022' and kind='conversation' and external_id='1';
set local role authenticated;
select is((pg_temp.vinted_list('conversation')->'filterCounts'->>'unread')::integer,1,
  'Eine neue eingehende Nachrichtenkennung hinter Seite eins wird im globalen Zähler erkannt');
select is(pg_temp.vinted_list('conversation',p_filter=>'unread')->'items'->0->>'title','Ältere Anfrage',
  'Der Ungelesen-Filter zeigt das erneut ungelesene Gespräch aus dem zweiten Konto');
select ok(not exists(
  select 1 from jsonb_array_elements(pg_temp.vinted_list('conversation',p_filter=>'unread')->'items') item
  where item->>'readVersion' is distinct from public.marketplace_conversation_read_version(
    (item->>'workspaceId')::uuid,(item->>'connectionId')::uuid,(item->>'id')::uuid)),
  'Zum Filtern berechnete Versionen werden vollständig an die sichtbaren Gespräche weitergegeben');

select set_config('request.jwt.claim.sub','57300000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"57300000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$ select pg_temp.vinted_list('conversation') $$,
  '42501','Kontozugriff verweigert','Mitglieder ohne Vinted erhalten keinen Zugriff auf die gemeinsame Liste');
select is((select count(*)::integer from public.marketplace_account_entries
  where workspace_id='57300000-0000-4000-8000-000000000011'),0,
  'Die Tabellen-RLS verbirgt Kontodaten weiterhin vor einfachen Workspace-Mitgliedern');
select set_config('request.jwt.claim.sub','57300000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"57300000-0000-4000-8000-000000000001","role":"authenticated"}',true);

-- Gesperrte Konten und aus ihnen neu eingestellte Inserate.
reset role;
update public.marketplace_connections set account_banned=true, account_banned_at='2026-12-01T10:00:00Z'
where id='57300000-0000-4000-8000-000000000022';
set local role authenticated;
select is((public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','publication')->>'total')::integer,2,
  'Ohne Angabe zeigt die Gesamtansicht auch gesperrte Konten');
select is((public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','publication',
  p_include_banned=>false)->>'total')::integer,1,
  'Gesamtansicht blendet gesperrte Konten auf Wunsch aus');
select is((public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','publication',
  p_connection_id=>'57300000-0000-4000-8000-000000000022',p_include_banned=>false)->>'total')::integer,1,
  'Ein gezielt gewähltes gesperrtes Konto zeigt seine Inserate weiter');
select throws_ok(
  $$ select public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','conversation',
    public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','conversation')->>'nextCursor',
    p_include_banned=>false) $$,
  '22023','Ungültiger Vinted-Listenzeiger','Cursor gehört zur gewählten Sperranzeige');
select throws_ok(
  $$ select public.marketplace_mark_banned_entry_reposted('57300000-0000-4000-8000-000000000011',
    '57300000-0000-4000-8000-000000000021',
    (select id from public.marketplace_account_entries where connection_id='57300000-0000-4000-8000-000000000021'
      and kind='publication' and external_id='80')) $$,
  '42501',null,'Inserate nicht gesperrter Konten werden nicht als neu eingestellt markiert');
select lives_ok(
  $$ select public.marketplace_mark_banned_entry_reposted('57300000-0000-4000-8000-000000000011',
    '57300000-0000-4000-8000-000000000022',
    (select id from public.marketplace_account_entries where connection_id='57300000-0000-4000-8000-000000000022'
      and kind='publication' and external_id='80')) $$,
  'Inserat eines gesperrten Kontos lässt sich als neu eingestellt markieren');
select lives_ok(
  $$ select public.marketplace_mark_banned_entry_reposted('57300000-0000-4000-8000-000000000011',
    '57300000-0000-4000-8000-000000000022',
    (select id from public.marketplace_account_entries where connection_id='57300000-0000-4000-8000-000000000022'
      and kind='publication' and external_id='80')) $$,
  'Erneutes Markieren bleibt ohne Fehler');
select is((public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','publication',
  p_connection_id=>'57300000-0000-4000-8000-000000000022')->>'total')::integer,0,
  'Neu eingestellte Inserate sind auch im gesperrten Konto ausgeblendet');
select is((select count(*)::integer from public.marketplace_account_entries
  where connection_id='57300000-0000-4000-8000-000000000022' and kind='publication' and external_id='80'),1,
  'Die Lesekopie des neu eingestellten Inserats bleibt erhalten');
select throws_ok(
  $$ insert into public.marketplace_reposted_account_entries(workspace_id,connection_id,entry_id)
    select workspace_id,connection_id,id from public.marketplace_account_entries
    where connection_id='57300000-0000-4000-8000-000000000021' and kind='publication' $$,
  '42501',null,'Markierungen entstehen nur über die geprüfte Funktion');

-- Der gemeinsame Lesezugriff behält die Sitzungs-, Lizenz- und Archivgrenzen bei.
reset role;
set local role anon;
select throws_ok(
  $$ select public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000011','conversation') $$,
  '42501','permission denied for function marketplace_read_vinted_list',
  'Die Rolle anon darf die gemeinsame Liste nicht ausführen');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
select throws_ok($$ select pg_temp.vinted_list('conversation') $$,
  '42501','Kontozugriff verweigert','Ohne Nutzerkennung im JWT bleibt die gemeinsame Liste gesperrt');
select set_config('request.jwt.claim.sub','57300000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',
  '{"sub":"57300000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}',true);
select throws_ok($$ select pg_temp.vinted_list('conversation') $$,
  '42501','Kontozugriff verweigert','Auch eine anonyme Sitzung mit passender Nutzerkennung erhält keinen Zugriff');
select set_config('request.jwt.claims','{"sub":"57300000-0000-4000-8000-000000000001","role":"authenticated"}',true);

reset role;
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at) values
('57300000-0000-4000-8000-000000000011','beta','active',60,now()-interval '61 days',now()-interval '1 day');
set local role authenticated;
select throws_ok($$ select pg_temp.vinted_list('conversation') $$,
  '42501','Kontozugriff verweigert','Eine abgelaufene Lizenz sperrt auch den Eigentümer von der gemeinsamen Liste aus');
reset role;
update public.workspace_licenses set status='suspended',starts_at=now(),ends_at=now()+interval '60 days'
where workspace_id='57300000-0000-4000-8000-000000000011';
set local role authenticated;
select throws_ok($$ select pg_temp.vinted_list('conversation') $$,
  '42501','Kontozugriff verweigert','Eine gesperrte Lizenz verweigert den Zugriff trotz verbleibender Laufzeit');
reset role;
update public.workspace_licenses set status='active'
where workspace_id='57300000-0000-4000-8000-000000000011';
set local role authenticated;
select is((pg_temp.vinted_list('conversation')->>'total')::integer,52,
  'Nach Freigabe einer gültigen Lizenz kann der Eigentümer seine gemeinsame Liste wieder lesen');
reset role;
update public.workspaces set archived_at=now() where id='57300000-0000-4000-8000-000000000011';
set local role authenticated;
select throws_ok($$ select pg_temp.vinted_list('conversation') $$,
  '42501','Kontozugriff verweigert','Ein archivierter Workspace bleibt auch mit gültiger Lizenz gesperrt');

-- Große Postfächer können bei Vinted ungelesen bleiben, obwohl Flipbase sie lokal bestätigt hat.
-- Der Lastfall nutzt einen eigenen Workspace, damit die fachlichen Fälle oben unverändert bleiben.
reset role;
insert into public.workspaces(id,name) values
('57300000-0000-4000-8000-000000000013','Großes gemeinsames Postfach');
insert into public.workspace_members(workspace_id,user_id,role) values
('57300000-0000-4000-8000-000000000013','57300000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values
('57300000-0000-4000-8000-000000000024','57300000-0000-4000-8000-000000000013','Lastfall A','connected','5731001'),
('57300000-0000-4000-8000-000000000025','57300000-0000-4000-8000-000000000013','Lastfall B','connected','5731002');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,sort_at,body)
select '57300000-0000-4000-8000-000000000013',
  case when n<=500 then '57300000-0000-4000-8000-000000000024'::uuid
    else '57300000-0000-4000-8000-000000000025'::uuid end,
  'conversation',n::text,'2026-11-15T10:00:00Z'::timestamptz+n*interval '1 second',
  jsonb_build_object('title','Lastfall '||n,'unread',true)
from generate_series(1,1000) n;
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,parent_id,external_id,sort_at,body)
select e.workspace_id,e.connection_id,'message',e.id,e.external_id||'-'||n,
  e.sort_at+n*interval '1 second','{"direction":"inbound","text":"Eingehende Nachricht"}'::jsonb
from public.marketplace_account_entries e cross join generate_series(1,10) n
where e.workspace_id='57300000-0000-4000-8000-000000000013' and e.kind='conversation';
update public.marketplace_account_entries e set conversation_read_version=
  public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id)
where e.workspace_id='57300000-0000-4000-8000-000000000013' and e.kind='conversation';
analyze public.marketplace_connections;
analyze public.marketplace_account_entries;
set local role authenticated;
set local statement_timeout='2s';
select is((public.marketplace_read_vinted_list('57300000-0000-4000-8000-000000000013','conversation')->>'total')::integer,1000,
  'Tausend lokal gelesene Gespräche mit je zehn Eingängen bleiben gemeinsam innerhalb von zwei Sekunden lesbar');
set local statement_timeout=0;
reset role;
select * from finish();
rollback;
