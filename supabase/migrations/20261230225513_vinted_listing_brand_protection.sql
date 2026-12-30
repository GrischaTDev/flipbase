-- Marken aus dem Verkaufsformular und der Suche sind Teillisten. Fehlende Marken bleiben erhalten.
create table public.vinted_listing_brands (
  id integer primary key check (id > 0),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  is_hvf boolean not null,
  observed_at timestamptz not null
);
comment on table public.vinted_listing_brands is 'Vinted-Marken und Kennzeichen für die eingeschränkte nachträgliche Auswahl bei bestehenden Inseraten.';
alter table public.vinted_listing_brands enable row level security;
revoke all on public.vinted_listing_brands from public, anon, authenticated;
grant select on public.vinted_listing_brands to authenticated;
grant all on public.vinted_listing_brands to service_role;
create policy "Signed-in users read Vinted listing brands" on public.vinted_listing_brands
  for select to authenticated using (true);

create or replace function public.marketplace_save_vinted_listing_brands(p_observed_at timestamptz, p_brands jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_observed_at is null or p_observed_at > clock_timestamp() + interval '5 minutes'
    or jsonb_typeof(p_brands) is distinct from 'array' or jsonb_array_length(p_brands) > 10000 then
    raise exception 'Invalid brand snapshot';
  end if;
  insert into public.vinted_listing_brands as target (id, title, is_hvf, observed_at)
  select b.id, btrim(b.name), b."isHvf", p_observed_at
    from jsonb_to_recordset(p_brands) as b(id integer, name text, "isHvf" boolean)
    order by b.id
  on conflict (id) do update set title = excluded.title, is_hvf = excluded.is_hvf,
    observed_at = excluded.observed_at
    where target.observed_at < excluded.observed_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.marketplace_save_vinted_listing_brands(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_save_vinted_listing_brands(timestamptz, jsonb) to service_role;
