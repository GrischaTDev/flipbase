\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();
\set owner '66000000-0000-4000-8000-000000000001'
\set admin '66000000-0000-4000-8000-000000000002'
\set standard_owner '66000000-0000-4000-8000-000000000004'
\set existing '66000000-0000-4000-8000-000000000005'
\set invited '66000000-0000-4000-8000-000000000006'
\set stray '66000000-0000-4000-8000-000000000007'
\set leaving '66000000-0000-4000-8000-000000000008'
\set team '66000000-0000-4000-8000-000000000011'
\set standard_team '66000000-0000-4000-8000-000000000012'

insert into auth.users(id,aud,role,email) values
  (:'owner','authenticated','authenticated','team-owner@example.test'),
  (:'admin','authenticated','authenticated','team-admin@example.test'),
  (:'standard_owner','authenticated','authenticated','team-standard@example.test'),
  (:'existing','authenticated','authenticated','team-existing@example.test'),
  (:'leaving','authenticated','authenticated','team-leaving@example.test');
insert into public.workspaces(id,name) values (:'team','Pro-Team'),(:'standard_team','Standard-Team');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'team',:'owner','owner'),(:'team',:'admin','admin'),(:'standard_team',:'standard_owner','owner');

create function pg_temp.pay(p_actor uuid,p_plan text,p_invoice text)
returns void language plpgsql as $$
declare booking public.cloud_beta_subscriptions;
begin
  select * into booking from public.account_subscription_checkout_claim(p_actor,p_plan,0);
  perform public.account_subscription_apply(p_actor,booking.revision,'sub_team_'||p_actor,'active',null,
    p_plan,date_trunc('second',now())-interval '1 day',date_trunc('second',now())+interval '29 days',
    p_invoice,null,null,0);
end;
$$;
create function pg_temp.hash(p_value text) returns text language sql as $$
  select encode(extensions.digest(p_value,'sha256'),'hex');
$$;
select pg_temp.pay(:'owner','pro','in_team_pro');
select pg_temp.pay(:'standard_owner','standard','in_team_standard');

select is(array[public.account_team_member_limit('beta'),public.account_team_member_limit('standard'),
    public.account_team_member_limit('pro'),public.account_team_member_limit('ultra')],array[1,1,3,5],
  'Tarife erlauben Beta 1, Standard 1, Pro 3 und Ultra 5 Personen');
select is(public.workspace_team_member_limit(:'team'),3,'Bezahltes Pro des Inhabers erlaubt drei Personen');
select is(public.workspace_team_member_limit(:'standard_team'),1,'Standard erlaubt nur den Inhaber');
select is(public.workspace_team_member_count(:'team'),2,'Inhaber und Administrator belegen zwei Plätze');

select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'admin',:'team',' Neu@Example.test ','member',pg_temp.hash('neu')),'Administratoren laden Mitarbeiter ein');
select is((select email from public.team_invitations where token_hash=pg_temp.hash('neu')),'neu@example.test',
  'Die Adresse wird einheitlich klein gespeichert');
select is(public.workspace_team_member_count(:'team'),3,'Offene Einladungen reservieren einen Platz');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','voll@example.test','admin',pg_temp.hash('voll')),'P0001','team_limit_reached',
  'Ein volles Pro-Team lädt keine vierte Person ein');
select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','steuer@example.test','accountant',pg_temp.hash('steuer')),
  'Steuerberater bleiben auch bei vollem Team einladbar');
select is(public.workspace_team_member_count(:'team'),3,'Steuerberater zählen nicht zur Grenze');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'standard_owner',:'standard_team','mitarbeiter@example.test','member',pg_temp.hash('standard')),
  'P0001','team_limit_reached','Standard kann keine weitere Person einladen');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','team-existing@example.test','accountant',pg_temp.hash('bestehend')),
  '23505','team_existing_account','Wer schon ein eigenes Flipbase-Konto hat, wird nicht eingeladen');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'existing',:'team','fremd@example.test','accountant',pg_temp.hash('fremd')),
  '42501','team_forbidden','Nur Inhaber und Administratoren des Kontos laden ein');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','inhaber@example.test','owner',pg_temp.hash('inhaber')),
  '22023','team_invalid_role','Die Inhaberrolle wird nie vergeben');
select ok(not has_function_privilege('authenticated','public.create_team_invitation(uuid,uuid,text,text,text,timestamptz)','EXECUTE'),
  'Einladungen entstehen nur über die Serverfunktion mit geprüfter Identität');

-- Fremde Auth-Konten ohne gültige Einladung bekommen kein Team.
select throws_ok(format($sql$insert into auth.users(id,aud,role,email,raw_user_meta_data)
  values (%L,'authenticated','authenticated','fremd@example.test','{"team_invitation":"true"}')$sql$,:'stray'),
  '42501','Team-Einladung ist ungültig oder abgelaufen','Ohne offene Einladung entsteht kein Teamkonto');

insert into auth.users(id,aud,role,email,raw_user_meta_data,email_confirmed_at,encrypted_password)
  values (:'invited','authenticated','authenticated','neu@example.test','{"team_invitation":"true"}',now(),'gehasht');
select is((select count(*) from public.workspace_members where user_id=:'invited'),0::bigint,
  'Eingeladene Personen erhalten kein eigenes Konto');
select ok(exists(select 1 from public.profiles where id=:'invited'),'Das Profil für die Teamliste entsteht');
select is(public.accept_team_invitation(pg_temp.hash('neu'),:'invited')->>'workspace_id',:'team',
  'Die Annahme verbindet die Person mit dem einladenden Konto');
select is((select role from public.workspace_members where user_id=:'invited'),'member','Die Rolle aus der Einladung gilt');
select is(public.workspace_team_member_count(:'team'),3,'Angenommene Einladungen belegen keinen doppelten Platz');
select throws_ok(format('select public.accept_team_invitation(%L,%L)',pg_temp.hash('neu'),:'invited'),
  '22023','team_invitation_invalid','Ein Einladungslink gilt nur einmal');

select id as steuer_id from public.team_invitations where token_hash=pg_temp.hash('steuer') \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select throws_ok(format('insert into public.workspace_members(workspace_id,user_id,role) values (%L,%L,''member'')',
  :'team',:'existing'),'42501',null,'Administratoren können niemanden an der Einladung vorbei hinzufügen');
select throws_ok(format('update public.workspace_members set role=''admin'' where workspace_id=%L and user_id=%L',
  :'team',:'owner'),'42501','Die Inhaberrolle kann nicht geändert werden','Der Inhaber bleibt Inhaber');
select throws_ok(format('update public.workspace_members set role=''owner'' where workspace_id=%L and user_id=%L',
  :'team',:'invited'),'42501','Die Inhaberrolle kann nicht geändert werden','Niemand wird zum zweiten Inhaber');
select throws_ok(format('delete from public.workspace_members where workspace_id=%L and user_id=%L',
  :'team',:'owner'),'42501','Der Inhaber kann nicht entfernt werden','Der Inhaber kann nicht entfernt werden');
select throws_ok(format('update public.workspace_members set role=''fulfillment'' where workspace_id=%L and user_id=%L',
  :'team',:'invited'),'23514',null,'Rollen ohne eigene Rechte gibt es nicht mehr');
select is(jsonb_array_length(public.get_team_overview(:'team')->'invitations'),1,
  'Administratoren sehen die offene Steuerberater-Einladung');
select is((public.get_team_overview(:'team')->>'limit')::integer,3,'Die Übersicht nennt die Tarifgrenze');

select set_config('request.jwt.claim.sub',:'invited',true);
select is(public.get_team_overview(:'team')->'invitations','[]'::jsonb,'Mitarbeiter sehen keine Einladungen');
select throws_ok(format('select public.revoke_team_invitation(%L)',
  :'steuer_id'),
  '42501','team_invitation_unavailable','Mitarbeiter ziehen keine Einladungen zurück');

select set_config('request.jwt.claim.sub',:'owner',true);
select lives_ok(format('select public.revoke_team_invitation(%L)',
  :'steuer_id'),'Inhaber ziehen Einladungen zurück');
select lives_ok(format('delete from public.workspace_members where workspace_id=%L and user_id=%L',:'team',:'invited'),
  'Inhaber entfernen Mitarbeiter');
reset role;

select throws_ok(format('select public.inspect_team_invitation(%L)',pg_temp.hash('steuer')),
  '22023','team_invitation_invalid','Zurückgezogene Links sind ungültig');

-- Ein entferntes Mitglied ohne Konto kann erneut eingeladen werden.
select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','neu@example.test','accountant',pg_temp.hash('wieder')),
  'Entfernte Mitglieder ohne eigenes Konto sind wieder einladbar');
select is((public.inspect_team_invitation(pg_temp.hash('wieder'))->>'existing_user_id')::uuid,:'invited'::uuid,
  'Die Annahme erkennt das vorhandene Auth-Konto');
update public.workspace_members set role='member' where workspace_id=:'team' and user_id=:'admin';
select lives_ok(format('select public.accept_team_invitation(%L,%L)',pg_temp.hash('wieder'),:'invited'),
  'Steuerberater treten auch einem vollen Team bei');
select lives_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'owner',:'team','dritte@example.test','member',pg_temp.hash('dritte')),'Der dritte Platz wird reserviert');
select throws_ok(format('update public.workspace_members set role=''member'' where workspace_id=%L and user_id=%L',
  :'team',:'invited'),'P0001','team_limit_reached','Ein Steuerberater wird bei vollem Team nicht zum Mitarbeiter');

-- Beim Löschen eines Nutzers bleibt die Kaskade auf seine Inhaberschaft erlaubt.
select lives_ok(format('delete from auth.users where id=%L',:'leaving'),'Gelöschte Nutzer verlieren ihr eigenes Konto');

-- Getrennte Konten, Rollen und persönliche Benachrichtigungen.
update public.team_invitations set revoked_at=now() where token_hash=pg_temp.hash('dritte');
update auth.users set email_confirmed_at=now() where id=:'existing';
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select public.save_team_role(:'team',0,'Vinted-Verkauf',array['vinted']) as sell_role \gset
select public.invite_team_user(:'team','team-existing@example.test',:'existing','member',:sell_role);
select set_config('realtime.topic','user:'||:'existing'||':team_invitations',true);
select is((select count(*) from realtime.messages where topic=realtime.topic()
  and event='team_invitations_changed'),0::bigint,'Auch der Einladende empfängt kein fremdes Einladungssignal');
select is((select count(*) from public.my_team_invitations()),0::bigint,'Einladungen sind nur für Empfänger sichtbar');
select set_config('request.jwt.claim.sub',:'existing',true);
select is((select count(*) from realtime.messages where topic=realtime.topic()
  and event='team_invitations_changed' and private and payload-'id'='{}'::jsonb),1::bigint,
  'Die eingeladene Person empfängt ein privates Signal ohne Einladungsdaten');
select id as invite_id from public.my_team_invitations() where account_name is not null \gset
select public.respond_team_invitation(:invite_id,true);
select set_config('realtime.topic','user:'||:'existing'||':team_invitations',true);
select is((select count(*) from realtime.messages where topic=realtime.topic()
  and event='team_invitations_changed' and private),2::bigint,'Die Annahme aktualisiert auch andere Sitzungen');
select throws_ok(format('select public.respond_team_invitation(%s,true)',:invite_id),'42501','team_invitation_invalid','Interne Einladungen gelten einmalig');
select id as employee from public.workspace_members where workspace_id=:'team' and user_id=:'existing' \gset
select ok(public.team_can_sell(:'team') and not public.marketplace_can_manage(:'team'),'Verkauf erlaubt, Kontoverwaltung gesperrt');
select ok(not public.team_can_sell(:'standard_team') and not public.team_has_permission(:'team','finance')
  and not public.team_has_permission(:'team','inventory'),'Keine fremden Konten, Finanzen oder Warenwirtschaft');
reset role;
select ok(public.team_action_allowed(:'team',:'existing','shipping_label_request') and not
  public.team_action_allowed(:'team',:'existing','cloud_session_open'),'Versand ohne Sitzungszugang');
set local role authenticated;
select is(public.team_notification_settings(:'team',array['messages']),array['messages'],'Auswahl gilt nur für die Person');
select throws_ok(format('select public.save_team_commission(%L,%L,1000,0)',:'team',:'employee'),'42501','team_forbidden','Kein eigener Provisionssatz');
select set_config('request.jwt.claim.sub',:'owner',true);
select is(public.team_notification_settings(:'team'),array[]::text[],'Eigene Einstellungen des Inhabers bleiben erhalten');
select public.save_team_commission(:'team',:'employee',1000,0);
reset role;
insert into public.marketplace_connections(workspace_id,display_name,status,external_account_id)
  values(:'team','Teamverkauf','connected','6601') returning id as connection \gset
-- Synthetischer Entwurf wie beim Test des Vinted-Verkaufsimports.
delete from public.vinted_listing_categories;
with draft as (
  insert into public.marketplace_listing_drafts(workspace_id,connection_id,created_by)
  values (:'team',:'connection',:'existing') returning *
)
insert into public.marketplace_listing_jobs(workspace_id,connection_id,draft_id,requested_by,request_id,request_hash,
  draft_revision,authorization_version,external_account_id,execution_mode,action,snapshot,state,external_id,provider_state,verified_at)
select workspace_id,connection_id,id,created_by,gen_random_uuid(),repeat('a',64),1,1,'6601','cloud','publish',
  '{"relistExternalId":"66000","price":50}','confirmed','66031','active',now() from draft;
select public.save_team_commission(:'team',:'employee',1500,0);
select is(public.reserve_team_listing_credits(gen_random_uuid(),:'existing',:'team','rewrite','test',1,1000,gen_random_uuid()),
  'reserved','KI-Nutzung des Mitarbeiters wird reserviert');
select ok(exists(select from public.listing_ai_usage where workspace_id=:'team' and user_id=:'owner' and actor_id=:'existing'),
  'Die Belastung trifft nur den Inhaber des Zielkontos');
select is(public.team_credit_balance(:'team',:'existing')->>'planUsed','1','Kopfanzeige enthält den Verbrauch des Teams');
insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,observed_at)
  values(:'team',:'connection','sale','66021',
    '{"title":"Pullover","sellerId":"6601","saleState":"completed","saleStateAt":"2026-11-16T23:30:00Z",
      "externalConversationId":"66011","itemIds":["66031"],"itemCount":1,
      "occurredAt":"2026-11-16T23:30:00Z","price":40,"currency":"EUR","currencyConfirmed":true,"shippingLabelAction":"order"}',now());
set local role authenticated;
select is((select balance_cents from public.team_commission_summary(:'team') where member_id=:'employee'),400::bigint,
  'Verhandelter Verkauf zu 40 EUR statt 50 EUR mit eingefrorenen 10 Prozent ergibt 4 EUR');
select is((select sold from public.team_commission_summary(:'team') where member_id=:'employee'),1::bigint,'Ein Relist zählt als ein Verkauf');
-- Eine Stornomeldung vom Marktplatz genügt auch ohne separate Retoure.
savepoint cancellation_without_return;
reset role;
update public.marketplace_account_entries
  set body=body||'{"saleState":"cancelled","saleStateAt":"2026-11-18T12:30:00Z"}'::jsonb,observed_at=clock_timestamp()
  where workspace_id=:'team' and connection_id=:'connection' and kind='sale' and external_id='66021';
set local role authenticated;
select balance_cents as cancelled_balance,sold as cancelled_sold
  from public.team_commission_summary(:'team') where member_id=:'employee' \gset
rollback to cancellation_without_return;
select is(:cancelled_balance,0,'Storno ohne vorherige Rückgabe hebt die gesamte Provision auf');
select is(:cancelled_sold,0,'Ein stornierter Verkauf zählt nicht mehr');
select throws_ok(format('select public.save_team_commission(%L,%L,1500,401)',:'team',:'employee'),'22023','invalid_payout','Keine Überzahlung');
select public.save_team_commission(:'team',:'employee',1500,100);
select set_config('request.jwt.claim.sub',:'existing',true);
select is((select count(*) from public.team_publications where workspace_id=:'team'),0::bigint,'Keine Einsicht in Provisionsdaten');
select is((select count(*) from public.list_team_notifications() where workspace_id=:'team'),1::bigint,'Nur der Verkauf erscheint in der eigenen Glocke, das bestätigte Inserat nicht');
-- Frühere Meldungen zu bestätigten und geprüften Inseraten bleiben ausgeblendet, Fehler erscheinen weiter.
savepoint listing_notifications;
reset role;
insert into public.team_notifications(member_id,marketplace,category,event_key,title)
  select :'employee','vinted','listings','marketplace_listing_jobs:'||state||':'||state,'Altbestand'
  from unnest(array['confirmed','outcome_unknown']) state;
update public.marketplace_listing_jobs set state='outcome_unknown',verified_at=null where workspace_id=:'team';
update public.marketplace_listing_jobs set state='failed' where workspace_id=:'team';
set local role authenticated;
select array_agg(title order by title) as listing_titles from public.list_team_notifications()
  where workspace_id=:'team' and category='listings' \gset
rollback to listing_notifications;
select is(:'listing_titles'::text[],array['Inserat fehlgeschlagen'],'Von den Inseraten meldet die Glocke nur Fehler');
-- Stille Verlaufsimporte und zählerbasierte Favoriten dürfen beim Mitarbeiter keine Falschmeldungen erzeugen.
savepoint team_notification_noise;
reset role;
delete from public.team_notification_preferences where member_id=:'employee';
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body,sort_at)
  values ('70000000-0000-4000-8000-000000000099',:'team',:'connection','conversation','888','{"title":"Käufer","partnerId":"555","itemImageUrl":"https://images1.vinted.net/chat.jpg"}',now());
insert into public.marketplace_message_notifications(workspace_id,connection_id,external_account_id,external_conversation_id,external_event_id,notification_kind,conversation_id,occurred_at,observed_at,notified_at)
  values
    (:'team',:'connection','6601','888','message:1','message','70000000-0000-4000-8000-000000000099',now()-interval '5 minutes',now(),null),
    (:'team',:'connection','6601','888','message:2','message',null,now()-interval '1 minute',now(),now()),
    (:'team',:'connection','6601','888','offer_request_message:3','offer_received','70000000-0000-4000-8000-000000000099',now()-interval '1 minute',now(),now());
insert into public.marketplace_favorite_notifications(workspace_id,connection_id,observed_at)
  values (:'team',:'connection',now());
set local role authenticated;
select set_config('request.jwt.claim.sub',:'existing',true);
select bool_and(conversation_id='70000000-0000-4000-8000-000000000099' and connection_id=:'connection'
  and item_image_url='https://images1.vinted.net/chat.jpg') as team_msg_target from public.list_team_notifications()
  where workspace_id=:'team' and category='messages' \gset
select array_agg(title order by title) as team_msg_titles from public.list_team_notifications()
  where workspace_id=:'team' and category='messages' \gset
select count(*) as team_legacy_fav_count from public.list_team_notifications()
  where workspace_id=:'team' and category='favorites' \gset
rollback to team_notification_noise;
select ok(:'team_msg_target'::boolean,'Der Preisvorschlag im Team behält Bild und Gespräch');
select is(:'team_msg_titles'::text[],array['Neuer Preisvorschlag'],'Nur echte aufgelöste Meldungen erscheinen beim Mitarbeiter mit ihrem konkreten Titel');
select is(:team_legacy_fav_count,0,'Zählerbasierte Favoriten erzeugen keine doppelte Mitarbeiter-Benachrichtigung');
update public.team_notifications set read=true where member_id=:'employee';
select set_config('request.jwt.claim.sub',:'owner',true);
select is((select count(*) from public.list_team_notifications() where workspace_id=:'team' and not read),1::bigint,'Gelesen gilt nur für die eigene Glocke');
select public.save_team_role(:'team',:sell_role,'eBay-Verkauf',array['ebay']);
select set_config('request.jwt.claim.sub',:'existing',true);
select ok(not public.team_can_sell(:'team') and public.team_has_permission(:'team','ebay'),'Geänderte Freigaben gelten sofort');
select is((select count(*) from public.list_team_notifications() where workspace_id=:'team'),0::bigint,'Kein Zugriff auf frühere Vinted-Meldungen');
reset role;
select set_config('request.jwt.claim.sub',:'owner',true);
-- Die Rückgabewirkung ist unabhängig vom Anbieter und vom Zeitpunkt der Auszahlung.
insert into public.sales(workspace_id,platform,sale_price,sale_price_total) values(:'team','vinted',40,40) returning id as team_sale_id \gset
update public.team_sale_credits set sale_id=:'team_sale_id' where workspace_id=:'team' and transaction_id='66021';
insert into public.returns(workspace_id,sale_id,reason,credit_note_number,refund_amount,restock_action,is_full_refund)
  values(:'team',:'team_sale_id','Preisnachlass','R-1',5,'keep_with_buyer',false);
select is((select balance_cents from public.team_commission_summary(:'team') where member_id=:'employee'),300::bigint,
  'Reine Preisgutschrift ohne Warenrückgabe ändert die Provision nicht');
delete from public.workspace_members where id=:'employee';
insert into public.returns(workspace_id,sale_id,reason,credit_note_number,refund_amount,restock_action,is_full_refund)
  values(:'team',:'team_sale_id','Rückgabe','R-2',35,'restock_ready',true);
select is((select balance_cents from public.team_commission_summary(:'team') where member_id=:'employee'),-100::bigint,
  'Eine echte Rückgabe zieht die gesamte Provision ab, auch wenn bereits ausgezahlt wurde');
update public.vinted_sale_draft_sources set sale_state='cancelled' where workspace_id=:'team' and transaction_id='66021';
update public.vinted_sale_draft_sources set sale_state='relisted' where workspace_id=:'team' and transaction_id='66021';
select is((select balance_cents from public.team_commission_summary(:'team') where member_id=:'employee'),-100::bigint,
  'Storno zieht nach Austritt einmalig die ganze Provision ab und erhält Auszahlungen');

-- Das persönliche Konto des Super-Admins hat weder eine Buchung noch eine Platzgrenze.
select workspace_id as main_account from public.workspace_members where user_id=:'admin' and role='owner' \gset
insert into public.platform_operators(user_id) values(:'admin'),(:'standard_owner');
select is(public.workspace_team_member_limit(:'main_account'),1,'Eine normale Plattform-Adminrolle gewährt keine zusätzlichen Plätze');
insert into public.platform_owners(user_id) values(:'admin');
select is(public.workspace_team_member_limit(:'main_account'),null::integer,'Super-Admin braucht keinen Tarif für sein Team');
insert into public.workspace_members(workspace_id,user_id,role) values(:'standard_team',:'admin','admin');
select is(public.workspace_team_member_limit(:'standard_team'),1,'Super-Admin als Team-Administrator hebt das fremde Limit nicht auf');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'admin',:'standard_team','other-team@example.test','member',pg_temp.hash('other-team')),
  'P0001','team_limit_reached','Fremdes Konto bleibt auch beim Einladen begrenzt');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select is(public.get_team_overview(:'main_account')->'limit','null'::jsonb,'Teamübersicht meldet ausdrücklich unbegrenzte Plätze');
select public.invite_team_user(:'main_account','team-existing@example.test',:'existing','member',0);
select set_config('request.jwt.claim.sub',:'existing',true);
select id as operator_invite from public.my_team_invitations() \gset
select public.respond_team_invitation(:operator_invite,true);
reset role;
select is(public.workspace_team_member_count(:'main_account'),2,'Interne Einladung auch ohne Tarif angenommen');
select public.create_team_email_invitation(:'admin',:'main_account','operator-guest@example.test','member',0,
  pg_temp.hash('operator-guest'),now()+interval '7 days');
insert into auth.users(id,aud,role,email,raw_user_meta_data,email_confirmed_at,encrypted_password)
  values(:'stray','authenticated','authenticated','operator-guest@example.test','{"team_invitation":"true"}',now(),'gehasht');
select is(public.accept_team_invitation(pg_temp.hash('operator-guest'),:'stray')->>'workspace_id',:'main_account',
  'Externe Einladung auch ohne Tarif angenommen');
select throws_ok(format('select public.create_team_invitation(%L,%L,%L,%L,%L,now()+interval ''7 days'')',
  :'existing',:'main_account','blocked@example.test','member',pg_temp.hash('blocked')),
  '42501','team_forbidden','Unbegrenzte Plätze geben Mitarbeitern kein Einladungsrecht');
select public.create_team_email_invitation(:'admin',:'main_account','guest-'||n||'@example.test','member',0,
  pg_temp.hash('guest-'||n),now()+interval '7 days') from generate_series(1,3) as n;
select is(public.workspace_team_member_count(:'main_account'),6,'Mehr Plätze als im größten Tarif möglich');
select lives_ok(format('select public.validate_subscription_team(%L,''standard'',''[]'',false)',:'admin'),
  'Das Team erzwingt beim Super-Admin kein Upgrade');
select is(public.account_subscription_team(:'admin')->'members','[]'::jsonb,'Keine tarifbedingte Abwahl von Teammitgliedern beim Super-Admin');
select * from finish();
rollback;
