import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { runPilotOperation, type Booking, type PilotOperation } from './stripe-subscription.ts';

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`Erwartet ${JSON.stringify(expected)}, erhalten ${JSON.stringify(actual)}`);
}

function fixture() {
  const row: Booking = {
    workspace_id: 'workspace',
    account_id: null,
    checkout_attempt: 'attempt',
    attempt_started_at: '2026-12-01T00:00:00.000Z',
    checkout_session_id: null,
    customer_id: 'cus_pilot',
    subscription_id: 'sub_pilot',
    subscription_status: 'active',
    paid_until: '2027-01-01T00:00:00.000Z',
    revision: 1,
    pilot_operation_id: null,
    pilot_operation_details: null,
  };
  const sub = {
    id: 'sub_pilot',
    status: 'active',
    canceled_at: null as number | null,
    cancel_at: null,
    cancel_at_period_end: false,
    items: { data: [{ current_period_end: 1798761600 }] },
  };
  let adoptBeforeClaim = false;
  let attemptAdoptionDuringMutation = false;
  let loseResponse = false;
  let adoptionSucceeded = false;
  const keys: string[] = [];
  const requests: unknown[] = [];
  const adopt = () => {
    if (row.pilot_operation_id) return false;
    row.account_id = 'account';
    adoptionSucceeded = true;
    return true;
  };
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'account_subscription_pilot_mutation_claim') {
        if (adoptBeforeClaim) adopt();
        if (
          row.account_id ||
          (row.pilot_operation_id && row.pilot_operation_id !== args.p_operation_id)
        )
          return { data: false };
        if (row.pilot_operation_details) equal(args.p_details, row.pilot_operation_details);
        row.pilot_operation_id = String(args.p_operation_id);
        row.pilot_operation_details = structuredClone(args.p_details) as PilotOperation;
        return { data: true };
      }
      if (name === 'account_subscription_pilot_mutation_release') {
        equal(args.p_operation_id, row.pilot_operation_id);
        row.pilot_operation_id = null;
        row.pilot_operation_details = null;
        return {};
      }
      throw new Error(`Unerwarteter RPC ${name}`);
    },
    from: () => {
      let updates: Partial<Booking> | null = null;
      const query = {
        select: () => query,
        eq: () => query,
        update: (value: Partial<Booking>) => {
          updates = value;
          return query;
        },
        maybeSingle: async () => {
          if (row.account_id) return { data: null };
          if (updates) Object.assign(row, updates);
          return { data: structuredClone(row) };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  const mutate = async (
    id: string,
    params: unknown,
    options: Stripe.RequestOptions,
    cancel: boolean,
  ) => {
    equal(id, row.subscription_id);
    equal(Boolean(row.pilot_operation_id), true);
    if (attemptAdoptionDuringMutation) equal(adopt(), false);
    keys.push(options.idempotencyKey!);
    requests.push(params);
    if (cancel) {
      sub.status = 'canceled';
      sub.canceled_at = 1797000000;
    } else sub.cancel_at_period_end = true;
    if (loseResponse) {
      loseResponse = false;
      throw new Error('Stripe-Antwort verloren');
    }
    return structuredClone(sub);
  };
  const stripe = {
    subscriptions: {
      cancel: (id: string, params: unknown, options: Stripe.RequestOptions) =>
        mutate(id, params, options, true),
      update: (id: string, params: unknown, options: Stripe.RequestOptions) =>
        mutate(id, params, options, false),
    },
  } as unknown as Stripe;
  return {
    row,
    sub,
    keys,
    requests,
    adoptBeforeClaim: () => {
      adoptBeforeClaim = true;
    },
    adoptDuringMutation: () => {
      attemptAdoptionDuringMutation = true;
    },
    loseResponse: () => {
      loseResponse = true;
    },
    wasAdopted: () => adoptionSucceeded,
    run: (operation: PilotOperation, snapshot = structuredClone(row)) =>
      runPilotOperation(
        stripe,
        db,
        snapshot,
        structuredClone(sub) as unknown as Stripe.Subscription,
        row.paid_until,
        operation,
      ),
  };
}

Deno.test(
  'Übernahme zwischen altem Pilot-Snapshot und Mutation verhindert den Stripe-Cancel',
  async () => {
    const f = fixture();
    const stale = structuredClone(f.row);
    f.adoptBeforeClaim();
    await f.run({ kind: 'cancel', subscriptionId: 'sub_pilot' }, stale);
    equal(f.wasAdopted(), true);
    equal(f.keys.length, 0);
    equal(f.sub.status, 'active');
  },
);

Deno.test(
  'Ein laufender Pilot-Cancel sperrt die konkurrierende Übernahme bis zum Ergebnis',
  async () => {
    const f = fixture();
    f.adoptDuringMutation();
    await f.run({ kind: 'cancel', subscriptionId: 'sub_pilot' });
    equal(f.wasAdopted(), false);
    equal(f.row.subscription_status, 'canceled');
    equal(f.row.pilot_operation_id, null);
    equal(f.keys.length, 1);
  },
);

Deno.test(
  'Verlorene Pilotantwort hält die Reservierung und wiederholt den gespeicherten Auftrag mit gleichem Schlüssel',
  async () => {
    const f = fixture();
    const operation: PilotOperation = { kind: 'cancel_at_period_end', subscriptionId: 'sub_pilot' };
    f.loseResponse();
    let failed = false;
    try {
      await f.run(operation);
    } catch {
      failed = true;
    }
    equal(failed, true);
    equal(Boolean(f.row.pilot_operation_id), true);
    equal(f.row.pilot_operation_details, operation);
    f.adoptDuringMutation();
    await f.run(f.row.pilot_operation_details!);
    equal(f.wasAdopted(), false);
    equal(f.keys.length, 2);
    equal(f.keys[0], f.keys[1]);
    equal(f.requests[0], f.requests[1]);
    equal(f.row.pilot_operation_id, null);
    equal(f.row.pilot_operation_details, null);
  },
);
