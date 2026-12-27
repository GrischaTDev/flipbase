-- Archivierung ändert ausschließlich Metadaten; Verkauf und Buchungen bleiben erhalten.
create index inventory_items_archived_by_idx on public.inventory_items(archived_by);
create index inventory_items_workspace_archive_idx on public.inventory_items(workspace_id, archived_at);

create or replace function public.protect_inventory_archive_metadata()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  -- Kein vom Client setzbares Sitzungsflag. Nur die geprüfte RPC läuft als postgres.
  if current_user <> 'postgres' and (
    (tg_op = 'INSERT' and (new.archived_at is not null or new.archived_by is not null))
    or (tg_op = 'UPDATE' and (new.archived_at is distinct from old.archived_at or new.archived_by is distinct from old.archived_by))
  ) then
    raise exception using errcode = '42501', message = 'Archivmetadaten dürfen nur über die Archivaktion geändert werden.';
  end if;
  return new;
end;
$$;
create trigger protect_inventory_archive_metadata before insert or update on public.inventory_items
for each row execute function public.protect_inventory_archive_metadata();
revoke execute on function public.protect_inventory_archive_metadata() from public, anon, authenticated, service_role;

-- SECURITY DEFINER überwindet ausschließlich bestehende Finalisierungssperren.
-- Mitgliedschaft, Workspace-Zustand und exakter Artikel werden vorher gesperrt/geprüft.
CREATE OR REPLACE FUNCTION public.set_inventory_item_archived(p_workspace_id uuid, p_item_id uuid, p_archived boolean)
 RETURNS inventory_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_item public.inventory_items;
  v_before timestamptz;
  v_workspace_archived_at timestamptz;
  v_sale_state text;
begin
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor is null or p_workspace_id is null or p_item_id is null then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  if p_archived is null then
    raise exception using errcode = '22023', message = 'Archivaktion fehlt.';
  end if;
  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = v_actor for share;
  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  select archived_at into v_workspace_archived_at from public.workspaces where id = p_workspace_id for share;
  if v_workspace_archived_at is not null then
    raise exception using errcode = '55000', message = 'Dieses Konto ist archiviert.';
  end if;
  select * into v_item from public.inventory_items where workspace_id = p_workspace_id and id = p_item_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  if p_archived then
    select sale_state into v_sale_state from public.inventory_item_sale_states
      where workspace_id = p_workspace_id and inventory_item_id = p_item_id;
    if v_sale_state is null or v_sale_state not in ('sold', 'no_active_sale')
       or (v_sale_state = 'sold' and v_item.status <> 'sold')
       or (v_sale_state = 'no_active_sale' and v_item.status = 'sold') then
      raise exception using errcode = '22023', message = 'Bitte den Verkaufszustand dieses Artikels zuerst klären.';
    end if;
    if v_item.status = 'reserved' then
      raise exception using errcode = '22023', message = 'Bitte die Reservierung zuerst klären.';
    end if;
    if exists (select 1 from public.listings where workspace_id = p_workspace_id
      and inventory_item_id = p_item_id and status <> 'ended') then
      raise exception using errcode = '22023', message = 'Bitte das Inserat zuerst beenden.';
    end if;
    if exists (select 1 from public.store_order_items oi
      join public.store_orders o on o.id = oi.store_order_id
      where o.workspace_id = p_workspace_id and oi.inventory_item_id = p_item_id
        and o.status not in ('completed', 'cancelled')) then
      raise exception using errcode = '22023', message = 'Bitte den offenen Shopauftrag zuerst klären.';
    end if;
  end if;
  if (v_item.archived_at is not null) = p_archived then return v_item; end if;
  v_before := v_item.archived_at;
  update public.inventory_items set archived_at = case when p_archived then clock_timestamp() else null end,
    archived_by = case when p_archived then v_actor else null end
    where workspace_id = p_workspace_id and id = p_item_id returning * into v_item;
  insert into public.business_events(workspace_id, entity_type, entity_id, event_type, actor_id, changes)
    values(p_workspace_id, 'inventory_item', p_item_id,
      case when p_archived then 'inventory_item_archived' else 'inventory_item_restored' end, v_actor,
      jsonb_build_object('archived_at', jsonb_build_object('before', v_before, 'after', v_item.archived_at)));
  return v_item;
end;
$function$
;
alter function public.set_inventory_item_archived(uuid,uuid,boolean) owner to postgres;
comment on function public.set_inventory_item_archived(uuid,uuid,boolean) is 'Reversible Archivmetadaten für eindeutig geklärte Einzelartikel ohne Änderung von Bestand, Verkauf oder Buchungen.';
revoke execute on function public.set_inventory_item_archived(uuid,uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_inventory_item_archived(uuid,uuid,boolean) to authenticated;
