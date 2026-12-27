-- Nur in der abgeschotteten Wiederherstellung vor der manuellen Freigabe.
-- Eingaben und Nachweisgrenzen siehe docs/compliance/privacy-restore.md.
\set ON_ERROR_STOP on
\set VERBOSITY terse
begin;
set local search_path = '';
set local time zone 'UTC';
set local lock_timeout = '10s';

-- Die Datei bleibt auf dem Rechner des psql-Aufrufers. ASCII-Trennzeichen
-- außerhalb der JSON-Syntax erlauben eine einzelne unveränderte JSON-Zeile.
create temporary table privacy_restore_input (
  manifest jsonb not null,
  expected_backup text not null default :'backup_sha256',
  expected_from timestamptz not null default :'covered_from',
  expected_through timestamptz not null default :'frozen_at'
) on commit drop;
\copy pg_temp.privacy_restore_input(manifest) from 'privacy-restore.json' with (format csv, delimiter E'\x1f', quote E'\x1e')

do $restore$
declare
  input pg_temp.privacy_restore_input;
  proof jsonb;
  reviewer uuid;
  item record;
  result jsonb;
  erasures integer:=0;
begin
  select * into strict input from pg_temp.privacy_restore_input;
  proof:=input.manifest;
  if input.expected_backup !~ '^[a-f0-9]{64}$'
    or proof->>'backup_sha256' is distinct from input.expected_backup
    or not isfinite(input.expected_from) or not isfinite(input.expected_through)
    or input.expected_from>=input.expected_through or input.expected_through>now()
    or (proof->>'covered_from')::timestamptz is distinct from input.expected_from
    or (proof->>'frozen_at')::timestamptz is distinct from input.expected_through
    or jsonb_typeof(proof->'erasures') is distinct from 'array'
    or jsonb_typeof(proof->'holds') is distinct from 'array'
    or jsonb_typeof(proof->'archives') is distinct from 'array'
    or jsonb_typeof(proof->'reviews') is distinct from 'array'
    or proof->'reconciled' is distinct from 'true'::jsonb then
    raise exception 'Stand, Zeitraum oder Abgleich ist nicht vollständig bestätigt.';
  end if;
  reviewer:=(proof->>'reviewer')::uuid;
  if not exists(select from public.platform_operators where user_id=reviewer)
     or (proof->>'erasure_count')::integer is distinct from jsonb_array_length(proof->'erasures') then
    raise exception 'Verantwortung oder Anzahl der Löschungen nicht bestätigt.';
  end if;
  perform pg_advisory_xact_lock(685,1);

  -- Keine Löschung vor dem beidseitigen Abgleich aller aktiven Ausnahmen.
  if exists (
    with expected as (
      select * from jsonb_to_recordset(proof->'holds') as h(kind text,entity text,reason text,until_at timestamptz)
    ), actual as (
      select kind,entity,reason,until_at from public.privacy_holds where released_at is null and until_at>now()
    )
    (select * from expected except all select * from actual)
    union all
    (select * from actual except all select * from expected)
  ) then raise exception 'Aktive Löschsperren weichen vom bestätigten Stand ab.'; end if;
  if exists (
    select from jsonb_to_recordset(proof->'archives') as x(ticket_id bigint,message_id bigint,kind text,document_year integer)
    where not exists(select from public.privacy_archives a where a.ticket_id=x.ticket_id and a.message_id=x.message_id
      and a.kind=x.kind and a.document_year=x.document_year)
  ) then raise exception 'Ein erforderlicher Nachweis fehlt.'; end if;
  if exists (
    select from jsonb_to_recordset(proof->'reviews') as x(ticket_id bigint,version text)
    where not exists(select from public.privacy_ticket_reviews r where r.ticket_id=x.ticket_id
      and public.privacy_ticket_version(r.ticket_id)=x.version)
  ) then raise exception 'Die Ticketprüfung fehlt oder betrifft einen anderen Stand.'; end if;

  for item in select * from jsonb_to_recordset(proof->'erasures')
    as e(request_id bigint,subject_id uuid,erased_at timestamptz) order by erased_at,request_id
  loop
    -- Die Anfrage kann jünger als die Sicherung sein. Fehlende Freitexte
    -- nicht rekonstruieren, widersprüchliche Zuordnungen niemals übernehmen.
    if item.request_id is null or item.request_id<=0 or item.subject_id is null or item.subject_id=reviewer
      or item.erased_at is null or item.erased_at not between input.expected_from and input.expected_through
      or exists(select from public.privacy_requests r where r.id=item.request_id
        and (r.subject_id<>item.subject_id or r.kind<>'erase' or r.created_at>item.erased_at))
      or exists(select from public.support_tickets t where t.user_id=item.subject_id and not exists(
        select from jsonb_to_recordset(proof->'reviews') as x(ticket_id bigint,version text) where x.ticket_id=t.id))
    then raise exception 'Löschung nicht eindeutig belegt oder Ticketprüfung fehlt.'; end if;
    perform public.privacy_erase_community(item.subject_id);
    update public.privacy_requests set erased_at=item.erased_at where id=item.request_id;
    erasures:=erasures+1;
  end loop;
  if erasures<>(select count(distinct e.request_id) from jsonb_to_recordset(proof->'erasures') as e(request_id bigint)) then
    raise exception 'Doppelte Antragsnummer im Löschprotokoll.';
  end if;

  -- Eine Tagesmarkierung aus der Sicherung darf diesen Lauf nicht überspringen.
  update public.privacy_schedule set last_success=null where id=1;
  if not found then raise exception 'Der Zeitplan fehlt.'; end if;
  result:=public.run_privacy_cleanup();
  if result->'ok' is distinct from 'true'::jsonb or result->'skipped' is distinct from 'false'::jsonb
    or not exists(select from public.privacy_schedule where id=1 and last_success=now() and failed_at is null)
  then raise exception 'Der erneute Löschlauf wurde nicht vollständig ausgeführt.'; end if;
end;
$restore$;
commit;
\echo Datenschutzabgleich abgeschlossen. Manuelle Abschlussprüfung bleibt erforderlich.
