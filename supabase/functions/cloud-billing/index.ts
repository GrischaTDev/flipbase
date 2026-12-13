import { refreshCloudAddons } from './account-cloud-addons.ts';
import {
  cancelAccountPayment,
  expirePendingAccountPayments,
  pendingPaymentDetails,
} from './account-payment-cancellation.ts';
import {
  accountCheckout,
  accountPortalSession,
  accountPrices,
  accountSalesEnabled,
  readAccountBooking,
  reconcileAccount,
  refreshAccount,
  validSeats,
  seatPrice,
  type AccountBooking,
} from './account-subscription.ts';
import {
  accountChangeCancel,
  accountChangeConfirm,
  AccountChangeError,
  accountChangePreview,
} from './account-subscription-change.ts';
import {
  accountPlans,
  configuredAccountPlans,
  isAccountPlan,
} from './account-subscription-plans.ts';
import { resolveAccountPilot } from './account-subscription-pilot.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import Stripe from 'npm:stripe@23.2.0';
import { managePartners, PromotionError } from './partner-management.ts';
import { recordReceipt, recordRefund } from './partner-receipts.ts';
import { readLimitedJsonBody } from '../_shared/limited-request-body.ts';
import { creditCheckout, creditStatus, reconcileCreditPayment } from './credit-purchase.ts';
import { receiveContractRequest, retryContractRequestEmails } from './public-contract-requests.ts';
import {
  contractRecorder,
  ContractConsentError,
  retryContractConfirmations,
} from './contract-confirmation.ts';
import {
  checkout,
  checkoutEnabled,
  newStripe,
  readBooking,
  reconcile,
  type Booking,
} from './stripe-subscription.ts';

const appUrl = Deno.env.get('CLOUD_BILLING_APP_URL') ?? 'https://app.flipbase.de';
const origins = new Set([appUrl, 'https://flipbase.de']);
if (
  /^http:\/\/(?:kong|127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(Deno.env.get('SUPABASE_URL') ?? '')
) {
  origins.add('http://127.0.0.1:4200');
  origins.add('http://localhost:4200');
}
const workspacePattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const database = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: {
        'Cache-Control': 'no-store',
        Vary: 'Origin',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
        ...(origin && origins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
      },
    });
  if (origin && !origins.has(origin)) return reply({ error: 'origin' }, 403);
  if (request.method === 'GET' && new URL(request.url).pathname.endsWith('/portal')) {
    const portal = Deno.env.get('CLOUD_BILLING_PORTAL_URL') ?? '';
    if (!/^https:\/\/billing\.stripe\.com\/p\/login\/[a-zA-Z0-9_]+$/.test(portal))
      return reply({ error: 'portal_unavailable' }, 503);
    return new Response(null, {
      status: 303,
      headers: { Location: portal, 'Cache-Control': 'no-store' },
    });
  }
  if (request.method === 'OPTIONS') return reply({});
  if (request.method !== 'POST') return reply({ error: 'method' }, 405);
  const price = Deno.env.get('STRIPE_CLOUD_PRICE_ID') ?? '';
  try {
    const db = database();
    const requestRoute = new URL(request.url).pathname.split('/').at(-1);
    if (requestRoute === 'cancel' || requestRoute === 'withdraw') {
      const result = await receiveContractRequest(request, db, requestRoute);
      return reply(result.body, result.status);
    }
    const signature = request.headers.get('stripe-signature');
    if (signature) {
      const secret = Deno.env.get('STRIPE_CLOUD_WEBHOOK_SECRET');
      if (!secret) return reply({ error: 'configuration' }, 503);
      const stripe = newStripe();
      let event: Stripe.Event;
      try {
        event = await stripe.webhooks.constructEventAsync(
          await request.text(),
          signature,
          secret,
          300,
          Stripe.createSubtleCryptoProvider(),
        );
      } catch {
        return reply({ error: 'signature' }, 400);
      }
      if (await reconcileCreditPayment(stripe, db, event)) return reply({ received: true });
      if (event.type === 'charge.refunded') {
        await recordRefund(db, event.data.object);
        return reply({ received: true });
      }
      let subId: string | null = null;
      let customerId: string | null = null;
      if (
        event.type === 'invoice.paid' ||
        event.type === 'invoice.voided' ||
        event.type === 'invoice.payment_failed' ||
        event.type === 'invoice.payment_action_required' ||
        event.type === 'invoice.finalized'
      ) {
        const invoice = event.data.object;
        const id = invoice.parent?.subscription_details?.subscription;
        subId = typeof id === 'string' ? id : null;
        customerId = typeof invoice.customer === 'string' ? invoice.customer : null;
      } else if (
        event.type === 'customer.subscription.created' ||
        event.type === 'customer.subscription.updated' ||
        event.type === 'customer.subscription.pending_update_applied' ||
        event.type === 'customer.subscription.pending_update_expired' ||
        event.type === 'customer.subscription.deleted'
      ) {
        subId = event.data.object.id;
        customerId =
          typeof event.data.object.customer === 'string' ? event.data.object.customer : null;
      } else if (event.type === 'checkout.session.completed') {
        const session = event.data.object;
        subId = typeof session.subscription === 'string' ? session.subscription : null;
        customerId = typeof session.customer === 'string' ? session.customer : null;
      }
      if (customerId && subId) {
        const { data, error } = await db
          .from('cloud_beta_subscriptions')
          .select('*')
          .eq('customer_id', customerId)
          .maybeSingle();
        if (error) throw error;
        if (data) {
          const { data: seen, error: readError } = await db
            .from('cloud_beta_webhook_receipts')
            .select('id')
            .eq('event_id', event.id)
            .maybeSingle();
          if (readError) throw readError;
          if (!seen) {
            if (data.account_id) {
              const prices = accountPrices();
              if (!configuredAccountPlans(prices).length)
                throw new Error('Tarifkonfiguration fehlt');
              await reconcileAccount(stripe, db, data as AccountBooking, subId, prices);
              if (event.type === 'invoice.paid')
                await recordReceipt(
                  stripe,
                  db,
                  data as AccountBooking,
                  subId,
                  event.data.object.id,
                );
            } else {
              if (!price) throw new Error('Pilotpreis fehlt');
              await reconcile(stripe, db, data as Booking, subId, price);
            }
            const { error: recordError } = await db
              .from('cloud_beta_webhook_receipts')
              .upsert({ event_id: event.id }, { onConflict: 'event_id', ignoreDuplicates: true });
            if (recordError) throw recordError;
          }
        }
      }
      return reply({ received: true });
    }
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply({ error: 'auth' }, 401);
    const internal = new URL(request.url).pathname.endsWith('/reconcile');
    if (internal) {
      if (token !== Deno.env.get('CLOUD_BILLING_RECONCILE_TOKEN'))
        return reply({ error: 'auth' }, 403);

      await retryContractRequestEmails(db).catch(() => {
        console.error(
          'Offene E-Mails zu Vertragserklärungen konnten nicht erneut versendet werden.',
        );
      });
      await retryContractConfirmations(db).catch(() => {
        console.error('Offene Vertragsbestätigungen konnten nicht erneut versendet werden.');
      });
      const { error: cleanupError } = await db.rpc('cloud_beta_release_expired');
      if (cleanupError) throw cleanupError;
      const prices = accountPrices();
      let processed = 0;
      if (configuredAccountPlans(prices).length) {
        const accountStripe = newStripe();
        await expirePendingAccountPayments(accountStripe, db, prices).catch(() => {
          console.error('Offene Zahlungen konnten nicht auf Ablauf geprüft werden.');
        });
        await refreshCloudAddons(accountStripe, db).catch(() => {
          console.error('Nachbuchungen konnten nicht abgerufen werden.');
        });
        const { data: accounts, error: accountError } = await db
          .from('cloud_beta_subscriptions')
          .select('*')
          .not('account_id', 'is', null)
          .not('subscription_status', 'in', '(available,canceled,incomplete_expired)')
          .or(
            'reconciled_at.is.null,reconciled_at.lt.' +
              new Date(Date.now() - 10 * 60000).toISOString(),
          )
          .order('reconciled_at', { nullsFirst: true })
          .limit(5);
        if (accountError) throw accountError;
        for (const row of accounts ?? []) {
          await refreshAccount(accountStripe, db, row, prices);
          processed++;
        }
      }
      if (!price) return reply({ processed });
      const { data, error } = await db
        .from('cloud_beta_subscriptions')
        .select('*')
        .is('account_id', null)
        .not('customer_id', 'is', null)
        .or(
          'subscription_status.not.in.(canceled,incomplete_expired),pilot_operation_id.not.is.null',
        )
        .or(
          'reconciled_at.is.null,reconciled_at.lt.' +
            new Date(Date.now() - 10 * 60000).toISOString(),
        )
        .order('reconciled_at', { nullsFirst: true })
        .limit(5);
      if (error) throw error;
      const stripe = newStripe();
      for (const row of data ?? []) {
        const id =
          row.subscription_id ??
          (
            await stripe.subscriptions.list({ customer: row.customer_id, status: 'all', limit: 10 })
          ).data.find((s) => s.metadata.attempt === row.checkout_attempt)?.id;
        if (id) await reconcile(stripe, db, row, id, price);
        else {
          const { error: writeError } = await db
            .from('cloud_beta_subscriptions')
            .update({ reconciled_at: new Date().toISOString() })
            .eq('id', row.id)
            .eq('revision', row.revision);
          if (writeError) throw writeError;
        }
      }
      return reply({ processed: processed + (data?.length ?? 0) });
    }
    const {
      data: { user },
      error: authError,
    } = await db.auth.getUser(token);
    if (authError || !user || user.is_anonymous) return reply({ error: 'auth' }, 401);
    const body = (await readLimitedJsonBody(
      request,
      requestRoute === 'partners' ? 65536 : 2048,
    )) as Record<string, unknown>;
    if (requestRoute === 'partners') {
      const result = await managePartners(db, newStripe, user.id, body, accountPrices());
      return result ? reply(result) : reply({ error: 'auth' }, 403);
    }
    const record = (immediate: boolean) => contractRecorder(db, user, body, appUrl, immediate);
    if (body?.action === 'credit_status')
      return reply(await creditStatus(db, user.id, body.sessionId));
    if (body?.action === 'credit_checkout') {
      if (!Deno.env.get('STRIPE_SECRET_KEY')) return reply({ error: 'unavailable' }, 409);
      const url = await creditCheckout(
        newStripe(),
        db,
        user.id,
        user.email,
        body.credits,
        body.attempt,
        appUrl,
        record(false),
      );
      return url ? reply({ url }) : reply({ error: 'unavailable' }, 409);
    }
    if (
      [
        'account_status',
        'account_checkout',
        'account_portal',
        'account_cancel',
        'account_addon_preview',
        'account_change_preview',
        'account_change_confirm',
        'account_payment_cancel',
        'account_change_cancel',
      ].includes(String(body?.action))
    ) {
      const prices = accountPrices();
      const pilot = [
        'account_status',
        'account_checkout',
        'account_change_preview',
        'account_addon_preview',
      ].includes(String(body.action))
        ? await resolveAccountPilot(newStripe, db, user.id, prices)
        : { state: 'none', reason: null, workspaceId: null };
      if (pilot.state === 'blocked' && body.action !== 'account_status')
        return reply({ error: 'existing_pilot', message: pilot.reason }, 409);
      if (pilot.state === 'adopted' && body.action === 'account_checkout')
        return reply(
          {
            error: 'subscription_exists',
            message:
              'Dein bestehendes Beta-Abo wurde übernommen. Lade die Tarife neu, um den Paketwechsel mit Verrechnung zu bestätigen.',
          },
          409,
        );
      if (body.action === 'account_addon_preview') {
        if (!validSeats(body.additionalSeats)) return reply({ error: 'quantity' }, 400);
        if (!accountSalesEnabled(prices) || !prices.proxy)
          return reply({ error: 'unavailable' }, 409);
        return reply(
          await accountChangePreview(
            newStripe(),
            db,
            user.id,
            { additionalSeats: body.additionalSeats },
            prices,
          ),
        );
      }
      if (body.action === 'account_change_preview') {
        if (!isAccountPlan(body.planKey)) return reply({ error: 'plan' }, 400);
        if (!accountSalesEnabled(prices)) return reply({ error: 'unavailable' }, 409);
        return reply(await accountChangePreview(newStripe(), db, user.id, body.planKey, prices));
      }
      if (body.action === 'account_change_confirm' || body.action === 'account_payment_cancel') {
        if (typeof body.quoteId !== 'string' || !workspacePattern.test(body.quoteId))
          return reply({ error: 'quote' }, 400);
        if (body.action === 'account_payment_cancel')
          return reply(await cancelAccountPayment(newStripe(), db, user.id, body.quoteId, prices));
        return reply(
          await accountChangeConfirm(newStripe(), db, user.id, body.quoteId, prices, record),
        );
      }
      if (body.action === 'account_change_cancel')
        return reply(await accountChangeCancel(newStripe(), db, user.id));
      if (body.action === 'account_portal' || body.action === 'account_cancel') {
        const { data, error } = await db
          .from('cloud_beta_subscriptions')
          .select('customer_id, subscription_id, subscription_status, cancels_at')
          .eq('account_id', user.id)
          .maybeSingle();
        if (error) throw error;
        if (!data?.customer_id) return reply({ error: 'customer' }, 409);
        const subscriptionToCancel = body.action === 'account_cancel' ? data.subscription_id : null;
        if (
          body.action === 'account_cancel' &&
          (!subscriptionToCancel ||
            data.cancels_at ||
            !['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(
              data.subscription_status,
            ))
        )
          return reply({ error: 'subscription' }, 409);
        return reply({
          url: await accountPortalSession(
            newStripe(),
            data.customer_id,
            appUrl + '/settings/subscription',
            subscriptionToCancel ?? undefined,
          ),
        });
      }
      const { data: state, error } = await db.rpc('account_beta_status', { p_actor: user.id });
      if (error || !state) throw new Error('Abostatus fehlt');
      const enabled = accountSalesEnabled(prices);
      const canBook =
        enabled &&
        pilot.state !== 'blocked' &&
        state.eligible &&
        [null, 'checkout_pending', 'available', 'canceled', 'incomplete_expired'].includes(
          state.status,
        );
      const availablePlans = enabled
        ? configuredAccountPlans(prices).filter(
            (key) => key !== 'beta' || state.betaEligible !== false,
          )
        : [];
      const currentPlan: unknown = state.planKey;
      if (body.action === 'account_status')
        return reply({
          ...state,
          pendingPayment:
            state.pendingChangeStatus === 'pending_payment' && state.pendingChangeId
              ? await pendingPaymentDetails(db, user.id, state.pendingChangeId)
              : null,
          canBook,
          availablePlans,
          monthlyCredits: isAccountPlan(currentPlan) ? accountPlans[currentPlan].credits : 0,
          includedFree: Math.max(0, (state.includedSeats ?? 0) - (state.includedUsed ?? 0)),
          addonFree: Math.max(0, (state.addonSeats ?? 0) - (state.addonUsed ?? 0)),
          additionalSeatPriceCents: prices.proxy || prices.base ? seatPrice : null,
          canBuyAdditionalSeats: Boolean(
            enabled &&
            prices.proxy &&
            pilot.state !== 'blocked' &&
            state.paid &&
            state.status === 'active' &&
            !state.cancelsAt &&
            !state.pendingChangeId &&
            !state.scheduledPlanKey &&
            !state.capacityBlocked &&
            state.seats < state.capacity,
          ),
          availableAddonPlans: prices.proxy
            ? availablePlans
            : availablePlans.filter((key) => key === 'beta'),
          pendingChange: state.scheduledPlanKey
            ? { planKey: state.scheduledPlanKey, effectiveAt: state.paidUntil }
            : null,
          legacyPilotBlockedReason: pilot.state === 'blocked' ? pilot.reason : null,
          legacyPilotWorkspaceId: pilot.workspaceId,
        });
      const legacy = body.planKey === undefined;
      const planKey = legacy ? 'beta' : body.planKey;
      if (!isAccountPlan(planKey)) return reply({ error: 'plan' }, 400);
      const additionalSeats = legacy
        ? typeof body.seats === 'number'
          ? body.seats - 1
          : NaN
        : (body.additionalSeats ?? 0);
      if (
        typeof additionalSeats !== 'number' ||
        !Number.isSafeInteger(additionalSeats) ||
        additionalSeats < 0
      )
        return reply({ error: 'quantity' }, 400);
      const seats = accountPlans[planKey].includedSeats + additionalSeats;
      if (!validSeats(seats)) return reply({ error: 'quantity' }, 400);
      if (!canBook || !availablePlans.includes(planKey) || seats > state.capacity)
        return reply({ error: 'unavailable' }, 409);
      return reply({
        url: await accountCheckout(
          newStripe(),
          db,
          user.id,
          legacy ? seats : planKey,
          prices,
          appUrl,
          record(true),
          legacy ? 0 : additionalSeats,
          typeof body.discountCode === 'string' ? body.discountCode.trim().toUpperCase() : '',
        ),
      });
    }
    const ws = body?.workspaceId;
    if (typeof ws !== 'string' || !workspacePattern.test(ws))
      return reply({ error: 'workspace' }, 400);
    const { data: state, error } = await db.rpc('cloud_beta_workspace', {
      p_workspace_id: ws,
      p_actor: user.id,
    });
    if (error) throw error;
    if (!state) return reply({ error: 'workspace' }, 403);
    const enabled = Boolean(
      price &&
      Deno.env.get('CLOUD_BILLING_PORTAL_URL') &&
      Deno.env.get('CLOUD_BILLING_RECONCILE_TOKEN') &&
      Deno.env.get('STRIPE_CLOUD_PORTAL_CONFIGURATION') &&
      Deno.env.get('STRIPE_SECRET_KEY') &&
      Deno.env.get('STRIPE_CLOUD_WEBHOOK_SECRET') &&
      checkoutEnabled(ws, Deno.env.get('CLOUD_BILLING_WORKSPACES')),
    );
    const accountBooking = state.owner ? await readAccountBooking(db, user.id) : null;
    const accountManaged = accountBooking?.legacy_workspace_id === ws;
    if (body.action === 'status') {
      let accountName: string | null = null;
      if (state.paid && state.used > 0) {
        const { data: setup, error: setupError } = await db
          .from('marketplace_cloud_setups')
          .select('marketplace_connections!inner(display_name)')
          .eq('workspace_id', ws)
          .neq('state', 'cancelled')
          .not('cloud_subscription_id', 'is', null)
          .limit(1)
          .maybeSingle();
        if (setupError) throw setupError;
        const connection = Array.isArray(setup?.marketplace_connections)
          ? setup.marketplace_connections[0]
          : setup?.marketplace_connections;
        accountName = connection?.display_name ?? null;
      }
      return reply({
        accountName,
        ...state,
        ...(accountManaged && accountBooking
          ? {
              paid: Boolean(
                accountBooking.paid_from &&
                Date.parse(accountBooking.paid_from) <= Date.now() &&
                accountBooking.paid_until &&
                Date.parse(accountBooking.paid_until) > Date.now() &&
                (!accountBooking.cancels_at ||
                  Date.parse(accountBooking.cancels_at) > Date.now()) &&
                ['active', 'past_due'].includes(accountBooking.subscription_status),
              ),
              paidUntil: accountBooking.paid_until,
              status: accountBooking.subscription_status,
              cancelsAt: accountBooking.cancels_at ?? null,
              hasCustomer: Boolean(accountBooking.customer_id),
            }
          : {}),
        accountManaged,
        accountPlanKey: accountManaged ? (accountBooking?.plan_key ?? 'beta') : null,
        canBook: !accountManaged && enabled && state.owner && state.eligible && state.capacity,
      });
    }
    if (!state.owner) return reply({ error: 'owner' }, 403);
    if (body.action === 'portal') {
      const row = await readBooking(db, ws);
      if (!row?.customer_id && accountManaged && accountBooking?.customer_id)
        return reply({
          url: await accountPortalSession(
            newStripe(),
            accountBooking.customer_id,
            appUrl + '/settings/subscription',
          ),
        });
      if (!row?.customer_id) return reply({ error: 'customer' }, 409);
      const session = await newStripe().billingPortal.sessions.create({
        customer: row.customer_id,
        return_url: appUrl + '/settings/cloud-subscription',
        configuration: Deno.env.get('STRIPE_CLOUD_PORTAL_CONFIGURATION') || undefined,
      });
      return reply({ url: session.url });
    }
    if (body.action !== 'checkout') return reply({ error: 'action' }, 400);
    if (accountManaged)
      return reply(
        {
          error: 'subscription_exists',
          message:
            'Dieses Cloud-Konto gehört bereits zu deinem kontoweiten Abo. Verwalte es unter Abo & Abrechnung.',
        },
        409,
      );
    if (!enabled || !state.eligible || !state.capacity) return reply({ error: 'unavailable' }, 409);
    const recordPilot = record(true);
    const { data: row, error: claimError } = await db.rpc('cloud_beta_checkout_attempt', {
      p_workspace_id: ws,
      p_actor: user.id,
    });
    if (claimError || !row) return reply({ error: 'unavailable' }, 409);
    return reply({ url: await checkout(newStripe(), db, row, appUrl, price, recordPilot) });
  } catch (error) {
    if (error instanceof PromotionError)
      return reply({ error: 'invalid_promotion', message: error.message }, 409);
    if (
      error instanceof Stripe.errors.StripeInvalidRequestError &&
      error.param?.startsWith('discounts')
    )
      return reply(
        {
          error: 'invalid_promotion',
          message: 'Der Rabattcode ist für diese Buchung nicht gültig.',
        },
        409,
      );
    if (error instanceof ContractConsentError)
      return reply({ error: 'contract_confirmation_required', message: error.message }, 409);
    if (error instanceof AccountChangeError)
      return reply({ error: 'subscription_change_unavailable', message: error.message }, 409);
    return reply({ error: 'billing_unavailable' }, 503);
  }
});
