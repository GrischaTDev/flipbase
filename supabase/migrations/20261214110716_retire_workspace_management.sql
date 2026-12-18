-- Einzelkonto: alte Verwaltungs- und Tarifendpunkte entfernen, Team und Belegschutz erhalten.
-- workspaces, workspace_members und workspace_licenses behalten Daten und IDs unverändert.
-- Nur die Kontoerzeugung der Registrierung bleibt. Die bisherigen Konto-RPCs und
-- das direkte Löschen ganzer Konten werden nicht mehr von der Anwendung benötigt.
-- Benutzertexte der Fachfunktionen ändern sich ohne neue Objekt- oder Ausführungsrechte.

-- Vor der Umstellung auch abgelaufene und gesperrte Altfälle prüfen. Eine spätere
-- Verlängerung darf keine weiteren aktiven Konten freischalten. Nur Inhaber zählen.
-- Keine automatische Auswahl, Zusammenführung, Archivierung oder Löschung.
do $lock$
begin
  lock table public.workspaces, public.workspace_members in share row exclusive mode;
end;
$lock$;
do $account_check$
begin
  if exists (
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.role = 'owner' and w.archived_at is null
    group by m.user_id having count(distinct w.id) > 1
  ) then
    raise exception 'Mehrere aktive Konten mit demselben Inhaber. Zuordnungen vor der Umstellung klären.'
      using errcode = '23514';
  end if;
end;
$account_check$;

drop policy "Workspace loeschen" on public.workspaces;
revoke delete, insert, truncate on public.workspaces from authenticated;

create or replace function public.account_beta_status (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  select jsonb_build_object('eligible',public.account_subscription_checkout_eligible(p_actor,'standard'),
    'betaEligible',public.account_subscription_checkout_eligible(p_actor,'beta'),
    'betaEndsAt',public.account_beta_license(p_actor)->'endsAt',
    'capacity',public.account_beta_checkout_capacity(p_actor),'paid',coalesce(public.account_beta_has_access(booking),false),
    'seats',coalesce(booking.seats,0)+extras.seats,'cloudAccountBookings',extras.bookings,'used',public.account_beta_used(booking.id),
    'status',booking.subscription_status,'paidFrom',booking.paid_from,'paidUntil',booking.paid_until,
    'cancelsAt',booking.cancels_at,'hasCustomer',booking.customer_id is not null,
    'planKey',booking.plan_key,'includedSeats',coalesce((public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer,0),
    'addonSeats',coalesce(booking.addon_seats,greatest(0,booking.seats-1),0)+extras.seats,
    'includedUsed',counts.included_used,'addonUsed',counts.addon_used,
    'scheduledPlanKey',booking.scheduled_plan_key,
    'capacityBlocked',coalesce(counts.included_used > (public.account_subscription_plan(booking.plan_key)->>'includedSeats')::integer
      or counts.addon_used > coalesce(booking.addon_seats,greatest(0,booking.seats-1))+extras.seats,false),
    'pendingChangeKind',pending.kind,'pendingChangeId',pending.id,'pendingChangeStatus',pending.status)
  from (values(1)) x(n) left join public.cloud_beta_subscriptions booking on booking.account_id = p_actor
  cross join lateral public.account_subscription_slot_counts(booking.id) counts
  cross join lateral (select coalesce(sum(a.quantity),0)::integer as seats,
    coalesce(jsonb_agg(jsonb_build_object('quantity',a.quantity,'paidUntil',nullif(a.paid_until,'infinity'),'cancelsAt',a.cancels_at,'gift',exists(select 1 from public.customer_extras g where g.request_id=a.change_id))
      order by a.paid_until,a.change_id),'[]'::jsonb) as bookings from public.account_cloud_addons(booking) a) extras
  left join lateral (select c.id,c.status,c.details->>'kind' as kind from public.account_subscription_changes c where c.booking_id = booking.id
    and c.status in ('processing','pending_payment','scheduled') order by c.created_at desc limit 1) pending on true;
$function$;

create or replace function public.account_subscription_validate_change (
  p_booking     public.cloud_beta_subscriptions,
  p_target_plan text
)
  returns void
  language plpgsql
  stable
  set search_path to ''
  as $function$
declare target jsonb; counts record;
begin
  target := public.account_subscription_plan(p_target_plan);
  if target is null or p_target_plan = p_booking.plan_key or not public.account_beta_has_access(p_booking)
    or p_booking.subscription_status <> 'active' or p_booking.cancels_at is not null then
    raise exception 'Paketwechsel derzeit nicht verfügbar' using errcode = '55000';
  end if;
  if p_target_plan = 'beta' and not public.account_subscription_checkout_eligible(p_booking.account_id,'beta') then
    raise exception 'Kein buchbarer Beta-Zugang' using errcode = '42501';
  end if;
  if (target->>'rank')::integer < (public.account_subscription_plan(p_booking.plan_key)->>'rank')::integer then
    select * into counts from public.account_subscription_slot_counts(p_booking.id);
    if counts.included_used > (target->>'includedSeats')::integer then
      raise exception 'Reduziere zuerst Deine im Paket enthaltenen Cloud-Konten auf %.',target->>'includedSeats' using errcode = 'P0002';
    end if;
    if exists(select 1 from public.marketplace_cloud_ip_purchases purchase
      where purchase.requested_by = p_booking.account_id and purchase.state in ('submitting','ordered')
        and not exists(select 1 from public.marketplace_cloud_setups setup
          where (setup.workspace_id,setup.requested_by,setup.request_id) = (purchase.workspace_id,purchase.requested_by,purchase.request_id))) then
      raise exception 'Eine Cloud-Einrichtung läuft noch. Warte vor dem Paketwechsel auf den Abschluss.' using errcode = '55000';
    end if;
  end if;
end;
$function$;

create or replace function public.account_subscription_workspace_paid_until (
  p_workspace_id uuid
)
  returns timestamp with time zone
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  -- Die kostenlose Beta begrenzt weder das Kontopaket noch einen bezahlten Pilotvertrag.
  select max(paid.until) from (
    select least(booking.paid_until,booking.cancels_at) as until
    from public.cloud_beta_subscriptions booking join public.workspace_members member
      on member.user_id = booking.account_id and member.role = 'owner' and member.workspace_id = p_workspace_id
    left join public.workspace_licenses license on license.workspace_id = p_workspace_id
    where public.account_beta_has_access(booking)
      and (license.account_subscription_id is null
        or license.account_subscription_id = booking.id)
    union all
    select least(pilot.paid_until,pilot.cancels_at)
    from public.cloud_beta_subscriptions pilot
    where pilot.workspace_id = p_workspace_id and pilot.subscription_status in ('active','past_due')
      and pilot.paid_until > now() and (pilot.cancels_at is null or pilot.cancels_at > now())
  ) paid;
$function$;

create or replace function public.add_purchase_lines (
  p_workspace_id uuid,
  p_purchase_id  uuid,
  p_lines        jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_purchase public.purchases;
  v_line jsonb;
  v_line_id uuid;
  v_inserted_ids uuid[] := array[]::uuid[];
  v_catalog_product_id uuid;
  v_all_line_ids uuid[];
  v_total_expense_cents bigint;
  v_manual_cents bigint;
  v_requested_unit_total numeric := 0;
  v_requested_unit_max numeric := 0;
  v_existing_line_count integer := 0;
  v_existing_unit_total bigint := 0;
  v_existing_unit_max integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if p_purchase_id is null
    or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) = 0 then
    raise exception using errcode = '22023', message = 'Die Einkaufspositionen sind ungültig.';
  end if;

  if pg_catalog.jsonb_array_length(p_lines) > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  select
    coalesce(pg_catalog.max(candidate.quantity), 0),
    coalesce(pg_catalog.sum(candidate.quantity), 0)
  into v_requested_unit_max, v_requested_unit_total
  from (
    select case
      when pg_catalog.jsonb_typeof(element.value) = 'object'
        and pg_catalog.jsonb_typeof(element.value -> 'ordered_quantity') = 'number'
        and element.value ->> 'ordered_quantity' ~ '^[1-9][0-9]*$'
      then (element.value ->> 'ordered_quantity')::numeric
      else null
    end as quantity
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  ) as candidate;

  if v_requested_unit_max > v_max_purchase_units
    or v_requested_unit_total > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select * into v_purchase
  from public.purchases
  where id = p_purchase_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;
  if v_purchase.entry_status = 'finalized' then
    raise exception using errcode = '22023', message = 'Finalisierte Einkäufe können nicht erweitert werden.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_existing_line_count, v_existing_unit_total, v_existing_unit_max
  from public.purchase_lines as line
  where line.purchase_id = p_purchase_id
    and line.workspace_id = p_workspace_id;

  if v_existing_line_count + pg_catalog.jsonb_array_length(p_lines)
      > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_existing_unit_max > v_max_purchase_units
    or v_existing_unit_total + v_requested_unit_total > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  if exists (
    select 1 from public.purchase_lines
    where purchase_id = p_purchase_id and workspace_id = p_workspace_id
      and received_quantity > 0
  ) then
    raise exception using errcode = '22023', message = 'Nach dem ersten Wareneingang können keine Positionen ergänzt werden.';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if v_line ? 'is_package' and pg_catalog.jsonb_typeof(v_line -> 'is_package') is distinct from 'boolean' then
      raise exception using errcode = '22023', message = 'Das Paketkennzeichen muss ein Wahrheitswert sein.';
    end if;
    v_catalog_product_id := case
      when coalesce(pg_catalog.jsonb_typeof(v_line -> 'catalog_product_id'), 'null') = 'null'
        then null
      else (v_line ->> 'catalog_product_id')::uuid
    end;
    if (v_line ->> 'line_kind' = 'quantity' and v_catalog_product_id is null)
      or (v_line ->> 'line_kind' = 'individual' and v_catalog_product_id is not null)
      or (
        v_catalog_product_id is not null
        and not exists (
          select 1
          from public.catalog_products as product
          where product.workspace_id = p_workspace_id
            and product.id = v_catalog_product_id
        )
      ) then
      raise exception using errcode = '22023', message = 'Die Einkaufspositionen sind ungültig.';
    end if;

    insert into public.purchase_lines (
      position_kind,
      is_package,
      workspace_id, purchase_id, catalog_product_id, title_snapshot,
      ean_snapshot,
      line_kind, ordered_quantity, received_quantity, unit_purchase_price,
      line_total, allocated_additional_cost
    ) values (
      coalesce(v_line ->> 'position_kind', 'stock'),
      coalesce((v_line ->> 'is_package')::boolean, false),
      p_workspace_id,
      p_purchase_id,
      nullif(v_line ->> 'catalog_product_id', '')::uuid,
      btrim(v_line ->> 'title_snapshot'),
      nullif(btrim(v_line ->> 'ean_snapshot'), ''),
      v_line ->> 'line_kind',
      (v_line ->> 'ordered_quantity')::integer,
      0,
      (v_line ->> 'unit_purchase_price')::numeric,
      (v_line ->> 'line_total')::numeric,
      case when v_purchase.cost_allocation_mode = 'manual'
        then coalesce((v_line ->> 'allocated_additional_cost')::numeric, 0)
        else 0
      end
    ) returning id into v_line_id;
    v_inserted_ids := array_append(v_inserted_ids, v_line_id);
  end loop;

  select array_agg(line.id order by line.created_at, line.id)
  into v_all_line_ids
  from public.purchase_lines as line
  where line.purchase_id = p_purchase_id and line.workspace_id = p_workspace_id;
  select coalesce(round(sum(cost.amount) * 100), 0)::bigint
  into v_total_expense_cents
  from public.purchase_costs as cost
  where cost.purchase_id = p_purchase_id;

  if v_purchase.cost_allocation_mode = 'manual' then
    select coalesce(round(sum(line.allocated_additional_cost) * 100), 0)::bigint
    into v_manual_cents
    from public.purchase_lines as line
    where line.id = any(v_all_line_ids);
    if v_manual_cents <> v_total_expense_cents then
      raise exception using errcode = '22023', message = 'Die manuelle Kostenverteilung stimmt nicht mit den Zusatzkosten überein.';
    end if;
  else
    update public.purchase_lines
    set allocated_additional_cost = 0
    where id = any(v_all_line_ids);

    if v_total_expense_cents > 0 then
      with weights as (
        select
          line.id,
          ids.ordinality,
          case
            when v_purchase.cost_allocation_mode = 'value_weighted'
              and totals.value_total > 0 then line.line_total
            else line.ordered_quantity::numeric
          end as weight
        from unnest(v_all_line_ids) with ordinality as ids(id, ordinality)
        join public.purchase_lines as line on line.id = ids.id
        cross join (
          select sum(candidate.line_total) as value_total
          from public.purchase_lines as candidate
          where candidate.id = any(v_all_line_ids)
        ) as totals
      ), shares as (
        select weights.*,
          v_total_expense_cents::numeric * weight / nullif(sum(weight) over (), 0) as exact_cents
        from weights
      ), ranked as (
        select shares.*,
          floor(exact_cents)::bigint as floor_cents,
          row_number() over (order by exact_cents - floor(exact_cents) desc, ordinality) as remainder_rank,
          v_total_expense_cents - sum(floor(exact_cents)::bigint) over () as remainder_cents
        from shares
      )
      update public.purchase_lines as line
      set allocated_additional_cost = (
        ranked.floor_cents + case when ranked.remainder_rank <= ranked.remainder_cents then 1 else 0 end
      )::numeric / 100
      from ranked
      where line.id = ranked.id;
    end if;
  end if;

  return jsonb_build_object(
    'purchase_lines', coalesce((
      select jsonb_agg(to_jsonb(line) order by line.created_at, line.id)
      from public.purchase_lines as line
      where line.id = any(v_inserted_ids)
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.ai_connection_grant (
  p_authorization_id text,
  p_workspace_id     uuid,
  p_access_mode      text,
  p_connection_ids   uuid[] default '{}'::uuid[]
)
  returns uuid
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_client_id uuid; v_id uuid; g public.ai_connections;
begin
  if auth.role() <> 'authenticated' or auth.jwt() ? 'client_id' or auth.uid() is null
    or not public.can_access_workspace(p_workspace_id) or p_access_mode not in ('read','edit')
    or cardinality(p_connection_ids) > 50 then
    raise exception 'Diese KI-Verbindung kann nicht freigegeben werden.' using errcode='42501';
  end if;
  select client_id into v_client_id from auth.oauth_authorizations
    where authorization_id=p_authorization_id and status='pending' and expires_at>clock_timestamp() and (user_id is null or user_id=auth.uid());
  if not found then raise exception 'Die Anmeldung ist abgelaufen.' using errcode='22023'; end if;
  if p_access_mode='edit' and not exists(select 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=auth.uid() and role in ('owner','admin','member')) then
    raise exception 'Deine Rolle erlaubt keine Bearbeitung.' using errcode='42501';
  end if;
  if exists(select 1 from unnest(p_connection_ids) selected(id) where not exists(
    select 1 from public.marketplace_connections c where c.id=selected.id and c.workspace_id=p_workspace_id
    and c.marketplace='vinted' and public.marketplace_can_manage(p_workspace_id))) then
    raise exception 'Ein Vinted-Konto ist nicht zugänglich.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||v_client_id::text,0));
  select * into g from public.ai_connections where authorization_id=p_authorization_id;
  if found then
    if g.revoked_at is not null or g.user_id<>auth.uid() or g.workspace_id<>p_workspace_id or g.access_mode<>p_access_mode
      or (select coalesce(array_agg(connection_id order by connection_id),'{}'::uuid[]) from public.ai_connection_accounts where ai_connection_id=g.id)
        is distinct from (select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) from unnest(p_connection_ids) selected(id)) then
      raise exception 'Die Zustimmung wurde bereits mit einer anderen Freigabe verwendet.' using errcode='22023';
    end if;
    return g.id;
  end if;
  update public.ai_connections set revoked_at=clock_timestamp() where user_id=auth.uid() and client_id=v_client_id and revoked_at is null;
  update auth.oauth_authorizations set status='expired',expires_at=clock_timestamp()
    where user_id=auth.uid() and client_id=v_client_id and authorization_id<>p_authorization_id and status='approved';
  insert into public.ai_connections(user_id,client_id,workspace_id,access_mode,authorization_id)
    values(auth.uid(),v_client_id,p_workspace_id,p_access_mode,p_authorization_id) returning id into v_id;
  insert into public.ai_connection_accounts(ai_connection_id,connection_id) select v_id,id from unnest(p_connection_ids) selected(id) group by id;
  return v_id;
end $function$;

create or replace function public.ai_connection_update (
  p_id                      uuid,
  p_workspace_id            uuid,
  p_access_mode             text,
  p_connection_ids          uuid[],
  p_expected_access_mode    text,
  p_expected_connection_ids uuid[]
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare g public.ai_connections; current_accounts uuid[]; expected_accounts uuid[];
begin
  if auth.role()<>'authenticated' or auth.jwt() ? 'client_id' or auth.uid() is null
    or not public.can_access_workspace(p_workspace_id) then raise insufficient_privilege; end if;
  if p_access_mode is null or p_access_mode not in ('read','edit') or p_connection_ids is null
    or cardinality(p_connection_ids)>50 or p_expected_access_mode is null or p_expected_connection_ids is null then
    raise exception 'Die KI-Freigabe ist unvollständig.' using errcode='22023';
  end if;
  select * into g from public.ai_connections
    where id=p_id and user_id=auth.uid() and workspace_id=p_workspace_id and revoked_at is null for update;
  if not found then raise insufficient_privilege; end if;
  select coalesce(array_agg(connection_id order by connection_id),'{}'::uuid[]) into current_accounts
    from public.ai_connection_accounts where ai_connection_id=g.id;
  select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) into expected_accounts from unnest(p_expected_connection_ids) selected(id);
  if g.access_mode<>p_expected_access_mode or current_accounts is distinct from expected_accounts then
    raise exception 'Die Freigabe wurde inzwischen geändert. Lade die Verbindungen neu.' using errcode='40001';
  end if;
  if p_access_mode='edit' and not exists(select 1 from public.workspace_members
    where workspace_id=g.workspace_id and user_id=g.user_id and role in ('owner','admin','member')) then
    raise exception 'Deine Rolle erlaubt keine Bearbeitung.' using errcode='42501';
  end if;
  if exists(select 1 from unnest(p_connection_ids) selected(id) where not exists(
    select 1 from public.marketplace_connections c where c.id=selected.id and c.workspace_id=g.workspace_id
      and c.marketplace='vinted' and public.marketplace_can_manage(g.workspace_id))) then
    raise exception 'Ein Vinted-Konto ist nicht zugänglich.' using errcode='42501';
  end if;
  update public.ai_connections set access_mode=p_access_mode,
    accounts_changed_at=case when current_accounts is distinct from
      (select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) from unnest(p_connection_ids) selected(id))
      then clock_timestamp() else accounts_changed_at end where id=g.id;
  delete from public.ai_connection_accounts where ai_connection_id=g.id and not (connection_id=any(p_connection_ids));
  insert into public.ai_connection_accounts(ai_connection_id,connection_id)
    select g.id,id from unnest(p_connection_ids) selected(id) group by id on conflict(ai_connection_id,connection_id) do nothing;
end $function$;

create or replace function public.apply_subscription_team_selection()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_workspace uuid;
  v_removals jsonb := new.details->'teamRemovalIds';
begin
  if not exists(
    select 1 from public.account_subscription_credit_grants g
    join public.cloud_beta_subscriptions b on b.id=g.booking_id
    where b.subscription_id=new.details->>'subscriptionId'
      and g.period_start=(new.details->>'periodEnd')::timestamptz
      and g.stripe_invoice_id=new.invoice_id and g.booking_id=new.booking_id and g.kind='renewal'
      and g.plan_key=new.details->>'targetPlanKey'
      and (public.account_subscription_plan(g.plan_key)->>'rank')::integer
        < (public.account_subscription_plan(new.details->>'sourcePlanKey')->>'rank')::integer
  ) then return new; end if;
  -- Ein mehrdeutiger Altbestand darf nie zur Entfernung im falschen Team führen.
  select w.id into v_workspace from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=new.account_id and m.role='owner' and w.archived_at is null
      and not exists(select 1 from public.workspace_members other
        join public.workspaces account on account.id=other.workspace_id
        where other.user_id=new.account_id and other.role='owner'
          and account.archived_at is null and account.id<>w.id)
    for update of w;
  if not found then return new; end if;

  -- Nur den Kontozugang entfernen. Auth-Konto, persönliche Daten, Belege und
  -- Plattformrollen bleiben erhalten. Ausgeschiedene Personen werden nicht ersetzt.
  delete from public.workspace_members m
    where m.workspace_id=v_workspace and m.role in ('member','admin')
      and v_removals ? ('member:'||m.id);
  update public.team_invitations i set revoked_at=now()
    where i.workspace_id=v_workspace and i.role in ('member','admin')
      and i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
      and v_removals ? ('invitation:'||i.id);
  return new;
end;
$function$;

create or replace function public.book_bank_transaction (
  p_workspace_id   uuid,
  p_transaction_id uuid,
  p_booked_at      timestamp with time zone,
  p_store_order_id uuid                     default null::uuid
)
  returns public.bank_transactions
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_transaction public.bank_transactions;
  v_order_id uuid;
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  select * into v_transaction
  from public.bank_transactions
  where id = p_transaction_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    raise no_data_found using message = 'Die Banktransaktion wurde nicht gefunden.';
  end if;

  if p_store_order_id is not null then
    update public.store_orders
    set payment_status = 'paid', status = 'confirmed'
    where id = p_store_order_id
      and workspace_id = p_workspace_id
    returning id into v_order_id;

    if v_order_id is null then
      raise no_data_found using message = 'Die zugehörige Shop-Bestellung wurde nicht gefunden.';
    end if;
  end if;

  update public.bank_transactions
  set status = 'booked', booked_at = p_booked_at
  where id = p_transaction_id
    and workspace_id = p_workspace_id
  returning * into v_transaction;

  return v_transaction;
end;
$function$;

create or replace function public.build_purchase_costing_plan (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_purchase public.purchases;
  v_line_tax_shares bigint[];
  v_unit_tax_shares bigint[];
  v_global_tax_shares bigint[];
  v_tax_additional_cents bigint := 0;
  v_tax_unknown boolean := false;
  v_line public.purchase_lines;
  v_cost record;
  v_line_ids uuid[];
  v_line_weights numeric[];
  v_line_goods_shares bigint[];
  v_discount_shares bigint[];
  v_line_additional_shares bigint[];
  v_line_total_shares bigint[];
  v_cost_shares bigint[];
  v_cost_weights numeric[];
  v_unit_goods_shares bigint[];
  v_unit_additional_shares bigint[];
  v_unit_total_shares bigint[];
  v_global_unit_goods_shares bigint[];
  v_global_unit_total_shares bigint[];
  v_goods_cents bigint := 0;
  v_additional_cents bigint := 0;
  v_discount_cents bigint := 0;
  v_total_cents bigint := 0;
  v_allocated_cents bigint := 0;
  v_line_count integer := 0;
  v_total_units bigint := 0;
  v_max_line_units integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
  v_target_position integer := 0;
  v_global_unit_position integer := 0;
  v_lines jsonb := '[]'::jsonb;
begin
  if p_workspace_id is null or p_purchase_id is null then
    raise exception using
      errcode = '22023',
      message = 'Konto und Einkauf sind für die Kostenberechnung erforderlich.';
  end if;

  select purchase.*
  into v_purchase
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_purchase.content_status = 'unknown' and not exists(
    select 1 from public.purchase_lines where purchase_id=p_purchase_id group by purchase_id having bool_and(position_kind='free')
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der Inhalt muss vor dem Abschluss vollständig erfasst sein.';
  end if;

  v_discount_cents := (coalesce(v_purchase.discount_amount, 0) * 100)::bigint;
  if v_purchase.purchase_price is not null
    and v_discount_cents > (v_purchase.purchase_price * 100)::bigint then
    raise exception using
      errcode = '22023',
      message = 'Der Rabatt darf den Warenbetrag nicht übersteigen.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_line_count, v_total_units, v_max_line_units
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_line_count = 0 then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ohne Positionen kann nicht finalisiert werden.';
  end if;

  if v_line_count > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_max_line_units > v_max_purchase_units
    or v_total_units > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  select
    pg_catalog.array_agg(line.id order by line.created_at, line.id),
    pg_catalog.array_agg(line.ordered_quantity::numeric order by line.created_at, line.id)
  into v_line_ids, v_line_weights
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_purchase.purchase_price is not null and (
    v_purchase.purchase_price::text in ('NaN', 'Infinity', '-Infinity')
    or v_purchase.purchase_price < 0
    or v_purchase.purchase_price <> pg_catalog.round(v_purchase.purchase_price, 2)
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der Warenbetrag ist ungültig.';
  end if;

  if exists (
    select 1
    from public.purchase_costs as cost
    where cost.workspace_id = p_workspace_id
      and cost.purchase_id = p_purchase_id
      and (
        cost.amount::text in ('NaN', 'Infinity', '-Infinity')
        or cost.amount < 0
        or pg_catalog.scale(cost.amount) > 2
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'Zusatzkosten müssen als nichtnegative ganze Cent erfasst sein.';
  end if;

  if exists (
    select 1
    from public.purchase_costs as cost
    where cost.workspace_id = p_workspace_id
      and cost.purchase_id = p_purchase_id
      and cost.allocation_method = 'direct'
      and not (cost.target_purchase_line_id = any(v_line_ids))
  ) then
    raise exception using
      errcode = '22023',
      message = 'Direkte Zusatzkosten müssen eine Position desselben Einkaufs referenzieren.';
  end if;

  select coalesce(pg_catalog.sum((cost.amount * 100)::bigint), 0)
  into v_additional_cents
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id;

  v_line_goods_shares := pg_catalog.array_fill(0::bigint, array[v_line_count]);
  v_line_additional_shares := pg_catalog.array_fill(0::bigint, array[v_line_count]);

  if coalesce(v_purchase.pricing_mode, case when v_purchase.type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
    if exists (
      select 1
      from public.purchase_lines as line
      where line.workspace_id = p_workspace_id
        and line.purchase_id = p_purchase_id
        and (
          line.price_mode <> 'unpriced_mystery'
          or line.unit_purchase_price is not null
          or line.line_total is not null
        )
    ) then
      raise exception using
        errcode = '22023',
        message = 'Mystery-Einkaufspositionen müssen vollständig unbepreist sein.';
    end if;

    if v_purchase.purchase_price is null then
      raise exception using
        errcode = '22023',
        message = 'Mystery-Einkäufe benötigen einen ausdrücklich erfassten Warenbetrag.';
    end if;

    v_goods_cents := (v_purchase.purchase_price * 100)::bigint - v_discount_cents;
    v_total_cents := v_goods_cents + v_additional_cents;
    v_global_unit_goods_shares := public.allocate_integer_cents(
      v_goods_cents,
      pg_catalog.array_fill(1::numeric, array[v_total_units::integer])
    );
    v_global_unit_total_shares := public.allocate_integer_cents(
      v_total_cents,
      pg_catalog.array_fill(1::numeric, array[v_total_units::integer])
    );

    -- Mystery-Kosten bilden eine einzige stabile Einheitenfolge. Würden
    -- Warenwert und jede Zusatzkostenzeile separat gerundet, könnten einzelne
    -- Einheiten trotz gleicher Ausgangslage um mehrere Cent auseinanderliegen.
    for v_line_position in 1..v_line_count loop
      select line.*
      into v_line
      from public.purchase_lines as line
      where line.workspace_id = p_workspace_id
        and line.id = v_line_ids[v_line_position];

      for v_item_position in 1..v_line.ordered_quantity loop
        v_global_unit_position := v_global_unit_position + 1;
        v_line_goods_shares[v_line_position] :=
          v_line_goods_shares[v_line_position]
          + v_global_unit_goods_shares[v_global_unit_position];
        v_line_additional_shares[v_line_position] :=
          v_line_additional_shares[v_line_position]
          + v_global_unit_total_shares[v_global_unit_position]
          - v_global_unit_goods_shares[v_global_unit_position];
      end loop;
    end loop;
  else
    if public.purchase_has_open_prices(p_workspace_id, p_purchase_id) then
      raise exception using
        errcode = '22023',
        message = 'Offene Einkaufspreise müssen vor dem Abschluss ergänzt werden.';
    end if;

    select pg_catalog.sum((line.line_total * 100)::bigint)
    into v_goods_cents
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.purchase_id = p_purchase_id;

    if v_purchase.purchase_price is not null
      and (v_purchase.purchase_price * 100)::bigint <> v_goods_cents then
      raise exception using
        errcode = '22023',
        message = 'Der vorhandene Warenbetrag widerspricht der Summe der Einkaufspositionen.';
    end if;

    select pg_catalog.array_agg(
      (line.line_total * 100)::bigint order by line.created_at, line.id
    )
    into v_line_goods_shares
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.purchase_id = p_purchase_id;

    v_discount_shares := public.allocate_integer_cents(v_discount_cents, v_line_goods_shares);
    for v_line_position in 1..v_line_count loop
      v_line_goods_shares[v_line_position] :=
        v_line_goods_shares[v_line_position] - v_discount_shares[v_line_position];
    end loop;
    v_goods_cents := v_goods_cents - v_discount_cents;

    for v_cost in
      select cost.*
      from public.purchase_costs as cost
      where cost.workspace_id = p_workspace_id
        and cost.purchase_id = p_purchase_id
      order by cost.created_at, cost.id
    loop
      if v_cost.allocation_method = 'direct' then
        v_cost_shares := pg_catalog.array_fill(0::bigint, array[v_line_count]);
        v_target_position := pg_catalog.array_position(
          v_line_ids,
          v_cost.target_purchase_line_id
        );
        v_cost_shares[v_target_position] := (v_cost.amount * 100)::bigint;
      elsif v_cost.allocation_method = 'quantity' then
        v_cost_shares := public.allocate_integer_cents(
          (v_cost.amount * 100)::bigint,
          v_line_weights
        );
      else
        select pg_catalog.array_agg(
          line.line_total order by line.created_at, line.id
        )
        into v_cost_weights
        from public.purchase_lines as line
        where line.workspace_id = p_workspace_id
          and line.purchase_id = p_purchase_id;
        v_cost_shares := public.allocate_integer_cents(
          (v_cost.amount * 100)::bigint,
          v_cost_weights
        );
      end if;

      for v_line_position in 1..v_line_count loop
        v_line_additional_shares[v_line_position] :=
          v_line_additional_shares[v_line_position] + v_cost_shares[v_line_position];
      end loop;
    end loop;
  end if;

  v_total_cents := v_goods_cents + v_additional_cents;
  v_line_total_shares := pg_catalog.array_fill(0::bigint, array[v_line_count]);

  for v_line_position in 1..v_line_count loop
    v_line_total_shares[v_line_position] :=
      v_line_goods_shares[v_line_position]
      + v_line_additional_shares[v_line_position];
  end loop;

  select pg_catalog.sum(share.value)
  into v_allocated_cents
  from pg_catalog.unnest(v_line_total_shares) as share(value);

  if v_allocated_cents <> v_total_cents then
    raise exception using
      errcode = 'P0001',
      message = 'Die Kostenverteilung stimmt nicht mit den Einkaufsgesamtkosten überein.';
  end if;

  -- Unbekannte Belegzuordnung bleibt unbekannt; keine automatische Altklassifizierung.
  select coalesce(pg_catalog.bool_or(cost.tax_treatment is null), false),
    coalesce(pg_catalog.sum(case when cost.tax_treatment = 'purchase_price'
      then (cost.amount * 100)::bigint else 0 end), 0)
  into v_tax_unknown, v_tax_additional_cents
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id and cost.purchase_id = p_purchase_id;
  v_line_tax_shares := v_line_goods_shares;
  if coalesce(v_purchase.pricing_mode, case when v_purchase.type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
    v_global_tax_shares := public.allocate_integer_cents(v_goods_cents + v_tax_additional_cents,
      pg_catalog.array_fill(1::numeric, array[v_total_units::integer]));
  else
    for v_cost in select cost.* from public.purchase_costs as cost
      where cost.workspace_id = p_workspace_id and cost.purchase_id = p_purchase_id
        and cost.tax_treatment = 'purchase_price'
      order by cost.created_at, cost.id
    loop
      if v_cost.allocation_method = 'direct' then
        v_cost_shares := pg_catalog.array_fill(0::bigint, array[v_line_count]);
        v_cost_shares[pg_catalog.array_position(v_line_ids, v_cost.target_purchase_line_id)] := (v_cost.amount * 100)::bigint;
      elsif v_cost.allocation_method = 'quantity' then
        v_cost_shares := public.allocate_integer_cents((v_cost.amount * 100)::bigint, v_line_weights);
      else
        select pg_catalog.array_agg(line.line_total order by line.created_at, line.id)
        into v_cost_weights from public.purchase_lines as line
        where line.workspace_id = p_workspace_id and line.purchase_id = p_purchase_id;
        v_cost_shares := public.allocate_integer_cents((v_cost.amount * 100)::bigint, v_cost_weights);
      end if;
      for v_line_position in 1..v_line_count loop
        v_line_tax_shares[v_line_position] := v_line_tax_shares[v_line_position] + v_cost_shares[v_line_position];
      end loop;
    end loop;
  end if;

  v_global_unit_position := 0;
  for v_line_position in 1..v_line_count loop
    select line.*
    into v_line
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.id = v_line_ids[v_line_position];

    if coalesce(v_purchase.pricing_mode, case when v_purchase.type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
      v_unit_total_shares := pg_catalog.array_fill(
        0::bigint,
        array[v_line.ordered_quantity]
      );
      for v_item_position in 1..v_line.ordered_quantity loop
        v_global_unit_position := v_global_unit_position + 1;
        v_unit_total_shares[v_item_position] :=
          v_global_unit_total_shares[v_global_unit_position];
      end loop;
    else
      v_unit_goods_shares := public.allocate_integer_cents(
        v_line_goods_shares[v_line_position],
        pg_catalog.array_fill(1::numeric, array[v_line.ordered_quantity])
      );
      v_unit_additional_shares := public.allocate_integer_cents(
        v_line_additional_shares[v_line_position],
        pg_catalog.array_fill(1::numeric, array[v_line.ordered_quantity])
      );
      v_unit_total_shares := pg_catalog.array_fill(
        0::bigint,
        array[v_line.ordered_quantity]
      );
      for v_item_position in 1..v_line.ordered_quantity loop
        v_unit_total_shares[v_item_position] :=
          v_unit_goods_shares[v_item_position]
          + v_unit_additional_shares[v_item_position];
      end loop;
    end if;

    if v_tax_unknown then
      v_unit_tax_shares := null;
    elsif v_global_tax_shares is not null then
      v_unit_tax_shares := v_global_tax_shares[(v_global_unit_position - v_line.ordered_quantity + 1):v_global_unit_position];
    else
      -- Dieselben Waren-/Zusatzkostenanteile wie beim betrieblichen Wareneinsatz:
      -- Zusammenrunden würde einzelne steuerliche Stückkosten verschieben.
      v_unit_tax_shares := public.allocate_integer_cents(
        v_line_tax_shares[v_line_position] - v_line_goods_shares[v_line_position],
        pg_catalog.array_fill(1::numeric, array[v_line.ordered_quantity]));
      for v_item_position in 1..v_line.ordered_quantity loop
        v_unit_tax_shares[v_item_position] := v_unit_goods_shares[v_item_position] + v_unit_tax_shares[v_item_position];
      end loop;
    end if;

    v_lines := v_lines || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'lineId', v_line.id,
        'goodsCents', v_line_goods_shares[v_line_position],
        'additionalCents', v_line_additional_shares[v_line_position],
        'totalCents', v_line_total_shares[v_line_position],
        'unitTotalCents', pg_catalog.to_jsonb(v_unit_total_shares),
        'unitTaxPurchaseCents', pg_catalog.to_jsonb(v_unit_tax_shares)
      )
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'goodsCents', v_goods_cents,
    'additionalCents', v_additional_cents,
    'totalCents', v_total_cents,
    'allocatedCents', v_allocated_cents,
    'lines', v_lines
  );
end;
$function$;

create or replace function public.bundle_shipping_orders (
  p_workspace_id        uuid,
  p_order_ids           uuid[],
  p_order_number        text,
  p_order_date          date,
  p_platform            text,
  p_item_title          text,
  p_item_sku            text,
  p_item_condition      text,
  p_sale_price          numeric,
  p_customer            jsonb,
  p_carrier             text,
  p_package_type        text,
  p_bundled_item_titles text[],
  p_notes               text
)
  returns public.shipping_orders
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_snapshot jsonb;
  v_bundled_order public.shipping_orders;
  v_found_count integer;
  v_non_null_sale_count integer;
  v_distinct_sale_count integer;
  v_sale_id uuid;
  v_sale_ids uuid[];
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if coalesce(cardinality(p_order_ids), 0) < 2
    or cardinality(p_order_ids) <> (select count(distinct id) from unnest(p_order_ids) as id) then
    raise exception using errcode = '22023', message = 'Ein Sammelpaket braucht mindestens zwei unterschiedliche Sendungen.';
  end if;

  with source_orders as (
    select *
    from public.shipping_orders
    where workspace_id = p_workspace_id
      and id = any(p_order_ids)
    for update
  )
  select
    count(*),
    coalesce(jsonb_agg(to_jsonb(source_orders)), '[]'::jsonb),
    count(sale_id),
    count(distinct sale_id),
    array_agg(sale_id)
  into v_found_count, v_snapshot, v_non_null_sale_count, v_distinct_sale_count, v_sale_ids
  from source_orders;

  if v_found_count <> cardinality(p_order_ids) then
    raise no_data_found using message = 'Mindestens eine Sendung wurde nicht gefunden.';
  end if;

  if v_non_null_sale_count <> v_found_count or v_distinct_sale_count <> 1 then
    v_sale_id := null;
  else
    v_sale_id := v_sale_ids[1];
  end if;

  insert into public.shipping_orders (
    workspace_id,
    sale_id,
    order_number,
    order_date,
    platform,
    item_title,
    item_sku,
    item_condition,
    sale_price,
    customer,
    carrier,
    package_type,
    status,
    notes,
    is_bundled,
    bundled_order_ids,
    bundled_item_titles,
    bundled_orders_snapshot
  )
  values (
    p_workspace_id,
    v_sale_id,
    p_order_number,
    p_order_date,
    p_platform,
    p_item_title,
    p_item_sku,
    p_item_condition,
    p_sale_price,
    p_customer,
    p_carrier,
    p_package_type,
    'ready_to_pack',
    p_notes,
    true,
    p_order_ids::text[],
    p_bundled_item_titles,
    v_snapshot
  )
  returning * into v_bundled_order;

  delete from public.shipping_orders
  where workspace_id = p_workspace_id
    and id = any(p_order_ids);

  return v_bundled_order;
end;
$function$;

create or replace function public.capture_purchase_package_contents (
  p_workspace_id     uuid,
  p_purchase_line_id uuid,
  p_items            jsonb,
  p_request_id       uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_purchase public.purchases;
  v_line public.purchase_lines;
  v_previous public.purchase_package_capture_requests;
  v_item jsonb;
  v_inventory public.inventory_items;
  v_items jsonb := '[]'::jsonb;
  v_response jsonb;
  v_purchase_id uuid;
  v_archived_at timestamptz;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if v_actor_id is null or p_workspace_id is null or not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if p_purchase_line_id is null or p_request_id is null
    or pg_catalog.jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Paketposition, Request-ID und Inhaltsliste sind erforderlich.';
  end if;
  if pg_catalog.jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Bitte zwischen einem und 100 Artikeln erfassen.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'package:' || p_workspace_id::text || ':' || p_request_id::text, 0));
  select * into v_previous from public.purchase_package_capture_requests
    where workspace_id = p_workspace_id and request_id = p_request_id;
  if found then
    if v_previous.purchase_line_id is distinct from p_purchase_line_id or v_previous.request_items is distinct from p_items then
      raise exception using errcode = '22023', message = 'Die Request-ID wurde bereits für eine andere Paketerfassung verwendet.';
    end if;
    return v_previous.response;
  end if;
  select archived_at into v_archived_at from public.workspaces where id = p_workspace_id for share;
  if v_archived_at is not null then
    raise exception using errcode = '55000', message = 'Das Konto ist archiviert.';
  end if;
  select purchase_id into v_purchase_id from public.purchase_lines
    where workspace_id = p_workspace_id and id = p_purchase_line_id;
  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diese Paketposition.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_purchase_id::text, 0));
  select * into v_purchase from public.purchases
    where workspace_id = p_workspace_id and id = v_purchase_id for update;
  select * into v_line from public.purchase_lines
    where workspace_id = p_workspace_id and id = p_purchase_line_id for update;
  if v_line.id is null or not v_line.is_package or v_line.purchase_id is distinct from v_purchase.id then
    raise exception using errcode = '22023', message = 'Die Position ist kein Paket dieses Einkaufs.';
  end if;
  if v_purchase.shipment_status <> 'arrived' or v_purchase.arrived_at is null
    or v_purchase.receiving_status = 'archived' then
    raise exception using errcode = '22023', message = 'Vor der Paketerfassung muss die Ankunft bestätigt sein.';
  end if;
  if public.purchase_has_open_prices(p_workspace_id, v_purchase.id) then
    raise exception using
      errcode = '22023',
      message = 'Offene Einkaufspreise müssen vor der Bestandsübernahme ergänzt werden.';
  end if;
  for v_item in select value from pg_catalog.jsonb_array_elements(p_items) loop
    if pg_catalog.jsonb_typeof(v_item) is distinct from 'object'
      or v_item - array['title','condition','brand','model','description','expected_value']::text[] <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(v_item -> 'title') is distinct from 'string'
      or nullif(pg_catalog.btrim(v_item ->> 'title'), '') is null
      or pg_catalog.length(v_item ->> 'title') > 300
      or pg_catalog.jsonb_typeof(v_item -> 'condition') is distinct from 'string'
      or v_item ->> 'condition' not in ('new','like_new','very_good','used','heavily_used','defective')
      or coalesce(pg_catalog.jsonb_typeof(v_item -> 'brand'),'null') not in ('null','string')
      or coalesce(pg_catalog.jsonb_typeof(v_item -> 'model'),'null') not in ('null','string')
      or coalesce(pg_catalog.jsonb_typeof(v_item -> 'description'),'null') not in ('null','string')
      or pg_catalog.length(v_item ->> 'description') > 5000
      or coalesce(pg_catalog.jsonb_typeof(v_item -> 'expected_value'),'null') not in ('null','number') then
      raise exception using errcode = '22023', message = 'Die Artikeldaten des Paketinhalts sind ungültig.';
    end if;
    if v_item ->> 'expected_value' is not null and (
      (v_item ->> 'expected_value')::numeric < 0
      or (v_item ->> 'expected_value')::numeric >= 'Infinity'::numeric
      or (v_item ->> 'expected_value')::numeric <> pg_catalog.round((v_item ->> 'expected_value')::numeric,2)
    ) then
      raise exception using errcode = '22023', message = 'Der erwartete Verkaufswert muss nichtnegativ und centgenau sein.';
    end if;
    insert into public.inventory_items (
      workspace_id, purchase_id, source_package_line_id, title, condition, brand, model, description,
      status, allocated_purchase_cost, tax_purchase_cost, expected_value, is_public_store
    ) values (
      p_workspace_id, v_purchase.id, v_line.id, pg_catalog.btrim(v_item ->> 'title'), v_item ->> 'condition',
      nullif(pg_catalog.btrim(v_item ->> 'brand'), ''), nullif(pg_catalog.btrim(v_item ->> 'model'), ''),
      nullif(pg_catalog.btrim(v_item ->> 'description'), ''),
      case when v_purchase.entry_status = 'finalized' then 'ready' else 'received' end,
      null, null, (v_item ->> 'expected_value')::numeric, false
    ) returning * into v_inventory;
    v_items := v_items || pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(v_inventory));
  end loop;
  update public.purchase_lines set received_quantity = 1, updated_at = statement_timestamp()
    where workspace_id = p_workspace_id and id = v_line.id returning * into v_line;
  v_response := pg_catalog.jsonb_build_object('inventory_items',v_items,'purchase_line',pg_catalog.to_jsonb(v_line));
  insert into public.business_events(workspace_id,entity_type,entity_id,event_type,actor_id,changes)
    values (p_workspace_id,'purchase',v_purchase.id,'purchase_package_contents_captured',v_actor_id,
      pg_catalog.jsonb_build_object('source_package_line_id',v_line.id,'request_id',p_request_id,'inventory_items',v_items));
  insert into public.purchase_package_capture_requests(workspace_id,purchase_line_id,request_id,request_items,response)
    values (p_workspace_id,v_line.id,p_request_id,p_items,v_response);
  return v_response;
end;
$function$;

create or replace function public.check_store_order_item_workspace_integrity()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_workspace_mismatch boolean := false;
begin
  if tg_table_name = 'store_order_items' then
    select exists (
      select 1
      from public.store_orders as store_order
      where store_order.id = new.store_order_id
        and (
          new.inventory_item_id is not null
          and not exists (
            select 1
            from public.inventory_items as inventory_item
            where inventory_item.id = new.inventory_item_id
              and inventory_item.workspace_id = store_order.workspace_id
          )
          or new.catalog_product_id is not null
          and not exists (
            select 1
            from public.catalog_products as catalog_product
            where catalog_product.id = new.catalog_product_id
              and catalog_product.workspace_id = store_order.workspace_id
          )
        )
    ) into v_workspace_mismatch;
  elsif tg_table_name = 'store_orders'
    and new.workspace_id is distinct from old.workspace_id then
    select exists (
      select 1
      from public.store_order_items as store_item
      where store_item.store_order_id = new.id
        and (
          store_item.inventory_item_id is not null
          and not exists (
            select 1
            from public.inventory_items as inventory_item
            where inventory_item.id = store_item.inventory_item_id
              and inventory_item.workspace_id = new.workspace_id
          )
          or store_item.catalog_product_id is not null
          and not exists (
            select 1
            from public.catalog_products as catalog_product
            where catalog_product.id = store_item.catalog_product_id
              and catalog_product.workspace_id = new.workspace_id
          )
        )
    ) into v_workspace_mismatch;
  elsif tg_table_name = 'inventory_items'
    and new.workspace_id is distinct from old.workspace_id then
    select exists (
      select 1
      from public.store_order_items as store_item
      join public.store_orders as store_order on store_order.id = store_item.store_order_id
      where store_item.inventory_item_id = new.id
        and store_order.workspace_id <> new.workspace_id
    ) into v_workspace_mismatch;
  elsif tg_table_name = 'catalog_products'
    and new.workspace_id is distinct from old.workspace_id then
    select exists (
      select 1
      from public.store_order_items as store_item
      join public.store_orders as store_order on store_order.id = store_item.store_order_id
      where store_item.catalog_product_id = new.id
        and store_order.workspace_id <> new.workspace_id
    ) into v_workspace_mismatch;
  end if;

  if v_workspace_mismatch then
    raise foreign_key_violation using
      message = 'Die Bestellposition gehört nicht zu diesem Konto.',
      constraint = 'store_order_items_workspace_integrity';
  end if;

  return new;
end;
$function$;

create or replace function public.cloud_beta_release_expired()
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare setup public.marketplace_cloud_setups;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  for setup in select c.* from public.marketplace_cloud_setups c
    where c.cloud_subscription_id is not null and c.state not in ('cancelled','cleanup_pending')
      and (exists(select 1 from public.account_subscription_changes a
        join public.cloud_beta_subscriptions parent on parent.id = a.booking_id
        where a.id = c.addon_change_id and (
          a.details->>'subscriptionId' is distinct from parent.subscription_id
          or a.addon_status in ('canceled','unpaid','incomplete_expired')
          or (a.addon_status='gift' and a.addon_paid_until<=now())
          or (a.addon_paid_until <= now() and a.addon_reconciled_at >= a.addon_paid_until
            and a.addon_status in ('past_due','paused'))))
      or exists(select 1 from public.cloud_beta_subscriptions s where s.id = c.cloud_subscription_id
        and (case when s.account_id is null then not public.cloud_beta_is_paid(c.workspace_id)
          else not public.account_beta_has_access(s) or not public.account_beta_owns_workspace(s.account_id,c.workspace_id)
            or not public.workspace_access_is_valid(c.workspace_id) end)
        and (s.subscription_status in ('canceled','unpaid','incomplete_expired')
          -- Ein noch nicht abgeglichener Monatswechsel darf keine IP freigeben.
          or s.reconciled_at >= least(s.paid_until,s.cancels_at)
          or exists(select 1 from public.workspace_licenses blocked
            left join public.beta_applications application on application.id = blocked.beta_application_id
            where blocked.workspace_id = c.workspace_id
              and (blocked.status in ('pending','suspended') or application.revoked_at is not null))
          or (s.account_id is not null and not public.account_beta_owns_workspace(s.account_id,c.workspace_id))))
    ) for update of c skip locked
  loop
    update public.marketplace_browser_sessions set state = 'stopping',stop_reason = 'requested'
      where workspace_id = setup.workspace_id and connection_id = setup.connection_id and state = 'active';
    update public.marketplace_cloud_setups set state = 'cleanup_pending',updated_at = clock_timestamp() where id = setup.id;
  end loop;
end;
$function$;

create or replace function public.correct_purchase_costing_with_inventory (
  p_workspace_id   uuid,
  p_purchase_id    uuid,
  p_reason         text,
  p_purchase_price numeric,
  p_lines          jsonb,
  p_costs          jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_purchase public.purchases;
  v_existing_line public.purchase_lines;
  v_line public.purchase_lines;
  v_existing_cost public.purchase_costs;
  v_lot public.stock_lots;
  v_allocation public.sale_line_lot_allocations;
  v_cohort record;
  v_input_line jsonb;
  v_input_cost jsonb;
  v_costing_plan jsonb;
  v_line_plan jsonb;
  v_existing_line_ids uuid[] := array[]::uuid[];
  v_input_line_ids uuid[] := array[]::uuid[];
  v_input_cost_ids uuid[] := array[]::uuid[];
  v_item_ids uuid[];
  v_lot_ids uuid[];
  v_sale_line_ids uuid[];
  v_unit_shares bigint[];
  v_tax_unit_costs numeric[];
  v_lot_unit_shares bigint[];
  v_line_id uuid;
  v_cost_id uuid;
  v_catalog_product_id uuid;
  v_target_line_id uuid;
  v_goods_cents bigint;
  v_total_cents bigint;
  v_allocated_cents bigint;
  v_lot_total_cents bigint;
  v_allocation_cost_cents bigint;
  v_active_allocation_cost_cents bigint;
  v_unit_offset integer;
  v_active_unit_offset integer;
  v_restocked_quantity integer;
  v_active_quantity integer;
  v_existing_count integer;
  v_stock_lot_id uuid;
  v_before_purchase jsonb;
  v_after_purchase jsonb;
  v_before_lines jsonb;
  v_after_lines jsonb;
  v_before_costs jsonb;
  v_after_costs jsonb;
  v_before_items jsonb;
  v_after_items jsonb;
  v_before_lots jsonb;
  v_after_lots jsonb;
  v_before_sale_lines jsonb;
  v_after_sale_lines jsonb;
  v_before_allocations jsonb;
  v_after_allocations jsonb;
  v_before_cogs numeric(18,2) := 0;
  v_after_cogs numeric(18,2) := 0;
  v_event_id uuid;
  v_changed_at timestamptz := pg_catalog.clock_timestamp();
  v_requested_unit_total numeric := 0;
  v_requested_unit_max numeric := 0;
  v_persisted_line_count integer := 0;
  v_persisted_unit_total bigint := 0;
  v_persisted_unit_max integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
  v_sale_history_state text;
begin
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor_id is null
    or p_workspace_id is null
    or p_purchase_id is null
    or not exists (
      select 1
      from public.workspace_members as member
      where member.workspace_id = p_workspace_id
        and member.user_id = v_actor_id
    ) then
    raise exception using
      errcode = '42501',
      message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if nullif(pg_catalog.btrim(p_reason), '') is null then
    raise exception using
      errcode = '22023',
      message = 'Ein verständlicher Grund der Korrektur ist erforderlich.';
  end if;

  if pg_catalog.length(pg_catalog.btrim(p_reason)) > 1000 then
    raise exception using
      errcode = '22023',
      message = 'Der Grund der Korrektur ist zu lang.';
  end if;

  if p_lines is null
    or pg_catalog.jsonb_typeof(p_lines) <> 'array'
    or pg_catalog.jsonb_array_length(p_lines) = 0 then
    raise exception using
      errcode = '22023',
      message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
  end if;

  if pg_catalog.jsonb_array_length(p_lines) > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  select
    coalesce(pg_catalog.max(candidate.quantity), 0),
    coalesce(pg_catalog.sum(candidate.quantity), 0)
  into v_requested_unit_max, v_requested_unit_total
  from (
    select case
      when pg_catalog.jsonb_typeof(element.value) = 'object'
        and pg_catalog.jsonb_typeof(element.value -> 'ordered_quantity') = 'number'
        and element.value ->> 'ordered_quantity' ~ '^[1-9][0-9]*$'
      then (element.value ->> 'ordered_quantity')::numeric
      else null
    end as quantity
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  ) as candidate;

  if v_requested_unit_max > v_max_purchase_units
    or v_requested_unit_total > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  if p_costs is null
    or pg_catalog.jsonb_typeof(p_costs) <> 'array' then
    raise exception using
      errcode = '22023',
      message = 'Die Ersatz-Zusatzkosten sind ungültig.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select purchase.*
  into v_purchase
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_purchase.entry_status <> 'finalized' then
    raise exception using
      errcode = '22023',
      message = 'Nur ein finalisierter Einkauf kann korrigiert werden.';
  end if;

  v_sale_history_state := public.get_purchase_sale_history_state(
    p_workspace_id,
    p_purchase_id
  );
  if v_sale_history_state = 'review_required' then
    raise exception using
      errcode = '22023',
      message = 'Der Verkaufsstatus ist unvollständig. Bitte Verkaufsdaten prüfen und nachpflegen.';
  elsif v_sale_history_state = 'none' then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ohne Verkauf muss wieder geöffnet werden.';
  elsif v_sale_history_state <> 'recorded' then
    raise exception using
      errcode = '22023',
      message = 'Der Verkaufsverlauf konnte nicht sicher geprüft werden.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_persisted_line_count, v_persisted_unit_total, v_persisted_unit_max
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_persisted_line_count > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_persisted_unit_max > v_max_purchase_units
    or v_persisted_unit_total > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  if coalesce(v_purchase.pricing_mode, case when v_purchase.type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
    if p_purchase_price is null
      or p_purchase_price = 'NaN'::numeric
      or p_purchase_price < 0
      or pg_catalog.scale(p_purchase_price) > 2 then
      raise exception using
        errcode = '22023',
        message = 'Der korrigierte Mystery-Kaufpreis ist ungültig.';
    end if;
  elsif p_purchase_price is not null then
    raise exception using
      errcode = '22023',
      message = 'Normale Einkäufe leiten den Kaufpreis ausschließlich aus den Positionen ab.';
  end if;

  perform line.id
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id
  order by line.created_at, line.id
  for update;

  perform cost.id
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id
  order by cost.created_at, cost.id
  for update;

  perform item.id
  from public.inventory_items as item
  left join public.purchase_lines as linked_line
    on linked_line.id = coalesce(item.purchase_line_id, item.source_package_line_id)
  where item.workspace_id = p_workspace_id
    and (
      item.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by item.created_at, item.id
  for update of item;

  perform lot.id
  from public.stock_lots as lot
  left join public.purchase_lines as linked_line
    on linked_line.id = lot.purchase_line_id
  where lot.workspace_id = p_workspace_id
    and (
      lot.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by lot.received_at, lot.id
  for update of lot;

  perform allocation.id
  from public.sale_line_lot_allocations as allocation
  join public.stock_lots as lot
    on lot.workspace_id = allocation.workspace_id
    and lot.id = allocation.stock_lot_id
  left join public.purchase_lines as linked_line
    on linked_line.id = lot.purchase_line_id
  where allocation.workspace_id = p_workspace_id
    and (
      lot.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by allocation.created_at, allocation.id
  for update of allocation;

  select pg_catalog.array_agg(affected.sale_line_id order by affected.sale_line_id)
  into v_sale_line_ids
  from (
    select sale_line.id as sale_line_id
    from public.sale_lines as sale_line
    join public.inventory_items as item
      on item.workspace_id = sale_line.workspace_id
      and item.id = sale_line.inventory_item_id
    left join public.purchase_lines as linked_line
      on linked_line.id = coalesce(item.purchase_line_id, item.source_package_line_id)
    where sale_line.workspace_id = p_workspace_id
      and (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
    union
    select allocation.sale_line_id
    from public.sale_line_lot_allocations as allocation
    join public.stock_lots as lot
      on lot.workspace_id = allocation.workspace_id
      and lot.id = allocation.stock_lot_id
    left join public.purchase_lines as linked_line
      on linked_line.id = lot.purchase_line_id
    where allocation.workspace_id = p_workspace_id
      and (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
    union
    select sale_line.id from public.sale_lines as sale_line
    where sale_line.workspace_id=p_workspace_id and sale_line.purchase_id=p_purchase_id
      and sale_line.position_kind='free'
  ) as affected;

  if coalesce(pg_catalog.cardinality(v_sale_line_ids), 0) = 0 then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ohne Verkauf muss wieder geöffnet werden.';
  end if;

  perform sale_line.id
  from public.sale_lines as sale_line
  where sale_line.workspace_id = p_workspace_id
    and sale_line.id = any(v_sale_line_ids)
  order by sale_line.created_at, sale_line.id
  for update;

  perform sale.id
  from public.sales as sale
  join public.sale_lines as sale_line
    on sale_line.workspace_id = sale.workspace_id
    and sale_line.sale_id = sale.id
  where sale.workspace_id = p_workspace_id
    and sale_line.id = any(v_sale_line_ids)
  order by sale.created_at, sale.id
  for update of sale;

  if exists (
    select 1
    from public.sale_line_lot_allocations as allocation
    join public.sale_lines as sale_line
      on sale_line.workspace_id = allocation.workspace_id
      and sale_line.id = allocation.sale_line_id
    join public.sales as sale
      on sale.workspace_id = sale_line.workspace_id
      and sale.id = sale_line.sale_id
    join public.stock_lots as lot
      on lot.workspace_id = allocation.workspace_id
      and lot.id = allocation.stock_lot_id
    where allocation.workspace_id = p_workspace_id
      and lot.purchase_id = p_purchase_id
      and allocation.consumption_sequence is null
    group by allocation.stock_lot_id, sale.created_at, allocation.created_at
    having pg_catalog.count(*) > 1
  ) then
    raise exception using
      errcode = '22023',
      message = 'Die historische Losentnahmereihenfolge ist nicht eindeutig. Bitte vor der Korrektur manuell prüfen.';
  end if;

  if exists (
    select 1
    from public.inventory_items as item
    left join public.purchase_lines as linked_line
      on linked_line.id = coalesce(item.purchase_line_id, item.source_package_line_id)
    where (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and (
        item.workspace_id <> p_workspace_id
        or item.purchase_id is distinct from p_purchase_id
        or (item.purchase_line_id is null and item.source_package_line_id is null)
        or linked_line.id is null
        or linked_line.workspace_id <> p_workspace_id
        or linked_line.purchase_id <> p_purchase_id
        or linked_line.line_kind <> 'individual'
      )
  ) or exists (
    select 1
    from public.stock_lots as lot
    left join public.purchase_lines as linked_line
      on linked_line.id = lot.purchase_line_id
    where (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and (
        lot.workspace_id <> p_workspace_id
        or lot.purchase_id <> p_purchase_id
        or linked_line.id is null
        or linked_line.workspace_id <> p_workspace_id
        or linked_line.purchase_id <> p_purchase_id
        or linked_line.line_kind <> 'quantity'
        or lot.catalog_product_id <> linked_line.catalog_product_id
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der vorhandene Bestand ist nicht konsistent mit den Einkaufspositionen.';
  end if;

  select coalesce(pg_catalog.array_agg(line.id order by line.created_at, line.id), array[]::uuid[])
  into v_existing_line_ids
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  v_before_purchase := pg_catalog.jsonb_build_object(
    'purchase_price', v_purchase.purchase_price,
    'total_purchase_cost', v_purchase.total_purchase_cost,
    'entry_status', v_purchase.entry_status,
    'finalized_at', v_purchase.finalized_at,
    'finalized_by', v_purchase.finalized_by
  );

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', line.id,
    'title_snapshot', line.title_snapshot,
    'line_kind', line.line_kind,
    'ordered_quantity', line.ordered_quantity,
    'price_mode', line.price_mode,
    'unit_purchase_price', line.unit_purchase_price,
    'line_total', line.line_total,
    'condition_snapshot', line.condition_snapshot,
    'estimated_market_value', line.estimated_market_value,
    'allocated_additional_cost', line.allocated_additional_cost,
    'allocated_total_cost', line.allocated_total_cost
  ) order by line.created_at, line.id), '[]'::jsonb)
  into v_before_lines
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', cost.id,
    'type', cost.type,
    'amount', cost.amount,
    'tax_treatment', cost.tax_treatment,
    'description', cost.description,
    'allocation_method', cost.allocation_method,
    'target_purchase_line_id', cost.target_purchase_line_id
  ) order by cost.created_at, cost.id), '[]'::jsonb)
  into v_before_costs
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', item.id,
    'purchase_line_id', item.purchase_line_id,
    'status', item.status,
    'tax_purchase_cost', item.tax_purchase_cost,
    'allocated_purchase_cost', item.allocated_purchase_cost
  ) order by item.created_at, item.id), '[]'::jsonb)
  into v_before_items
  from public.inventory_items as item
  where item.workspace_id = p_workspace_id
    and item.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', lot.id,
    'purchase_line_id', lot.purchase_line_id,
    'received_quantity', lot.received_quantity,
    'remaining_quantity', lot.remaining_quantity,
    'unit_tax_purchase_cost', lot.unit_tax_purchase_cost,
    'remaining_tax_unit_costs', lot.remaining_tax_unit_costs,
    'remaining_unit_costs', lot.remaining_unit_costs,
    'unit_cost', lot.unit_cost
  ) order by lot.received_at, lot.id), '[]'::jsonb)
  into v_before_lots
  from public.stock_lots as lot
  where lot.workspace_id = p_workspace_id
    and lot.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', sale_line.id,
    'sale_id', sale_line.sale_id,
    'cost_of_goods_sold', sale_line.cost_of_goods_sold
  ) order by sale_line.created_at, sale_line.id), '[]'::jsonb),
    case when pg_catalog.count(*) filter (where sale_line.cost_of_goods_sold is null) > 0 then null else coalesce(pg_catalog.sum(sale_line.cost_of_goods_sold), 0) end
  into v_before_sale_lines, v_before_cogs
  from public.sale_lines as sale_line
  where sale_line.workspace_id = p_workspace_id
    and sale_line.id = any(v_sale_line_ids);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', allocation.id,
    'sale_line_id', allocation.sale_line_id,
    'stock_lot_id', allocation.stock_lot_id,
    'quantity', allocation.quantity,
    'unit_cost', allocation.unit_cost,
    'allocated_cost', allocation.allocated_cost,
    'tax_purchase_cost', allocation.tax_purchase_cost,
    'tax_cost_allocations', allocation.tax_cost_allocations,
    'active_tax_unit_costs', allocation.active_tax_unit_costs,
    'active_unit_costs', allocation.active_unit_costs,
    'active_allocated_cost', allocation.active_allocated_cost,
    'consumption_sequence', allocation.consumption_sequence
  ) order by allocation.created_at, allocation.id), '[]'::jsonb)
  into v_before_allocations
  from public.sale_line_lot_allocations as allocation
  join public.stock_lots as lot
    on lot.workspace_id = allocation.workspace_id
    and lot.id = allocation.stock_lot_id
  where allocation.workspace_id = p_workspace_id
    and lot.purchase_id = p_purchase_id;

  for v_input_line in
    select element.value
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  loop
    if v_input_line ? 'is_package' and pg_catalog.jsonb_typeof(v_input_line -> 'is_package') is distinct from 'boolean' then
      raise exception using errcode = '22023', message = 'Das Paketkennzeichen muss ein Wahrheitswert sein.';
    end if;
    if pg_catalog.jsonb_typeof(v_input_line) <> 'object'
      or not (v_input_line ?& array[
        'id', 'catalog_product_id', 'title_snapshot', 'line_kind',
        'ordered_quantity', 'price_mode', 'unit_purchase_price', 'line_total',
        'condition_snapshot', 'estimated_market_value'
      ])
      or v_input_line - 'is_package' - array[
        'id', 'catalog_product_id', 'title_snapshot', 'position_kind', 'line_kind',
        'ordered_quantity', 'price_mode', 'unit_purchase_price', 'line_total',
        'condition_snapshot', 'estimated_market_value'
      ]::text[] <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(v_input_line -> 'id') <> 'string'
      or (v_input_line ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(v_input_line -> 'title_snapshot') <> 'string'
      or nullif(pg_catalog.btrim(v_input_line ->> 'title_snapshot'), '') is null
      or pg_catalog.jsonb_typeof(v_input_line -> 'line_kind') <> 'string'
      or v_input_line ->> 'line_kind' not in ('quantity', 'individual')
      or pg_catalog.jsonb_typeof(v_input_line -> 'ordered_quantity') <> 'number'
      or (v_input_line ->> 'ordered_quantity') !~ '^[1-9][0-9]*$'
      or pg_catalog.jsonb_typeof(v_input_line -> 'price_mode') <> 'string'
      or v_input_line ->> 'price_mode' not in ('priced', 'unpriced_mystery')
      or pg_catalog.jsonb_typeof(v_input_line -> 'catalog_product_id') not in ('null', 'string')
      or (
        pg_catalog.jsonb_typeof(v_input_line -> 'catalog_product_id') = 'string'
        and (v_input_line ->> 'catalog_product_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      or pg_catalog.jsonb_typeof(v_input_line -> 'condition_snapshot') not in ('null', 'string')
      or (
        pg_catalog.jsonb_typeof(v_input_line -> 'condition_snapshot') = 'string'
        and v_input_line ->> 'condition_snapshot' not in (
          'new', 'like_new', 'very_good', 'used', 'heavily_used', 'defective'
        )
      )
      or pg_catalog.jsonb_typeof(v_input_line -> 'estimated_market_value') not in ('null', 'number')
      or (
        pg_catalog.jsonb_typeof(v_input_line -> 'estimated_market_value') = 'number'
        and (
          (v_input_line ->> 'estimated_market_value')::numeric < 0
          or pg_catalog.scale((v_input_line ->> 'estimated_market_value')::numeric) > 2
        )
      ) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
    end if;

    v_line_id := (v_input_line ->> 'id')::uuid;
    if v_line_id = any(v_input_line_ids) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
    end if;
    v_input_line_ids := pg_catalog.array_append(v_input_line_ids, v_line_id);

    v_catalog_product_id := case
      when pg_catalog.jsonb_typeof(v_input_line -> 'catalog_product_id') = 'null'
        then null
      else (v_input_line ->> 'catalog_product_id')::uuid
    end;

    if (v_input_line ->> 'line_kind' = 'quantity' and v_catalog_product_id is null)
      or (v_input_line ->> 'line_kind' = 'individual' and v_catalog_product_id is not null)
      or (
        v_catalog_product_id is not null
        and not exists (
          select 1
          from public.catalog_products as product
          where product.workspace_id = p_workspace_id
            and product.id = v_catalog_product_id
        )
      ) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
    end if;

    if coalesce(v_purchase.pricing_mode, case when v_purchase.type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
      if v_input_line ->> 'price_mode' <> 'unpriced_mystery'
        or pg_catalog.jsonb_typeof(v_input_line -> 'unit_purchase_price') <> 'null'
        or pg_catalog.jsonb_typeof(v_input_line -> 'line_total') <> 'null' then
        raise exception using
          errcode = '22023',
          message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
      end if;
    elsif v_input_line ->> 'price_mode' <> 'priced'
      or pg_catalog.jsonb_typeof(v_input_line -> 'unit_purchase_price') <> 'number'
      or pg_catalog.jsonb_typeof(v_input_line -> 'line_total') <> 'number'
      or (v_input_line ->> 'unit_purchase_price')::numeric < 0
      or (v_input_line ->> 'line_total')::numeric < 0
      or pg_catalog.scale((v_input_line ->> 'unit_purchase_price')::numeric) > 16
      or pg_catalog.scale((v_input_line ->> 'line_total')::numeric) > 2
      or (v_input_line ->> 'line_total')::numeric <>
        pg_catalog.round(
          (v_input_line ->> 'ordered_quantity')::integer
          * (v_input_line ->> 'unit_purchase_price')::numeric,
          2
        ) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
    end if;

    select line.*
    into v_existing_line
    from public.purchase_lines as line
    where line.id = v_line_id
    for update;

    if found then
      if v_existing_line.workspace_id <> p_workspace_id
        or v_existing_line.purchase_id <> p_purchase_id
        or v_existing_line.line_kind <> v_input_line ->> 'line_kind'
        or v_existing_line.ordered_quantity <> (v_input_line ->> 'ordered_quantity')::integer
        or v_existing_line.catalog_product_id is distinct from v_catalog_product_id then
        raise exception using
          errcode = '22023',
          message = 'Die Ersatz-Einkaufspositionen sind ungültig.';
      end if;

      update public.purchase_lines
      set is_package = coalesce((v_input_line ->> 'is_package')::boolean, is_package),
          title_snapshot = pg_catalog.btrim(v_input_line ->> 'title_snapshot'),
          ean_snapshot = case
            when v_input_line ? 'ean_snapshot'
              then nullif(pg_catalog.btrim(v_input_line ->> 'ean_snapshot'), '')
            else ean_snapshot
          end,
          price_mode = v_input_line ->> 'price_mode',
          unit_purchase_price = case
            when pg_catalog.jsonb_typeof(v_input_line -> 'unit_purchase_price') = 'null'
              then null
            else (v_input_line ->> 'unit_purchase_price')::numeric
          end,
          line_total = case
            when pg_catalog.jsonb_typeof(v_input_line -> 'line_total') = 'null'
              then null
            else (v_input_line ->> 'line_total')::numeric
          end,
          condition_snapshot = case
            when pg_catalog.jsonb_typeof(v_input_line -> 'condition_snapshot') = 'null'
              then null
            else v_input_line ->> 'condition_snapshot'
          end,
          estimated_market_value = case
            when pg_catalog.jsonb_typeof(v_input_line -> 'estimated_market_value') = 'null'
              then null
            else (v_input_line ->> 'estimated_market_value')::numeric
          end,
          updated_at = v_changed_at
      where workspace_id = p_workspace_id
        and id = v_line_id;
    else
      insert into public.purchase_lines (
        position_kind,
      is_package,
        id,
        workspace_id,
        purchase_id,
        catalog_product_id,
        title_snapshot,
        ean_snapshot,
        line_kind,
        ordered_quantity,
        received_quantity,
        unit_purchase_price,
        line_total,
        price_mode,
        condition_snapshot,
        estimated_market_value,
        allocated_additional_cost,
        allocated_total_cost,
        created_at,
        updated_at
      ) values (
        coalesce(v_input_line ->> 'position_kind', 'stock'),
      coalesce((v_input_line ->> 'is_package')::boolean, false),
        v_line_id,
        p_workspace_id,
        p_purchase_id,
        v_catalog_product_id,
        pg_catalog.btrim(v_input_line ->> 'title_snapshot'),
        nullif(pg_catalog.btrim(v_input_line ->> 'ean_snapshot'), ''),
        v_input_line ->> 'line_kind',
        (v_input_line ->> 'ordered_quantity')::integer,
        0,
        case
          when pg_catalog.jsonb_typeof(v_input_line -> 'unit_purchase_price') = 'null'
            then null
          else (v_input_line ->> 'unit_purchase_price')::numeric
        end,
        case
          when pg_catalog.jsonb_typeof(v_input_line -> 'line_total') = 'null'
            then null
          else (v_input_line ->> 'line_total')::numeric
        end,
        v_input_line ->> 'price_mode',
        case
          when pg_catalog.jsonb_typeof(v_input_line -> 'condition_snapshot') = 'null'
            then null
          else v_input_line ->> 'condition_snapshot'
        end,
        case
          when pg_catalog.jsonb_typeof(v_input_line -> 'estimated_market_value') = 'null'
            then null
          else (v_input_line ->> 'estimated_market_value')::numeric
        end,
        0,
        0,
        v_changed_at,
        v_changed_at
      );
    end if;
  end loop;

  if exists (
    select 1
    from pg_catalog.unnest(v_existing_line_ids) as existing_line(id)
    where not (existing_line.id = any(v_input_line_ids))
  ) then
    raise exception using
      errcode = '22023',
      message = 'Bestehende Einkaufspositionen dürfen bei einer Korrektur nicht entfernt werden.';
  end if;

  for v_input_cost in
    select element.value
    from pg_catalog.jsonb_array_elements(p_costs) as element(value)
  loop
    if pg_catalog.jsonb_typeof(v_input_cost) <> 'object'
      or not (v_input_cost ?& array[
        'id', 'type', 'amount', 'description', 'allocation_method',
        'target_purchase_line_id'
      ])
      or v_input_cost - 'tax_treatment' - array[
        'id', 'type', 'amount', 'description', 'allocation_method',
        'target_purchase_line_id'
      ]::text[] <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(v_input_cost -> 'id') <> 'string'
      or (v_input_cost ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(v_input_cost -> 'type') <> 'string'
      or nullif(pg_catalog.btrim(v_input_cost ->> 'type'), '') is null
      or pg_catalog.jsonb_typeof(v_input_cost -> 'amount') <> 'number'
      or (v_input_cost ->> 'amount')::numeric < 0
      or pg_catalog.scale((v_input_cost ->> 'amount')::numeric) > 2
      or pg_catalog.jsonb_typeof(v_input_cost -> 'description') not in ('null', 'string')
      or pg_catalog.jsonb_typeof(v_input_cost -> 'allocation_method') <> 'string'
      or v_input_cost ->> 'allocation_method' not in ('value_weighted', 'quantity', 'direct')
      or pg_catalog.jsonb_typeof(v_input_cost -> 'target_purchase_line_id') not in ('null', 'string')
      or (
        pg_catalog.jsonb_typeof(v_input_cost -> 'target_purchase_line_id') = 'string'
        and (v_input_cost ->> 'target_purchase_line_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Zusatzkosten sind ungültig.';
    end if;

    v_cost_id := (v_input_cost ->> 'id')::uuid;
    if v_cost_id = any(v_input_cost_ids) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Zusatzkosten sind ungültig.';
    end if;
    v_input_cost_ids := pg_catalog.array_append(v_input_cost_ids, v_cost_id);

    v_target_line_id := case
      when pg_catalog.jsonb_typeof(v_input_cost -> 'target_purchase_line_id') = 'null'
        then null
      else (v_input_cost ->> 'target_purchase_line_id')::uuid
    end;

    if (
        v_input_cost ->> 'allocation_method' = 'direct'
        and (
          v_target_line_id is null
          or not (v_target_line_id = any(v_input_line_ids))
        )
      ) or (
        v_input_cost ->> 'allocation_method' <> 'direct'
        and v_target_line_id is not null
      ) then
      raise exception using
        errcode = '22023',
        message = 'Die Ersatz-Zusatzkosten sind ungültig.';
    end if;

    select cost.*
    into v_existing_cost
    from public.purchase_costs as cost
    where cost.id = v_cost_id
    for update;

    if found then
      if v_existing_cost.workspace_id <> p_workspace_id
        or v_existing_cost.purchase_id <> p_purchase_id then
        raise exception using
          errcode = '22023',
          message = 'Die Ersatz-Zusatzkosten sind ungültig.';
      end if;

      update public.purchase_costs
      set type = pg_catalog.btrim(v_input_cost ->> 'type'),
          amount = (v_input_cost ->> 'amount')::numeric,
          description = case
            when pg_catalog.jsonb_typeof(v_input_cost -> 'description') = 'null'
              then null
            else nullif(pg_catalog.btrim(v_input_cost ->> 'description'), '')
          end,
          allocation_method = v_input_cost ->> 'allocation_method',
          target_purchase_line_id = v_target_line_id,
          tax_treatment = v_input_cost ->> 'tax_treatment'
      where workspace_id = p_workspace_id
        and id = v_cost_id;
    else
      insert into public.purchase_costs (
        id,
        workspace_id,
        purchase_id,
        type,
        amount,
        description,
        allocation_method,
        target_purchase_line_id,
        tax_treatment,
        created_at
      ) values (
        v_cost_id,
        p_workspace_id,
        p_purchase_id,
        pg_catalog.btrim(v_input_cost ->> 'type'),
        (v_input_cost ->> 'amount')::numeric,
        case
          when pg_catalog.jsonb_typeof(v_input_cost -> 'description') = 'null'
            then null
          else nullif(pg_catalog.btrim(v_input_cost ->> 'description'), '')
        end,
        v_input_cost ->> 'allocation_method',
        v_target_line_id,
        v_input_cost ->> 'tax_treatment',
        v_changed_at
      );
    end if;
  end loop;

  delete from public.purchase_costs
  where workspace_id = p_workspace_id
    and purchase_id = p_purchase_id
    and not (id = any(v_input_cost_ids));

  update public.purchases
  set purchase_price = case
        when coalesce(v_purchase.pricing_mode, case when v_purchase.type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then p_purchase_price
        else null
      end
  where workspace_id = p_workspace_id
    and id = p_purchase_id;

  v_costing_plan := public.build_purchase_costing_plan(
    p_workspace_id,
    p_purchase_id
  );
  v_goods_cents := (v_costing_plan ->> 'goodsCents')::bigint;
  v_total_cents := (v_costing_plan ->> 'totalCents')::bigint;
  v_allocated_cents := (v_costing_plan ->> 'allocatedCents')::bigint;

  for v_line_position in 1..pg_catalog.jsonb_array_length(v_costing_plan -> 'lines') loop
    v_line_plan := v_costing_plan -> 'lines' -> (v_line_position - 1);
    v_line_id := (v_line_plan ->> 'lineId')::uuid;

    select line.*
    into v_line
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.id = v_line_id;

    select pg_catalog.array_agg(unit_share.value::bigint order by unit_share.ordinality)
    into v_unit_shares
    from pg_catalog.jsonb_array_elements_text(v_line_plan -> 'unitTotalCents')
      with ordinality as unit_share(value, ordinality);
    select pg_catalog.array_agg(pg_catalog.round(unit_share.value::numeric / 100, 2) order by unit_share.ordinality)
    into v_tax_unit_costs
    from pg_catalog.jsonb_array_elements_text(nullif(v_line_plan -> 'unitTaxPurchaseCents', 'null'::jsonb))
      with ordinality as unit_share(value, ordinality);

    if v_line.is_package or v_line.position_kind = 'free' then
      -- Der bezahlte Paketpreis bleibt an der Position, ohne verkäuflichen Platzhalter.
      null;
    elsif v_line.line_kind = 'individual' then
      select pg_catalog.array_agg(item.id order by item.created_at, item.id)
      into v_item_ids
      from public.inventory_items as item
      where item.workspace_id = p_workspace_id
        and item.purchase_id = p_purchase_id
        and item.purchase_line_id = v_line.id;

      v_existing_count := coalesce(pg_catalog.cardinality(v_item_ids), 0);
      if v_line.id = any(v_existing_line_ids)
        and v_existing_count <> v_line.ordered_quantity then
        raise exception using
          errcode = '22023',
          message = 'Bestehende Einzelartikel passen nicht vollständig zur korrigierten Position.';
      end if;

      if not (v_line.id = any(v_existing_line_ids)) and v_existing_count <> 0 then
        raise exception using
          errcode = '22023',
          message = 'Neue Einkaufspositionen dürfen keinen fremden Bestand übernehmen.';
      end if;

      for v_item_position in 1..v_line.ordered_quantity loop
        if v_item_position <= v_existing_count then
          update public.inventory_items
          set allocated_purchase_cost = v_unit_shares[v_item_position]::numeric / 100,
              tax_purchase_cost = v_tax_unit_costs[v_item_position],
              ean = coalesce(v_line.ean_snapshot, ean),
              updated_at = v_changed_at
          where workspace_id = p_workspace_id
            and id = v_item_ids[v_item_position];
        else
          insert into public.inventory_items (
            workspace_id,
            purchase_id,
            purchase_line_id,
            title,
            ean,
            condition,
            status,
            allocated_purchase_cost,
            tax_purchase_cost,
            expected_value,
            created_at,
            updated_at
          ) values (
            p_workspace_id,
            p_purchase_id,
            v_line.id,
            v_line.title_snapshot,
            v_line.ean_snapshot,
            case
              when v_line.condition_snapshot in (
                'new', 'like_new', 'very_good', 'used', 'heavily_used', 'defective'
              ) then v_line.condition_snapshot
              else 'used'
            end,
            'ready',
            v_unit_shares[v_item_position]::numeric / 100,
            v_tax_unit_costs[v_item_position],
            v_line.estimated_market_value,
            v_changed_at,
            v_changed_at
          );
        end if;
      end loop;
    else
      select pg_catalog.array_agg(lot.id order by lot.received_at, lot.id)
      into v_lot_ids
      from public.stock_lots as lot
      where lot.workspace_id = p_workspace_id
        and lot.purchase_id = p_purchase_id
        and lot.purchase_line_id = v_line.id;

      v_existing_count := coalesce(pg_catalog.cardinality(v_lot_ids), 0);
      if v_line.id = any(v_existing_line_ids) then
        if (
          select coalesce(pg_catalog.sum(lot.received_quantity), 0)::integer
          from public.stock_lots as lot
          where lot.workspace_id = p_workspace_id
            and lot.purchase_id = p_purchase_id
            and lot.purchase_line_id = v_line.id
        ) <> v_line.ordered_quantity then
          raise exception using
            errcode = '22023',
            message = 'Bestehende Bestandslose passen nicht vollständig zur korrigierten Position.';
        end if;

        v_unit_offset := 0;
        for v_lot in
          select lot.*
          from public.stock_lots as lot
          where lot.workspace_id = p_workspace_id
            and lot.purchase_id = p_purchase_id
            and lot.purchase_line_id = v_line.id
          order by lot.received_at, lot.id
          for update
        loop
          select
            pg_catalog.array_agg(v_unit_shares[unit_position] order by unit_position),
            pg_catalog.sum(v_unit_shares[unit_position])
          into v_lot_unit_shares, v_lot_total_cents
          from pg_catalog.generate_series(
            v_unit_offset + 1,
            v_unit_offset + v_lot.received_quantity
          ) as unit_position;
          v_unit_offset := v_unit_offset + v_lot.received_quantity;

          update public.stock_lots
          set unit_cost = (
            v_lot_total_cents::numeric
            / v_lot.received_quantity
            / 100
          )
          where workspace_id = p_workspace_id
            and id = v_lot.id;

          if (
            select pg_catalog.round(lot.unit_cost * lot.received_quantity, 2)
            from public.stock_lots as lot
            where lot.workspace_id = p_workspace_id
              and lot.id = v_lot.id
          ) <> v_lot_total_cents::numeric / 100 then
            raise exception using
              errcode = '22023',
              message = 'Die korrigierten Loskosten lassen sich nicht centgenau speichern.';
          end if;

          -- Historische COGS bleiben als vollständiger Snapshot erhalten. Für
          -- die aktive Kostenfolge zählen dagegen nur Einheiten, die nicht
          -- tatsächlich wieder in den Bestand gelangt sind. Eine vollständige
          -- Wiedereinlagerung verbraucht deshalb keinen Rundungscent dauerhaft.
          v_active_unit_offset := 0;
          for v_allocation in
            select allocation.*
            from public.sale_line_lot_allocations as allocation
            join public.sale_lines as allocated_sale_line
              on allocated_sale_line.workspace_id = allocation.workspace_id
              and allocated_sale_line.id = allocation.sale_line_id
            join public.sales as allocated_sale
              on allocated_sale.workspace_id = allocated_sale_line.workspace_id
              and allocated_sale.id = allocated_sale_line.sale_id
            where allocation.workspace_id = p_workspace_id
              and allocation.stock_lot_id = v_lot.id
            order by
              case when allocation.consumption_sequence is null then 0 else 1 end,
              case when allocation.consumption_sequence is null then allocated_sale.created_at end,
              case when allocation.consumption_sequence is null then allocation.created_at end,
              allocation.consumption_sequence
            for update of allocation
          loop
            if v_allocation.quantity > v_lot.received_quantity then
              raise exception using
                errcode = '22023',
                message = 'Eine historische Loszuordnung überschreitet die ursprüngliche Losmenge.';
            end if;

            select coalesce(pg_catalog.sum(
              case
                when movement.direction = 'in' and movement.reason = 'return'
                  then movement.quantity
                when movement.direction = 'out' and movement.reason = 'damage'
                  then -movement.quantity
                else 0
              end
            ), 0)::integer
            into v_restocked_quantity
            from public.stock_movements as movement
            where movement.workspace_id = v_allocation.workspace_id
              and movement.stock_lot_id = v_allocation.stock_lot_id
              and movement.sale_line_id = v_allocation.sale_line_id;

            if v_restocked_quantity < 0
              or v_restocked_quantity > v_allocation.quantity then
              raise exception using
                errcode = '22023',
                message = 'Die historische Retourenmenge des Lagerloses ist nicht konsistent.';
            end if;

            v_active_quantity := v_allocation.quantity - v_restocked_quantity;

            if v_active_unit_offset + v_active_quantity > v_lot.received_quantity then
              raise exception using
                errcode = '22023',
                message = 'Die aktive Losentnahmemenge überschreitet die ursprüngliche Losmenge.';
            end if;

            select pg_catalog.sum(
              v_lot_unit_shares[
                ((v_active_unit_offset + unit_position - 1) % v_lot.received_quantity) + 1
              ]
            )
            into v_allocation_cost_cents
            from pg_catalog.generate_series(1, v_allocation.quantity) as unit_position;

            if v_active_quantity = 0 then
              v_active_allocation_cost_cents := 0;
            else
              select pg_catalog.sum(
                v_lot_unit_shares[v_active_unit_offset + unit_position]
              )
              into v_active_allocation_cost_cents
              from pg_catalog.generate_series(1, v_active_quantity) as unit_position;
            end if;

            update public.sale_line_lot_allocations
            set unit_cost = (
                  v_allocation_cost_cents::numeric
                  / quantity
                  / 100
                ),
                allocated_cost = v_allocation_cost_cents::numeric / 100,
                active_allocated_cost = v_active_allocation_cost_cents::numeric / 100,
                active_tax_unit_costs = v_tax_unit_costs[(v_unit_offset - v_lot.received_quantity + v_active_unit_offset + 1):(v_unit_offset - v_lot.received_quantity + v_active_unit_offset + v_active_quantity)],
                active_unit_costs = (select coalesce(pg_catalog.array_agg(pg_catalog.round(value::numeric / 100, 2) order by ordinality), array[]::numeric[])
                  from pg_catalog.unnest(v_lot_unit_shares[(v_active_unit_offset + 1):(v_active_unit_offset + v_active_quantity)]) with ordinality as unit(value, ordinality))
            where workspace_id = p_workspace_id
              and id = v_allocation.id;

            v_active_unit_offset := v_active_unit_offset + v_active_quantity;
          end loop;

          update public.stock_lots
          set unit_tax_purchase_cost = (select pg_catalog.avg(value) from pg_catalog.unnest(v_tax_unit_costs[(v_unit_offset - v_lot.received_quantity + 1):v_unit_offset]) as value),
              remaining_tax_unit_costs = v_tax_unit_costs[(v_unit_offset - v_lot.remaining_quantity + 1):v_unit_offset],
              remaining_unit_costs = (select coalesce(pg_catalog.array_agg(pg_catalog.round(value::numeric / 100, 2) order by ordinality), array[]::numeric[])
                from pg_catalog.unnest(v_unit_shares[(v_unit_offset - v_lot.remaining_quantity + 1):v_unit_offset]) with ordinality as unit(value, ordinality))
          where workspace_id = p_workspace_id and id = v_lot.id;

          if v_active_unit_offset + v_lot.remaining_quantity <> v_lot.received_quantity then
            raise exception using
              errcode = '22023',
              message = 'Aktive Losentnahmen und aktueller Bestand sind nicht konsistent.';
          end if;
        end loop;
      else
        if v_existing_count <> 0 then
          raise exception using
            errcode = '22023',
            message = 'Neue Einkaufspositionen dürfen keinen fremden Bestand übernehmen.';
        end if;

        for v_cohort in
          select share.value as unit_cost_cents, v_tax_unit_costs[share.ordinality] as tax_unit_cost, pg_catalog.count(*)::integer as quantity
          from pg_catalog.unnest(v_unit_shares) with ordinality as share(value, ordinality)
          group by share.value, v_tax_unit_costs[share.ordinality]
          order by share.value desc
        loop
          insert into public.stock_lots (
            workspace_id,
            purchase_id,
            purchase_line_id,
            catalog_product_id,
            received_quantity,
            remaining_quantity,
            unit_cost,
            unit_tax_purchase_cost,
            remaining_tax_unit_costs,
            remaining_unit_costs,
            received_at,
            created_at
          ) values (
            p_workspace_id,
            p_purchase_id,
            v_line.id,
            v_line.catalog_product_id,
            v_cohort.quantity,
            v_cohort.quantity,
            v_cohort.unit_cost_cents::numeric / 100,
            v_cohort.tax_unit_cost,
            case when v_cohort.tax_unit_cost is null then null else pg_catalog.array_fill(v_cohort.tax_unit_cost, array[v_cohort.quantity]) end,
            pg_catalog.array_fill(pg_catalog.round(v_cohort.unit_cost_cents::numeric / 100, 2), array[v_cohort.quantity]),
            v_changed_at,
            v_changed_at
          ) returning id into v_stock_lot_id;

          insert into public.stock_movements (
            workspace_id,
            stock_lot_id,
            direction,
            quantity,
            reason,
            created_at
          ) values (
            p_workspace_id,
            v_stock_lot_id,
            'in',
            v_cohort.quantity,
            'receipt',
            v_changed_at
          );
        end loop;
      end if;
    end if;

    update public.purchase_lines
    set allocated_additional_cost = (v_line_plan ->> 'additionalCents')::bigint::numeric / 100,
        allocated_total_cost = (v_line_plan ->> 'totalCents')::bigint::numeric / 100,
        received_quantity = case when position_kind = 'free' then received_quantity else ordered_quantity end,
        updated_at = v_changed_at
    where workspace_id = p_workspace_id
      and id = v_line.id;
  end loop;

  update public.sale_lines as sale_line
  set cost_of_goods_sold = case
        when sale_line.inventory_item_id is not null then (
          select item.allocated_purchase_cost + coalesce((
            select pg_catalog.sum(cost.amount) from public.item_costs as cost
            where cost.inventory_item_id = item.id
          ), 0)
          from public.inventory_items as item
          where item.workspace_id = sale_line.workspace_id
            and item.id = sale_line.inventory_item_id
        )
        else (
          select coalesce(pg_catalog.sum(allocation.allocated_cost), 0)
          from public.sale_line_lot_allocations as allocation
          where allocation.workspace_id = sale_line.workspace_id
            and allocation.sale_line_id = sale_line.id
        )
      end
  where sale_line.workspace_id = p_workspace_id
    and sale_line.id = any(v_sale_line_ids)
    and sale_line.position_kind <> 'free';

  update public.purchases
  set purchase_price = pg_catalog.round(v_goods_cents::numeric / 100, 2),
      total_purchase_cost = v_total_cents::numeric / 100,
      updated_at = v_changed_at
  where workspace_id = p_workspace_id
    and id = p_purchase_id
  returning * into v_purchase;

  v_after_purchase := pg_catalog.jsonb_build_object(
    'purchase_price', v_purchase.purchase_price,
    'total_purchase_cost', v_purchase.total_purchase_cost,
    'entry_status', v_purchase.entry_status,
    'finalized_at', v_purchase.finalized_at,
    'finalized_by', v_purchase.finalized_by
  );

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', line.id,
    'title_snapshot', line.title_snapshot,
    'line_kind', line.line_kind,
    'ordered_quantity', line.ordered_quantity,
    'price_mode', line.price_mode,
    'unit_purchase_price', line.unit_purchase_price,
    'line_total', line.line_total,
    'condition_snapshot', line.condition_snapshot,
    'estimated_market_value', line.estimated_market_value,
    'allocated_additional_cost', line.allocated_additional_cost,
    'allocated_total_cost', line.allocated_total_cost
  ) order by line.created_at, line.id), '[]'::jsonb)
  into v_after_lines
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', cost.id,
    'type', cost.type,
    'amount', cost.amount,
    'tax_treatment', cost.tax_treatment,
    'description', cost.description,
    'allocation_method', cost.allocation_method,
    'target_purchase_line_id', cost.target_purchase_line_id
  ) order by cost.created_at, cost.id), '[]'::jsonb)
  into v_after_costs
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', item.id,
    'purchase_line_id', item.purchase_line_id,
    'status', item.status,
    'tax_purchase_cost', item.tax_purchase_cost,
    'allocated_purchase_cost', item.allocated_purchase_cost
  ) order by item.created_at, item.id), '[]'::jsonb)
  into v_after_items
  from public.inventory_items as item
  where item.workspace_id = p_workspace_id
    and item.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', lot.id,
    'purchase_line_id', lot.purchase_line_id,
    'received_quantity', lot.received_quantity,
    'remaining_quantity', lot.remaining_quantity,
    'unit_tax_purchase_cost', lot.unit_tax_purchase_cost,
    'remaining_tax_unit_costs', lot.remaining_tax_unit_costs,
    'remaining_unit_costs', lot.remaining_unit_costs,
    'unit_cost', lot.unit_cost
  ) order by lot.received_at, lot.id), '[]'::jsonb)
  into v_after_lots
  from public.stock_lots as lot
  where lot.workspace_id = p_workspace_id
    and lot.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', sale_line.id,
    'sale_id', sale_line.sale_id,
    'cost_of_goods_sold', sale_line.cost_of_goods_sold
  ) order by sale_line.created_at, sale_line.id), '[]'::jsonb),
    case when pg_catalog.count(*) filter (where sale_line.cost_of_goods_sold is null) > 0 then null else coalesce(pg_catalog.sum(sale_line.cost_of_goods_sold), 0) end
  into v_after_sale_lines, v_after_cogs
  from public.sale_lines as sale_line
  where sale_line.workspace_id = p_workspace_id
    and sale_line.id = any(v_sale_line_ids);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', allocation.id,
    'sale_line_id', allocation.sale_line_id,
    'stock_lot_id', allocation.stock_lot_id,
    'quantity', allocation.quantity,
    'unit_cost', allocation.unit_cost,
    'allocated_cost', allocation.allocated_cost,
    'tax_purchase_cost', allocation.tax_purchase_cost,
    'tax_cost_allocations', allocation.tax_cost_allocations,
    'active_tax_unit_costs', allocation.active_tax_unit_costs,
    'active_unit_costs', allocation.active_unit_costs,
    'active_allocated_cost', allocation.active_allocated_cost,
    'consumption_sequence', allocation.consumption_sequence
  ) order by allocation.created_at, allocation.id), '[]'::jsonb)
  into v_after_allocations
  from public.sale_line_lot_allocations as allocation
  join public.stock_lots as lot
    on lot.workspace_id = allocation.workspace_id
    and lot.id = allocation.stock_lot_id
  where allocation.workspace_id = p_workspace_id
    and lot.purchase_id = p_purchase_id;

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    reason,
    changes
  ) values (
    p_workspace_id,
    'purchase',
    p_purchase_id,
    'purchase_corrected',
    v_actor_id,
    pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object(
      'purchase', pg_catalog.jsonb_build_object(
        'before', v_before_purchase,
        'after', v_after_purchase
      ),
      'lines', pg_catalog.jsonb_build_object(
        'before', v_before_lines,
        'after', v_after_lines
      ),
      'costs', pg_catalog.jsonb_build_object(
        'before', v_before_costs,
        'after', v_after_costs
      ),
      'inventory_items', pg_catalog.jsonb_build_object(
        'before', v_before_items,
        'after', v_after_items
      ),
      'stock_lots', pg_catalog.jsonb_build_object(
        'before', v_before_lots,
        'after', v_after_lots
      ),
      'sale_lines', pg_catalog.jsonb_build_object(
        'before', v_before_sale_lines,
        'after', v_after_sale_lines
      ),
      'lot_allocations', pg_catalog.jsonb_build_object(
        'before', v_before_allocations,
        'after', v_after_allocations
      ),
      'downstream_cogs', pg_catalog.jsonb_build_object(
        'before', v_before_cogs,
        'after', v_after_cogs
      )
    )
  ) returning id into v_event_id;

  return pg_catalog.jsonb_build_object(
    'purchaseId', p_purchase_id,
    'totalPurchaseCost', v_total_cents::numeric / 100,
    'allocatedTotalCost', v_allocated_cents::numeric / 100,
    'entryStatus', 'finalized',
    'eventId', v_event_id
  );
end;
$function$;

create or replace function public.correct_purchase_costing (
  p_workspace_id   uuid,
  p_purchase_id    uuid,
  p_reason         text,
  p_purchase_price numeric,
  p_lines          jsonb,
  p_costs          jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare result jsonb;
begin
  if not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  perform public.lock_workspace_shop(p_workspace_id);
  insert into public.shop_history_operations values(pg_catalog.txid_current(),p_workspace_id,'purchase_correction',p_purchase_id);
  result:=public.correct_purchase_costing_with_inventory(p_workspace_id,p_purchase_id,p_reason,p_purchase_price,p_lines,p_costs);
  delete from public.shop_history_operations where transaction_id=pg_catalog.txid_current() and workspace_id=p_workspace_id and operation='purchase_correction' and entity_id=p_purchase_id;
  return result;
end;
$function$;

create or replace function public.create_or_get_invoice (
  p_workspace_id   uuid,
  p_sale_id        uuid,
  p_store_order_id uuid,
  p_invoice        jsonb,
  p_items          jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_invoice public.invoices;
  v_created boolean := false;
  v_items jsonb;
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if (p_sale_id is null) = (p_store_order_id is null) then
    raise exception using errcode = '22023', message = 'Genau eine Rechnungsquelle ist erforderlich.';
  end if;

  -- Wiederholungen derselben Quelle vor der Prüfung heutiger Unternehmensdaten serialisieren.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_workspace_id::text || coalesce(p_sale_id::text, p_store_order_id::text), 0));
  select * into v_invoice from public.invoices
    where workspace_id = p_workspace_id
      and ((p_sale_id is not null and sale_id = p_sale_id)
        or (p_store_order_id is not null and store_order_id = p_store_order_id));
  if found then
    select coalesce(jsonb_agg(to_jsonb(item) order by item.id), '[]'::jsonb)
      into v_items from public.invoice_items as item where item.invoice_id = v_invoice.id;
    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'items', v_items, 'created', false);
  end if;
  if p_sale_id is not null and exists(select 1 from public.sales where workspace_id = p_workspace_id and id = p_sale_id and voided_at is not null) then
    raise exception using errcode = '22023', message = 'Für aufgehobene Verkäufe kann keine neue Rechnung erstellt werden.';
  end if;
  if coalesce(jsonb_typeof(p_invoice), 'null') <> 'object'
    or nullif(btrim(p_invoice ->> 'invoice_number'), '') is null
    or nullif(btrim(p_invoice ->> 'order_number'), '') is null
    or nullif(p_invoice ->> 'invoice_date', '') is null
    or nullif(p_invoice ->> 'delivery_date', '') is null
    or coalesce((p_invoice ->> 'subtotal')::numeric, -1) < 0
    or coalesce((p_invoice ->> 'shipping_cost')::numeric, 0) < 0
    or coalesce((p_invoice ->> 'total')::numeric, -1) < 0 then
    raise exception using errcode = '22023', message = 'Die Rechnungsdaten sind ungültig.';
  end if;

  if coalesce(jsonb_typeof(p_items), 'null') <> 'array'
    or jsonb_array_length(p_items) = 0
    or exists (
      select 1
      from jsonb_array_elements(p_items) as item(value)
      where nullif(btrim(item.value ->> 'title'), '') is null
        or coalesce((item.value ->> 'quantity')::integer, 0) < 1
        or coalesce((item.value ->> 'unit_price')::numeric, -1) < 0
        or coalesce((item.value ->> 'total_price')::numeric, -1) < 0
    ) then
    raise exception using errcode = '22023', message = 'Mindestens eine Rechnungsposition ist ungültig.';
  end if;

  if p_sale_id is not null and not exists (
    select 1 from public.sales
    where id = p_sale_id and workspace_id = p_workspace_id
  ) then
    raise no_data_found using message = 'Der Verkauf wurde nicht gefunden.';
  end if;

  if p_store_order_id is not null and not exists (
    select 1 from public.store_orders
    where id = p_store_order_id and workspace_id = p_workspace_id
  ) then
    raise no_data_found using message = 'Die Shop-Bestellung wurde nicht gefunden.';
  end if;

  insert into public.invoices (
    workspace_id, invoice_number, order_number, invoice_date, delivery_date,
    seller, buyer, subtotal, shipping_cost, total, tax_mode, tax_clause,
    payment_method, payment_status, payment_due_date, notes, sale_id, store_order_id
  ) values (
    p_workspace_id,
    p_invoice ->> 'invoice_number',
    p_invoice ->> 'order_number',
    (p_invoice ->> 'invoice_date')::date,
    (p_invoice ->> 'delivery_date')::date,
    coalesce(p_invoice -> 'seller', '{}'::jsonb),
    coalesce(p_invoice -> 'buyer', '{}'::jsonb),
    coalesce((p_invoice ->> 'subtotal')::numeric, 0),
    coalesce((p_invoice ->> 'shipping_cost')::numeric, 0),
    coalesce((p_invoice ->> 'total')::numeric, 0),
    coalesce(p_invoice ->> 'tax_mode', 'diff_25a'),
    p_invoice ->> 'tax_clause',
    p_invoice ->> 'payment_method',
    coalesce(p_invoice ->> 'payment_status', 'paid'),
    nullif(p_invoice ->> 'payment_due_date', '')::date,
    p_invoice ->> 'notes',
    p_sale_id,
    p_store_order_id
  )
  on conflict do nothing
  returning * into v_invoice;

  if found then
    v_created := true;
    insert into public.invoice_items (
      invoice_id, sku, title, condition, quantity, unit_price, total_price
    )
    select
      v_invoice.id,
      nullif(item.value ->> 'sku', ''),
      item.value ->> 'title',
      nullif(item.value ->> 'condition', ''),
      (item.value ->> 'quantity')::integer,
      (item.value ->> 'unit_price')::numeric,
      (item.value ->> 'total_price')::numeric
    from jsonb_array_elements(p_items) as item(value);
  else
    select * into v_invoice
    from public.invoices
    where workspace_id = p_workspace_id
      and ((p_sale_id is not null and sale_id = p_sale_id)
        or (p_store_order_id is not null and store_order_id = p_store_order_id));
    if not found then
      raise no_data_found using message = 'Die Rechnung konnte nicht gelesen werden.';
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(item) order by item.id), '[]'::jsonb)
  into v_items
  from public.invoice_items as item
  where item.invoice_id = v_invoice.id;

  return jsonb_build_object(
    'invoice', to_jsonb(v_invoice),
    'items', v_items,
    'created', v_created
  );
end;
$function$;

create or replace function public.create_purchase (
  p_workspace_id uuid,
  p_purchase     jsonb,
  p_expenses     jsonb default '[]'::jsonb,
  p_lines        jsonb default '[]'::jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_purchase public.purchases;
  v_expense jsonb;
  v_line jsonb;
  v_line_id uuid;
  v_line_ids uuid[] := array[]::uuid[];
  v_line_refs jsonb := '{}'::jsonb;
  v_line_ref text;
  v_target_line_id uuid;
  v_source_id uuid;
  v_supplier_id uuid;
  v_purchase_type text;
  v_total_expense_cents bigint;
  v_manual_cents bigint;
  v_mode text;
  v_requested_unit_total numeric := 0;
  v_requested_unit_max numeric := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
  v_audit_after jsonb;
  v_catalog_product_id uuid;
  v_seller_details jsonb := public.normalize_purchase_seller_details(p_purchase);
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_workspace_id is null
    or jsonb_typeof(p_purchase) <> 'object'
    or jsonb_typeof(p_expenses) <> 'array'
    or jsonb_typeof(p_lines) <> 'array' then
    raise exception using errcode = '22023', message = 'Die Einkaufsdaten sind ungültig.';
  end if;

  if nullif(p_purchase ->> 'request_id', '') is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || ':' || (p_purchase ->> 'request_id'), 0));
    select * into v_purchase from public.purchases
    where workspace_id = p_workspace_id and request_id = (p_purchase ->> 'request_id')::uuid;
    if found then
      return jsonb_build_object(
        'purchase', to_jsonb(v_purchase),
        'purchase_lines', coalesce((select jsonb_agg(line order by line.created_at, line.id) from public.purchase_lines line where line.purchase_id = v_purchase.id), '[]'::jsonb),
        'purchase_costs', coalesce((select jsonb_agg(cost) from public.purchase_costs cost where cost.purchase_id = v_purchase.id), '[]'::jsonb)
      );
    end if;
  end if;

  if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'purchase_price'), 'null')
      not in ('null', 'number')
    or (
      pg_catalog.jsonb_typeof(p_purchase -> 'purchase_price') = 'number'
      and (
        (p_purchase ->> 'purchase_price')::numeric < 0
        or pg_catalog.scale((p_purchase ->> 'purchase_price')::numeric) > 2
      )
    ) then
    raise exception using
      errcode = '22023',
      message = 'Der Kaufpreis muss centgenau und darf nicht negativ sein.';
  end if;

  for v_expense in
    select element.value
    from pg_catalog.jsonb_array_elements(p_expenses) as element(value)
  loop
    if pg_catalog.jsonb_typeof(v_expense) <> 'object'
      or pg_catalog.jsonb_typeof(v_expense -> 'amount') <> 'number'
      or (v_expense ->> 'amount')::numeric <= 0
      or pg_catalog.scale((v_expense ->> 'amount')::numeric) > 2 then
      raise exception using
        errcode = '22023',
        message = 'Zusatzkosten müssen positive centgenaue Zahlen sein.';
    end if;
  end loop;

  if pg_catalog.jsonb_array_length(p_lines) > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  select
    coalesce(pg_catalog.max(candidate.quantity), 0),
    coalesce(pg_catalog.sum(candidate.quantity), 0)
  into v_requested_unit_max, v_requested_unit_total
  from (
    select case
      when pg_catalog.jsonb_typeof(element.value) = 'object'
        and pg_catalog.jsonb_typeof(element.value -> 'ordered_quantity') = 'number'
        and element.value ->> 'ordered_quantity' ~ '^[1-9][0-9]*$'
      then (element.value ->> 'ordered_quantity')::numeric
      else null
    end as quantity
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  ) as candidate;

  if v_requested_unit_max > v_max_purchase_units
    or v_requested_unit_total > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  v_mode := coalesce(nullif(p_purchase ->> 'cost_allocation_mode', ''), 'even');
  if v_mode not in ('manual', 'even', 'value_weighted') then
    raise exception using errcode = '22023', message = 'Die Kostenverteilung ist ungültig.';
  end if;

  v_purchase_type := nullif(p_purchase ->> 'type', '');
  if v_purchase_type not in ('single', 'mystery_pack', 'lot', 'pallet') then
    raise exception using errcode = '22023', message = 'Die Einkaufsdaten sind ungültig.';
  end if;

  if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'source_id'), 'null') not in ('null', 'string')
    or (
      nullif(pg_catalog.btrim(p_purchase ->> 'source_id'), '') is not null
      and (p_purchase ->> 'source_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
    raise exception using
      errcode = '22023',
      message = 'Die Einkaufsquelle gehört nicht zu diesem Konto.';
  end if;
  v_source_id := nullif(pg_catalog.btrim(p_purchase ->> 'source_id'), '')::uuid;
  if v_source_id is not null and not exists (
    select 1
    from public.sources as source
    where source.workspace_id = p_workspace_id
      and source.id = v_source_id
  ) then
    raise exception using
      errcode = '22023',
      message = 'Die Einkaufsquelle gehört nicht zu diesem Konto.';
  end if;

  if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'supplier_id'), 'null') not in ('null', 'string')
    or (
      nullif(pg_catalog.btrim(p_purchase ->> 'supplier_id'), '') is not null
      and (p_purchase ->> 'supplier_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
    raise exception using
      errcode = '22023',
      message = 'Der Lieferant gehört nicht zu diesem Konto.';
  end if;
  v_supplier_id := nullif(pg_catalog.btrim(p_purchase ->> 'supplier_id'), '')::uuid;
  if v_supplier_id is not null and not exists (
    select 1
    from public.suppliers as supplier
    where supplier.workspace_id = p_workspace_id
      and supplier.id = v_supplier_id
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der Lieferant gehört nicht zu diesem Konto.';
  end if;

  -- Validate the purchase-type contract before the purchase header is written.
  for v_line in select value from pg_catalog.jsonb_array_elements(p_lines) loop
    if v_line ? 'is_package' and pg_catalog.jsonb_typeof(v_line -> 'is_package') is distinct from 'boolean' then
      raise exception using errcode = '22023', message = 'Das Paketkennzeichen muss ein Wahrheitswert sein.';
    end if;
    v_catalog_product_id := case
      when coalesce(pg_catalog.jsonb_typeof(v_line -> 'catalog_product_id'), 'null') = 'null'
        then null
      else (v_line ->> 'catalog_product_id')::uuid
    end;
    if (v_line ->> 'line_kind' = 'quantity' and v_catalog_product_id is null)
      or (v_line ->> 'line_kind' = 'individual' and v_catalog_product_id is not null)
      or (
        v_catalog_product_id is not null
        and not exists (
          select 1
          from public.catalog_products as product
          where product.workspace_id = p_workspace_id
            and product.id = v_catalog_product_id
        )
      ) then
      raise exception using errcode = '22023', message = 'Die Einkaufspositionen sind ungültig.';
    end if;

    if v_line ? 'condition_snapshot'
      and coalesce(pg_catalog.jsonb_typeof(v_line -> 'condition_snapshot'), 'null') <> 'null'
      and (
        pg_catalog.jsonb_typeof(v_line -> 'condition_snapshot') <> 'string'
        or v_line ->> 'condition_snapshot' not in (
          'new', 'like_new', 'very_good', 'used', 'heavily_used', 'defective'
        )
      ) then
      raise exception using
        errcode = '22023',
        message = 'Der Zustand einer Einkaufsposition ist ungültig.';
    end if;

    if coalesce(pg_catalog.jsonb_typeof(v_line -> 'estimated_market_value'), 'null')
        not in ('null', 'number')
      or (
        pg_catalog.jsonb_typeof(v_line -> 'estimated_market_value') = 'number'
        and (
          (v_line ->> 'estimated_market_value')::numeric < 0
          or pg_catalog.scale((v_line ->> 'estimated_market_value')::numeric) > 2
        )
      ) then
      raise exception using
        errcode = '22023',
        message = 'Der geschätzte Marktwert muss centgenau und darf nicht negativ sein.';
    end if;

    if coalesce(pg_catalog.jsonb_typeof(v_line -> 'allocated_additional_cost'), 'null')
        not in ('null', 'number')
      or (
        pg_catalog.jsonb_typeof(v_line -> 'allocated_additional_cost') = 'number'
        and (
          (v_line ->> 'allocated_additional_cost')::numeric < 0
          or pg_catalog.scale((v_line ->> 'allocated_additional_cost')::numeric) > 2
        )
      ) then
      raise exception using
        errcode = '22023',
        message = 'Die manuelle Kostenzuordnung muss centgenau und darf nicht negativ sein.';
    end if;

    if coalesce(p_purchase ->> 'pricing_mode', case when v_purchase_type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
      if coalesce(nullif(v_line ->> 'price_mode', ''), 'priced') <> 'unpriced_mystery'
        or coalesce(pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price'), 'null') <> 'null'
        or coalesce(pg_catalog.jsonb_typeof(v_line -> 'line_total'), 'null') <> 'null' then
        raise exception using
          errcode = '22023',
          message = 'Die Einkaufspositionen passen nicht zur Einkaufsart.';
      end if;
    elsif not (
      (
        coalesce(nullif(v_line ->> 'price_mode', ''), 'priced') = 'open'
        and coalesce(pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price'), 'null') = 'null'
        and coalesce(pg_catalog.jsonb_typeof(v_line -> 'line_total'), 'null') = 'null'
      )
      or (
        coalesce(nullif(v_line ->> 'price_mode', ''), 'priced') = 'priced'
        and pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price') = 'number'
        and pg_catalog.jsonb_typeof(v_line -> 'line_total') = 'number'
        and (v_line ->> 'unit_purchase_price')::numeric >= 0
        and (v_line ->> 'line_total')::numeric >= 0
        and pg_catalog.scale((v_line ->> 'unit_purchase_price')::numeric) <= 16
        and pg_catalog.scale((v_line ->> 'line_total')::numeric) <= 2
        and (v_line ->> 'line_total')::numeric = pg_catalog.round(
          (v_line ->> 'ordered_quantity')::integer
          * (v_line ->> 'unit_purchase_price')::numeric,
          2
        )
      )
    ) then
      raise exception using
        errcode = '22023',
        message = 'Die Einkaufspositionen passen nicht zur Einkaufsart.';
    end if;
  end loop;

  if coalesce(
    p_purchase ->> 'pricing_mode',
    case when v_purchase_type = 'mystery_pack' then 'total' else 'individual' end
  ) = 'individual'
    and exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_lines) as line(value)
      where coalesce(nullif(line.value ->> 'price_mode', ''), 'priced') = 'open'
    )
    and coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'purchase_price'), 'null') <> 'null' then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf mit offenen Positionspreisen darf keinen Warenbetrag enthalten.';
  end if;

  insert into public.purchases (
    workspace_id, source_id, supplier_id, type, title, purchase_date,
    purchase_price, cost_allocation_mode, notes, tracking_number,
    tracking_carrier, tracking_status, receiving_status,
    content_status, pricing_mode, supplier_reference, request_id, discount_amount,
    seller_type, seller_name, seller_street, seller_address_extra,
    seller_postal_code, seller_city, seller_country_code, receipt_mode
  ) values (
    p_workspace_id,
    v_source_id,
    v_supplier_id,
    v_purchase_type,
    coalesce(btrim(p_purchase ->> 'title'), ''),
    (p_purchase ->> 'purchase_date')::date,
    (p_purchase ->> 'purchase_price')::numeric,
    v_mode,
    nullif(btrim(p_purchase ->> 'notes'), ''),
    nullif(btrim(p_purchase ->> 'tracking_number'), ''),
    nullif(p_purchase ->> 'tracking_carrier', ''),
    coalesce(nullif(p_purchase ->> 'tracking_status', ''), 'pending'),
    'draft',
    coalesce(p_purchase ->> 'content_status', 'known'),
    p_purchase ->> 'pricing_mode',
    nullif(btrim(p_purchase ->> 'supplier_reference'), ''),
    nullif(p_purchase ->> 'request_id', '')::uuid,
    coalesce((p_purchase ->> 'discount_amount')::numeric, 0),
    v_seller_details ->> 'seller_type',
    v_seller_details ->> 'seller_name',
    v_seller_details ->> 'seller_street',
    v_seller_details ->> 'seller_address_extra',
    v_seller_details ->> 'seller_postal_code',
    v_seller_details ->> 'seller_city',
    v_seller_details ->> 'seller_country_code',
    coalesce(nullif(p_purchase ->> 'receipt_mode', ''), 'external')
  ) returning * into v_purchase;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_line_ref := nullif(pg_catalog.btrim(v_line ->> 'client_ref'), '');
    if v_line_ref is not null and v_line_refs ? v_line_ref then
      raise exception using errcode = '22023', message = 'Einkaufspositionen benötigen eindeutige Entwurfskennungen.';
    end if;

    insert into public.purchase_lines (
      position_kind,
      is_package,
      workspace_id, purchase_id, catalog_product_id, title_snapshot,
      ean_snapshot,
      line_kind, ordered_quantity, received_quantity, unit_purchase_price,
      line_total, allocated_additional_cost, price_mode, condition_snapshot,
      estimated_market_value
    ) values (
      coalesce(v_line ->> 'position_kind', 'stock'),
      coalesce((v_line ->> 'is_package')::boolean, false),
      p_workspace_id,
      v_purchase.id,
      nullif(v_line ->> 'catalog_product_id', '')::uuid,
      btrim(v_line ->> 'title_snapshot'),
      nullif(btrim(v_line ->> 'ean_snapshot'), ''),
      v_line ->> 'line_kind',
      (v_line ->> 'ordered_quantity')::integer,
      0,
      (v_line ->> 'unit_purchase_price')::numeric,
      (v_line ->> 'line_total')::numeric,
      case when v_mode = 'manual'
        then coalesce((v_line ->> 'allocated_additional_cost')::numeric, 0)
        else 0
      end,
      coalesce(nullif(v_line ->> 'price_mode', ''), 'priced'),
      nullif(v_line ->> 'condition_snapshot', ''),
      (v_line ->> 'estimated_market_value')::numeric
    ) returning id into v_line_id;
    v_line_ids := array_append(v_line_ids, v_line_id);
    if v_line_ref is not null then
      v_line_refs := pg_catalog.jsonb_set(
        v_line_refs,
        array[v_line_ref],
        pg_catalog.to_jsonb(v_line_id::text),
        true
      );
    end if;
  end loop;

  for v_expense in select value from jsonb_array_elements(p_expenses) loop
    if coalesce(nullif(v_expense ->> 'allocation_method', ''), 'value_weighted') = 'direct' then
      v_line_ref := nullif(pg_catalog.btrim(v_expense ->> 'target_purchase_line_ref'), '');
      if v_line_ref is null or not (v_line_refs ? v_line_ref) then
        raise exception using errcode = '22023', message = 'Die direkte Kostenzuordnung verweist auf keine Einkaufsposition.';
      end if;
      v_target_line_id := (v_line_refs ->> v_line_ref)::uuid;
    else
      v_target_line_id := null;
    end if;

    insert into public.purchase_costs (
      workspace_id, purchase_id, type, amount, description,
      allocation_method, target_purchase_line_id, tax_treatment
    ) values (
      p_workspace_id,
      v_purchase.id,
      coalesce(nullif(btrim(v_expense ->> 'type'), ''), 'other'),
      (v_expense ->> 'amount')::numeric,
      nullif(btrim(v_expense ->> 'description'), ''),
      coalesce(nullif(v_expense ->> 'allocation_method', ''), 'value_weighted'),
      v_target_line_id,
      v_expense ->> 'tax_treatment'
    );
  end loop;

  select coalesce(round(sum(cost.amount) * 100), 0)::bigint
  into v_total_expense_cents
  from public.purchase_costs as cost
  where cost.purchase_id = v_purchase.id;

  if cardinality(v_line_ids) = 0 or v_purchase.content_status = 'unknown' then
    null;
  elsif v_mode = 'manual' then
    select coalesce(round(sum(line.allocated_additional_cost) * 100), 0)::bigint
    into v_manual_cents
    from public.purchase_lines as line
    where line.id = any(v_line_ids);
    if v_manual_cents <> v_total_expense_cents then
      raise exception using errcode = '22023', message = 'Die manuelle Kostenverteilung stimmt nicht mit den Zusatzkosten überein.';
    end if;
  elsif v_total_expense_cents > 0 then
    with weights as (
      select
        line.id,
        ids.ordinality,
        case
          when v_mode = 'value_weighted' and totals.value_total > 0 then line.line_total
          else line.ordered_quantity::numeric
        end as weight
      from unnest(v_line_ids) with ordinality as ids(id, ordinality)
      join public.purchase_lines as line on line.id = ids.id
      cross join (
        select sum(candidate.line_total) as value_total
        from public.purchase_lines as candidate
        where candidate.id = any(v_line_ids)
      ) as totals
    ), shares as (
      select
        weights.*,
        v_total_expense_cents::numeric * weight / nullif(sum(weight) over (), 0) as exact_cents
      from weights
    ), ranked as (
      select
        shares.*,
        floor(exact_cents)::bigint as floor_cents,
        row_number() over (order by exact_cents - floor(exact_cents) desc, ordinality) as remainder_rank,
        v_total_expense_cents - sum(floor(exact_cents)::bigint) over () as remainder_cents
      from shares
    )
    update public.purchase_lines as line
    set allocated_additional_cost = (
      ranked.floor_cents + case when ranked.remainder_rank <= ranked.remainder_cents then 1 else 0 end
    )::numeric / 100
    from ranked
    where line.id = ranked.id;
  end if;

  v_audit_after := public.purchase_draft_audit_snapshot(p_workspace_id, v_purchase.id);
  insert into public.business_events (
    workspace_id, entity_type, entity_id, event_type, actor_id, changes
  ) values (
    p_workspace_id, 'purchase', v_purchase.id, 'purchase_draft_created', (select auth.uid()),
    pg_catalog.jsonb_build_object(
      'purchase', pg_catalog.jsonb_build_object('before', null, 'after', v_audit_after -> 'purchase'),
      'lines', pg_catalog.jsonb_build_object('before', null, 'after', v_audit_after -> 'lines'),
      'costs', pg_catalog.jsonb_build_object('before', null, 'after', v_audit_after -> 'costs')
    )
  );

  return jsonb_build_object(
    'purchase', to_jsonb(v_purchase),
    'purchase_costs', coalesce((
      select jsonb_agg(to_jsonb(cost) order by cost.created_at, cost.id)
      from public.purchase_costs as cost where cost.purchase_id = v_purchase.id
    ), '[]'::jsonb),
    'purchase_lines', coalesce((
      select jsonb_agg(to_jsonb(line) order by ids.ordinality)
      from unnest(v_line_ids) with ordinality as ids(id, ordinality)
      join public.purchase_lines as line on line.id = ids.id
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.delete_purchase_draft (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_purchase public.purchases;
  v_audit_before jsonb;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_purchase_id is null then
    raise exception using errcode = '22023', message = 'Der Einkauf ist ungültig.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select purchase.* into v_purchase
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_purchase.entry_status <> 'draft' then
    raise exception using errcode = '22023',
      message = 'Nur ein Einkaufsentwurf kann gelöscht werden.';
  end if;

  if exists (
    select 1 from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.purchase_id = p_purchase_id
      and line.received_quantity > 0
  ) or exists (
    select 1 from public.inventory_items as item
    where item.workspace_id = p_workspace_id and item.purchase_id = p_purchase_id
  ) or exists (
    select 1 from public.stock_lots as lot
    where lot.workspace_id = p_workspace_id and lot.purchase_id = p_purchase_id
  ) or exists (
    select 1 from public.purchase_receipt_requests as request
    where request.workspace_id = p_workspace_id and request.purchase_id = p_purchase_id
  ) or exists (
    select 1 from public.purchase_package_capture_requests as request
    join public.purchase_lines as line
      on line.workspace_id = request.workspace_id and line.id = request.purchase_line_id
    where line.workspace_id = p_workspace_id and line.purchase_id = p_purchase_id
  ) then
    raise exception using errcode = '22023',
      message = 'Ein Einkauf mit erfasstem Bestand kann nicht gelöscht werden.';
  end if;

  if exists (
    select 1 from public.purchase_documents as document
    where document.workspace_id = p_workspace_id and document.purchase_id = p_purchase_id
  ) then
    raise exception using errcode = '22023',
      message = 'Bitte entferne zuerst die Belege dieses Einkaufs.';
  end if;

  if exists (
    select 1 from public.record_comments as comment
    where comment.workspace_id = p_workspace_id and comment.purchase_id = p_purchase_id
  ) then
    raise exception using errcode = '22023',
      message = 'Ein Einkauf mit Kommentaren kann nicht gelöscht werden.';
  end if;

  v_audit_before := public.purchase_draft_audit_snapshot(p_workspace_id, p_purchase_id);

  insert into public.shop_history_operations values(pg_catalog.txid_current(),p_workspace_id,'purchase_draft_delete',p_purchase_id);

  delete from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id and cost.purchase_id = p_purchase_id;

  delete from public.purchase_lines as line
  where line.workspace_id = p_workspace_id and line.purchase_id = p_purchase_id;

  delete from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id and purchase.id = p_purchase_id;

  insert into public.business_events (
    workspace_id, entity_type, entity_id, event_type, actor_id, changes
  ) values (
    p_workspace_id, 'purchase', p_purchase_id, 'purchase_draft_deleted', (select auth.uid()),
    pg_catalog.jsonb_build_object(
      'purchase', pg_catalog.jsonb_build_object('before', v_audit_before -> 'purchase', 'after', null),
      'lines', pg_catalog.jsonb_build_object('before', v_audit_before -> 'lines', 'after', null),
      'costs', pg_catalog.jsonb_build_object('before', v_audit_before -> 'costs', 'after', null)
    )
  );
  delete from public.shop_history_operations where transaction_id=pg_catalog.txid_current() and workspace_id=p_workspace_id and operation='purchase_draft_delete' and entity_id=p_purchase_id;
end;
$function$;

create or replace function public.delete_sniper_watchlist (
  p_workspace_id uuid,
  p_id           uuid
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_user uuid := (select auth.uid());
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    perform public.lock_sniper_feed_changes();
    delete from public.sniper_watchlists where id = p_id and workspace_id = p_workspace_id and user_id = v_user;
    if not found then raise exception 'Feed nicht gefunden.' using errcode = '42501'; end if;
end;
$function$;

create or replace function public.delete_unused_article (
  p_workspace_id uuid,
  p_article_kind text,
  p_article_id   uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor uuid := (select auth.uid());
  v_title text;
  v_queued integer := 0;
begin
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor is null or p_workspace_id is null or p_article_id is null then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  if p_article_kind not in ('catalog', 'item') or p_article_kind is null then
    raise exception using errcode = '22023', message = 'Unbekannte Artikelart.';
  end if;
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = v_actor for share;
  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for share;
  if not found then
    raise exception using errcode = '55000', message = 'Dieses Konto ist archiviert.';
  end if;

  if p_article_kind = 'catalog' then
    select title into v_title from public.catalog_products
      where workspace_id = p_workspace_id and id = p_article_id for update;
    if not found then
      raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
    end if;
    if exists (select 1 from public.purchase_lines where workspace_id = p_workspace_id and catalog_product_id = p_article_id)
       or exists (select 1 from public.catalog_products where workspace_id = p_workspace_id and id = p_article_id and is_public_store)
       or exists (select 1 from public.stock_lots where workspace_id = p_workspace_id and catalog_product_id = p_article_id)
       or exists (select 1 from public.sale_lines where workspace_id = p_workspace_id and catalog_product_id = p_article_id)
       or exists (select 1 from public.store_order_items oi join public.store_orders o on o.id = oi.store_order_id
         where o.workspace_id = p_workspace_id and oi.catalog_product_id = p_article_id)
       or exists (select 1 from public.listings where workspace_id = p_workspace_id and catalog_product_id = p_article_id)
    then
      raise exception using errcode = '23503', message = 'Der Artikel wird bereits verwendet und kann nur archiviert werden.';
    end if;
    insert into public.article_media_cleanup_jobs(workspace_id, article_kind, article_id, storage_path)
      select p_workspace_id, 'catalog', p_article_id, storage_path
      from public.catalog_product_media where workspace_id = p_workspace_id and catalog_product_id = p_article_id;
    get diagnostics v_queued = row_count;
    delete from public.catalog_product_media where workspace_id = p_workspace_id and catalog_product_id = p_article_id;
    delete from public.catalog_products where workspace_id = p_workspace_id and id = p_article_id;
  else
    select title into v_title from public.inventory_items
      where workspace_id = p_workspace_id and id = p_article_id for update;
    if not found then
      raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
    end if;
    if exists (select 1 from public.inventory_items where workspace_id = p_workspace_id and id = p_article_id
      and (purchase_id is not null or purchase_line_id is not null or source_package_line_id is not null
        or status in ('reserved', 'sold') or is_public_store))
       or exists (select 1 from public.item_costs where inventory_item_id = p_article_id)
       or exists (select 1 from public.sales where workspace_id = p_workspace_id and inventory_item_id = p_article_id)
       or exists (select 1 from public.sale_lines where workspace_id = p_workspace_id and inventory_item_id = p_article_id)
       or exists (select 1 from public.returns where inventory_item_id = p_article_id)
       or exists (select 1 from public.inventory_reconciliation_events where workspace_id = p_workspace_id and inventory_item_id = p_article_id)
       or exists (select 1 from public.store_order_items oi join public.store_orders o on o.id = oi.store_order_id
         where o.workspace_id = p_workspace_id and oi.inventory_item_id = p_article_id)
       or exists (select 1 from public.listings where workspace_id = p_workspace_id and inventory_item_id = p_article_id)
       or exists (select 1 from public.activity_logs where inventory_item_id = p_article_id)
       or exists (select 1 from public.market_research where inventory_item_id = p_article_id)
       or exists (select 1 from public.price_tracked_items where inventory_item_id = p_article_id)
    then
      raise exception using errcode = '23503', message = 'Der Artikel wird bereits verwendet und kann nur archiviert werden.';
    end if;
    insert into public.article_media_cleanup_jobs(workspace_id, article_kind, article_id, storage_path)
      select p_workspace_id, 'item', p_article_id, storage_path
      from public.item_media where inventory_item_id = p_article_id;
    get diagnostics v_queued = row_count;
    delete from public.item_media where inventory_item_id = p_article_id;
    delete from public.inventory_items where workspace_id = p_workspace_id and id = p_article_id;
  end if;

  insert into public.business_events(workspace_id, entity_type, entity_id, event_type, actor_id, changes)
    values (p_workspace_id, case when p_article_kind = 'catalog' then 'catalog_product' else 'inventory_item' end,
      p_article_id, 'article_deleted', v_actor, jsonb_build_object('title', v_title, 'queued_media', v_queued));
  return jsonb_build_object('deleted', true, 'queued_media', v_queued);
end;
$function$;

create or replace function public.end_listing (
  p_workspace_id uuid,
  p_listing_id   uuid
)
  returns public.listings
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_listing public.listings;
  v_item public.inventory_items;
  v_product public.catalog_products;
  v_archived_at timestamptz;
  v_inventory_item_id uuid;
  v_catalog_product_id uuid;
begin
  if not (select public.can_access_workspace(p_workspace_id)) then raise exception using errcode = '42501', message = 'Du bist kein Mitglied dieses Kontos.'; end if;
  select archived_at into v_archived_at from public.workspaces where id = p_workspace_id for share;
  if v_archived_at is not null then raise exception using errcode = '42501', message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.'; end if;
  select inventory_item_id, catalog_product_id into v_inventory_item_id, v_catalog_product_id
    from public.listings where id = p_listing_id and workspace_id = p_workspace_id;
  if v_inventory_item_id is null and v_catalog_product_id is null then
    raise exception using errcode = '22023', message = 'Dieses Inserat kann nicht beendet werden.';
  end if;

  if v_inventory_item_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_inventory_item_id::text || ':kleinanzeigen', 0));
    select * into v_item from public.inventory_items where id = v_inventory_item_id and workspace_id = p_workspace_id for update;
    select * into v_listing from public.listings where id = p_listing_id and workspace_id = p_workspace_id for update;
    if v_listing.id is null or v_listing.status = 'ended' then raise exception using errcode = '22023', message = 'Dieses Inserat kann nicht beendet werden.'; end if;
    if v_item.status = 'listed' then update public.inventory_items set status = 'ready' where id = v_item.id; end if;
    update public.listings set status = 'ended', end_reason = 'manual', ended_at = statement_timestamp() where id = v_listing.id returning * into v_listing;
    return v_listing;
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_catalog_product_id::text || ':kleinanzeigen', 0));
    select * into v_product from public.catalog_products where id = v_catalog_product_id and workspace_id = p_workspace_id for update;
    select * into v_listing from public.listings where id = p_listing_id and workspace_id = p_workspace_id for update;
    if v_listing.id is null or v_listing.status = 'ended' then raise exception using errcode = '22023', message = 'Dieses Inserat kann nicht beendet werden.'; end if;
    update public.listings set status = 'ended', end_reason = 'manual', ended_at = statement_timestamp() where id = v_listing.id returning * into v_listing;
    return v_listing;
  end if;
end;
$function$;

create or replace function public.enforce_sniper_watchlist_limit()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
begin
    if tg_op = 'INSERT' and (select count(*) from public.sniper_watchlists
        where workspace_id = new.workspace_id and user_id = new.user_id) >= 100 then
        raise exception 'Du kannst höchstens 100 Feeds speichern.' using errcode = '54000';
    end if;
    return new;
end;
$function$;

create or replace function public.finalize_purchase_costing (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_purchase public.purchases;
  v_line public.purchase_lines;
  v_existing_lot public.stock_lots;
  v_cohort record;
  v_costing_plan jsonb;
  v_line_plan jsonb;
  v_line_ids uuid[];
  v_line_total_shares bigint[];
  v_line_additional_shares bigint[];
  v_unit_shares bigint[];
  v_tax_unit_costs numeric[];
  v_existing_item_ids uuid[];
  v_goods_cents bigint := 0;
  v_total_cents bigint := 0;
  v_allocated_cents bigint := 0;
  v_line_count integer := 0;
  v_total_units bigint := 0;
  v_max_line_units integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
  v_existing_count integer := 0;
  v_existing_lot_quantity integer := 0;
  v_movement_count integer := 0;
  v_inventory_cents bigint := 0;
  v_lot_total_cents bigint := 0;
  v_unit_offset integer := 0;
  v_suffix_position integer := 0;
  v_stock_lot_id uuid;
  v_event_id uuid;
  v_finalized_at timestamptz := pg_catalog.clock_timestamp();
  v_latest_received_at timestamptz;
  v_next_received_at timestamptz;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor_id is null
    or p_workspace_id is null
    or p_purchase_id is null
    or not exists (
      select 1
      from public.workspace_members as member
      where member.workspace_id = p_workspace_id
        and member.user_id = v_actor_id
    ) then
    raise exception using
      errcode = '42501',
      message = 'Kein Zugriff auf dieses Konto.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select purchase.*
  into v_purchase
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_purchase.entry_status = 'finalized' then
    raise exception using
      errcode = '22023',
      message = 'Der Einkauf ist bereits finalisiert.';
  end if;

  if public.purchase_has_open_prices(p_workspace_id, p_purchase_id) then
    raise exception using
      errcode = '22023',
      message = 'Offene Einkaufspreise müssen vor dem Abschluss ergänzt werden.';
  end if;

  if v_purchase.request_id is not null and v_purchase.shipment_status <> 'arrived'
    and exists(select 1 from public.purchase_lines where purchase_id = p_purchase_id and position_kind = 'stock') then
    raise exception using
      errcode = '22023',
      message = 'Vor dem Abschluss muss die Ankunft bestätigt sein.';
  end if;

  if v_purchase.content_status = 'unknown' and not exists(
    select 1 from public.purchase_lines where purchase_id=p_purchase_id group by purchase_id having bool_and(position_kind='free')
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der Inhalt muss vor dem Abschluss vollständig erfasst sein.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_line_count, v_total_units, v_max_line_units
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_line_count = 0 then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ohne Positionen kann nicht finalisiert werden.';
  end if;

  if v_line_count > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_max_line_units > v_max_purchase_units
    or v_total_units > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  perform line.id
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id
  order by line.created_at, line.id
  for update;

  perform cost.id
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id
  order by cost.created_at, cost.id
  for update;

  select pg_catalog.array_agg(line.id order by line.created_at, line.id)
  into v_line_ids
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  perform item.id
  from public.inventory_items as item
  left join public.purchase_lines as linked_line
    on linked_line.id = coalesce(item.purchase_line_id, item.source_package_line_id)
  where item.purchase_id = p_purchase_id
    or linked_line.purchase_id = p_purchase_id
  order by item.created_at, item.id
  for update of item;

  perform lot.id
  from public.stock_lots as lot
  left join public.purchase_lines as linked_line
    on linked_line.id = lot.purchase_line_id
  where lot.purchase_id = p_purchase_id
    or linked_line.purchase_id = p_purchase_id
  order by lot.received_at, lot.id
  for update of lot;

  if exists (
    select 1
    from public.stock_lots as lot
    left join public.purchase_lines as linked_line
      on linked_line.id = lot.purchase_line_id
    where lot.workspace_id = p_workspace_id
      and (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and not pg_catalog.isfinite(lot.received_at)
  ) then
    raise exception using
      errcode = '22023',
      message = 'Historische Bestandslose mit nicht-endlichem Empfangszeitpunkt müssen vor der Finalisierung manuell geprüft werden.';
  end if;

  perform movement.id
  from public.stock_movements as movement
  join public.stock_lots as lot on lot.id = movement.stock_lot_id
  left join public.purchase_lines as linked_line
    on linked_line.id = lot.purchase_line_id
  where lot.purchase_id = p_purchase_id
    or linked_line.purchase_id = p_purchase_id
  order by movement.created_at, movement.id
  for update of movement;

  if exists (
    select 1
    from public.inventory_items as item
    left join public.purchase_lines as linked_line
      on linked_line.id = coalesce(item.purchase_line_id, item.source_package_line_id)
    where (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and (
        item.workspace_id <> p_workspace_id
        or item.purchase_id is distinct from p_purchase_id
        or (item.purchase_line_id is null and item.source_package_line_id is null)
        or linked_line.id is null
        or linked_line.workspace_id <> p_workspace_id
        or linked_line.purchase_id <> p_purchase_id
        or linked_line.line_kind <> 'individual'
      )
  ) or exists (
    select 1
    from public.stock_lots as lot
    left join public.purchase_lines as linked_line
      on linked_line.id = lot.purchase_line_id
    where (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and (
        lot.workspace_id <> p_workspace_id
        or lot.purchase_id <> p_purchase_id
        or linked_line.id is null
        or linked_line.workspace_id <> p_workspace_id
        or linked_line.purchase_id <> p_purchase_id
        or linked_line.line_kind <> 'quantity'
        or lot.catalog_product_id <> linked_line.catalog_product_id
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der vorhandene Bestand ist nicht konsistent mit den Einkaufspositionen.';
  end if;

  if exists (
    select 1
    from public.stock_movements as movement
    join public.stock_lots as lot on lot.id = movement.stock_lot_id
    where lot.purchase_id = p_purchase_id
      and (
        movement.workspace_id <> p_workspace_id
        or movement.direction <> 'in'
        or movement.reason <> 'receipt'
        or movement.sale_line_id is not null
        or movement.quantity <> lot.received_quantity
      )
  ) or exists (
    select 1
    from public.stock_movements as movement
    join public.stock_lots as lot on lot.id = movement.stock_lot_id
    where lot.purchase_id = p_purchase_id
    group by movement.stock_lot_id
    having pg_catalog.count(*) > 1
  ) then
    raise exception using
      errcode = '22023',
      message = 'Vorhandene Receipt-Bewegungen müssen exakt zum Bestandslos passen.';
  end if;

  if exists (
    select 1
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.purchase_id = p_purchase_id
      and (
        (
          line.line_kind = 'individual' and not line.is_package and line.position_kind = 'stock'
          and line.received_quantity <> (
            select pg_catalog.count(*)::integer
            from public.inventory_items as item
            where item.workspace_id = p_workspace_id
              and item.purchase_id = p_purchase_id
              and item.purchase_line_id = line.id
          )
        )
        or (
          line.line_kind = 'quantity'
          and line.received_quantity <> (
            select coalesce(pg_catalog.sum(lot.received_quantity), 0)::integer
            from public.stock_lots as lot
            where lot.workspace_id = p_workspace_id
              and lot.purchase_id = p_purchase_id
              and lot.purchase_line_id = line.id
          )
        )
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'Empfangsmengen und vorhandener Bestand stimmen vor der Finalisierung nicht überein.';
  end if;

  if exists (
    select 1
    from public.inventory_items as item
    where item.workspace_id = p_workspace_id
      and item.purchase_id = p_purchase_id
      and item.status not in ('received', 'needs_review', 'researched', 'ready')
  ) then
    raise exception using
      errcode = '22023',
      message = 'Nur unbearbeitete Einzelstücke können finalisiert werden.';
  end if;

  if exists (
    select 1
    from public.stock_lots as lot
    where lot.workspace_id = p_workspace_id
      and lot.purchase_id = p_purchase_id
      and (
        lot.remaining_quantity <> lot.received_quantity
        or exists (
          select 1
          from public.sale_line_lot_allocations as allocation
          where allocation.workspace_id = p_workspace_id
            and allocation.stock_lot_id = lot.id
        )
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'Bereits verwendete Bestandslose verhindern die Finalisierung.';
  end if;

  v_costing_plan := public.build_purchase_costing_plan(
    p_workspace_id,
    p_purchase_id
  );
  v_goods_cents := (v_costing_plan ->> 'goodsCents')::bigint;
  v_total_cents := (v_costing_plan ->> 'totalCents')::bigint;
  v_allocated_cents := (v_costing_plan ->> 'allocatedCents')::bigint;

  select
    pg_catalog.array_agg((line_plan.value ->> 'additionalCents')::bigint order by line_plan.ordinality),
    pg_catalog.array_agg((line_plan.value ->> 'totalCents')::bigint order by line_plan.ordinality)
  into v_line_additional_shares, v_line_total_shares
  from pg_catalog.jsonb_array_elements(v_costing_plan -> 'lines')
    with ordinality as line_plan(value, ordinality);

  for v_line_position in 1..v_line_count loop
    v_line_plan := v_costing_plan -> 'lines' -> (v_line_position - 1);

    select line.*
    into v_line
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.id = v_line_ids[v_line_position];

    select pg_catalog.array_agg(unit_share.value::bigint order by unit_share.ordinality)
    into v_unit_shares
    from pg_catalog.jsonb_array_elements_text(v_line_plan -> 'unitTotalCents')
      with ordinality as unit_share(value, ordinality);
    select pg_catalog.array_agg(pg_catalog.round(unit_share.value::numeric / 100, 2) order by unit_share.ordinality)
    into v_tax_unit_costs
    from pg_catalog.jsonb_array_elements_text(nullif(v_line_plan -> 'unitTaxPurchaseCents', 'null'::jsonb))
      with ordinality as unit_share(value, ordinality);

    if v_line.is_package or v_line.position_kind = 'free' then
      -- Der bezahlte Paketpreis bleibt an der Position, ohne verkäuflichen Platzhalter.
      null;
    elsif v_line.line_kind = 'individual' then
      perform item.id
      from public.inventory_items as item
      where item.workspace_id = p_workspace_id
        and item.purchase_line_id = v_line.id
      order by item.created_at, item.id
      for update;

      if exists (
        select 1
        from public.inventory_items as item
        where item.workspace_id = p_workspace_id
          and item.purchase_line_id = v_line.id
          and (
            item.purchase_id is distinct from p_purchase_id
            or item.status not in ('received', 'needs_review', 'researched', 'ready')
          )
      ) then
        raise exception using
          errcode = '22023',
          message = 'Nur unbearbeitete Einzelstücke können finalisiert werden.';
      end if;

      select pg_catalog.array_agg(item.id order by item.created_at, item.id)
      into v_existing_item_ids
      from public.inventory_items as item
      where item.workspace_id = p_workspace_id
        and item.purchase_line_id = v_line.id;

      v_existing_count := coalesce(pg_catalog.cardinality(v_existing_item_ids), 0);
      if v_existing_count > v_line.ordered_quantity then
        raise exception using
          errcode = '22023',
          message = 'Die Zahl erfasster Einzelstücke überschreitet die Positionsmenge.';
      end if;

      for v_item_position in 1..v_line.ordered_quantity loop
        if v_item_position <= v_existing_count then
          update public.inventory_items
          set allocated_purchase_cost = v_unit_shares[v_item_position]::numeric / 100,
              tax_purchase_cost = v_tax_unit_costs[v_item_position],
              ean = coalesce(v_line.ean_snapshot, ean),
              expected_value = coalesce(expected_value, v_line.estimated_market_value),
              status = 'ready',
              updated_at = v_finalized_at
          where id = v_existing_item_ids[v_item_position]
            and workspace_id = p_workspace_id;
        else
          insert into public.inventory_items (
            workspace_id,
            purchase_id,
            purchase_line_id,
            title,
            ean,
            condition,
            status,
            allocated_purchase_cost,
            tax_purchase_cost,
            expected_value
          ) values (
            p_workspace_id,
            p_purchase_id,
            v_line.id,
            v_line.title_snapshot,
            v_line.ean_snapshot,
            case
              when v_line.condition_snapshot in (
                'new', 'like_new', 'very_good', 'used', 'heavily_used', 'defective'
              ) then v_line.condition_snapshot
              else 'used'
            end,
            'ready',
            v_unit_shares[v_item_position]::numeric / 100,
            v_tax_unit_costs[v_item_position],
            v_line.estimated_market_value
          );
        end if;
      end loop;
    else
      perform lot.id
      from public.stock_lots as lot
      where lot.workspace_id = p_workspace_id
        and lot.purchase_line_id = v_line.id
      order by lot.received_at, lot.id
      for update;

      if exists (
        select 1
        from public.stock_lots as lot
        where lot.workspace_id = p_workspace_id
          and lot.purchase_line_id = v_line.id
          and (
            lot.purchase_id <> p_purchase_id
            or lot.catalog_product_id <> v_line.catalog_product_id
            or lot.remaining_quantity <> lot.received_quantity
            or exists (
              select 1
              from public.stock_movements as movement
              where movement.workspace_id = p_workspace_id
                and movement.stock_lot_id = lot.id
                and (
                  movement.direction <> 'in'
                  or movement.reason <> 'receipt'
                )
            )
            or exists (
              select 1
              from public.sale_line_lot_allocations as allocation
              where allocation.workspace_id = p_workspace_id
                and allocation.stock_lot_id = lot.id
            )
          )
      ) then
        raise exception using
          errcode = '22023',
          message = 'Bereits verwendete Bestandslose verhindern die Finalisierung.';
      end if;

      select
        pg_catalog.count(*)::integer,
        coalesce(pg_catalog.sum(lot.received_quantity), 0)::integer
      into v_existing_count, v_existing_lot_quantity
      from public.stock_lots as lot
      where lot.workspace_id = p_workspace_id
        and lot.purchase_line_id = v_line.id;

      if v_existing_lot_quantity > v_line.ordered_quantity then
        raise exception using
          errcode = '22023',
          message = 'Die vorhandene Losmenge überschreitet die Positionsmenge.';
      end if;

      v_unit_offset := 0;
      for v_existing_lot in
        select lot.*
        from public.stock_lots as lot
        where lot.workspace_id = p_workspace_id
          and lot.purchase_line_id = v_line.id
        order by lot.received_at, lot.id
        for update
      loop
        select coalesce(pg_catalog.sum(v_unit_shares[unit_position]), 0)::bigint
        into v_lot_total_cents
        from pg_catalog.generate_series(
          v_unit_offset + 1,
          v_unit_offset + v_existing_lot.received_quantity
        ) as unit_position;

        v_unit_offset := v_unit_offset + v_existing_lot.received_quantity;

        update public.stock_lots
        set unit_cost = (
          v_lot_total_cents::numeric
          / v_existing_lot.received_quantity
          / 100
        )
        , unit_tax_purchase_cost = (select pg_catalog.avg(value) from pg_catalog.unnest(v_tax_unit_costs[(v_unit_offset - v_existing_lot.received_quantity + 1):v_unit_offset]) as value),
          remaining_tax_unit_costs = v_tax_unit_costs[(v_unit_offset - v_existing_lot.received_quantity + 1):v_unit_offset],
          remaining_unit_costs = (select pg_catalog.array_agg(pg_catalog.round(value::numeric / 100, 2) order by ordinality)
            from pg_catalog.unnest(v_unit_shares[(v_unit_offset - v_existing_lot.received_quantity + 1):v_unit_offset]) with ordinality as unit(value, ordinality))
        where id = v_existing_lot.id
          and workspace_id = p_workspace_id;

        if (
          select pg_catalog.round(lot.unit_cost * lot.received_quantity, 2)
          from public.stock_lots as lot
          where lot.id = v_existing_lot.id
            and lot.workspace_id = p_workspace_id
        ) <> v_lot_total_cents::numeric / 100 then
          raise exception using
            errcode = '22023',
            message = 'Die Loskosten lassen sich nicht centgenau speichern.';
        end if;

        select pg_catalog.count(*)::integer
        into v_movement_count
        from public.stock_movements as movement
        where movement.workspace_id = p_workspace_id
          and movement.stock_lot_id = v_existing_lot.id;

        if v_movement_count > 1 then
          raise exception using
            errcode = '22023',
            message = 'Ein Bestandslos besitzt mehrere Eingangsbewegungen und kann nicht automatisch umgebaut werden.';
        end if;

        if v_movement_count = 0 then
          insert into public.stock_movements (
            workspace_id,
            stock_lot_id,
            direction,
            quantity,
            reason
          ) values (
            p_workspace_id,
            v_existing_lot.id,
            'in',
            v_existing_lot.received_quantity,
            'receipt'
          );
        end if;
      end loop;

      if v_unit_offset < pg_catalog.cardinality(v_unit_shares) then
        select pg_catalog.max(lot.received_at)
        into v_latest_received_at
        from public.stock_lots as lot
        where lot.workspace_id = p_workspace_id
          and lot.purchase_line_id = v_line.id;

        if v_latest_received_at is null then
          v_next_received_at := v_finalized_at;
        elsif not pg_catalog.isfinite(v_latest_received_at)
          or v_latest_received_at >= '294276-12-31 23:59:59.999999+00'::timestamptz then
          raise exception using
            errcode = '22023',
            message = 'Für neue Bestandslose ist kein späterer endlicher Empfangszeitpunkt verfügbar.';
        else
          v_next_received_at := greatest(
            v_finalized_at,
            v_latest_received_at + interval '1 microsecond'
          );
        end if;
      end if;

      v_suffix_position := 0;

      for v_cohort in
        select
          share.value as unit_cost_cents,
          v_tax_unit_costs[share.ordinality] as tax_unit_cost,
          pg_catalog.count(*)::integer as quantity,
          pg_catalog.min(share.ordinality) as first_position
        from pg_catalog.unnest(v_unit_shares)
          with ordinality as share(value, ordinality)
        where share.ordinality > v_unit_offset
        group by share.value, v_tax_unit_costs[share.ordinality]
        order by pg_catalog.min(share.ordinality)
      loop
        if v_suffix_position > 0 then
          if not pg_catalog.isfinite(v_next_received_at)
            or v_next_received_at >= '294276-12-31 23:59:59.999999+00'::timestamptz then
            raise exception using
              errcode = '22023',
              message = 'Für neue Bestandslose ist kein späterer endlicher Empfangszeitpunkt verfügbar.';
          end if;

          v_next_received_at := v_next_received_at + interval '1 microsecond';
        end if;

        v_suffix_position := v_suffix_position + 1;

        insert into public.stock_lots (
          workspace_id,
          purchase_id,
          purchase_line_id,
          catalog_product_id,
          received_quantity,
          remaining_quantity,
          unit_cost,
          unit_tax_purchase_cost,
          remaining_tax_unit_costs,
          remaining_unit_costs,
          received_at
        ) values (
          p_workspace_id,
          p_purchase_id,
          v_line.id,
          v_line.catalog_product_id,
          v_cohort.quantity,
          v_cohort.quantity,
          v_cohort.unit_cost_cents::numeric / 100,
          v_cohort.tax_unit_cost,
          case when v_cohort.tax_unit_cost is null then null else pg_catalog.array_fill(v_cohort.tax_unit_cost, array[v_cohort.quantity]) end,
          pg_catalog.array_fill(pg_catalog.round(v_cohort.unit_cost_cents::numeric / 100, 2), array[v_cohort.quantity]),
          v_next_received_at
        ) returning id into v_stock_lot_id;

        insert into public.stock_movements (
          workspace_id,
          stock_lot_id,
          direction,
          quantity,
          reason
        ) values (
          p_workspace_id,
          v_stock_lot_id,
          'in',
          v_cohort.quantity,
          'receipt'
        );
      end loop;
    end if;

    update public.purchase_lines
    set allocated_additional_cost =
          v_line_additional_shares[v_line_position]::numeric / 100,
        allocated_total_cost = v_line_total_shares[v_line_position]::numeric / 100,
        received_quantity = case when position_kind = 'free' then received_quantity else ordered_quantity end,
        updated_at = v_finalized_at
    where workspace_id = p_workspace_id
      and id = v_line.id;
  end loop;

  if exists (
    select 1
    from public.inventory_items as item
    left join public.purchase_lines as linked_line
      on linked_line.id = coalesce(item.purchase_line_id, item.source_package_line_id)
    where (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and (
        item.workspace_id <> p_workspace_id
        or item.purchase_id is distinct from p_purchase_id
        or (item.purchase_line_id is null and item.source_package_line_id is null)
        or linked_line.id is null
        or linked_line.workspace_id <> p_workspace_id
        or linked_line.purchase_id <> p_purchase_id
        or linked_line.line_kind <> 'individual'
      )
  ) or exists (
    select 1
    from public.stock_lots as lot
    left join public.purchase_lines as linked_line
      on linked_line.id = lot.purchase_line_id
    where (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and (
        lot.workspace_id <> p_workspace_id
        or lot.purchase_id <> p_purchase_id
        or linked_line.id is null
        or linked_line.workspace_id <> p_workspace_id
        or linked_line.purchase_id <> p_purchase_id
        or linked_line.line_kind <> 'quantity'
        or lot.catalog_product_id <> linked_line.catalog_product_id
      )
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'Der Bestand ist nach der Finalisierung strukturell inkonsistent.';
  end if;

  if exists (
    select 1
    from public.stock_lots as lot
    where lot.workspace_id = p_workspace_id
      and lot.purchase_id = p_purchase_id
      and lot.unit_cost is null
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'Nach der Finalisierung müssen alle Bestandslose bekannte Kosten besitzen.';
  end if;

  if exists (
    select 1
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.purchase_id = p_purchase_id
      and (
        (line.position_kind = 'stock' and line.received_quantity <> line.ordered_quantity)
        or line.allocated_additional_cost > line.allocated_total_cost
        or (
          line.line_kind = 'individual' and not line.is_package and line.position_kind = 'stock'
          and (
            line.ordered_quantity <> (
              select pg_catalog.count(*)::integer
              from public.inventory_items as item
              where item.workspace_id = p_workspace_id
                and item.purchase_id = p_purchase_id
                and item.purchase_line_id = line.id
            )
            or line.allocated_total_cost * 100 <> (
              select coalesce(
                pg_catalog.sum(item.allocated_purchase_cost * 100),
                0
              )
              from public.inventory_items as item
              where item.workspace_id = p_workspace_id
                and item.purchase_id = p_purchase_id
                and item.purchase_line_id = line.id
            )
          )
        )
        or (
          line.line_kind = 'quantity'
          and (
            line.ordered_quantity <> (
              select coalesce(pg_catalog.sum(lot.received_quantity), 0)::integer
              from public.stock_lots as lot
              where lot.workspace_id = p_workspace_id
                and lot.purchase_id = p_purchase_id
                and lot.purchase_line_id = line.id
            )
            or line.ordered_quantity <> (
              select coalesce(pg_catalog.sum(lot.remaining_quantity), 0)::integer
              from public.stock_lots as lot
              where lot.workspace_id = p_workspace_id
                and lot.purchase_id = p_purchase_id
                and lot.purchase_line_id = line.id
            )
            or line.allocated_total_cost * 100 <> (
              select coalesce(
                pg_catalog.sum(
                  (pg_catalog.round(lot.received_quantity * lot.unit_cost, 2) * 100)::bigint
                ),
                0
              )
              from public.stock_lots as lot
              where lot.workspace_id = p_workspace_id
                and lot.purchase_id = p_purchase_id
                and lot.purchase_line_id = line.id
            )
          )
        )
      )
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'Positionskosten und Bestand reconciliieren nach der Finalisierung nicht exakt.';
  end if;

  if exists (
    select 1
    from public.stock_lots as lot
    where lot.workspace_id = p_workspace_id
      and lot.purchase_id = p_purchase_id
      and (
        select pg_catalog.count(*)
        from public.stock_movements as movement
        where movement.workspace_id = p_workspace_id
          and movement.stock_lot_id = lot.id
          and movement.direction = 'in'
          and movement.reason = 'receipt'
          and movement.quantity = lot.received_quantity
      ) <> 1
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'Bestandslose und Receipt-Bewegungen reconciliieren nach der Finalisierung nicht exakt.';
  end if;

  select (
    coalesce((
      select pg_catalog.sum(item.allocated_purchase_cost * 100)
      from public.inventory_items as item
      where item.workspace_id = p_workspace_id
        and item.purchase_id = p_purchase_id
    ), 0)
    + coalesce((
      select pg_catalog.sum(
        (pg_catalog.round(lot.received_quantity * lot.unit_cost, 2) * 100)::bigint
      )
      from public.stock_lots as lot
      where lot.workspace_id = p_workspace_id
        and lot.purchase_id = p_purchase_id
    ), 0)
    + coalesce((
      select pg_catalog.sum(line.allocated_total_cost * 100)
      from public.purchase_lines as line
      where line.workspace_id = p_workspace_id and line.purchase_id = p_purchase_id and (line.is_package or line.position_kind = 'free')
    ), 0)
  )::bigint
  into v_inventory_cents;

  if v_inventory_cents <> v_total_cents then
    raise exception using
      errcode = 'P0001',
      message = 'Der gesamte Einkaufsbestand reconciliiert nicht mit den Einkaufsgesamtkosten.';
  end if;

  update public.inventory_items
  set status = 'ready', updated_at = v_finalized_at
  where workspace_id = p_workspace_id and purchase_id = p_purchase_id
    and source_package_line_id is not null and status in ('received', 'needs_review', 'researched');

  update public.purchases
  set purchase_price = pg_catalog.round(v_goods_cents::numeric / 100, 2),
      total_purchase_cost = v_total_cents::numeric / 100,
      entry_status = 'finalized',
      finalized_at = v_finalized_at,
      finalized_by = v_actor_id,
      updated_at = v_finalized_at
  where workspace_id = p_workspace_id
    and id = p_purchase_id;

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    changes
  ) values (
    p_workspace_id,
    'purchase',
    p_purchase_id,
    'purchase_finalized',
    v_actor_id,
    pg_catalog.jsonb_build_object(
      'purchase_price', pg_catalog.jsonb_build_object(
        'before', v_purchase.purchase_price,
        'after', v_goods_cents::numeric / 100
      ),
      'total_purchase_cost', pg_catalog.jsonb_build_object(
        'before', v_purchase.total_purchase_cost,
        'after', v_total_cents::numeric / 100
      ),
      'allocated_total_cost', pg_catalog.jsonb_build_object(
        'before', 0,
        'after', v_allocated_cents::numeric / 100
      ),
      'entry_status', pg_catalog.jsonb_build_object(
        'before', v_purchase.entry_status,
        'after', 'finalized'
      )
    )
  ) returning id into v_event_id;

  return pg_catalog.jsonb_build_object(
    'purchaseId', p_purchase_id,
    'totalPurchaseCost', v_total_cents::numeric / 100,
    'allocatedTotalCost', v_allocated_cents::numeric / 100,
    'entryStatus', 'finalized',
    'eventId', v_event_id
  );
end;
$function$;

create or replace function public.get_number_settings (
  p_workspace_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  if (select auth.uid()) is null or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  return jsonb_build_object('can_edit',(select public.can_administer_workspace(p_workspace_id)),
    'timezone',(select numbering_timezone from public.workspaces where id=p_workspace_id),
    'series',coalesce((select jsonb_agg(to_jsonb(s) order by s.entity_type) from public.number_series s where s.workspace_id=p_workspace_id),'[]'::jsonb));
end;
$function$;

create or replace function public.get_purchase_sale_history_state (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  returns text
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  if (select auth.uid()) is null
    or p_workspace_id is null
    or p_purchase_id is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if not exists (
    select 1
    from public.purchases as purchase
    where purchase.workspace_id = p_workspace_id
      and purchase.id = p_purchase_id
  ) then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if exists (
    select 1
    from public.inventory_items as item
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = item.workspace_id
      and linked_line.id = item.purchase_line_id
    where item.workspace_id = p_workspace_id
      and (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
      and item.status = 'sold'
      and not exists (
        select 1
        from public.sale_lines as sale_line
        where sale_line.workspace_id = p_workspace_id
          and sale_line.inventory_item_id = item.id
      )
  ) then
    return 'review_required';
  end if;

  if exists (
    select 1
    from public.sale_lines as sale_line
    join public.inventory_items as item
      on item.workspace_id = sale_line.workspace_id
      and item.id = sale_line.inventory_item_id
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = item.workspace_id
      and linked_line.id = item.purchase_line_id
    where sale_line.workspace_id = p_workspace_id
      and (
        item.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
  ) or exists (
    select 1
    from public.sale_line_lot_allocations as allocation
    join public.stock_lots as lot
      on lot.workspace_id = allocation.workspace_id
      and lot.id = allocation.stock_lot_id
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = lot.workspace_id
      and linked_line.id = lot.purchase_line_id
    where allocation.workspace_id = p_workspace_id
      and (
        lot.purchase_id = p_purchase_id
        or linked_line.purchase_id = p_purchase_id
      )
  ) or exists (
    select 1 from public.sale_lines as sale_line
    where sale_line.workspace_id=p_workspace_id and sale_line.purchase_id=p_purchase_id
      and sale_line.position_kind='free'
  ) then
    return 'recorded';
  end if;

  return 'none';
end;
$function$;

create or replace function public.get_workspace_company_settings (
  p_workspace_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare
  v_profile public.workspace_company_profiles;
  v_tax_mode text;
begin
  if (select auth.uid()) is null
    or p_workspace_id is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  select * into v_profile
  from public.workspace_company_profiles
  where workspace_id = p_workspace_id;

  if not found then
    raise exception using errcode = '55000', message = 'Unternehmensprofil fehlt.';
  end if;

  select tax_mode into v_tax_mode
  from public.workspaces
  where id = p_workspace_id;

  return pg_catalog.jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'tax_mode', v_tax_mode,
    'can_edit', (select public.can_administer_workspace(p_workspace_id))
  );
end;
$function$;

create or replace function public.get_workspace_shop_state (
  p_workspace_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare result jsonb;
begin
  if (select auth.uid()) is null or not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  select pg_catalog.jsonb_build_object('workspace_id',id,'shop_enabled',shop_enabled,
    'shop_entitled',shop_entitled,'shop_version',shop_version) into result
    from public.workspaces where id=p_workspace_id;
  return result;
end;
$function$;

create or replace function public.guard_sale_purchase_reference()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
begin
  if tg_op='UPDATE' and new.purchase_id is distinct from old.purchase_id then
    raise exception using errcode='22023',message='Die gebuchte Einkaufszuordnung kann nicht direkt überschrieben werden.';
  end if;
  if new.purchase_id is not null and (new.position_kind <> 'free' or not exists (
    select 1 from public.purchases where id = new.purchase_id and workspace_id = new.workspace_id and entry_status = 'finalized'
  )) then
    raise exception using errcode = '22023', message = 'Bitte wähle einen abgeschlossenen Einkauf dieses Kontos.';
  end if;
  return new;
end;
$function$;

create or replace function public.handle_new_user()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  new_ws_id uuid;
  v_beta_application_id uuid;
  v_granted_days integer;
  v_application_id_text text := new.raw_user_meta_data->>'beta_application_id';
begin
  if v_application_id_text is not null then
    if v_application_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'Ungültige Beta-Bewerbung' using errcode='42501'; end if;
    perform 1 from public.beta_applications as application where application.id=v_application_id_text::uuid
      and application.status='accepted' and application.revoked_at is null
      and application.auth_user_id is null and lower(application.email)=lower(new.email)
      and (application.registration_link_kind='legacy' or exists(select 1 from public.beta_lifecycle_operations
        where application_id=application.id and action='invite' and status='processing' and lease_expires_at>now())) for update;
    if not found then raise exception 'Beta-Freigabe ist nicht mehr gültig' using errcode='42501'; end if;
  end if;
  -- Eingeladene Teammitglieder treten einem bestehenden Konto bei und erhalten kein eigenes.
  if new.raw_user_meta_data->>'team_invitation' = 'true' then
    if v_application_id_text is not null or not exists(select 1 from public.team_invitations
      where email=lower(new.email) and accepted_at is null and revoked_at is null and expires_at>now()) then
      raise exception 'Team-Einladung ist ungültig oder abgelaufen' using errcode='42501'; end if;
    insert into public.profiles (id, email, full_name)
    values (new.id, new.email, coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1)));
    return new;
  end if;
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', 'Reseller'));

  insert into public.workspaces (name, min_roi_percent, min_profit_amount)
  values ('Mein Konto', 30.0, 15.0)
  returning id into new_ws_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_ws_id, new.id, 'owner');

  insert into public.workspace_company_profiles(workspace_id)
  values (new_ws_id);

  insert into public.sources (workspace_id, name, is_default)
  values
    (new_ws_id, 'Kleinanzeigen', true),
    (new_ws_id, 'eBay', false),
    (new_ws_id, 'Vinted', false),
    (new_ws_id, 'Flohmarkt', false),
    (new_ws_id, 'meinePacks', false),
    (new_ws_id, 'B-Stock / Retouren', false),
    (new_ws_id, 'Grosshaendler / Palette', false);

  if v_application_id_text is not null
     and v_application_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    v_beta_application_id := v_application_id_text::uuid;

    update public.beta_applications
    set auth_user_id = new.id
    where id = v_beta_application_id
      and status = 'accepted'
      and lower(email) = lower(new.email)
      and (auth_user_id is null or auth_user_id = new.id)
    returning id, granted_days
    into v_beta_application_id, v_granted_days;

    if found then
      insert into public.workspace_licenses (
        workspace_id,
        beta_application_id,
        access_source,
        status,
        granted_days
      ) values (
        new_ws_id,
        v_beta_application_id,
        'beta',
        'pending',
        v_granted_days
      )
      on conflict (workspace_id) do nothing;
    end if;
  end if;

  return new;
end;
$function$;

create or replace function public.kleinanzeigen_connect_account (
  p_workspace_id        uuid,
  p_external_account_id text,
  p_display_name        text,
  p_account_type        text,
  p_installation_id     uuid,
  p_token_hash          text,
  p_can_publish         boolean default false
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_connection public.kleinanzeigen_connections; v_grant public.kleinanzeigen_local_grants;
begin
 if not public.marketplace_can_manage(p_workspace_id)
   or not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid()))
   or not public.marketplace_local_extension_user_valid((select auth.uid())) then
   raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501';
 end if;
 if p_external_account_id is null or p_external_account_id !~ '^[1-9][0-9]{0,31}$'
   or p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120
   or p_account_type is null or p_account_type not in ('private','commercial','unknown')
   or p_installation_id is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
   or p_can_publish is null then raise exception 'Ungültige Kontobindung.' using errcode='22023'; end if;
 -- Dieselbe externe Identität im Workspace wird auch bei paralleler Erstbindung serialisiert.
 perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':kleinanzeigen:' || p_external_account_id,0));
 select * into v_connection from public.kleinanzeigen_connections where workspace_id=p_workspace_id and external_account_id=p_external_account_id for update;
 if not found then
   insert into public.kleinanzeigen_connections(workspace_id,external_account_id,display_name,account_type,created_by)
   values(p_workspace_id,p_external_account_id,btrim(p_display_name),p_account_type,(select auth.uid())) returning * into v_connection;
 end if;
 select * into v_grant from public.kleinanzeigen_local_grants where workspace_id=p_workspace_id and connection_id=v_connection.id for update;
 if found and v_grant.revoked_at is null and v_grant.expires_at>clock_timestamp() then
   if v_grant.approved_by is distinct from (select auth.uid()) or v_grant.installation_id<>p_installation_id or v_grant.token_hash<>p_token_hash or v_grant.can_publish<>p_can_publish then
     raise exception 'Dieses Konto ist bereits an eine aktive Installation gebunden.' using errcode='55P03';
   end if;
 else
   insert into public.kleinanzeigen_local_grants(workspace_id,connection_id,approved_by,installation_id,token_hash,expires_at,can_publish)
   values(p_workspace_id,v_connection.id,(select auth.uid()),p_installation_id,p_token_hash,clock_timestamp()+interval '24 hours',p_can_publish)
   on conflict(workspace_id,connection_id) do update set approved_by=excluded.approved_by,installation_id=excluded.installation_id,
    token_hash=excluded.token_hash,expires_at=excluded.expires_at,revoked_at=null,can_publish=excluded.can_publish,last_seen_at=null,
    grant_generation=public.kleinanzeigen_local_grants.grant_generation+1 returning * into v_grant;
   update public.kleinanzeigen_connections set status='needs_login',quota_used=null,quota_observed_at=null where id=v_connection.id returning * into v_connection;
 end if;
 -- Erst nach Prüfung einer bestehenden aktiven Installation bestätigte Metadaten übernehmen.
 if v_connection.display_name is distinct from btrim(p_display_name) or v_connection.account_type is distinct from p_account_type then
  update public.kleinanzeigen_connections set display_name=btrim(p_display_name),account_type=p_account_type where workspace_id=p_workspace_id and id=v_connection.id returning * into v_connection;
 end if;
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',v_connection.id::text,'externalAccountId',v_connection.external_account_id,
  'displayName',v_connection.display_name,'accountType',v_connection.account_type,'status',v_connection.status,
  'generation',v_grant.grant_generation,'expiresAt',v_grant.expires_at,'canPublish',v_grant.can_publish);
end;
$function$;

create or replace function public.kleinanzeigen_create_transfer_draft (
  p_workspace_id         uuid,
  p_target_connection_id bigint,
  p_source_reference     jsonb,
  p_content              jsonb,
  p_request_id           uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_content jsonb;v_source public.marketplace_account_entries;v_account public.marketplace_connections;v_listing public.listings;v_fingerprint text;
begin
 if not public.marketplace_can_manage(p_workspace_id) or not public.marketplace_sync_authorization_valid(p_workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diesen Transfer.' using errcode='42501';end if;
 perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;
 if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501';end if;
 if p_request_id is null or jsonb_typeof(p_source_reference) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_source_reference))<>6 or p_source_reference->>'platform' is distinct from 'vinted' or p_source_reference->>'workspaceId' is distinct from p_workspace_id::text then raise exception 'Ungültiger Quellbezug.' using errcode='22023';end if;
 select * into v_account from public.marketplace_connections where workspace_id=p_workspace_id and id::text=p_source_reference->>'connectionId' and marketplace='vinted' and external_account_id is not null for share;
 if not found then raise exception 'Quellkonto nicht verfuegbar.' using errcode='42501';end if;
 select * into v_source from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id=v_account.id and id::text=p_source_reference->>'entryId' and external_id=p_source_reference->>'externalId' and kind='publication' for share;
 if not found then raise exception 'Quellinserat nicht verfuegbar.' using errcode='42501';end if;
 v_fingerprint:=encode(extensions.digest(public.kleinanzeigen_saved_publication_source(p_workspace_id,v_account.id,v_source.external_id)::text,'sha256'),'hex');
 if v_source.id is null or v_fingerprint is distinct from p_source_reference->>'fingerprint' then raise exception 'Vollständige Quelle nicht bestätigt.' using errcode='42501';end if;
 perform 1 from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_target_connection_id and status<>'disconnected' for share;
 if not found then raise exception 'Zielkonto nicht verfügbar.' using errcode='42501';end if;
 v_content:=public.kleinanzeigen_validate_draft_content(p_content);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text||':ka-draft:'||p_target_connection_id::text||':'||v_account.id::text||':'||v_source.external_id,0));
 select * into v_listing from public.listings where workspace_id=p_workspace_id and transfer_request_id=p_request_id;
 if found then
  if v_listing.target_connection_id<>p_target_connection_id or v_listing.source_reference is distinct from p_source_reference then raise exception 'Request-ID gehört zu anderem Transfer.' using errcode='40001';end if;
  return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
 end if;
 select * into v_listing from public.listings where workspace_id=p_workspace_id and target_connection_id=p_target_connection_id and source_reference=p_source_reference and status<>'ended';
 if found then return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);end if;
 insert into public.listings(workspace_id,target_connection_id,source_reference,transfer_request_id,title,description,price,price_type,shipping_type,shipping_price,postal_code,item_details,category_id,category_fields,schema_revision)
 values(p_workspace_id,p_target_connection_id,p_source_reference,p_request_id,v_content->>'title',v_content->>'description',(v_content->>'price')::numeric,v_content->>'priceType',v_content->>'shippingType',(v_content->>'shippingPrice')::numeric,v_content->>'postalCode',v_content->'itemDetails',v_content->>'categoryId',v_content->'categoryFields',v_content->>'schemaRevision') returning * into v_listing;
 return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
end;
$function$;

create or replace function public.kleinanzeigen_prepare_listing_job (
  p_workspace_id      uuid,
  p_connection_id     bigint,
  p_draft_id          uuid,
  p_expected_revision bigint,
  p_user_id           uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_connection public.kleinanzeigen_connections;v_grant public.kleinanzeigen_local_grants;v_listing public.listings;v_schema public.kleinanzeigen_form_schemas;v_images jsonb;v_content jsonb;v_field jsonb;v_key text;v_value text;v_methods jsonb;v_shipping jsonb;v_method jsonb;
begin
 if not public.marketplace_sync_authorization_valid(p_workspace_id,p_user_id) or not public.marketplace_local_extension_user_valid(p_user_id) then raise exception 'Veröffentlichung nicht freigegeben.' using errcode='42501';end if;
 perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501';end if;
 select * into v_connection from public.kleinanzeigen_connections where workspace_id=p_workspace_id and id=p_connection_id and status='connected' and account_type='private' for update;
 if not found then raise exception 'Privates Zielkonto nicht verfügbar.' using errcode='42501';end if;
 select * into v_grant from public.kleinanzeigen_local_grants where workspace_id=p_workspace_id and connection_id=p_connection_id and approved_by=p_user_id and can_publish and revoked_at is null and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Ausdrückliche lokale Veröffentlichungsfreigabe fehlt.' using errcode='42501';end if;
 select * into v_listing from public.listings where workspace_id=p_workspace_id and id=p_draft_id and target_connection_id=p_connection_id and source_reference is not null for update;
 if not found then raise exception 'Entwurf nicht verfügbar.' using errcode='42501';end if;
 if v_listing.revision is distinct from p_expected_revision then raise exception 'Entwurf inzwischen geändert.' using errcode='40001';end if;
 if v_listing.status<>'prepared' or not v_listing.transfer_images_complete or not v_listing.image_selection_saved or v_listing.postal_code is null or v_listing.price<>trunc(v_listing.price) or v_listing.price>99999999 or char_length(btrim(v_listing.description))=0 or v_listing.shipping_type not in ('pickup','both') or v_listing.shipping_price is not null then raise exception 'Zielfassung noch nicht vollständig geprüft.' using errcode='22023';end if;
 if not exists(select 1 from public.marketplace_account_entries where workspace_id=p_workspace_id and connection_id::text=v_listing.source_reference->>'connectionId' and id::text=v_listing.source_reference->>'entryId' and external_id=v_listing.source_reference->>'externalId' and kind='publication') then raise exception 'Quellbezug nicht mehr bestätigt.' using errcode='42501';end if;
 select * into v_schema from public.kleinanzeigen_form_schemas where workspace_id=p_workspace_id and connection_id=p_connection_id and category_path=v_listing.category_id and schema_revision=v_listing.schema_revision and grant_generation=v_grant.grant_generation and observed_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds';
 if not found or split_part(v_schema.category_path,'/',1)<>'153' then raise exception 'Aktuelle Bekleidungskategorie fehlt.' using errcode='22023';end if;
 for v_field in select * from jsonb_array_elements(v_schema.provider_schema->'fields') loop
  v_key:=v_field->>'key';v_value:=v_listing.category_fields->>v_key;
  if ((v_field->>'required')::boolean or v_key like '%.condition') and coalesce(btrim(v_value),'')='' then raise exception 'Kategorieangabe fehlt.' using errcode='22023';end if;
  if coalesce(v_value,'')<>'' and (char_length(v_value)>200 or v_field->>'kind'='select' and not exists(select 1 from jsonb_array_elements(v_field->'choices') choice where choice->>'value'=v_value)) then raise exception 'Kategorieangabe nicht angeboten.' using errcode='22023';end if;
 end loop;
 for v_key in select jsonb_object_keys(v_listing.category_fields) loop
  if v_key not in ('ad-shipping-package-size','ad-shipping-options') and not exists(select 1 from jsonb_array_elements(v_schema.provider_schema->'fields') field where field->>'key'=v_key) then raise exception 'Veraltete Kategorieangabe.' using errcode='22023';end if;
 end loop;
 if v_listing.shipping_type='both' then
  select value into v_shipping from jsonb_array_elements(v_schema.provider_schema->'shipping'->'groups') where value->>'value'=v_listing.category_fields->>'ad-shipping-package-size';
  begin v_methods:=(v_listing.category_fields->>'ad-shipping-options')::jsonb;exception when invalid_text_representation then raise exception 'Versandmethoden nicht bestätigt.' using errcode='22023';end;
  if v_shipping is null or jsonb_typeof(v_methods) is distinct from 'array' or jsonb_array_length(v_methods) not between 1 and 20 or (select count(distinct value) from jsonb_array_elements(v_methods))<>jsonb_array_length(v_methods) then raise exception 'Versandmethoden nicht bestätigt.' using errcode='22023';end if;
  for v_method in select * from jsonb_array_elements(v_methods) loop
   if jsonb_typeof(v_method)<>'string' or not exists(select 1 from jsonb_array_elements(v_shipping->'choices') choice where choice->'value'=v_method) then raise exception 'Versandmethode nicht angeboten.' using errcode='22023';end if;
  end loop;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('imageId',image.id,'storagePath',image.storage_path,'fileName',coalesce(image.file_name,'Bild'),'mimeType',object.metadata->>'mimetype','byteSize',(object.metadata->>'size')::bigint,'sortOrder',image.sort_order) order by image.sort_order,image.id),'[]'::jsonb) into v_images from public.listing_images image left join storage.objects object on object.bucket_id='item-media' and object.name=image.storage_path where image.workspace_id=p_workspace_id and image.listing_id=p_draft_id;
 if jsonb_array_length(v_images) not between 1 and 20 or exists(select 1 from jsonb_array_elements(v_images) image where image->>'storagePath' !~ ('^listings/'||p_workspace_id::text||'/'||p_draft_id::text||'/[a-f0-9-]+\.(jpg|jpeg|png|webp)$') or coalesce(image->>'mimeType','') not in ('image/jpeg','image/png','image/webp') or image->>'byteSize' is null or (image->>'byteSize')::bigint not between 1 and 12582912) then raise exception 'Gesicherte Bilder nicht vollständig verfügbar.' using errcode='22023';end if;
 v_content:=jsonb_build_object('title',v_listing.title,'description',v_listing.description,'priceCents',v_listing.price*100,'currency','EUR','priceType',v_listing.price_type,'shippingType',v_listing.shipping_type,'shippingPriceCents',null,'postalCode',v_listing.postal_code,'categoryId',v_listing.category_id,'categoryFields',v_listing.category_fields,'schemaRevision',v_listing.schema_revision);
 return jsonb_build_object('workspaceId',p_workspace_id,'connectionId',p_connection_id::text,'draftId',p_draft_id,'draftRevision',v_listing.revision,'grantGeneration',v_grant.grant_generation,'externalAccountId',v_connection.external_account_id,'content',v_content,'images',v_images);
end;
$function$;

create or replace function public.kleinanzeigen_update_draft (
  p_id                uuid,
  p_expected_revision bigint,
  p_content           jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_listing public.listings;v_content jsonb;
begin
 select * into v_listing from public.listings where id=p_id;
 if not found or v_listing.source_reference is null or not public.marketplace_can_manage(v_listing.workspace_id) or not public.marketplace_sync_authorization_valid(v_listing.workspace_id,(select auth.uid())) or not public.marketplace_local_extension_user_valid((select auth.uid())) then raise exception 'Kein Zugriff auf diese Fassung.' using errcode='42501';end if;
 perform 1 from public.workspaces where id=v_listing.workspace_id and archived_at is null for share;
 if not found then raise exception 'Konto nicht verfügbar.' using errcode='42501';end if;
 select * into v_listing from public.listings where id=p_id for update;
 if p_expected_revision is distinct from v_listing.revision then raise exception 'Die Fassung wurde inzwischen geändert. Lade sie erneut.' using errcode='40001';end if;
 if v_listing.status<>'prepared' then raise exception 'Nur Entwürfe können geändert werden.' using errcode='22023';end if;
 v_content:=public.kleinanzeigen_validate_draft_content(p_content);
 update public.listings set title=v_content->>'title',description=v_content->>'description',price=(v_content->>'price')::numeric,price_type=v_content->>'priceType',shipping_type=v_content->>'shippingType',shipping_price=(v_content->>'shippingPrice')::numeric,postal_code=v_content->>'postalCode',item_details=v_content->'itemDetails',category_id=v_content->>'categoryId',category_fields=v_content->'categoryFields',schema_revision=v_content->>'schemaRevision' where id=p_id returning * into v_listing;
 return to_jsonb(v_listing)||jsonb_build_object('target_connection_id',v_listing.target_connection_id::text);
end;
$function$;

create or replace function public.marketplace_assign_connection_slot()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
begin
  if new.marketplace <> 'vinted' then return new; end if;
  if tg_op = 'UPDATE' and new.workspace_id = old.workspace_id and new.marketplace = old.marketplace then return new; end if;
  -- Dieselbe Sperre schützt bereits Cloudreservierungen und lokale Freigaben.
  perform pg_catalog.pg_advisory_xact_lock(91731, 1);
  if (select count(*) from public.marketplace_connections c
      where c.workspace_id = new.workspace_id and c.marketplace = 'vinted' and c.id <> new.id) >= 10 then
    raise exception 'Du kannst höchstens zehn Vinted-Konten hinzufügen.' using errcode = '54000';
  end if;
  select coalesce(max(c.sort_order), 0) + 1 into new.sort_order
    from public.marketplace_connections c where c.workspace_id = new.workspace_id and c.marketplace = 'vinted' and c.id <> new.id;
  return new;
end;
$function$;

create or replace function public.marketplace_cloud_setup_begin (
  p_workspace_id  uuid,
  p_connection_id uuid,
  p_request_id    uuid,
  p_display_name  text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_setup public.marketplace_cloud_setups; v_connection public.marketplace_connections; v_ip_id bigint; v_generation bigint; v_revoked_at timestamptz;
begin
  perform pg_advisory_xact_lock(91731,1);
  if not public.marketplace_can_manage_cloud(p_workspace_id) or not public.marketplace_local_extension_user_valid((select auth.uid())) then
    raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
  if p_request_id is null or (p_connection_id is null and
    (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120 or p_display_name ~ '[[:cntrl:]]')) then
    raise exception 'Ungültige Kontoeinrichtung' using errcode='22023'; end if;
  select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and requested_by=(select auth.uid()) and request_id=p_request_id;
  if found then
    if (v_setup.is_new_connection and (p_connection_id is not null or v_setup.requested_name is distinct from btrim(p_display_name)))
      or (not v_setup.is_new_connection and v_setup.connection_id is distinct from p_connection_id) then
      raise exception 'Einrichtungskennung bereits verwendet' using errcode='23505'; end if;
    return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
  end if;
  if p_connection_id is not null then
    select * into v_connection from public.marketplace_connections where workspace_id=p_workspace_id and id=p_connection_id and marketplace='vinted' for update;
    if not found or v_connection.status in ('paused','blocked') or v_connection.account_banned then
      raise exception 'Kontozugriff verweigert' using errcode='42501'; end if;
    select * into v_setup from public.marketplace_cloud_setups where workspace_id=p_workspace_id and connection_id=p_connection_id and state<>'cancelled';
    if found then
      if v_setup.requested_by<>(select auth.uid()) then raise exception 'Einrichtung wird bereits bedient' using errcode='55P03'; end if;
      return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
    end if;
    if exists(select 1 from public.marketplace_browser_sessions where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('active','stopping')) then
      raise exception 'Browsersitzung muss zuerst beendet werden' using errcode='55P03'; end if;
    -- Nur ein gerade laufender Versand sperrt; alte ungeklärte Nachrichten bleiben unverändert im Verlauf.
    perform public.marketplace_local_message_expire_leases(p_workspace_id,p_connection_id);
    if exists(select 1 from public.marketplace_operations where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('queued','running','outcome_unknown'))
      or exists(select 1 from public.marketplace_local_message_outbox where workspace_id=p_workspace_id and connection_id=p_connection_id and state in ('claimed','sending')) then
      raise exception 'Laufende oder ungeklärte Aktion verhindert den Wechsel' using errcode='55P03'; end if;
    select grant_generation,revoked_at into v_generation,v_revoked_at from public.marketplace_local_extension_grants where workspace_id=p_workspace_id and connection_id=p_connection_id;
  end if;
  if p_connection_id is null and (select count(*) from public.marketplace_connections c
      where c.workspace_id=p_workspace_id and c.marketplace='vinted')>=10 then
    raise exception 'Du kannst höchstens zehn Vinted-Konten hinzufügen.' using errcode = '54000';
  end if;
  if public.marketplace_cloud_ip_limit_reached(p_workspace_id) then return jsonb_build_object('status','limit_reached'); end if;
  -- Ein laufender Kauf behält den angeforderten Platz bis zur Zuordnung der IP.
  if exists(select 1 from public.marketplace_cloud_ip_purchases p
    where p.state in ('submitting','ordered') and (p.requested_by=(select auth.uid()) or p.workspace_id=p_workspace_id)
      and (p.workspace_id,p.requested_by,p.request_id)<>(p_workspace_id,(select auth.uid()),p_request_id)
      and not exists(select 1 from public.marketplace_cloud_setups c where
        (c.workspace_id,c.requested_by,c.request_id)=(p.workspace_id,p.requested_by,p.request_id))) then
    return jsonb_build_object('status','no_capacity');
  end if;
  -- Der bezahlte Platz behält die IP unabhängig von der kurzlebigen Verbindung.
  select ip.id into v_ip_id from public.marketplace_cloud_ips ip
    where (ip.slot_owner_id is null or ip.slot_owner_id=(select auth.uid()))
      and ip.enabled and ip.retired_after_ban_at is null and ip.country_code='DE' and ip.is_dedicated_isp and ip.verified_at is not null and ip.expires_at>clock_timestamp()
      and not exists(select 1 from public.marketplace_cloud_setups setup where setup.cloud_ip_id=ip.id and setup.state<>'cancelled')
      and not exists(select 1 from public.marketplace_cloud_ip_purchases purchase where purchase.provider_order_id=ip.order_reference and purchase.state='ordered'
        and (purchase.workspace_id<>p_workspace_id or purchase.requested_by<>(select auth.uid()) or purchase.request_id<>p_request_id))
    order by exists(select 1 from public.marketplace_cloud_ip_purchases p where p.state='ordered'
      and p.provider_order_id=ip.order_reference and (p.workspace_id,p.requested_by,p.request_id)=(p_workspace_id,(select auth.uid()),p_request_id)) desc,
      (ip.slot_owner_id is not null) desc, ip.expires_at desc, ip.created_at,ip.id limit 1 for update of ip;
  if not found then return jsonb_build_object('status','no_capacity'); end if;
  if p_connection_id is null then
    insert into public.marketplace_connections(workspace_id,display_name) values(p_workspace_id,btrim(p_display_name)) returning * into v_connection;
  end if;
  -- Ein alter Cloudzeitplan darf während der Profilumstellung nicht wieder starten.
  update public.marketplace_sync_schedules set enabled=false,next_due_at=null,
    authorization_version=authorization_version+1,updated_at=clock_timestamp()
    where workspace_id=p_workspace_id and connection_id=v_connection.id;
  insert into public.marketplace_cloud_setups(workspace_id,connection_id,requested_by,request_id,requested_name,is_new_connection,cloud_ip_id,expected_external_account_id,expected_grant_generation,expected_grant_revoked_at)
    values(p_workspace_id,v_connection.id,(select auth.uid()),p_request_id,case when p_connection_id is null then btrim(p_display_name) end,p_connection_id is null,v_ip_id,v_connection.external_account_id,v_generation,v_revoked_at)
    returning * into v_setup;
  update public.marketplace_cloud_ips set slot_owner_id=(select auth.uid())
    where id=v_ip_id and slot_owner_id is null;
  return jsonb_build_object('status','ready','setup',public.marketplace_cloud_setup_public(v_setup));
end;
$function$;

create or replace function public.marketplace_list_listing_drafts_scoped (
  p_workspace_id  uuid,
  p_query         text,
  p_cursor        jsonb,
  p_limit         integer,
  p_connection_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare v_rows jsonb; v_last jsonb; v_cursor_id bigint; v_cursor_at timestamptz; v_more boolean;
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  if p_connection_id is not null and not exists(select 1 from public.marketplace_connections
    where workspace_id=p_workspace_id and id=p_connection_id) then
    raise exception 'Kein Zugriff auf dieses Marktplatzkonto.' using errcode='42501';
  end if;
  if p_query is null or length(p_query)>160 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Ungültige Entwurfssuche.' using errcode='22023'; end if;
  if p_cursor is not null and p_cursor<>'null'::jsonb then
    if jsonb_typeof(p_cursor)<>'object' or jsonb_typeof(p_cursor->'id') is distinct from 'string'
      or coalesce(p_cursor->>'id','') !~ '^[1-9][0-9]{0,18}$' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    v_cursor_id:=(p_cursor->>'id')::bigint;
    if p_cursor ? 'createdAt' then
      if jsonb_typeof(p_cursor->'createdAt') is distinct from 'string'
        or coalesce(p_cursor->>'createdAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      v_cursor_at:=(p_cursor->>'createdAt')::timestamptz;
    else
      -- Bereits geöffnete ältere Clients senden nur updatedAt. Ihr Datum bestimmt niemals die Sortierung.
      -- Auch gelöschte Arbeitskopien bleiben als eindeutig zugeordnete Cursor-Anker erhalten.
      if jsonb_typeof(p_cursor->'updatedAt') is distinct from 'string'
        or coalesce(p_cursor->>'updatedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
      perform (p_cursor->>'updatedAt')::timestamptz;
      select created_at into v_cursor_at from public.marketplace_listing_drafts where workspace_id=p_workspace_id and id=v_cursor_id;
      if not found then raise exception 'Ungültiger Seitenzeiger.' using errcode='22023'; end if;
    end if;
  end if;
  -- Der jüngste Veröffentlichungsauftrag zeigt in der Übersicht, ob ein Entwurf gerade veröffentlicht wird.
  select coalesce(jsonb_agg(public.marketplace_listing_draft_document(d)||jsonb_build_object('publication',(
    select public.marketplace_listing_job_document(j) from public.marketplace_listing_jobs j
    where j.draft_id=d.id and j.action='publish' order by j.id desc limit 1)) order by d.created_at desc,d.id desc),'[]'::jsonb) into v_rows from (
    select * from public.marketplace_listing_drafts where workspace_id=p_workspace_id and deleted_at is null and relist_external_id is null
      and (p_connection_id is null or connection_id is null or connection_id=p_connection_id)
      -- Ein bei Vinted bestätigter Entwurf ist verbraucht; er bleibt für Aufträge und Verlauf gespeichert.
      and not exists (select 1 from public.marketplace_listing_jobs j where j.draft_id=marketplace_listing_drafts.id and j.state='confirmed')
      and (btrim(p_query)='' or position(lower(btrim(p_query)) in lower(content->>'title'))>0)
      and (v_cursor_id is null or (created_at,id)<(v_cursor_at,v_cursor_id))
    order by created_at desc,id desc limit p_limit+1
  ) d;
  v_more:=jsonb_array_length(v_rows)>p_limit;
  if v_more then
    v_last:=v_rows->(p_limit-1);
    select jsonb_agg(value order by position) into v_rows from jsonb_array_elements(v_rows) with ordinality page(value,position) where position<=p_limit;
  end if;
  return jsonb_build_object('items',v_rows,'nextCursor',case when v_more then jsonb_build_object('id',v_last->>'id','createdAt',v_last->>'createdAt','updatedAt',v_last->>'updatedAt') else null end);
end;
$function$;

create or replace function public.marketplace_list_listing_templates (
  p_workspace_id uuid
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(public.marketplace_listing_template_document(t) order by lower(t.name),t.id)
    from public.marketplace_listing_templates t where t.workspace_id=p_workspace_id),'[]'::jsonb);
end;
$function$;

create or replace function public.marketplace_lock_listing_workspace (
  p_workspace_id uuid
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
begin
  perform 1 from public.workspaces where id = p_workspace_id for share;
  if not public.marketplace_can_manage(p_workspace_id) then raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501'; end if;
end;
$function$;

create or replace function public.marketplace_save_settings (
  p_workspace_id   uuid,
  p_vinted         boolean,
  p_ebay           boolean,
  p_kleinanzeigen  boolean,
  p_only_if_absent boolean default false
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
declare v_row public.marketplace_user_settings;
begin
  if (select auth.uid()) is null or not public.is_workspace_member(p_workspace_id)
    or not exists (select 1 from public.workspaces w where w.id = p_workspace_id and w.archived_at is null)
    then raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
  end if;
  if p_only_if_absent is null then raise exception 'Ungültige Auswahl.' using errcode = '22023'; end if;
  if p_only_if_absent then
    insert into public.marketplace_user_settings(user_id,workspace_id,vinted,ebay,kleinanzeigen)
    values((select auth.uid()),p_workspace_id,p_vinted,p_ebay,p_kleinanzeigen)
    on conflict(user_id,workspace_id) do nothing;
    select * into strict v_row from public.marketplace_user_settings
    where user_id = (select auth.uid()) and workspace_id = p_workspace_id;
  else
    insert into public.marketplace_user_settings(user_id,workspace_id,vinted,ebay,kleinanzeigen)
    values((select auth.uid()),p_workspace_id,p_vinted,p_ebay,p_kleinanzeigen)
    on conflict(user_id,workspace_id) do update set
      vinted=excluded.vinted, ebay=excluded.ebay, kleinanzeigen=excluded.kleinanzeigen
    returning * into strict v_row;
  end if;
  return jsonb_build_object('vinted',v_row.vinted,'ebay',v_row.ebay,'kleinanzeigen',v_row.kleinanzeigen);
end;
$function$;

create or replace function public.place_store_order (
  p_workspace_id   uuid,
  p_order_id       uuid,
  p_order_number   text,
  p_customer       jsonb,
  p_subtotal       numeric,
  p_shipping_cost  numeric,
  p_total          numeric,
  p_payment_method text,
  p_payment_status text,
  p_payment_id     text,
  p_status         text,
  p_sale_date      date,
  p_buyer_notes    text,
  p_items          jsonb
)
  returns public.store_orders
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_order public.store_orders;
  v_inventory_item public.inventory_items;
  v_inventory_item_id uuid;
  v_sale_state text;
  v_item_count integer;
  v_reference_count integer;
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_order_id is null
    or nullif(trim(p_order_number), '') is null
    or jsonb_typeof(p_customer) <> 'object'
    or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) = 0
    or p_subtotal < 0
    or p_shipping_cost < 0
    or p_total < 0 then
    raise exception using errcode = '22023', message = 'Die Bestelldaten sind ungültig.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where jsonb_typeof(item.value) <> 'object'
      or nullif(trim(item.value ->> 'item_title'), '') is null
      or coalesce((item.value ->> 'quantity')::integer, 0) < 1
      or coalesce((item.value ->> 'price')::numeric, -1) < 0
      or case
        when item.value ? 'payment_fee'
          and jsonb_typeof(item.value -> 'payment_fee') <> 'null' then
          case jsonb_typeof(item.value -> 'payment_fee')
            when 'number' then
              (item.value ->> 'payment_fee')::numeric < 0
              or (item.value ->> 'payment_fee')::numeric <> trunc((item.value ->> 'payment_fee')::numeric, 2)
            else true
          end
        else false
      end
      or num_nonnulls(
        nullif(item.value ->> 'catalog_product_id', ''),
        nullif(item.value ->> 'inventory_item_id', '')
      ) <> 1
  ) then
    raise exception using errcode = '22023', message = 'Mindestens eine Bestellposition ist ungültig.';
  end if;

  select * into v_order
  from public.store_orders
  where id = p_order_id
  for update;

  if found then
    if v_order.workspace_id <> p_workspace_id
      or v_order.order_number <> p_order_number then
      raise exception using errcode = '22023', message = 'Die Bestellkennung gehört zu einer anderen Bestellung.';
    end if;
    return v_order;
  end if;

  select count(*), count(distinct coalesce(
    'catalog_product:' || item.catalog_product_id::text,
    'inventory_item:' || item.inventory_item_id::text
  ))
  into v_item_count, v_reference_count
  from jsonb_to_recordset(p_items) as item(
    catalog_product_id uuid,
    inventory_item_id uuid,
    item_title text,
    quantity integer,
    price numeric,
    payment_fee numeric
  );

  if v_reference_count <> v_item_count then
    raise exception using errcode = '22023', message = 'Jeder Artikel darf nur einmal in einer Bestellung vorkommen.';
  end if;

  -- Lock in stable order so concurrent checkout requests cannot sell the same
  -- individual item and cannot deadlock when an order contains several items.
  for v_inventory_item_id in
    select distinct item.inventory_item_id
    from jsonb_to_recordset(p_items) as item(
      catalog_product_id uuid,
      inventory_item_id uuid,
      item_title text,
      quantity integer,
      price numeric,
      payment_fee numeric
    )
    where item.inventory_item_id is not null
    order by item.inventory_item_id
  loop
    select * into v_inventory_item
    from public.inventory_items
    where id = v_inventory_item_id
      and workspace_id = p_workspace_id
    for update;

    if not found then
      raise exception using errcode = 'P0002', message = 'Der Einzelartikel wurde nicht gefunden.';
    end if;

    if v_inventory_item.archived_at is not null then
      raise exception using errcode = '22023', message = 'Dieser Artikel ist archiviert.';
    end if;

    select sale_state into v_sale_state
    from public.inventory_item_sale_states
    where inventory_item_id = v_inventory_item.id
      and workspace_id = p_workspace_id;

    if v_inventory_item.status not in ('ready', 'listed')
      or v_sale_state is distinct from 'no_active_sale' then
      raise exception using errcode = '22023', message = 'Der Einzelartikel ist nicht verkaufbar.';
    end if;
  end loop;

  insert into public.store_orders (
    id,
    workspace_id,
    order_number,
    customer,
    subtotal,
    shipping_cost,
    total,
    payment_method,
    payment_status,
    payment_id,
    status
  )
  values (
    p_order_id,
    p_workspace_id,
    p_order_number,
    p_customer,
    p_subtotal,
    p_shipping_cost,
    p_total,
    p_payment_method,
    p_payment_status,
    p_payment_id,
    p_status
  )
  returning * into v_order;

  insert into public.store_order_items (
    store_order_id,
    inventory_item_id,
    catalog_product_id,
    item_title,
    price,
    quantity
  )
  select
    v_order.id,
    item.inventory_item_id,
    item.catalog_product_id,
    item.item_title,
    item.price,
    item.quantity
  from jsonb_to_recordset(p_items) as item(
    catalog_product_id uuid,
    inventory_item_id uuid,
    item_title text,
    quantity integer,
    price numeric,
    payment_fee numeric
  );

  perform public.record_sale(
    p_workspace_id,
    jsonb_build_object(
      'platform', 'custom_store',
      'sale_date', p_sale_date,
      'shipping_revenue', p_shipping_cost,
      'shipping_cost', 0,
      'shipping_mode', case
        when p_customer ->> 'shippingMethod' = 'pickup' then 'pickup'
        else 'seller_arranged'
      end,
      'cost_entries', coalesce((
        select jsonb_agg(jsonb_build_object(
          'category', 'payment_fee',
          'amount', item.payment_fee
        ))
        from jsonb_to_recordset(p_items) as item(
          catalog_product_id uuid,
          inventory_item_id uuid,
          item_title text,
          quantity integer,
          price numeric,
          payment_fee numeric
        )
        where coalesce(item.payment_fee, 0) > 0
      ), '[]'::jsonb),
      'external_order_id', p_order_number,
      'buyer_notes', p_buyer_notes
    ),
    (
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'catalog_product_id', item.catalog_product_id,
        'inventory_item_id', item.inventory_item_id,
        'title_snapshot', item.item_title,
        'quantity', item.quantity,
        'unit_sale_price', item.price
      )))
      from jsonb_to_recordset(p_items) as item(
        catalog_product_id uuid,
        inventory_item_id uuid,
        item_title text,
        quantity integer,
        price numeric,
        payment_fee numeric
      )
    )
  );

  return v_order;
end;
$function$;

create or replace function public.prepare_listing (
  p_workspace_id       uuid,
  p_inventory_item_id  uuid  default null::uuid,
  p_content            jsonb default '{}'::jsonb,
  p_catalog_product_id uuid  default null::uuid
)
  returns public.listings
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_workspace public.workspaces;
  v_item public.inventory_items;
  v_product public.catalog_products;
  v_listing public.listings;
  v_content jsonb;
  v_available_qty integer;
begin
  if not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Du bist kein Mitglied dieses Kontos.';
  end if;
  select * into v_workspace from public.workspaces where id = p_workspace_id for share;
  if v_workspace.id is null or v_workspace.archived_at is not null then
    raise exception using errcode = '42501', message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.';
  end if;
  if (p_inventory_item_id is null and p_catalog_product_id is null)
     or (p_inventory_item_id is not null and p_catalog_product_id is not null) then
    raise exception using errcode = '22023', message = 'Genau ein Ziel (Artikel oder Katalogprodukt) muss angegeben werden.';
  end if;
  v_content := public.validate_listing_content(p_content);

  if p_inventory_item_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_inventory_item_id::text || ':kleinanzeigen', 0));
    select * into v_item from public.inventory_items where id = p_inventory_item_id and workspace_id = p_workspace_id for update;
    if v_item.id is null then raise exception using errcode = '22023', message = 'Der Artikel gehört nicht zu diesem Konto.'; end if;
    if v_item.archived_at is not null or v_item.status in ('reserved', 'sold', 'defective', 'archived') then
      raise exception using errcode = '22023', message = 'Dieser Artikel kann nicht inseriert werden.';
    end if;

    select * into v_listing from public.listings
      where workspace_id = p_workspace_id and inventory_item_id = p_inventory_item_id and platform = 'kleinanzeigen'
      order by updated_at desc, id desc limit 1 for update;

    if v_listing.id is null then
      insert into public.listings(workspace_id, inventory_item_id, catalog_product_id, title, description, price, price_type, shipping_type, shipping_price, postal_code, listed_count, last_listed_at, item_details)
      values (p_workspace_id, p_inventory_item_id, null, v_content ->> 'title', v_content ->> 'description',
        (v_content ->> 'price')::numeric, v_content ->> 'priceType', v_content ->> 'shippingType',
        nullif(v_content ->> 'shippingPrice', '')::numeric, nullif(v_content ->> 'postalCode', ''), 1, statement_timestamp(), v_content -> 'itemDetails')
      returning * into v_listing;
    elsif v_listing.status = 'ended' and v_listing.end_reason = 'sold' then
      raise exception using errcode = '22023', message = 'Ein nach Verkauf beendetes Inserat kann nicht erneut eingestellt werden.';
    else
      update public.listings set title = v_content ->> 'title', description = v_content ->> 'description',
        price = (v_content ->> 'price')::numeric, price_type = v_content ->> 'priceType', shipping_type = v_content ->> 'shippingType',
        shipping_price = nullif(v_content ->> 'shippingPrice', '')::numeric, postal_code = nullif(v_content ->> 'postalCode', ''),
        item_details = v_content -> 'itemDetails',
        status = 'prepared', end_reason = null, ended_at = null, online_since = null,
        listed_count = listed_count + 1, last_listed_at = statement_timestamp()
      where id = v_listing.id returning * into v_listing;
    end if;
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_catalog_product_id::text || ':kleinanzeigen', 0));
    select * into v_product from public.catalog_products where id = p_catalog_product_id and workspace_id = p_workspace_id for update;
    if v_product.id is null then raise exception using errcode = '22023', message = 'Das Produkt gehört nicht zu diesem Konto.'; end if;
    if v_product.archived_at is not null then
      raise exception using errcode = '22023', message = 'Dieses Produkt ist archiviert.';
    end if;

    select coalesce(sum(remaining_quantity), 0) into v_available_qty
      from public.stock_lots
      where workspace_id = p_workspace_id and catalog_product_id = p_catalog_product_id;
    if v_available_qty <= 0 then
      raise exception using errcode = '22023', message = 'Für dieses Produkt ist kein verfügbarer Bestand vorhanden.';
    end if;

    select * into v_listing from public.listings
      where workspace_id = p_workspace_id and catalog_product_id = p_catalog_product_id and platform = 'kleinanzeigen'
      order by updated_at desc, id desc limit 1 for update;

    if v_listing.id is null then
      insert into public.listings(workspace_id, inventory_item_id, catalog_product_id, title, description, price, price_type, shipping_type, shipping_price, postal_code, listed_count, last_listed_at, item_details)
      values (p_workspace_id, null, p_catalog_product_id, v_content ->> 'title', v_content ->> 'description',
        (v_content ->> 'price')::numeric, v_content ->> 'priceType', v_content ->> 'shippingType',
        nullif(v_content ->> 'shippingPrice', '')::numeric, nullif(v_content ->> 'postalCode', ''), 1, statement_timestamp(), v_content -> 'itemDetails')
      returning * into v_listing;
    else
      update public.listings set title = v_content ->> 'title', description = v_content ->> 'description',
        price = (v_content ->> 'price')::numeric, price_type = v_content ->> 'priceType', shipping_type = v_content ->> 'shippingType',
        shipping_price = nullif(v_content ->> 'shippingPrice', '')::numeric, postal_code = nullif(v_content ->> 'postalCode', ''),
        item_details = v_content -> 'itemDetails',
        status = 'prepared', end_reason = null, ended_at = null, online_since = null,
        listed_count = listed_count + 1, last_listed_at = statement_timestamp()
      where id = v_listing.id returning * into v_listing;
    end if;
  end if;

  return v_listing;
end;
$function$;

create or replace function public.prevent_workspace_with_business_data_deletion()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
begin
  if exists (select 1 from public.purchases where workspace_id = old.id)
    or exists (select 1 from public.inventory_items where workspace_id = old.id)
    or exists (select 1 from public.stock_lots where workspace_id = old.id)
    or exists (select 1 from public.stock_movements where workspace_id = old.id)
    or exists (select 1 from public.sales where workspace_id = old.id)
    or exists (select 1 from public.inventory_reconciliation_events where workspace_id = old.id)
    or exists (select 1 from public.business_events where workspace_id = old.id)
    or exists (select 1 from public.activity_logs where workspace_id = old.id)
    or exists (select 1 from public.returns where workspace_id = old.id)
    or exists (select 1 from public.invoices where workspace_id = old.id)
    or exists (select 1 from public.email_confirmations where workspace_id = old.id)
    or exists (select 1 from public.shipping_orders where workspace_id = old.id)
    or exists (select 1 from public.store_orders where workspace_id = old.id)
    or exists (select 1 from public.bank_transactions where workspace_id = old.id)
    or exists (select 1 from public.offline_purchase_entries where workspace_id = old.id)
    or exists (select 1 from public.cash_wallet_sessions where workspace_id = old.id)
    or exists (select 1 from public.catalog_product_media where workspace_id = old.id)
    or exists (select 1 from public.purchase_receipt_requests where workspace_id = old.id)
    or exists (select 1 from public.purchase_documents where workspace_id = old.id)
    or exists (select 1 from public.expense_recurring_rules where workspace_id = old.id)
    or exists (select 1 from public.expenses where workspace_id = old.id)
    or exists (select 1 from public.expense_documents where workspace_id = old.id)
    or exists (select 1 from public.ebay_order_bookings where workspace_id = old.id) then
    raise exception using errcode = 'P0001',
      message = 'Das Konto enthält Geschäftsdaten und kann nicht gelöscht werden. Erfasste Belege und Buchungen müssen erhalten bleiben.';
  end if;
  return old;
end;
$function$;

create or replace function public.protect_archived_workspace_data()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_row jsonb;
  v_workspace_id uuid;
  v_archived_at timestamptz;
  v_rows jsonb[];
begin
  v_rows := case tg_op when 'INSERT' then array[to_jsonb(new)]
    when 'DELETE' then array[to_jsonb(old)] else array[to_jsonb(old),to_jsonb(new)] end;
  foreach v_row in array v_rows loop
    v_workspace_id := null;
    if tg_nargs = 0 then
      v_workspace_id := (v_row ->> 'workspace_id')::uuid;
    else
      -- TG_ARGV stammt ausschließlich aus der festen Triggerregistrierung.
      -- Eltern sperren verhindert paralleles Umhängen während der Prüfung.
      execute format('select workspace_id from public.%I where id = $1 for share',tg_argv[0])
        into v_workspace_id using (v_row ->> tg_argv[1])::uuid;
    end if;
    if v_workspace_id is not null then
      select archived_at into v_archived_at from public.workspaces
        where id = v_workspace_id for share;
      if v_archived_at is not null then
        raise exception using errcode = '55000',
          message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.';
      end if;
    end if;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

create or replace function public.protect_expired_workspace_business()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_row jsonb; v_workspace_id uuid;
begin
  foreach v_row in array case tg_op when 'INSERT' then array[to_jsonb(new)] when 'DELETE' then array[to_jsonb(old)] else array[to_jsonb(old),to_jsonb(new)] end loop
    if tg_nargs=0 then v_workspace_id:=(v_row->>'workspace_id')::uuid;
    else execute format('select workspace_id from public.%I where id=$1',tg_argv[0]) into v_workspace_id using (v_row->>tg_argv[1])::uuid; end if;
    if v_workspace_id is not null and not public.workspace_access_is_valid(v_workspace_id) then
      raise exception 'Dein Zugang zu diesem Konto ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if; return new;
end;
$function$;

create or replace function public.protect_workspace_archive_state()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
begin
  -- Der Archivstatus historischer Konten ist für Clients unveränderlich.
  if current_user <> 'postgres' and (
    (tg_op = 'INSERT' and new.archived_at is not null)
    or (tg_op = 'UPDATE' and new.archived_at is distinct from old.archived_at)
  ) then
    raise exception using errcode = '42501',
      message = 'Der Archivstatus kann nicht geändert werden.';
  end if;
  return new;
end;
$function$;

create or replace function public.protect_workspace_media_object()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_row jsonb;
  v_rows jsonb[];
  v_path text;
  v_workspace record;
begin
  if tg_op = 'UPDATE' and (
    (old.bucket_id = 'item-media' and split_part(old.name,'/',1) = 'catalog-products')
    or (new.bucket_id = 'item-media' and split_part(new.name,'/',1) = 'catalog-products')
  ) and (old.bucket_id,old.name) is distinct from (new.bucket_id,new.name) then
    raise exception using errcode = '42501',
      message = 'Der Speicherpfad eines Produktmediums darf nicht geändert werden.';
  end if;

  v_rows := case tg_op when 'INSERT' then array[to_jsonb(new)]
    when 'DELETE' then array[to_jsonb(old)] else array[to_jsonb(old),to_jsonb(new)] end;
  foreach v_row in array v_rows loop
    if v_row ->> 'bucket_id' not in ('item-media', 'purchase-documents', 'expense-documents') then
      continue;
    end if;
    v_path := v_row ->> 'name';
    -- UUIDs werden als Text verglichen: ungültige Fremdpfade lösen keinen Castfehler aus.
    for v_workspace in
      select w.id,w.archived_at from public.workspaces w
      where w.id in (
        select p.workspace_id from public.catalog_products p
        where p.workspace_id::text = split_part(v_path,'/',2)
          and p.id::text = split_part(v_path,'/',3)
          and public.is_catalog_product_media_path(v_path,p.workspace_id,p.id)
        union
        select i.workspace_id from public.inventory_items i
        where split_part(v_path,'/',1) <> 'catalog-products'
          and cardinality(storage.foldername(v_path)) = 1
          and i.id::text = (storage.foldername(v_path))[1]
        union
        select p.workspace_id from public.purchases p
        where v_row ->> 'bucket_id' = 'purchase-documents'
          and p.workspace_id::text = (storage.foldername(v_path))[2]
          and p.id::text = (storage.foldername(v_path))[3]
          and public.is_purchase_document_path(v_path, p.workspace_id, p.id)
        union
        select e.workspace_id from public.expenses e
        where v_row ->> 'bucket_id' = 'expense-documents'
          and e.workspace_id::text = (storage.foldername(v_path))[2]
          and e.id::text = (storage.foldername(v_path))[3]
          and public.is_expense_document_path(v_path, e.workspace_id, e.id)
      )
      order by w.id for share of w
    loop
      if v_workspace.archived_at is not null then
        raise exception using errcode = '55000',
          message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.';
      end if;
    end loop;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

create or replace function public.receive_individual_purchase_line (
  p_workspace_id     uuid,
  p_purchase_id      uuid,
  p_purchase_line_id uuid,
  p_item             jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_purchase public.purchases;
  v_purchase_line public.purchase_lines;
  v_inventory_item public.inventory_items;
  v_title text;
  v_condition text;
  v_line_count integer := 0;
  v_total_units bigint := 0;
  v_max_line_units integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_workspace_id is null
    or p_purchase_id is null
    or p_purchase_line_id is null
    or jsonb_typeof(p_item) <> 'object'
    or jsonb_typeof(p_item -> 'title') <> 'string' then
    raise exception using errcode = '22023', message = 'Die Einzelartikel-Wareneingangsdaten sind ungültig.';
  end if;

  v_title := btrim(p_item ->> 'title');
  if v_title = '' then
    raise exception using errcode = '22023', message = 'Die Einzelartikel-Wareneingangsdaten sind ungültig.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select * into v_purchase
  from public.purchases
  where id = p_purchase_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;
  if v_purchase.entry_status = 'finalized' then
    raise exception using errcode = '22023', message = 'Finalisierte Einkäufe können keinen weiteren Wareneingang erhalten.';
  end if;
  if public.purchase_has_open_prices(p_workspace_id, p_purchase_id) then
    raise exception using
      errcode = '22023',
      message = 'Offene Einkaufspreise müssen vor dem Wareneingang ergänzt werden.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_line_count, v_total_units, v_max_line_units
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_line_count > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_max_line_units > v_max_purchase_units
    or v_total_units > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  select * into v_purchase_line
  from public.purchase_lines
  where id = p_purchase_line_id
    and workspace_id = p_workspace_id
    and purchase_id = p_purchase_id
  for update;
  if not found
    or v_purchase_line.is_package
    or v_purchase_line.line_kind <> 'individual'
    or v_purchase_line.received_quantity >= v_purchase_line.ordered_quantity then
    raise exception using errcode = '22023', message = 'Die Einzelartikelposition ist nicht offen.';
  end if;

  v_condition := case
    when v_purchase_line.condition_snapshot in (
      'new', 'like_new', 'very_good', 'used', 'heavily_used', 'defective'
    ) then v_purchase_line.condition_snapshot
    else 'used'
  end;

  insert into public.inventory_items (
    workspace_id, purchase_id, purchase_line_id, title, ean, condition, status,
    allocated_purchase_cost, expected_value
  ) values (
    p_workspace_id, p_purchase_id, p_purchase_line_id, v_title, v_purchase_line.ean_snapshot, v_condition, 'received',
    0, v_purchase_line.estimated_market_value
  ) returning * into v_inventory_item;

  update public.purchase_lines
  set received_quantity = received_quantity + 1, updated_at = now()
  where id = p_purchase_line_id
    and workspace_id = p_workspace_id
    and purchase_id = p_purchase_id
    and received_quantity < ordered_quantity
  returning * into v_purchase_line;

  if not found then
    raise exception using errcode = '22023', message = 'Die Einzelartikelposition ist nicht offen.';
  end if;

  v_purchase := public.refresh_purchase_receiving_status(p_workspace_id, p_purchase_id);
  return jsonb_build_object(
    'purchase_line', to_jsonb(v_purchase_line),
    'inventory_item', to_jsonb(v_inventory_item),
    'purchase', to_jsonb(v_purchase)
  );
end;
$function$;

create or replace function public.receive_purchase_lines_idempotent (
  p_workspace_id uuid,
  p_purchase_id  uuid,
  p_request_id   uuid,
  p_lines        jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_previous public.purchase_receipt_requests;
  v_response jsonb;
  v_archived_at timestamptz;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if p_request_id is null then
    raise exception using errcode = '22023', message = 'Eine Request-ID ist für den Wareneingang erforderlich.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('receipt:' || p_workspace_id::text || ':' || p_request_id::text, 0)
  );
  select * into v_previous from public.purchase_receipt_requests
    where workspace_id = p_workspace_id and request_id = p_request_id;
  if found then
    if v_previous.purchase_id is distinct from p_purchase_id
      or v_previous.request_lines is distinct from p_lines then
      raise exception using errcode = '22023', message = 'Die Request-ID wurde bereits für einen anderen Wareneingang verwendet.';
    end if;
    return v_previous.response;
  end if;

  -- Archivierung und Buchung werden bis Transaktionsende gegeneinander gesperrt.
  select archived_at into v_archived_at from public.workspaces
    where id = p_workspace_id for share;
  if v_archived_at is not null then
    raise exception using errcode = '55000', message = 'Das Konto ist archiviert.';
  end if;

  -- Der vorhandene Kern hält Einkaufs-/Positionslocks, Mengenprüfung und Ereignisse atomar.
  v_response := public.receive_purchase_lines(p_workspace_id, p_purchase_id, p_lines);
  insert into public.purchase_receipt_requests(id,workspace_id,purchase_id,request_id,request_lines,response)
    values (gen_random_uuid(),p_workspace_id,p_purchase_id,p_request_id,p_lines,v_response);
  return v_response;
end;
$function$;

create or replace function public.receive_purchase_lines (
  p_workspace_id uuid,
  p_purchase_id  uuid,
  p_lines        jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_input_line jsonb;
  v_purchase public.purchases;
  v_purchase_line public.purchase_lines;
  v_stock_lot public.stock_lots;
  v_purchase_line_id uuid;
  v_received_quantity integer;
  v_received_at timestamptz;
  v_purchase_line_ids uuid[] := array[]::uuid[];
  v_stock_lot_ids uuid[] := array[]::uuid[];
  v_line_count integer := 0;
  v_total_units bigint := 0;
  v_max_line_units integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_workspace_id is null
    or p_purchase_id is null
    or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) = 0 then
    raise exception using errcode = '22023', message = 'Die Wareneingangsdaten sind ungültig.';
  end if;

  if pg_catalog.jsonb_array_length(p_lines) > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  for v_input_line in
    select element.value
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  loop
    if pg_catalog.jsonb_typeof(v_input_line) <> 'object'
      or pg_catalog.jsonb_typeof(v_input_line -> 'purchase_line_id') <> 'string'
      or pg_catalog.jsonb_typeof(v_input_line -> 'received_quantity') <> 'number'
      or (v_input_line ->> 'received_quantity') !~ '^[1-9][0-9]*$'
      or pg_catalog.jsonb_typeof(v_input_line -> 'received_at') <> 'string' then
      raise exception using errcode = '22023', message = 'Eine Wareneingangsposition ist ungültig.';
    end if;

    begin
      v_received_at := (v_input_line ->> 'received_at')::timestamptz;
    exception
      when others then
        raise exception using
          errcode = '22023',
          message = 'Eine Wareneingangsposition ist ungültig.';
    end;

    if not pg_catalog.isfinite(v_received_at) then
      raise exception using
        errcode = '22023',
        message = 'Der Empfangszeitpunkt muss ein endlicher Zeitpunkt sein.';
    end if;
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select * into v_purchase
  from public.purchases
  where id = p_purchase_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;
  if v_purchase.entry_status = 'finalized' then
    raise exception using errcode = '22023', message = 'Finalisierte Einkäufe können keinen weiteren Wareneingang erhalten.';
  end if;
  if public.purchase_has_open_prices(p_workspace_id, p_purchase_id) then
    raise exception using
      errcode = '22023',
      message = 'Offene Einkaufspreise müssen vor dem Wareneingang ergänzt werden.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_line_count, v_total_units, v_max_line_units
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_line_count > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_max_line_units > v_max_purchase_units
    or v_total_units > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  for v_input_line in
    select element.value
    from jsonb_array_elements(p_lines) as element(value)
  loop
    if jsonb_typeof(v_input_line) <> 'object'
      or jsonb_typeof(v_input_line -> 'purchase_line_id') <> 'string'
      or jsonb_typeof(v_input_line -> 'received_quantity') <> 'number'
      or (v_input_line ->> 'received_quantity') !~ '^[1-9][0-9]*$'
      or jsonb_typeof(v_input_line -> 'received_at') <> 'string' then
      raise exception using errcode = '22023', message = 'Eine Wareneingangsposition ist ungültig.';
    end if;

    v_purchase_line_id := (v_input_line ->> 'purchase_line_id')::uuid;
    v_received_quantity := (v_input_line ->> 'received_quantity')::integer;
    v_received_at := (v_input_line ->> 'received_at')::timestamptz;

    select * into v_purchase_line
    from public.purchase_lines
    where id = v_purchase_line_id
      and workspace_id = p_workspace_id
      and purchase_id = p_purchase_id
    for update;

    if not found then
      raise exception using errcode = 'P0002', message = 'Die Einkaufsposition wurde nicht gefunden.';
    end if;

    if v_purchase_line.line_kind = 'individual' then
      raise exception using errcode = '22023', message = 'Einzelartikel werden über den expliziten Einzelartikelpfad eingebucht.';
    end if;

    if v_purchase_line.line_kind <> 'quantity'
      or v_purchase_line.catalog_product_id is null
      or not exists (
        select 1
        from public.catalog_products as product
        where product.workspace_id = p_workspace_id
          and product.id = v_purchase_line.catalog_product_id
      ) then
      raise exception using errcode = '22023', message = 'Die Einkaufsposition ist keinem gültigen Mengenprodukt zugeordnet.';
    end if;

    if v_purchase_line.received_quantity + v_received_quantity > v_purchase_line.ordered_quantity then
      raise exception using errcode = '22023', message = 'Die empfangene Menge überschreitet die bestellte Menge.';
    end if;

    update public.purchase_lines
    set received_quantity = received_quantity + v_received_quantity,
        updated_at = now()
    where id = v_purchase_line.id
      and workspace_id = p_workspace_id
    returning * into v_purchase_line;

    insert into public.stock_lots (
      workspace_id,
      purchase_id,
      purchase_line_id,
      catalog_product_id,
      received_quantity,
      remaining_quantity,
      unit_cost,
      received_at
    ) values (
      p_workspace_id,
      p_purchase_id,
      v_purchase_line.id,
      v_purchase_line.catalog_product_id,
      v_received_quantity,
      v_received_quantity,
      null,
      v_received_at
    )
    returning * into v_stock_lot;

    insert into public.stock_movements (
      workspace_id,
      stock_lot_id,
      direction,
      quantity,
      reason
    ) values (
      p_workspace_id,
      v_stock_lot.id,
      'in',
      v_received_quantity,
      'receipt'
    );

    v_purchase_line_ids := array_append(v_purchase_line_ids, v_purchase_line.id);
    v_stock_lot_ids := array_append(v_stock_lot_ids, v_stock_lot.id);
  end loop;

  perform public.refresh_purchase_receiving_status(p_workspace_id, p_purchase_id);

  return jsonb_build_object(
    'purchase_lines', coalesce((
      select jsonb_agg(to_jsonb(purchase_line) order by purchase_line.id)
      from public.purchase_lines as purchase_line
      where purchase_line.id = any(v_purchase_line_ids)
    ), '[]'::jsonb),
    'stock_lots', coalesce((
      select jsonb_agg(to_jsonb(stock_lot) order by stock_lot.received_at, stock_lot.id)
      from public.stock_lots as stock_lot
      where stock_lot.id = any(v_stock_lot_ids)
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.record_legacy_inventory_sale (
  p_workspace_id      uuid,
  p_inventory_item_id uuid,
  p_sale              jsonb,
  p_reason            text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_inventory_item public.inventory_items;
  v_sale public.sales;
  v_sale_line public.sale_lines;
  v_event public.inventory_reconciliation_events;
  v_sale_state text;
  v_unit_sale_price numeric(12, 2);
  v_workspace_tax_mode text;
  v_shipping_revenue numeric(12,2) := 0;
  v_shipping_mode text;
  v_cost_entries jsonb := '[]'::jsonb;
  v_cost_entry jsonb;
  v_packaging_cost numeric(12,2) := 0;
  v_other_costs numeric(12,2) := 0;
  v_money_key text;
begin
  if v_actor_id is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if nullif(trim(p_reason), '') is null then
    raise exception using errcode = '22023', message = 'Ein dokumentierter Klaerungsgrund ist erforderlich.';
  end if;

  if jsonb_typeof(p_sale) <> 'object'
    or nullif(trim(p_sale ->> 'platform'), '') is null
    or (p_sale ->> 'sale_date') !~ '^\d{4}-\d{2}-\d{2}$'
    or jsonb_typeof(p_sale -> 'unit_sale_price') <> 'number'
    or (p_sale ->> 'unit_sale_price') !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
    or (p_sale ->> 'unit_sale_price')::numeric <= 0 then
    raise exception using errcode = '22023', message = 'Die Verkaufsdaten sind ungueltig.';
  end if;

  foreach v_money_key in array array['platform_fee', 'shipping_cost', 'shipping_revenue', 'packaging_cost', 'other_costs'] loop
    if p_sale ? v_money_key
      and (
        jsonb_typeof(p_sale -> v_money_key) <> 'number'
        or (p_sale ->> v_money_key) !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
        or (p_sale ->> v_money_key)::numeric < 0
      ) then
      raise exception using errcode = '22023', message = 'Die Verkaufsbeträge sind ungültig.';
    end if;
  end loop;

  if p_sale ? 'shipping_mode'
    and jsonb_typeof(p_sale -> 'shipping_mode') <> 'null'
    and (
      jsonb_typeof(p_sale -> 'shipping_mode') <> 'string'
      or p_sale ->> 'shipping_mode' not in ('seller_arranged', 'platform_prepaid', 'pickup')
    ) then
    raise exception using errcode = '22023', message = 'Die Versandabwicklung ist ungültig.';
  end if;

  if p_sale ? 'cost_entries' then
    if jsonb_typeof(p_sale -> 'cost_entries') <> 'array' then
      raise exception using errcode = '22023', message = 'Die zusätzlichen Verkaufskosten sind ungültig.';
    end if;
    v_cost_entries := p_sale -> 'cost_entries';
  else
    v_cost_entries := jsonb_strip_nulls(jsonb_build_array(
      case when coalesce((p_sale ->> 'packaging_cost')::numeric, 0) > 0
        then jsonb_build_object('category', 'packaging', 'amount', (p_sale ->> 'packaging_cost')::numeric)
      end,
      case when coalesce((p_sale ->> 'other_costs')::numeric, 0) > 0
        then jsonb_build_object('category', 'other', 'amount', (p_sale ->> 'other_costs')::numeric)
      end
    ));
    select coalesce(jsonb_agg(value), '[]'::jsonb)
    into v_cost_entries
    from jsonb_array_elements(v_cost_entries) as entry(value)
    where value <> 'null'::jsonb;
  end if;

  if jsonb_array_length(v_cost_entries) > 50 then
    raise exception using errcode = '22023', message = 'Es sind höchstens 50 zusätzliche Verkaufskosten erlaubt.';
  end if;

  for v_cost_entry in select value from jsonb_array_elements(v_cost_entries) as entry(value) loop
    if jsonb_typeof(v_cost_entry) <> 'object'
      or jsonb_typeof(v_cost_entry -> 'category') <> 'string'
      or v_cost_entry ->> 'category' not in ('packaging', 'payment_fee', 'promotion', 'other')
      or (v_cost_entry ? 'description' and jsonb_typeof(v_cost_entry -> 'description') not in ('string', 'null'))
      or jsonb_typeof(v_cost_entry -> 'amount') <> 'number'
      or (v_cost_entry ->> 'amount') !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
      or (v_cost_entry ->> 'amount')::numeric < 0 then
      raise exception using errcode = '22023', message = 'Eine zusätzliche Verkaufskostenzeile ist ungültig.';
    end if;

    if v_cost_entry ->> 'category' = 'packaging' then
      v_packaging_cost := v_packaging_cost + (v_cost_entry ->> 'amount')::numeric;
    else
      v_other_costs := v_other_costs + (v_cost_entry ->> 'amount')::numeric;
    end if;
  end loop;

  v_shipping_revenue := coalesce((p_sale ->> 'shipping_revenue')::numeric, 0);
  v_shipping_mode := nullif(p_sale ->> 'shipping_mode', '');

  select *
  into v_inventory_item
  from public.inventory_items
  where id = p_inventory_item_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    raise no_data_found using message = 'Der Inventarartikel wurde nicht gefunden.';
  end if;

  if v_inventory_item.archived_at is not null then
    raise exception using errcode = '22023', message = 'Dieser Artikel ist archiviert.';
  end if;

  select sale_state
  into v_sale_state
  from public.inventory_item_sale_states
  where inventory_item_id = p_inventory_item_id
    and workspace_id = p_workspace_id;

  if v_sale_state <> 'legacy_sold_unverified' then
    raise exception using errcode = '22023', message = 'Legacy-Verkaufsnachtrag ist nur fuer ungepruefte sold-Altdaten zulaessig.';
  end if;

  select tax_mode into v_workspace_tax_mode
  from public.workspaces
  where id = p_workspace_id;
  v_unit_sale_price := (p_sale ->> 'unit_sale_price')::numeric(12, 2);

  insert into public.sales (
    workspace_id, inventory_item_id, platform, sale_price, sale_price_total, sale_date,
    platform_fee, shipping_cost, packaging_cost, other_costs, shipping_revenue, shipping_mode,
    external_order_id, external_listing_id, buyer_notes
  ) values (
    p_workspace_id, null, trim(p_sale ->> 'platform'),
    v_unit_sale_price + v_shipping_revenue, v_unit_sale_price + v_shipping_revenue, (p_sale ->> 'sale_date')::date,
    coalesce((p_sale ->> 'platform_fee')::numeric, 0),
    coalesce((p_sale ->> 'shipping_cost')::numeric, 0),
    v_packaging_cost,
    v_other_costs,
    v_shipping_revenue,
    v_shipping_mode,
    nullif(trim(p_sale ->> 'external_order_id'), ''),
    nullif(trim(p_sale ->> 'external_listing_id'), ''),
    nullif(trim(p_sale ->> 'buyer_notes'), '')
  ) returning * into v_sale;

  for v_cost_entry in select value from jsonb_array_elements(v_cost_entries) as entry(value) loop
    insert into public.sale_cost_entries (
      workspace_id, sale_id, category, description, amount
    ) values (
      p_workspace_id,
      v_sale.id,
      v_cost_entry ->> 'category',
      nullif(trim(v_cost_entry ->> 'description'), ''),
      (v_cost_entry ->> 'amount')::numeric
    );
  end loop;

  insert into public.sale_lines (
    workspace_id, sale_id, inventory_item_id, title_snapshot, quantity,
    unit_sale_price, line_total, cost_of_goods_sold, tax_mode
  ) values (
    p_workspace_id, v_sale.id, p_inventory_item_id,
    coalesce(nullif(trim(p_sale ->> 'title_snapshot'), ''), v_inventory_item.title),
    1, v_unit_sale_price, v_unit_sale_price,
    v_inventory_item.allocated_purchase_cost + coalesce((
      select pg_catalog.sum(cost.amount) from public.item_costs as cost
      where cost.inventory_item_id = v_inventory_item.id
    ), 0), v_workspace_tax_mode
  ) returning * into v_sale_line;

  update public.sales
  set inventory_item_id = p_inventory_item_id
  where id = v_sale.id
    and workspace_id = p_workspace_id
  returning * into v_sale;

  insert into public.inventory_reconciliation_events (
    workspace_id, inventory_item_id, actor_id, event_type,
    previous_status, new_status, reason
  ) values (
    p_workspace_id, p_inventory_item_id, v_actor_id, 'record_legacy_sale',
    'sold', 'sold', trim(p_reason)
  ) returning * into v_event;

  return jsonb_build_object(
    'sale', to_jsonb(v_sale),
    'cost_entries', coalesce((
      select jsonb_agg(to_jsonb(cost_entry) order by cost_entry.id)
      from public.sale_cost_entries as cost_entry
      where cost_entry.sale_id = v_sale.id
    ), '[]'::jsonb),
    'sale_lines', jsonb_build_array(to_jsonb(v_sale_line)),
    'lot_allocations', '[]'::jsonb,
    'stock_movements', '[]'::jsonb,
    'event', to_jsonb(v_event)
  );
end;
$function$;

create or replace function public.record_sale_refund (
  p_workspace_id uuid,
  p_refund       jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_key uuid := (p_refund ->> 'booking_key')::uuid;
  v_request jsonb := pg_catalog.jsonb_build_object('refund', p_refund);
  v_previous jsonb;
  v_result jsonb;
begin
  if (select auth.uid()) is null or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if v_key is null then
    raise exception using errcode = '22023', message = 'Die Buchungskennung fehlt.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || v_key::text, 0));
  select request, result into v_previous, v_result from public.sale_booking_requests
    where workspace_id = p_workspace_id and booking_key = v_key;
  if found then
    if v_previous is distinct from v_request then
      raise exception using errcode = '22023', message = 'Die Buchungskennung gehört zu anderen Erstattungsdaten.';
    end if;
    return v_result;
  end if;
  v_result := public.record_sale_return(p_workspace_id, (p_refund ->> 'sale_id')::uuid,
    (p_refund ->> 'amount')::numeric, (p_refund ->> 'restock')::boolean,
    p_refund ->> 'reason', coalesce(p_refund ->> 'notes', ''),
    p_refund ->> 'restock_action', coalesce(p_refund ->> 'buyer_name', ''));
  insert into public.sale_booking_requests(workspace_id, booking_key, request, result)
    values (p_workspace_id, v_key, v_request, v_result);
  return v_result;
end;
$function$;

create or replace function public.record_sale_return_with_inventory (
  p_workspace_id   uuid,
  p_sale_id        uuid,
  p_refund_amount  numeric,
  p_restock        boolean,
  p_reason         text,
  p_notes          text,
  p_restock_action text,
  p_buyer_name     text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_sale public.sales;
  v_sale_line public.sale_lines;
  v_allocation public.sale_line_lot_allocations;
  v_stock_lot public.stock_lots;
  v_inventory_item public.inventory_items;
  v_return_movement_ids uuid[] := array[]::uuid[];
  v_stock_lot_ids uuid[] := array[]::uuid[];
  v_movement_id uuid;
  v_return public.returns;
  v_return_inventory_item_id uuid;
  v_source_purchase_id uuid;
  v_locked_purchase_ids uuid[] := array[]::uuid[];
  v_fresh_purchase_ids uuid[] := array[]::uuid[];
  v_restocked_quantity integer := 0;
  v_sale_total numeric;
  v_current_refund numeric;
  v_remaining_refundable numeric;
  v_total_refund numeric;
  v_is_full_refund boolean;
  v_previous_returned_at timestamptz;
  v_correlation_id uuid := gen_random_uuid();
  v_sale_event_id uuid;
  v_return_event_id uuid;
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_workspace_id is null
    or p_sale_id is null
    or p_refund_amount is null
    or p_restock is null
    or nullif(trim(p_reason), '') is null
    or p_restock_action is null
    or p_restock_action not in ('restock_ready', 'restock_repair', 'write_off', 'keep_with_buyer') then
    raise exception using errcode = '22023', message = 'Die Retourendaten sind ungültig.';
  end if;

  if p_refund_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_refund_amount < 0
    or pg_catalog.scale(p_refund_amount) > 2 then
    raise exception using
      errcode = '22023',
      message = 'Der Erstattungsbetrag muss centgenau und nicht negativ sein.';
  end if;

  if (p_restock and p_restock_action not in ('restock_ready', 'restock_repair'))
    or (not p_restock and p_restock_action not in ('write_off', 'keep_with_buyer')) then
    raise exception using
      errcode = '22023',
      message = 'Wiedereinlagerung und Retourenaktion widersprechen sich.';
  end if;

  -- Cost correction and reopen serialize on purchase before touching lots or
  -- sales. Resolve the immutable sale sources first and take the same sorted
  -- advisory/row-lock prefix so neither path can hold sale while waiting lot.
  select coalesce(
    pg_catalog.array_agg(source.purchase_id order by source.purchase_id),
    array[]::uuid[]
  )
  into v_locked_purchase_ids
  from (
    select lot.purchase_id
    from public.sale_lines as sale_line
    join public.sale_line_lot_allocations as allocation
      on allocation.workspace_id = sale_line.workspace_id
      and allocation.sale_line_id = sale_line.id
    join public.stock_lots as lot
      on lot.workspace_id = allocation.workspace_id
      and lot.id = allocation.stock_lot_id
    where sale_line.workspace_id = p_workspace_id
      and sale_line.sale_id = p_sale_id

    union

    select coalesce(item.purchase_id, purchase_line.purchase_id) as purchase_id
    from public.sale_lines as sale_line
    join public.inventory_items as item
      on item.workspace_id = sale_line.workspace_id
      and item.id = sale_line.inventory_item_id
    left join public.purchase_lines as purchase_line
      on purchase_line.workspace_id = item.workspace_id
      and purchase_line.id = item.purchase_line_id
    where sale_line.workspace_id = p_workspace_id
      and sale_line.sale_id = p_sale_id
  ) as source
  where source.purchase_id is not null;

  foreach v_source_purchase_id in array v_locked_purchase_ids loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_source_purchase_id::text, 0)
    );

    perform purchase.id
    from public.purchases as purchase
    where purchase.workspace_id = p_workspace_id
      and purchase.id = v_source_purchase_id
    for update;

    if not found then
      raise exception using
        errcode = '40001',
        message = 'Die Einkaufszuordnung der Retoure wurde parallel geändert.';
    end if;
  end loop;

  select * into v_sale
  from public.sales
  where id = p_sale_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Der Verkauf wurde nicht gefunden.';
  end if;

  select coalesce(
    pg_catalog.array_agg(source.purchase_id order by source.purchase_id),
    array[]::uuid[]
  )
  into v_fresh_purchase_ids
  from (
    select lot.purchase_id
    from public.sale_lines as sale_line
    join public.sale_line_lot_allocations as allocation
      on allocation.workspace_id = sale_line.workspace_id
      and allocation.sale_line_id = sale_line.id
    join public.stock_lots as lot
      on lot.workspace_id = allocation.workspace_id
      and lot.id = allocation.stock_lot_id
    where sale_line.workspace_id = p_workspace_id
      and sale_line.sale_id = p_sale_id

    union

    select coalesce(item.purchase_id, purchase_line.purchase_id) as purchase_id
    from public.sale_lines as sale_line
    join public.inventory_items as item
      on item.workspace_id = sale_line.workspace_id
      and item.id = sale_line.inventory_item_id
    left join public.purchase_lines as purchase_line
      on purchase_line.workspace_id = item.workspace_id
      and purchase_line.id = item.purchase_line_id
    where sale_line.workspace_id = p_workspace_id
      and sale_line.sale_id = p_sale_id
  ) as source
  where source.purchase_id is not null;

  if v_fresh_purchase_ids is distinct from v_locked_purchase_ids then
    raise exception using
      errcode = '40001',
      message = 'Die Einkaufszuordnung der Retoure wurde parallel geändert.';
  end if;

  if v_sale.returned_at is not null then
    raise exception using errcode = '22023', message = 'Der Verkauf wurde bereits retourniert.';
  end if;

  if v_sale.voided_at is not null
    or v_sale.voided_by is not null
    or v_sale.void_reason is not null then
    raise exception using errcode = '22023', message = 'Ein aufgehobener Verkauf kann nicht retourniert werden.';
  end if;

  v_sale_total := coalesce(v_sale.sale_price_total, v_sale.sale_price, 0);
  v_current_refund := coalesce(v_sale.refund_amount, 0);
  v_previous_returned_at := v_sale.returned_at;

  if v_sale_total::text in ('NaN', 'Infinity', '-Infinity')
    or v_current_refund::text in ('NaN', 'Infinity', '-Infinity')
    or v_sale_total < 0
    or v_current_refund < 0
    or v_current_refund > v_sale_total then
    raise exception using
      errcode = '22023',
      message = 'Der bisherige Erstattungsstand muss vor der Retoure geprüft werden.';
  end if;

  v_remaining_refundable := v_sale_total - v_current_refund;
  if p_refund_amount > v_remaining_refundable then
    raise exception using
      errcode = '22023',
      message = 'Der Erstattungsbetrag überschreitet den noch offenen Verkaufsbetrag.';
  end if;

  v_total_refund := v_current_refund + p_refund_amount;
  v_is_full_refund := v_total_refund = v_sale_total;

  if v_is_full_refund then
    select sale_line.inventory_item_id into v_return_inventory_item_id
  from public.sale_lines as sale_line
  where sale_line.workspace_id = p_workspace_id
    and sale_line.sale_id = p_sale_id
    and sale_line.inventory_item_id is not null
  order by sale_line.id
  limit 1;

    for v_sale_line in
      select *
      from public.sale_lines
      where workspace_id = p_workspace_id
        and sale_id = p_sale_id
    loop
    if v_sale_line.position_kind = 'free' then
      continue;
    elsif v_sale_line.catalog_product_id is not null then
      for v_allocation in
        select *
        from public.sale_line_lot_allocations
        where workspace_id = p_workspace_id
          and sale_line_id = v_sale_line.id
      loop
        select * into v_stock_lot
        from public.stock_lots
        where id = v_allocation.stock_lot_id
          and workspace_id = p_workspace_id
        for update;

        if not found then
          raise exception using errcode = 'P0002', message = 'Das zugeordnete Bestandslos wurde nicht gefunden.';
        end if;

        if p_restock then
          update public.stock_lots
          set remaining_unit_costs = case
                when v_allocation.active_unit_costs is null
                  or (remaining_quantity > 0 and remaining_unit_costs is null) then null
                else coalesce(remaining_unit_costs, array[]::numeric[]) || v_allocation.active_unit_costs end,
              remaining_tax_unit_costs = case
                when v_allocation.active_tax_unit_costs is null
                  or (remaining_quantity > 0 and remaining_tax_unit_costs is null) then null
                else coalesce(remaining_tax_unit_costs, array[]::numeric[]) || v_allocation.active_tax_unit_costs end,
              remaining_quantity = remaining_quantity + v_allocation.quantity
          where id = v_stock_lot.id
            and workspace_id = p_workspace_id;
          v_restocked_quantity := v_restocked_quantity + v_allocation.quantity;
        end if;

        update public.sale_line_lot_allocations
        set active_tax_unit_costs = case when p_restock then array[]::numeric[] else active_tax_unit_costs end,
            active_unit_costs = case when p_restock then array[]::numeric[] else active_unit_costs end,
            active_allocated_cost = case
          when p_restock then 0
          else allocated_cost
        end
        where workspace_id = p_workspace_id
          and id = v_allocation.id;

        insert into public.stock_movements (
          workspace_id,
          stock_lot_id,
          sale_line_id,
          direction,
          quantity,
          reason
        ) values (
          p_workspace_id,
          v_stock_lot.id,
          v_sale_line.id,
          'in',
          v_allocation.quantity,
          'return'
        )
        returning id into v_movement_id;

        v_return_movement_ids := array_append(v_return_movement_ids, v_movement_id);
        v_stock_lot_ids := array_append(v_stock_lot_ids, v_stock_lot.id);

        if not p_restock then
          insert into public.stock_movements (
            workspace_id,
            stock_lot_id,
            sale_line_id,
            direction,
            quantity,
            reason
          ) values (
            p_workspace_id,
            v_stock_lot.id,
            v_sale_line.id,
            'out',
            v_allocation.quantity,
            'damage'
          )
          returning id into v_movement_id;

          v_return_movement_ids := array_append(v_return_movement_ids, v_movement_id);
        end if;
      end loop;
    else
      select * into v_inventory_item
      from public.inventory_items
      where id = v_sale_line.inventory_item_id
        and workspace_id = p_workspace_id
      for update;

      if not found then
        raise exception using errcode = 'P0002', message = 'Der retournierte Einzelartikel wurde nicht gefunden.';
      end if;

      perform set_config('flipbase.allow_inventory_sold_transition', 'on', true);

      update public.inventory_items
      set status = case when p_restock then 'ready' else 'returned' end,
          updated_at = now()
      where id = v_inventory_item.id
        and workspace_id = p_workspace_id;
      if p_restock then
        v_restocked_quantity := v_restocked_quantity + 1;
      end if;
    end if;
    end loop;
  end if;

  update public.sales
  set returned_at = case when v_is_full_refund then now() else null end,
      refund_amount = v_total_refund
  where id = p_sale_id
    and workspace_id = p_workspace_id
  returning * into v_sale;

  insert into public.returns (
    workspace_id,
    sale_id,
    inventory_item_id,
    credit_note_number,
    return_date,
    reason,
    refund_amount,
    is_full_refund,
    restock_action,
    buyer_name,
    notes
  ) values (
    p_workspace_id,
    p_sale_id,
    v_return_inventory_item_id,
    'GS-' || to_char(current_date, 'YYYY') || '-' || upper(substr(gen_random_uuid()::text, 1, 8)),
    current_date,
    p_reason,
    p_refund_amount,
    v_is_full_refund,
    p_restock_action,
    nullif(trim(p_buyer_name), ''),
    nullif(trim(p_notes), '')
  )
  returning * into v_return;

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    reason,
    changes,
    correlation_id
  ) values (
    p_workspace_id,
    'sale',
    v_sale.id,
    'sale_refund_updated',
    (select auth.uid()),
    p_reason,
    pg_catalog.jsonb_build_object(
      'refund_amount', pg_catalog.jsonb_build_object(
        'before', v_current_refund,
        'after', v_total_refund
      ),
      'returned_at', pg_catalog.jsonb_build_object(
        'before', v_previous_returned_at,
        'after', v_sale.returned_at
      )
    ),
    v_correlation_id
  )
  returning id into v_sale_event_id;

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    reason,
    changes,
    correlation_id
  ) values (
    p_workspace_id,
    'return',
    v_return.id,
    'sale_return_recorded',
    (select auth.uid()),
    p_reason,
    pg_catalog.jsonb_build_object(
      'sale_id', pg_catalog.jsonb_build_object('before', null, 'after', v_sale.id),
      'refund_amount', pg_catalog.jsonb_build_object('before', null, 'after', p_refund_amount),
      'is_full_refund', pg_catalog.jsonb_build_object('before', null, 'after', v_is_full_refund),
      'restock_action', pg_catalog.jsonb_build_object('before', null, 'after', p_restock_action),
      'restocked_quantity', pg_catalog.jsonb_build_object('before', null, 'after', v_restocked_quantity)
    ),
    v_correlation_id
  )
  returning id into v_return_event_id;

  return jsonb_build_object(
    'sale', to_jsonb(v_sale),
    'return', to_jsonb(v_return),
    'business_event_ids', jsonb_build_array(v_sale_event_id, v_return_event_id),
    'sale_lines', coalesce((
      select jsonb_agg(to_jsonb(sale_line) order by sale_line.id)
      from public.sale_lines as sale_line
      where sale_line.workspace_id = p_workspace_id
        and sale_line.sale_id = p_sale_id
    ), '[]'::jsonb),
    'stock_movements', coalesce((
      select jsonb_agg(to_jsonb(movement) order by movement.id)
      from public.stock_movements as movement
      where movement.id = any(v_return_movement_ids)
    ), '[]'::jsonb),
    'lot_allocations', coalesce((
      select jsonb_agg(to_jsonb(allocation) order by allocation.id)
      from public.sale_line_lot_allocations as allocation
      join public.sale_lines as sale_line on sale_line.id = allocation.sale_line_id
      where sale_line.workspace_id = p_workspace_id
        and sale_line.sale_id = p_sale_id
    ), '[]'::jsonb),
    'stock_quantities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'stock_lot_id', stock_lot.id,
        'remaining_quantity', stock_lot.remaining_quantity
      ) order by stock_lot.received_at, stock_lot.id)
      from public.stock_lots as stock_lot
      where stock_lot.id = any(v_stock_lot_ids)
    ), '[]'::jsonb),
    'reason', p_reason,
    'notes', p_notes,
    'restocked', p_restock,
    'restocked_quantity', v_restocked_quantity
  );
end;
$function$;

create or replace function public.record_sale_return (
  p_workspace_id   uuid,
  p_sale_id        uuid,
  p_refund_amount  numeric,
  p_restock        boolean,
  p_reason         text,
  p_notes          text,
  p_restock_action text,
  p_buyer_name     text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare result jsonb;
begin
  if not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  perform public.lock_workspace_shop(p_workspace_id);
  insert into public.shop_history_operations values(pg_catalog.txid_current(),p_workspace_id,'refund',p_sale_id);
  result:=public.record_sale_return_with_inventory(p_workspace_id,p_sale_id,p_refund_amount,p_restock,p_reason,p_notes,p_restock_action,p_buyer_name);
  delete from public.shop_history_operations where transaction_id=pg_catalog.txid_current() and workspace_id=p_workspace_id and operation='refund' and entity_id=p_sale_id;
  return result;
end;
$function$;

create or replace function public.record_sale (
  p_workspace_id uuid,
  p_sale         jsonb,
  p_lines        jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_input_line jsonb;
  v_booking_key uuid;
  v_request jsonb;
  v_result jsonb;
  v_previous_request jsonb;
  v_correction_id uuid;
  v_original public.sales;
  v_original_invoice public.invoices;
  v_correction_document jsonb;
  v_sale public.sales;
  v_sale_line public.sale_lines;
  v_stock_lot public.stock_lots;
  v_catalog_product public.catalog_products;
  v_inventory_item public.inventory_items;
  v_workspace public.workspaces;
  v_catalog_product_id uuid;
  v_inventory_item_id uuid;
  v_header_inventory_item_id uuid;
  v_source_purchase_id uuid;
  v_source_purchase_status text;
  v_locked_purchase_ids uuid[] := array[]::uuid[];
  v_quantity integer;
  v_unit_sale_price numeric(12, 2);
  v_line_total numeric(12, 2);
  v_tax_costs numeric[];
  v_business_unit_costs numeric[];
  v_line_tax_costs numeric[];
  v_tax_unknown boolean;
  v_line_cogs numeric(12, 2);
  v_remaining_quantity integer;
  v_allocated_quantity integer;
  v_allocation_cost numeric(12,2);
  v_previously_allocated_cost numeric(12,2);
  v_lot_total_cost numeric(12,2);
  v_remaining_lot_cost numeric(12,2);
  v_remaining_cost_cents bigint;
  v_previously_active_quantity integer;
  v_consumption_sequence bigint;
  v_ambiguous_active_cost_count integer;
  v_invalid_restocked_quantity_count integer;
  v_sale_total numeric(12, 2) := 0;
  v_shipping_revenue numeric(12,2) := 0;
  v_shipping_mode text;
  v_cost_entries jsonb := '[]'::jsonb;
  v_cost_entry jsonb;
  v_packaging_cost numeric(12,2) := 0;
  v_other_costs numeric(12,2) := 0;
  v_money_key text;
  v_sale_line_ids uuid[] := array[]::uuid[];
  v_stock_lot_ids uuid[] := array[]::uuid[];
  v_sale_state text;
  v_business_event_id uuid;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  v_booking_key := nullif(p_sale ->> 'booking_key', '')::uuid;
  v_request := pg_catalog.jsonb_build_object('sale', p_sale, 'lines', p_lines);
  if v_booking_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || v_booking_key::text, 0));
    select request, result into v_previous_request, v_result from public.sale_booking_requests
      where workspace_id = p_workspace_id and booking_key = v_booking_key;
    if found then
      if v_previous_request is distinct from v_request then
        raise exception using errcode = '22023', message = 'Die Buchungskennung gehört zu anderen Verkaufsdaten.';
      end if;
      return v_result;
    end if;
  elsif exists (select 1 from pg_catalog.jsonb_array_elements(p_lines) line where line ->> 'position_kind' = 'free') then
    raise exception using errcode = '22023', message = 'Die Buchungskennung fehlt.';
  end if;
  v_correction_id := nullif(p_sale ->> 'correction_sale_id', '')::uuid;
  if v_correction_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || v_correction_id::text, 0));
    select * into v_original from public.sales where workspace_id = p_workspace_id and id = v_correction_id for update;
    if not found or v_original.voided_at is not null or coalesce(v_original.refund_amount, 0) <> 0
      or not exists (select 1 from public.sale_lines where sale_id = v_correction_id)
      or exists (select 1 from public.sale_lines where sale_id = v_correction_id and position_kind <> 'free')
      or exists (select 1 from public.returns where sale_id = v_correction_id)
      or nullif(pg_catalog.btrim(p_sale ->> 'correction_reason'), '') is null then
      raise exception using errcode = '22023', message = 'Dieser Verkauf kann nicht über die freie Korrektur ersetzt werden.';
    end if;
    if exists (select 1 from pg_catalog.jsonb_array_elements(p_lines) line where coalesce(line ->> 'position_kind', 'stock') <> 'free') then
      raise exception using errcode = '22023', message = 'Eine freie Korrektur benötigt freie Ersatzpositionen.';
    end if;
  end if;

  if p_workspace_id is null
    or jsonb_typeof(p_sale) <> 'object'
    or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) = 0
    or nullif(trim(p_sale ->> 'platform'), '') is null
    or (p_sale ->> 'sale_date') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception using errcode = '22023', message = 'Die Verkaufsdaten sind ungültig.';
  end if;

  foreach v_money_key in array array['platform_fee', 'shipping_cost', 'shipping_revenue', 'packaging_cost', 'other_costs'] loop
    if p_sale ? v_money_key
      and (
        jsonb_typeof(p_sale -> v_money_key) <> 'number'
        or (p_sale ->> v_money_key) !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
        or (p_sale ->> v_money_key)::numeric < 0
      ) then
      raise exception using errcode = '22023', message = 'Die Verkaufsbeträge sind ungültig.';
    end if;
  end loop;

  if p_sale ? 'shipping_mode'
    and jsonb_typeof(p_sale -> 'shipping_mode') <> 'null'
    and (
      jsonb_typeof(p_sale -> 'shipping_mode') <> 'string'
      or p_sale ->> 'shipping_mode' not in ('seller_arranged', 'platform_prepaid', 'pickup')
    ) then
    raise exception using errcode = '22023', message = 'Die Versandabwicklung ist ungültig.';
  end if;

  if p_sale ? 'cost_entries' then
    if jsonb_typeof(p_sale -> 'cost_entries') <> 'array' then
      raise exception using errcode = '22023', message = 'Die zusätzlichen Verkaufskosten sind ungültig.';
    end if;
    v_cost_entries := p_sale -> 'cost_entries';
  else
    v_cost_entries := jsonb_strip_nulls(jsonb_build_array(
      case when coalesce((p_sale ->> 'packaging_cost')::numeric, 0) > 0
        then jsonb_build_object('category', 'packaging', 'amount', (p_sale ->> 'packaging_cost')::numeric)
      end,
      case when coalesce((p_sale ->> 'other_costs')::numeric, 0) > 0
        then jsonb_build_object('category', 'other', 'amount', (p_sale ->> 'other_costs')::numeric)
      end
    ));
    select coalesce(jsonb_agg(value), '[]'::jsonb)
    into v_cost_entries
    from jsonb_array_elements(v_cost_entries) as entry(value)
    where value <> 'null'::jsonb;
  end if;

  if jsonb_array_length(v_cost_entries) > 50 then
    raise exception using errcode = '22023', message = 'Es sind höchstens 50 zusätzliche Verkaufskosten erlaubt.';
  end if;

  for v_cost_entry in select value from jsonb_array_elements(v_cost_entries) as entry(value) loop
    if jsonb_typeof(v_cost_entry) <> 'object'
      or jsonb_typeof(v_cost_entry -> 'category') <> 'string'
      or v_cost_entry ->> 'category' not in ('packaging', 'payment_fee', 'promotion', 'other')
      or (v_cost_entry ? 'description' and jsonb_typeof(v_cost_entry -> 'description') not in ('string', 'null'))
      or jsonb_typeof(v_cost_entry -> 'amount') <> 'number'
      or (v_cost_entry ->> 'amount') !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
      or (v_cost_entry ->> 'amount')::numeric < 0 then
      raise exception using errcode = '22023', message = 'Eine zusätzliche Verkaufskostenzeile ist ungültig.';
    end if;

    if v_cost_entry ->> 'category' = 'packaging' then
      v_packaging_cost := v_packaging_cost + (v_cost_entry ->> 'amount')::numeric;
    else
      v_other_costs := v_other_costs + (v_cost_entry ->> 'amount')::numeric;
    end if;
  end loop;

  v_shipping_revenue := coalesce((p_sale ->> 'shipping_revenue')::numeric, 0);
  v_shipping_mode := nullif(p_sale ->> 'shipping_mode', '');

  select * into v_workspace
  from public.workspaces
  where id = p_workspace_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Das Konto wurde nicht gefunden.';
  end if;

  -- Validate every line before taking locks or writing the sale header.
  for v_input_line in
    select element.value
    from jsonb_array_elements(p_lines) as element(value)
  loop
    if jsonb_typeof(v_input_line) <> 'object'
      or coalesce(v_input_line ->> 'position_kind', 'stock') not in ('stock', 'free')
      or jsonb_typeof(v_input_line -> 'quantity') <> 'number'
      or (v_input_line ->> 'quantity') !~ '^[1-9][0-9]*$'
      or jsonb_typeof(v_input_line -> 'unit_sale_price') <> 'number'
      or (v_input_line ->> 'unit_sale_price') !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
      or (v_input_line ->> 'unit_sale_price')::numeric <= 0
      or num_nonnulls(
        nullif(trim(v_input_line ->> 'catalog_product_id'), ''),
        nullif(trim(v_input_line ->> 'inventory_item_id'), '')
      ) <> (case when v_input_line ->> 'position_kind' = 'free' then 0 else 1 end)
      or (
        nullif(trim(v_input_line ->> 'catalog_product_id'), '') is not null
        and jsonb_typeof(v_input_line -> 'catalog_product_id') <> 'string'
      )
      or (
        nullif(trim(v_input_line ->> 'inventory_item_id'), '') is not null
        and jsonb_typeof(v_input_line -> 'inventory_item_id') <> 'string'
      ) then
      raise exception using errcode = '22023', message = 'Eine Verkaufsposition ist ungültig.';
    end if;
  end loop;

  -- Lock every currently relevant source purchase before any item or lot.
  -- Reopen/correction use the same purchase-first order, and UUID sorting
  -- prevents client-controlled deadlocks across mixed multi-line sales.
  select coalesce(
    pg_catalog.array_agg(source.purchase_id order by source.purchase_id),
    array[]::uuid[]
  )
  into v_locked_purchase_ids
  from (
    select coalesce(item.purchase_id, linked_line.purchase_id) as purchase_id
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
    join public.inventory_items as item
      on item.workspace_id = p_workspace_id
      and item.id = (element.value ->> 'inventory_item_id')::uuid
    left join public.purchase_lines as linked_line
      on linked_line.workspace_id = item.workspace_id
      and linked_line.id = item.purchase_line_id
    where nullif(pg_catalog.btrim(element.value ->> 'inventory_item_id'), '') is not null

    union

    select lot.purchase_id
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
    join public.stock_lots as lot
      on lot.workspace_id = p_workspace_id
      and lot.catalog_product_id = (element.value ->> 'catalog_product_id')::uuid
      and lot.remaining_quantity > 0
    where nullif(pg_catalog.btrim(element.value ->> 'catalog_product_id'), '') is not null
  ) as source
  where source.purchase_id is not null;

  if pg_catalog.cardinality(v_locked_purchase_ids) > 0 then
    for v_purchase_position in 1..pg_catalog.cardinality(v_locked_purchase_ids) loop
      perform purchase.id
      from public.purchases as purchase
      where purchase.workspace_id = p_workspace_id
        and purchase.id = v_locked_purchase_ids[v_purchase_position]
      for update;
    end loop;
  end if;

  -- Nach den Einkäufen und vor den Losen sperren und Archivstatus prüfen.
  for v_catalog_product_id in
    select candidate.catalog_product_id
    from (
      select distinct (element.value ->> 'catalog_product_id')::uuid as catalog_product_id
      from pg_catalog.jsonb_array_elements(p_lines) as element(value)
      where nullif(pg_catalog.btrim(element.value ->> 'catalog_product_id'), '') is not null
    ) as candidate
    order by candidate.catalog_product_id
  loop
    select * into v_catalog_product from public.catalog_products
      where workspace_id = p_workspace_id and id = v_catalog_product_id for update;
    if not found then
      raise exception using errcode = '22023', message = 'Der Mengenartikel ist ungültig.';
    end if;
    if v_catalog_product.archived_at is not null then
      raise exception using errcode = '22023', message = 'Dieser Artikel ist archiviert.';
    end if;
  end loop;

  -- A draft lot can exist while goods are being received, but it must never
  -- close an availability gap for a sale. Keep finalized inventory sellable
  -- even when another draft of the same product exists.
  for v_input_line in
    select element.value
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
    where nullif(pg_catalog.btrim(element.value ->> 'catalog_product_id'), '') is not null
  loop
    v_catalog_product_id := (v_input_line ->> 'catalog_product_id')::uuid;
    v_quantity := (v_input_line ->> 'quantity')::integer;

    if coalesce((
      select pg_catalog.sum(lot.remaining_quantity)
      from public.stock_lots as lot
      join public.purchases as purchase
        on purchase.workspace_id = lot.workspace_id
        and purchase.id = lot.purchase_id
      where lot.workspace_id = p_workspace_id
        and lot.catalog_product_id = v_catalog_product_id
        and lot.remaining_quantity > 0
        and purchase.entry_status = 'finalized'
    ), 0) < v_quantity
      and exists (
        select 1
        from public.stock_lots as lot
        join public.purchases as purchase
          on purchase.workspace_id = lot.workspace_id
          and purchase.id = lot.purchase_id
        where lot.workspace_id = p_workspace_id
          and lot.catalog_product_id = v_catalog_product_id
          and lot.remaining_quantity > 0
          and purchase.entry_status is distinct from 'finalized'
      ) then
      raise exception using
        errcode = '22023',
        message = 'Bestand aus nicht finalisierten Einkäufen ist nicht verkaufbar.';
    end if;
  end loop;

  -- Resolve unique UUIDs first and lock the items in one stable order.
  for v_inventory_item_id in
    select candidate.inventory_item_id
    from (
      select distinct (element.value ->> 'inventory_item_id')::uuid as inventory_item_id
      from jsonb_array_elements(p_lines) as element(value)
      where nullif(trim(element.value ->> 'inventory_item_id'), '') is not null
    ) as candidate
    order by candidate.inventory_item_id
  loop
    select * into v_inventory_item
    from public.inventory_items
    where id = v_inventory_item_id
      and workspace_id = p_workspace_id
    for update;

    if not found then
      raise exception using errcode = 'P0002', message = 'Der Einzelartikel wurde nicht gefunden.';
    end if;

    if v_inventory_item.archived_at is not null then
      raise exception using errcode = '22023', message = 'Dieser Artikel ist archiviert.';
    end if;

    v_source_purchase_id := v_inventory_item.purchase_id;
    if v_source_purchase_id is null and v_inventory_item.purchase_line_id is not null then
      select line.purchase_id
      into v_source_purchase_id
      from public.purchase_lines as line
      where line.workspace_id = p_workspace_id
        and line.id = v_inventory_item.purchase_line_id;
    end if;

    if v_source_purchase_id is not null then
      if not (v_source_purchase_id = any(v_locked_purchase_ids)) then
        raise exception using
          errcode = '40001',
          message = 'Die Einkaufszuordnung des Einzelartikels wurde parallel geändert.';
      end if;

      select purchase.entry_status
      into v_source_purchase_status
      from public.purchases as purchase
      where purchase.workspace_id = p_workspace_id
        and purchase.id = v_source_purchase_id;

      if v_source_purchase_status is distinct from 'finalized' then
        raise exception using
          errcode = '22023',
          message = 'Bestand aus nicht finalisierten Einkäufen ist nicht verkaufbar.';
      end if;
    end if;

    select sale_state into v_sale_state
    from public.inventory_item_sale_states
    where inventory_item_id = v_inventory_item.id
      and workspace_id = p_workspace_id;

    if v_inventory_item.status not in ('ready', 'listed')
      or v_sale_state is distinct from 'no_active_sale' then
      raise exception using errcode = '22023', message = 'Der Einzelartikel ist nicht verkaufbar.';
    end if;
  end loop;

  if jsonb_array_length(p_lines) = 1
    and jsonb_typeof(p_lines -> 0 -> 'inventory_item_id') = 'string' then
    v_header_inventory_item_id := (p_lines -> 0 ->> 'inventory_item_id')::uuid;
  end if;

  insert into public.sales (
    workspace_id,
    inventory_item_id,
    platform,
    sale_price,
    sale_price_total,
    sale_date,
    platform_fee,
    shipping_cost,
    packaging_cost,
    other_costs,
    shipping_revenue,
    shipping_mode,
    external_order_id,
    external_listing_id,
    buyer_notes,
    created_at
  ) values (
    p_workspace_id,
    v_header_inventory_item_id,
    trim(p_sale ->> 'platform'),
    0,
    0,
    (p_sale ->> 'sale_date')::date,
    coalesce((p_sale ->> 'platform_fee')::numeric, 0),
    coalesce((p_sale ->> 'shipping_cost')::numeric, 0),
    v_packaging_cost,
    v_other_costs,
    v_shipping_revenue,
    v_shipping_mode,
    nullif(trim(p_sale ->> 'external_order_id'), ''),
    nullif(trim(p_sale ->> 'external_listing_id'), ''),
    nullif(trim(p_sale ->> 'buyer_notes'), ''),
    pg_catalog.clock_timestamp()
  )
  returning * into v_sale;

  for v_cost_entry in select value from jsonb_array_elements(v_cost_entries) as entry(value) loop
    insert into public.sale_cost_entries (
      workspace_id, sale_id, category, description, amount
    ) values (
      p_workspace_id,
      v_sale.id,
      v_cost_entry ->> 'category',
      nullif(trim(v_cost_entry ->> 'description'), ''),
      (v_cost_entry ->> 'amount')::numeric
    );
  end loop;

  for v_input_line in
    select element.value
    from jsonb_array_elements(p_lines) as element(value)
  loop
    if jsonb_typeof(v_input_line) <> 'object'
      or coalesce(v_input_line ->> 'position_kind', 'stock') not in ('stock', 'free')
      or jsonb_typeof(v_input_line -> 'quantity') <> 'number'
      or (v_input_line ->> 'quantity') !~ '^[1-9][0-9]*$'
      or jsonb_typeof(v_input_line -> 'unit_sale_price') <> 'number'
      or (v_input_line ->> 'unit_sale_price') !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$'
      or (v_input_line ->> 'unit_sale_price')::numeric <= 0
      or num_nonnulls(
        nullif(v_input_line ->> 'catalog_product_id', ''),
        nullif(v_input_line ->> 'inventory_item_id', '')
      ) <> (case when v_input_line ->> 'position_kind' = 'free' then 0 else 1 end) then
      raise exception using errcode = '22023', message = 'Eine Verkaufsposition ist ungültig.';
    end if;

    v_catalog_product_id := nullif(v_input_line ->> 'catalog_product_id', '')::uuid;
    v_inventory_item_id := nullif(v_input_line ->> 'inventory_item_id', '')::uuid;
    v_quantity := (v_input_line ->> 'quantity')::integer;
    v_unit_sale_price := (v_input_line ->> 'unit_sale_price')::numeric(12, 2);
    v_line_total := v_quantity * v_unit_sale_price;
    v_line_cogs := 0;
    v_line_tax_costs := array[]::numeric[];
    v_tax_unknown := false;

    if v_input_line ->> 'position_kind' = 'free' then
      if jsonb_typeof(v_input_line -> 'title_snapshot') is distinct from 'string' or nullif(pg_catalog.btrim(v_input_line ->> 'title_snapshot'), '') is null then
        raise exception using errcode = '22023', message = 'Die Verkaufsbeschreibung fehlt.';
      end if;
      insert into public.sale_lines (workspace_id, sale_id, position_kind, purchase_id, title_snapshot, quantity,
        unit_sale_price, line_total, cost_of_goods_sold, tax_mode)
      values (p_workspace_id, v_sale.id, 'free', nullif(v_input_line ->> 'purchase_id', '')::uuid, pg_catalog.btrim(v_input_line ->> 'title_snapshot'),
        v_quantity, v_unit_sale_price, v_line_total, null, coalesce((select tax_mode from public.sale_lines where sale_id = v_correction_id order by id limit 1), v_workspace.tax_mode))
      returning * into v_sale_line;
    elsif v_catalog_product_id is not null then
      select * into v_catalog_product
      from public.catalog_products
      where id = v_catalog_product_id
        and workspace_id = p_workspace_id;

      if not found then
        raise exception using errcode = '22023', message = 'Der Mengenartikel ist ungültig.';
      end if;

      insert into public.sale_lines (
        workspace_id,
        sale_id,
        catalog_product_id,
        title_snapshot,
        quantity,
        unit_sale_price,
        line_total,
        cost_of_goods_sold,
        tax_mode
      ) values (
        p_workspace_id,
        v_sale.id,
        v_catalog_product.id,
        coalesce(nullif(trim(v_input_line ->> 'title_snapshot'), ''), v_catalog_product.title),
        v_quantity,
        v_unit_sale_price,
        v_line_total,
        0,
        v_workspace.tax_mode
      )
      returning * into v_sale_line;

      v_remaining_quantity := v_quantity;
      for v_stock_lot in
        select lot.*
        from public.stock_lots as lot
        join public.purchases as purchase
          on purchase.workspace_id = lot.workspace_id
          and purchase.id = lot.purchase_id
        where lot.workspace_id = p_workspace_id
          and lot.catalog_product_id = v_catalog_product.id
          and lot.remaining_quantity > 0
          and purchase.id = any(v_locked_purchase_ids)
          and purchase.entry_status = 'finalized'
        order by lot.received_at, lot.id
        for update of lot
      loop
        exit when v_remaining_quantity = 0;

        -- Fremde und manuelle Reservierungen bleiben auch beim allgemeinen FIFO geschützt.
        v_allocated_quantity := least(v_remaining_quantity, greatest(0,
          v_stock_lot.remaining_quantity - public.stock_lot_reserved_quantity(v_stock_lot.id)));
        continue when v_allocated_quantity = 0;

        select
          coalesce(pg_catalog.sum(coalesce(
            allocation.active_allocated_cost,
            case
              when movement_state.restocked_quantity = allocation.quantity then 0
              when movement_state.restocked_quantity = 0 then allocation.allocated_cost
              else null
            end
          )), 0),
          pg_catalog.count(*) filter (
            where allocation.active_allocated_cost is null
              and movement_state.restocked_quantity not in (0, allocation.quantity)
          )::integer,
          coalesce(pg_catalog.sum(
            allocation.quantity - movement_state.restocked_quantity
          ), 0)::integer,
          pg_catalog.count(*) filter (
            where movement_state.restocked_quantity < 0
              or movement_state.restocked_quantity > allocation.quantity
          )::integer
        into
          v_previously_allocated_cost,
          v_ambiguous_active_cost_count,
          v_previously_active_quantity,
          v_invalid_restocked_quantity_count
        from public.sale_line_lot_allocations as allocation
        left join lateral (
          select coalesce(pg_catalog.sum(
            case
              when movement.direction = 'in' and movement.reason = 'return'
                then movement.quantity
              when movement.direction = 'out' and movement.reason = 'damage'
                then -movement.quantity
              else 0
            end
          ), 0)::integer as restocked_quantity
          from public.stock_movements as movement
          where movement.workspace_id = allocation.workspace_id
            and movement.stock_lot_id = allocation.stock_lot_id
            and movement.sale_line_id = allocation.sale_line_id
        ) as movement_state on true
        where allocation.stock_lot_id = v_stock_lot.id;

        if v_ambiguous_active_cost_count <> 0 then
          raise exception using
            errcode = '22023',
            message = 'Die aktiven Kosten einer historischen Teilretoure müssen vor dem Verkauf geprüft werden.';
        end if;

        if v_invalid_restocked_quantity_count <> 0
          or v_stock_lot.remaining_quantity + v_previously_active_quantity
            + coalesce((select sum(case when m.direction = 'out' then m.quantity else -m.quantity end) from public.stock_movements m
              where m.stock_lot_id = v_stock_lot.id and m.stock_removal_id is not null), 0)
            <> v_stock_lot.received_quantity then
          raise exception using
            errcode = '22023',
            message = 'Die aktiven Mengen eines historischen Loses müssen vor dem Verkauf geprüft werden.';
        end if;

        if v_stock_lot.unit_cost is null
          or v_stock_lot.unit_cost::text in ('NaN', 'Infinity', '-Infinity') then
          raise exception using
            errcode = '22023',
            message = 'Die aktiven Kosten eines historischen Loses müssen vor dem Verkauf geprüft werden.';
        end if;

        -- A purchase-backed lot owns one exact cent pool. Repeated partial
        -- sales consume the leading deterministic cents from the currently
        -- remaining pool instead of rounding the average unit cost anew.
        v_lot_total_cost := pg_catalog.round(
          v_stock_lot.unit_cost * v_stock_lot.received_quantity,
          2
        );
        -- Gebuchte Abgänge tragen ihre Kosten selbst; sie gehören nicht zum nächsten Verkauf.
        v_remaining_lot_cost := v_lot_total_cost - v_previously_allocated_cost
          - coalesce((select sum(case when m.direction = 'out' then m.removed_cost else -m.removed_cost end) from public.stock_movements m
            where m.stock_lot_id = v_stock_lot.id and m.stock_removal_id is not null), 0);

        if v_remaining_lot_cost < 0
          or v_remaining_lot_cost <> pg_catalog.round(v_remaining_lot_cost, 2) then
          raise exception using
            errcode = '22023',
            message = 'Die aktiven Kosten eines historischen Loses müssen vor dem Verkauf geprüft werden.';
        end if;

        v_remaining_cost_cents := pg_catalog.round(v_remaining_lot_cost * 100)::bigint;
        v_allocation_cost := (
          v_allocated_quantity::bigint
            * (v_remaining_cost_cents / v_stock_lot.remaining_quantity::bigint)
          + least(
              v_allocated_quantity::bigint,
              pg_catalog.mod(
                v_remaining_cost_cents,
                v_stock_lot.remaining_quantity::bigint
              )
            )
        )::numeric / 100;

        v_business_unit_costs := v_stock_lot.remaining_unit_costs[1:v_allocated_quantity];
        if v_stock_lot.remaining_unit_costs is not null then
          if pg_catalog.cardinality(v_business_unit_costs) <> v_allocated_quantity then
            raise exception using errcode = '22023', message = 'Die Stückkostenfolge des Loses ist unvollständig.';
          end if;
          select pg_catalog.sum(value) into v_allocation_cost from pg_catalog.unnest(v_business_unit_costs) as value;
        end if;
        v_tax_costs := v_stock_lot.remaining_tax_unit_costs[1:v_allocated_quantity];
        if v_tax_costs is null or pg_catalog.cardinality(v_tax_costs) <> v_allocated_quantity then
          v_tax_unknown := true;
        else
          v_line_tax_costs := v_line_tax_costs || v_tax_costs;
        end if;
        update public.stock_lots
        set remaining_tax_unit_costs = v_stock_lot.remaining_tax_unit_costs[(v_allocated_quantity + 1):v_stock_lot.remaining_quantity],
            remaining_unit_costs = v_stock_lot.remaining_unit_costs[(v_allocated_quantity + 1):v_stock_lot.remaining_quantity],
            remaining_quantity = remaining_quantity - v_allocated_quantity
        where id = v_stock_lot.id
          and workspace_id = p_workspace_id;

        select greatest(
          coalesce(pg_catalog.max(allocation.consumption_sequence), 0),
          pg_catalog.count(*)
        ) + 1
        into v_consumption_sequence
        from public.sale_line_lot_allocations as allocation
        where allocation.workspace_id = p_workspace_id
          and allocation.stock_lot_id = v_stock_lot.id;

        insert into public.sale_line_lot_allocations (
          workspace_id,
          sale_line_id,
          stock_lot_id,
          quantity,
          unit_cost,
          allocated_cost,
          consumption_sequence,
          active_allocated_cost, tax_purchase_cost, tax_cost_allocations, active_tax_unit_costs, active_unit_costs
        ) values (
          p_workspace_id,
          v_sale_line.id,
          v_stock_lot.id,
          v_allocated_quantity,
          v_stock_lot.unit_cost,
          v_allocation_cost,
          v_consumption_sequence,
          v_allocation_cost,
          (select pg_catalog.sum(value) from pg_catalog.unnest(v_tax_costs) as value),
          public.tax_cost_allocations(v_tax_costs),
          v_tax_costs,
          v_business_unit_costs
        );

        insert into public.stock_movements (
          workspace_id,
          stock_lot_id,
          sale_line_id,
          direction,
          quantity,
          reason
        ) values (
          p_workspace_id,
          v_stock_lot.id,
          v_sale_line.id,
          'out',
          v_allocated_quantity,
          'sale'
        );

        v_line_cogs := v_line_cogs + v_allocation_cost;
        v_remaining_quantity := v_remaining_quantity - v_allocated_quantity;
        v_stock_lot_ids := array_append(v_stock_lot_ids, v_stock_lot.id);
      end loop;

      if v_remaining_quantity <> 0 then
        raise exception using errcode = 'P0001', message = 'Nicht genügend verfügbarer Bestand';
      end if;

      update public.sale_lines
      set tax_purchase_cost = case when v_tax_unknown then null else (select pg_catalog.sum(value) from pg_catalog.unnest(v_line_tax_costs) as value) end,
          tax_cost_allocations = case when v_tax_unknown then null else public.tax_cost_allocations(v_line_tax_costs) end,
          cost_of_goods_sold = v_line_cogs
      where id = v_sale_line.id
        and workspace_id = p_workspace_id
      returning * into v_sale_line;
    else
      if v_quantity <> 1 then
        raise exception using errcode = '22023', message = 'Einzelartikel können nur einmal verkauft werden.';
      end if;

      select * into v_inventory_item
      from public.inventory_items
      where id = v_inventory_item_id
        and workspace_id = p_workspace_id
      for update;

      if not found then
        raise exception using errcode = 'P0002', message = 'Der Einzelartikel wurde nicht gefunden.';
      end if;

      if v_inventory_item.status not in ('ready', 'listed')
        or exists (
          select 1
          from public.sales as existing_sale
          left join public.sale_lines as existing_line
            on existing_line.workspace_id = existing_sale.workspace_id
           and existing_line.sale_id = existing_sale.id
          where existing_sale.workspace_id = p_workspace_id
            and existing_sale.id <> v_sale.id
            and existing_sale.returned_at is null
            and existing_sale.voided_at is null
            and (
              existing_sale.inventory_item_id = v_inventory_item.id
              or existing_line.inventory_item_id = v_inventory_item.id
            )
        ) then
        raise exception using errcode = '22023', message = 'Der Einzelartikel ist nicht verkaufbar.';
      end if;

      perform set_config('flipbase.allow_inventory_sold_transition', 'on', true);

      update public.inventory_items
      set status = 'sold',
          updated_at = now()
      where id = v_inventory_item.id
        and workspace_id = p_workspace_id;

      v_line_cogs := v_inventory_item.allocated_purchase_cost + coalesce((
        select pg_catalog.sum(cost.amount) from public.item_costs as cost
        where cost.inventory_item_id = v_inventory_item.id
      ), 0);

      insert into public.sale_lines (
        workspace_id,
        sale_id,
        inventory_item_id,
        title_snapshot,
        quantity,
        unit_sale_price,
        line_total,
        cost_of_goods_sold,
        tax_purchase_cost, tax_cost_allocations,
        tax_mode
      ) values (
        p_workspace_id,
        v_sale.id,
        v_inventory_item.id,
        coalesce(nullif(trim(v_input_line ->> 'title_snapshot'), ''), v_inventory_item.title),
        1,
        v_unit_sale_price,
        v_line_total,
        v_line_cogs,
        v_inventory_item.tax_purchase_cost,
        public.tax_cost_allocations(case when v_inventory_item.tax_purchase_cost is null then null else array[v_inventory_item.tax_purchase_cost] end),
        v_workspace.tax_mode
      )
      returning * into v_sale_line;
    end if;

    v_sale_total := v_sale_total + v_line_total;
    v_sale_line_ids := array_append(v_sale_line_ids, v_sale_line.id);
  end loop;

  update public.sales
  set sale_price = v_sale_total + v_shipping_revenue,
      sale_price_total = v_sale_total + v_shipping_revenue
  where id = v_sale.id
    and workspace_id = p_workspace_id
  returning * into v_sale;

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    changes
  ) values (
    p_workspace_id,
    'sale',
    v_sale.id,
    'sale_recorded',
    (select auth.uid()),
    pg_catalog.jsonb_build_object(
      'financials', pg_catalog.jsonb_build_object(
        'before', null,
        'after', pg_catalog.jsonb_build_object(
          'item_revenue', v_sale_total,
          'buyer_shipping_revenue', v_shipping_revenue,
          'total_revenue', v_sale.sale_price_total,
          'cost_of_goods_sold', (
            select case when pg_catalog.count(*) filter (where sale_line.cost_of_goods_sold is null) > 0 then null else coalesce(pg_catalog.sum(sale_line.cost_of_goods_sold), 0) end
            from public.sale_lines as sale_line
            where sale_line.workspace_id = p_workspace_id
              and sale_line.sale_id = v_sale.id
          ),
          'platform_fee', v_sale.platform_fee,
          'seller_shipping_cost', v_sale.shipping_cost,
          'additional_costs', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'category', cost_entry.category,
                'description', cost_entry.description,
                'amount', cost_entry.amount
              ) order by cost_entry.id
            )
            from public.sale_cost_entries as cost_entry
            where cost_entry.workspace_id = p_workspace_id
              and cost_entry.sale_id = v_sale.id
          ), '[]'::jsonb)
        )
      ),
      'sale', pg_catalog.jsonb_build_object(
        'before', null,
        'after', pg_catalog.jsonb_build_object(
          'platform', v_sale.platform,
          'sale_date', v_sale.sale_date,
          'shipping_mode', v_sale.shipping_mode
        )
      )
    )
  )
  returning id into v_business_event_id;

  v_result := jsonb_build_object(
    'sale', to_jsonb(v_sale),
    'business_event_id', v_business_event_id,
    -- Eingabereihenfolge für unveränderliche externe Positionsnachweise.
    'sale_line_ids', to_jsonb(v_sale_line_ids),
    'cost_entries', coalesce((
      select jsonb_agg(to_jsonb(cost_entry) order by cost_entry.id)
      from public.sale_cost_entries as cost_entry
      where cost_entry.sale_id = v_sale.id
    ), '[]'::jsonb),
    'sale_lines', coalesce((
      select jsonb_agg(to_jsonb(sale_line) order by sale_line.id)
      from public.sale_lines as sale_line
      where sale_line.id = any(v_sale_line_ids)
    ), '[]'::jsonb),
    'lot_allocations', coalesce((
      select jsonb_agg(to_jsonb(allocation) order by allocation.id)
      from public.sale_line_lot_allocations as allocation
      where allocation.sale_line_id = any(v_sale_line_ids)
    ), '[]'::jsonb),
    'stock_movements', coalesce((
      select jsonb_agg(to_jsonb(movement) order by movement.id)
      from public.stock_movements as movement
      where movement.sale_line_id = any(v_sale_line_ids)
        and movement.reason = 'sale'
    ), '[]'::jsonb),
    'stock_quantities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'stock_lot_id', stock_lot.id,
        'remaining_quantity', stock_lot.remaining_quantity
      ) order by stock_lot.received_at, stock_lot.id)
      from public.stock_lots as stock_lot
      where stock_lot.id = any(v_stock_lot_ids)
    ), '[]'::jsonb)
  );
  if v_correction_id is not null then
    update public.sales set voided_at = pg_catalog.clock_timestamp(), voided_by = (select auth.uid()),
      void_reason = pg_catalog.btrim(p_sale ->> 'correction_reason')
      where workspace_id = p_workspace_id and id = v_correction_id;
    select * into v_original_invoice from public.invoices where workspace_id = p_workspace_id and sale_id = v_correction_id;
    if found then
      v_correction_document := pg_catalog.jsonb_build_object(
        'documentType', 'correction', 'id', v_correction_id, 'invoiceNumber', v_original.record_number || '-K',
        'orderNumber', v_original_invoice.order_number, 'invoiceDate', current_date, 'deliveryDate', current_date,
        'seller', v_original_invoice.seller, 'buyer', v_original_invoice.buyer,
        'subtotal', -v_original_invoice.subtotal, 'shippingCost', -v_original_invoice.shipping_cost,
        'total', -v_original_invoice.total, 'taxMode', v_original_invoice.tax_mode,
        'taxClause', v_original_invoice.tax_clause, 'paymentMethod', 'Erfassungskorrektur', 'paymentStatus', 'paid',
        'notes', 'Korrektur zu Rechnung ' || v_original_invoice.invoice_number || ': ' || (p_sale ->> 'correction_reason'),
        'sourceType', 'sale', 'sourceId', v_correction_id,
        'items', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('title', title, 'sku', sku,
          'quantity', quantity, 'unitPrice', -unit_price, 'totalPrice', -total_price))
          from public.invoice_items where invoice_id = v_original_invoice.id));
    end if;
    insert into public.business_events (workspace_id, entity_type, entity_id, event_type, actor_id, changes)
    values (p_workspace_id, 'sale', v_correction_id, 'sale_corrected', (select auth.uid()),
      pg_catalog.jsonb_build_object('reason', p_sale ->> 'correction_reason', 'replacement_sale_id', v_sale.id, 'before', pg_catalog.to_jsonb(v_original), 'correction_document', v_correction_document));
    insert into public.sale_corrections (workspace_id, original_sale_id, replacement_sale_id, reason, document)
    values (p_workspace_id, v_correction_id, v_sale.id, pg_catalog.btrim(p_sale ->> 'correction_reason'), v_correction_document);
  end if;
  if v_booking_key is not null then
    insert into public.sale_booking_requests (workspace_id, booking_key, request, result)
    values (p_workspace_id, v_booking_key, v_request, v_result);
  end if;
  return v_result;

end;
$function$;

create or replace function public.record_vinted_sale_draft (
  p_workspace_id uuid,
  p_draft_id     uuid,
  p_sale         jsonb,
  p_lines        jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_source public.vinted_sale_draft_sources;
  v_result jsonb;
  v_sale jsonb;
  v_total numeric;
  v_quantity bigint;
begin
  if (select auth.uid()) is null or not public.can_access_workspace(p_workspace_id) then
    raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501';
  end if;
  perform public.lock_workspace_shop(p_workspace_id);
  perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for share;
  if not found then
    raise exception 'Kein Zugriff auf dieses Konto.' using errcode='42501';
  end if;
  select * into v_source from public.vinted_sale_draft_sources
  where workspace_id=p_workspace_id and id=p_draft_id for update;
  if not found then
    raise exception 'Dieser Vinted-Entwurf ist nicht verfügbar.' using errcode='42501';
  end if;
  if v_source.booked_at is not null then
    select result into v_result from public.sale_booking_requests where workspace_id=p_workspace_id and booking_key=v_source.booking_key;
    return v_result;
  end if;
  perform 1 from public.sale_drafts where workspace_id=p_workspace_id and vinted_source_id=p_draft_id for update;
  if not found then
    raise exception 'Dieser Vinted-Entwurf ist nicht verfügbar.' using errcode='42501';
  end if;
  if v_source.sale_state in ('cancelled','relisted') then
    raise exception 'Dieser Vinted-Verkauf wurde storniert.' using errcode='22023';
  end if;
  if jsonb_typeof(p_sale) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array'
    or nullif(p_sale->>'sale_date','') is null then
    raise exception 'Die Verkaufsdaten sind unvollständig.' using errcode='22023';
  end if;
  if public.workspace_shop_active(p_workspace_id)
    and exists (select 1 from jsonb_array_elements(p_lines) line where line->>'position_kind'='free') then
    raise exception 'Wähle für jede Vinted-Position einen Bestandsartikel.' using errcode='22023';
  end if;
  if v_source.is_bundle then
    select sum((line->>'quantity')::integer),sum((line->>'quantity')::integer * (line->>'unit_sale_price')::numeric(12,2))
    into v_quantity,v_total
    from jsonb_array_elements(p_lines) line;
    if v_quantity is null or v_quantity<2 or (v_source.item_count is not null and v_quantity<>v_source.item_count)
      or (v_source.currency='EUR' and v_source.amount is not null and v_total is distinct from v_source.amount) then
      raise exception 'Prüfe die Artikelanzahl und die Preisaufteilung des Vinted-Pakets.' using errcode='22023';
    end if;
  end if;

  v_sale := (p_sale - 'correction_sale_id' - 'correction_reason') || jsonb_build_object(
    'booking_key',v_source.booking_key,'platform','vinted','external_order_id',v_source.transaction_id);
  v_result := public.record_sale(p_workspace_id,v_sale,p_lines);
  update public.vinted_sale_draft_sources set booked_at=clock_timestamp() where id=p_draft_id;
  delete from public.sale_drafts where workspace_id=p_workspace_id and vinted_source_id=p_draft_id;
  return v_result;
end;
$function$;

create or replace function public.remove_article_stock (
  p_workspace_id uuid,
  p_article_kind text,
  p_article_id   uuid,
  p_quantity     integer,
  p_reason       text,
  p_notes        text,
  p_request_id   text
)
  returns public.stock_removals
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor uuid := (select auth.uid());
  v_removal public.stock_removals;
  v_lot public.stock_lots;
  v_item public.inventory_items;
  v_purchase_id uuid;
  v_item_ids uuid[];
  v_remaining integer := p_quantity;
  v_take integer;
  v_costs numeric[];
  v_cost numeric;
  v_cents bigint;
  v_active_quantity integer;
  v_active_cost numeric;
  v_active_cost_known boolean;
  v_removed_quantity integer;
  v_removed_cost numeric;
  v_details jsonb := '[]'::jsonb;
  v_notes text := nullif(btrim(p_notes), '');
begin
  if v_actor is null or p_workspace_id is null or p_article_id is null
    or not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  if p_article_kind is null or p_article_kind not in ('catalog', 'item')
    or p_quantity is null or p_quantity < 1 or p_quantity > 100000
    or (p_article_kind = 'item' and p_quantity <> 1)
    or p_reason is null or p_reason not in ('damage', 'loss', 'correction')
    or p_request_id is null or length(p_request_id) not between 1 and 200
    or length(v_notes) > 1000 then
    raise exception using errcode = '22023', message = 'Bitte eine ganze Stückzahl, einen Grund und höchstens 1000 Zeichen Notiz angeben.';
  end if;
  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = v_actor for share;
  if not found then raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.'; end if;
  perform 1 from public.workspaces where id = p_workspace_id and archived_at is null for share;
  if not found then raise exception using errcode = '55000', message = 'Dieses Konto ist archiviert.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || ':' || p_request_id, 0));
  select * into v_removal from public.stock_removals where workspace_id = p_workspace_id and request_id = p_request_id;
  if found then
    if v_removal.article_kind <> p_article_kind or v_removal.article_id <> p_article_id
      or v_removal.quantity <> p_quantity or v_removal.reason <> p_reason
      or v_removal.notes is distinct from v_notes or v_removal.actor_id <> v_actor then
      raise exception using errcode = '22023', message = 'Dieser Buchungsversuch wurde bereits mit anderen Angaben verwendet.';
    end if;
    return v_removal;
  end if;

  -- Dieselbe Sperrreihenfolge wie Verkäufe und Einkaufskorrekturen: Einkauf, Artikel, Stücke, Lose.
  for v_purchase_id in
    select distinct source.purchase_id from (
      select lot.purchase_id from public.stock_lots lot where lot.workspace_id = p_workspace_id
        and p_article_kind = 'catalog' and lot.catalog_product_id = p_article_id
      union
      select coalesce(item.purchase_id, line.purchase_id) from public.inventory_items item
        left join public.purchase_lines line on line.id = item.purchase_line_id and line.workspace_id = item.workspace_id
        where item.workspace_id = p_workspace_id and ((p_article_kind = 'item' and item.id = p_article_id)
          or (p_article_kind = 'catalog' and line.catalog_product_id = p_article_id))
    ) source where source.purchase_id is not null order by source.purchase_id
  loop
    perform 1 from public.purchases where workspace_id = p_workspace_id and id = v_purchase_id for update;
  end loop;
  if p_article_kind = 'catalog' then
    perform 1 from public.catalog_products where workspace_id = p_workspace_id and id = p_article_id for update;
    if not found then raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.'; end if;
  end if;
  select coalesce(array_agg(item.id order by item.id), array[]::uuid[]) into v_item_ids
    from public.inventory_items item
    left join public.purchase_lines line on line.id = item.purchase_line_id and line.workspace_id = item.workspace_id
    where item.workspace_id = p_workspace_id and ((p_article_kind = 'item' and item.id = p_article_id)
      or (p_article_kind = 'catalog' and line.catalog_product_id = p_article_id));
  perform 1 from public.inventory_items where workspace_id = p_workspace_id and id = any(v_item_ids) order by id for update;
  if p_article_kind = 'item' and cardinality(v_item_ids) <> 1 then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  -- Ein Inserat oder offener Auftrag darf nicht heimlich einen leeren Artikel anbieten.
  if exists (select 1 from public.listings where workspace_id = p_workspace_id and status <> 'ended'
    and ((p_article_kind = 'catalog' and catalog_product_id = p_article_id) or inventory_item_id = any(v_item_ids))) then
    raise exception using errcode = '22023', message = 'Beende zuerst das Inserat dieses Artikels.';
  end if;
  if exists (select 1 from public.store_order_items oi join public.store_orders o on o.id = oi.store_order_id
    where o.workspace_id = p_workspace_id and o.status not in ('completed', 'cancelled')
      and ((p_article_kind = 'catalog' and oi.catalog_product_id = p_article_id) or oi.inventory_item_id = any(v_item_ids))) then
    raise exception using errcode = '22023', message = 'Klär zuerst den offenen Shopauftrag dieses Artikels.';
  end if;
  if exists (select 1 from public.inventory_items where workspace_id = p_workspace_id and id = any(v_item_ids) and status = 'reserved')
    or exists (select 1 from public.stock_movements m join public.stock_lots lot on lot.id = m.stock_lot_id
      where lot.workspace_id = p_workspace_id and p_article_kind = 'catalog' and lot.catalog_product_id = p_article_id
        and m.reason in ('reservation', 'reservation_release') group by lot.id
        having sum(case when m.reason = 'reservation' then m.quantity else -m.quantity end) > 0) then
    raise exception using errcode = '22023', message = 'Hebe zuerst die Reservierung dieses Artikels auf.';
  end if;
  insert into public.stock_removals(workspace_id, request_id, article_kind, article_id, quantity, reason, notes, actor_id)
    values (p_workspace_id, p_request_id, p_article_kind, p_article_id, p_quantity, p_reason, v_notes, v_actor)
    returning * into v_removal;

  for v_lot in select lot.* from public.stock_lots lot where lot.workspace_id = p_workspace_id
    and p_article_kind = 'catalog' and lot.catalog_product_id = p_article_id and lot.remaining_quantity > 0
    order by lot.received_at, lot.id for update
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_lot.remaining_quantity);
    v_costs := v_lot.remaining_unit_costs;
    if v_costs is null and v_lot.unit_cost is not null then
      -- Ältere Teilbestände ohne Stückkostenfolge dürfen den belegten Restpool nutzen.
      -- Unklare Teilretouren liefern keinen nachweisbaren Restpool und bleiben gesperrt.
      select coalesce(sum(a.quantity - state.restocked), 0)::integer,
        coalesce(sum(coalesce(a.active_allocated_cost, case when state.restocked = a.quantity then 0
          when state.restocked = 0 then a.allocated_cost else null end)), 0),
        coalesce(bool_and(state.restocked between 0 and a.quantity and
          (a.active_allocated_cost is not null or state.restocked in (0, a.quantity))), true)
      into v_active_quantity, v_active_cost, v_active_cost_known
      from public.sale_line_lot_allocations a
      left join lateral (
        select coalesce(sum(case when m.direction = 'in' and m.reason = 'return' then m.quantity
          when m.direction = 'out' and m.reason = 'damage' then -m.quantity else 0 end), 0)::integer as restocked
        from public.stock_movements m where m.workspace_id = a.workspace_id
          and m.stock_lot_id = a.stock_lot_id and m.sale_line_id = a.sale_line_id
      ) state on true where a.stock_lot_id = v_lot.id;
      select coalesce(sum(case when direction = 'out' then quantity else -quantity end), 0)::integer,
        coalesce(sum(case when direction = 'out' then removed_cost else -removed_cost end), 0)
        into v_removed_quantity, v_removed_cost from public.stock_movements
        where stock_lot_id = v_lot.id and stock_removal_id is not null;
      if not v_active_cost_known
        or v_lot.remaining_quantity + v_active_quantity + v_removed_quantity <> v_lot.received_quantity
        or v_lot.unit_cost::text in ('NaN', 'Infinity', '-Infinity') then
        raise exception using errcode = '22023', message = 'Die Stückkosten dieses älteren Bestands müssen zuerst geprüft werden.';
      end if;
      v_cost := round(v_lot.unit_cost * v_lot.received_quantity, 2) - v_active_cost - v_removed_cost;
      if v_cost < 0 or v_cost::text in ('NaN', 'Infinity', '-Infinity') then
        raise exception using errcode = '22023', message = 'Die Stückkosten dieses älteren Bestands müssen zuerst geprüft werden.';
      end if;
      v_cents := round(v_cost * 100)::bigint;
      select array_agg((v_cents / v_lot.remaining_quantity + case when n <= mod(v_cents, v_lot.remaining_quantity) then 1 else 0 end)::numeric / 100 order by n)
        into v_costs from pg_catalog.generate_series(1, v_lot.remaining_quantity) n;
    end if;
    if v_costs is not null and cardinality(v_costs) <> v_lot.remaining_quantity then
      raise exception using errcode = '22023', message = 'Die Stückkosten dieses Bestands müssen zuerst geprüft werden.';
    end if;
    select sum(value) into v_cost from pg_catalog.unnest(v_costs[1:v_take]) value;
    v_details := v_details || jsonb_build_array(jsonb_build_object('stock_lot_id', v_lot.id, 'quantity', v_take,
      'unit_costs', v_costs[1:v_take], 'tax_unit_costs', v_lot.remaining_tax_unit_costs[1:v_take], 'cost', v_cost));
    update public.stock_lots set remaining_quantity = remaining_quantity - v_take,
      remaining_unit_costs = v_costs[(v_take + 1):v_lot.remaining_quantity],
      remaining_tax_unit_costs = v_lot.remaining_tax_unit_costs[(v_take + 1):v_lot.remaining_quantity]
      where workspace_id = p_workspace_id and id = v_lot.id;
    insert into public.stock_movements(workspace_id, stock_lot_id, direction, quantity, reason, stock_removal_id, removed_cost)
      values (p_workspace_id, v_lot.id, 'out', v_take, p_reason, v_removal.id, v_cost);
    v_remaining := v_remaining - v_take;
  end loop;
  for v_item in select item.* from public.inventory_items item
    join public.inventory_item_sale_states state on state.inventory_item_id = item.id and state.workspace_id = item.workspace_id
    where item.workspace_id = p_workspace_id and item.id = any(v_item_ids)
      and state.sale_state = 'no_active_sale' and item.status not in ('sold', 'archived', 'reserved') and item.stock_removed_at is null
    order by item.id
  loop
    exit when v_remaining = 0;
    update public.inventory_items set stock_removed_at = v_removal.created_at, status = 'archived'
      where workspace_id = p_workspace_id and id = v_item.id;
    v_details := v_details || jsonb_build_array(jsonb_build_object('inventory_item_id', v_item.id, 'quantity', 1,
      'cost', v_item.allocated_purchase_cost, 'tax_purchase_cost', v_item.tax_purchase_cost));
    insert into public.business_events(workspace_id, entity_type, entity_id, event_type, actor_id, reason, changes)
      values (p_workspace_id, 'inventory_item', v_item.id, 'article_stock_removed', v_actor, p_reason,
        jsonb_build_object('quantity', jsonb_build_object('before', 1, 'after', 0), 'stock_removal_id', v_removal.id, 'notes', v_notes));
    v_remaining := v_remaining - 1;
  end loop;
  if v_remaining <> 0 then
    raise exception using errcode = '22023', message = 'Die Stückzahl übersteigt den vorhandenen, eindeutig zugeordneten Bestand. Lade den Artikel neu.';
  end if;
  -- Der unveränderliche Beleg hält die genaue Los-/Stückzuordnung und deren Kosten fest.
  insert into public.business_events(workspace_id, entity_type, entity_id, event_type, actor_id, reason, changes)
    values (p_workspace_id, case when p_article_kind = 'catalog' then 'catalog_product' else 'inventory_item' end,
      p_article_id, 'stock_removal_recorded', v_actor, p_reason,
      jsonb_build_object('quantity', p_quantity, 'notes', v_notes, 'stock_removal_id', v_removal.id, 'allocations', v_details));
  return v_removal;
end;
$function$;

create or replace function public.reopen_purchase_costing_with_inventory (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_purchase public.purchases;
  v_before_purchase jsonb;
  v_after_purchase jsonb;
  v_before_lines jsonb;
  v_after_lines jsonb;
  v_before_items jsonb;
  v_after_items jsonb;
  v_before_lots jsonb;
  v_after_lots jsonb;
  v_event_id uuid;
  v_changed_at timestamptz := pg_catalog.clock_timestamp();
  v_line_count integer := 0;
  v_total_units bigint := 0;
  v_max_line_units integer := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
  v_sale_history_state text;
begin
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor_id is null
    or p_workspace_id is null
    or p_purchase_id is null
    or not exists (
      select 1
      from public.workspace_members as member
      where member.workspace_id = p_workspace_id
        and member.user_id = v_actor_id
    ) then
    raise exception using
      errcode = '42501',
      message = 'Kein Zugriff auf dieses Konto.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select purchase.*
  into v_purchase
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_purchase.entry_status <> 'finalized' then
    raise exception using
      errcode = '22023',
      message = 'Nur ein finalisierter Einkauf kann wieder geöffnet werden.';
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(line.ordered_quantity), 0),
    coalesce(pg_catalog.max(line.ordered_quantity), 0)
  into v_line_count, v_total_units, v_max_line_units
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  if v_line_count > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  if v_max_line_units > v_max_purchase_units
    or v_total_units > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  perform line.id
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id
  order by line.created_at, line.id
  for update;

  perform cost.id
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id
  order by cost.created_at, cost.id
  for update;

  perform item.id
  from public.inventory_items as item
  left join public.purchase_lines as linked_line
    on linked_line.id = item.purchase_line_id
  where item.workspace_id = p_workspace_id
    and (
      item.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by item.created_at, item.id
  for update of item;

  perform lot.id
  from public.stock_lots as lot
  left join public.purchase_lines as linked_line
    on linked_line.id = lot.purchase_line_id
  where lot.workspace_id = p_workspace_id
    and (
      lot.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by lot.received_at, lot.id
  for update of lot;

  perform sale_line.id
  from public.sale_lines as sale_line
  join public.inventory_items as item
    on item.workspace_id = sale_line.workspace_id
    and item.id = sale_line.inventory_item_id
  left join public.purchase_lines as linked_line
    on linked_line.id = item.purchase_line_id
  where sale_line.workspace_id = p_workspace_id
    and (
      item.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by sale_line.created_at, sale_line.id
  for update of sale_line;

  perform allocation.id
  from public.sale_line_lot_allocations as allocation
  join public.stock_lots as lot
    on lot.workspace_id = allocation.workspace_id
    and lot.id = allocation.stock_lot_id
  left join public.purchase_lines as linked_line
    on linked_line.id = lot.purchase_line_id
  where allocation.workspace_id = p_workspace_id
    and (
      lot.purchase_id = p_purchase_id
      or linked_line.purchase_id = p_purchase_id
    )
  order by allocation.created_at, allocation.id
  for update of allocation;

  v_sale_history_state := public.get_purchase_sale_history_state(
    p_workspace_id,
    p_purchase_id
  );

  if v_sale_history_state = 'review_required' then
    raise exception using
      errcode = '22023',
      message = 'Der Verkaufsstatus ist unvollständig. Bitte Verkaufsdaten prüfen und nachpflegen.';
  elsif v_sale_history_state = 'recorded' then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf mit Verkäufen kann nicht wieder geöffnet werden.';
  elsif v_sale_history_state <> 'none' then
    raise exception using
      errcode = '22023',
      message = 'Der Verkaufsverlauf konnte nicht sicher geprüft werden.';
  end if;

  v_before_purchase := pg_catalog.jsonb_build_object(
    'purchase_price', v_purchase.purchase_price,
    'total_purchase_cost', v_purchase.total_purchase_cost,
    'entry_status', v_purchase.entry_status,
    'finalized_at', v_purchase.finalized_at,
    'finalized_by', v_purchase.finalized_by
  );

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', line.id,
    'allocated_additional_cost', line.allocated_additional_cost,
    'allocated_total_cost', line.allocated_total_cost
  ) order by line.created_at, line.id), '[]'::jsonb)
  into v_before_lines
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', item.id,
    'status', item.status,
    'tax_purchase_cost', item.tax_purchase_cost,
    'allocated_purchase_cost', item.allocated_purchase_cost
  ) order by item.created_at, item.id), '[]'::jsonb)
  into v_before_items
  from public.inventory_items as item
  where item.workspace_id = p_workspace_id
    and item.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', lot.id,
    'unit_tax_purchase_cost', lot.unit_tax_purchase_cost,
    'remaining_tax_unit_costs', lot.remaining_tax_unit_costs,
    'remaining_unit_costs', lot.remaining_unit_costs,
    'unit_cost', lot.unit_cost,
    'received_quantity', lot.received_quantity,
    'remaining_quantity', lot.remaining_quantity
  ) order by lot.received_at, lot.id), '[]'::jsonb)
  into v_before_lots
  from public.stock_lots as lot
  where lot.workspace_id = p_workspace_id
    and lot.purchase_id = p_purchase_id;

  update public.purchase_lines
  set allocated_additional_cost = 0,
      allocated_total_cost = 0,
      updated_at = v_changed_at
  where workspace_id = p_workspace_id
    and purchase_id = p_purchase_id;

  update public.inventory_items
  set tax_purchase_cost = null, allocated_purchase_cost = case when source_package_line_id is null then 0 else null end,
      status = case
        when status in ('ready', 'listed') then 'received'
        else status
      end,
      updated_at = v_changed_at
  where workspace_id = p_workspace_id
    and purchase_id = p_purchase_id;

  update public.stock_lots
  set unit_tax_purchase_cost = null, remaining_tax_unit_costs = null, remaining_unit_costs = null, unit_cost = null
  where workspace_id = p_workspace_id
    and purchase_id = p_purchase_id;

  update public.purchases
  set purchase_price = case
        when type = 'mystery_pack' then purchase_price
        else null
      end,
      total_purchase_cost = null,
      entry_status = 'capturing',
      finalized_at = null,
      finalized_by = null,
      updated_at = v_changed_at
  where workspace_id = p_workspace_id
    and id = p_purchase_id
  returning * into v_purchase;

  v_after_purchase := pg_catalog.jsonb_build_object(
    'purchase_price', v_purchase.purchase_price,
    'total_purchase_cost', v_purchase.total_purchase_cost,
    'entry_status', v_purchase.entry_status,
    'finalized_at', v_purchase.finalized_at,
    'finalized_by', v_purchase.finalized_by
  );

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', line.id,
    'allocated_additional_cost', line.allocated_additional_cost,
    'allocated_total_cost', line.allocated_total_cost
  ) order by line.created_at, line.id), '[]'::jsonb)
  into v_after_lines
  from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', item.id,
    'status', item.status,
    'tax_purchase_cost', item.tax_purchase_cost,
    'allocated_purchase_cost', item.allocated_purchase_cost
  ) order by item.created_at, item.id), '[]'::jsonb)
  into v_after_items
  from public.inventory_items as item
  where item.workspace_id = p_workspace_id
    and item.purchase_id = p_purchase_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', lot.id,
    'unit_tax_purchase_cost', lot.unit_tax_purchase_cost,
    'remaining_tax_unit_costs', lot.remaining_tax_unit_costs,
    'remaining_unit_costs', lot.remaining_unit_costs,
    'unit_cost', lot.unit_cost,
    'received_quantity', lot.received_quantity,
    'remaining_quantity', lot.remaining_quantity
  ) order by lot.received_at, lot.id), '[]'::jsonb)
  into v_after_lots
  from public.stock_lots as lot
  where lot.workspace_id = p_workspace_id
    and lot.purchase_id = p_purchase_id;

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    changes
  ) values (
    p_workspace_id,
    'purchase',
    p_purchase_id,
    'purchase_reopened',
    v_actor_id,
    pg_catalog.jsonb_build_object(
      'purchase', pg_catalog.jsonb_build_object(
        'before', v_before_purchase,
        'after', v_after_purchase
      ),
      'lines', pg_catalog.jsonb_build_object(
        'before', v_before_lines,
        'after', v_after_lines
      ),
      'inventory_items', pg_catalog.jsonb_build_object(
        'before', v_before_items,
        'after', v_after_items
      ),
      'stock_lots', pg_catalog.jsonb_build_object(
        'before', v_before_lots,
        'after', v_after_lots
      )
    )
  ) returning id into v_event_id;

  return pg_catalog.jsonb_build_object(
    'purchaseId', p_purchase_id,
    'totalPurchaseCost', null,
    'allocatedTotalCost', 0,
    'entryStatus', 'capturing',
    'eventId', v_event_id
  );
end;
$function$;

create or replace function public.reopen_purchase_costing (
  p_workspace_id uuid,
  p_purchase_id  uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare result jsonb;
begin
  if not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode='42501',message='Kein Zugriff auf dieses Konto.';
  end if;
  perform public.lock_workspace_shop(p_workspace_id);
  insert into public.shop_history_operations values(pg_catalog.txid_current(),p_workspace_id,'purchase_reopen',p_purchase_id);
  result:=public.reopen_purchase_costing_with_inventory(p_workspace_id,p_purchase_id);
  delete from public.shop_history_operations where transaction_id=pg_catalog.txid_current() and workspace_id=p_workspace_id and operation='purchase_reopen' and entity_id=p_purchase_id;
  return result;
end;
$function$;

create or replace function public.replace_and_delete_brand (
  p_workspace_id         uuid,
  p_brand_id             uuid,
  p_replacement_brand_id uuid default null::uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_changed integer := 0;
  v_step_changed integer := 0;
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if p_brand_id is null or p_replacement_brand_id = p_brand_id then
    raise exception using errcode = '22023', message = 'Die Markenänderung ist ungültig.';
  end if;

  perform 1
  from public.brands
  where workspace_id = p_workspace_id and id = p_brand_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Die Marke wurde nicht gefunden.';
  end if;

  if p_replacement_brand_id is not null then
    perform 1
    from public.brands
    where workspace_id = p_workspace_id and id = p_replacement_brand_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Die Ersatzmarke wurde nicht gefunden.';
    end if;
  end if;

  update public.catalog_products
  set brand_id = p_replacement_brand_id,
      updated_at = now()
  where workspace_id = p_workspace_id and brand_id = p_brand_id;
  get diagnostics v_changed = row_count;

  update public.inventory_items
  set brand_id = p_replacement_brand_id,
      updated_at = now()
  where workspace_id = p_workspace_id and brand_id = p_brand_id;
  get diagnostics v_step_changed = row_count;
  v_changed := v_changed + v_step_changed;

  delete from public.brands
  where workspace_id = p_workspace_id and id = p_brand_id;

  return pg_catalog.jsonb_build_object('deleted', true, 'reassigned', v_changed);
end;
$function$;

create or replace function public.replace_bank_transactions (
  p_workspace_id uuid,
  p_transactions jsonb
)
  returns integer
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_expected_count integer;
  v_saved_count integer;
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if jsonb_typeof(p_transactions) <> 'array' then
    raise exception using errcode = '22023', message = 'Banktransaktionen müssen als Liste übergeben werden.';
  end if;

  select count(*), count(distinct transaction.id)
  into v_expected_count, v_saved_count
  from jsonb_to_recordset(p_transactions) as transaction(
    id uuid,
    booking_date date,
    value_date date,
    counterparty_name text,
    counterparty_iban text,
    purpose text,
    amount numeric,
    currency text,
    source_format text,
    status text,
    match_json jsonb,
    booked_at timestamptz
  );

  if v_expected_count <> v_saved_count then
    raise exception using errcode = '22023', message = 'Banktransaktions-IDs müssen eindeutig sein.';
  end if;

  perform 1
  from public.bank_transactions
  where workspace_id = p_workspace_id
  for update;

  insert into public.bank_transactions (
    id,
    workspace_id,
    booking_date,
    value_date,
    counterparty_name,
    counterparty_iban,
    purpose,
    amount,
    currency,
    source_format,
    status,
    match_json,
    booked_at
  )
  select
    transaction.id,
    p_workspace_id,
    transaction.booking_date,
    transaction.value_date,
    transaction.counterparty_name,
    transaction.counterparty_iban,
    transaction.purpose,
    transaction.amount,
    coalesce(transaction.currency, 'EUR'),
    transaction.source_format,
    coalesce(transaction.status, 'pending'),
    transaction.match_json,
    transaction.booked_at
  from jsonb_to_recordset(p_transactions) as transaction(
    id uuid,
    booking_date date,
    value_date date,
    counterparty_name text,
    counterparty_iban text,
    purpose text,
    amount numeric,
    currency text,
    source_format text,
    status text,
    match_json jsonb,
    booked_at timestamptz
  )
  on conflict (id) do update set
    workspace_id = excluded.workspace_id,
    booking_date = excluded.booking_date,
    value_date = excluded.value_date,
    counterparty_name = excluded.counterparty_name,
    counterparty_iban = excluded.counterparty_iban,
    purpose = excluded.purpose,
    amount = excluded.amount,
    currency = excluded.currency,
    source_format = excluded.source_format,
    status = excluded.status,
    match_json = excluded.match_json,
    booked_at = excluded.booked_at;

  delete from public.bank_transactions as existing
  where existing.workspace_id = p_workspace_id
    and not exists (
      select 1
      from jsonb_to_recordset(p_transactions) as incoming(id uuid)
      where incoming.id = existing.id
    );

  select count(*) into v_saved_count
  from public.bank_transactions
  where workspace_id = p_workspace_id;

  if v_saved_count <> v_expected_count then
    raise exception using errcode = 'P0001', message = 'Die Banktransaktionen wurden nicht vollständig gespeichert.';
  end if;

  return v_saved_count;
end;
$function$;

create or replace function public.reserve_vinted_photo_background_mask (
  p_user_id      uuid,
  p_workspace_id uuid,
  p_input_hash   text,
  p_provider     text,
  p_model        text
)
  returns jsonb
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_mask public.vinted_photo_background_masks;
  v_id uuid;
  v_path text;
begin
  if p_user_id is null or p_workspace_id is null
    or not public.user_can_access_workspace(p_workspace_id, p_user_id)
    or not exists (
      select 1 from public.workspace_members m
      join public.workspaces w on w.id = m.workspace_id
      where m.workspace_id = p_workspace_id and m.user_id = p_user_id
        and m.role in ('owner', 'admin') and w.archived_at is null
    ) then
    raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
  end if;
  if p_input_hash is null or p_input_hash !~ '^[a-f0-9]{64}$'
    or p_provider is distinct from 'openai'
    or p_model is null or length(btrim(p_model)) not between 1 and 120 then
    raise exception 'Ungueltige Maskendaten.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text, 460));
  select * into v_mask from public.vinted_photo_background_masks m
    where m.workspace_id = p_workspace_id and m.input_hash = p_input_hash and m.status = 'completed'
      and m.provider = 'openai' and m.model = btrim(p_model)
      and m.storage_path is not null
      and exists (select 1 from storage.objects o where o.bucket_id = 'marketplace-listing-masks' and o.name = m.storage_path)
    order by m.created_at desc limit 1;
  if found then
    return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', true);
  end if;
  if exists (select 1 from public.vinted_photo_background_masks where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending' and created_at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'mask_busy');
  end if;
  update public.vinted_photo_background_masks set status = 'unknown', error_code = 'interrupted', finished_at = now()
    where workspace_id = p_workspace_id and provider = 'openai' and status = 'pending';
  v_id := gen_random_uuid();
  v_path := p_workspace_id::text || '/' || v_id::text || '.png';
  insert into public.vinted_photo_background_masks(id, workspace_id, user_id, input_hash, provider, model, storage_path)
    values (v_id, p_workspace_id, p_user_id, p_input_hash, p_provider, btrim(p_model), v_path) returning * into v_mask;
  return jsonb_build_object('id', v_mask.id, 'storagePath', v_mask.storage_path, 'cached', false);
end;
$function$;

create or replace function public.resolve_legacy_sold_item (
  p_workspace_id      uuid,
  p_inventory_item_id uuid,
  p_action            text,
  p_reason            text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_inventory_item public.inventory_items;
  v_event public.inventory_reconciliation_events;
  v_sale_state text;
begin
  if v_actor_id is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_action <> 'restore_stock'
    or nullif(trim(p_reason), '') is null then
    raise exception using errcode = '22023', message = 'Aktion und Begruendung sind erforderlich.';
  end if;

  select *
  into v_inventory_item
  from public.inventory_items
  where id = p_inventory_item_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    raise no_data_found using message = 'Der Inventarartikel wurde nicht gefunden.';
  end if;

  select sale_state
  into v_sale_state
  from public.inventory_item_sale_states
  where inventory_item_id = p_inventory_item_id
    and workspace_id = p_workspace_id;

  if v_sale_state = 'legacy_sale_header_without_line' then
    raise exception using errcode = '22023', message = 'Korrektur erforderlich: Der Verkaufskopf besitzt keine passende Position.';
  end if;

  if v_sale_state <> 'legacy_sold_unverified' then
    raise exception using errcode = '22023', message = 'Nur ungepruefter verkaufter Altbestand kann zurueckgesetzt werden.';
  end if;

  perform set_config('flipbase.allow_inventory_sold_transition', 'on', true);

  update public.inventory_items
  set status = 'ready', updated_at = now()
  where id = p_inventory_item_id
    and workspace_id = p_workspace_id
  returning * into v_inventory_item;

  insert into public.inventory_reconciliation_events (
    workspace_id, inventory_item_id, actor_id, event_type,
    previous_status, new_status, reason
  ) values (
    p_workspace_id, p_inventory_item_id, v_actor_id, 'restore_stock',
    'sold', 'ready', trim(p_reason)
  )
  returning * into v_event;

  return jsonb_build_object(
    'inventory_item', to_jsonb(v_inventory_item),
    'event', to_jsonb(v_event)
  );
end;
$function$;

create or replace function public.save_number_series (
  p_workspace_id     uuid,
  p_entity_type      text,
  p_configuration    jsonb,
  p_expected_version integer default 0
)
  returns public.number_series
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_series public.number_series;
  v_timezone text := p_configuration->>'timezone';
  v_year integer;
  v_period integer;
  v_next bigint;
  v_leading text;
  v_number text;
begin
  if (select auth.uid()) is null or not (select public.can_administer_workspace(p_workspace_id)) then
    raise exception using errcode='42501',message='Nur Administratoren dürfen Nummernkreise ändern.';
  end if;
  perform 1 from public.workspaces where id=p_workspace_id and archived_at is null for update;
  if not found then raise exception using errcode='42501',message='Das Konto ist archiviert.'; end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name=v_timezone) then
    raise exception using errcode='22023',message='Die Zeitzone ist ungültig.';
  end if;
  insert into public.number_series(workspace_id,entity_type,label,prefix) values(p_workspace_id,p_entity_type,case p_entity_type when 'purchase' then 'Einkäufe' else 'Verkäufe' end,case p_entity_type when 'purchase' then 'B' else 'V' end) on conflict(workspace_id,entity_type) do nothing;
  select * into strict v_series from public.number_series where workspace_id=p_workspace_id and entity_type=p_entity_type for update;
  if p_expected_version <> v_series.version and not(p_expected_version=0 and v_series.version=1) then
    raise exception using errcode='40001',message='Der Nummernkreis wurde inzwischen geändert. Bitte neu laden.';
  end if;
  update public.number_series set label=p_configuration->>'label',prefix=p_configuration->>'prefix',separator=p_configuration->>'separator',include_year=(p_configuration->>'include_year')::boolean,minimum_digits=(p_configuration->>'minimum_digits')::integer,start_value=(p_configuration->>'start_value')::bigint,reset_yearly=(p_configuration->>'reset_yearly')::boolean,version=version+1,updated_at=statement_timestamp(),updated_by=(select auth.uid()) where id=v_series.id returning * into v_series;
  v_year := extract(year from statement_timestamp() at time zone v_timezone)::integer;
  v_period := case when v_series.reset_yearly then v_year else 0 end;
  select greatest(coalesce(last_value+1,v_series.start_value),v_series.start_value) into v_next from public.number_series_counters where series_id=v_series.id and period=v_period;
  v_next := coalesce(v_next,v_series.start_value);
  v_number := public.format_record_number(v_series.prefix,v_series.separator,case when v_series.include_year then v_year end,v_series.minimum_digits,v_next);
  v_leading := pg_catalog.concat_ws(v_series.separator,nullif(v_series.prefix,''),case when v_series.include_year then v_year::text end);
  if v_leading <> '' then v_leading := v_leading || v_series.separator; end if;
  -- Auch spätere Kollisionen prüfen, nicht nur die unmittelbar nächste Nummer.
  if exists(
    select 1 from public.number_assignments a
    cross join lateral (select substring(a.record_number from length(v_leading)+1) as suffix) parts
    where a.workspace_id=p_workspace_id and a.entity_type=p_entity_type
      and left(a.record_number,length(v_leading))=v_leading
      and case when parts.suffix ~ '^[0-9]{1,18}$' then
        parts.suffix::bigint >= v_next and a.record_number=public.format_record_number(v_series.prefix,v_series.separator,case when v_series.include_year then v_year end,v_series.minimum_digits,parts.suffix::bigint)
      else false end
  ) then
    raise exception using errcode='22023',message='Dieses Format würde eine bereits vergebene Nummer erneut erzeugen.';
  end if;
  update public.workspaces set numbering_timezone=v_timezone where id=p_workspace_id;
  insert into public.number_series_changes(workspace_id,series_id,changed_by,configuration) values(p_workspace_id,v_series.id,(select auth.uid()),to_jsonb(v_series)||jsonb_build_object('timezone',v_timezone));
  return v_series;
end;
$function$;

create or replace function public.save_sniper_watchlist (
  p_workspace_id uuid,
  p_id           uuid,
  p_title        text,
  p_catalog_id   integer,
  p_brand        text,
  p_search_text  text,
  p_price_from   numeric,
  p_price_to     numeric,
  p_condition    text,
  p_audience     text,
  p_sizes        text[],
  p_brand_id     integer
)
  returns uuid
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
    v_user uuid := (select auth.uid());
    v_existing public.sniper_watchlists;
    v_id uuid;
    v_restart boolean;
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    p_title := btrim(p_title);
    p_brand := nullif(btrim(p_brand), '');
    p_search_text := nullif(btrim(p_search_text), '');
    p_condition := nullif(btrim(p_condition), '');
    if coalesce(length(p_title), 0) not between 1 and 100
        or length(p_brand) > 100 or length(p_search_text) > 200 or length(p_condition) > 100
        or p_brand_id <= 0 then
        raise exception 'Name oder Suchkriterien sind ungültig.' using errcode = '22023';
    end if;
    if p_brand_id is not null and p_brand is null then
        raise exception 'Bitte wähle die Marke aus.' using errcode = '22023';
    end if;
    if p_catalog_id is not null and not exists (select 1 from public.vinted_listing_categories where id = p_catalog_id) then
        raise exception 'Bitte wähle eine verfügbare Vinted-Kategorie.' using errcode = '22023';
    end if;
    if p_audience not in ('women', 'men', 'both') or p_sizes is null or cardinality(p_sizes) > 7
        or not p_sizes <@ array['xs', 's', 'm', 'l', 'xl', 'xxl', '3xl'] then
        raise exception 'Zielgruppe oder Größe sind ungültig.' using errcode = '22023';
    end if;
    if (p_price_from is not null and (p_price_from not between 0 and 9999999999.99 or round(p_price_from, 2) <> p_price_from))
        or (p_price_to is not null and (p_price_to not between 0 and 9999999999.99 or round(p_price_to, 2) <> p_price_to))
        or p_price_from > p_price_to then
        raise exception 'Bitte gib gültige Preisgrenzen an.' using errcode = '22023';
    end if;
    select coalesce(array_agg(size order by size), '{}') into p_sizes
    from (select distinct unnest(p_sizes) as size) as normalized;
    perform public.lock_sniper_feed_changes();
    if p_id is null then
        if cardinality(public.sniper_watchlist_source_keys(p_catalog_id, p_audience, p_brand_id)) = 0 then
            raise exception 'Bitte wähle mindestens eine Unterkategorie oder eine Marke aus.' using errcode = '22023';
        end if;
        insert into public.sniper_watchlists(workspace_id, user_id, title, catalog_id, brand, brand_id,
            search_text, price_from, price_to, condition, audience, sizes)
        values (p_workspace_id, v_user, p_title, p_catalog_id, p_brand, p_brand_id,
            p_search_text, p_price_from, p_price_to, p_condition, p_audience, p_sizes)
        returning id into v_id;
        return v_id;
    end if;
    select * into v_existing from public.sniper_watchlists
    where id = p_id and workspace_id = p_workspace_id and user_id = v_user for update;
    if not found then
        raise exception 'Feed nicht gefunden.' using errcode = '42501';
    end if;
    if p_brand_id is null and p_brand is not distinct from v_existing.brand then
        p_brand_id := v_existing.brand_id;
    end if;
    if cardinality(public.sniper_watchlist_source_keys(p_catalog_id, p_audience, p_brand_id)) = 0 then
        raise exception 'Bitte wähle mindestens eine Unterkategorie oder eine Marke aus.' using errcode = '22023';
    end if;
    v_restart := v_existing.is_active and
        (v_existing.catalog_id, v_existing.brand, v_existing.brand_id, v_existing.search_text,
         v_existing.price_from, v_existing.price_to, v_existing.condition, v_existing.audience, v_existing.sizes)
        is distinct from (p_catalog_id, p_brand, p_brand_id, p_search_text,
         p_price_from, p_price_to, p_condition, p_audience, p_sizes);
    -- Umstellen und neuer Beginn passieren im selben Commit. Fehler lassen den alten Feed laufen.
    if v_restart then perform public.set_sniper_watchlist_active(p_workspace_id, p_id, false); end if;
    update public.sniper_watchlists set title = p_title, catalog_id = p_catalog_id, brand = p_brand,
        brand_id = p_brand_id, search_text = p_search_text, price_from = p_price_from, price_to = p_price_to,
        condition = p_condition, audience = p_audience, sizes = p_sizes,
        legacy_brand_id = case when p_brand is not distinct from v_existing.brand and p_brand_id is null then legacy_brand_id end
    where id = p_id;
    if v_restart then perform public.set_sniper_watchlist_active(p_workspace_id, p_id, true); end if;
    return p_id;
end;
$function$;

create or replace function public.set_catalog_product_archived (
  p_workspace_id uuid,
  p_product_id   uuid,
  p_archived     boolean
)
  returns public.catalog_products
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor uuid := (select auth.uid());
  v_product public.catalog_products;
  v_before timestamptz;
  v_workspace_archived_at timestamptz;
begin
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor is null or p_workspace_id is null or p_product_id is null then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  if p_archived is null then
    raise exception using errcode = '22023', message = 'Archivaktion fehlt.';
  end if;
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = v_actor for share;
  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  select archived_at into v_workspace_archived_at from public.workspaces
    where id = p_workspace_id for share;
  if v_workspace_archived_at is not null then
    raise exception using errcode = '55000', message = 'Dieses Konto ist archiviert.';
  end if;
  select * into v_product from public.catalog_products
    where workspace_id = p_workspace_id and id = p_product_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf diesen Artikel.';
  end if;
  if p_archived then
    if exists (select 1 from public.listings where workspace_id = p_workspace_id
      and catalog_product_id = p_product_id and status <> 'ended')
      or exists (select 1 from public.listings listing
        join public.inventory_items item on item.id = listing.inventory_item_id and item.workspace_id = listing.workspace_id
        join public.purchase_lines line on line.id = item.purchase_line_id and line.workspace_id = item.workspace_id
        where listing.workspace_id = p_workspace_id and line.catalog_product_id = p_product_id
          and listing.status <> 'ended') then
      raise exception using errcode = '22023', message = 'Bitte das Inserat zuerst beenden.';
    end if;
    if exists (select 1 from public.inventory_items item
      join public.purchase_lines line on line.id = item.purchase_line_id and line.workspace_id = item.workspace_id
      where item.workspace_id = p_workspace_id and line.catalog_product_id = p_product_id
        and item.status = 'reserved')
      or exists (select 1 from public.stock_movements movement
      join public.stock_lots lot on lot.id = movement.stock_lot_id
      where lot.workspace_id = p_workspace_id and lot.catalog_product_id = p_product_id
        and movement.reason in ('reservation', 'reservation_release')
      group by lot.id
      having sum(case when movement.reason = 'reservation' then movement.quantity else -movement.quantity end) > 0) then
      raise exception using errcode = '22023', message = 'Bitte die Reservierung zuerst klären.';
    end if;
    if exists (select 1 from public.store_order_items oi
      join public.store_orders o on o.id = oi.store_order_id
      where o.workspace_id = p_workspace_id and oi.catalog_product_id = p_product_id
        and o.status not in ('completed', 'cancelled'))
      or exists (select 1 from public.store_order_items oi
        join public.store_orders o on o.id = oi.store_order_id
        join public.inventory_items item on item.id = oi.inventory_item_id and item.workspace_id = o.workspace_id
        join public.purchase_lines line on line.id = item.purchase_line_id and line.workspace_id = item.workspace_id
        where o.workspace_id = p_workspace_id and line.catalog_product_id = p_product_id
          and o.status not in ('completed', 'cancelled')) then
      raise exception using errcode = '22023', message = 'Bitte den offenen Shopauftrag zuerst klären.';
    end if;
  end if;
  if (v_product.archived_at is not null) = p_archived then return v_product; end if;
  v_before := v_product.archived_at;
  update public.catalog_products
    set archived_at = case when p_archived then clock_timestamp() else null end,
        archived_by = case when p_archived then v_actor else null end
    where workspace_id = p_workspace_id and id = p_product_id
    returning * into v_product;
  insert into public.business_events(workspace_id, entity_type, entity_id, event_type, actor_id, changes)
    values (p_workspace_id, 'catalog_product', p_product_id,
      case when p_archived then 'catalog_product_archived' else 'catalog_product_restored' end,
      v_actor, jsonb_build_object('archived_at', jsonb_build_object('before', v_before, 'after', v_product.archived_at)));
  return v_product;
end;
$function$;

create or replace function public.set_inventory_item_archived (
  p_workspace_id uuid,
  p_item_id      uuid,
  p_archived     boolean
)
  returns public.inventory_items
  language plpgsql
  security definer
  set search_path to ''
  as $function$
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
$function$;

create or replace function public.set_listing_online (
  p_workspace_id uuid,
  p_listing_id   uuid
)
  returns public.listings
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_listing public.listings;
  v_item public.inventory_items;
  v_product public.catalog_products;
  v_archived_at timestamptz;
  v_entry_status text;
  v_inventory_item_id uuid;
  v_catalog_product_id uuid;
  v_purchase_id uuid;
  v_source_package_line_id uuid;
  v_available_qty integer;
begin
  if not (select public.can_access_workspace(p_workspace_id)) then raise exception using errcode = '42501', message = 'Du bist kein Mitglied dieses Kontos.'; end if;
  select archived_at into v_archived_at from public.workspaces where id = p_workspace_id for share;
  if v_archived_at is not null then raise exception using errcode = '42501', message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.'; end if;
  select inventory_item_id, catalog_product_id into v_inventory_item_id, v_catalog_product_id
    from public.listings where id = p_listing_id and workspace_id = p_workspace_id;
  if v_inventory_item_id is null and v_catalog_product_id is null then
    raise exception using errcode = '22023', message = 'Nur vorbereitete Inserate können online gesetzt werden.';
  end if;

  if v_inventory_item_id is not null then
    select purchase_id, source_package_line_id into v_purchase_id, v_source_package_line_id
      from public.inventory_items where id = v_inventory_item_id and workspace_id = p_workspace_id;
    if v_source_package_line_id is not null then
      select entry_status into v_entry_status from public.purchases where id = v_purchase_id and workspace_id = p_workspace_id for share;
      if v_entry_status is distinct from 'finalized' then raise exception using errcode = '42501', message = 'Bestand eines wieder geöffneten Einkaufs darf nicht verkaufsbereit gesetzt werden.'; end if;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_inventory_item_id::text || ':kleinanzeigen', 0));
    select * into v_item from public.inventory_items where id = v_inventory_item_id and workspace_id = p_workspace_id for update;
    select * into v_listing from public.listings where id = p_listing_id and workspace_id = p_workspace_id for update;
    if v_listing.id is null or v_listing.status <> 'prepared' then raise exception using errcode = '22023', message = 'Nur vorbereitete Inserate können online gesetzt werden.'; end if;
    if v_item.archived_at is not null or v_item.status not in ('received','needs_review','researched','ready','listed','returned') then raise exception using errcode = '22023', message = 'Dieser Artikel kann nicht online gestellt werden.'; end if;
    if v_item.status <> 'listed' then update public.inventory_items set status = 'listed' where id = v_item.id; end if;
    update public.listings set status = 'online', online_since = statement_timestamp() where id = v_listing.id returning * into v_listing;
    return v_listing;
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_catalog_product_id::text || ':kleinanzeigen', 0));
    select * into v_product from public.catalog_products where id = v_catalog_product_id and workspace_id = p_workspace_id for update;
    select * into v_listing from public.listings where id = p_listing_id and workspace_id = p_workspace_id for update;
    if v_listing.id is null or v_listing.status <> 'prepared' then raise exception using errcode = '22023', message = 'Nur vorbereitete Inserate können online gesetzt werden.'; end if;
    if v_product.archived_at is not null then raise exception using errcode = '22023', message = 'Dieses Produkt ist archiviert.'; end if;
    select coalesce(sum(remaining_quantity), 0) into v_available_qty from public.stock_lots where workspace_id = p_workspace_id and catalog_product_id = v_catalog_product_id;
    if v_available_qty <= 0 then raise exception using errcode = '22023', message = 'Für dieses Produkt ist kein verfügbarer Bestand vorhanden.'; end if;
    update public.listings set status = 'online', online_since = statement_timestamp() where id = v_listing.id returning * into v_listing;
    return v_listing;
  end if;
end;
$function$;

create or replace function public.set_purchase_line_eans (
  p_workspace_id uuid,
  p_lines        jsonb
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor uuid := (select auth.uid());
  v_line jsonb;
  v_line_id uuid;
  v_ean text;
begin
  if exists(select 1 from public.workspace_licenses as access_license where access_license.workspace_id=p_workspace_id) and not public.workspace_access_is_valid(p_workspace_id) then raise exception 'Beta-Zugang ist abgelaufen oder gesperrt' using errcode='42501'; end if;
  if v_actor is null or p_workspace_id is null or jsonb_typeof(p_lines) <> 'array'
    or not exists (
      select 1 from public.workspace_members as member
      where member.workspace_id = p_workspace_id and member.user_id = v_actor
    ) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  for v_line in select value from pg_catalog.jsonb_array_elements(p_lines) loop
    if pg_catalog.jsonb_typeof(v_line -> 'id') <> 'string'
      or (v_line ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(v_line -> 'ean') not in ('null', 'string') then
      raise exception using errcode = '22023', message = 'Die EAN-Zuordnung ist ungültig.';
    end if;
    v_line_id := (v_line ->> 'id')::uuid;
    v_ean := nullif(pg_catalog.btrim(v_line ->> 'ean'), '');
    if v_ean is not null and not public.is_valid_gtin(v_ean) then
      raise exception using errcode = '22023', message = 'Die EAN/GTIN ist ungültig.';
    end if;
    update public.purchase_lines as line
    set ean_snapshot = v_ean,
        updated_at = pg_catalog.clock_timestamp()
    from public.purchases as purchase
    where line.id = v_line_id
      and line.workspace_id = p_workspace_id
      and purchase.id = line.purchase_id
      and purchase.workspace_id = p_workspace_id
      and purchase.entry_status <> 'finalized';
    if not found then
      raise exception using errcode = '22023', message = 'Die Einkaufsposition ist nicht änderbar.';
    end if;
  end loop;
end;
$function$;

create or replace function public.set_sniper_watchlist_active (
  p_workspace_id uuid,
  p_id           uuid,
  p_active       boolean
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
    v_user uuid := (select auth.uid());
    v_feed public.sniper_watchlists;
    v_keys text[];
    v_new_categories integer;
    v_running_categories integer;
    v_limit integer;
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    if p_active is null then
        raise exception 'Feed-Status fehlt.' using errcode = '22023';
    end if;
    perform public.lock_sniper_feed_changes();
    select * into v_feed from public.sniper_watchlists
    where id = p_id and workspace_id = p_workspace_id and user_id = v_user for update;
    if not found then
        raise exception 'Feed nicht gefunden.' using errcode = '42501';
    end if;
    if v_feed.is_active = p_active then return; end if;
    if not p_active then
        update public.sniper_watchlists set is_active = false, started_at = null where id = p_id;
        return;
    end if;

    if v_feed.catalog_id is not null and not exists (
        select 1 from public.vinted_listing_categories where id = v_feed.catalog_id
    ) then
        raise exception 'Bitte wähle eine verfügbare Vinted-Kategorie.' using errcode = '22023';
    end if;
    v_keys := public.sniper_watchlist_source_keys(v_feed.catalog_id, v_feed.audience, v_feed.brand_id);
    if cardinality(v_keys) = 0 then
        raise exception 'Bitte wähle mindestens eine Unterkategorie oder eine Marke aus.'
            using errcode = '22023';
    end if;
    if (select count(*) from public.sniper_watchlists where user_id = v_user and is_active) >= 12 then
        raise exception 'Du kannst höchstens zwölf Vinted-Feeds gleichzeitig starten.' using errcode = '54000';
    end if;

    select count(*) into v_new_categories from unnest(v_keys) as wanted(source_key)
    where wanted.source_key like 'vinted-source|category|%'
      and not exists (
          select 1 from public.sniper_needed_feed_sources as needed where needed.key = wanted.source_key
      );
    if v_new_categories > 0 then
        select max_category_sources into v_limit from public.sniper_feed_settings where id = 1;
        select count(*) into v_running_categories from public.sniper_needed_feed_sources
        where key like 'vinted-source|category|%';
        if v_running_categories + v_new_categories > coalesce(v_limit, 10) then
            raise exception 'Diese Kategorie ist gerade ausgelastet. Wähle eine Marke oder versuche es später.'
                using errcode = '54000';
        end if;
    end if;

    perform public.ensure_sniper_feed_sources(v_keys);
    update public.sniper_watchlists set is_active = true, started_at = clock_timestamp() where id = p_id;
end;
$function$;

create or replace function public.set_workspace_company_logo (
  p_workspace_id uuid,
  p_logo_path    text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_profile public.workspace_company_profiles;
  v_tax_mode text;
  v_archived_at timestamptz;
  v_normalized_path text := nullif(pg_catalog.btrim(p_logo_path), '');
begin
  if (select auth.uid()) is null
    or p_workspace_id is null
    or not (select public.can_administer_workspace(p_workspace_id)) then
    raise exception using
      errcode = '42501',
      message = 'Nur Inhaber und Administratoren dürfen das Unternehmenslogo ändern.';
  end if;

  select tax_mode, archived_at
    into v_tax_mode, v_archived_at
  from public.workspaces
  where id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if v_archived_at is not null then
    raise exception using
      errcode = '55000',
      message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.';
  end if;

  if v_normalized_path is not null
    and not public.is_company_logo_path(v_normalized_path, p_workspace_id) then
    raise exception using errcode = '22023', message = 'Der Logo-Pfad ist ungültig.';
  end if;

  select * into v_profile
  from public.workspace_company_profiles
  where workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = '55000', message = 'Unternehmensprofil fehlt.';
  end if;

  if v_profile.logo_path is distinct from v_normalized_path then
    update public.workspace_company_profiles
    set logo_path = v_normalized_path,
        updated_at = statement_timestamp()
    where workspace_id = p_workspace_id
    returning * into v_profile;

    insert into public.business_events (
      workspace_id,
      entity_type,
      entity_id,
      event_type,
      actor_id,
      changes
    ) values (
      p_workspace_id,
      'company_profile',
      p_workspace_id,
      'company_profile_updated',
      (select auth.uid()),
      pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('logo_path'))
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'tax_mode', v_tax_mode,
    'can_edit', true
  );
end;
$function$;

create or replace function public.set_workspace_shop_enabled (
  p_workspace_id     uuid,
  p_enabled          boolean,
  p_expected_version bigint
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare state public.workspaces;
begin
  if (select auth.uid()) is null or not public.can_access_workspace(p_workspace_id) or not exists(
    select 1 from public.workspace_members where workspace_id=p_workspace_id and user_id=(select auth.uid()) and role in('owner','admin')
  ) then raise exception using errcode='42501',message='Nur Owner und Admin können die Bestandsführung ändern.'; end if;
  perform public.lock_workspace_shop(p_workspace_id);
  select * into strict state from public.workspaces where id=p_workspace_id for update;
  if p_expected_version is null or state.shop_version<>p_expected_version then
    raise exception using errcode='40001',message='Die Shop-Einstellung hat sich geändert. Bitte prüfe den aktuellen Stand.';
  end if;
  if p_enabled is null or (p_enabled and not state.shop_entitled) then
    raise exception using errcode='42501',message='Die Shop-Funktion ist für dieses Konto nicht freigeschaltet.';
  end if;
  update public.workspaces set shop_enabled=p_enabled where id=p_workspace_id;
  return public.get_workspace_shop_state(p_workspace_id);
end;
$function$;

create or replace function public.sniper_feed_bots (
  p_workspace_id uuid
)
  returns table (
    id    uuid,
    title text
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
    if not public.can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;

    return query
        select query.id, btrim(query.title) as title
        from public.sniper_queries as query
        where query.marketplace = 'vinted'
            and query.is_active
            and query.deleted_at is null
            and query.run_state <> 'invalid'
            and nullif(btrim(query.title), '') is not null
        order by lower(btrim(query.title)), query.id;
end;
$function$;

create or replace function public.sniper_feed_categories (
  p_workspace_id uuid
)
  returns table (
    catalog_id integer
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
    if not public.can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;

    -- Vinteds Katalogliste nennt keine Artikelkategorie. Vollständig belegt ist eine Kategorie
    -- nur durch einen reinen Kategorie-Bot; Marken-, Text- oder Preisfilter liefern nur einen
    -- Ausschnitt und schalten die Auswahl deshalb nicht frei.
    return query
        select distinct query.catalog_id
        from public.sniper_queries as query
        where query.marketplace = 'vinted'
            and query.is_active
            and query.deleted_at is null
            and query.run_state <> 'invalid'
            and query.catalog_id is not null
            and nullif(btrim(query.search_text), '') is null
            and query.brand_id is null
            and cardinality(query.brand_ids) = 0
            and cardinality(query.title_keywords) = 0
            and cardinality(query.excluded_title_keywords) = 0
            and query.price_from is null
            and query.price_to is null
        order by 1;
end;
$function$;

create or replace function public.sniper_feed_import_brand (
  p_workspace_id uuid,
  p_brand_id     integer
)
  returns text
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
    if not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    return (
        select min(name) from (
            select p.name from public.sniper_queries query
            cross join lateral unnest(query.brand_ids, query.brand_names) as p(id, name)
            where query.marketplace = 'vinted' and p.id = p_brand_id
            union
            select brand from public.sniper_watchlists
            where brand_id = p_brand_id and user_id = (select auth.uid()) and workspace_id = p_workspace_id
        ) as names
        where nullif(btrim(name), '') is not null
        having count(distinct lower(btrim(name))) = 1
    );
end;
$function$;

create or replace function public.sniper_feed_search (
  p_workspace_id uuid,
  p_watchlist_id uuid,
  p_brand        text,
  p_size         text,
  p_min_price    numeric,
  p_max_price    numeric,
  p_before_time  timestamp with time zone,
  p_before_id    uuid,
  p_limit        integer,
  p_title_query  text,
  p_catalog_id   integer,
  p_audience     text,
  p_sizes        text[],
  p_query_id     uuid,
  p_after_time   timestamp with time zone
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare
    v_user uuid := (select auth.uid());
    v_feed public.sniper_watchlists;
    v_source_ids uuid[];
    v_source_count integer;
    v_covered boolean;
    v_title_query tsquery;
    v_feed_query tsquery;
    v_audience integer[];
    v_saved_audience integer[];
    v_window_start timestamptz;
    v_last_checked_at timestamptz;
    v_rows jsonb := '[]';
    v_reported_at timestamptz;
begin
    if v_user is null or not public.sniper_can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    if p_query_id is not null then
        raise exception 'Wähle Deinen persönlichen Feed.' using errcode = '22023';
    end if;
    if p_limit is null or p_limit not between 1 and 100
        or (p_before_time is null) <> (p_before_id is null)
        or (p_before_time is not null and p_after_time is not null)
        or length(p_title_query) > 200 or length(p_brand) > 100
        or p_audience not in ('women','men','both')
        or p_size not in ('xs','s','m','l','xl','xxl','3xl')
        or p_sizes is null or cardinality(p_sizes) > 7
        or not p_sizes <@ array['xs','s','m','l','xl','xxl','3xl']
        or (p_min_price is not null and p_min_price not between 0 and 9999999999.99)
        or (p_max_price is not null and p_max_price not between 0 and 9999999999.99)
        or p_min_price > p_max_price then
        raise exception 'Ungültige Suchanfrage.' using errcode = '22023';
    end if;
    if p_watchlist_id is null then
        return jsonb_build_object('items', v_rows, 'covered', false, 'reported_at', null, 'last_checked_at', null);
    end if;
    select * into v_feed from public.sniper_watchlists
    where id = p_watchlist_id and workspace_id = p_workspace_id and user_id = v_user;
    if not found then raise exception 'Feed nicht gefunden.' using errcode = '42501'; end if;
    if not v_feed.is_active then
        return jsonb_build_object('items', v_rows, 'covered', false, 'reported_at', null, 'last_checked_at', null);
    end if;

    -- Abgedeckt ist ein Feed nur, wenn jede Quelle läuft, aufholt und kürzlich erfolgreich war.
    select array_agg(query.id), count(*), max(query.last_success_at),
        coalesce(bool_and(query.is_active and query.deleted_at is null and query.run_state <> 'invalid'
            and query.coverage_status <> 'limited'
            and query.last_success_at >= now() - make_interval(secs => greatest(60, query.poll_interval_ms * 2 / 1000) + 30)
        ), false)
    into v_source_ids, v_source_count, v_last_checked_at, v_covered
    from public.sniper_queries as query
    where query.query_key = any(public.sniper_watchlist_source_keys(v_feed.catalog_id, v_feed.audience, v_feed.brand_id));
    if v_source_count = 0 then
        return jsonb_build_object('items', v_rows, 'covered', false, 'reported_at', null, 'last_checked_at', null);
    end if;

    if nullif(btrim(p_title_query), '') is not null then
        select string_agg(quote_literal(lexeme) || ':*', ' & ')::tsquery
        into v_title_query
        from unnest(tsvector_to_array(to_tsvector('simple', p_title_query))) as lexeme;
    end if;
    if nullif(btrim(v_feed.search_text), '') is not null then
        select string_agg(quote_literal(lexeme) || ':*', ' & ')::tsquery
        into v_feed_query
        from unnest(tsvector_to_array(to_tsvector('simple', v_feed.search_text))) as lexeme;
    end if;
    v_audience := case when p_audience is not null then public.sniper_vinted_audience_root_ids(p_audience) end;
    v_saved_audience := case when v_feed.audience is not null then public.sniper_vinted_audience_root_ids(v_feed.audience) end;
    -- Die 100-Artikel-Grenze gilt pro Feed; keine pauschale 10-Minuten-Löschung für ruhige Nischen-Feeds.
    v_window_start := now() - interval '3 days';

    with recursive category_tree(root_id, id) as (
        select root, root from unnest(array_remove(
            array[p_catalog_id, v_feed.catalog_id] || v_audience || v_saved_audience, null)) as root
        union
        select tree.root_id, child.id from category_tree as tree
        join public.vinted_listing_categories as child on child.parent_id = tree.id
    ), matched as (
        select matched.listing_id, min(source.catalog_id) as source_catalog_id
        from public.sniper_query_matches as matched
        join public.sniper_queries as source on source.id = matched.query_id
        where matched.query_id = any(v_source_ids)
          and matched.first_matched_at >= v_window_start
          and not matched.is_seed
        group by matched.listing_id
    ), page as (
        select listing.id, listing.title, listing.url, listing.image_urls, listing.item_price,
            listing.total_price, listing.currency, listing.brand, listing.size, listing.condition,
            listing.is_hidden, listing.first_seen_at, listing.catalog_id, listing.country_code,
            case
                when category.id is null then null
                when category.path = '' then category.title
                else category.path || ' > ' || category.title
            end as category_path
        from matched
        join public.sniper_listings as listing on listing.id = matched.listing_id
        left join public.vinted_listing_categories as category on category.id = listing.catalog_id
        where listing.first_seen_at >= v_window_start
          and not listing.is_initial_stock
          and (p_after_time is null or listing.first_seen_at >= p_after_time)
          and (p_before_time is null or (listing.first_seen_at, listing.id) < (p_before_time, p_before_id))
          and (v_feed.brand is null or lower(btrim(listing.brand)) = lower(btrim(v_feed.brand)))
          and (v_feed_query is null or to_tsvector('simple', listing.title) @@ v_feed_query)
          and (v_feed.condition is null or lower(replace(v_feed.condition, ',', '')) = lower(replace(listing.condition, ',', '')))
          and (cardinality(v_feed.sizes) = 0 or exists (
              select 1 from unnest(v_feed.sizes) as size where public.sniper_feed_matches_size(listing.size, size)
          ))
          and (v_feed.price_from is null or listing.item_price >= v_feed.price_from)
          and (v_feed.price_to is null or listing.item_price <= v_feed.price_to)
          and ((v_feed.price_from is null and v_feed.price_to is null) or listing.currency = 'EUR')
          and (
              (v_feed.catalog_id is not null and v_feed.catalog_id <> all(public.sniper_vinted_audience_root_ids('both')))
              or (v_feed.catalog_id is null and v_saved_audience is null)
              or coalesce(listing.catalog_id, matched.source_catalog_id) is null
              or exists (
                  select 1 from category_tree
                  where root_id = any(coalesce(v_saved_audience, array[v_feed.catalog_id]))
                    and id = coalesce(listing.catalog_id, matched.source_catalog_id)
              )
          )
          and (v_title_query is null or to_tsvector('simple', listing.title || ' ' || coalesce(listing.brand, '')) @@ v_title_query)
          and (p_brand is null or lower(btrim(listing.brand)) = lower(btrim(p_brand)))
          and (p_size is null or public.sniper_feed_matches_size(listing.size, p_size))
          and (cardinality(p_sizes) = 0 or exists (
              select 1 from unnest(p_sizes) as requested_size where public.sniper_feed_matches_size(listing.size, requested_size)
          ))
          and (p_min_price is null or listing.item_price >= p_min_price)
          and (p_max_price is null or listing.item_price <= p_max_price)
          and ((p_min_price is null and p_max_price is null) or listing.currency = 'EUR')
          and (p_catalog_id is null or exists (
              select 1 from category_tree where root_id = p_catalog_id and id = coalesce(listing.catalog_id, matched.source_catalog_id)
          ))
          and (v_audience is null or exists (
              select 1 from category_tree where root_id = any(v_audience) and id = coalesce(listing.catalog_id, matched.source_catalog_id)
          ))
        order by listing.first_seen_at desc, listing.id desc
        limit p_limit
    )
    select coalesce(jsonb_agg(to_jsonb(page) order by first_seen_at desc, id desc), '[]'::jsonb) into v_rows from page;
    select reported_at into v_reported_at from public.sniper_runtime_status where id = 1;
    return jsonb_build_object('items', v_rows, 'covered', v_covered, 'reported_at', v_reported_at, 'last_checked_at', v_last_checked_at);
end;
$function$;

create or replace function public.sniper_search_feed_brands (
  p_workspace_id uuid,
  p_term         text
)
  returns table (
    brand text
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare
    v_term text := lower(btrim(coalesce(p_term, '')));
begin
    if not public.can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;
    if length(v_term) > 100 then
        raise exception 'Der Markenname ist zu lang.' using errcode = '22023';
    end if;

    -- Ein begrenzter Ausschnitt hält Vorschläge aus Sammelabrufen günstig.
    -- Ein bekannter Markenname kann auch ohne Vorschlag eingegeben werden.
    return query
        with recent as (
            select btrim(listing.brand) as name
            from public.sniper_listings as listing
            where listing.marketplace = 'vinted' and not listing.is_initial_stock
              and listing.first_seen_at >= now() - interval '3 days'
            order by listing.first_seen_at desc, listing.id desc
            limit 20000
        )
        select min(recent.name)
        from recent
        where length(recent.name) between 1 and 100 and strpos(lower(recent.name), v_term) > 0
        group by lower(recent.name)
        order by (strpos(lower(recent.name), v_term) = 1) desc, count(*) desc, min(recent.name)
        limit 25;
end;
$function$;

create or replace function public.sniper_supported_brands (
  p_workspace_id uuid
)
  returns table (
    brand text
  )
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
begin
    if not public.can_access_workspace(p_workspace_id) then
        raise exception 'Kein Zugriff auf dieses Konto.' using errcode = '42501';
    end if;

    -- Maßgeblich sind die im Bot eingestellten Marken, nicht zufällig mitgefundene.
    -- Alte Markenfilter ohne gespeicherten Namen behalten die Marken ihrer eigenen Funde.
    return query
        with configured as (
            select btrim(configured_brand.name) as brand
            from public.sniper_queries as query
            cross join unnest(query.brand_names) as configured_brand(name)
            where query.marketplace = 'vinted'
                and query.is_active
                and query.deleted_at is null
        ), legacy as (
            select btrim(listing.brand) as brand
            from public.sniper_listings as listing
            join public.sniper_queries as query on query.id = listing.discovered_by_query_id
            where query.marketplace = 'vinted'
                and query.is_active
                and query.deleted_at is null
                and query.brand_id is not null
                and cardinality(query.brand_names) = 0
                and listing.first_seen_at >= now() - interval '3 days'
                and not listing.is_initial_stock
        ), candidates as (
            select configured.brand from configured
            union all
            select legacy.brand from legacy
        )
        select min(candidates.brand) as brand
        from candidates
        where nullif(candidates.brand, '') is not null
        group by lower(candidates.brand)
        order by 1;
end;
$function$;

create or replace function public.unbundle_shipping_order (
  p_workspace_id     uuid,
  p_bundled_order_id uuid
)
  returns setof public.shipping_orders
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_snapshot jsonb;
  v_expected_ids text[];
  v_snapshot_ids text[];
begin
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  select bundled_orders_snapshot, bundled_order_ids
  into v_snapshot, v_expected_ids
  from public.shipping_orders
  where id = p_bundled_order_id
    and workspace_id = p_workspace_id
    and is_bundled = true
  for update;

  if not found then
    raise no_data_found using message = 'Das Sammelpaket wurde nicht gefunden.';
  end if;

  if jsonb_typeof(v_snapshot) <> 'array' or jsonb_array_length(v_snapshot) = 0 then
    raise exception using errcode = '22023', message = 'Das Sammelpaket enthält keinen wiederherstellbaren Snapshot.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_snapshot) as snapshot(order_row)
    where jsonb_typeof(snapshot.order_row) <> 'object'
      or jsonb_typeof(snapshot.order_row -> 'id') <> 'string'
      or jsonb_typeof(snapshot.order_row -> 'workspace_id') <> 'string'
      or snapshot.order_row ->> 'workspace_id' <> p_workspace_id::text
      or not (snapshot.order_row ->> 'id' = any(v_expected_ids))
  ) then
    raise exception using errcode = '22023', message = 'Der Snapshot des Sammelpakets ist ungültig.';
  end if;

  select array_agg(snapshot.order_row ->> 'id' order by snapshot.order_row ->> 'id')
  into v_snapshot_ids
  from jsonb_array_elements(v_snapshot) as snapshot(order_row);

  if v_snapshot_ids is distinct from (
    select array_agg(expected_id order by expected_id)
    from unnest(v_expected_ids) as expected_id
  ) then
    raise exception using errcode = '22023', message = 'Der Snapshot passt nicht zu den gebündelten Sendungen.';
  end if;

  delete from public.shipping_orders
  where id = p_bundled_order_id
    and workspace_id = p_workspace_id;

  return query
  insert into public.shipping_orders
  select (jsonb_populate_record(null::public.shipping_orders, snapshot.order_row)).*
  from jsonb_array_elements(v_snapshot) as snapshot(order_row)
  returning *;
end;
$function$;

create or replace function public.update_product_media_layout (
  p_product_id         uuid,
  p_ordered_media_ids  uuid[],
  p_expected_media_ids uuid[],
  p_workspace_id       uuid
)
  returns setof public.catalog_product_media
  language plpgsql
  set search_path to ''
  as $function$
declare v_current uuid[];
begin
  if (select auth.uid()) is null or not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Konto ist nicht zugänglich.';
  end if;
  perform 1 from public.catalog_products where id = p_product_id and workspace_id = p_workspace_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Produkt ist nicht zugänglich.';
  end if;
  if p_ordered_media_ids is null or p_expected_media_ids is null
    or array_position(p_ordered_media_ids, null) is not null
    or array_position(p_expected_media_ids, null) is not null
    or cardinality(p_ordered_media_ids) <> (select count(distinct id) from unnest(p_ordered_media_ids) id)
    or cardinality(p_expected_media_ids) <> (select count(distinct id) from unnest(p_expected_media_ids) id)
    or not p_ordered_media_ids <@ p_expected_media_ids then
    raise exception using errcode = '22023', message = 'Die Bilderliste ist ungültig.';
  end if;
  select coalesce(array_agg(id order by id), '{}'::uuid[]) into v_current
    from public.catalog_product_media where catalog_product_id = p_product_id and workspace_id = p_workspace_id;
  if not (v_current @> p_expected_media_ids and v_current <@ p_expected_media_ids) then
    raise exception using errcode = '40001', message = 'Die Bilder wurden zwischenzeitlich geändert. Bitte erneut laden.';
  end if;
  -- Entfernt nur ausdrücklich abgewählte Metadaten. Dateien räumt der Client nach Erfolg auf.
  delete from public.catalog_product_media where catalog_product_id = p_product_id and workspace_id = p_workspace_id
    and not (id = any(p_ordered_media_ids));
  -- Partiellen Unique-Index vor Vergabe des neuen Hauptbildes freigeben.
  update public.catalog_product_media set is_primary = false
    where catalog_product_id = p_product_id and workspace_id = p_workspace_id and is_primary;
  update public.catalog_product_media m set sort_order = (selected.position - 1)::integer, is_primary = selected.position = 1
    from unnest(p_ordered_media_ids) with ordinality selected(id, position)
    where m.id = selected.id and m.workspace_id = p_workspace_id and m.catalog_product_id = p_product_id;
  return query select m.* from public.catalog_product_media m
    where m.catalog_product_id = p_product_id and m.workspace_id = p_workspace_id order by m.sort_order;
end;
$function$;

create or replace function public.update_purchase_draft (
  p_workspace_id uuid,
  p_purchase_id  uuid,
  p_purchase     jsonb,
  p_expenses     jsonb default '[]'::jsonb,
  p_lines        jsonb default '[]'::jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_purchase public.purchases;
  v_existing_line public.purchase_lines;
  v_line jsonb;
  v_expense jsonb;
  v_line_id uuid;
  v_line_ids uuid[] := array[]::uuid[];
  v_line_refs jsonb := '{}'::jsonb;
  v_line_ref text;
  v_catalog_product_id uuid;
  v_target_line_id uuid;
  v_source_id uuid;
  v_supplier_id uuid;
  v_purchase_type text;
  v_mode text;
  v_total_expense_cents bigint;
  v_manual_cents bigint;
  v_requested_unit_total numeric := 0;
  v_requested_unit_max numeric := 0;
  v_max_purchase_lines constant integer := 1000;
  v_max_purchase_units constant integer := 100000;
  v_audit_before jsonb;
  v_audit_after jsonb;
  v_seller_details jsonb := public.normalize_purchase_seller_details(p_purchase);
  v_seller_details_before jsonb;
begin
  perform public.lock_workspace_shop(p_workspace_id);
  if (select auth.uid()) is null
    or not (select public.can_access_workspace(p_workspace_id)) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_workspace_id is null
    or p_purchase_id is null
    or pg_catalog.jsonb_typeof(p_purchase) <> 'object'
    or pg_catalog.jsonb_typeof(p_expenses) <> 'array'
    or pg_catalog.jsonb_typeof(p_lines) <> 'array' then
    raise exception using errcode = '22023', message = 'Die Einkaufsdaten sind ungültig.';
  end if;

  if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'purchase_price'), 'null')
      not in ('null', 'number')
    or (
      pg_catalog.jsonb_typeof(p_purchase -> 'purchase_price') = 'number'
      and (
        (p_purchase ->> 'purchase_price')::numeric < 0
        or pg_catalog.scale((p_purchase ->> 'purchase_price')::numeric) > 2
      )
    ) then
    raise exception using
      errcode = '22023',
      message = 'Der Kaufpreis muss centgenau und darf nicht negativ sein.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_purchase_id::text, 0)
  );

  select purchase.*
  into v_purchase
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_purchase.entry_status = 'finalized' then
    raise exception using
      errcode = '22023',
      message = 'Nur ein nicht finalisierter Einkaufsentwurf kann bearbeitet werden.';
  end if;

  v_seller_details_before := public.purchase_seller_details_snapshot(v_purchase);
  v_audit_before := public.purchase_draft_audit_snapshot(p_workspace_id, p_purchase_id);

  if pg_catalog.jsonb_array_length(p_lines) > v_max_purchase_lines then
    raise exception using
      errcode = '22023',
      message = 'Ein Einkauf ist auf 1.000 Positionen begrenzt.';
  end if;

  select
    coalesce(pg_catalog.max(candidate.quantity), 0),
    coalesce(pg_catalog.sum(candidate.quantity), 0)
  into v_requested_unit_max, v_requested_unit_total
  from (
    select case
      when pg_catalog.jsonb_typeof(element.value) = 'object'
        and pg_catalog.jsonb_typeof(element.value -> 'ordered_quantity') = 'number'
        and element.value ->> 'ordered_quantity' ~ '^[1-9][0-9]*$'
      then (element.value ->> 'ordered_quantity')::numeric
      else null
    end as quantity
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  ) as candidate;

  if v_requested_unit_max > v_max_purchase_units
    or v_requested_unit_total > v_max_purchase_units then
    raise exception using
      errcode = '22023',
      message = 'Die Menge ist auf 100.000 Einheiten je Position und Einkauf begrenzt.';
  end if;

  v_purchase_type := nullif(p_purchase ->> 'type', '');
  v_mode := coalesce(nullif(p_purchase ->> 'cost_allocation_mode', ''), 'even');
  if v_purchase_type not in ('single', 'mystery_pack', 'lot', 'pallet')
    or v_mode not in ('manual', 'even', 'value_weighted') then
    raise exception using errcode = '22023', message = 'Die Einkaufsdaten sind ungültig.';
  end if;

  if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'source_id'), 'null') not in ('null', 'string')
    or (
      nullif(pg_catalog.btrim(p_purchase ->> 'source_id'), '') is not null
      and (p_purchase ->> 'source_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
    raise exception using
      errcode = '22023',
      message = 'Die Einkaufsquelle gehört nicht zu diesem Konto.';
  end if;
  v_source_id := nullif(pg_catalog.btrim(p_purchase ->> 'source_id'), '')::uuid;
  if v_source_id is not null and not exists (
    select 1
    from public.sources as source
    where source.workspace_id = p_workspace_id
      and source.id = v_source_id
  ) then
    raise exception using
      errcode = '22023',
      message = 'Die Einkaufsquelle gehört nicht zu diesem Konto.';
  end if;

  if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'supplier_id'), 'null') not in ('null', 'string')
    or (
      nullif(pg_catalog.btrim(p_purchase ->> 'supplier_id'), '') is not null
      and (p_purchase ->> 'supplier_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
    raise exception using
      errcode = '22023',
      message = 'Der Lieferant gehört nicht zu diesem Konto.';
  end if;
  v_supplier_id := nullif(pg_catalog.btrim(p_purchase ->> 'supplier_id'), '')::uuid;
  if v_supplier_id is not null and not exists (
    select 1
    from public.suppliers as supplier
    where supplier.workspace_id = p_workspace_id
      and supplier.id = v_supplier_id
  ) then
    raise exception using
      errcode = '22023',
      message = 'Der Lieferant gehört nicht zu diesem Konto.';
  end if;

  if coalesce(
    p_purchase ->> 'pricing_mode',
    case when v_purchase_type = 'mystery_pack' then 'total' else 'individual' end
  ) = 'individual'
    and exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_lines) as line(value)
      where coalesce(nullif(line.value ->> 'price_mode', ''), 'priced') = 'open'
    ) then
    if coalesce(pg_catalog.jsonb_typeof(p_purchase -> 'purchase_price'), 'null') <> 'null' then
      raise exception using
        errcode = '22023',
        message = 'Ein Einkauf mit offenen Positionspreisen darf keinen Warenbetrag enthalten.';
    end if;

    if exists (
      select 1
      from public.purchase_lines as line
      where line.workspace_id = p_workspace_id
        and line.purchase_id = p_purchase_id
        and (
          line.received_quantity > 0
          or exists (
            select 1
            from public.inventory_items as item
            where item.workspace_id = p_workspace_id
              and item.purchase_line_id = line.id
          )
          or exists (
            select 1
            from public.stock_lots as lot
            where lot.workspace_id = p_workspace_id
              and lot.purchase_line_id = line.id
          )
        )
    ) then
      raise exception using
        errcode = '22023',
        message = 'Offene Einkaufspreise können nicht bei bereits übernommenem Bestand gespeichert werden.';
    end if;
  end if;

  for v_line in
    select element.value
    from pg_catalog.jsonb_array_elements(p_lines) as element(value)
  loop
    if v_line ? 'is_package' and pg_catalog.jsonb_typeof(v_line -> 'is_package') is distinct from 'boolean' then
      raise exception using errcode = '22023', message = 'Das Paketkennzeichen muss ein Wahrheitswert sein.';
    end if;
    v_line_ref := nullif(pg_catalog.btrim(v_line ->> 'client_ref'), '');
    if pg_catalog.jsonb_typeof(v_line) <> 'object'
      or v_line_ref is null
      or v_line_refs ? v_line_ref
      or pg_catalog.jsonb_typeof(v_line -> 'title_snapshot') <> 'string'
      or nullif(pg_catalog.btrim(v_line ->> 'title_snapshot'), '') is null
      or pg_catalog.jsonb_typeof(v_line -> 'line_kind') <> 'string'
      or v_line ->> 'line_kind' not in ('quantity', 'individual')
      or pg_catalog.jsonb_typeof(v_line -> 'ordered_quantity') <> 'number'
      or (v_line ->> 'ordered_quantity') !~ '^[1-9][0-9]*$'
      or coalesce(nullif(v_line ->> 'price_mode', ''), 'priced')
        not in ('priced', 'open', 'unpriced_mystery')
      or coalesce(pg_catalog.jsonb_typeof(v_line -> 'catalog_product_id'), 'null')
        not in ('null', 'string')
      or coalesce(pg_catalog.jsonb_typeof(v_line -> 'condition_snapshot'), 'null')
        not in ('null', 'string')
      or (
        pg_catalog.jsonb_typeof(v_line -> 'condition_snapshot') = 'string'
        and v_line ->> 'condition_snapshot' not in (
          'new', 'like_new', 'very_good', 'used', 'heavily_used', 'defective'
        )
      )
      or coalesce(pg_catalog.jsonb_typeof(v_line -> 'estimated_market_value'), 'null')
        not in ('null', 'number')
      or (
        pg_catalog.jsonb_typeof(v_line -> 'estimated_market_value') = 'number'
        and (
          (v_line ->> 'estimated_market_value')::numeric < 0
          or pg_catalog.scale((v_line ->> 'estimated_market_value')::numeric) > 2
        )
      ) then
      raise exception using errcode = '22023', message = 'Die Einkaufspositionen sind ungültig.';
    end if;

    if v_mode = 'manual' and (
      coalesce(pg_catalog.jsonb_typeof(v_line -> 'allocated_additional_cost'), 'null')
        not in ('null', 'number')
      or (
        pg_catalog.jsonb_typeof(v_line -> 'allocated_additional_cost') = 'number'
        and (
          (v_line ->> 'allocated_additional_cost')::numeric < 0
          or pg_catalog.scale((v_line ->> 'allocated_additional_cost')::numeric) > 2
        )
      )
    ) then
      raise exception using
        errcode = '22023',
        message = 'Die manuelle Kostenzuordnung muss centgenau und darf nicht negativ sein.';
    end if;

    if coalesce(p_purchase ->> 'pricing_mode', case when v_purchase_type = 'mystery_pack' then 'total' else 'individual' end) = 'total' then
      if coalesce(nullif(v_line ->> 'price_mode', ''), 'priced') <> 'unpriced_mystery'
        or coalesce(pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price'), 'null') <> 'null'
        or coalesce(pg_catalog.jsonb_typeof(v_line -> 'line_total'), 'null') <> 'null' then
        raise exception using
          errcode = '22023',
          message = 'Die Einkaufspositionen passen nicht zur Einkaufsart.';
      end if;
    elsif not (
      (
        coalesce(nullif(v_line ->> 'price_mode', ''), 'priced') = 'open'
        and coalesce(pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price'), 'null') = 'null'
        and coalesce(pg_catalog.jsonb_typeof(v_line -> 'line_total'), 'null') = 'null'
      )
      or (
        coalesce(nullif(v_line ->> 'price_mode', ''), 'priced') = 'priced'
        and pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price') = 'number'
        and pg_catalog.jsonb_typeof(v_line -> 'line_total') = 'number'
        and (v_line ->> 'unit_purchase_price')::numeric >= 0
        and (v_line ->> 'line_total')::numeric >= 0
        and pg_catalog.scale((v_line ->> 'unit_purchase_price')::numeric) <= 16
        and pg_catalog.scale((v_line ->> 'line_total')::numeric) <= 2
        and (v_line ->> 'line_total')::numeric = pg_catalog.round(
          (v_line ->> 'ordered_quantity')::integer
          * (v_line ->> 'unit_purchase_price')::numeric,
          2
        )
      )
    ) then
      raise exception using
        errcode = '22023',
        message = 'Die Einkaufspositionen passen nicht zur Einkaufsart.';
    end if;

    v_catalog_product_id := case
      when coalesce(pg_catalog.jsonb_typeof(v_line -> 'catalog_product_id'), 'null') = 'null'
        then null
      else (v_line ->> 'catalog_product_id')::uuid
    end;
    if (v_line ->> 'line_kind' = 'quantity' and v_catalog_product_id is null)
      or (v_line ->> 'line_kind' = 'individual' and v_catalog_product_id is not null)
      or (
        v_catalog_product_id is not null
        and not exists (
          select 1
          from public.catalog_products as product
          where product.workspace_id = p_workspace_id
            and product.id = v_catalog_product_id
        )
      ) then
      raise exception using errcode = '22023', message = 'Die Einkaufspositionen sind ungültig.';
    end if;

    v_existing_line := null;
    if v_line_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select line.*
      into v_existing_line
      from public.purchase_lines as line
      where line.id = v_line_ref::uuid
      for update;

      if found and (
        v_existing_line.workspace_id <> p_workspace_id
        or v_existing_line.purchase_id <> p_purchase_id
      ) then
        raise exception using errcode = '22023', message = 'Die Einkaufspositionen sind ungültig.';
      end if;
    end if;

    if v_existing_line.id is not null then
      if (
        v_existing_line.received_quantity > 0
        or exists (
          select 1
          from public.inventory_items as item
          where item.workspace_id = p_workspace_id
            and item.purchase_line_id = v_existing_line.id
        )
        or exists (
          select 1
          from public.stock_lots as lot
          where lot.workspace_id = p_workspace_id
            and lot.purchase_line_id = v_existing_line.id
        )
      ) and (
        v_existing_line.line_kind <> v_line ->> 'line_kind'
        or v_existing_line.ordered_quantity <> (v_line ->> 'ordered_quantity')::integer
        or v_existing_line.catalog_product_id is distinct from v_catalog_product_id
      ) then
        raise exception using
          errcode = '22023',
          message = 'Bereits erfasste Einkaufspositionen dürfen strukturell nicht verändert werden.';
      end if;

      update public.purchase_lines
      set is_package = coalesce((v_line ->> 'is_package')::boolean, is_package),
          catalog_product_id = v_catalog_product_id,
          title_snapshot = pg_catalog.btrim(v_line ->> 'title_snapshot'),
          ean_snapshot = case
            when v_line ? 'ean_snapshot'
              then nullif(pg_catalog.btrim(v_line ->> 'ean_snapshot'), '')
            else v_existing_line.ean_snapshot
          end,
          position_kind = coalesce(v_line ->> 'position_kind', 'stock'),
          line_kind = v_line ->> 'line_kind',
          ordered_quantity = (v_line ->> 'ordered_quantity')::integer,
          price_mode = coalesce(nullif(v_line ->> 'price_mode', ''), 'priced'),
          unit_purchase_price = case
            when coalesce(pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price'), 'null') = 'null'
              then null
            else (v_line ->> 'unit_purchase_price')::numeric
          end,
          line_total = case
            when coalesce(pg_catalog.jsonb_typeof(v_line -> 'line_total'), 'null') = 'null'
              then null
            else (v_line ->> 'line_total')::numeric
          end,
          allocated_additional_cost = case
            when v_mode = 'manual'
              then coalesce((v_line ->> 'allocated_additional_cost')::numeric, 0)
            else 0
          end,
          condition_snapshot = case
            when coalesce(pg_catalog.jsonb_typeof(v_line -> 'condition_snapshot'), 'null') = 'null'
              then null
            else v_line ->> 'condition_snapshot'
          end,
          estimated_market_value = case
            when coalesce(pg_catalog.jsonb_typeof(v_line -> 'estimated_market_value'), 'null') = 'null'
              then null
            else (v_line ->> 'estimated_market_value')::numeric
          end,
          updated_at = pg_catalog.clock_timestamp()
      where id = v_existing_line.id
      returning id into v_line_id;
    else
      insert into public.purchase_lines (
        position_kind,
      is_package,
        workspace_id, purchase_id, catalog_product_id, title_snapshot,
        ean_snapshot,
        line_kind, ordered_quantity, received_quantity, unit_purchase_price,
        line_total, allocated_additional_cost, price_mode, condition_snapshot,
        estimated_market_value
      ) values (
        coalesce(v_line ->> 'position_kind', 'stock'),
      coalesce((v_line ->> 'is_package')::boolean, false),
        p_workspace_id,
        p_purchase_id,
        v_catalog_product_id,
        pg_catalog.btrim(v_line ->> 'title_snapshot'),
        nullif(pg_catalog.btrim(v_line ->> 'ean_snapshot'), ''),
        v_line ->> 'line_kind',
        (v_line ->> 'ordered_quantity')::integer,
        0,
        case
          when coalesce(pg_catalog.jsonb_typeof(v_line -> 'unit_purchase_price'), 'null') = 'null'
            then null
          else (v_line ->> 'unit_purchase_price')::numeric
        end,
        case
          when coalesce(pg_catalog.jsonb_typeof(v_line -> 'line_total'), 'null') = 'null'
            then null
          else (v_line ->> 'line_total')::numeric
        end,
        case when v_mode = 'manual'
          then coalesce((v_line ->> 'allocated_additional_cost')::numeric, 0)
          else 0
        end,
        coalesce(nullif(v_line ->> 'price_mode', ''), 'priced'),
        case
          when coalesce(pg_catalog.jsonb_typeof(v_line -> 'condition_snapshot'), 'null') = 'null'
            then null
          else v_line ->> 'condition_snapshot'
        end,
        case
          when coalesce(pg_catalog.jsonb_typeof(v_line -> 'estimated_market_value'), 'null') = 'null'
            then null
          else (v_line ->> 'estimated_market_value')::numeric
        end
      ) returning id into v_line_id;
    end if;

    v_line_ids := pg_catalog.array_append(v_line_ids, v_line_id);
    v_line_refs := pg_catalog.jsonb_set(
      v_line_refs,
      array[v_line_ref],
      pg_catalog.to_jsonb(v_line_id::text),
      true
    );
  end loop;

  if exists (
    select 1
    from public.purchase_lines as line
    where line.workspace_id = p_workspace_id
      and line.purchase_id = p_purchase_id
      and line.id <> all(v_line_ids)
      and (
        line.received_quantity > 0
        or exists (
          select 1 from public.inventory_items as item
          where item.workspace_id = p_workspace_id
            and item.purchase_line_id = line.id
        )
        or exists (
          select 1 from public.stock_lots as lot
          where lot.workspace_id = p_workspace_id
            and lot.purchase_line_id = line.id
        )
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'Bereits erfasste Einkaufspositionen dürfen nicht entfernt werden.';
  end if;

  delete from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id;

  delete from public.purchase_lines as line
  where line.workspace_id = p_workspace_id
    and line.purchase_id = p_purchase_id
    and line.id <> all(v_line_ids);

  for v_expense in
    select element.value
    from pg_catalog.jsonb_array_elements(p_expenses) as element(value)
  loop
    if pg_catalog.jsonb_typeof(v_expense) <> 'object'
      or pg_catalog.jsonb_typeof(v_expense -> 'amount') <> 'number'
      or (v_expense ->> 'amount')::numeric <= 0
      or pg_catalog.scale((v_expense ->> 'amount')::numeric) > 2
      or coalesce(nullif(v_expense ->> 'allocation_method', ''), 'value_weighted')
        not in ('direct', 'quantity', 'value_weighted') then
      raise exception using errcode = '22023', message = 'Zusatzkosten sind ungültig.';
    end if;

    if coalesce(nullif(v_expense ->> 'allocation_method', ''), 'value_weighted') = 'direct' then
      v_line_ref := nullif(pg_catalog.btrim(v_expense ->> 'target_purchase_line_ref'), '');
      if v_line_ref is null or not (v_line_refs ? v_line_ref) then
        raise exception using
          errcode = '22023',
          message = 'Die direkte Kostenzuordnung verweist auf keine Einkaufsposition.';
      end if;
      v_target_line_id := (v_line_refs ->> v_line_ref)::uuid;
    else
      v_target_line_id := null;
    end if;

    insert into public.purchase_costs (
      workspace_id, purchase_id, type, amount, description,
      allocation_method, target_purchase_line_id, tax_treatment
    ) values (
      p_workspace_id,
      p_purchase_id,
      coalesce(nullif(pg_catalog.btrim(v_expense ->> 'type'), ''), 'other'),
      (v_expense ->> 'amount')::numeric,
      nullif(pg_catalog.btrim(v_expense ->> 'description'), ''),
      coalesce(nullif(v_expense ->> 'allocation_method', ''), 'value_weighted'),
      v_target_line_id,
      v_expense ->> 'tax_treatment'
    );
  end loop;

  select coalesce(pg_catalog.round(pg_catalog.sum(cost.amount) * 100), 0)::bigint
  into v_total_expense_cents
  from public.purchase_costs as cost
  where cost.workspace_id = p_workspace_id
    and cost.purchase_id = p_purchase_id;

  if pg_catalog.cardinality(v_line_ids) = 0 then
    null;
  elsif v_mode = 'manual' then
    select coalesce(pg_catalog.round(pg_catalog.sum(line.allocated_additional_cost) * 100), 0)::bigint
    into v_manual_cents
    from public.purchase_lines as line
    where line.id = any(v_line_ids);
    if v_manual_cents <> v_total_expense_cents then
      raise exception using
        errcode = '22023',
        message = 'Die manuelle Kostenverteilung stimmt nicht mit den Zusatzkosten überein.';
    end if;
  elsif v_total_expense_cents > 0 then
    with weights as (
      select
        line.id,
        ids.ordinality,
        case
          when v_mode = 'value_weighted' and totals.value_total > 0 then line.line_total
          else line.ordered_quantity::numeric
        end as weight
      from pg_catalog.unnest(v_line_ids) with ordinality as ids(id, ordinality)
      join public.purchase_lines as line on line.id = ids.id
      cross join (
        select pg_catalog.sum(candidate.line_total) as value_total
        from public.purchase_lines as candidate
        where candidate.id = any(v_line_ids)
      ) as totals
    ), shares as (
      select
        weights.*,
        v_total_expense_cents::numeric * weight
          / nullif(pg_catalog.sum(weight) over (), 0) as exact_cents
      from weights
    ), ranked as (
      select
        shares.*,
        pg_catalog.floor(exact_cents)::bigint as floor_cents,
        pg_catalog.row_number() over (
          order by exact_cents - pg_catalog.floor(exact_cents) desc, ordinality
        ) as remainder_rank,
        v_total_expense_cents
          - pg_catalog.sum(pg_catalog.floor(exact_cents)::bigint) over () as remainder_cents
      from shares
    )
    update public.purchase_lines as line
    set allocated_additional_cost = (
      ranked.floor_cents
        + case when ranked.remainder_rank <= ranked.remainder_cents then 1 else 0 end
    )::numeric / 100
    from ranked
    where line.id = ranked.id;
  end if;

  update public.purchases
  set source_id = v_source_id,
      supplier_id = v_supplier_id,
      content_status = coalesce(p_purchase ->> 'content_status', v_purchase.content_status),
      pricing_mode = coalesce(p_purchase ->> 'pricing_mode', v_purchase.pricing_mode),
      supplier_reference = nullif(btrim(p_purchase ->> 'supplier_reference'), ''),
      discount_amount = coalesce((p_purchase ->> 'discount_amount')::numeric, 0),
      type = v_purchase_type,
      title = coalesce(pg_catalog.btrim(p_purchase ->> 'title'), ''),
      purchase_date = (p_purchase ->> 'purchase_date')::date,
      purchase_price = (p_purchase ->> 'purchase_price')::numeric,
      cost_allocation_mode = v_mode,
      notes = nullif(pg_catalog.btrim(p_purchase ->> 'notes'), ''),
      tracking_number = nullif(pg_catalog.btrim(p_purchase ->> 'tracking_number'), ''),
      tracking_carrier = nullif(p_purchase ->> 'tracking_carrier', ''),
      tracking_status = coalesce(nullif(p_purchase ->> 'tracking_status', ''), 'pending'),
      seller_type = v_seller_details ->> 'seller_type',
      seller_name = v_seller_details ->> 'seller_name',
      seller_street = v_seller_details ->> 'seller_street',
      seller_address_extra = v_seller_details ->> 'seller_address_extra',
      seller_postal_code = v_seller_details ->> 'seller_postal_code',
      seller_city = v_seller_details ->> 'seller_city',
      seller_country_code = v_seller_details ->> 'seller_country_code',
      receipt_mode = coalesce(nullif(p_purchase ->> 'receipt_mode', ''), 'external'),
      updated_at = pg_catalog.clock_timestamp()
  where workspace_id = p_workspace_id
    and id = p_purchase_id
  returning * into v_purchase;

  -- Ein offener Nachtragsdialog soll einen zwischenzeitlich gespeicherten Entwurf
  -- nicht überschreiben; deshalb zählt auch dieser Weg die Version hoch.
  if public.purchase_seller_details_snapshot(v_purchase) is distinct from v_seller_details_before then
    update public.purchases
    set seller_details_version = seller_details_version + 1
    where workspace_id = p_workspace_id
      and id = p_purchase_id
    returning * into v_purchase;
  end if;

  v_audit_after := public.purchase_draft_audit_snapshot(p_workspace_id, p_purchase_id);
  if v_audit_before is distinct from v_audit_after then
    insert into public.business_events (
      workspace_id, entity_type, entity_id, event_type, actor_id, changes
    ) values (
      p_workspace_id, 'purchase', p_purchase_id, 'purchase_draft_updated', (select auth.uid()),
      pg_catalog.jsonb_build_object(
        'purchase', pg_catalog.jsonb_build_object('before', v_audit_before -> 'purchase', 'after', v_audit_after -> 'purchase'),
        'lines', pg_catalog.jsonb_build_object('before', v_audit_before -> 'lines', 'after', v_audit_after -> 'lines'),
        'costs', pg_catalog.jsonb_build_object('before', v_audit_before -> 'costs', 'after', v_audit_after -> 'costs')
      )
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'purchase', pg_catalog.to_jsonb(v_purchase),
    'purchase_costs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(cost) order by cost.created_at, cost.id)
      from public.purchase_costs as cost
      where cost.workspace_id = p_workspace_id
        and cost.purchase_id = p_purchase_id
    ), '[]'::jsonb),
    'purchase_lines', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(line) order by ids.ordinality)
      from pg_catalog.unnest(v_line_ids) with ordinality as ids(id, ordinality)
      join public.purchase_lines as line on line.id = ids.id
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.update_purchase_seller_details (
  p_workspace_id     uuid,
  p_purchase_id      uuid,
  p_expected_version integer,
  p_details          jsonb,
  p_reason           text    default null::text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_before public.purchases;
  v_after public.purchases;
  v_before_details jsonb;
  v_after_details jsonb;
  v_changes jsonb;
  v_reason text := nullif(pg_catalog.btrim(p_reason), '');
  v_event_id uuid;
begin
  if v_actor_id is null or not public.can_access_workspace(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;

  if p_purchase_id is null
    or p_expected_version is null
    or p_details is null
    or pg_catalog.jsonb_typeof(p_details) <> 'object' then
    raise exception using errcode = '22023', message = 'Die Verkäuferangaben sind ungültig.';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_object_keys(p_details) as detail(key)
    where detail.key <> all (array[
      'source_id', 'supplier_id', 'seller_type', 'seller_name',
      'seller_street', 'seller_address_extra',
      'seller_postal_code', 'seller_city', 'seller_country_code',
      'supplier_reference'
    ])
  ) then
    raise exception using
      errcode = '22023',
      message = 'Die Verkäuferangaben enthalten Felder, die nachträglich nicht geändert werden dürfen.';
  end if;

  if pg_catalog.char_length(v_reason) > 500 then
    raise exception using errcode = '22023', message = 'Der Grund darf höchstens 500 Zeichen lang sein.';
  end if;

  select purchase.*
  into v_before
  from public.purchases as purchase
  where purchase.workspace_id = p_workspace_id
    and purchase.id = p_purchase_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Der Einkauf wurde nicht gefunden.';
  end if;

  if v_before.seller_details_version <> p_expected_version then
    raise exception using
      errcode = '40001',
      message = 'Der Einkauf wurde zwischenzeitlich geändert. Bitte neu laden.';
  end if;

  v_after_details := public.normalize_purchase_seller_details(p_details);
  v_before_details := public.purchase_seller_details_snapshot(v_before);

  if (v_after_details ->> 'source_id') is not null and not exists (
    select 1
    from public.sources as source
    where source.workspace_id = p_workspace_id
      and source.id = (v_after_details ->> 'source_id')::uuid
  ) then
    raise exception using errcode = '22023', message = 'Die Quelle gehört nicht zu diesem Konto.';
  end if;

  if (v_after_details ->> 'supplier_id') is not null and not exists (
    select 1
    from public.suppliers as supplier
    where supplier.workspace_id = p_workspace_id
      and supplier.id = (v_after_details ->> 'supplier_id')::uuid
  ) then
    raise exception using errcode = '22023', message = 'Der Verkäufer gehört nicht zu diesem Konto.';
  end if;

  if v_after_details = v_before_details then
    return pg_catalog.jsonb_build_object('purchase', pg_catalog.to_jsonb(v_before), 'eventId', null);
  end if;

  update public.purchases
  set source_id = (v_after_details ->> 'source_id')::uuid,
      supplier_id = (v_after_details ->> 'supplier_id')::uuid,
      seller_type = v_after_details ->> 'seller_type',
      seller_name = v_after_details ->> 'seller_name',
      seller_street = v_after_details ->> 'seller_street',
      seller_address_extra = v_after_details ->> 'seller_address_extra',
      seller_postal_code = v_after_details ->> 'seller_postal_code',
      seller_city = v_after_details ->> 'seller_city',
      seller_country_code = v_after_details ->> 'seller_country_code',
      supplier_reference = v_after_details ->> 'supplier_reference',
      seller_details_version = v_before.seller_details_version + 1,
      updated_at = pg_catalog.clock_timestamp()
  where workspace_id = p_workspace_id
    and id = p_purchase_id
  returning * into v_after;

  select pg_catalog.jsonb_object_agg(
    detail.key,
    pg_catalog.jsonb_build_object(
      'before', v_before_details -> detail.key,
      'after', v_after_details -> detail.key
    )
  )
  into v_changes
  from pg_catalog.jsonb_object_keys(v_after_details) as detail(key)
  where (v_before_details -> detail.key) is distinct from (v_after_details -> detail.key);

  insert into public.business_events (
    workspace_id,
    entity_type,
    entity_id,
    event_type,
    actor_id,
    reason,
    changes
  ) values (
    p_workspace_id,
    'purchase',
    p_purchase_id,
    'purchase_seller_details_updated',
    v_actor_id,
    v_reason,
    v_changes
  ) returning id into v_event_id;

  return pg_catalog.jsonb_build_object('purchase', pg_catalog.to_jsonb(v_after), 'eventId', v_event_id);
end;
$function$;

create or replace function public.update_workspace_company_settings (
  p_workspace_id uuid,
  p_profile      jsonb,
  p_tax_mode     text
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_before public.workspace_company_profiles;
  v_after public.workspace_company_profiles;
  v_next public.workspace_company_profiles;
  v_tax_before text;
  v_archived_at timestamptz;
  v_normalized jsonb;
  v_before_json jsonb;
  v_after_json jsonb;
  v_changed_fields jsonb;
begin
  if (select auth.uid()) is null
    or p_workspace_id is null
    or not (select public.can_administer_workspace(p_workspace_id)) then
    raise exception using
      errcode = '42501',
      message = 'Nur Inhaber und Administratoren dürfen Unternehmensdaten ändern.';
  end if;

  if p_profile is null or pg_catalog.jsonb_typeof(p_profile) <> 'object' then
    raise exception using errcode = '22023', message = 'Die Unternehmensdaten sind ungültig.';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_object_keys(p_profile) as entry(key)
    where key <> all (array[
      'company_name',
      'legal_name',
      'legal_form',
      'email',
      'phone',
      'website',
      'street',
      'house_number',
      'postal_code',
      'city',
      'country_code',
      'mailing_address_enabled',
      'mailing_street',
      'mailing_house_number',
      'mailing_postal_code',
      'mailing_city',
      'mailing_country_code',
      'tax_number',
      'vat_id',
      'tax_office',
      'federal_state',
      'bank_account_holder',
      'bank_name',
      'iban',
      'bic'
    ])
  ) then
    raise exception using
      errcode = '22023',
      message = 'Die Unternehmensdaten enthalten unbekannte Felder.';
  end if;

  if p_tax_mode not in ('diff_25a', 'kleinunternehmer_19', 'regular_19') then
    raise exception using errcode = '22023', message = 'Der Steuermodus ist ungültig.';
  end if;

  if p_profile ? 'mailing_address_enabled'
    and pg_catalog.jsonb_typeof(p_profile -> 'mailing_address_enabled') <> 'boolean' then
    raise exception using
      errcode = '22023',
      message = 'Die Angabe zur Postanschrift ist ungültig.';
  end if;

  select tax_mode, archived_at
    into v_tax_before, v_archived_at
  from public.workspaces
  where id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'Kein Zugriff auf dieses Konto.';
  end if;
  if v_archived_at is not null then
    raise exception using
      errcode = '55000',
      message = 'Dieses Konto ist archiviert. Änderungen sind gesperrt.';
  end if;

  select * into v_before
  from public.workspace_company_profiles
  where workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = '55000', message = 'Unternehmensprofil fehlt.';
  end if;

  v_normalized := pg_catalog.jsonb_build_object(
    'company_name', nullif(pg_catalog.btrim(p_profile ->> 'company_name'), ''),
    'legal_name', nullif(pg_catalog.btrim(p_profile ->> 'legal_name'), ''),
    'legal_form', nullif(pg_catalog.btrim(p_profile ->> 'legal_form'), ''),
    'email', nullif(pg_catalog.btrim(p_profile ->> 'email'), ''),
    'phone', nullif(pg_catalog.btrim(p_profile ->> 'phone'), ''),
    'website', nullif(pg_catalog.btrim(p_profile ->> 'website'), ''),
    'street', nullif(pg_catalog.btrim(p_profile ->> 'street'), ''),
    'house_number', nullif(pg_catalog.btrim(p_profile ->> 'house_number'), ''),
    'postal_code', nullif(pg_catalog.btrim(p_profile ->> 'postal_code'), ''),
    'city', nullif(pg_catalog.btrim(p_profile ->> 'city'), ''),
    'country_code', nullif(pg_catalog.upper(pg_catalog.btrim(p_profile ->> 'country_code')), ''),
    'mailing_address_enabled',
      coalesce((p_profile ->> 'mailing_address_enabled')::boolean, false),
    'mailing_street', nullif(pg_catalog.btrim(p_profile ->> 'mailing_street'), ''),
    'mailing_house_number',
      nullif(pg_catalog.btrim(p_profile ->> 'mailing_house_number'), ''),
    'mailing_postal_code',
      nullif(pg_catalog.btrim(p_profile ->> 'mailing_postal_code'), ''),
    'mailing_city', nullif(pg_catalog.btrim(p_profile ->> 'mailing_city'), ''),
    'mailing_country_code',
      nullif(pg_catalog.upper(pg_catalog.btrim(p_profile ->> 'mailing_country_code')), ''),
    'tax_number', nullif(pg_catalog.btrim(p_profile ->> 'tax_number'), ''),
    'vat_id', nullif(pg_catalog.btrim(p_profile ->> 'vat_id'), ''),
    'tax_office', nullif(pg_catalog.btrim(p_profile ->> 'tax_office'), ''),
    'federal_state', nullif(pg_catalog.btrim(p_profile ->> 'federal_state'), ''),
    'bank_account_holder',
      nullif(pg_catalog.btrim(p_profile ->> 'bank_account_holder'), ''),
    'bank_name', nullif(pg_catalog.btrim(p_profile ->> 'bank_name'), ''),
    'iban',
      nullif(
        pg_catalog.upper(
          pg_catalog.regexp_replace(coalesce(p_profile ->> 'iban', ''), '[[:space:]]', '', 'g')
        ),
        ''
      ),
    'bic',
      nullif(
        pg_catalog.upper(
          pg_catalog.regexp_replace(coalesce(p_profile ->> 'bic', ''), '[[:space:]]', '', 'g')
        ),
        ''
      )
  );

  v_next := pg_catalog.jsonb_populate_record(v_before, v_normalized);

  if v_next.legal_form is not null
    and v_next.legal_form not in ('sole_proprietorship', 'gbr', 'ug', 'gmbh', 'other') then
    raise exception using errcode = '22023', message = 'Die Rechtsform ist ungültig.';
  end if;
  if v_next.country_code is not null and v_next.country_code !~ '^[A-Z]{2}$' then
    raise exception using errcode = '22023', message = 'Der Ländercode ist ungültig.';
  end if;
  if v_next.mailing_country_code is not null
    and v_next.mailing_country_code !~ '^[A-Z]{2}$' then
    raise exception using
      errcode = '22023',
      message = 'Der Ländercode der Postanschrift ist ungültig.';
  end if;

  v_before_json :=
    (to_jsonb(v_before) - array['workspace_id', 'created_at', 'updated_at', 'logo_path'])
    || pg_catalog.jsonb_build_object('tax_mode', v_tax_before);

  if (to_jsonb(v_before) - array['workspace_id', 'created_at', 'updated_at', 'logo_path'])
    is distinct from
    (to_jsonb(v_next) - array['workspace_id', 'created_at', 'updated_at', 'logo_path']) then
    update public.workspace_company_profiles
    set company_name = v_next.company_name,
        legal_name = v_next.legal_name,
        legal_form = v_next.legal_form,
        email = v_next.email,
        phone = v_next.phone,
        website = v_next.website,
        street = v_next.street,
        house_number = v_next.house_number,
        postal_code = v_next.postal_code,
        city = v_next.city,
        country_code = v_next.country_code,
        mailing_address_enabled = v_next.mailing_address_enabled,
        mailing_street = v_next.mailing_street,
        mailing_house_number = v_next.mailing_house_number,
        mailing_postal_code = v_next.mailing_postal_code,
        mailing_city = v_next.mailing_city,
        mailing_country_code = v_next.mailing_country_code,
        tax_number = v_next.tax_number,
        vat_id = v_next.vat_id,
        tax_office = v_next.tax_office,
        federal_state = v_next.federal_state,
        bank_account_holder = v_next.bank_account_holder,
        bank_name = v_next.bank_name,
        iban = v_next.iban,
        bic = v_next.bic,
        updated_at = statement_timestamp()
    where workspace_id = p_workspace_id;
  end if;

  if v_tax_before is distinct from p_tax_mode then
    update public.workspaces
    set tax_mode = p_tax_mode,
        updated_at = statement_timestamp()
    where id = p_workspace_id;
  end if;

  select * into strict v_after
  from public.workspace_company_profiles
  where workspace_id = p_workspace_id;

  v_after_json :=
    (to_jsonb(v_after) - array['workspace_id', 'created_at', 'updated_at', 'logo_path'])
    || pg_catalog.jsonb_build_object('tax_mode', p_tax_mode);

  select coalesce(pg_catalog.jsonb_agg(changed.key order by changed.key), '[]'::jsonb)
    into v_changed_fields
  from (
    select entry.key
    from pg_catalog.jsonb_object_keys(v_after_json) as entry(key)
    where v_before_json -> entry.key is distinct from v_after_json -> entry.key
  ) as changed;

  if pg_catalog.jsonb_array_length(v_changed_fields) > 0 then
    insert into public.business_events (
      workspace_id,
      entity_type,
      entity_id,
      event_type,
      actor_id,
      changes
    ) values (
      p_workspace_id,
      'company_profile',
      p_workspace_id,
      'company_profile_updated',
      (select auth.uid()),
      pg_catalog.jsonb_build_object('fields', v_changed_fields)
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'profile', to_jsonb(v_after),
    'tax_mode', p_tax_mode,
    'can_edit', true
  );
end;
$function$;

-- Ausschließlich ausgediente Funktionen entfernen. Keine Kaskade auf abhängige Objekte.
drop function public.account_subscription_active_workspaces(p_actor uuid);
drop function public.account_subscription_single_workspace(p_booking public.cloud_beta_subscriptions);
drop function public.archive_workspace(p_workspace_id uuid);
drop function public.create_workspace(p_name text);
drop function public.restore_workspace(p_workspace_id uuid);
drop function public.set_workspace_archive_state(p_workspace_id uuid, p_archived boolean);
