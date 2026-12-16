\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('38800000-0000-4000-8000-000000000001','authenticated','authenticated','bot-owner@example.test','{}','{}'),
 ('38800000-0000-4000-8000-000000000002','authenticated','authenticated','bot-other@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('38800000-0000-4000-8000-000000000001'),('38800000-0000-4000-8000-000000000002');
insert into public.workspaces(id,name) values ('38800000-0000-4000-8000-000000000011','Bot A'),('38800000-0000-4000-8000-000000000012','Bot B');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000001','owner'),
 ('38800000-0000-4000-8000-000000000012','38800000-0000-4000-8000-000000000002','owner');
insert into public.marketplace_connections(id,workspace_id,display_name) values
 ('38800000-0000-4000-8000-000000000021','38800000-0000-4000-8000-000000000011','Bot A'),
 ('38800000-0000-4000-8000-000000000022','38800000-0000-4000-8000-000000000011','Bot A2'),
 ('38800000-0000-4000-8000-000000000023','38800000-0000-4000-8000-000000000012','Bot B');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body) values
 ('38800000-0000-4000-8000-000000000031','38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','conversation','500','{}');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,parent_id,external_id,body,sort_at)
select '38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','message','38800000-0000-4000-8000-000000000031',n::text,
 jsonb_build_object('text','Hallo!','direction',case when n=4 then 'inbound' when n=5 then 'unknown' else 'outbound' end,'isAutomated',true),
 '2026-10-01'::timestamptz + n * interval '1 second' from generate_series(1,55) n;

-- Gleiche Texte und Anbieter-IDs in anderen Konten dürfen keine Automatikherkunft vortäuschen.
insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,state,execution_mode,external_message_id,external_conversation_id)
select '38800000-0000-4000-8000-000000000011',case when n=8 then '38800000-0000-4000-8000-000000000022'::uuid else '38800000-0000-4000-8000-000000000021'::uuid end,
 gen_random_uuid(),n::text,'100',now(),1,'Hallo!',case when n=3 then 'outcome_unknown' when n=12 then 'failed' else 'sent' end,
 case when n=1 then 'cloud' else 'local' end,n::text,case when n=6 then '999' when n=7 then null else '500' end
from generate_series(1,12) n where n not in (2,9,10);
insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,state,external_message_id,external_conversation_id) values
 ('38800000-0000-4000-8000-000000000012','38800000-0000-4000-8000-000000000023',gen_random_uuid(),'9','100',now(),1,'Hallo!','sent','9','500');

-- Angebotsbelege sind von Nachrichtenbelegen getrennt, auch bei gleicher Anbieter-ID.
update public.marketplace_connections set external_account_id='123' where id='38800000-0000-4000-8000-000000000021';
update public.marketplace_account_entries set body=body || jsonb_build_object('messageType',case when external_id='19' then 'text_message' else 'offer_message' end,
 'direction',case when external_id='20' then 'inbound' when external_id='21' then 'unknown' else 'outbound' end)
 where kind='message' and connection_id='38800000-0000-4000-8000-000000000021' and external_id::integer between 13 and 25;
insert into public.marketplace_favorite_message_events(workspace_id,connection_id,external_id,actor_id,item_id,event_at,setting_version,title,state,execution_mode,external_account_id,external_message_id,external_conversation_id,offer_state,external_offer_id)
select '38800000-0000-4000-8000-000000000011',case when n=18 then '38800000-0000-4000-8000-000000000022'::uuid else '38800000-0000-4000-8000-000000000021'::uuid end,
 gen_random_uuid(),n::text,'100',now(),1,'Automatisches Angebot','sent',case when n=13 then 'cloud' else 'local' end,
 case when n=22 then '999' else '123' end,case when n=23 then n::text else (1000+n)::text end,
 case when n=17 then '999' when n=24 then null else '500' end,
 case when n=15 then 'outcome_unknown' when n=16 then 'failed' else 'sent' end,
 case when n=23 then (1000+n)::text else n::text end
from generate_series(13,24) n;

create function pg_temp.page(p_cursor text default null) returns jsonb language sql as $$
 select public.marketplace_read_page('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','message',p_cursor,'38800000-0000-4000-8000-000000000031');
$$;
create function pg_temp.automated(p_id text) returns boolean language sql as $$
 select (entry->>'isAutomated')::boolean from jsonb_array_elements(pg_temp.page(pg_temp.page()->>'nextCursor')->'items') entry where entry->>'externalId'=p_id
 union all
 select (entry->>'isAutomated')::boolean from jsonb_array_elements(pg_temp.page()->'items') entry where entry->>'externalId'=p_id;
$$;

select ok(not has_table_privilege('authenticated','public.marketplace_favorite_message_events','select'),'Private Versandbelege bleiben geschützt');
select ok(not has_function_privilege('anon','public.marketplace_read_page(uuid,uuid,text,text,uuid)','execute'),'Keine anonymen Nachrichtenabrufe');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"38800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(jsonb_array_length(pg_temp.page()->'items'),50,'Erste Seite bleibt begrenzt');
select is(jsonb_array_length(pg_temp.page(pg_temp.page()->>'nextCursor')->'items'),5,'Herkunft bleibt auch auf der Folgeseite verfügbar');
select is(pg_temp.automated('1'),true,'Bestätigte Cloud-Antwort erkannt');
select is(pg_temp.automated('2'),false,'Manuelle Antwort mit identischem Text bleibt manuell');
select is(pg_temp.automated('3'),false,'Unbestätigter Versand bleibt unmarkiert');
select is(pg_temp.automated('4'),false,'Eingehende Nachricht bekommt keine eigene Automatikherkunft');
select is(pg_temp.automated('5'),false,'Unbekannte Richtung bekommt keine Automatikherkunft');
select is(pg_temp.automated('6'),false,'Beleg aus anderem Gespräch passt nicht');
select is(pg_temp.automated('7'),true,'Älterer bestätigter Extension-Beleg mit eindeutiger Nachrichten-ID bleibt erkennbar');
select is(pg_temp.automated('8'),false,'Gleiche Nachrichten-ID aus anderem Konto passt nicht');
select is(pg_temp.automated('9'),false,'Gleiche Nachrichten-ID aus anderem Workspace passt nicht');
select is(pg_temp.automated('10'),false,'Importiertes isAutomated wird durch den Versandbeleg ersetzt');
select is(pg_temp.automated('11'),true,'Bestätigte lokale Antwort mit Gesprächs-ID erkannt');
select is(pg_temp.automated('12'),false,'Fehlgeschlagener Versand bleibt unmarkiert');
select is(pg_temp.automated('13'),true,'Bestätigtes automatisches Cloud-Angebot bekommt Bot-Herkunft');
select is(pg_temp.automated('14'),true,'Bestätigtes automatisches Extension-Angebot bekommt Bot-Herkunft');
select is(pg_temp.automated('15'),false,'Unklarer Angebotsversand bekommt keine Bot-Herkunft');
select is(pg_temp.automated('16'),false,'Fehlgeschlagenes Angebot bekommt keine Bot-Herkunft');
select is(pg_temp.automated('17'),false,'Angebotsbeleg aus anderem Gespräch passt nicht');
select is(pg_temp.automated('18'),false,'Angebotsbeleg aus anderem Konto passt nicht');
select is(pg_temp.automated('19'),false,'Angebots-ID ist kein Beleg für eine Textnachricht');
select is(pg_temp.automated('20'),false,'Eingehendes Angebot bleibt ohne eigene Bot-Herkunft');
select is(pg_temp.automated('21'),false,'Unbekannte Angebotsrichtung bleibt ohne eigene Bot-Herkunft');
select is(pg_temp.automated('22'),false,'Angebotsbeleg einer früheren Kontoidentität passt nicht');
select is(pg_temp.automated('23'),false,'Nachrichten-ID ist kein Beleg für ein Angebot');
select is(pg_temp.automated('24'),false,'Angebotsbeleg ohne bestätigte Gesprächs-ID bleibt unmarkiert');
select is(pg_temp.automated('25'),false,'Manuelles Angebot bekommt kein Bot-Avatar');
select throws_ok($$select public.marketplace_read_page('38800000-0000-4000-8000-000000000012','38800000-0000-4000-8000-000000000023','activity')$$,'42501',null,'Fremder Workspace wird abgelehnt');
select throws_ok($$select public.marketplace_read_page('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022','message',null,'38800000-0000-4000-8000-000000000031')$$,'42501',null,'Fremdes Gespräch wird abgelehnt');
reset role;
update public.marketplace_account_entries set body='{"direction":"outbound","text":"Erneut importiert"}' where kind='message' and external_id='1' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is(pg_temp.automated('1'),true,'Neue Synchronisierung erhält die bestätigte Herkunft');
select is(pg_temp.automated('13'),true,'Bereits gespeicherte Angebote erhalten Herkunft ohne erneuten Versand');
reset role;
-- Die Kopfzeile verwendet den vorhandenen Inseratspreis statt eines alten privaten Angebotspreises.
update public.marketplace_account_entries set body='{"itemId":"100","itemPrice":24.21,"itemCurrency":"EUR"}'
 where id='38800000-0000-4000-8000-000000000031';
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body) values
 ('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021','publication','100','{"price":26.9,"currency":"EUR"}'),
 ('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000022','publication','100','{"price":99,"currency":"USD"}'),
 ('38800000-0000-4000-8000-000000000012','38800000-0000-4000-8000-000000000023','publication','100','{"price":88,"currency":"GBP"}');
create function pg_temp.article() returns jsonb language sql as $$
 select public.marketplace_read_snapshot('38800000-0000-4000-8000-000000000011','38800000-0000-4000-8000-000000000021')->'conversations'->'items'->0;
$$;
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,26.9::numeric,'Alter Angebotspreis im Kopf wird durch den passenden Inseratspreis ersetzt');
select is(pg_temp.article()->>'itemCurrency','EUR','Preis und Währung stammen gemeinsam aus demselben Inserat');
reset role;
savepoint article_price_case;
update public.marketplace_account_entries set body='{"price":0,"currency":"USD"}' where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,0::numeric,'Gültiger Nullpreis bleibt sichtbar');
select is(pg_temp.article()->>'itemCurrency','USD','Geänderte Inseratswährung wird zusammen mit dem Inseratspreis übernommen');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body=jsonb_set(body,'{itemId}','"101"') where id='38800000-0000-4000-8000-000000000031';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Andere Artikelkennung übernimmt keinen fremden Inseratspreis');
reset role;
rollback to savepoint article_price_case;
delete from public.marketplace_account_entries where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Gleiche Artikelkennung anderer Konten oder Workspaces wird nicht übernommen');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body='{"price":"26.9","currency":"EUR"}' where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Ungültiger Inseratspreistyp erhält den bisherigen Kopfpreis');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body='{"price":26.9,"currency":null}' where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Fehlende Inseratswährung erzeugt kein gemischtes Preispaar');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body='{"price":-1,"currency":"EUR"}' where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Negativer Inseratspreis erhält den bisherigen Kopfpreis');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body='{"price":26.9,"currency":"Euro"}' where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is(pg_temp.article()->>'itemCurrency','EUR','Ungültige Inseratswährung erhält die bisherige Währung');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body=jsonb_set(body,'{isBundle}','true') where id='38800000-0000-4000-8000-000000000031';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Bekanntes Bundle übernimmt keinen Einzelartikelpreis');
reset role;
rollback to savepoint article_price_case;
update public.marketplace_account_entries set body='{"price":null,"currency":"EUR"}' where kind='publication' and connection_id='38800000-0000-4000-8000-000000000021';
set local role authenticated;
select is((pg_temp.article()->>'itemPrice')::numeric,24.21::numeric,'Fehlender Inseratspreis erhält den bisherigen Kopfpreis');
reset role;
rollback to savepoint article_price_case;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"38800000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select pg_temp.page()$$,'42501',null,'Anderer Betreiber erhält keine Nachrichten dieses Workspaces');
select set_config('request.jwt.claims','{}',true);
select throws_ok($$select pg_temp.page()$$,'42501',null,'Ohne Benutzeridentität wird kein Chat ausgeliefert');
select set_config('request.jwt.claims','{"sub":"38800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$select pg_temp.page()$$,'Der Inhaber kann den aktiven Chat lesen');
reset role;
update public.workspaces set archived_at=now() where id='38800000-0000-4000-8000-000000000011';
set local role authenticated;
select throws_ok($$select pg_temp.page()$$,'42501',null,'Archiviertes Konto bleibt gesperrt');
reset role;
select * from finish();
rollback;
