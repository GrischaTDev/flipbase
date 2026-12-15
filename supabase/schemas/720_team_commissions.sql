-- Provisionssätze und Auszahlungen sind ausschließlich für den Inhaber bestimmt.
create table public.team_commission_rates (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces on delete cascade,
  member_id uuid not null,
  member_name text not null,
  rate_bps integer not null default 0 check(rate_bps between 0 and 10000),
  unique(workspace_id,member_id)
);
comment on table public.team_commission_rates is 'Satz je Mitgliedschaft in Hundertstelprozent. Abrechnungen bleiben beim Austritt erhalten.';

create table public.team_publications (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  member_id uuid not null,
  marketplace text not null,
  seller_id text not null,
  listing_id text not null,
  verified_at timestamptz not null,
  inventory_id uuid,
  rate_bps integer not null check(rate_bps between 0 and 10000),
  foreign key(workspace_id,member_id) references public.team_commission_rates(workspace_id,member_id) on delete cascade,
  unique(workspace_id,marketplace,seller_id,listing_id),
  unique(workspace_id,id)
);
create index team_publications_member on public.team_publications(workspace_id,member_id);
comment on table public.team_publications is 'Eine bestätigte Veröffentlichung je Anbieterartikel mit unveränderlichem Satz.';

create table public.team_sale_credits (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  publication_id bigint not null,
  transaction_id text not null,
  sale_id uuid,
  inventory_id uuid,
  sold_at timestamptz not null default now(),
  quantity integer not null default 1 check(quantity>0),
  sale_cents bigint not null check(sale_cents>=0),
  commission_cents bigint not null check(commission_cents>=0),
  reversed_at timestamptz,
  foreign key(workspace_id,publication_id) references public.team_publications(workspace_id,id) on delete cascade,
  unique(workspace_id,publication_id,transaction_id)
);
create index team_sale_credits_sale on public.team_sale_credits(workspace_id,sale_id);
comment on table public.team_sale_credits is 'Einmaliger Provisionsanspruch je bestätigter Verkaufsposition. Eine Stornierung bleibt nachvollziehbar.';

create table public.team_payouts (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  member_id uuid not null,
  paid_at timestamptz not null default now(),
  amount_cents bigint not null check(amount_cents>0),
  foreign key(workspace_id,member_id) references public.team_commission_rates(workspace_id,member_id) on delete cascade
);
create index team_payouts_member on public.team_payouts(workspace_id,member_id);
comment on table public.team_payouts is 'Vom Inhaber bestätigte manuelle Auszahlungen.';

do $$
declare t text;
begin
  foreach t in array array['team_commission_rates','team_publications','team_sale_credits','team_payouts'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy "Inhaber liest Abrechnung" on public.%I for select to authenticated using(public.team_role(workspace_id)=''owner'')',t);
    execute format('create policy "Nur über Funktion anlegen" on public.%I for insert to authenticated with check(false)',t);
    execute format('create policy "Nur über Funktion ändern" on public.%I for update to authenticated using(false) with check(false)',t);
    execute format('create policy "Abrechnung erhalten" on public.%I for delete to authenticated using(false)',t);
  end loop;
end;
$$;

create function public.capture_team_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
declare market text; stock text; member uuid; label text; rate integer;
begin
  if new.state<>'confirmed' or new.provider_state is distinct from 'active' or new.verified_at is null
    or (tg_op='UPDATE' and old.state='confirmed' and old.provider_state='active') then return new; end if;
  if tg_table_name='marketplace_listing_jobs' then
    if new.action<>'publish' then return new; end if;
    market:='vinted';
    stock:=new.snapshot->>'inventoryItemId';
  else
    market:='kleinanzeigen';
    stock:=new.immutable_snapshot->>'inventoryItemId';
  end if;
  select m.id,coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into member,label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=new.workspace_id and m.user_id=new.requested_by and m.role='member'
      and m.created_at<=new.created_at and market=any(public.team_permissions(m.workspace_id,m.user_id))
    for share of m;
  if member is null then return new; end if;
  insert into public.team_commission_rates(workspace_id,member_id,member_name)
    values(new.workspace_id,member,label)
    on conflict(workspace_id,member_id) do update set member_name=excluded.member_name returning rate_bps into rate;
  insert into public.team_publications(workspace_id,member_id,marketplace,seller_id,listing_id,verified_at,inventory_id,rate_bps)
    values(new.workspace_id,member,market,new.external_account_id,new.external_id,new.verified_at,
      case when pg_input_is_valid(stock,'uuid') then stock::uuid end,rate)
    on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.capture_team_publication() from public,anon,authenticated;
create trigger capture_team_publication after insert or update of state,provider_state on public.marketplace_listing_jobs
  for each row execute function public.capture_team_publication();
create trigger capture_team_publication after insert or update of state,provider_state on public.kleinanzeigen_publication_jobs
  for each row execute function public.capture_team_publication();

-- Nur bestätigte Anbietertransaktionen oder gebuchte Verkaufsentwürfe. Keine Zuordnung über Titel oder Preis.
create function public.match_team_sale()
returns trigger language plpgsql security definer set search_path = '' as $$
declare items jsonb; booking uuid; published record; amount numeric; stock uuid;
begin
  if new.sale_state in ('cancelled','relisted') then
    update public.team_sale_credits c set reversed_at=clock_timestamp() from public.team_publications p
      where c.workspace_id=new.workspace_id and p.workspace_id=c.workspace_id and p.id=c.publication_id
        and p.marketplace='vinted' and p.seller_id=new.seller_account_id
        and c.transaction_id=new.transaction_id and c.reversed_at is null;
    return new;
  end if;
  if new.booked_at is null and new.sale_state<>'completed' then return new; end if;
  select e.body->'itemIds' into items from public.marketplace_account_entries e
    join public.marketplace_connections c on c.id=e.connection_id and c.workspace_id=e.workspace_id
    where e.workspace_id=new.workspace_id and c.marketplace='vinted' and c.external_account_id=new.seller_account_id
      and e.external_id=new.transaction_id and e.kind='sale' and e.body->>'sellerId'=new.seller_account_id
    order by e.observed_at desc limit 1;
  if jsonb_typeof(items) is distinct from 'array' then return new; end if;
  if new.booked_at is not null then
    select (result->'sale'->>'id')::uuid into booking from public.sale_booking_requests
      where workspace_id=new.workspace_id and booking_key=new.booking_key;
  end if;
  for published in select p.* from public.team_publications p
    where p.workspace_id=new.workspace_id and p.marketplace='vinted' and p.seller_id=new.seller_account_id
      and p.listing_id in (select jsonb_array_elements_text(items))
      and not exists(select from public.team_sale_credits c where c.publication_id=p.id
        and c.workspace_id=p.workspace_id and c.transaction_id<>new.transaction_id and c.reversed_at is null)
    order by p.id for update loop
    amount:=null;
    stock:=published.inventory_id;
    if booking is not null then
      select min(l.line_total),min(l.inventory_item_id::text)::uuid into amount,stock
        from public.sale_lines l where l.workspace_id=new.workspace_id and l.sale_id=booking and l.quantity=1
          and ((not new.is_bundle and jsonb_array_length(items)=1) or l.inventory_item_id=published.inventory_id)
        having count(*)=1;
      if not new.is_bundle and jsonb_array_length(items)=1 and new.currency='EUR' and new.amount is not null then
        amount:=new.amount;
      end if;
    elsif not new.is_bundle and jsonb_array_length(items)=1 and new.currency='EUR' then
      amount:=new.amount;
    end if;
    if amount is null or amount<0 or (new.currency is not null and new.currency<>'EUR') then continue; end if;
    insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,sale_cents,commission_cents)
      values(new.workspace_id,published.id,new.transaction_id,booking,coalesce(stock,published.inventory_id),
        round(amount*100),round(amount*published.rate_bps/100))
      on conflict(workspace_id,publication_id,transaction_id) do update
        set sale_id=excluded.sale_id,inventory_id=excluded.inventory_id
        where team_sale_credits.sale_id is null and excluded.sale_id is not null and team_sale_credits.reversed_at is null;
  end loop;
  return new;
end;
$$;
revoke all on function public.match_team_sale() from public,anon,authenticated;
create trigger match_team_sale after insert or update on public.vinted_sale_draft_sources
  for each row execute function public.match_team_sale();

create function public.reverse_team_commission()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='returns' then
    if new.restock_action in ('restock_ready','restock_repair','write_off') then
      update public.team_sale_credits set reversed_at=clock_timestamp()
        where workspace_id=new.workspace_id and sale_id=new.sale_id and reversed_at is null
        and (inventory_id=new.inventory_item_id or (new.inventory_item_id is null and new.is_full_refund)
          or (new.inventory_item_id is null and
          (select count(*) from public.sale_lines where workspace_id=new.workspace_id and sale_id=new.sale_id)=1));
    end if;
  elsif new.voided_at is not null then
    update public.team_sale_credits set reversed_at=clock_timestamp()
      where workspace_id=new.workspace_id and sale_id=new.id and reversed_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.reverse_team_commission() from public,anon,authenticated;
create trigger reverse_team_commission after insert or update of restock_action on public.returns
  for each row execute function public.reverse_team_commission();
create trigger reverse_team_commission after update of voided_at on public.sales
  for each row execute function public.reverse_team_commission();

create function public.team_commission_summary(p_workspace_id uuid)
returns table(member_id uuid,member_name text,rate_bps integer,listed bigint,sold bigint,paid_cents bigint,balance_cents bigint)
language sql stable security invoker set search_path = '' as $$
  select r.member_id,r.member_name,r.rate_bps,s.listed,s.sold,p.paid,(s.earned-p.paid)::bigint
  from public.team_commission_rates r
  cross join lateral (select count(distinct pub.id) as listed,coalesce(sum(c.quantity) filter(where c.reversed_at is null),0) as sold,
    coalesce(sum(c.commission_cents) filter(where c.reversed_at is null),0) as earned
    from public.team_publications pub left join public.team_sale_credits c
    on c.workspace_id=pub.workspace_id and c.publication_id=pub.id
    where pub.workspace_id=r.workspace_id and pub.member_id=r.member_id) s
  cross join lateral (select coalesce(sum(amount_cents),0)::bigint as paid from public.team_payouts
    where workspace_id=r.workspace_id and member_id=r.member_id) p
  where r.workspace_id=p_workspace_id and public.team_role(p_workspace_id)='owner';
$$;
revoke all on function public.team_commission_summary(uuid) from public,anon;
grant execute on function public.team_commission_summary(uuid) to authenticated;

create function public.save_team_commission(p_workspace_id uuid,p_member_id uuid,p_rate_bps integer,p_payout_cents bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare label text; available bigint;
begin
  perform 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=(select auth.uid())
    and role='owner' for share;
  if not found or public.team_role(p_workspace_id) is distinct from 'owner'
    or p_rate_bps is null or p_rate_bps not between 0 and 10000 or p_payout_cents is null or p_payout_cents<0
    then raise exception 'team_forbidden' using errcode='42501'; end if;
  select coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=p_workspace_id and m.id=p_member_id and m.role='member' for share of m;
  if found then
    insert into public.team_commission_rates(workspace_id,member_id,member_name,rate_bps)
      values(p_workspace_id,p_member_id,label,p_rate_bps)
      on conflict(workspace_id,member_id) do update set rate_bps=excluded.rate_bps,member_name=excluded.member_name;
  else
    perform 1 from public.team_commission_rates where workspace_id=p_workspace_id and member_id=p_member_id
      and rate_bps=p_rate_bps for update;
    if not found or p_payout_cents=0 then raise exception 'team_forbidden' using errcode='42501'; end if;
  end if;
  if p_payout_cents>0 then
    select balance_cents into available from public.team_commission_summary(p_workspace_id) where member_id=p_member_id;
    if available is null or p_payout_cents>available then raise exception 'invalid_payout' using errcode='22023'; end if;
    insert into public.team_payouts(workspace_id,member_id,amount_cents) values(p_workspace_id,p_member_id,p_payout_cents);
  end if;
end;
$$;
revoke all on function public.save_team_commission(uuid,uuid,integer,bigint) from public,anon;
grant execute on function public.save_team_commission(uuid,uuid,integer,bigint) to authenticated;

-- Nur die serverseitig bestätigte Produktionsantwort von eBay erzeugt eine Veröffentlichung.
create function public.capture_ebay_team_publication(p_actor uuid,p_connection_id uuid,p_listing_id text)
returns void language plpgsql security invoker set search_path = '' as $$
declare account public.ebay_connections; member uuid; label text; rate integer;
begin
  select * into strict account from public.ebay_connections where id=p_connection_id and status='connected'
    and environment='production' and external_account_id is not null for share;
  if p_listing_id is null or p_listing_id !~ '^[0-9]{1,20}$' then raise invalid_parameter_value; end if;
  select m.id,coalesce(nullif(p.full_name,''),p.email,'Teammitglied') into member,label
    from public.workspace_members m join public.profiles p on p.id=m.user_id
    where m.workspace_id=account.workspace_id and m.user_id=p_actor and m.role='member'
      and 'ebay'=any(public.team_permissions(m.workspace_id,m.user_id))
      and exists(select from public.workspace_members where workspace_id=m.workspace_id and user_id=account.user_id and role='owner')
    for share of m;
  if member is null then raise insufficient_privilege; end if;
  insert into public.team_commission_rates(workspace_id,member_id,member_name)
    values(account.workspace_id,member,label)
    on conflict(workspace_id,member_id) do update set member_name=excluded.member_name returning rate_bps into rate;
  insert into public.team_publications(workspace_id,member_id,marketplace,seller_id,listing_id,verified_at,rate_bps)
    values(account.workspace_id,member,'ebay',account.external_account_id,p_listing_id,clock_timestamp(),rate)
    on conflict do nothing;
end;
$$;
revoke all on function public.capture_ebay_team_publication(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.capture_ebay_team_publication(uuid,uuid,text) to service_role;

create function public.match_ebay_team_sale()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status<>'imported' or new.environment<>'production' then return new; end if;
  insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,quantity,sale_cents,commission_cents)
    select new.workspace_id,p.id,l.id::text,new.sale_id,l.inventory_item_id,l.quantity,
      round(l.line_total*100),round(l.line_total*p.rate_bps/100)
    from public.ebay_order_snapshots s
    cross join lateral jsonb_array_elements(s.source->'lines') item
    join public.team_publications p on p.workspace_id=s.workspace_id and p.marketplace='ebay'
      and p.seller_id=s.external_account_id and p.listing_id=item->>'listingId'
    join lateral jsonb_array_elements(new.source_lines) link on link->>'lineItemId'=item->>'lineItemId'
    join public.sale_lines l on l.workspace_id=s.workspace_id and l.sale_id=new.sale_id and l.id::text=link->>'saleLineId'
    where s.workspace_id=new.workspace_id and s.source_key=new.source_key and s.environment=new.environment
    on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.match_ebay_team_sale() from public,anon,authenticated;
create trigger match_ebay_team_sale after insert on public.ebay_order_bookings for each row execute function public.match_ebay_team_sale();

-- Eine manuell bestätigte Kleinanzeigen-Buchung braucht eine eindeutige Inseratnummer und den Inhaber.
create function public.match_classified_team_sale()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.platform='kleinanzeigen' and new.external_listing_id is not null and new.voided_at is null
    and public.team_role(new.workspace_id)='owner' then
    insert into public.team_sale_credits(workspace_id,publication_id,transaction_id,sale_id,inventory_id,quantity,sale_cents,commission_cents)
      select new.workspace_id,p.id,new.id::text,new.id,l.inventory_item_id,l.quantity,
        round(l.line_total*100),round(l.line_total*p.rate_bps/100)
      from public.team_publications p join public.sale_lines l on l.workspace_id=p.workspace_id and l.sale_id=new.id
      where p.workspace_id=new.workspace_id and p.marketplace='kleinanzeigen' and p.listing_id=new.external_listing_id
        and (select count(*) from public.team_publications where workspace_id=new.workspace_id
          and marketplace='kleinanzeigen' and listing_id=new.external_listing_id)=1
        and (select count(*) from public.sale_lines where workspace_id=new.workspace_id and sale_id=new.id)=1
        and not exists(select from public.team_sale_credits where publication_id=p.id and reversed_at is null)
      on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.match_classified_team_sale() from public,anon,authenticated;
create constraint trigger match_classified_team_sale after insert on public.sales deferrable initially deferred
  for each row when (new.platform='kleinanzeigen' and new.external_listing_id is not null and new.voided_at is null)
  execute function public.match_classified_team_sale();
