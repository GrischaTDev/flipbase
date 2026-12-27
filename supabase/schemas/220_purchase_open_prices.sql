-- Erlaubt offene Preise in normalen Einkaufsentwürfen und sperrt Abschluss,
-- Ankunft sowie Bestandsübernahme bis alle Positionspreise vollständig sind.

alter table public.purchase_lines
  drop constraint purchase_lines_price_mode_check;
alter table public.purchase_lines
  add constraint purchase_lines_price_mode_check
  check (price_mode in ('priced', 'open', 'unpriced_mystery'));

alter table public.purchase_lines
  drop constraint purchase_lines_check2;
alter table public.purchase_lines
  add constraint purchase_lines_check2
  check (
    (
      price_mode = 'priced'
      and unit_purchase_price is not null
      and line_total is not null
      and line_total = pg_catalog.round(ordered_quantity * unit_purchase_price, 2)
    )
    or (
      price_mode in ('open', 'unpriced_mystery')
      and unit_purchase_price is null
      and line_total is null
    )
  );

create or replace function public.purchase_has_open_prices(
  p_workspace_id uuid,
  p_purchase_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.purchases as purchase
    join public.purchase_lines as line
      on line.workspace_id = purchase.workspace_id
      and line.purchase_id = purchase.id
    where purchase.workspace_id = p_workspace_id
      and purchase.id = p_purchase_id
      and coalesce(
        purchase.pricing_mode,
        case when purchase.type = 'mystery_pack' then 'total' else 'individual' end
      ) = 'individual'
      and (
        line.price_mode <> 'priced'
        or line.unit_purchase_price is null
        or line.line_total is null
      )
  );
$$;

alter function public.purchase_has_open_prices(uuid, uuid) owner to postgres;

comment on function public.purchase_has_open_prices(uuid, uuid) is
  'Erkennt offene Preise in normalen Einkaufspositionen, einschließlich alter unpriced_mystery-Daten.';

create or replace function public.prevent_open_price_purchase_stock_transfer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.purchase_id is not null
    and public.purchase_has_open_prices(new.workspace_id, new.purchase_id) then
    raise exception using
      errcode = '22023',
      message = 'Offene Einkaufspreise müssen vor der Bestandsübernahme ergänzt werden.';
  end if;
  return new;
end;
$$;

alter function public.prevent_open_price_purchase_stock_transfer() owner to postgres;

create trigger prevent_open_price_purchase_inventory_transfer
  before insert or update of purchase_id on public.inventory_items
  for each row execute function public.prevent_open_price_purchase_stock_transfer();

create trigger prevent_open_price_purchase_stock_lot_transfer
  before insert or update of purchase_id on public.stock_lots
  for each row execute function public.prevent_open_price_purchase_stock_transfer();

revoke all on function public.purchase_has_open_prices(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.prevent_open_price_purchase_stock_transfer()
  from public, anon, authenticated, service_role;
