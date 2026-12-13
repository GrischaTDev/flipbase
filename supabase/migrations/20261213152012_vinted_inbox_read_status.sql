-- Gleicht den internen Lesestatus von marketplace_account_entries und marketplace_message_notifications für Vinted ab.
-- Die Funktionssignaturen und Rechte bleiben erhalten. Nur die beobachtete Zeit beim Lesen wird optional.

create or replace function public.marketplace_mark_conversation_read(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid, p_read_version text, p_observed_at timestamp with time zone default null::timestamp with time zone)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_entry public.marketplace_account_entries; v_version text; v_account text; v_conversation_changed boolean;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_read_version is null or p_read_version !~ '^[a-f0-9]{32}$' or (p_observed_at is not null and (not isfinite(p_observed_at) or p_observed_at>clock_timestamp())) then raise exception 'Ungültiger Lesebeleg' using errcode='22023'; end if;
  select e.* into v_entry from public.marketplace_account_entries e join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id and c.marketplace='vinted' and (p_observed_at is null or c.status='connected')
    where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.id=p_conversation_id and e.kind='conversation' for update of e;
  if not found then raise exception 'Gespräch nicht verfügbar' using errcode='42501'; end if;
  v_version:=public.marketplace_conversation_read_version(p_workspace_id,p_connection_id,p_conversation_id);
  -- Der Klick bestätigt genau die gespeicherte Version. Ein späterer Vinted-Abruf braucht zusätzlich seinen Detailbeleg.
  if p_read_version is distinct from v_version or (p_observed_at is not null and
    (v_entry.body->>'detailCheckedAt' is null or (v_entry.body->>'detailCheckedAt')::timestamptz<p_observed_at)) then
    return jsonb_build_object('ok',true,'marked',false);
  end if;
  update public.marketplace_account_entries set conversation_read_version=v_version where id=v_entry.id and conversation_read_version is distinct from v_version;
  v_conversation_changed := found;
  select external_account_id into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id;
  update public.marketplace_message_notifications n set read=true where n.workspace_id=p_workspace_id and n.connection_id=p_connection_id and n.conversation_id=p_conversation_id
    and n.external_account_id=v_account and not n.read and n.observed_at<=coalesce(p_observed_at,v_entry.observed_at) and n.notified_at is not null and n.cleared_at is null;
  if found or v_conversation_changed then perform realtime.send('{}'::jsonb,'message_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_message_notifications',true); end if;
  return jsonb_build_object('ok',true,'marked',true);
end;
$function$;

create or replace function public.marketplace_mark_message_notifications(p_workspace_id uuid, p_notification_id text default null::text, p_clear boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_conversations_changed boolean := false;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_workspace_authorization_valid(p_workspace_id,(select auth.uid())) then raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_clear is null or (p_notification_id is not null and p_notification_id !~ '^[1-9][0-9]{0,18}$') then raise exception 'Ungültige Meldungsaktion' using errcode='22023'; end if;
  -- „Alle gelesen“ schließt ältere Gespräche ohne Glockenmeldung ein. Leeren und einzelne Meldungen bleiben getrennt.
  if p_notification_id is null and not p_clear then
    with conversations as materialized (
      select e.id, public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id) as read_version
      from public.marketplace_account_entries e
      join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id and c.marketplace='vinted'
      where e.workspace_id=p_workspace_id and e.kind='conversation' and e.parent_id is null and e.body->>'unread'='true'
      for update of e
    )
    update public.marketplace_account_entries e set conversation_read_version=v.read_version
    from conversations v where e.id=v.id and e.conversation_read_version is distinct from v.read_version;
    v_conversations_changed := found;
  end if;
  update public.marketplace_message_notifications n set read=true,cleared_at=case when p_clear then clock_timestamp() else cleared_at end where n.workspace_id=p_workspace_id and n.notified_at is not null and n.cleared_at is null and (p_clear or not n.read) and (p_notification_id is null or n.id::text=p_notification_id)
    and exists(select 1 from public.marketplace_connections c where c.workspace_id=n.workspace_id and c.id=n.connection_id and c.external_account_id=n.external_account_id);
  if found or v_conversations_changed then perform realtime.send('{}'::jsonb,'message_notifications_changed','workspace:' || p_workspace_id::text || ':marketplace_message_notifications',true); end if;
  return jsonb_build_object('ok',true);
end;
$function$;
