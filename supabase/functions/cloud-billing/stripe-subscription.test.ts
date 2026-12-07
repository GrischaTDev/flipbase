import {
  checkoutEnabled,
  nextBillingDate,
  reconcile,
  type Booking,
} from './stripe-subscription.ts';
import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error('Erwartet ' + expected + ', erhalten ' + actual);
}
Deno.test('Pilotfreigabe gilt genau für die ausgewählten Arbeitsplätze', () => {
  equal(checkoutEnabled('a', undefined), false);
  equal(checkoutEnabled('a', 'ba,b'), false);
  equal(checkoutEnabled('a', 'b, a'), true);
  equal(checkoutEnabled('a', '*'), true);
});
Deno.test(
  'Monatsende folgt nach einem kurzen Februar wieder dem ursprünglichen Buchungstag',
  () => {
    const seconds = (value: string) => Date.parse(value) / 1000;
    const anchor = seconds('2028-01-31T12:15:00Z');
    equal(nextBillingDate(anchor, anchor), Date.parse('2028-02-29T12:15:00Z'));
    equal(
      nextBillingDate(seconds('2028-02-29T12:15:00Z'), anchor),
      Date.parse('2028-03-31T12:15:00Z'),
    );
  },
);

const booking: Booking = {
  workspace_id: 'workspace-a',
  customer_id: 'customer-a',
  checkout_attempt: 'attempt-a',
  attempt_started_at: '2026-01-01T00:00:00Z',
  checkout_session_id: null,
  subscription_id: null,
  subscription_status: 'available',
  paid_until: null,
  revision: 1,
};
function accountFixture() {
  const end = Date.parse('2026-02-01T00:00:00Z') / 1000;
  const item = { id: 'item', price: { id: 'price' }, quantity: 1, current_period_end: end };
  const invoice = {
    status: 'paid',
    currency: 'eur',
    amount_paid: 999,
    lines: {
      data: [
        {
          quantity: 1,
          pricing: { price_details: { price: 'price' } },
          parent: { subscription_item_details: { subscription_item: 'item' } },
          period: { start: Date.parse(booking.attempt_started_at) / 1000, end },
        },
      ],
    },
  };
  const subscription = {
    id: 'subscription',
    customer: booking.customer_id,
    metadata: { workspace_id: booking.workspace_id, attempt: booking.checkout_attempt },
    items: { data: [item] },
    status: 'active',
    latest_invoice: invoice,
  };
  const stripe = { subscriptions: { retrieve: async () => subscription } } as unknown as Stripe;
  const writes: Partial<Booking>[] = [];
  const query = {
    select: () => query,
    eq: () => query,
    update: (value: Partial<Booking>) => {
      writes.push(value);
      return query;
    },
    single: async () => ({ data: { status: 'active', ends_at: null, ended_at: null } }),
    maybeSingle: async () => ({ data: booking }),
  };
  const db = { from: () => query, rpc: async () => ({ data: true }) } as unknown as SupabaseClient;
  const sync = () => reconcile(stripe, db, booking, subscription.id, 'price');
  return { sync, writes, invoice, subscription };
}
Deno.test(
  'Nur die bezahlte Rechnungsposition des gebuchten Abos schaltet die Laufzeit frei',
  async () => {
    const { sync, writes, invoice } = accountFixture();
    invoice.status = 'open';
    await sync();
    equal(writes[0].paid_until, null);
    invoice.status = 'paid';
    invoice.lines.data[0].parent.subscription_item_details.subscription_item = 'other';
    await sync();
    equal(writes[1].paid_until, null);
    invoice.lines.data[0].parent.subscription_item_details.subscription_item = 'item';
    await sync();
    equal(writes[2].paid_until, '2026-02-01T00:00:00.000Z');
  },
);
Deno.test('Fremde Arbeitsplätze und überholte Checkout-Versuche ändern keinen Zugang', async () => {
  const { sync, writes, subscription } = accountFixture();
  subscription.metadata.workspace_id = 'workspace-b';
  await sync();
  subscription.metadata.workspace_id = booking.workspace_id;
  subscription.metadata.attempt = 'old-attempt';
  await sync();
  equal(writes.length, 0);
});
