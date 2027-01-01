-- Marktplatzkonten sind Verbindungen innerhalb eines Workspaces, keine neuen Vinted-Konten.
-- Aktive Workspace-Administratoren dürfen lokale Konten nutzen; Cloud bleibt dem Betreiberpilot vorbehalten.
create table public.marketplace_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  marketplace text not null default 'vinted' check (marketplace in ('vinted', 'kleinanzeigen', 'ebay')),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120 and display_name !~ '[[:cntrl:]]'),
  external_account_id text,
  execution_mode text not null default 'cloud' check (execution_mode in ('cloud', 'local')),
  status text not null default 'needs_login' check (status in ('disconnected', 'needs_login', 'connected', 'paused', 'blocked')),
  resume_status text check (resume_status in ('disconnected', 'needs_login', 'connected', 'blocked')),
  capabilities jsonb not null default '{}'::jsonb check (jsonb_typeof(capabilities) = 'object'),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
comment on table public.marketplace_connections is 'Öffentliche Kontometadaten. Keine Passwörter, Cookies, Proxy- oder Browserzugänge.';
create unique index marketplace_connections_external_account on public.marketplace_connections (marketplace, external_account_id) where external_account_id is not null;
create index marketplace_connections_workspace on public.marketplace_connections (workspace_id, created_at, id);
alter table public.marketplace_connections enable row level security;
revoke all on public.marketplace_connections from public, anon, authenticated;
grant select on public.marketplace_connections to authenticated;
grant all on public.marketplace_connections to service_role;

create table public.marketplace_account_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  connection_id uuid not null,
  kind text not null check (kind in ('profile', 'publication', 'conversation', 'message', 'sale', 'activity')),
  external_id text not null check (char_length(external_id) between 1 and 256),
  parent_id uuid,
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  sort_at timestamptz not null default now(),
  observed_at timestamptz not null default now(),
  conversation_read_version text constraint marketplace_account_entries_conversation_read_version_check check (conversation_read_version is null or (kind = 'conversation' and conversation_read_version ~ '^[a-f0-9]{32}$')),
  unique (workspace_id, connection_id, id),
  unique (workspace_id, connection_id, kind, external_id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade,
  foreign key (workspace_id, connection_id, parent_id) references public.marketplace_account_entries(workspace_id, connection_id, id) on delete cascade,
  check ((kind = 'message') = (parent_id is not null))
);
comment on table public.marketplace_account_entries is 'Kontogebundene Lesekopie von Marktplatzdaten. Keine zusätzlichen Lagerartikel und keine bestätigten Flipbase-Verkäufe.';
create index marketplace_account_entries_page on public.marketplace_account_entries (workspace_id, connection_id, kind, parent_id, sort_at desc, id desc);
create unique index marketplace_account_profile on public.marketplace_account_entries (workspace_id, connection_id) where kind = 'profile';
alter table public.marketplace_account_entries enable row level security;
revoke all on public.marketplace_account_entries from public, anon, authenticated;
grant select on public.marketplace_account_entries to authenticated;
grant all on public.marketplace_account_entries to service_role;

create or replace function public.marketplace_can_manage(p_workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and coalesce((select auth.jwt())->>'is_anonymous', 'false') = 'false'
    and public.can_administer_workspace(p_workspace_id)
    and exists (select 1 from public.workspaces w where w.id = p_workspace_id and w.archived_at is null);
$function$
;
revoke all on function public.marketplace_can_manage(uuid) from public, anon;
grant execute on function public.marketplace_can_manage(uuid) to authenticated;

-- Der Schlüssel wird nur bei der Einrichtung erzeugt. Ein fehlender Schlüssel muss später auffallen.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'flipbase_vinted_account_phone_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'flipbase_vinted_account_phone_key');
  end if;
end;
$$;

create or replace function public.vinted_account_phone_key()
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  v_key text;
begin
  select decrypted_secret into strict v_key from vault.decrypted_secrets
    where name = 'flipbase_vinted_account_phone_key' and length(decrypted_secret) = 64;
  return v_key;
end;
$$;
revoke all on function public.vinted_account_phone_key() from public, anon, authenticated, service_role;

create table public.vinted_account_phone_entries (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  connection_id uuid not null,
  user_id uuid not null default auth.uid(),
  encrypted_phone_number bytea not null,
  unique (connection_id, user_id),
  foreign key (workspace_id, connection_id) references public.marketplace_connections(workspace_id, id) on delete cascade,
  foreign key (workspace_id, user_id) references public.workspace_members(workspace_id, user_id) on delete cascade
);
comment on table public.vinted_account_phone_entries is 'Verschlüsselte Telefonnummer des Inhabers zur Zuordnung eines Vinted-Kontos in Flipbase.';
create index vinted_account_phones_owner on public.vinted_account_phone_entries (workspace_id, user_id);
alter table public.vinted_account_phone_entries enable row level security;
revoke all on public.vinted_account_phone_entries from public, anon, authenticated;
grant select (id, workspace_id, connection_id, user_id), delete on public.vinted_account_phone_entries to authenticated;
grant all on public.vinted_account_phone_entries to service_role;
revoke all on sequence public.vinted_account_phone_entries_id_seq from public, anon, authenticated;
grant usage on sequence public.vinted_account_phone_entries_id_seq to service_role;

create or replace function public.can_manage_vinted_account_phone(p_workspace_id uuid, p_connection_id uuid, p_user_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_user_id = (select auth.uid()) and public.marketplace_can_manage(p_workspace_id)
    and exists (select 1 from public.workspace_members m
      where m.workspace_id = p_workspace_id and m.user_id = p_user_id and m.role = 'owner')
    and exists (select 1 from public.marketplace_connections c
      where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted');
$$;
revoke all on function public.can_manage_vinted_account_phone(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_manage_vinted_account_phone(uuid, uuid, uuid) to authenticated;

create policy "Eigene Vinted-Telefonnummern lesen" on public.vinted_account_phone_entries for select to authenticated
  using (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id));
create policy "Eigene Vinted-Telefonnummer löschen" on public.vinted_account_phone_entries for delete to authenticated
  using (public.can_manage_vinted_account_phone(workspace_id, connection_id, user_id));

-- Nur der Inhaber darf die Nummer der angefragten Zeile entschlüsseln, auch beim direkten Funktionsaufruf.
create or replace function public.read_vinted_account_phone(p_id bigint)
returns text language sql stable security definer set search_path = '' as $$
  select extensions.pgp_sym_decrypt(p.encrypted_phone_number, public.vinted_account_phone_key())
  from public.vinted_account_phone_entries p
  where p.id = p_id and public.can_manage_vinted_account_phone(p.workspace_id, p.connection_id, p.user_id);
$$;
revoke all on function public.read_vinted_account_phone(bigint) from public, anon, authenticated, service_role;
grant execute on function public.read_vinted_account_phone(bigint) to authenticated;

-- Auch bereits geöffnete Flipbase-Versionen verwenden weiterhin dieselben Felder.
create view public.vinted_account_phones with (security_invoker = true) as
  select id, workspace_id, connection_id, user_id, public.read_vinted_account_phone(id) as phone_number
  from public.vinted_account_phone_entries;
alter view public.vinted_account_phones alter column user_id set default auth.uid();
revoke all on public.vinted_account_phones from public, anon, authenticated, service_role;
grant select, insert (workspace_id, connection_id, user_id, phone_number), update (phone_number), delete
  on public.vinted_account_phones to authenticated;

create or replace function public.write_vinted_account_phone()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_encrypted bytea;
begin
  if public.can_manage_vinted_account_phone(new.workspace_id, new.connection_id, new.user_id) is not true then
    raise exception 'Kein Zugriff auf die Telefonnummer.' using errcode = '42501';
  end if;
  if new.phone_number is null or new.phone_number !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Ungültige Telefonnummer.' using errcode = '23514';
  end if;
  v_encrypted := extensions.pgp_sym_encrypt(new.phone_number, public.vinted_account_phone_key(), 'cipher-algo=aes256');
  if tg_op = 'INSERT' then
    insert into public.vinted_account_phone_entries (workspace_id, connection_id, user_id, encrypted_phone_number)
    values (new.workspace_id, new.connection_id, new.user_id, v_encrypted)
    returning id into new.id;
  else
    update public.vinted_account_phone_entries set encrypted_phone_number = v_encrypted
    where id = old.id and user_id = new.user_id and connection_id = new.connection_id and workspace_id = new.workspace_id;
    if not found then return null; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.write_vinted_account_phone() from public, anon, authenticated, service_role;
create trigger write_vinted_account_phone instead of insert or update on public.vinted_account_phones
  for each row execute function public.write_vinted_account_phone();

-- Cloud-Sitzungen und Einrichtungen bleiben unabhängig vom lokalen Beta-Zugriff gesperrt.
create or replace function public.marketplace_can_manage_cloud(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.marketplace_can_manage(p_workspace_id) and (public.is_platform_operator() or public.cloud_beta_is_paid(p_workspace_id)
   or exists(select 1 from public.cloud_beta_subscriptions b where b.account_id=(select auth.uid())
     and public.account_beta_has_access(b) and public.account_beta_owns_workspace(b.account_id,p_workspace_id)));
$$;
revoke all on function public.marketplace_can_manage_cloud(uuid) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_can_manage_cloud(uuid) to authenticated, service_role;

create policy "Administrators read their marketplace accounts" on public.marketplace_connections
for select to authenticated using (public.marketplace_can_manage(workspace_id));
create policy "Administrators read their account entries" on public.marketplace_account_entries
for select to authenticated using (public.marketplace_can_manage(workspace_id));

-- Diese RPCs besitzen keine Browserbefugnisse. SECURITY DEFINER ist nur für
-- kontrollierte Metadatenänderungen und private Versandbelege nötig; jede Funktion prüft die echte auth.uid().
create or replace function public.marketplace_list_connections(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not public.team_can_sell(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  return jsonb_build_object('canManage', true, 'connections', coalesce((
    select jsonb_agg(jsonb_build_object(
      'workspaceId', c.workspace_id, 'connectionId', c.id, 'marketplace', c.marketplace,
      'displayName', c.display_name, 'externalAccountId', c.external_account_id,
      'status', c.status, 'executionMode', c.execution_mode, 'capabilities', c.capabilities,
      'allowedActions', case
        when c.account_banned then
          case when c.execution_mode = 'local' then
            jsonb_build_array('profile.read', 'listings.read') || case when c.capabilities->>'conversations.read' = 'verified' then jsonb_build_array('conversations.read') else '[]'::jsonb end
          else
            jsonb_build_array('profile.read', 'listings.read', 'metrics.read', 'conversations.read', 'sales.read')
          end
        when c.execution_mode = 'local' then
          jsonb_build_array('profile.read', 'listings.read') || case when c.capabilities->>'conversations.read' = 'verified' then jsonb_build_array('conversations.read') else '[]'::jsonb end
          || case when c.capabilities->>'messages.sendText' = 'verified' then jsonb_build_array('messages.sendText') else '[]'::jsonb end
        else
          jsonb_build_array('profile.read', 'listings.read', 'metrics.read', 'conversations.read', 'messages.sendText', 'listings.update', 'listings.publish', 'sales.read')
        end,
      'lastSyncedAt', c.last_synced_at,
      'accountBanned', c.account_banned,
      'accountBannedAt', c.account_banned_at,
      'accountBanUntil', c.account_ban_until
    ) order by c.sort_order, c.created_at, c.id) from public.marketplace_connections c
    where c.workspace_id = p_workspace_id and c.marketplace = 'vinted'
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.marketplace_list_connections(uuid) from public, anon, authenticated;
grant execute on function public.marketplace_list_connections(uuid) to authenticated;

create or replace function public.marketplace_create_connection(p_workspace_id uuid, p_display_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_result jsonb;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]' then raise exception 'Ungültiger Kontoname' using errcode = '22023'; end if;
  -- Die allgemeine Kontoanlage reserviert ausschließlich einen lokalen Anschluss.
  -- Cloudkonten entstehen nur über die gesondert berechtigte Cloud-Einrichtung.
  insert into public.marketplace_connections(workspace_id, display_name, execution_mode) values(p_workspace_id, btrim(p_display_name), 'local') returning id into v_id;
  select value into v_result from jsonb_array_elements(public.marketplace_list_connections(p_workspace_id)->'connections') where value->>'connectionId' = v_id::text;
  return v_result;
end;
$$;
revoke all on function public.marketplace_create_connection(uuid, text) from public, anon;
grant execute on function public.marketplace_create_connection(uuid, text) to authenticated;

create or replace function public.marketplace_rename_connection(p_workspace_id uuid, p_connection_id uuid, p_display_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]' then raise exception 'Ungültiger Kontoname' using errcode = '22023'; end if;
  update public.marketplace_connections set display_name = btrim(p_display_name), updated_at = now() where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted';
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.marketplace_rename_connection(uuid, uuid, text) from public, anon;
grant execute on function public.marketplace_rename_connection(uuid, uuid, text) to authenticated;

create or replace function public.marketplace_set_paused(p_workspace_id uuid, p_connection_id uuid, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_connection public.marketplace_connections;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_paused is null then raise exception 'Pausenstatus fehlt' using errcode = '22023'; end if;
  select * into v_connection from public.marketplace_connections where workspace_id = p_workspace_id and id = p_connection_id and marketplace = 'vinted' for update;
  if not found then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if v_connection.status = 'blocked' then raise exception 'Gesperrte Verbindung' using errcode = '22023'; end if;
  if p_paused and v_connection.status <> 'paused' then
    update public.marketplace_connections set resume_status = status, status = 'paused', updated_at = now() where id = p_connection_id;
  elsif not p_paused and v_connection.status = 'paused' then
    update public.marketplace_connections set status = coalesce(resume_status, 'needs_login'), resume_status = null, updated_at = now() where id = p_connection_id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.marketplace_set_paused(uuid, uuid, boolean) from public, anon;
grant execute on function public.marketplace_set_paused(uuid, uuid, boolean) to authenticated;

-- Der kontrollierte Lesezugriff benötigt private Versandbelege; Workspace, Konto und Gespräch werden vor jeder Abfrage geprüft.
create or replace function public.marketplace_conversation_read_version(p_workspace_id uuid, p_connection_id uuid, p_conversation_id uuid)
returns text language sql stable security invoker set search_path = '' as $$
  -- Nachrichtenkennungen statt Abrufzeit verwenden: wiederholte Importe bleiben gelesen, neue Eingänge ändern die Version.
  select md5(jsonb_build_array(c.external_account_id,e.external_id,
    coalesce(jsonb_agg(m.external_id order by m.external_id) filter (where m.id is not null),'[]'::jsonb),
    case when count(m.id)=0 then e.body->>'sourceUpdatedAt' else null end)::text)
  from public.marketplace_account_entries e
  join public.marketplace_connections c on c.workspace_id=e.workspace_id and c.id=e.connection_id and c.marketplace='vinted'
  left join public.marketplace_account_entries m on m.workspace_id=e.workspace_id and m.connection_id=e.connection_id and m.parent_id=e.id and m.kind='message' and m.body->>'direction'='inbound'
  where e.workspace_id=p_workspace_id and e.connection_id=p_connection_id and e.id=p_conversation_id and e.kind='conversation' and public.team_can_sell(p_workspace_id)
  group by c.external_account_id,e.id;
$$;
revoke all on function public.marketplace_conversation_read_version(uuid,uuid,uuid) from public,anon;
grant execute on function public.marketplace_conversation_read_version(uuid,uuid,uuid) to authenticated;

create or replace function public.marketplace_read_page(p_workspace_id uuid, p_connection_id uuid, p_kind text, p_cursor text default null, p_parent_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_cursor public.marketplace_account_entries; v_items jsonb; v_total bigint; v_next text;
begin
  if not public.team_can_sell(p_workspace_id) or not exists (select 1 from public.marketplace_connections c where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted') then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('publication', 'conversation', 'message', 'sale', 'activity') or ((p_kind = 'message') <> (p_parent_id is not null)) then raise exception 'Ungültige Seitenart' using errcode = '22023'; end if;
  if p_kind = 'message' and not exists (select 1 from public.marketplace_visible_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.id = p_parent_id and e.kind = 'conversation') then raise exception 'Gespräch nicht verfügbar' using errcode = '42501'; end if;
  if p_cursor is not null then
    select * into v_cursor from public.marketplace_visible_account_entries e where e.id::text = p_cursor and e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id;
    if not found then raise exception 'Ungültiger Seitencursor' using errcode = '22023'; end if;
  end if;
  select count(*) into v_total from public.marketplace_visible_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id;
  with candidates as (
    select e.*, row_number() over (order by e.sort_at desc, e.id desc) as position,
      case when p_kind='conversation' then public.marketplace_conversation_read_version(e.workspace_id,e.connection_id,e.id) end as current_read_version
    from public.marketplace_visible_account_entries e
    where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = p_kind and e.parent_id is not distinct from p_parent_id
      and (p_cursor is null or (e.sort_at, e.id) < (v_cursor.sort_at, v_cursor.id))
    order by e.sort_at desc, e.id desc limit 51
  )
  select coalesce(jsonb_agg((e.body || jsonb_build_object('id', e.id, 'workspaceId', e.workspace_id, 'connectionId', e.connection_id)
    || case when p_kind='publication' then jsonb_build_object('externalId',e.external_id) else '{}'::jsonb end
    || case when p_kind='conversation' then jsonb_build_object('readVersion',e.current_read_version,
      'unread',case when e.body->>'unread'='true' and e.conversation_read_version=e.current_read_version then 'false'::jsonb else e.body->'unread' end)
      -- Der Artikelstreifen zeigt den gespeicherten Inseratspreis, keinen privaten Transaktionspreis.
      || coalesce((select jsonb_build_object('itemPrice',publication.body->'price','itemCurrency',publication.body->'currency')
        from public.marketplace_account_entries publication
        where publication.workspace_id=e.workspace_id and publication.connection_id=e.connection_id
          and publication.kind='publication' and publication.external_id=e.body->>'itemId'
          and e.body->>'isBundle' is distinct from 'true'
          and case when jsonb_typeof(publication.body->'price')='number' then (publication.body->>'price')::numeric>=0 else false end
          and publication.body->>'currency' ~ '^[A-Z]{3}$'),'{}'::jsonb) else '{}'::jsonb end
    || case when p_kind='sale' then jsonb_build_object('conversationId',(select conversation.id from public.marketplace_account_entries conversation where conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id and conversation.kind='conversation' and conversation.external_id=e.body->>'externalConversationId')) else '{}'::jsonb end
    || case when p_kind = 'message' then jsonb_build_object('conversationId', e.parent_id, 'externalId', e.external_id,
      -- Nur bestätigte Versandbelege zu diesem Konto und Gespräch kennzeichnen; Anbietertexte sind keine Herkunftsbelege.
      'isAutomated', coalesce(e.body->>'direction' = 'outbound', false) and (exists (
        select 1 from public.marketplace_favorite_message_events f
        join public.marketplace_account_entries conversation on conversation.id = e.parent_id
          and conversation.workspace_id = e.workspace_id and conversation.connection_id = e.connection_id and conversation.kind = 'conversation'
        join public.marketplace_connections connection on connection.workspace_id=f.workspace_id and connection.id=f.connection_id
        where f.workspace_id = e.workspace_id and f.connection_id = e.connection_id and f.state = 'sent' and f.origin = 'automation'
          and (f.external_account_id is null or f.external_account_id=connection.external_account_id)
          and (
            (f.external_message_id=e.external_id and coalesce(e.body->>'messageType','') not in ('offer_message','offer_request_message'))
            or (f.offer_state='sent' and f.external_offer_id=e.external_id
              and e.body->>'messageType' in ('offer_message','offer_request_message')
              and f.external_conversation_id=conversation.external_id)
          )
          and (f.external_conversation_id is null or f.external_conversation_id = conversation.external_id)
      ) or exists (
        select 1 from public.marketplace_negotiation_jobs job
        join public.marketplace_connections connection on connection.workspace_id=job.workspace_id and connection.id=job.connection_id
          and connection.external_account_id=job.external_account_id
        join public.marketplace_account_entries conversation on conversation.id=e.parent_id
          and conversation.workspace_id=e.workspace_id and conversation.connection_id=e.connection_id and conversation.kind='conversation'
        where job.workspace_id=e.workspace_id and job.connection_id=e.connection_id and job.conversation_id=e.parent_id
          and job.automated and job.state='sent' and (
            (job.action='message' and job.command->>'kind'='message'
              and coalesce(e.body->>'messageType','') not in ('offer_message','offer_request_message'))
            or (job.action='counter' and job.command->>'kind'='offer'
              and e.body->>'messageType' in ('offer_message','offer_request_message'))
          )
          and job.external_id=e.external_id and job.command->>'externalConversationId'=conversation.external_id
      ))) else '{}'::jsonb end) order by e.position) filter (where e.position <= 50), '[]'::jsonb),
    case when count(*) > 50 then max(e.id::text) filter (where e.position = 50) else null end
    into v_items, v_next from candidates e;
  return jsonb_build_object('items', v_items, 'total', v_total, 'nextCursor', v_next);
end;
$$;
revoke all on function public.marketplace_read_page(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.marketplace_read_page(uuid, uuid, text, text, uuid) to authenticated;

create or replace function public.marketplace_read_snapshot(p_workspace_id uuid, p_connection_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_profile jsonb;
begin
  if not public.team_can_sell(p_workspace_id) or not exists(select 1 from public.marketplace_connections c where c.workspace_id = p_workspace_id and c.id = p_connection_id and c.marketplace = 'vinted') then raise exception 'Kontozugriff verweigert' using errcode = '42501'; end if;
  select e.body || jsonb_build_object('workspaceId', e.workspace_id, 'connectionId', e.connection_id) into v_profile from public.marketplace_account_entries e where e.workspace_id = p_workspace_id and e.connection_id = p_connection_id and e.kind = 'profile';
  return jsonb_build_object('workspaceId', p_workspace_id, 'connectionId', p_connection_id, 'profile', v_profile,
    'publications', public.marketplace_read_page(p_workspace_id, p_connection_id, 'publication'),
    'conversations', public.marketplace_read_page(p_workspace_id, p_connection_id, 'conversation'),
    'sales', public.marketplace_read_page(p_workspace_id, p_connection_id, 'sale'),
    'activity', public.marketplace_read_page(p_workspace_id, p_connection_id, 'activity'));
end;
$$;
revoke all on function public.marketplace_read_snapshot(uuid, uuid) from public, anon;
grant execute on function public.marketplace_read_snapshot(uuid, uuid) to authenticated;
