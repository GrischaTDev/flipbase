\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('33100000-0000-4000-8000-000000000001','authenticated','authenticated','native-favorites-owner@example.test','{}','{}');
insert into public.platform_operators(user_id) values ('33100000-0000-4000-8000-000000000001');
insert into public.workspaces(id,name) values ('33100000-0000-4000-8000-000000000011','Favoritentest'),('33100000-0000-4000-8000-000000000012','Fremder Workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000001','owner');
insert into public.marketplace_connections(id,workspace_id,display_name,status,external_account_id) values
 ('33100000-0000-4000-8000-000000000021','33100000-0000-4000-8000-000000000011','Konto A','connected','100'),
 ('33100000-0000-4000-8000-000000000022','33100000-0000-4000-8000-000000000011','Konto B','connected','101');
insert into public.marketplace_account_entries(id,workspace_id,connection_id,kind,external_id,body) values
 ('33100000-0000-4000-8000-000000000031','33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000021','publication','42','{"title":"Schal"}'),
 ('33100000-0000-4000-8000-000000000032','33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000021','publication','43','{"title":"Schneeanzug"}'),
 ('33100000-0000-4000-8000-000000000041','33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000021','conversation','51','{"itemId":"42","partnerId":"73"}'),
 ('33100000-0000-4000-8000-000000000042','33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000022','conversation','52','{"itemId":"42","partnerId":"74"}');

create function pg_temp.favorite(p_id text, p_actor text, p_extra jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select jsonb_build_object('externalId',p_id,'actorId',p_actor,'itemId','42','eventAt',now()-interval '2 minutes') || p_extra;
$$;
create function pg_temp.import_native(p_events jsonb) returns void language sql as $$
  select public.marketplace_record_native_favorite_notifications('33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000021','100',p_events);
$$;
create function pg_temp.feed() returns jsonb language sql as $$
  select public.marketplace_read_favorite_notifications('33100000-0000-4000-8000-000000000011');
$$;
create function pg_temp.actor_event(p_actor text) returns jsonb language sql as $$
  select item from jsonb_array_elements(pg_temp.feed()->'items') item where item#>>'{nativeFavorite,actorId}'=p_actor;
$$;

select pg_temp.import_native(jsonb_build_array(pg_temp.favorite('33100000-0000-4000-8000-000000000061','73')));
select is((select count(*)::int from public.marketplace_native_favorite_notifications),0,'Erster erfolgreicher Abruf löst keine historischen Meldungen aus');
update public.marketplace_favorite_notification_settings set native_baseline_at=now()-interval '5 minutes',native_last_checked_at=now()-interval '5 minutes';
insert into public.marketplace_favorite_notifications(workspace_id,connection_id,observed_at) values
 ('33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000021',now()-interval '1 minute');
insert into public.marketplace_favorite_notification_events(workspace_id,connection_id,notification_id,entry_id,external_listing_id,title,previous_favorites,favorites,observed_at,setting_version)
select workspace_id,connection_id,id,'33100000-0000-4000-8000-000000000031','42','Schal',0,1,observed_at,1
from public.marketplace_favorite_notifications where workspace_id='33100000-0000-4000-8000-000000000011';
select set_config('request.jwt.claims','{"sub":"33100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(pg_temp.feed()->>'unreadCount','0','Bei aktiver nativer Quelle erscheint kein zählerbasierter Legacy-Eintrag mehr in der Glocke');
select pg_temp.import_native(jsonb_build_array(pg_temp.favorite('33100000-0000-4000-8000-000000000061','73','{"actorName":"anna_vintage","actorAvatarUrl":"https://images.vinted.net/anna.jpg","actorFeedbackCount":9,"actorFeedbackReputation":0.95}'::jsonb)));
select is(pg_temp.feed()->>'unreadCount','1','Genau eine native Benachrichtigung für den Favoriten');
select is(pg_temp.actor_event('73')#>>'{nativeFavorite,actorName}','anna_vintage','Nutzername wird am nativen Favoriten gespeichert und im Feed bereitgestellt');
select is((select count(*)::int from public.web_push_events where category='favorite' and source_key like 'vinted-native-favorite:%'),1,'Neuer nativer Favorit erzeugt genau ein Push-Ereignis');
select pg_temp.import_native(jsonb_build_array(pg_temp.favorite('33100000-0000-4000-8000-000000000063','75','{"itemId":"43"}'::jsonb)));
select is(pg_temp.actor_event('75')#>>'{listings,0,title}','Schneeanzug','Der Schneeanzug ist als native Einzelmeldung sichtbar');
select public.marketplace_mark_favorite_notifications('33100000-0000-4000-8000-000000000011', pg_temp.actor_event('75')->>'id', true);
select pg_temp.import_native(jsonb_build_array(pg_temp.favorite('33100000-0000-4000-8000-000000000061','73')));
select pg_temp.import_native(jsonb_build_array(pg_temp.favorite('33100000-0000-4000-8000-000000000062','74')));

-- Eine angetippte Pushmeldung führt zu genau ihrem Favoriten, nicht zum neuesten des Kontos.
create temporary table pushed_favorites on commit drop as
  select f.actor_id,f.id as favorite_id,e.id as event_id from public.marketplace_native_favorite_notifications f
  join public.web_push_events e on e.source_key='vinted-native-favorite:'||f.id::text where f.actor_id in ('73','74');
grant select on pushed_favorites to authenticated,anon;
create function pg_temp.push_target(p_actor text,p_workspace_id uuid default '33100000-0000-4000-8000-000000000011') returns uuid language sql as $$
  select public.marketplace_read_favorite_push_target(p_workspace_id,(select event_id from pushed_favorites where actor_id=p_actor));
$$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"33100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(pg_temp.push_target('73'),(select favorite_id from pushed_favorites where actor_id='73'),'Ältere Pushmeldung öffnet ihren eigenen Favoriten');
select is(pg_temp.push_target('74'),(select favorite_id from pushed_favorites where actor_id='74'),'Neuere Pushmeldung öffnet ihren eigenen Favoriten');
select is(pg_temp.push_target('73','33100000-0000-4000-8000-000000000012'),null,'Ein fremder Workspace erhält kein Pushziel');
select set_config('request.jwt.claims','{"sub":"33100000-0000-4000-8000-000000000099","role":"authenticated"}',true);
select is(pg_temp.push_target('73'),null,'Ohne Verwaltungsrecht bleibt das Pushziel verborgen');
select set_config('request.jwt.claims','{"sub":"33100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select ok(not has_function_privilege('anon','public.marketplace_read_favorite_push_target(uuid,uuid)','execute'),'Gäste dürfen Pushziele nicht abfragen');
select is(pg_temp.feed()->>'unreadCount','2','Zwei native Meldungen ohne zählerbasierte Dublette in der Glocke');
select is(pg_temp.actor_event('73')#>>'{nativeFavorite,conversationId}','33100000-0000-4000-8000-000000000041','Chat wird anhand Konto, Artikel und Person bestimmt');
select is(pg_temp.actor_event('74')#>'{nativeFavorite,conversationId}','null'::jsonb,'Ein Gespräch des anderen Kontos wird nicht übernommen');
select throws_ok($$ select public.marketplace_read_favorite_notifications('33100000-0000-4000-8000-000000000012') $$,'42501',null,'Fremder Workspace bleibt gesperrt');
select throws_ok($$ select pg_temp.import_native('[]'::jsonb) $$,'42501',null,'Browserclients dürfen keine Favoriten erfinden');
select is(public.marketplace_mark_favorite_notifications('33100000-0000-4000-8000-000000000011', pg_temp.actor_event('73')->>'id', true)->>'ok','true','Einzelfavorit kann entfernt werden');
select is(pg_temp.push_target('73'),null,'Ein entfernter Favorit ist kein Pushziel mehr');
reset role;

select pg_temp.import_native(jsonb_build_array(pg_temp.favorite('33100000-0000-4000-8000-000000000061','73'),pg_temp.favorite('33100000-0000-4000-8000-000000000062','98')));
select is((select count(*)::int from public.marketplace_native_favorite_notifications where not cleared),1,'Wiederholung stellt entfernten Favoriten nicht wieder her');
select is((select count(*)::int from public.marketplace_native_favorite_notifications where cleared and (actor_id is not null or actor_name is not null or actor_avatar_url is not null)),0,'Entfernen löscht Person und Nutzerdaten aus dem Wiederholschutz');
select ok((select evidence_conflict from public.marketplace_native_favorite_notifications where not cleared),'Widersprüchliche Ereigniskennung sperrt die Chatzuordnung');
select is((select count(*)::int from public.marketplace_favorite_notifications where native_shadowed),1,'Zählerbasierter Datensatz bleibt geshadowed');
select is((select count(*)::int from public.marketplace_favorite_message_events where workspace_id='33100000-0000-4000-8000-000000000011'),0,'Nur-Lese-Abruf hat keinen Versandauftrag erzeugt');

-- Verzögerter Zähleranstieg (z. B. 13:20 nativ, 13:21 Zähler) darf keine zweite Meldung in der Glocke erzeugen.
insert into public.marketplace_favorite_notifications(workspace_id,connection_id,observed_at) values
 ('33100000-0000-4000-8000-000000000011','33100000-0000-4000-8000-000000000021',now());
insert into public.marketplace_favorite_notification_events(workspace_id,connection_id,notification_id,entry_id,external_listing_id,title,previous_favorites,favorites,previous_observed_at,observed_at,setting_version)
select workspace_id,connection_id,id,'33100000-0000-4000-8000-000000000031','42','Schal',1,2,now()-interval '1 minute',observed_at,1
from public.marketplace_favorite_notifications where workspace_id='33100000-0000-4000-8000-000000000011' and observed_at=now();
select pg_temp.import_native('[]'::jsonb);
select is(pg_temp.feed()->>'unreadCount','1','Verzögerter Zähleranstieg erzeugt bei aktiver nativer Quelle keine zweite Benachrichtigung');

select * from finish();
rollback;
