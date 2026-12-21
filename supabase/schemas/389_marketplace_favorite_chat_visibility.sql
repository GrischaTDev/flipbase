-- Bestätigte Favoritenantworten zeigen, ohne das Provider-Postfach erneut abzurufen.
create or replace function public.marketplace_publish_confirmed_favorite_conversation()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  v_chat public.marketplace_account_entries;
  v_publication jsonb;
  v_actor_name text;
  v_actor_avatar_url text;
  v_actor_last_active_at timestamptz;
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
    select f.actor_name, f.actor_avatar_url, f.actor_last_active_at
      into v_actor_name, v_actor_avatar_url, v_actor_last_active_at
      from public.marketplace_native_favorite_notifications f
      where f.workspace_id=new.workspace_id and f.connection_id=new.connection_id
        and f.actor_id=new.actor_id and not f.cleared and not f.evidence_conflict
      order by (f.actor_name is not null) desc, f.event_at desc
      limit 1;
    insert into public.marketplace_account_entries(workspace_id,connection_id,kind,external_id,body,sort_at,observed_at)
      values(new.workspace_id,new.connection_id,'conversation',new.external_conversation_id,
        jsonb_strip_nulls(jsonb_build_object('partnerId',new.actor_id,'title',coalesce(v_actor_name,'Gespräch'),
          'imageUrl',v_actor_avatar_url,'lastActiveAt',v_actor_last_active_at,
          'itemId',new.item_id,'itemTitle',new.title,'itemImageUrl',v_publication->'imageUrl',
          'itemPrice',v_publication->'price','itemCurrency',v_publication->'currency',
          'text',new.message_text,'occurredAt',new.updated_at,'unread',false,'favoriteReceiptPending',true)),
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
