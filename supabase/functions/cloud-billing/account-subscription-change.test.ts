import { refreshCloudAddons } from './account-cloud-addons.ts';
import {
  cancelAccountPayment,
  expirePendingAccountPayments,
  pendingPaymentDetails,
} from './account-payment-cancellation.ts';
import { nextBillingDate } from './stripe-client.ts';
import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  accountChangeCancel,
  accountChangeConfirm,
  accountChangePreview,
  AccountChangeError,
  scheduledTeamSelection,
} from './account-subscription-change.ts';
import {
  accountChangedItems,
  accountPlans,
  accountSubscriptionItems,
  upgradeCreditGrant,
  type AccountPlanKey,
} from './account-subscription-plans.ts';
import { reconcileAccount, type AccountBooking } from './account-subscription.ts';

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`Erwartet ${JSON.stringify(expected)}, erhalten ${JSON.stringify(actual)}`);
}
async function rejects(action: () => Promise<unknown>) {
  try {
    await action();
  } catch {
    return;
  }
  throw new Error('Der Vorgang hätte abgelehnt werden müssen.');
}
async function fixedTime(action: () => Promise<void>) {
  const original = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    await action();
  } finally {
    Date.now = original;
  }
}

const prices = {
  base: 'price_beta',
  legacyExtra: 'price_old_proxy',
  proxy: 'price_proxy',
  standard: 'price_standard',
  pro: 'price_pro',
  ultra: 'price_ultra',
};

function fixture() {
  const now = Math.floor(Date.now() / 1000);
  const start = now - 15 * 86400;
  const end = now + 15 * 86400;
  let invoicePeriodEnd = end;
  let startingBalance = 0;
  const row: AccountBooking = {
    id: 1,
    account_id: 'account',
    seats: 1,
    revision: 1,
    checkout_attempt: 'checkout',
    attempt_started_at: new Date(start * 1000).toISOString(),
    checkout_session_id: null,
    customer_id: 'cus_account',
    subscription_id: 'sub_account',
    subscription_status: 'active',
    paid_from: new Date(start * 1000).toISOString(),
    paid_until: new Date(end * 1000).toISOString(),
    plan_key: 'beta',
    addon_seats: 0,
    period_credit_granted: 250,
  };
  const line = (price: string, amount: number, at: number, proration: boolean) => ({
    amount,
    description: amount < 0 ? 'Gutschrift' : 'Paket',
    quantity: 1,
    pricing: { price_details: { price } },
    period: { start: at, end: invoicePeriodEnd },
    parent: { subscription_item_details: { subscription_item: 'si_base', proration } },
  });
  const invoice = (id: string, at: number, target: string, due: number, paid: boolean) => ({
    id,
    created: Math.floor(Date.now() / 1000),
    status: paid ? 'paid' : 'open',
    currency: 'eur',
    amount_due: Math.max(0, due + startingBalance),
    total: due,
    starting_balance: startingBalance,
    amount_paid: paid ? Math.max(0, due + startingBalance) : 0,
    amount_remaining: paid ? 0 : Math.max(0, due + startingBalance),
    payments: {
      has_more: false,
      data: [
        {
          status: paid ? 'paid' : 'open',
          amount_requested: due,
          payment: {
            payment_intent: {
              confirmation_method: 'automatic',
              customer: row.customer_id,
              currency: 'eur',
              amount: due,
              amount_received: paid ? due : 0,
              amount_capturable: 0,
              status: paid ? 'succeeded' : 'requires_action',
            },
          },
        },
      ],
    },
    billing_reason: 'subscription_update',
    parent: { subscription_details: { subscription: row.subscription_id! } },
    customer: row.customer_id,
    hosted_invoice_url: 'https://invoice.stripe.com/i/test',
    lines: {
      has_more: false,
      data: [line(prices.base, -500, at, true), line(target, due + 500, at, true)],
    },
  });
  const initial = invoice('in_period', start, prices.base, 999, true);
  initial.billing_reason = 'subscription_cycle';
  initial.lines.data = [line(prices.base, 999, start, false)];
  const sub = {
    id: row.subscription_id!,
    customer: row.customer_id!,
    metadata: { flipbase_account: row.account_id, attempt: row.checkout_attempt } as Record<
      string,
      string
    >,
    status: 'active',
    collection_method: 'charge_automatically',
    cancel_at: null,
    cancel_at_period_end: false,
    canceled_at: null,
    pause_collection: null,
    pending_update: null as unknown,
    schedule: null as string | null,
    billing_cycle_anchor: start,
    discounts: [],
    default_tax_rates: [],
    automatic_tax: { enabled: true },
    items: {
      has_more: false,
      data: [
        {
          id: 'si_base',
          quantity: 1,
          price: { id: prices.base },
          current_period_start: start,
          current_period_end: end,
          discounts: [],
          tax_rates: [],
        },
      ],
    },
    latest_invoice: initial,
  };
  interface Change {
    id: string;
    account_id: string;
    booking_id: number;
    expected_revision: number;
    details: Record<string, unknown>;
    status: string;
    expires_at: string;
    created_at: string;
    updated_at: string;
    invoice_id: string | null;
    schedule_id: string | null;
    addon_subscription_id?: string;
    addon_status?: string;
    addon_paid_until?: string;
  }
  const changes = new Map<string, Change>();
  const contracts: { immediate: boolean; reference: string; terms: string }[] = [];
  const confirmations: string[] = [];
  const grants = new Set<string>();
  const updates: Stripe.SubscriptionUpdateParams[] = [];
  const scheduleUpdates: Stripe.SubscriptionScheduleUpdateParams[] = [];
  const schedule = {
    id: 'sched_change',
    subscription: sub.id as string | null,
    released_subscription: null as string | null,
    current_phase: { start_date: start, end_date: end },
    phases: [] as Stripe.SubscriptionScheduleUpdateParams.Phase[],
    status: 'active',
    metadata: {} as Record<string, string>,
  };
  const invoices = new Map<string, typeof initial>();
  invoices.set(initial.id, initial);
  let due = 1300;
  let paymentSucceeds = true;
  let openInvoice = false;
  let earlyWebhook = false;
  let previewDate = 0;
  let includeRenewal = false;
  let failedChangeStatus: string | null = null;
  let loseScheduleResponse = false;
  let loseCreateResponse = false;
  let loseUpgradeResponse = false;
  let releases = 0;
  let betaEndsAt: string | null = null;
  let betaEligible = true;
  let eligible = true;
  let changeFailure: { code: string; message: string } | null = null;
  let child: typeof sub | null = null;
  const creates: Stripe.SubscriptionCreateParams[] = [];
  const childUpdates: Stripe.SubscriptionUpdateParams[] = [];
  const cancellations: string[] = [];
  const voids: string[] = [];
  let beforeVoid: (() => void) | undefined;
  const db = {
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let createdBy = '';
      let requireInvoice = false;
      let touchAt: string | undefined;
      const matches = (change: Change) =>
        filters.every(([key, value]) => {
          const actual = key.startsWith('details->>')
            ? change.details[key.slice(10)]
            : change[key as keyof Change];
          return Array.isArray(value) ? value.includes(actual) : value === actual;
        });
      const query = {
        select: () => query,
        update: (values: { updated_at?: string }) => {
          if (table === 'account_subscription_changes') touchAt = values.updated_at;
          return query;
        },
        is: () => query,
        eq: (key: string, value: unknown) => {
          // Postgres vergleicht UUIDs unabhängig von der Großschreibung.
          filters.push([
            key,
            key === 'id' && typeof value === 'string' ? value.toLowerCase() : value,
          ]);
          return query;
        },
        in: (key: string, value: unknown) => {
          filters.push([key, value]);
          if (touchAt && key === 'id')
            for (const change of changes.values()) if (matches(change)) change.updated_at = touchAt;
          return query;
        },
        not: (key: string, operator: string, value: unknown) => {
          equal([key, operator, value], ['invoice_id', 'is', null]);
          requireInvoice = true;
          return query;
        },
        lte: (key: string, value: string) => {
          equal(key, 'created_at');
          createdBy = value;
          return query;
        },
        order: (key: string) => ({
          order: (next: string) => ({
            limit: (size: number) => {
              equal([key, next], ['updated_at', 'id']);
              return {
                data: [...changes.values()]
                  .filter(matches)
                  .filter((c) => c.created_at <= createdBy && (!requireInvoice || c.invoice_id))
                  .sort(
                    (a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id),
                  )
                  .slice(0, size)
                  .map((c) => structuredClone(c)),
              };
            },
          }),
        }),
        limit: () => query,
        or: () => ({
          order: () => ({
            limit: () => ({
              data: [...changes.values()].filter((c) => c.details.kind === 'addon'),
            }),
          }),
          data: [...changes.values()]
            .filter((c) => c.details.kind === 'addon' && c.addon_status !== 'canceled')
            .map((c) => structuredClone(c)),
        }),
        maybeSingle: async () => {
          if (table === 'billing_contract_confirmations') {
            confirmations.push(String(filters.find(([key]) => key === 'reference')?.[1]));
            return { data: null };
          }
          if (table === 'cloud_beta_subscriptions') return { data: structuredClone(row) };
          const found = [...changes.values()].find(matches);
          return { data: found ? structuredClone(found) : null };
        },
      };
      return query;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'account_subscription_checkout_eligible') {
        equal(args.p_actor, row.account_id);
        equal(args.p_plan_key, 'standard');
        return { data: eligible };
      }
      if (name === 'account_beta_license')
        return { data: { access: betaEligible, eligible: betaEligible, endsAt: betaEndsAt } };
      if (name === 'account_beta_status')
        return {
          data: {
            eligible,
            paid: true,
            capacity: 10,
            seats: row.seats,
            addonSeats: row.addon_seats,
            includedUsed: 1,
            addonUsed: 0,
            used: 1,
            betaEligible,
            betaEndsAt,
          },
        };
      if (name === 'account_beta_credit_balance')
        return { data: { credits: row.period_credit_granted, planUsed: 50 } };
      if (name === 'account_subscription_change_create') {
        if (changeFailure) return { error: changeFailure };
        equal(args.p_expected_revision, row.revision);
        const details = args.p_details as Record<string, unknown>;
        const change: Change = {
          id: 'change',
          account_id: row.account_id,
          booking_id: row.id,
          expected_revision: row.revision,
          details: structuredClone(details),
          status: 'quoted',
          created_at: new Date(Date.now()).toISOString(),
          updated_at: new Date(Date.now()).toISOString(),
          expires_at: String(details.expiresAt),
          invoice_id: null,
          schedule_id: null,
        };
        changes.set(change.id, change);
        return { data: structuredClone(change) };
      }
      if (name === 'account_subscription_change_claim') {
        if (changeFailure) return { error: changeFailure };
        const change = changes.get(String(args.p_change_id));
        if (!change || change.account_id !== args.p_actor) return { error: 'owner' };
        if (['expired', 'canceled', 'failed'].includes(change.status)) return { error: 'expired' };
        if (change.status === 'quoted') change.status = 'processing';
        return { data: structuredClone(change) };
      }
      if (name === 'account_subscription_change_update') {
        if (failedChangeStatus === args.p_status) {
          failedChangeStatus = null;
          return { error: 'temporary database outage' };
        }
        const change = changes.get(String(args.p_change_id))!;
        if (change.status !== 'applied') change.status = String(args.p_status);
        change.invoice_id = args.p_invoice_id ? String(args.p_invoice_id) : change.invoice_id;
        change.schedule_id = args.p_schedule_id ? String(args.p_schedule_id) : change.schedule_id;
        if (change.status === 'scheduled')
          row.scheduled_plan_key = change.details.targetPlanKey as AccountPlanKey;
        if (change.status === 'canceled') row.scheduled_plan_key = null;
        return { data: structuredClone(change) };
      }
      if (name === 'account_cloud_addon_apply') {
        const change = changes.get(String(args.p_change_id))!;
        equal(args.p_parent_id, sub.id);
        equal(args.p_subscription_id, 'sub_extra');
        change.addon_subscription_id = String(args.p_subscription_id);
        change.addon_status = String(args.p_status);
        if (args.p_invoice_id) change.invoice_id ??= String(args.p_invoice_id);
        if (args.p_paid_until) change.addon_paid_until = String(args.p_paid_until);
        change.status = ['canceled', 'incomplete_expired'].includes(change.addon_status)
          ? 'canceled'
          : change.addon_paid_until
            ? 'applied'
            : 'pending_payment';
        return { data: change.status };
      }
      if (name === 'account_subscription_apply') {
        row.cancels_at = args.p_cancels_at as string | null;
        row.subscription_status = String(args.p_status);
        const invoiceId = args.p_invoice_id ? String(args.p_invoice_id) : null;
        if (invoiceId && !grants.has(invoiceId)) {
          row.plan_key = args.p_plan_key as AccountPlanKey;
          row.addon_seats = Number(args.p_addon_seats);
          row.seats = accountPlans[row.plan_key].includedSeats + row.addon_seats;
          const change = changes.get(String(args.p_change_id));
          if (change) {
            row.period_credit_granted! += Number(change.details.creditGrant);
            change.status = 'applied';
            change.invoice_id = invoiceId;
          } else {
            row.period_credit_granted = accountPlans[row.plan_key].credits;
            row.paid_from = String(args.p_paid_from);
            row.paid_until = String(args.p_paid_until);
            row.scheduled_plan_key = null;
            for (const scheduled of changes.values()) {
              if (
                ['scheduled', 'processing'].includes(scheduled.status) &&
                scheduled.details.kind === 'downgrade' &&
                scheduled.details.targetPlanKey === row.plan_key
              ) {
                scheduled.status = 'applied';
                scheduled.invoice_id = invoiceId;
              }
            }
          }
          grants.add(invoiceId);
        }
        row.revision++;
        return { data: structuredClone(row) };
      }
      throw new Error(`Unerwarteter RPC: ${name}`);
    },
  } as unknown as SupabaseClient;
  const stripe = {
    prices: {
      retrieve: async (id: string) => ({
        id,
        active: true,
        currency: 'eur',
        unit_amount:
          id === prices.pro
            ? 3599
            : id === prices.standard
              ? 1999
              : id === prices.ultra
                ? 5999
                : 999,
        recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
        billing_scheme: 'per_unit',
        tax_behavior: 'inclusive',
      }),
    },
    invoices: {
      list: async (params: Stripe.InvoiceListParams) => ({
        data:
          params.status === 'open'
            ? openInvoice
              ? [{ id: 'in_open' }]
              : []
            : [...invoices.values()],
        has_more: false,
      }),
      createPreview: async (parameters: Stripe.InvoiceCreatePreviewParams) => {
        if (!parameters.subscription) {
          const item = parameters.subscription_details!.items![0];
          equal(item.price, prices.proxy);
          equal(parameters.subscription_details!.proration_behavior, undefined);
          const preview = invoice('preview', now, prices.proxy, 999 * item.quantity!, false);
          preview.lines.data = [
            { ...line(prices.proxy, preview.total, now, false), quantity: item.quantity! },
          ];
          return preview;
        }
        previewDate = parameters.subscription_details!.proration_date!;
        equal(parameters.subscription_details!.proration_behavior, 'always_invoice');
        const preview = invoice(
          'upcoming',
          previewDate,
          parameters.subscription_details!.items![0].price!,
          due,
          false,
        );
        if (includeRenewal) {
          preview.lines.data.push({
            ...line(prices.pro, 3599, end, false),
            period: { start: end, end: end + 30 * 86400 },
          });
          preview.amount_due += 3599;
        }
        return preview;
      },
      retrieve: async (id: string) =>
        structuredClone(
          child?.latest_invoice.id === id
            ? child.latest_invoice
            : (invoices.get(id) ?? sub.latest_invoice),
        ),
      voidInvoice: async (
        id: string,
        _params: Stripe.InvoiceVoidInvoiceParams,
        options: Stripe.RequestOptions,
      ) => {
        equal(options.idempotencyKey, 'flipbase-void-payment-change');
        const owner = child?.latest_invoice.id === id ? child : sub;
        equal(owner.latest_invoice.id, id);
        beforeVoid?.();
        if (owner.latest_invoice.status !== 'open') throw new Error('Rechnung nicht mehr offen');
        voids.push(id);
        owner.latest_invoice.status = 'void';
        if (owner === sub) sub.pending_update = null;
        else owner.status = 'incomplete_expired';
        if (earlyWebhook)
          await reconcileAccount(stripe, db, structuredClone(row), owner.id, prices);
        return structuredClone(owner.latest_invoice);
      },
    },
    subscriptions: {
      retrieve: async (id: string) => structuredClone(id === 'sub_extra' ? child : sub),
      list: async function* () {
        if (child) yield structuredClone(child);
      },
      create: async (
        parameters: Stripe.SubscriptionCreateParams,
        options: Stripe.RequestOptions,
      ) => {
        equal(options.idempotencyKey, 'flipbase-account-addon-change');
        creates.push(parameters);
        const quantity = parameters.items![0].quantity!;
        const periodEnd = nextBillingDate(now, now) / 1000;
        const bill = invoice('in_extra', now, prices.proxy, quantity * 999, paymentSucceeds);
        bill.billing_reason = 'subscription_create';
        bill.parent.subscription_details.subscription = 'sub_extra';
        bill.lines.data = [
          {
            ...line(prices.proxy, bill.total, now, false),
            quantity,
            parent: {
              subscription_item_details: { subscription_item: 'si_extra', proration: false },
            },
            period: { start: now, end: periodEnd },
          },
        ];
        child = {
          ...structuredClone(sub),
          id: 'sub_extra',
          metadata: parameters.metadata as Record<string, string>,
          billing_cycle_anchor: now,
          status: paymentSucceeds ? 'active' : 'incomplete',
          items: {
            has_more: false,
            data: [
              {
                ...sub.items.data[0],
                id: 'si_extra',
                quantity,
                price: { id: prices.proxy },
                current_period_start: now,
                current_period_end: periodEnd,
              },
            ],
          },
          latest_invoice: bill,
        };
        if (earlyWebhook)
          await reconcileAccount(stripe, db, structuredClone(row), child.id, prices);
        if (loseCreateResponse) throw new Error('Stripe response lost');
        return structuredClone(child);
      },
      cancel: async (id: string, params: Stripe.SubscriptionCancelParams) => {
        equal(id, 'sub_extra');
        equal(params.prorate, false);
        cancellations.push(id);
        child!.status = 'canceled';
        return structuredClone(child);
      },
      update: async (
        id: string,
        parameters: Stripe.SubscriptionUpdateParams,
        options: Stripe.RequestOptions,
      ) => {
        if (id === 'sub_extra') {
          childUpdates.push(parameters);
          if (parameters.cancel_at_period_end !== undefined)
            child!.cancel_at_period_end = parameters.cancel_at_period_end;
          Object.assign(child!.metadata, parameters.metadata);
          return structuredClone(child);
        }
        equal(id, row.subscription_id);
        equal(options.idempotencyKey, 'flipbase-account-change-change');
        updates.push(parameters);
        const item = parameters.items![0];
        sub.latest_invoice = invoice(
          'in_upgrade',
          parameters.proration_date!,
          item.price!,
          due,
          paymentSucceeds,
        );
        invoices.set(sub.latest_invoice.id, sub.latest_invoice);
        if (paymentSucceeds) {
          sub.items.data[0].price.id = item.price!;
          sub.items.data[0].quantity = item.quantity!;
          Object.assign(sub.metadata, parameters.metadata);
        } else
          sub.pending_update = { subscription_items: [{ id: item.id, price: { id: item.price } }] };
        if (earlyWebhook) await reconcileAccount(stripe, db, structuredClone(row), sub.id, prices);
        if (loseUpgradeResponse) {
          loseUpgradeResponse = false;
          throw new Error('Stripe response lost');
        }
        return structuredClone(sub);
      },
    },
    subscriptionSchedules: {
      create: async () => {
        sub.schedule = schedule.id;
        if (loseCreateResponse) {
          loseCreateResponse = false;
          throw new Error('Stripe response lost');
        }
        return structuredClone(schedule);
      },
      retrieve: async () => structuredClone(schedule),
      update: async (id: string, params: Stripe.SubscriptionScheduleUpdateParams) => {
        equal(id, schedule.id);
        scheduleUpdates.push(params);
        Object.assign(schedule.metadata, params.metadata);
        schedule.phases = structuredClone(params.phases ?? []);
        if (loseScheduleResponse) {
          loseScheduleResponse = false;
          throw new Error('Stripe response lost');
        }
        return structuredClone(schedule);
      },
      release: async () => {
        releases++;
        sub.schedule = null;
        schedule.status = 'released';
        schedule.subscription = null;
        schedule.released_subscription = sub.id;
        return structuredClone(schedule);
      },
    },
  } as unknown as Stripe;
  return {
    stripe,
    db,
    row,
    sub,
    updates,
    invoices,
    creates,
    childUpdates,
    cancellations,
    voids,
    expirePayments: () => expirePendingAccountPayments(stripe, db, prices),
    beforeVoid: (action: () => void) => {
      beforeVoid = action;
    },
    cancelPayment: (actor = row.account_id, id = 'change') =>
      cancelAccountPayment(stripe, db, actor, id, prices),
    child: () => child!,
    sync: (id = sub.id) => reconcileAccount(stripe, db, structuredClone(row), id, prices),
    grants,
    changes,
    start,
    end,
    scheduleUpdates,
    schedule,
    preview: (target: AccountPlanKey = 'pro', teamRemovalIds?: unknown) =>
      accountChangePreview(stripe, db, row.account_id, target, prices, teamRemovalIds),
    addon: (additionalSeats: number) =>
      accountChangePreview(stripe, db, row.account_id, { additionalSeats }, prices),
    contracts,
    confirmations,
    confirm: (quoteId = 'change') =>
      accountChangeConfirm(
        stripe,
        db,
        row.account_id,
        quoteId,
        prices,
        (immediate) => async (reference, terms) => {
          contracts.push({ immediate, reference, terms });
        },
      ),
    cancelChange: () => accountChangeCancel(stripe, db, row.account_id),
    failPayment: () => {
      paymentSucceeds = false;
    },
    setOpenInvoice: () => {
      openInvoice = true;
    },
    setDue: (value: number) => {
      due = value;
    },
    setMoneyBalance: (value: number) => {
      startingBalance = value;
    },
    enableEarlyWebhook: () => {
      earlyWebhook = true;
    },
    includeRenewalInPreview: () => {
      includeRenewal = true;
    },
    failChangeUpdate: (status: string) => {
      failedChangeStatus = status;
    },
    loseScheduleResponse: () => {
      loseScheduleResponse = true;
    },
    loseCreateResponse: () => {
      loseCreateResponse = true;
    },
    loseUpgradeResponse: () => {
      loseUpgradeResponse = true;
    },
    releases: () => releases,
    revokeBeta: () => {
      betaEligible = false;
    },
    blockPurchases: () => {
      eligible = false;
    },
    setBetaEnd: (value: string) => {
      betaEndsAt = value;
    },
    setChangeFailure: (value: { code: string; message: string }) => {
      changeFailure = value;
    },
    renew: (plan: AccountPlanKey, periodStart: number, periodEnd: number) => {
      invoicePeriodEnd = periodEnd;
      sub.items.data[0].price.id = prices[plan === 'beta' ? 'base' : plan];
      for (const item of sub.items.data) {
        item.current_period_start = periodStart;
        item.current_period_end = periodEnd;
      }
      sub.latest_invoice = invoice(
        'in_renewal',
        periodStart,
        sub.items.data[0].price.id,
        accountPlans[plan].cents,
        true,
      );
      sub.latest_invoice.billing_reason = 'subscription_cycle';
      sub.latest_invoice.lines.data = sub.items.data.map((item, index) => {
        const entry = line(
          item.price.id,
          (index === 0 ? accountPlans[plan].cents : 999) * item.quantity,
          periodStart,
          false,
        );
        entry.quantity = item.quantity;
        entry.parent.subscription_item_details.subscription_item = item.id;
        return entry;
      });
      const total = sub.latest_invoice.lines.data.reduce((sum, item) => sum + item.amount, 0);
      sub.latest_invoice.amount_paid = total;
      sub.latest_invoice.amount_due = total;
      sub.latest_invoice.total = total;
      invoices.set(sub.latest_invoice.id, sub.latest_invoice);
    },
    previewDate: () => previewDate,
  };
}

Deno.test('Upgrade ergänzt nur die zeitanteilige Creditdifferenz im bestehenden Monat', () => {
  equal(upgradeCreditGrant('beta', 'pro', 0, 100, 50), 625);
  equal(upgradeCreditGrant('beta', 'pro', 0, 100, 99), 12);
  equal(
    upgradeCreditGrant('beta', 'standard', 0, 100, 50) +
      upgradeCreditGrant('standard', 'pro', 0, 100, 50),
    625,
  );
});

Deno.test(
  'Legacy-Beta-Menge wird beim Upgrade genau ein Paket und unveränderte Zusatzplätze',
  () => {
    const f = fixture();
    f.sub.items.data[0].quantity = 3;
    const current = accountSubscriptionItems(f.sub as unknown as Stripe.Subscription, prices)!;
    equal(current.addonSeats, 2);
    equal(accountChangedItems(current, 'pro', prices), [
      { id: 'si_base', price: prices.pro, quantity: 1 },
      { price: prices.base, quantity: 2 },
    ]);
    f.sub.items.data[0].price.id = prices.pro;
    equal(accountSubscriptionItems(f.sub as unknown as Stripe.Subscription, prices), null);
  },
);

Deno.test('Vorschau nennt Stripebeträge, Creditrest und zusätzliche Plätze getrennt', () =>
  fixedTime(async () => {
    const f = fixture();
    const { quote } = await f.preview();
    equal(quote.creditAmountCents, 500);
    equal(quote.chargeAmountCents, 1800);
    equal(quote.amountDueCents, 1300);
    equal(quote.nextAmountCents, 3599);
    equal(quote.nextTotalCents, 3599);
    equal(quote.creditsAvailableBefore, 200);
    equal(quote.creditGrant, 625);
    equal(quote.creditsAvailableAfter, 825);
    equal(quote.includedSeats, 3);
    equal(quote.includedFree, 2);
    equal(quote.periodEnd, f.row.paid_until);
    equal(f.updates.length, 0);
  }),
);

Deno.test(
  'Bestätigtes Upgrade nutzt denselben Zeitpunkt ohne Laufzeitreset und vergibt einmal',
  () =>
    fixedTime(async () => {
      const f = fixture();
      const { quote } = await f.preview();
      const before = f.row.paid_from;
      equal((await f.confirm()).status, 'applied');
      equal(f.updates[0].proration_date, quote.prorationDate);
      equal(f.updates[0].proration_behavior, 'always_invoice');
      equal(f.updates[0].payment_behavior, 'pending_if_incomplete');
      equal(f.updates[0].billing_cycle_anchor, undefined);
      equal(f.row.paid_from, before);
      equal(f.row.period_credit_granted, 875);
      equal((await f.confirm()).status, 'applied');
      equal(f.updates.length, 1);
      equal(f.grants.size, 1);
    }),
);

Deno.test(
  'Offene Zahlung lässt altes Paket und Credits bestehen, erneutes Bestätigen berechnet nicht doppelt',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      const result = await f.confirm();
      equal(result.status, 'pending_payment');
      equal('url' in result ? result.url : null, 'https://invoice.stripe.com/i/test');
      equal(f.row.plan_key, 'beta');
      equal(f.row.period_credit_granted, 250);
      equal(f.grants.size, 0);
      equal((await f.confirm()).status, 'pending_payment');
      equal(f.contracts.length, 1);
      equal(f.contracts[0].immediate, true);
      equal(f.contracts[0].terms.includes('Jetzt zu bezahlen: 13,00 €'), true);
      equal(f.updates.length, 1);
    }),
);

Deno.test(
  'Ein früher Zahlungswebhook und der HTTP-Abschluss vergeben das Upgrade zusammen nur einmal',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.enableEarlyWebhook();
      await f.preview();
      equal((await f.confirm()).status, 'applied');
      equal(f.grants.size, 1);
      equal(f.row.period_credit_granted, 875);
    }),
);

Deno.test(
  'Vollständig mit Stripe-Geldguthaben bezahltes Upgrade benötigt keinen Kartenbetrag',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.setDue(0);
      await f.preview();
      equal((await f.confirm()).status, 'applied');
      equal(f.grants.size, 1);
    }),
);

for (const kind of ['upgrade', 'addon']) {
  Deno.test(`${kind} läuft erst 30 Minuten nach Rechnungserstellung ab, auch nach Fortsetzen`, () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      if (kind === 'upgrade') await f.preview('standard');
      else await f.addon(2);
      const paymentTime = Date.now() + 5 * 60_000;
      Date.now = () => paymentTime;
      equal((await f.confirm()).status, 'pending_payment');
      const invoice = kind === 'upgrade' ? f.sub.latest_invoice : f.child().latest_invoice;
      equal(invoice.created * 1000, paymentTime);
      Date.now = () => paymentTime + 1_799_000;
      await f.expirePayments();
      equal((await f.confirm()).status, 'pending_payment');
      equal(f.voids, []);
      f.changes.get('change')!.updated_at = new Date(Date.now()).toISOString();
      Date.now = () => paymentTime + 1_800_000;
      await f.expirePayments();
      await f.expirePayments();
      equal(f.voids, [kind === 'upgrade' ? 'in_upgrade' : 'in_extra']);
      equal(invoice.status, 'void');
      equal(f.changes.get('change')?.status, kind === 'upgrade' ? 'expired' : 'canceled');
      equal(f.cancellations, []);
      equal(f.row.subscription_status, 'active');
      equal(f.row.plan_key, 'beta');
      equal(f.row.seats, 1);
      equal(f.grants.size, 0);
      equal(f.confirmations, []);
      equal((await f.preview()).quote.kind, 'upgrade');
    }),
  );
}

Deno.test(
  'Fortsetzen liefert nach 30 Minuten auch bei verlorener Stripe-Antwort keinen alten Zahlungslink',
  () =>
    fixedTime(async () => {
      for (const lost of [false, true]) {
        const f = fixture();
        f.failPayment();
        await f.preview();
        if (lost) {
          f.loseUpgradeResponse();
          await rejects(() => f.confirm());
          equal(f.changes.get('change')?.status, 'processing');
        } else await f.confirm();
        const deadline = Date.now() + 1_800_000;
        Date.now = () => deadline;
        await rejects(() => f.confirm());
        equal(f.voids, ['in_upgrade']);
        equal(f.changes.get('change')?.status, 'expired');
        equal(f.updates.length, 1);
      }
    }),
);

Deno.test(
  'Fristablauf schützt laufende, autorisierte, teilweise und manuell bestätigte Zahlungen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      const bill = f.sub.latest_invoice;
      const intent = bill.payments.data[0].payment.payment_intent;
      const created = bill.created;
      Date.now = () => (created + 1800) * 1000;
      for (const status of ['processing', 'succeeded', 'requires_capture']) {
        intent.status = status;
        await f.expirePayments();
      }
      intent.status = 'requires_confirmation';
      intent.confirmation_method = 'manual';
      await f.expirePayments();
      intent.confirmation_method = 'automatic';
      bill.amount_paid = 100;
      await f.expirePayments();
      bill.amount_paid = 0;
      bill.created = 0;
      await f.expirePayments();
      equal(f.voids, []);
      equal(f.changes.get('change')?.status, 'pending_payment');
      bill.created = created;
      intent.status = 'requires_payment_method';
      await f.expirePayments();
      equal(f.voids, ['in_upgrade']);
    }),
);

Deno.test(
  'Nach einem Stripe-Ausfall bleibt der Auftrag gesperrt und der nächste Lauf gleicht eine gleichzeitige Zahlung ab',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      const deadline = Date.now() + 1_800_000;
      Date.now = () => deadline;
      f.beforeVoid(() => {
        throw new Error('Stripe unavailable');
      });
      await f.expirePayments();
      equal(f.changes.get('change')?.status, 'pending_payment');
      f.beforeVoid(() => {
        f.sub.latest_invoice.status = 'paid';
        f.sub.latest_invoice.amount_paid = 1300;
        f.sub.latest_invoice.amount_remaining = 0;
        f.sub.items.data[0].price.id = prices.pro;
        f.sub.pending_update = null;
      });
      Date.now = () => deadline + 60_000;
      await f.expirePayments();
      equal(f.voids, []);
      equal(f.changes.get('change')?.status, 'applied');
      equal(f.row.plan_key, 'pro');
      equal(f.grants.size, 1);
    }),
);

Deno.test(
  'Weitere fällige Aufträge folgen auch bei einer vollen Gruppe mit jüngeren Rechnungen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      const original = f.changes.get('change')!;
      const deadline = Date.now() + 1_800_000;
      for (let i = 0; i < 8; i++) {
        const id = 'before-' + i;
        const invoice = {
          ...f.sub.latest_invoice,
          id: 'in_' + i,
          created: f.sub.latest_invoice.created + 240,
        };
        f.invoices.set(invoice.id, invoice);
        f.changes.set(id, { ...original, id, invoice_id: invoice.id });
      }
      Date.now = () => deadline;
      await f.expirePayments();
      equal(f.voids, []);
      Date.now = () => deadline + 60_000;
      await f.expirePayments();
      equal(f.voids, ['in_upgrade']);
      equal(original.status, 'expired');
    }),
);

Deno.test(
  'Offener Wechsel zu Standard lässt sich nach Ablauf der Vorschau ohne Tarifwechsel abbrechen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.setDue(878);
      f.failPayment();
      await f.preview('standard');
      await rejects(() => f.cancelPayment());
      equal(f.updates, []);
      equal(await pendingPaymentDetails(f.db, 'account', 'change'), null);
      await f.confirm();
      equal(await pendingPaymentDetails(f.db, 'account', 'change'), {
        targetPlanKey: 'standard',
        amountDueCents: 878,
      });
      equal(await pendingPaymentDetails(f.db, 'other', 'change'), null);
      await rejects(() => f.cancelPayment('other'));
      await rejects(() => f.cancelPayment('account', 'another-change'));
      equal(f.voids, []);
      Date.now = () => (f.start + 16 * 86400) * 1000;
      f.enableEarlyWebhook();
      equal(await f.cancelPayment(), { status: 'cancelled' });
      await rejects(() => f.confirm());
      equal(f.voids, ['in_upgrade']);
      equal(f.updates.length, 1);
      equal(f.cancellations, []);
      equal(f.changes.get('change')?.status, 'expired');
      equal(f.row.subscription_status, 'active');
      equal(f.row.plan_key, 'beta');
      equal(f.row.period_credit_granted, 250);
      equal(f.grants.size, 0);
      equal(f.confirmations, []);
      equal((await f.addon(1)).quote.kind, 'addon');
    }),
);

Deno.test('Nur die unbestätigte Erstrechnung der eigenen Nachbuchung wird abgebrochen', () =>
  fixedTime(async () => {
    const f = fixture();
    f.failPayment();
    await f.addon(2);
    await f.confirm();
    equal(await pendingPaymentDetails(f.db, 'account', 'change'), {
      targetPlanKey: 'beta',
      amountDueCents: 1998,
      additionalSeats: 2,
    });
    const child = f.child();
    child.metadata.flipbase_addon = 'another-change';
    await rejects(() => f.cancelPayment());
    child.metadata.flipbase_addon = 'change';
    child.latest_invoice.billing_reason = 'subscription_cycle';
    await rejects(() => f.cancelPayment());
    child.latest_invoice.billing_reason = 'subscription_create';
    child.status = 'active';
    await rejects(() => f.cancelPayment());
    child.status = 'incomplete';
    equal(f.voids, []);
    equal(await f.cancelPayment(), { status: 'cancelled' });
    equal(f.voids, ['in_extra']);
    equal(f.cancellations, []);
    equal(child.status, 'incomplete_expired');
    equal(f.changes.get('change')?.status, 'canceled');
    equal(f.row.seats, 1);
    equal(f.sub.latest_invoice.status, 'paid');
    equal(f.confirmations, []);
    equal((await f.preview()).quote.kind, 'upgrade');
  }),
);

Deno.test(
  'Abbruch schützt fremde Rechnungen, Monatsraten, Teilzahlungen und laufende Abbuchungen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      const bill = f.sub.latest_invoice;
      for (const change of [
        { customer: 'cus_foreign' },
        { billing_reason: 'subscription_cycle' },
        { amount_paid: 100, amount_remaining: 1200 },
        { amount_due: 1200 },
        { payments: { has_more: true, data: bill.payments.data } },
        { payments: { has_more: false, data: [] } },
        { lines: { ...bill.lines, has_more: true } },
      ]) {
        const original = structuredClone(bill);
        Object.assign(bill, change);
        await rejects(() => f.cancelPayment());
        Object.assign(bill, original);
      }
      const intent = bill.payments.data[0].payment.payment_intent;
      for (const status of ['processing', 'succeeded', 'requires_capture']) {
        intent.status = status;
        await rejects(() => f.cancelPayment());
      }
      intent.status = 'requires_action';
      f.sub.pending_update = null;
      await rejects(() => f.cancelPayment());
      equal(f.voids, []);
      equal(f.changes.get('change')?.status, 'pending_payment');
    }),
);

Deno.test('Bei gleichzeitiger Zahlung gilt die bezahlte Rechnung statt einer Abbruchmeldung', () =>
  fixedTime(async () => {
    const f = fixture();
    f.failPayment();
    await f.preview();
    await f.confirm();
    f.beforeVoid(() => {
      f.sub.latest_invoice.status = 'paid';
      f.sub.latest_invoice.amount_paid = 1300;
      f.sub.latest_invoice.amount_remaining = 0;
      f.sub.items.data[0].price.id = prices.pro;
      f.sub.pending_update = null;
    });
    await rejects(() => f.cancelPayment());
    equal(f.voids, []);
    equal(f.changes.get('change')?.status, 'applied');
    equal(f.row.plan_key, 'pro');
    equal(f.grants.size, 1);
  }),
);

Deno.test(
  'Fehlgeschlagener Abbruch lässt die Rechnung offen, Ablauf wird ohne zweiten Stripe-Auftrag erkannt',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      f.beforeVoid(() => {
        throw new Error('Stripe unavailable');
      });
      await rejects(() => f.cancelPayment());
      equal(f.changes.get('change')?.status, 'pending_payment');
      f.sub.latest_invoice.status = 'void';
      f.sub.pending_update = null;
      f.renew('beta', f.end, f.end + 30 * 86400);
      Date.now = () => (f.end + 60) * 1000;
      equal(await f.cancelPayment(), { status: 'cancelled' });
      equal(f.voids, []);
      equal(f.sub.latest_invoice.status, 'paid');
      equal(f.changes.get('change')?.status, 'expired');
    }),
);

Deno.test(
  'Verspätet bezahlter Wechsel nach Monatsende gilt trotz lokalem Ablauf nicht als abgebrochen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      f.sub.latest_invoice.status = 'paid';
      f.sub.latest_invoice.amount_paid = 1300;
      f.sub.latest_invoice.amount_remaining = 0;
      f.sub.pending_update = null;
      f.renew('pro', f.end, f.end + 30 * 86400);
      Date.now = () => (f.end + 60) * 1000;
      await rejects(() => f.cancelPayment());
      equal(f.voids, []);
      equal(f.changes.get('change')?.status, 'expired');
      equal(f.row.plan_key, 'pro');
    }),
);

Deno.test('Eine unbezahlte alte Rechnung verhindert Guthaben für unbezahlte Laufzeit', () =>
  fixedTime(async () => {
    const f = fixture();
    f.setOpenInvoice();
    await rejects(f.preview);
    equal(f.changes.size, 0);
    equal(f.updates.length, 0);
  }),
);

Deno.test('Veränderte Stripebeträge werden vor einer Abbuchung erneut bestätigt', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.preview();
    f.setDue(1400);
    await rejects(f.confirm);
    equal(f.updates.length, 0);
    equal(f.grants.size, 0);
  }),
);

Deno.test('Parallele Änderungen am Paket verwerfen die alte Vorschau', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.preview();
    f.sub.items.data[0].quantity = 2;
    await rejects(f.confirm);
    equal(f.updates.length, 0);
  }),
);

Deno.test('Fehlende Erklärungen blockieren eine erste Nachbuchung vor der Reservierung', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.addon(1);
    await rejects(() =>
      accountChangeConfirm(f.stripe, f.db, f.row.account_id, 'change', prices, () => {
        throw new Error('Zustimmung fehlt');
      }),
    );
    equal(f.changes.get('change')!.status, 'quoted');
    equal(f.creates.length, 0);
    equal(f.confirmations.length, 0);
  }),
);

Deno.test('Fremde Bestätigungs-ID kann kein Abo ändern', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.preview();
    await rejects(() =>
      accountChangeConfirm(f.stripe, f.db, 'someone_else', 'change', prices, () => {
        throw new Error('Fremde Bestätigung');
      }),
    );
    equal(f.updates.length, 0);
  }),
);

Deno.test('Downgrade plant nur den nächsten Monatsbeginn und erhält separat bezahlte Proxys', () =>
  fixedTime(async () => {
    const f = fixture();
    f.row.plan_key = 'pro';
    f.row.seats = 5;
    f.row.addon_seats = 2;
    f.row.period_credit_granted = 1500;
    f.sub.items.data[0].price.id = prices.pro;
    f.sub.items.data.push({
      ...structuredClone(f.sub.items.data[0]),
      id: 'si_proxy',
      quantity: 2,
      price: { id: prices.legacyExtra },
    });
    const { quote } = await f.preview('standard');
    equal(quote.kind, 'downgrade');
    equal(quote.nextTotalCents, 3999);
    equal(quote.amountDueCents, 0);
    equal(quote.effectiveAt, f.row.paid_until);
    equal(quote.creditsAvailableAfter, 500);
    equal((await f.confirm()).status, 'scheduled');
    equal(f.contracts[0].immediate, false);
    equal(f.contracts[0].terms.includes('39,99 € pro Monat'), true);
    equal(f.row.plan_key, 'pro');
    equal(f.row.period_credit_granted, 1500);
    equal(f.updates.length, 0);
    equal(f.scheduleUpdates[0].end_behavior, 'release');
    equal(f.scheduleUpdates[0].phases?.[0].end_date, f.end);
    equal(f.scheduleUpdates[0].phases?.[1].start_date, f.end);
    equal(f.scheduleUpdates[0].phases?.[1].items, [
      { price: prices.standard, quantity: 1 },
      { price: prices.legacyExtra, quantity: 2 },
    ]);
    equal((await f.cancelChange()).status, 'cancelled');
    equal(f.row.plan_key, 'pro');
    equal(f.row.scheduled_plan_key, null);
    equal(f.sub.schedule, null);
  }),
);

Deno.test('Nachgeholte Zahlung vergibt Credits erst bei angewendetem Stripe-Paket', () =>
  fixedTime(async () => {
    const f = fixture();
    f.failPayment();
    await f.preview();
    await f.confirm('CHANGE');
    equal(f.contracts[0].reference, 'change:change');
    equal(f.confirmations, []);
    f.sub.latest_invoice.status = 'paid';
    f.sub.latest_invoice.amount_paid = 1300;
    f.sub.latest_invoice.amount_remaining = 0;
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    equal(f.grants.size, 0);
    equal(f.confirmations, []);
    f.sub.items.data[0].price.id = prices.pro;
    f.sub.pending_update = null;
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    equal(f.confirmations, [f.contracts[0].reference]);
    equal(f.contracts.length, 1);
    equal(f.grants.size, 1);
    equal(f.row.period_credit_granted, 875);
  }),
);

Deno.test(
  'Eine volle Folgemonatsrate in der Vorschau wird nicht als sofortige Wechselzahlung angeboten',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.includeRenewalInPreview();
      await rejects(f.preview);
      equal(f.changes.size, 0);
      equal(f.updates.length, 0);
    }),
);

Deno.test(
  'Ein verlorener Upgrade-Abschluss wird über die Rechnung ohne zweite Abbuchung fortgesetzt',
  () =>
    fixedTime(async () => {
      const f = fixture();
      await f.preview();
      f.loseUpgradeResponse();
      await rejects(f.confirm);
      equal(f.changes.get('change')!.invoice_id, null);
      equal((await f.confirm()).status, 'applied');
      equal(f.updates.length, 1);
      equal(f.grants.size, 1);
    }),
);

Deno.test(
  'Eine bereits bei Stripe aufgehobene Vormerkung wird nach Datenbankfehler idempotent abgeschlossen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.row.plan_key = 'pro';
      f.row.seats = 3;
      f.sub.items.data[0].price.id = prices.pro;
      await f.preview('standard');
      await f.confirm();
      f.failChangeUpdate('canceled');
      await rejects(f.cancelChange);
      equal(f.sub.schedule, null);
      equal(f.changes.get('change')!.status, 'scheduled');
      equal((await f.cancelChange()).status, 'cancelled');
      equal(f.changes.get('change')!.status, 'canceled');
      equal(f.row.scheduled_plan_key, null);
      equal(f.releases(), 1);
    }),
);

Deno.test(
  'Ein bereits angelegter Downgrade bleibt nach verlorenem Stripe-Abschluss und Quoteablauf reserviert',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.row.plan_key = 'pro';
      f.row.seats = 3;
      f.sub.items.data[0].price.id = prices.pro;
      await f.preview('standard');
      f.loseScheduleResponse();
      await rejects(f.confirm);
      equal(f.changes.get('change')!.status, 'processing');
      Date.now = () => 1_800_000_900_000;
      equal((await f.confirm()).status, 'scheduled');
      equal(f.row.scheduled_plan_key, 'standard');
      equal(f.scheduleUpdates.length, 1);
      equal(f.releases(), 0);
    }),
);

Deno.test(
  'Ein unvollständig erstellter Schedule wird nach Quoteablauf freigegeben statt einen Wechsel zu hinterlassen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.row.plan_key = 'pro';
      f.row.seats = 3;
      f.sub.items.data[0].price.id = prices.pro;
      await f.preview('standard');
      f.loseCreateResponse();
      await rejects(f.confirm);
      equal(f.sub.schedule, 'sched_change');
      equal(f.changes.get('change')!.schedule_id, null);
      Date.now = () => 1_800_000_900_000;
      await rejects(f.confirm);
      equal(f.sub.schedule, null);
      equal(f.changes.get('change')!.status, 'expired');
      equal(f.scheduleUpdates.length, 0);
    }),
);

Deno.test('Nach bezahltem Downgrade-Renewal ist ein Upgrade im neuen Monat wieder möglich', () =>
  fixedTime(async () => {
    const f = fixture();
    f.row.plan_key = 'pro';
    f.row.seats = 3;
    f.row.period_credit_granted = 1500;
    f.sub.items.data[0].price.id = prices.pro;
    await f.preview('standard');
    await f.confirm();
    f.renew('standard', f.end, f.end + 30 * 86400);
    Date.now = () => (f.end + 60) * 1000;
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    equal(f.row.plan_key, 'standard');
    equal(f.row.period_credit_granted, 500);
    equal(f.changes.get('change')!.status, 'applied');
    equal(f.sub.schedule, null);
    equal(f.releases(), 1);
    equal((await f.preview('pro')).quote.kind, 'upgrade');
  }),
);

Deno.test(
  'Eine verfallene Upgradezahlung blockiert nach Renewal keine neue Vorschau und erhält keinen Nachgrant',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.failPayment();
      await f.preview();
      await f.confirm();
      f.sub.latest_invoice.status = 'void';
      f.sub.pending_update = null;
      f.renew('beta', f.end, f.end + 30 * 86400);
      Date.now = () => (f.end + 60) * 1000;
      await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
      equal(f.changes.get('change')!.status, 'expired');
      equal(f.row.plan_key, 'beta');
      equal(f.row.period_credit_granted, 250);
      equal(f.grants.size, 1);
      equal((await f.preview()).quote.kind, 'upgrade');
    }),
);

Deno.test(
  'Stripe-Geldguthaben erklärt die Differenz zwischen Paketverrechnung und heutiger Zahlung',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.setMoneyBalance(-500);
      const { quote } = await f.preview();
      equal(quote.creditAmountCents, 500);
      equal(quote.chargeAmountCents, 1800);
      equal(quote.adjustmentAmountCents, -500);
      equal(quote.adjustmentLabel, 'Verrechnung mit Geldguthaben');
      equal(quote.amountDueCents, 800);
      equal(
        quote.lines.reduce((sum, item) => sum + item.amountCents, 0),
        800,
      );
      equal((await f.confirm()).status, 'applied');
    }),
);

Deno.test(
  'Ein lange verlorener Zahlungsabschluss setzt beim neuen Monat nur das volle Zielbudget',
  () =>
    fixedTime(async () => {
      const f = fixture();
      await f.preview();
      f.loseUpgradeResponse();
      await rejects(f.confirm);
      equal(f.changes.get('change')!.invoice_id, null);
      f.renew('pro', f.end, f.end + 30 * 86400);
      Date.now = () => (f.end + 60) * 1000;
      await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
      equal(f.changes.get('change')!.status, 'expired');
      equal(f.changes.get('change')!.invoice_id, 'in_upgrade');
      equal(f.confirmations, ['change:change']);
      equal(f.row.plan_key, 'pro');
      equal(f.row.period_credit_granted, 1500);
      equal(f.grants.size, 1);
      equal((await f.preview('ultra')).quote.kind, 'upgrade');
    }),
);

Deno.test('Erstzahlung im letzten Testmonat lässt das Beta-Abo aktiv und ein Upgrade zu', () =>
  fixedTime(async () => {
    const f = fixture();
    f.row.paid_from = null;
    f.row.paid_until = null;
    f.sub.latest_invoice.billing_reason = 'subscription_create';
    f.setBetaEnd(new Date((f.end - 86400) * 1000).toISOString());
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    equal(f.row.paid_until, new Date(f.end * 1000).toISOString());
    equal(f.row.cancels_at, null);
    f.revokeBeta();
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    equal(f.updates.length, 0);
    equal((await f.preview()).quote.canConfirm, true);
    equal((await f.confirm()).status, 'applied');
    equal(f.row.plan_key, 'pro');
    equal(f.updates.length, 1);
    equal(f.updates[0].cancel_at_period_end, undefined);
  }),
);

Deno.test('Die nächste bezahlte Beta-Periode verlängert das Abo ohne neue Testfreigabe', () =>
  fixedTime(async () => {
    const f = fixture();
    f.revokeBeta();
    const nextEnd = f.end + 30 * 86400;
    f.renew('beta', f.end, nextEnd);
    await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
    equal(f.row.paid_until, new Date(nextEnd * 1000).toISOString());
    equal(f.row.subscription_status, 'active');
    equal(f.row.cancels_at, null);
    equal(f.updates.length, 0);
    equal(f.grants.size, 1);
  }),
);

Deno.test(
  'Eine vorgemerkte Kündigung bleibt sichtbar und blockiert den Wechsel bis zur Rücknahme',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.sub.cancel_at_period_end = true;
      await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
      equal(f.row.cancels_at, f.row.paid_until);
      const message = await f.preview().then(
        () => '',
        (error: Error) => error.message,
      );
      equal(message.includes('Kündigung'), true);
      equal(f.changes.size, 0);
      f.sub.cancel_at_period_end = false;
      await reconcileAccount(f.stripe, f.db, structuredClone(f.row), f.sub.id, prices);
      equal(f.row.cancels_at, null);
      equal((await f.preview()).quote.canConfirm, true);
      f.sub.cancel_at_period_end = true;
      await rejects(f.confirm);
      equal(f.updates.length, 0);
    }),
);

function proSubscription() {
  const f = fixture();
  f.row.plan_key = 'pro';
  f.row.seats = 3;
  f.sub.items.data[0].price.id = prices.pro;
  return f;
}

async function changeError(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    if (error instanceof AccountChangeError) return error.message;
    throw error;
  }
  throw new Error('Die Buchung hätte abgewiesen werden müssen.');
}

Deno.test('Ein Beta-Downgrade verlangt eine Freigabe, aber keinen weiteren kostenlosen Monat', () =>
  fixedTime(async () => {
    const f = proSubscription();
    f.setBetaEnd(new Date((f.end - 86400) * 1000).toISOString());
    equal((await f.preview('beta')).quote.canConfirm, true);
    equal((await f.confirm()).status, 'scheduled');
    equal(f.scheduleUpdates[0].end_behavior, 'release');
    const changed = proSubscription();
    await changed.preview('beta');
    changed.revokeBeta();
    await rejects(changed.confirm);
    equal(changed.scheduleUpdates.length, 0);
    equal((await changed.preview('beta')).quote.canConfirm, false);
  }),
);

Deno.test('Zu viele Teamplätze ergeben ohne Auswahl nur eine gesperrte Vorschau', () =>
  fixedTime(async () => {
    const f = proSubscription();
    f.setChangeFailure({ code: 'P0001', message: 'team_limit_reached' });
    const { quote } = await f.preview('standard');
    equal(quote.canConfirm, false);
    equal(quote.id, '');
    equal(quote.reason?.includes('Einladungen'), true);
    equal(f.changes.size, 0);
    equal(f.scheduleUpdates, []);
  }),
);

Deno.test(
  'Vormerkung erhält nur die in der eigenen Vorschau gewählten Mitgliedschaften und Einladungen',
  () =>
    fixedTime(async () => {
      const f = proSubscription();
      const selected = ['member:11111111-2222-4333-8444-555555555555', 'invitation:342'];
      const { quote } = await f.preview('standard', [...selected]);
      equal(quote.teamRemovalIds, selected);
      equal(quote.canConfirm, true);
      equal(f.changes.get(quote.id)?.details.teamRemovalIds, selected);
      equal(await scheduledTeamSelection(f.db, f.row.account_id, quote.id), {});
      quote.teamRemovalIds?.reverse();
      equal((await f.confirm(quote.id)).status, 'scheduled');
      equal(f.contracts[0].terms.includes('erst mit dem bezahlten Tarifwechsel'), true);
      equal(await scheduledTeamSelection(f.db, f.row.account_id, quote.id), {
        teamRemovalIds: selected,
      });
      equal(await scheduledTeamSelection(f.db, 'other', quote.id), {});
      equal(f.row.plan_key, 'pro');
      equal((await f.cancelChange()).status, 'cancelled');
      equal(await scheduledTeamSelection(f.db, f.row.account_id, quote.id), {});
    }),
);

Deno.test(
  'Ungültige, doppelte und bei Upgrades nicht benötigte Team-IDs erzeugen keine Vorschau',
  () =>
    fixedTime(async () => {
      const f = proSubscription();
      for (const value of [
        null,
        'invitation:3',
        [10],
        ['invitation:0'],
        ['invitation:01'],
        ['invitation:9223372036854775808'],
        ['member:10'],
        ['invitation:2', 'invitation:2'],
        [1, 2, 3, 4, 5].map((id) => 'invitation:' + id),
      ]) {
        equal(
          (await changeError(() => f.preview('standard', value))).includes('Teamauswahl'),
          true,
        );
      }
      equal(
        (await changeError(() => f.preview('ultra', ['invitation:1']))).includes('Teamauswahl'),
        true,
      );
      equal(f.changes.size, 0);
      equal((await f.preview('standard', [])).quote.teamRemovalIds, undefined);
    }),
);

Deno.test(
  'Fremde oder zwischen Vorschau und Bestätigung geänderte Auswahl erreicht Stripe nicht',
  () =>
    fixedTime(async () => {
      const f = proSubscription();
      const { quote } = await f.preview('standard', ['invitation:5']);
      f.setChangeFailure({ code: 'P0001', message: 'team_selection_invalid' });
      equal((await changeError(() => f.confirm(quote.id))).includes('Teamauswahl'), true);
      equal(
        (await changeError(() => f.preview('standard', ['invitation:6']))).includes('Teamauswahl'),
        true,
      );
      equal(f.scheduleUpdates, []);
      equal(f.updates, []);
      equal(f.changes.get(quote.id)?.status, 'quoted');
    }),
);

Deno.test(
  'Eine Kontosperre verhindert neue Wechsel und Nachbuchungen, aber keinen Zahlungsabgleich',
  () =>
    fixedTime(async () => {
      for (const addon of [false, true]) {
        const f = fixture();
        const preview = () => (addon ? f.addon(1) : f.preview('pro'));
        await preview();
        f.blockPurchases();
        equal((await changeError(preview)).includes('keine Buchung'), true);
        equal((await changeError(f.confirm)).includes('keine Buchung'), true);
        equal(f.contracts, []);
        equal(f.creates, []);
        equal(f.updates, []);
        const nextEnd = f.end + 30 * 86400;
        f.renew('beta', f.end, nextEnd);
        await f.sync();
        equal(f.row.paid_until, new Date(nextEnd * 1000).toISOString());
      }
    }),
);

Deno.test(
  'Ein älteres Konto mit mehreren Bereichen wird beim Tarifwechsel an den Support verwiesen',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.row.plan_key = 'pro';
      f.row.seats = 3;
      f.sub.items.data[0].price.id = prices.pro;
      const message =
        'Archiviere zuerst Deine weiteren Bereiche. Dieses Paket erlaubt einen aktiven Bereich.';
      f.setChangeFailure({ code: 'P0002', message });
      let received = '';
      try {
        await f.preview('standard');
      } catch (error) {
        received = (error as Error).message;
      }
      equal(
        received,
        'Bitte wende Dich an den Support, damit wir Dein Konto vor dem Tarifwechsel prüfen können.',
      );
      equal(f.updates.length, 0);
      equal(f.scheduleUpdates.length, 0);
    }),
);

Deno.test(
  'Zwei Cloud-Konten kosten sofort den vollen Preis und verlängern sich am eigenen Termin',
  () =>
    fixedTime(async () => {
      Date.now = () => Date.parse('2027-01-07T12:00:00Z');
      const f = fixture();
      const end = Date.parse('2027-01-08T12:00:00Z');
      f.row.paid_until = new Date(end).toISOString();
      f.sub.items.data[0].current_period_end = end / 1000;
      f.enableEarlyWebhook();
      const { quote } = await f.addon(2);
      equal(
        [quote.amountDueCents, quote.nextAmountCents, quote.nextBillingAt, quote.creditGrant],
        [1998, 1998, '2027-02-07T12:00:00.000Z', 0],
      );
      equal((await f.confirm()).status, 'applied');
      equal((await f.confirm()).status, 'applied');
      equal(f.creates.length, 1);
      equal(f.contracts.length, 1);
      equal(f.contracts[0].immediate, true);
      equal(f.contracts[0].terms.includes('Nachbuchung: 2 zusätzliche Cloud-Plätze'), true);
      equal(f.contracts[0].terms.includes('19,98 € pro Monat'), true);
      equal(f.creates[0].items, [{ price: prices.proxy, quantity: 2 }]);
      equal(f.creates[0].billing_cycle_anchor, undefined);
      equal(f.changes.get('change')?.addon_paid_until, quote.nextBillingAt);
      equal(f.updates.length, 0);
      equal(
        [f.row.paid_until, f.row.seats, f.row.period_credit_granted],
        ['2027-01-08T12:00:00.000Z', 1, 250],
      );
    }),
);
Deno.test('Nachbuchung am Monatsende und Tarifwechsel lassen bestehende Posten unangetastet', () =>
  fixedTime(async () => {
    Date.now = () => Date.parse('2027-01-31T12:00:00Z');
    const f = fixture();
    f.row.seats = 3;
    f.row.addon_seats = 2;
    const base = f.sub.items.data[0];
    f.sub.items.data.push(
      { ...base, id: 'si_old', price: { id: prices.legacyExtra } },
      { ...base, id: 'si_bundled', price: { id: prices.proxy } },
    );
    const { quote } = await f.addon(1);
    equal(quote.nextBillingAt, '2027-02-28T12:00:00.000Z');
    equal(quote.addonSeats, 3);
    await f.confirm();
    equal(f.creates[0].items, [{ price: prices.proxy, quantity: 1 }]);
    equal(f.row.addon_seats, 2);
    f.sub.schedule = 'sched_downgrade';
    await f.sync('sub_extra');
    f.sub.schedule = null;
    f.sub.items.data[0].price.id = prices.pro;
    await f.sync('sub_extra');
    equal(f.childUpdates.length, 0);
    equal(f.cancellations, []);
  }),
);
Deno.test('Abweichender Zahlungsbetrag verhindert die Buchung', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.addon(1);
    f.setMoneyBalance(-500);
    await rejects(f.confirm);
    equal(f.creates.length, 0);
  }),
);
Deno.test('Ohne aktives Abo, mit Kündigung oder ungültiger Menge gibt es keine Nachbuchung', () =>
  fixedTime(async () => {
    const f = fixture();
    for (const n of [0, -1, 1.5, 10, NaN]) await rejects(() => f.addon(n));
    f.row.subscription_status = 'past_due';
    await rejects(() => f.addon(1));
    f.row.subscription_status = 'active';
    f.sub.cancel_at_period_end = true;
    await rejects(() => f.addon(1));
    f.sub.cancel_at_period_end = false;
    await f.addon(1);
    f.sub.status = 'past_due';
    await rejects(() => f.confirm());
    equal(f.updates.length, 0);
  }),
);
Deno.test('Offene Zahlung kann einmalig fortgesetzt werden und akzeptiert keine Teilrechnung', () =>
  fixedTime(async () => {
    const f = fixture();
    f.failPayment();
    await f.addon(1);
    equal((await f.confirm()).status, 'pending_payment');
    equal((await f.confirm()).status, 'pending_payment');
    equal(f.creates.length, 1);
    const child = f.child();
    const invoice = child.latest_invoice;
    child.status = 'active';
    invoice.status = 'paid';
    invoice.amount_remaining = 0;
    invoice.amount_paid = invoice.amount_due;
    invoice.lines.data[0].parent.subscription_item_details.proration = true;
    await f.sync(child.id);
    equal(f.changes.get('change')!.addon_paid_until, undefined);
    invoice.lines.data[0].parent.subscription_item_details.proration = false;
    await f.sync(child.id);
    equal(f.changes.get('change')!.status, 'applied');
    equal(f.row.seats, 1);
  }),
);
Deno.test(
  'Nach Antwortverlust wird dieselbe Nachbuchung wiedergefunden und getrennt verlängert',
  () =>
    fixedTime(async () => {
      const f = fixture();
      f.loseCreateResponse();
      const { quote } = await f.addon(2);
      await rejects(f.confirm);
      equal((await f.confirm()).status, 'applied');
      equal(f.creates.length, 1);
      const child = f.child();
      const start = Date.parse(quote.nextBillingAt!) / 1000;
      const end = nextBillingDate(start, child.billing_cycle_anchor) / 1000;
      Object.assign(child.items.data[0], { current_period_start: start, current_period_end: end });
      child.latest_invoice.billing_reason = 'subscription_cycle';
      child.latest_invoice.id = 'in_next';
      child.latest_invoice.lines.data[0].period = { start, end };
      await f.sync(child.id);
      equal(f.changes.get('change')!.addon_paid_until, new Date(end * 1000).toISOString());
      equal(f.row.period_credit_granted, 250);
    }),
);
Deno.test(
  'Kündigung vormerken, zurücknehmen und tatsächlich beenden betrifft nur eigene Extras',
  () =>
    fixedTime(async () => {
      const f = fixture();
      await f.addon(2);
      await f.confirm();
      f.sub.cancel_at_period_end = true;
      await f.sync();
      equal(f.child().cancel_at_period_end, true);
      equal(f.cancellations, []);
      f.sub.cancel_at_period_end = false;
      await f.sync();
      equal(f.child().cancel_at_period_end, false);
      equal(
        f.childUpdates.map((p) => p.proration_behavior),
        ['none', 'none'],
      );
      f.sub.status = 'canceled';
      await f.sync();
      await f.sync();
      equal(f.cancellations, ['sub_extra']);
      equal(f.updates.length, 0);
    }),
);
Deno.test('Eigene Kündigung des Extras und fremde Zuordnungen bleiben geschützt', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.addon(1);
    await f.confirm();
    f.child().cancel_at_period_end = true;
    f.sub.cancel_at_period_end = true;
    await f.sync();
    f.sub.cancel_at_period_end = false;
    await f.sync();
    equal(f.childUpdates.length, 0);
    f.child().metadata.parent_subscription = 'sub_other';
    f.sub.status = 'canceled';
    await rejects(() => f.sync());
    equal(f.cancellations, []);
  }),
);
Deno.test('Bei zu vielen Cloud-Konten nennt die Buchung den nächsten Schritt', () =>
  fixedTime(async () => {
    const f = fixture();
    f.setChangeFailure({
      code: '55000',
      message: 'Zu wenige freie Cloud-Plätze für diese Buchung',
    });
    equal(
      await f.addon(1).then(
        () => '',
        (error: Error) => error.message,
      ),
      'Bitte wähle weniger Cloud-Konten.',
    );
    equal(f.updates.length, 0);
  }),
);

Deno.test(
  'Abgleich holt das Ende nach einer verlorenen Buchungsantwort ohne weitere Zahlung nach',
  () =>
    fixedTime(async () => {
      const f = fixture();
      await f.addon(1);
      f.loseCreateResponse();
      await rejects(f.confirm);
      f.sub.status = 'canceled';
      await refreshCloudAddons(f.stripe, f.db);
      equal(f.cancellations, ['sub_extra']);
      equal(f.changes.get('change')!.status, 'canceled');
      equal(f.creates.length, 1);
    }),
);
Deno.test('Eine vor dem Vertragsende fällige Verlängerung wird nicht vorzeitig gestoppt', () =>
  fixedTime(async () => {
    const f = fixture();
    await f.addon(1);
    await f.confirm();
    const child = f.child();
    const item = child.items.data[0];
    const end = item.current_period_end;
    f.sub.items.data[0].current_period_end = end + 86400;
    f.sub.cancel_at_period_end = true;
    await f.sync(child.id);
    equal(child.cancel_at_period_end, false);
    item.current_period_start = end;
    item.current_period_end = nextBillingDate(end, child.billing_cycle_anchor) / 1000;
    child.latest_invoice.billing_reason = 'subscription_cycle';
    child.latest_invoice.lines.data[0].period = { start: end, end: item.current_period_end };
    await f.sync(child.id);
    equal(child.cancel_at_period_end, true);
    equal(f.cancellations, []);
  }),
);
