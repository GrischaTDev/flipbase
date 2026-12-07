-- „Neu einstellen“ für Inserate gesperrter Vinted-Konten und Ausblenden gesperrter Konten
-- in der Gesamtansicht des Kleiderschranks.
-- Betroffen: neue Tabelle marketplace_reposted_account_entries, Sicht
-- marketplace_visible_account_entries, Funktionen marketplace_mark_banned_entry_reposted
-- und marketplace_read_vinted_list (neuer optionaler Parameter p_include_banned).
-- Es werden keine Inserate gelöscht; markierte Lesekopien bleiben erhalten.

create table public.marketplace_reposted_account_entries (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  entry_id uuid not null,
  reposted_at timestamptz not null default now(),
  unique (workspace_id, connection_id, entry_id),
  foreign key (workspace_id, connection_id, entry_id)
    references public.marketplace_account_entries(workspace_id, connection_id, id) on delete cascade
);
comment on table public.marketplace_reposted_account_entries is 'Als „Neu eingestellt“ markierte Inserate gesperrter Vinted-Konten. Sie werden im Kleiderschrank ausgeblendet; die Lesekopie selbst bleibt unverändert.';
alter table public.marketplace_reposted_account_entries enable row level security;
revoke all on public.marketplace_reposted_account_entries from public, anon, authenticated;
grant select on public.marketplace_reposted_account_entries to authenticated;
grant all on public.marketplace_reposted_account_entries to service_role;

create policy "Administrators read reposted marketplace entries" on public.marketplace_reposted_account_entries
for select to authenticated using (public.marketplace_can_manage(workspace_id));

create or replace view public.marketplace_visible_account_entries with (security_invoker=true) as
select e.id, e.workspace_id, e.connection_id, e.kind, e.external_id, e.parent_id, e.body,
  e.sort_at, e.observed_at, e.favorite_notification_version, e.conversation_read_version
from public.marketplace_account_entries e
where e.kind<>'publication' or (
  not (coalesce(e.body->>'publicationState','unknown')='draft' and exists (
    select 1 from public.marketplace_connections draft_account
    where draft_account.workspace_id=e.workspace_id and draft_account.id=e.connection_id
      and draft_account.marketplace='vinted'
  )) and not exists (
    select 1 from public.marketplace_reposted_account_entries reposted
    where reposted.workspace_id=e.workspace_id and reposted.connection_id=e.connection_id
      and reposted.entry_id=e.id
  ) and coalesce((
  select sale.body->>'saleState'='relisted'
    and sale.body->>'saleStateAt' is not null and sale.sort_at>'1970-01-01T00:00:00Z'::timestamptz
    and e.observed_at>=sale.sort_at
    and coalesce(e.body->>'publicationState','unknown') in ('active','reserved')
  from public.marketplace_account_entries sale
  join public.marketplace_connections c on c.workspace_id=sale.workspace_id and c.id=sale.connection_id and c.marketplace='vinted'
  where sale.workspace_id=e.workspace_id and sale.connection_id=e.connection_id and sale.kind='sale'
    and sale.body->>'sellerId'=c.external_account_id
    and sale.body->>'saleState' in ('sold','shipped','completed','cancelled','relisted')
    and (sale.body->'itemIds') ? e.external_id
  -- Ohne Quellzeit ist eine andere Transaktion zeitlich nicht als älter belegt.
  order by (sale.body->>'saleState'<>'relisted'
    and sale.sort_at<='1970-01-01T00:00:00Z'::timestamptz) desc,
    sale.sort_at desc,sale.id desc limit 1
),true));
comment on view public.marketplace_visible_account_entries is 'RLS-geschützte Kontolesekopie ohne verkaufte, noch nicht wieder eingestellte stornierte oder aus gesperrten Konten neu eingestellte Artikel im Kleiderschrank; Verkaufshistorie bleibt erhalten.';

-- Neuer optionaler Parameter: alte Signatur ersetzen, bestehende Aufrufe nutzen den Standardwert.
drop function public.marketplace_read_vinted_list(uuid,text,text,text,text,boolean,uuid,uuid);

create or replace function public.marketplace_read_vinted_list(
  p_workspace_id uuid,
  p_kind text,
  p_cursor text default null,
  p_query text default '',
  p_filter text default 'all',
  p_oldest_first boolean default false,
  p_connection_id uuid default null,
  p_entry_id uuid default null,
  p_include_banned boolean default true
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_cursor jsonb;
  v_sort_at timestamptz;
  v_entry_id uuid;
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_scope jsonb;
  v_result jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('publication', 'provider_draft', 'conversation', 'sale', 'activity')
    or p_filter is null or p_filter not in ('all', 'unread', 'questions', 'negotiating', 'sold', 'system')
    or (p_kind <> 'conversation' and p_filter <> 'all')
    or p_oldest_first is null
    or p_include_banned is null
    or length(v_query) > 160
    or (p_entry_id is not null and (p_connection_id is null or p_cursor is not null)) then
    raise exception 'Ungültige Vinted-Liste' using errcode = '22023';
  end if;
  if p_connection_id is not null and not exists (
    select 1 from public.marketplace_connections c
    where c.workspace_id=p_workspace_id and c.id=p_connection_id and c.marketplace='vinted'
  ) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;

  v_scope := jsonb_build_array(p_workspace_id, p_kind, v_query, p_filter, p_oldest_first, p_connection_id,
    (select jsonb_agg(c.id order by c.id) from public.marketplace_connections c
     where c.workspace_id=p_workspace_id and c.marketplace='vinted'
       and (p_connection_id is null or c.id=p_connection_id)), p_include_banned);
  if p_cursor is not null then
    if length(p_cursor) > 1200 then
      raise exception 'Ungültiger Vinted-Listenzeiger' using errcode = '22023';
    end if;
    v_cursor := p_cursor::jsonb;
    v_sort_at := (v_cursor->>'at')::timestamptz;
    v_entry_id := (v_cursor->>'id')::uuid;
    if v_cursor->'scope' is distinct from v_scope or v_sort_at is null or not isfinite(v_sort_at)
      or v_entry_id is null then
      raise exception 'Ungültiger Vinted-Listenzeiger' using errcode = '22023';
    end if;
  end if;

  with visible as (
    select e.* from public.marketplace_visible_account_entries e
    where p_kind <> 'provider_draft' and e.workspace_id=p_workspace_id and e.kind=p_kind
    union all
    select e.* from public.marketplace_account_entries e
    where p_kind='provider_draft' and e.workspace_id=p_workspace_id and e.kind='publication'
      and e.body->>'publicationState'='draft'
  ), entries as (
    select e.*, case when p_kind='conversation'
      then public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id)
      end as read_version
    from visible e
    join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id
      and c.marketplace='vinted'
    where e.parent_id is null
      and (p_connection_id is null or e.connection_id=p_connection_id)
      -- Gesperrte Konten blendet nur die Gesamtansicht auf Wunsch aus; ein gewähltes Konto zeigt alles.
      and (p_include_banned or p_connection_id is not null
        or not (c.account_banned and c.status<>'disconnected'))
      and (p_entry_id is null or e.id=p_entry_id)
      and (p_kind <> 'sale' or e.body->>'saleState' is distinct from 'relisted')
      and (v_query = '' or strpos(lower(concat_ws(' ',e.body->>'title',
        coalesce(e.body->>'text',e.body->>'message',e.body->>'lastMessage'),e.body->>'itemTitle')),v_query)>0)
  ), categorized as (
    select e.*,
      coalesce(e.body->>'unread'='true' and e.conversation_read_version is distinct from e.read_version, false) as unread,
      coalesce(strpos(coalesce(e.body->>'text',e.body->>'message',e.body->>'lastMessage'),'?')>0, false)
        and coalesce(e.body->>'messageType','') not in
          ('status_message','action_message','payment_message','offer_request_message','offer_message') as questions,
      coalesce(e.body->>'messageType' in ('offer_request_message','offer_message')
        or e.body->>'offerStatus'='pending' or e.body->>'transactionStatus'='negotiating', false) as negotiating,
      coalesce(e.body->>'transactionStatus' in ('sold','completed','transaction_completed')
        or e.body->>'eventType'='transaction_completed', false) as sold,
      coalesce(e.body->>'messageType' in ('status_message','action_message','payment_message')
        or lower(e.body->>'title') in ('vinted','support_vinted'), false) as system
    from entries e
  ), filtered as (
    select e.* from categorized e where case p_filter
      when 'unread' then e.unread when 'questions' then e.questions
      when 'negotiating' then e.negotiating when 'sold' then e.sold
      when 'system' then e.system else true end
  ), more as (
    select e.* from filtered e
    where p_cursor is null or case when p_oldest_first
      then (e.sort_at,e.id)>(v_sort_at,v_entry_id) else (e.sort_at,e.id)<(v_sort_at,v_entry_id) end
    order by case when p_oldest_first then e.sort_at end asc,
      case when p_oldest_first then e.id end asc, e.sort_at desc, e.id desc
    limit 51
  ), page as (
    select e.*, row_number() over (
      order by case when p_oldest_first then e.sort_at end asc,
        case when p_oldest_first then e.id end asc,e.sort_at desc,e.id desc
      ) as position
    from more e
  ), rendered as (
    select e.position, e.body || jsonb_build_object('id',e.id,'workspaceId',e.workspace_id,
      'connectionId',e.connection_id,'externalId',e.external_id)
      || case when p_kind='conversation' then jsonb_build_object('readVersion',e.read_version,
        'unread',case when e.body->>'unread'='true' then to_jsonb(e.unread) else e.body->'unread' end)
        || coalesce((select jsonb_build_object('itemPrice',publication.body->'price','itemCurrency',publication.body->'currency')
          from public.marketplace_account_entries publication
          where publication.workspace_id=e.workspace_id and publication.connection_id=e.connection_id
            and publication.kind='publication' and publication.external_id=e.body->>'itemId'
            and e.body->>'isBundle' is distinct from 'true'
            and case when jsonb_typeof(publication.body->'price')='number'
              then (publication.body->>'price')::numeric>=0 else false end
            and publication.body->>'currency' ~ '^[A-Z]{3}$'),'{}'::jsonb)
        else '{}'::jsonb end
      || case when p_kind='sale' then jsonb_build_object('conversationId',(
        select conversation.id from public.marketplace_account_entries conversation
        where conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id
          and conversation.kind='conversation' and conversation.external_id=e.body->>'externalConversationId'
      )) else '{}'::jsonb end as body
    from page e where e.position<=50
  )
  select jsonb_build_object(
    'items',coalesce((select jsonb_agg(e.body order by e.position) from rendered e),'[]'::jsonb),
    'total',(select count(*) from filtered),
    'nextCursor',case when exists (select 1 from page where position=51) then (
      select jsonb_build_object('scope',v_scope,'at',e.sort_at,'id',e.id)::text from page e where position=50
    ) else null end,
    'filterCounts',case when p_kind='conversation' then (
      select jsonb_build_object('unread',count(*) filter (where unread),'questions',count(*) filter (where questions),
        'negotiating',count(*) filter (where negotiating),'sold',count(*) filter (where sold),
        'system',count(*) filter (where system)) from categorized
    ) else '{}'::jsonb end
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function public.marketplace_read_vinted_list(uuid,text,text,text,text,boolean,uuid,uuid,boolean) from public, anon;
grant execute on function public.marketplace_read_vinted_list(uuid,text,text,text,text,boolean,uuid,uuid,boolean) to authenticated;

-- „Neu einstellen“ aus einem gesperrten Konto: Quellinserat ausblenden, Lesekopie behalten.
create or replace function public.marketplace_mark_banned_entry_reposted(
  p_workspace_id uuid,
  p_connection_id uuid,
  p_entry_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.marketplace_can_manage(p_workspace_id) then
    raise exception 'Kontozugriff verweigert' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.marketplace_account_entries e
    join public.marketplace_connections c on c.workspace_id = e.workspace_id and c.id = e.connection_id
      and c.marketplace = 'vinted' and c.account_banned
    where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id
      and e.id = p_entry_id and e.kind = 'publication'
  ) then
    raise exception 'Nur Inserate gesperrter Konten können als neu eingestellt markiert werden' using errcode = '42501';
  end if;
  insert into public.marketplace_reposted_account_entries (workspace_id, connection_id, entry_id)
  values (p_workspace_id, p_connection_id, p_entry_id)
  on conflict (workspace_id, connection_id, entry_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.marketplace_mark_banned_entry_reposted(uuid,uuid,uuid) from public, anon;
grant execute on function public.marketplace_mark_banned_entry_reposted(uuid,uuid,uuid) to authenticated;
