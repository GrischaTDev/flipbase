\set ON_ERROR_STOP on
begin;
\ir .generated/vinted_cloud_transport.sql.inc
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('58800000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'auto-msg-owner@example.test', '{}', '{}'),
  ('58800000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'auto-msg-other@example.test', '{}', '{}'),
  ('58800000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'auto-msg-seller@example.test', '{}', '{}');
insert into public.platform_operators(user_id) values ('58800000-0000-4000-8000-000000000001');
insert into public.workspaces(id, name) values
  ('58800000-0000-4000-8000-000000000011', 'Vinted-Auto-Messages'),
  ('58800000-0000-4000-8000-000000000012', 'Fremder Bereich');
insert into public.workspace_members(workspace_id, user_id, role) values
  ('58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000001', 'owner'),
  ('58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000003', 'member'),
  ('58800000-0000-4000-8000-000000000012', '58800000-0000-4000-8000-000000000002', 'owner');
insert into public.marketplace_connections(id, workspace_id, display_name, execution_mode, status, external_account_id) values
  ('58800000-0000-4000-8000-000000000021', '58800000-0000-4000-8000-000000000011', 'Lokal Konto', 'local', 'connected', '7001'),
  ('58800000-0000-4000-8000-000000000022', '58800000-0000-4000-8000-000000000011', 'Cloud Konto', 'cloud', 'connected', '7002');
insert into public.marketplace_browser_profiles(workspace_id, connection_id, provider_profile_id) values
  ('58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000022', 'auto-msg-cloud-profile');
insert into public.marketplace_local_extension_grants(
  workspace_id, connection_id, approved_by, token_hash, external_account_id, expires_at, messages_read, messages_send
) values (
  '58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000021',
  '58800000-0000-4000-8000-000000000001', repeat('b', 64), '7001', clock_timestamp() + interval '1 hour', true, true
);
insert into public.marketplace_cloud_message_permissions(
  workspace_id, connection_id, approved_by, external_account_id, browser_profile_id, provider_profile_id, authorization_version
)
select
  '58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000022',
  '58800000-0000-4000-8000-000000000001', '7002', p.id, p.provider_profile_id, 1
from public.marketplace_browser_profiles p
where p.workspace_id = '58800000-0000-4000-8000-000000000011'
  and p.connection_id = '58800000-0000-4000-8000-000000000022';

insert into public.marketplace_account_entries(id, workspace_id, connection_id, kind, external_id, body) values
  ('58800000-0000-4000-8000-000000000101', '58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000021', 'publication', '9001', '{"title":"Wollpullover","price":35,"isClosed":false}'),
  ('58800000-0000-4000-8000-000000000201', '58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000021', 'conversation', '8101', '{"title":"Lena","itemId":"9001","itemTitle":"Wollpullover","itemPrice":30}'),
  ('58800000-0000-4000-8000-000000000202', '58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000021', 'conversation', '8102', '{"title":"Max","itemTitle":"Ohne Preis"}'),
  ('58800000-0000-4000-8000-000000000203', '58800000-0000-4000-8000-000000000011', '58800000-0000-4000-8000-000000000022', 'conversation', '8201', '{"title":"Anna","itemTitle":"Jacke","itemPrice":45}');

create function pg_temp.ws() returns uuid language sql as $$ select '58800000-0000-4000-8000-000000000011'::uuid $$;
create function pg_temp.local_conn() returns uuid language sql as $$ select '58800000-0000-4000-8000-000000000021'::uuid $$;
create function pg_temp.cloud_conn() returns uuid language sql as $$ select '58800000-0000-4000-8000-000000000022'::uuid $$;
create function pg_temp.conv_local() returns uuid language sql as $$ select '58800000-0000-4000-8000-000000000201'::uuid $$;
create function pg_temp.conv_no_price() returns uuid language sql as $$ select '58800000-0000-4000-8000-000000000202'::uuid $$;
create function pg_temp.conv_cloud() returns uuid language sql as $$ select '58800000-0000-4000-8000-000000000203'::uuid $$;

-- 1. Validierung der Konfiguration und Tabellenrechte
select ok(public.marketplace_automatic_message_config_valid(public.marketplace_automatic_message_default_config()), 'Standardkonfiguration ist gültig');
select ok(not public.marketplace_automatic_message_config_valid('{}'::jsonb), 'Leere Konfiguration wird abgelehnt');
select ok(not public.marketplace_automatic_message_config_valid(
  jsonb_set(public.marketplace_automatic_message_default_config(), '{absence}', '{"enabled":true,"startsAt":null,"endsAt":null,"mode":"delay","templates":[]}'::jsonb)
), 'Verzögerte Abwesenheit ohne Enddatum wird abgelehnt');
select ok(not public.marketplace_automatic_message_config_valid(
  jsonb_set(public.marketplace_automatic_message_default_config(), '{absence}', '{"enabled":true,"startsAt":null,"endsAt":null,"mode":"message","templates":[]}'::jsonb)
), 'Abwesenheit im Textmodus ohne Text wird abgelehnt');
select ok(not has_table_privilege('authenticated', 'public.marketplace_automatic_message_settings', 'select'), 'Kein direkter Tabellenzugriff auf Einstellungen');
select ok(not has_table_privilege('authenticated', 'public.marketplace_automatic_message_jobs', 'select'), 'Kein direkter Tabellenzugriff auf Aufträge');

-- 2. Zeitregeln & Abwesenheit in Europe/Berlin
select is(
  public.marketplace_automatic_message_match_time_rule(
    '[{"name":"Nacht","days":[],"startHour":22,"endHour":7,"templates":["Gute Nacht"]}]'::jsonb,
    '2026-12-29T22:30:00Z'::timestamptz
  )->>0,
  'Gute Nacht',
  'Zeitregel über Mitternacht greift in Europe/Berlin'
);
select ok(
  public.marketplace_automatic_message_absence_active(
    '{"enabled":true,"startsAt":"2026-12-29T10:00","endsAt":"2026-12-30T10:00","mode":"pause","templates":[]}'::jsonb,
    '2026-12-29T12:00:00+01:00'::timestamptz
  ),
  'Abwesenheit innerhalb des Zeitfensters ist aktiv'
);

-- 3. Rechteprüfung & Speichern
select set_config('request.jwt.claim.sub', '58800000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.marketplace_read_vinted_automation(pg_temp.ws(), 'automatic_messages')->>'enabled', 'false', 'Team-Verkäufer darf lesen');
select throws_ok($$
  select public.marketplace_save_vinted_automation(pg_temp.ws(), 'automatic_messages', true, public.marketplace_automatic_message_default_config(), 0)
$$, '42501', null, 'Team-Verkäufer darf automatische Nachrichten nicht speichern');
reset role;

select set_config('request.jwt.claim.sub', '58800000-0000-4000-8000-000000000001', true);
set local role authenticated;
select lives_ok($$
  select public.marketplace_save_vinted_automation(
    pg_temp.ws(),
    'automatic_messages',
    true,
    jsonb_build_object(
      'timezone', 'Europe/Berlin',
      'excludedConnectionIds', jsonb_build_array(pg_temp.cloud_conn()),
      'absence', jsonb_build_object('enabled', false, 'startsAt', null, 'endsAt', null, 'mode', 'message', 'templates', jsonb_build_array()),
      'triggers', jsonb_build_object(
        'sold', jsonb_build_object(
          'enabled', true,
          'steps', jsonb_build_array(
            jsonb_build_object('delaySeconds', 0, 'templates', jsonb_build_array('Danke für deinen Kauf von {article} ({price}, vorher {original_price})!')),
            jsonb_build_object('delaySeconds', 60, 'templates', jsonb_build_array('Ich packe direkt los!'))
          ),
          'timeRules', jsonb_build_array()
        ),
        'shipment_sent', jsonb_build_object(
          'enabled', true,
          'steps', jsonb_build_array(jsonb_build_object('delaySeconds', 0, 'templates', jsonb_build_array('Dein Paket für {article} ist unterwegs!'))),
          'timeRules', jsonb_build_array()
        ),
        'order_completed', jsonb_build_object(
          'enabled', true,
          'steps', jsonb_build_array(jsonb_build_object('delaySeconds', 0, 'templates', jsonb_build_array('Vielen Dank für den Abschluss!'))),
          'timeRules', jsonb_build_array()
        ),
        'feedback_received', jsonb_build_object(
          'enabled', true,
          'steps', jsonb_build_array(jsonb_build_object('delaySeconds', 0, 'templates', jsonb_build_array('Danke für deine Bewertung!'))),
          'timeRules', jsonb_build_array()
        )
      )
    ),
    0
  )
$$, 'Inhaber kann automatische Nachrichten speichern');
select is(public.marketplace_read_vinted_automation(pg_temp.ws(), 'automatic_messages')->>'active', 'true', 'Automatisierung ist für freigegebenes Konto aktiv');
reset role;

-- 4. Kontenausschluss verhindert Aktivierung für ausgeschlossenes Cloud-Konto
select is(
  (select enabled from public.marketplace_automatic_message_settings where workspace_id = pg_temp.ws() and connection_id = pg_temp.cloud_conn()),
  false,
  'Ausgeschlossenes Konto bleibt deaktiviert'
);

-- 5. Altereignis vor activated_at löst nichts aus
insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8101', 'status_message:100',
  'sale_sold', pg_temp.conv_local(), clock_timestamp() - interval '1 hour', clock_timestamp()
);
select is(
  (select count(*) from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws()),
  0::bigint,
  'Ereignis vor Aktivierung löst keine Nachricht aus'
);

-- 6. Frisches Verkaufsereignis plant 2 Schritte mit Platzhaltern und ohne Duplikate
insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8101', 'status_message:101',
  'sale_sold', pg_temp.conv_local(), clock_timestamp() + interval '1 second', clock_timestamp() + interval '1 second'
);
insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8101', 'status_message:102',
  'sale_sold', pg_temp.conv_local(), clock_timestamp() + interval '2 seconds', clock_timestamp() + interval '2 seconds'
);
select is(
  (select count(*) from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and trigger_event = 'sold'),
  2::bigint,
  'Genau 2 Schritte geplant, ersetzte Statusmeldung erzeugt kein Duplikat'
);
select is(
  (select message_text from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and trigger_event = 'sold' and step_index = 0),
  'Danke für deinen Kauf von Wollpullover (30,00 €, vorher 35,00 €)!',
  'Platzhalter für Artikel, Preis und Originalpreis wurden ersetzt'
);

-- 7. Fehlender Preis überspringt Schritt 0 sauber (missing_event_price)
insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8102', 'status_message:201',
  'sale_sold', pg_temp.conv_no_price(), clock_timestamp() + interval '1 second', clock_timestamp() + interval '1 second'
);
select is(
  (select error_code from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and external_conversation_id = '8102' and step_index = 0),
  'missing_event_price',
  'Fehlender Preis führt zu missing_event_price statt leerem Preis'
);

-- 8. Dispatch in Outbox, unsichtbar für manuelle Outbox-Ansicht, sichtbar in Aktionsübersicht, Schritt 1 folgt erst nach sent
select is(public.marketplace_automatic_messages_dispatch_due(pg_temp.ws(), pg_temp.local_conn()), 1, 'Fällige Schritte werden an Outbox übergeben');
select is(
  (select is_automated from public.marketplace_local_message_outbox where workspace_id = pg_temp.ws() and conversation_id = pg_temp.conv_local() limit 1),
  true,
  'Outbox-Eintrag ist als automatisch markiert'
);

select set_config('request.jwt.claim.sub', '58800000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(
  jsonb_array_length(public.marketplace_read_messages(pg_temp.ws(), pg_temp.local_conn(), pg_temp.conv_local())->'messages'),
  0,
  'Manuelle Nachrichten-Outbox zeigt keine automatischen Aufträge'
);
select is(
  public.marketplace_read_action_overview(pg_temp.ws(), pg_temp.local_conn())->'actions'->0->>'isAutomated',
  'true',
  'Aktionsübersicht weist automatische Nachrichten als automatisch aus'
);
reset role;

-- Fällige Outbox-Nachrichten über lokalen Claim/Start/Finish versenden → Schritt 1 von 8101 wird fällig (und kein manual_takeover durch eigene automatische Nachricht!)
do $$
declare v_claim jsonb; v_cmd jsonb; v_seq integer := 0;
begin
  for v_seq in 1..2 loop
    v_claim := public.marketplace_local_message_claim(pg_temp.ws(), pg_temp.local_conn(), repeat('b', 64));
    v_cmd := v_claim->'command';
    exit when v_cmd is null or v_cmd = 'null'::jsonb;
    perform public.marketplace_local_message_start(pg_temp.ws(), pg_temp.local_conn(), repeat('b', 64), (v_cmd->>'id')::uuid, (v_cmd->>'claimToken')::uuid);
    perform public.marketplace_local_message_finish(pg_temp.ws(), pg_temp.local_conn(), repeat('b', 64), (v_cmd->>'id')::uuid, (v_cmd->>'claimToken')::uuid, 'sent', (999000 + v_seq)::text, null);
  end loop;
end $$;

select is(
  (select state from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and external_conversation_id = '8101' and trigger_event = 'sold' and step_index = 0),
  'sent',
  'Schritt 0 wurde nach Outbox-Abschluss auf sent gesetzt'
);
select ok(
  (select state = 'queued' and due_at is not null from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and external_conversation_id = '8101' and trigger_event = 'sold' and step_index = 1),
  'Schritt 1 bleibt nach eigener automatischer Nachricht geplant und wird fällig'
);

-- 9. Manuelle Antwort bricht wartenden Schritt 1 ab (manual_takeover)
insert into public.marketplace_account_entries(workspace_id, connection_id, kind, external_id, parent_id, body, sort_at, observed_at)
values (pg_temp.ws(), pg_temp.local_conn(), 'message', '999010', pg_temp.conv_local(), '{"direction":"outbound","text":"Manuelle Antwort"}', clock_timestamp() + interval '5 seconds', clock_timestamp() + interval '5 seconds');
select is(
  (select error_code from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and external_conversation_id = '8101' and trigger_event = 'sold' and step_index = 1),
  'manual_takeover',
  'Manuelle Antwort bricht wartende automatische Nachricht ab'
);

-- 10. Stornierung bricht wartende Versandnachricht ab (order_cancelled)
insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8101', 'status_message:301',
  'shipment_sent', pg_temp.conv_local(), clock_timestamp() + interval '10 seconds', clock_timestamp() + interval '10 seconds'
);
insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8101', 'status_message:302',
  'order_cancelled', pg_temp.conv_local(), clock_timestamp() + interval '11 seconds', clock_timestamp() + interval '11 seconds'
);
select is(
  (select error_code from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and external_conversation_id = '8101' and trigger_event = 'shipment_sent' and step_index = 0),
  'order_cancelled',
  'Stornierung bricht wartende Versandnachricht ab'
);

-- 11. Abwesenheitsmodus Pause überspringt Ereignis sauber
select set_config('request.jwt.claim.sub', '58800000-0000-4000-8000-000000000001', true);
set local role authenticated;
select lives_ok($$
  select public.marketplace_save_vinted_automation(
    pg_temp.ws(),
    'automatic_messages',
    true,
    jsonb_set(
      public.marketplace_read_vinted_automation(pg_temp.ws(), 'automatic_messages')->'config',
      '{absence}',
      '{"enabled":true,"startsAt":null,"endsAt":null,"mode":"pause","templates":[]}'::jsonb
    ),
    1
  )
$$, 'Abwesenheitsmodus Pause lässt sich speichern');
reset role;

insert into public.marketplace_message_notifications(
  workspace_id, connection_id, external_account_id, external_conversation_id, external_event_id,
  notification_kind, conversation_id, occurred_at, observed_at
) values (
  pg_temp.ws(), pg_temp.local_conn(), '7001', '8101', 'status_message:401',
  'feedback_received', pg_temp.conv_local(), clock_timestamp() + interval '20 seconds', clock_timestamp() + interval '20 seconds'
);
select is(
  (select error_code from public.marketplace_automatic_message_jobs where workspace_id = pg_temp.ws() and external_conversation_id = '8101' and trigger_event = 'feedback_received' and step_index = 0),
  'absence_paused',
  'Aktive Abwesenheit im Pause-Modus überspringt Ereignis mit absence_paused'
);

select * from finish();
rollback;
