-- Geschenkte Cloud-Konten prüfen die Arbeitsplatzkapazität ohne Abhängigkeit vom vorrätigen IP-Pool und liefern die Kapazität im Betreiberbericht.
set check_function_bodies = off;

create or replace function public.grant_customer_extra(p_actor uuid,p_account uuid,p_request uuid,p_kind text,p_quantity integer,p_expires timestamptz,p_note text)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare booking public.cloud_beta_subscriptions; seats integer;
begin
 if not exists(select 1 from public.platform_operators where user_id=p_actor) then raise insufficient_privilege; end if;
 perform pg_catalog.pg_advisory_xact_lock(91731,1);
 if exists(select 1 from public.customer_extras where request_id=p_request and created_by=p_actor and account_id=p_account) then return; end if;
 if (p_kind='note' and length(trim(p_note))=0) or (p_expires is not null and (p_kind<>'cloud' or p_expires<=now())) then raise invalid_parameter_value; end if;
 insert into public.customer_extras(request_id,account_id,kind,quantity,expires_at,note,created_by)
 values(p_request,p_account,p_kind,p_quantity,p_expires,p_note,p_actor);
 if p_kind='cloud' then
   select * into strict booking from public.cloud_beta_subscriptions where account_id=p_account for update;
   seats:=booking.seats+public.account_cloud_addon_seats(booking);
   if not coalesce(public.account_beta_has_access(booking),false) or booking.subscription_status<>'active'
     or booking.subscription_id is null or p_quantity>least(public.account_beta_checkout_capacity(p_account),99999)-seats
     or exists(select 1 from public.account_subscription_changes where booking_id=booking.id and status in ('processing','pending_payment'))
     then raise exception 'Kein freier Platz oder kein aktives Abo' using errcode='55000'; end if;
   insert into public.account_subscription_changes(id,account_id,booking_id,expected_revision,details,status,expires_at,addon_status,addon_paid_until,addon_cancels_at)
    values(p_request,p_account,booking.id,booking.revision,jsonb_build_object('kind','gift','subscriptionId',booking.subscription_id,'additionalSeats',p_quantity),
      'applied',coalesce(p_expires,'infinity'),'gift',coalesce(p_expires,'infinity'),p_expires);
 end if;
end;
$$;

create or replace function public.partner_report(p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
 if not exists(select 1 from public.platform_operators where user_id=p_actor) then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'partners',coalesce((select jsonb_agg(p order by p.name) from public.referral_partners p),'[]'),
 'codes',coalesce((select jsonb_agg(c order by c.created_at desc) from public.billing_promotions c where c.stripe_code_id is not null),'[]'),
 'commissions',coalesce((select jsonb_agg(c order by c.paid_at desc) from public.partner_commissions c),'[]'),
 'payouts',coalesce((select jsonb_agg(p order by p.paid_at desc) from public.partner_payouts p),'[]'),
 'customers',coalesce((select jsonb_object_agg(b.account_id,jsonb_build_object(
   'plan',b.plan_key,'since',b.first_paid_at,'paid',public.account_beta_has_access(b),
   'status',b.subscription_status,'until',b.paid_until,'ends',b.cancels_at,'scheduled',b.scheduled_plan_key,
   'seats',b.seats,'extras',coalesce(b.addon_seats,0),'used',public.account_beta_used(b.id),
   'capacity',public.account_beta_checkout_capacity(b.account_id),
   'bookings',(public.account_beta_status(b.account_id)->'cloudAccountBookings'),
   'credit',public.account_beta_credit_balance(b.account_id,null),
   'balance',public.listing_ai_purchased_credit_balance(b.account_id)
 )) from public.cloud_beta_subscriptions b where b.account_id is not null),'{}'),
 'invoices',coalesce((select jsonb_agg(jsonb_build_object('account_id',m.account_id,'first_order',m.first_order,
   'paid_at',m.paid_at,'paid_cents',m.paid_cents,'discount_cents',m.discount_cents,
   'stripe_code_id',m.stripe_code_id,'refunded',exists(select 1 from public.membership_refunds f where f.payment_intent=any(m.payment_intents)))
   order by m.paid_at desc) from public.membership_receipts m),'[]'),
 'gifts',coalesce((select jsonb_agg(g order by g.created_at desc) from public.customer_extras g),'[]'));
end;
$$;

revoke all on function public.partner_report(uuid) from public,anon,authenticated;
grant execute on function public.partner_report(uuid) to service_role;
revoke all on function public.grant_customer_extra(uuid,uuid,uuid,text,integer,timestamptz,text) from public,anon,authenticated;
grant execute on function public.grant_customer_extra(uuid,uuid,uuid,text,integer,timestamptz,text) to service_role;
