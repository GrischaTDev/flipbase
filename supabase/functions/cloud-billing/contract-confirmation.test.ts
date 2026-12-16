import assert from 'node:assert/strict';
import type Stripe from 'npm:stripe@23.2.0';
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { firstSubscriptionInvoice } from './account-subscription.ts';
import {
  legalVersion,
  canResumeCheckout,
  confirmContract,
  ContractConsentError,
  contractRecorder,
  monthlyTerms,
  retryContractConfirmations,
} from './contract-confirmation.ts';

const user = { id: 'user-id', email: 'kunde@example.test' };
const consent = { termsAccepted: true, immediateStart: true, legalVersion };
const appUrl = 'https://app.example.test';
const reference = 'subscription:checkout';

function fixture() {
  const row: Record<string, unknown> = {
    accepted_at: '2026-12-10T12:00:00Z',
    sent_at: null,
    confirmed_at: null,
    next_mail_attempt_at: '2026-12-10T12:00:00Z',
  };
  const db = createClient('http://db.example.test', 'test-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.pathname, '/rest/v1/billing_contract_confirmations');
        const params = url.searchParams;
        if (init?.method === 'POST') {
          assert.equal(params.get('on_conflict'), 'reference');
          if (!row.reference) Object.assign(row, JSON.parse(String(init.body)));
          return new Response(null, { status: 201 });
        }
        const matches = [...params.entries()].every(([field, filter]) => {
          if (filter === 'is.null') return row[field] === null;
          if (filter === 'not.is.null') return row[field] !== null;
          if (filter.startsWith('eq.')) return row[field] === filter.slice(3);
          if (filter.startsWith('lte.')) return String(row[field]) <= filter.slice(4);
          return true;
        });
        if (init?.method === 'PATCH') {
          if (matches) Object.assign(row, JSON.parse(String(init.body)));
          return Response.json(matches ? [row] : []);
        }
        return Response.json(matches ? [row] : []);
      },
    },
  });
  return { db, row };
}

function discountedInvoice(overrides: Partial<Stripe.Invoice> = {}) {
  return {
    id: 'in_first',
    status: 'paid',
    currency: 'eur',
    billing_reason: 'subscription_create',
    total: 999,
    amount_paid: 999,
    total_discount_amounts: [{ amount: 1000, discount: 'di_test' }],
    discounts: [
      {
        id: 'di_test',
        promotion_code: { code: 'TEST50' },
        source: { coupon: { duration: 'once', percent_off: 50 } },
      },
    ],
    ...overrides,
  } as Stripe.Invoice;
}

Deno.test(
  'Verspäteter Abgleich lädt die Rabattdetails der bezahlten Erstrechnung des Abos',
  async () => {
    const renewal = discountedInvoice({
      id: 'in_renewal',
      billing_reason: 'subscription_cycle',
      total_discount_amounts: [],
    });
    const expanded = discountedInvoice();
    const requests: string[] = [];
    const stripe = {
      invoices: {
        async *list(options: Stripe.InvoiceListParams) {
          assert.equal(options.subscription, 'sub_test');
          assert.equal(options.status, 'paid');
          yield renewal;
          yield discountedInvoice({ discounts: ['di_test'] });
        },
        async retrieve(id: string, options: Stripe.InvoiceRetrieveParams) {
          requests.push(id, ...options.expand!);
          return expanded;
        },
      },
    } as unknown as Stripe;
    assert.equal(await firstSubscriptionInvoice(stripe, 'sub_test', renewal), expanded);
    assert.deepEqual(requests, ['in_first', 'discounts.promotion_code', 'discounts.source.coupon']);
  },
);

Deno.test('Fehlende Codedetails lassen den tatsächlichen Rabattbetrag erhalten', async () => {
  const { db, row } = fixture();
  const stripe = {
    invoices: {
      retrieve: async () => {
        throw new Error('Stripe');
      },
    },
  } as unknown as Stripe;
  const invoice = await firstSubscriptionInvoice(
    stripe,
    'sub_test',
    discountedInvoice({ discounts: ['di_test'] }),
  );
  await contractRecorder(
    db,
    user,
    consent,
    appUrl,
    true,
  )(reference, monthlyTerms('standard', 0, 1999));
  await confirmContract(db, reference, { invoice, deliver: async () => {} });
  assert.match(String(row.contract_text), /Rabatt: −10,00 €\nGesamtpreis nach Rabatt: 9,99 €/u);
  assert.ok(row.sent_at);
});

Deno.test(
  'Erstrechnung ergänzt den eingelösten Code und den Stripe-Endbetrag genau einmal',
  async () => {
    const { db, row } = fixture();
    await contractRecorder(
      db,
      user,
      consent,
      appUrl,
      true,
    )(reference, monthlyTerms('standard', 0, 1999));
    const original = String(row.contract_text);
    const invoice = discountedInvoice();
    const texts: string[] = [];
    const deliver = async (mail: { text: string }) => {
      texts.push(mail.text);
    };
    await Promise.all([
      confirmContract(db, reference, { invoice, deliver }),
      confirmContract(db, reference, { invoice, deliver }),
    ]);
    assert.equal(texts.length, 1);
    assert.equal(texts[0].split('Rabattcode TEST50').length, 2);
    assert.match(texts[0], /Rabattcode TEST50 \(50 %, einmalig\): −10,00 €/u);
    assert.match(texts[0], /Gesamtpreis nach Rabatt: 9,99 €\n\nReguläre Konditionen ohne Rabatt/u);
    assert.ok(texts[0].endsWith(original));
    assert.doesNotMatch(texts[0], /Zahlbetrag/u);
  },
);

Deno.test(
  'Festbetrag für mehrere Monate bleibt beim erneuten Versand mit Zusatzplatz und Guthaben erhalten',
  async () => {
    const { db, row } = fixture();
    await contractRecorder(
      db,
      user,
      consent,
      appUrl,
      true,
    )(reference, monthlyTerms('standard', 1, 2998));
    const invoice = discountedInvoice({ total: 1998, amount_paid: 1498 });
    const discount = invoice.discounts[0] as Stripe.Discount;
    discount.promotion_code = { code: 'SOMMER' } as Stripe.PromotionCode;
    discount.source.coupon = { duration: 'repeating', duration_in_months: 3 } as Stripe.Coupon;
    await confirmContract(db, reference, {
      invoice,
      deliver: async () => {
        throw new Error('SMTP');
      },
    });
    assert.equal(row.sent_at, null);
    row.next_mail_attempt_at = '2020-01-01T00:00:00Z';
    const texts: string[] = [];
    await retryContractConfirmations(db, async (mail) => {
      texts.push(mail.text);
    });
    assert.equal(texts.length, 1);
    assert.match(texts[0], /Rabattcode SOMMER \(für 3 Monate\): −10,00 €/u);
    assert.match(texts[0], /Gesamtpreis nach Rabatt: 19,98 €\nZahlbetrag: 14,98 €/u);
    assert.match(texts[0], /Gesamtpreis 29,98 € pro Monat/u);
  },
);

Deno.test('Dauerhafter Vollrabatt bestätigt null Euro, auch ohne Kartenzahlung', async () => {
  const { db, row } = fixture();
  await contractRecorder(
    db,
    user,
    consent,
    appUrl,
    true,
  )(reference, monthlyTerms('standard', 0, 1999));
  const invoice = discountedInvoice({ total: 0, amount_paid: 0 });
  invoice.total_discount_amounts![0].amount = 1999;
  const discount = invoice.discounts[0] as Stripe.Discount;
  discount.promotion_code = 'promo_123';
  discount.source.coupon = { duration: 'forever', percent_off: 100 } as Stripe.Coupon;
  await confirmContract(db, reference, { invoice, deliver: async () => {} });
  assert.match(
    String(row.contract_text),
    /Rabatt \(100 %, dauerhaft\): −19,99 €\nGesamtpreis nach Rabatt: 0,00 €/u,
  );
  assert.doesNotMatch(String(row.contract_text), /promo_123/u);
});

Deno.test(
  'Guthaben allein und spätere Monatsrabatte ändern die ursprüngliche Bestätigung nicht',
  async () => {
    for (const invoice of [
      discountedInvoice({ total_discount_amounts: [], total: 1999 }),
      discountedInvoice({ billing_reason: 'subscription_cycle' }),
    ]) {
      const { db, row } = fixture();
      await contractRecorder(
        db,
        user,
        consent,
        appUrl,
        true,
      )(reference, monthlyTerms('standard', 0, 1999));
      const original = row.contract_text;
      await confirmContract(db, reference, { invoice, deliver: async () => {} });
      assert.equal(row.contract_text, original);
      assert.ok(row.sent_at);
    }
  },
);

Deno.test('Fehlende oder veraltete Erklärungen erlauben keine neue Buchung', () => {
  const { db } = fixture();
  for (const body of [
    { ...consent, termsAccepted: false },
    { ...consent, legalVersion: 'alt' },
    { ...consent, immediateStart: 'true' },
  ]) {
    assert.throws(() => contractRecorder(db, user, body, appUrl, true), ContractConsentError);
  }
  assert.throws(
    () => contractRecorder(db, { id: user.id }, consent, appUrl, true),
    ContractConsentError,
  );
});

Deno.test(
  'Nur die neue Tarifkasse erlaubt den AGB-Hinweis mit eigener Sofortstart-Erklärung',
  async () => {
    const { db, row } = fixture();
    const order = {
      action: 'account_checkout',
      planKey: 'pro',
      legalVersion,
      termsNotice: 'subscription-checkout-v1',
      immediateStart: true,
    };
    for (const invalid of [
      { ...order, action: 'account_change_confirm' },
      { ...order, action: 'checkout' },
      { ...order, action: 'credit_checkout' },
      { ...order, planKey: undefined },
      { ...order, termsAccepted: true },
      { ...order, termsAccepted: false },
      { ...order, termsNotice: 'alt' },
      { ...order, immediateStart: false },
      { ...order, legalVersion: 'alt' },
    ])
      assert.throws(() => contractRecorder(db, user, invalid, appUrl, true), ContractConsentError);
    assert.throws(() => contractRecorder(db, user, order, appUrl, false), ContractConsentError);
    const record = contractRecorder(db, user, order, appUrl, true);
    await record(reference, 'Tarif Pro');
    const text = String(row.contract_text);
    assert.match(text, /Mit deiner Bestellung akzeptierst du die AGB von Flipbase\./u);
    assert.match(
      text,
      /Ich verlange ausdrücklich, dass Flipbase vor Ablauf der Widerrufsfrist beginnt\./u,
    );
    assert.doesNotMatch(text, /Ich akzeptiere die Allgemeinen Geschäftsbedingungen/u);
    assert.equal(await canResumeCheckout(record, 'checkout', 'Tarif Pro'), true);
    assert.equal(
      await canResumeCheckout(
        contractRecorder(db, user, consent, appUrl, true),
        'checkout',
        'Tarif Pro',
      ),
      false,
    );
  },
);

Deno.test(
  'Offener Checkout erfordert unveränderten Kontoinhaber, Empfangsadresse und Vertragsinhalt',
  async () => {
    const { db, row } = fixture();
    const terms = 'Monatspreis 9,99 €';
    const record = contractRecorder(db, user, consent, appUrl, true);
    assert.equal(await canResumeCheckout(record, 'checkout', terms), false);
    assert.equal(row.reference, undefined);
    await record(reference, terms);
    assert.equal(await canResumeCheckout(record, 'checkout', terms), true);
    assert.equal(await canResumeCheckout(record, 'checkout', 'Geänderter Preis'), false);
    for (const other of [
      { ...user, email: 'neu@example.test' },
      { ...user, id: 'neuer-inhaber' },
    ]) {
      const changed = contractRecorder(db, other, consent, appUrl, true);
      assert.equal(await canResumeCheckout(changed, 'checkout', terms), false);
    }
    assert.equal(row.email, user.email);
    assert.equal(row.account_id, user.id);
    await assert.rejects(
      () =>
        canResumeCheckout(
          async () => {
            throw new Error('Datenbankfehler');
          },
          'checkout',
          terms,
        ),
      /Datenbankfehler/,
    );
  },
);

Deno.test(
  'Wiederholung ersetzt keine Vertragsfassung und versendet ohne Zahlung keine E-Mail',
  async () => {
    const { db, row } = fixture();
    const record = contractRecorder(db, user, consent, appUrl, true);
    await record(reference, 'Monatspreis 9,99 €');
    await record(reference, 'Monatspreis 9,99 €');
    await assert.rejects(() => record(reference, 'Geänderter Preis'), ContractConsentError);
    assert.equal(row.immediate_start, true);
    assert.match(String(row.contract_text), /Monatspreis 9,99 €/u);
    assert.match(String(row.contract_text), /ausdrücklich/u);
    assert.match(String(row.contract_text), /Widerrufsbelehrung/iu);
    assert.match(String(row.contract_text), /app\.example\.test\/kuendigen/u);
    let count = 0;
    const deliver = async () => {
      count++;
    };
    await retryContractConfirmations(db, deliver);
    assert.equal(count, 0);
    await Promise.all([
      confirmContract(db, reference, { deliver }),
      confirmContract(db, reference, { deliver }),
    ]);
    assert.equal(count, 1);
    assert.ok(row.sent_at);
  },
);

Deno.test(
  'Bestätigter Credit-Kauf wiederholt nur fehlgeschlagene E-Mails und unterstellt keinen Sofortstart',
  async () => {
    const { db, row } = fixture();
    await contractRecorder(
      db,
      user,
      { ...consent, immediateStart: false },
      appUrl,
      false,
    )('credit:demo', '500 KI-Credits · 9,90 €');
    await confirmContract(db, 'credit:demo', {
      deliver: async () => {
        throw new Error('SMTP');
      },
    });
    assert.ok(row.confirmed_at);
    assert.equal(row.sent_at, null);
    assert.equal(row.immediate_start, false);
    const texts: string[] = [];
    const deliver = async (mail: { text: string }) => {
      texts.push(mail.text);
    };
    await retryContractConfirmations(db, deliver);
    assert.equal(texts.length, 0);
    row.next_mail_attempt_at = '2020-01-01T00:00:00Z';
    await retryContractConfirmations(db, deliver);
    await retryContractConfirmations(db, deliver);
    assert.equal(texts.length, 1);
    assert.match(texts[0], /500 KI-Credits · 9,90 €/u);
    assert.doesNotMatch(texts[0], /Ich verlange ausdrücklich/u);
    assert.ok(row.sent_at);
  },
);

Deno.test(
  'Versand läuft erst nach Bestätigung im Hintergrund und blockiert die Freischaltung nicht',
  async () => {
    const { db, row } = fixture();
    const reference = 'credit:slow-mail';
    await contractRecorder(db, user, consent, appUrl, false)(reference, '500 KI-Credits · 9,90 €');
    const runtime = globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil(task: Promise<void>): void };
    };
    const original = runtime.EdgeRuntime;
    const deliveries: Promise<void>[] = [];
    const smtp = Promise.withResolvers<void>();
    runtime.EdgeRuntime = { waitUntil: (task) => deliveries.push(task) };
    try {
      await confirmContract(db, reference, { deliver: () => smtp.promise });
      assert.ok(row.confirmed_at);
      assert.equal(row.sent_at, null);
      assert.equal(deliveries.length, 1);
    } finally {
      if (original) runtime.EdgeRuntime = original;
      else delete runtime.EdgeRuntime;
      smtp.resolve();
      await Promise.all(deliveries);
    }
    assert.ok(row.sent_at);
  },
);
