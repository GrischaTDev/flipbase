-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

-- Bestätigte Favoritenantworten zeigen, ohne das Provider-Postfach erneut abzurufen.
create or replace function public.marketplace_publish_confirmed_favorite_conversation()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  v_chat public.marketplace_account_entries;
  v_publication jsonb;
  v_published boolean:=false;
begin
  if new.state<>'sent' or old.state='sent'
    or new.external_conversation_id is null or new.external_conversation_id !~ '^[1-9][0-9]{0,31}$'
    or new.external_message_id is null or new.external_message_id !~ '^[1-9][0-9]{0,31}$'
    or new.message_text is null or char_length(new.message_text) not between 1 and 2000
    or not exists(select 1 from public.marketplace_connections c
      where c.workspace_id=new.workspace_id and c.id=new.connection_id and c.marketplace='vinted'
        and c.external_account_id=new.external_account_id and c.execution_mode=new.execution_mode
        and c.status='connected' and not c.account_banned) then return new; end if;
  -- Ein bereits importierter Anbieterbeleg soll weder dupliziert noch neu einsortiert werden.
  if exists(select 1 from public.marketplace_account_entries e
    where e.workspace_id=new.workspace_id and e.connection_id=new.connection_id
      and e.kind='message' and e.external_id=new.external_message_id) then return new; end if;
  begin
    select body into v_publication from public.marketplace_account_entries
      where workspace_id=new.workspace_id and connection_id=new.connection_id
        and kind='publication' and external_id=new.item_id;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
      values(new.workspace_id,new.connection_id,'conversation',new.external_conversation_id,
        jsonb_build_object('partnerId',new.actor_id,'title','Gespräch',
          'itemId',new.item_id,'itemTitle',new.title,'itemImageUrl',v_publication->'imageUrl',
          'itemPrice',v_publication->'price','itemCurrency',v_publication->'currency',
          'text',new.message_text,'occurredAt',new.updated_at,'unread',false,'favoriteReceiptPending',true),
        new.updated_at,new.updated_at)
      on conflict (workspace_id,connection_id,kind,external_id) do nothing
      returning * into v_chat;
    if not found then
      select * into v_chat from public.marketplace_account_entries
        where workspace_id=new.workspace_id and connection_id=new.connection_id
          and kind='conversation' and external_id=new.external_conversation_id
          and body->>'partnerId'=new.actor_id and body->>'itemId'=new.item_id;
      if not found then return new; end if;
    end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at,observed_at)
      values(new.workspace_id,new.connection_id,'message',new.external_message_id,v_chat.id,
        jsonb_build_object('title','Nachricht','text',new.message_text,
          'occurredAt',new.updated_at,'direction','outbound','messageType','message'),
        new.updated_at,new.updated_at)
      on conflict (workspace_id,connection_id,kind,external_id) do nothing;
    v_published:=found;
  exception when others then
    -- Ein lokaler Cachefehler darf den bestätigten Versand nicht zurückrollen.
    raise warning 'Favorite conversation cache failed (%).',sqlstate;
    return new;
  end;
  if v_published then
    begin
      perform realtime.send(jsonb_build_object('workspaceId',new.workspace_id,'connectionId',new.connection_id,'conversationId',v_chat.id),
        'favorite_conversation_ready','workspace:' || new.workspace_id::text || ':marketplace_account:' || new.connection_id::text,true);
    exception when others then
      -- Das Postfach kann den Eintrag weiterhin normal lesen.
      raise warning 'Favorite conversation broadcast failed (%).',sqlstate;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.marketplace_publish_confirmed_favorite_conversation() from public,anon,authenticated;
grant execute on function public.marketplace_publish_confirmed_favorite_conversation() to service_role;
create trigger marketplace_publish_confirmed_favorite_conversation
  after update of state on public.marketplace_favorite_message_events for each row
  when (new.state='sent' and old.state is distinct from new.state)
  execute function public.marketplace_publish_confirmed_favorite_conversation();

CREATE OR REPLACE FUNCTION public.marketplace_apply_vinted_import(p_workspace_id uuid, p_connection_id uuid, p_session_id uuid, p_user_id uuid, p_snapshot jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_connection public.marketplace_connections;
  v_session public.marketplace_browser_sessions;
  v_observed_at timestamptz;
  v_entry jsonb;
  v_area text;
  v_status text;
  v_failure text;
  v_kind text;
  v_parent_id uuid;
  v_body jsonb;
  v_old_feedback jsonb;
  v_counts jsonb := '{"profile":0,"publication":0,"conversation":0,"message":0,"sale":0}';
begin
  if not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(91731, 1);
  -- Gleiche Sperrreihenfolge wie die bestehenden Browser-RPCs: Konto, dann Sitzung.
  select * into v_connection from public.marketplace_connections
    where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for update;
  if not found or v_connection.execution_mode <> 'cloud' or v_connection.status <> 'connected' then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select * into v_session from public.marketplace_browser_sessions
    where public_id = p_session_id and workspace_id = p_workspace_id and connection_id = p_connection_id
      and started_by = p_user_id for update;
  if not found or v_session.state <> 'active' or v_session.expires_at <= clock_timestamp() then
    raise exception 'Sitzungszugriff verweigert' using errcode = '42501';
  end if;
  -- Alte manuelle Sitzungen bleiben während des getrennten Worker-Rollouts nutzbar.
  if v_session.worker_epoch is not null and not exists (
    select 1 from public.marketplace_worker_runtime where worker_id = v_session.worker_id
      and worker_epoch = v_session.worker_epoch and expires_at > clock_timestamp()
  ) then raise exception 'Worker nicht mehr aktiv' using errcode = '42501'; end if;
  if v_session.account_action_id is not null and not exists (
    select 1 from public.marketplace_account_actions action where action.public_id=v_session.account_action_id
      and action.browser_session_id=v_session.public_id and action.kind='conversations_read' and action.state='running'
      and action.workspace_id=p_workspace_id and action.connection_id=p_connection_id and action.requested_by=p_user_id
      and action.worker_id=v_session.worker_id and action.worker_epoch=v_session.worker_epoch
      and public.marketplace_account_action_check(action.public_id,action.claim_token,action.worker_id,action.worker_epoch,action.runner_id,false)->>'active'='true'
      and p_snapshot->'areas'->'conversations'->>'status' is distinct from 'complete'
      and p_snapshot->'areas'->'publications'->>'status' is distinct from 'complete'
      and coalesce(p_snapshot->'rejectedSaleIds','[]'::jsonb)='[]'::jsonb
      and jsonb_typeof(p_snapshot->'entries')='array' and not exists(
        select 1 from jsonb_array_elements(p_snapshot->'entries') entry where entry->>'kind' not in ('profile','conversation','message','sale')
          or (entry->>'kind'='conversation' and entry->>'externalId' is distinct from action.external_id)
          or (entry->>'kind'='message' and entry->>'parentExternalId' is distinct from action.external_id)
          or (entry->>'kind'='sale' and (
            entry->'body'->>'externalConversationId' is distinct from action.external_id
            or entry->'body'->>'sellerId' is distinct from v_connection.external_account_id
            or not exists (
              select 1 from jsonb_array_elements(p_snapshot->'entries') conversation
              where conversation->>'kind'='conversation' and conversation->>'externalId'=action.external_id
                and conversation->'body'->'saleTrackingVersion'='3'::jsonb
                and conversation->'body'->>'saleTransactionId'=entry->>'externalId'
                and conversation->'body'->>'saleSellerId'=v_connection.external_account_id
                and conversation->'body'->>'detailCheckedAt'=p_snapshot->>'observedAt'
            )
          )))
  ) then raise exception 'Auftragsgebundener Importzugriff verweigert' using errcode='42501'; end if;
  if v_session.operation_id is not null and not exists (
    select 1 from public.marketplace_operations o
      left join public.marketplace_sync_schedules s on s.id=o.schedule_id and s.workspace_id=o.workspace_id and s.connection_id=o.connection_id
    where o.id=v_session.operation_id and o.browser_session_id=v_session.public_id and o.state='running'
      and o.workspace_id=p_workspace_id and o.connection_id=p_connection_id and o.requested_by=p_user_id
      and o.worker_epoch=v_session.worker_epoch and o.authorization_version=1 and o.lease_expires_at>clock_timestamp()
      and (o.authorization_kind='manual_read' or (o.authorization_kind='scheduled_read' and s.enabled
        and s.authorization_version=o.schedule_authorization_version and s.activated_by=o.requested_by))
  ) then raise exception 'Auftragsfreigabe widerrufen' using errcode='42501'; end if;
  -- Lesesperren verhindern Rechteentzug zwischen Prüfung und abschließendem Schreiben.
  if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = p_user_id and role in ('owner', 'admin') for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for share;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;

  if jsonb_typeof(p_snapshot) is distinct from 'object'
    or jsonb_typeof(p_snapshot->'identity') is distinct from 'object'
    or p_snapshot->'identity'->>'id' is distinct from v_connection.external_account_id then
    raise exception 'Kontoidentität stimmt nicht überein' using errcode = '42501';
  end if;
  if jsonb_typeof(p_snapshot->'entries') is distinct from 'array'
    or jsonb_typeof(p_snapshot->'areas') is distinct from 'object'
    or jsonb_typeof(p_snapshot->'observedAt') is distinct from 'string'
    or (p_snapshot ? 'rejectedSaleIds' and jsonb_typeof(p_snapshot->'rejectedSaleIds') is distinct from 'array') then
    raise exception 'Ungültiger Import' using errcode = '22023';
  end if;
  begin
    v_observed_at := (p_snapshot->>'observedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Ungültige Abrufzeit' using errcode = '22023';
  end;
  if not isfinite(v_observed_at) or v_observed_at <= (
    select max(observed_at) from public.marketplace_account_sync_sources where workspace_id = p_workspace_id and connection_id = p_connection_id
  ) then raise exception 'Veralteter Import' using errcode = '22023'; end if;

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    v_failure := p_snapshot->'areas'->v_area->>'failure';
    if jsonb_typeof(p_snapshot->'areas'->v_area) is distinct from 'object'
      or v_status is null or v_status not in ('complete','partial','failed')
      or (v_failure is not null and v_failure not in ('unauthorized','forbidden','rate_limited','provider_unavailable','invalid_response','timeout','network','browser_context'))
      or (v_status = 'failed' and v_failure is null) or (v_area = 'profile' and v_status <> 'complete') then
      raise exception 'Ungültiger Quellenstatus' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'profile') <> 1
    or exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e group by e->>'kind',e->>'externalId' having count(*) > 1) then
    raise exception 'Profil oder eindeutige Einträge fehlen' using errcode = '22023';
  end if;
  select body->'feedbacks' into v_old_feedback from public.marketplace_account_entries
    where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'profile';

  -- Gleiche Kontosperre und Einstellungsfassung für Ausgangsbasis und alle
  -- tatsächlich übernommenen Inserate dieses Batches.
  perform public.marketplace_prepare_favorite_import(p_workspace_id,p_connection_id,v_observed_at);

  for v_entry in select value from jsonb_array_elements(p_snapshot->'entries') order by (value->>'kind' = 'message') loop
    v_kind := v_entry->>'kind';
    v_area := case v_kind when 'profile' then 'profile' when 'publication' then 'publications' when 'conversation' then 'conversations' when 'message' then 'messages' when 'sale' then 'sales' end;
    if v_area is null or jsonb_typeof(v_entry) is distinct from 'object'
      or jsonb_typeof(v_entry->'externalId') is distinct from 'string' or char_length(v_entry->>'externalId') not between 1 and 256
      or jsonb_typeof(v_entry->'body') is distinct from 'object' or jsonb_typeof(v_entry->'sortAt') is distinct from 'string'
      or p_snapshot->'areas'->v_area->>'status' = 'failed'
      or (v_kind = 'profile' and v_entry->>'externalId' is distinct from v_connection.external_account_id)
      or (v_kind <> 'message' and v_entry ? 'parentExternalId') then
      raise exception 'Ungültiger Kontoeintrag' using errcode = '22023';
    end if;
    begin
      if not isfinite((v_entry->>'sortAt')::timestamptz) then raise exception 'Ungültige Eintragszeit' using errcode = '22023'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'Ungültige Eintragszeit' using errcode = '22023';
    end;
    v_parent_id := null;
    if v_kind = 'message' then
      select id into v_parent_id from public.marketplace_account_entries
        where workspace_id = p_workspace_id and connection_id = p_connection_id and kind = 'conversation' and external_id = v_entry->>'parentExternalId';
      if v_parent_id is null or (p_snapshot->'areas'->'conversations'->>'status' = 'complete' and not exists (
        select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'conversation' and e->>'externalId' = v_entry->>'parentExternalId'
      )) then raise exception 'Nachricht ohne Kontogespräch' using errcode = '22023'; end if;
    end if;
    v_body := v_entry->'body';
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' <> 'failed' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Bewertungen' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(v_body->'feedbacks') feedback where jsonb_typeof(feedback) <> 'object'
        or jsonb_typeof(feedback->'id') is distinct from 'string' or char_length(feedback->>'id') not between 1 and 256) then
        raise exception 'Ungültige Bewertungskennung' using errcode = '22023';
      end if;
    end if;
    if v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'failed' then
      v_body := (v_body - 'feedbacks') || case when v_old_feedback is null then '{}'::jsonb else jsonb_build_object('feedbacks',v_old_feedback) end;
    elsif v_kind = 'profile' and p_snapshot->'areas'->'feedback'->>'status' = 'partial' then
      if jsonb_typeof(v_body->'feedbacks') is distinct from 'array' then raise exception 'Ungültige Teilbewertungen' using errcode = '22023'; end if;
      v_body := jsonb_set(v_body,'{feedbacks}',coalesce((
        select jsonb_agg(merged.value order by merged.position) from (
          select distinct on (source.value->>'id') source.value, source.position from (
            select value, ordinality as position from jsonb_array_elements(v_body->'feedbacks') with ordinality
            union all
            select value, ordinality + jsonb_array_length(v_body->'feedbacks') from jsonb_array_elements(coalesce(v_old_feedback,'[]')) with ordinality
          ) source order by source.value->>'id',source.position
        ) merged
      ),'[]'::jsonb));
    end if;
    if v_kind='publication' and not public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,v_entry->>'externalId') then continue; end if;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,parent_id,body,sort_at,observed_at)
      values(p_workspace_id,p_connection_id,v_kind,v_entry->>'externalId',v_parent_id,v_body,(v_entry->>'sortAt')::timestamptz,v_observed_at)
      on conflict (workspace_id,connection_id,kind,external_id) do update
        set parent_id = excluded.parent_id,body = excluded.body,sort_at = excluded.sort_at,observed_at = excluded.observed_at
        where public.marketplace_account_entries.observed_at <= excluded.observed_at;
    if found then
      v_counts := jsonb_set(v_counts,array[v_kind],to_jsonb((v_counts->>v_kind)::int + 1));
      if v_kind='publication' then perform public.marketplace_accept_relisting_import(p_workspace_id,p_connection_id,v_entry->>'externalId',v_observed_at); end if;
    end if;
  end loop;

  -- Nur nachweislich vollständige Listen dürfen fehlende alte Einträge entfernen.
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.observed_at < v_observed_at and a.kind in ('publication','conversation')
    -- Der Anbieter kann einen frisch bestätigten Favoritenchat im Listen-Endpunkt verzögert zeigen.
    and (a.kind<>'conversation' or a.body->'favoriteReceiptPending' is distinct from 'true'::jsonb
      or v_observed_at >= a.observed_at + interval '15 minutes')
    and (a.kind<>'publication' or public.marketplace_relisting_import_allowed(p_workspace_id,p_connection_id,a.external_id,true))
    and not exists (select 1 from public.marketplace_account_entries child where child.parent_id = a.id and child.observed_at >= v_observed_at)
    and p_snapshot->'areas'->(case a.kind when 'publication' then 'publications' else 'conversations' end)->>'status' = 'complete'
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = a.kind and e->>'externalId' = a.external_id);
  if exists (select 1 from jsonb_array_elements(coalesce(p_snapshot->'rejectedSaleIds','[]')) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 256)
    or (jsonb_array_length(coalesce(p_snapshot->'rejectedSaleIds','[]')) > 0 and p_snapshot->'areas'->'sales'->>'status' = 'failed') then
    raise exception 'Ungültige Verkaufsbereinigung' using errcode = '22023';
  end if;
  delete from public.marketplace_account_entries a where a.workspace_id = p_workspace_id and a.connection_id = p_connection_id
    and a.kind = 'sale' and a.body->>'saleState' is null and a.observed_at < v_observed_at and a.external_id in (select jsonb_array_elements_text(coalesce(p_snapshot->'rejectedSaleIds','[]')))
    and not exists (select 1 from jsonb_array_elements(p_snapshot->'entries') e where e->>'kind' = 'sale' and e->>'externalId' = a.external_id);

  foreach v_area in array array['profile','publications','conversations','messages','sales','feedback'] loop
    v_status := p_snapshot->'areas'->v_area->>'status';
    insert into public.marketplace_account_sync_sources(workspace_id,connection_id,area,status,failure,observed_at,last_success_at,last_complete_at)
      values(p_workspace_id,p_connection_id,v_area,v_status,p_snapshot->'areas'->v_area->>'failure',v_observed_at,
        case when v_status <> 'failed' then v_observed_at end,case when v_status = 'complete' then v_observed_at end)
      on conflict (workspace_id,connection_id,area) do update set status = excluded.status,failure = excluded.failure,observed_at = excluded.observed_at,
        last_success_at = coalesce(excluded.last_success_at,public.marketplace_account_sync_sources.last_success_at),
        last_complete_at = coalesce(excluded.last_complete_at,public.marketplace_account_sync_sources.last_complete_at);
  end loop;
  -- Sperrstatus vor den nachgelagerten Automatisierungen übernehmen, damit ein gesperrtes Konto keine Events auslöst.
  perform public.marketplace_account_ban_apply(p_connection_id, p_snapshot->'accountBan', v_observed_at);
  if not exists (select 1 from jsonb_each(p_snapshot->'areas') a where a.value->>'status' = 'failed') then
    update public.marketplace_connections set last_synced_at = v_observed_at where id = p_connection_id and (last_synced_at is null or last_synced_at < v_observed_at);
  end if;
  if v_session.expires_at <= clock_timestamp() then raise exception 'Sitzung während des Imports abgelaufen' using errcode = '42501'; end if;
  perform public.marketplace_finalize_favorite_import(p_workspace_id,p_connection_id,v_observed_at,p_snapshot->'areas'->'publications'->>'status' <> 'failed');
  if v_session.account_action_id is null and (p_snapshot ? 'nativeFavoriteEvents' or p_snapshot ? 'favoriteEvents') then
    perform public.marketplace_record_native_favorite_notifications(p_workspace_id,p_connection_id,v_connection.external_account_id,coalesce(p_snapshot->'nativeFavoriteEvents',p_snapshot->'favoriteEvents'));
  end if;
  if v_session.account_action_id is null and p_snapshot ? 'favoriteEvents' and public.marketplace_cloud_favorite_settings_valid(p_workspace_id,p_connection_id) then
    perform public.marketplace_record_favorite_events(p_workspace_id,p_connection_id,v_connection.external_account_id,'cloud',p_snapshot->'favoriteEvents');
  end if;
  if p_snapshot ? 'inboxEvents' then
    if (p_snapshot->'inboxEvents'->>'observedAt')::timestamptz is distinct from v_observed_at then raise exception 'Ungültiger Eingangsstand' using errcode='22023'; end if;
    perform public.marketplace_record_message_event_batch(p_workspace_id,p_connection_id,v_connection.external_account_id,p_snapshot->'inboxEvents');
  end if;
  return v_counts;
end;
$function$;
