import assert from 'node:assert/strict';
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  legalVersion,
  canResumeCheckout,
  confirmContract,
  ContractConsentError,
  contractRecorder,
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
      confirmContract(db, reference, deliver),
      confirmContract(db, reference, deliver),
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
    await confirmContract(db, 'credit:demo', async () => {
      throw new Error('SMTP');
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
      await confirmContract(db, reference, () => smtp.promise);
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
