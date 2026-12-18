-- Vinted-Versand und Veröffentlichung aus dem eingelesenen Kontostand bestätigen.
-- * marketplace_local_message_outbox: Ungeklärte Sendungen (outcome_unknown) werden "sent", sobald genau eine passende
--   eigene Nachricht im Verlauf (marketplace_account_entries) steht. Auslöser sind neue Nachrichten beim Abgleich und
--   ein neu ungeklärter Versuch. Am Ende werden bereits ungeklärte Altfälle einmalig abgeglichen.
-- * marketplace_listing_jobs.provider_state: Ein bestätigter Auftrag mit Vinteds Prüfstatus "processing" wechselt auf
--   "active", sobald der Kontoabgleich oder die gezielte Statusprüfung das Inserat veröffentlicht zeigt.

-- Import und Versandabschluss nehmen diese Sperre zuerst. Ohne sie könnten sich die Tabellensperren der neuen Trigger
-- mit einem gerade laufenden Versandabschluss gegenseitig blockieren.
select pg_advisory_xact_lock(91731,1);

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

-- Vinted meldet neue Inserate oft zuerst als "processing". Zeigt der eigene Kontostand das Inserat danach
-- veröffentlicht (auch schon reserviert oder verkauft), ist die Prüfung beendet und der bestätigte Auftrag
-- wechselt auf aktiv. Der ursprüngliche Anbieterbeleg und der Bestätigungszeitpunkt bleiben erhalten.
create or replace function public.marketplace_settle_published_listing_job(p_workspace_id uuid,p_connection_id uuid,p_external_id text)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  update public.marketplace_listing_jobs job set provider_state='active'
    from public.marketplace_account_entries entry,public.marketplace_connections account
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_id=p_external_id
      and job.state='confirmed' and job.action='publish' and job.provider_state='processing'
      and account.workspace_id=job.workspace_id and account.id=job.connection_id and account.external_account_id=job.external_account_id
      and entry.workspace_id=job.workspace_id and entry.connection_id=job.connection_id and entry.kind='publication' and entry.external_id=job.external_id
      and entry.body->>'publicationState' in ('active','reserved','ended') and entry.observed_at>job.verified_at;
end;
$$;
revoke all on function public.marketplace_settle_published_listing_job(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_settle_published_listing_job(uuid,uuid,text) to service_role;

create or replace function public.marketplace_accept_relisting_import(p_workspace_id uuid,p_connection_id uuid,p_external_id text,p_observed_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_job public.marketplace_listing_jobs; v_entry public.marketplace_account_entries; v_entry_id uuid;
begin
  perform public.marketplace_accept_imported_listing_price(p_workspace_id,p_connection_id,p_external_id,p_observed_at);
  select * into v_entry from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=p_connection_id
    and kind='publication' and external_id=p_external_id and observed_at=p_observed_at;
  if not found or p_observed_at>clock_timestamp()+interval '5 minutes' then return; end if;
  for v_job in select job.* from public.marketplace_listing_jobs job
    join public.marketplace_connections account on account.workspace_id=job.workspace_id and account.id=job.connection_id and account.external_account_id=job.external_account_id
    where job.workspace_id=p_workspace_id and job.connection_id=p_connection_id and job.external_id=p_external_id
      and p_observed_at>job.finished_at
      and (
        (job.state in ('confirmed','outcome_unknown') and job.snapshot ? 'relistExternalId' and job.relist_imported_at is null and public.marketplace_relisting_job_is_latest(job))
        or (job.state='outcome_unknown' and job.action='publish' and not (job.snapshot ? 'relistExternalId'))
      ) for update of job loop
    if v_job.state='outcome_unknown' then
      if v_job.provider_result->>'externalId' is distinct from p_external_id
        or v_job.provider_result->>'externalAccountId' is distinct from v_job.external_account_id
        or ((v_job.snapshot ? 'relistExternalId') and not exists(select 1 from public.marketplace_listing_drafts draft where draft.id=v_job.draft_id and draft.workspace_id=v_job.workspace_id
          and draft.relist_deleted_at is not null and draft.relist_deleted_account_id=v_job.external_account_id)) then continue; end if;
      -- Die neue Kennung stammt aus der echten Erstellungsantwort, der Aktivbeleg aus dem eigenen Konto.
      -- Inhalts- oder Fotowidersprüche bleiben ungeklärt; sie erzeugen trotzdem keine zweite Karte.
      if v_entry.body->>'publicationState' in ('active','processing') and v_job.error_code in (
        'provider_unconfirmed_save_navigation','provider_unconfirmed_saved_navigation','provider_unconfirmed_saved_form',
        'provider_unconfirmed_active_navigation','provider_unconfirmed_active_filter','provider_unconfirmed_active_loading','provider_unconfirmed_active_evidence') then
        perform public.marketplace_listing_finish_job(v_job,jsonb_build_object('outcome','confirmed','action','publish','externalId',p_external_id,
          'externalAccountId',v_job.external_account_id,'providerState',v_entry.body->>'publicationState','verifiedAt',to_char(p_observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
        select * into v_job from public.marketplace_listing_jobs where id=v_job.id;
      end if;
    end if;
    if v_job.snapshot ? 'relistExternalId' then
      v_entry_id:=public.marketplace_relink_relisting_entry(v_job);
      if v_entry_id is not null and (v_job.state='confirmed' or v_entry.body->>'publicationState' in ('active','processing')) then
        update public.marketplace_listing_jobs set relist_imported_at=p_observed_at where id=v_job.id;
      end if;
    end if;
  end loop;
  perform public.marketplace_settle_published_listing_job(p_workspace_id,p_connection_id,p_external_id);
end;
$$;
revoke all on function public.marketplace_accept_relisting_import(uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_accept_relisting_import(uuid,uuid,text,timestamptz) to service_role;

create or replace function public.marketplace_apply_listing_state_read(p_action public.marketplace_account_actions,p_verified_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare v_entry public.marketplace_account_entries;
begin
  if p_action.kind<>'listing_state_read' or p_action.entry_id is null then return; end if;
  if p_action.state='succeeded' and p_action.result->>'publicationState'='active' and p_verified_at is not null then
    update public.marketplace_account_entries set body=body||jsonb_build_object('publicationState','active','status','active'),
        observed_at=greatest(observed_at,p_verified_at)
      where id=p_action.entry_id and workspace_id=p_action.workspace_id and connection_id=p_action.connection_id and kind='publication'
        and external_id=p_action.external_id and body->>'publicationState'='processing' and observed_at<=p_verified_at
      returning * into v_entry;
    if found then
      perform public.marketplace_settle_published_listing_job(v_entry.workspace_id,v_entry.connection_id,v_entry.external_id);
      perform realtime.send(jsonb_build_object('workspaceId',v_entry.workspace_id,'connectionId',v_entry.connection_id,'externalId',v_entry.external_id),
        'listing_entry_confirmed','workspace:' || v_entry.workspace_id::text || ':marketplace_account:' || v_entry.connection_id::text,true);
    end if;
    return;
  end if;
  if p_action.state in ('succeeded','failed') then perform public.marketplace_schedule_listing_state_read(p_action.entry_id,p_action.requested_by); end if;
end;
$$;
revoke all on function public.marketplace_apply_listing_state_read(public.marketplace_account_actions,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_apply_listing_state_read(public.marketplace_account_actions,timestamptz) to service_role;

-- Altfälle: Der Verlauf dieser Gespräche ist bereits eingelesen und löst deshalb keinen neuen Import-Trigger aus.
select public.marketplace_confirm_imported_messages(pending.workspace_id,pending.connection_id,pending.conversation_id)
from (select distinct workspace_id,connection_id,conversation_id from public.marketplace_local_message_outbox where state='outcome_unknown') pending;
