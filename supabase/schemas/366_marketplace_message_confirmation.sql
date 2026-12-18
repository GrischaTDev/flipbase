-- Bestätigt ungeklärte Vinted-Sendungen aus dem eingelesenen Gesprächsverlauf.
-- Vinteds direkte Antwort belegt einen Versand nicht immer (zuletzt kein einziges Cloud-Bild). Steht die eigene
-- Nachricht danach im Verlauf, ist sie angekommen. Zugeordnet wird nur ein eindeutiger Treffer: selbes Gespräch,
-- eigene Nachricht, gleicher Text, gleiche Art (mit oder ohne Bild) und Anbieterzeit innerhalb dieses Versuchs.
-- Aufträge eines Kontos laufen nacheinander; zwei Sekunden Spielraum decken Rundung und kleine Uhrabweichung ab,
-- ohne in den nächsten Versuch zu reichen. Ohne eindeutigen Treffer bleibt der Auftrag ungeklärt.
create or replace function public.marketplace_confirm_imported_messages(p_workspace_id uuid,p_connection_id uuid,p_conversation_id uuid)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare v_message public.marketplace_local_message_outbox; v_external_ids text[]; v_confirmed integer:=0;
begin
  for v_message in
    select outbox.* from public.marketplace_local_message_outbox outbox
    join public.marketplace_connections account on account.workspace_id=outbox.workspace_id and account.id=outbox.connection_id
      and account.marketplace='vinted' and account.external_account_id=outbox.external_account_id
    where outbox.workspace_id=p_workspace_id and outbox.connection_id=p_connection_id and outbox.conversation_id=p_conversation_id
      and outbox.state='outcome_unknown' and outbox.started_at is not null
    order by outbox.started_at,outbox.id
  loop
    select array_agg(entry.external_id) into v_external_ids from public.marketplace_account_entries entry
    where entry.workspace_id=p_workspace_id and entry.connection_id=p_connection_id and entry.kind='message' and entry.parent_id=p_conversation_id
      and entry.external_id ~ '^[1-9][0-9]{0,31}$' and entry.body->>'direction'='outbound'
      and entry.sort_at between v_message.started_at-interval '2 seconds' and v_message.updated_at+interval '2 seconds'
      and btrim(replace(replace(coalesce(entry.body->>'text',''),E'\r\n',E'\n'),E'\r',E'\n'),E' \t\n')
        =btrim(replace(replace(v_message.message_text,E'\r\n',E'\n'),E'\r',E'\n'),E' \t\n')
      and (coalesce(entry.body->'imageUrls'->>0,'')<>'')=(v_message.attachment_name is not null)
      and not exists(select 1 from public.marketplace_local_message_outbox other where other.workspace_id=p_workspace_id
        and other.connection_id=p_connection_id and other.external_message_id=entry.external_id);
    if cardinality(v_external_ids)=1 then
      update public.marketplace_local_message_outbox set state='sent',external_message_id=v_external_ids[1],error_code=null,lease_expires_at=null,updated_at=clock_timestamp()
        where id=v_message.id and state='outcome_unknown';
      if found then v_confirmed:=v_confirmed+1; end if;
    end if;
  end loop;
  return v_confirmed;
end;
$$;
comment on function public.marketplace_confirm_imported_messages(uuid,uuid,uuid) is 'Schließt ungeklärte Vinted-Sendungen eines Gesprächs mit der eindeutig passenden eigenen Nachricht aus dem eingelesenen Verlauf ab.';
revoke all on function public.marketplace_confirm_imported_messages(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_confirm_imported_messages(uuid,uuid,uuid) to service_role;

create or replace function public.marketplace_confirm_messages_after_import()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform public.marketplace_confirm_imported_messages(new.workspace_id,new.connection_id,new.parent_id);
  return null;
end;
$$;
revoke all on function public.marketplace_confirm_messages_after_import() from public,anon,authenticated;
grant execute on function public.marketplace_confirm_messages_after_import() to service_role;
create trigger marketplace_confirm_messages_after_import after insert on public.marketplace_account_entries
for each row when (new.kind='message' and new.parent_id is not null and new.body->>'direction'='outbound')
execute function public.marketplace_confirm_messages_after_import();

-- Ein parallel gelesener Verlauf kann die Nachricht schon enthalten, bevor der Versuch als ungeklärt endet.
create or replace function public.marketplace_confirm_message_after_unknown_outcome()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform public.marketplace_confirm_imported_messages(new.workspace_id,new.connection_id,new.conversation_id);
  return null;
end;
$$;
revoke all on function public.marketplace_confirm_message_after_unknown_outcome() from public,anon,authenticated;
grant execute on function public.marketplace_confirm_message_after_unknown_outcome() to service_role;
create trigger marketplace_confirm_message_after_unknown_outcome after update of state on public.marketplace_local_message_outbox
for each row when (new.state='outcome_unknown' and old.state is distinct from new.state)
execute function public.marketplace_confirm_message_after_unknown_outcome();
