import { finishMailInBackground } from './contract-mail-delivery.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import type Stripe from 'npm:stripe@23.2.0';
import { sendBetaEmail } from '../_shared/beta-email-delivery.ts';
import { subscriptionCheckoutNotice as notice } from './subscription-checkout-notice.ts';
import { accountPlans, isAccountPlan, type AccountPlanKey } from './account-subscription-plans.ts';
import { legalDocumentsText } from './contract-documents.ts';

export const legalVersion = '2026-12-12';
const table = 'billing_contract_confirmations';
const termsAcceptance = 'Ich akzeptiere die Allgemeinen Geschäftsbedingungen von Flipbase.';
const startRequest =
  'Ich verlange ausdrücklich und stimme zu, dass Flipbase vor Ablauf der Widerrufsfrist mit der gebuchten Dienstleistung beginnt. Bei einem Widerruf kann ich für die bis dahin erbrachte Leistung anteilig Wertersatz schulden. Mir ist bekannt, dass mein Widerrufsrecht bei vollständiger Vertragserfüllung durch Flipbase vorzeitig erlischt.';

export class ContractConsentError extends Error {}
export type RecordContract = (reference: string, terms: string, mode?: 'verify') => Promise<void>;

// Offene Kassen können einen Inhaber- oder E-Mail-Wechsel überdauern.
// Bei abweichendem Nachweis verfällt die alte Sitzung vor der neuen Bestellung.
export async function canResumeCheckout(record: RecordContract, attempt: string, terms: string) {
  try {
    await record('subscription:' + attempt, terms, 'verify');
    return true;
  } catch (error) {
    if (error instanceof ContractConsentError) return false;
    throw error;
  }
}
export const euros = (cents: number) => (cents / 100).toFixed(2).replace('.', ',') + ' €';
export const localDate = (value: string) =>
  new Date(value).toLocaleString('de-DE', {
    dateStyle: 'medium',
    timeStyle: 'long',
    timeZone: 'Europe/Berlin',
  });

export function monthlyTerms(plan: AccountPlanKey, addons: number, total: number) {
  const { includedSeats, credits, cents } = accountPlans[plan];
  return [
    'Flipbase ' +
      plan[0].toUpperCase() +
      plan.slice(1) +
      ' · ' +
      includedSeats +
      (includedSeats === 1 ? ' Cloud-Konto' : ' Cloud-Konten') +
      ' mit je eigener Proxy-IP und ' +
      credits +
      ' KI-Credits pro Monat für ' +
      euros(cents) +
      '.',
    ...(addons
      ? [addons + ' zusätzliche Cloud-Plätze für insgesamt ' + euros(total - cents) + ' pro Monat.']
      : []),
    'Gesamtpreis ' +
      euros(total) +
      ' pro Monat. Unbefristet, jederzeit zum Ende des laufenden Abrechnungsmonats kündbar. Abo-Credits verfallen am Ende des Abrechnungszeitraums.',
  ].join(' ');
}

// Die Zahlung kann erst nach einem Wechsel der öffentlichen Rechtstexte eintreffen.
// Daher speichern wir beim Auftrag bereits den vollständigen damaligen Wortlaut.
export function contractRecorder(
  db: SupabaseClient,
  user: { id: string; email?: string },
  body: Record<string, unknown>,
  appUrl: string,
  immediate: boolean,
): RecordContract {
  const email = user.email;
  // Nur die Tarifauswahl führt zur Bestellung mit AGB-Hinweis in der externen Kasse.
  // Ältere Clients und direkte Buchungen müssen weiterhin die AGB separat bestätigen.
  const orderNotice =
    body.termsNotice === notice.version &&
    body.action === 'account_checkout' &&
    isAccountPlan(body.planKey) &&
    immediate &&
    !Object.hasOwn(body, 'termsAccepted');
  const termsChecked = body.termsAccepted === true && !Object.hasOwn(body, 'termsNotice');
  if (
    !email ||
    /[\r\n,;]/u.test(email) ||
    (!orderNotice && !termsChecked) ||
    body.legalVersion !== legalVersion ||
    (immediate && body.immediateStart !== true)
  ) {
    throw new ContractConsentError(
      'Bitte prüfe die aktuellen Vertragsbedingungen und bestätige deine Auswahl.',
    );
  }
  return async (reference, terms, mode) => {
    const snapshot = {
      reference,
      account_id: user.id,
      email,
      legal_version: legalVersion,
      immediate_start: immediate,
      contract_text: [
        terms,
        ...(orderNotice
          ? [
              'Hinweis zur Bestellung (' + notice.version + ')',
              notice.terms + ' ' + notice.termsLabel + '.',
              'Sofort starten',
              notice.start,
            ]
          : ['Deine Erklärungen', termsAcceptance, ...(immediate ? [startRequest] : [])]),
        'Vertrag widerrufen: ' + appUrl + '/widerrufen',
        'Verträge hier kündigen: ' + appUrl + '/kuendigen',
        legalDocumentsText,
      ].join('\n\n'),
    };
    if (mode !== 'verify') {
      const { error } = await db
        .from(table)
        .upsert(snapshot, { onConflict: 'reference', ignoreDuplicates: true });
      if (error) throw error;
    }
    const { data, error: readError } = await db
      .from(table)
      .select('reference,account_id,email,legal_version,immediate_start,contract_text')
      .eq('reference', reference)
      .maybeSingle();
    if (readError) throw readError;
    if (
      !data ||
      Object.entries(snapshot).some(([field, value]) => Reflect.get(data, field) !== value)
    )
      throw new ContractConsentError(
        'Die Buchung hat sich geändert. Bitte starte eine neue Bestellung.',
      );
  };
}

async function sendConfirmation(
  db: SupabaseClient,
  reference: string,
  deliver: typeof sendBetaEmail,
) {
  const now = new Date();
  // Nur ein Webhook oder Wiederholungsauftrag darf den Versand gleichzeitig übernehmen.
  const { data, error } = await db
    .from(table)
    .update({ next_mail_attempt_at: new Date(now.getTime() + 120_000).toISOString() })
    .eq('reference', reference)
    .not('confirmed_at', 'is', null)
    .is('sent_at', null)
    .lte('next_mail_attempt_at', now.toISOString())
    .select('email,accepted_at,confirmed_at,legal_version,contract_text')
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  await deliver({
    to: data.email,
    subject: 'Deine Vertragsbestätigung · Flipbase',
    html: '',
    text: [
      'Deine Vertragsbestätigung bei Flipbase',
      'Referenz: ' + reference,
      'Erklärungen abgegeben am ' + localDate(data.accepted_at),
      'Bestätigt am ' + localDate(data.confirmed_at),
      'Vertragsfassung vom ' + data.legal_version,
      '',
      data.contract_text,
    ].join('\n'),
  });
  const { error: updateError } = await db
    .from(table)
    .update({ sent_at: new Date().toISOString() })
    .eq('reference', reference);
  if (updateError) throw updateError;
}

async function attemptDelivery(
  db: SupabaseClient,
  reference: string,
  deliver: typeof sendBetaEmail,
) {
  try {
    await sendConfirmation(db, reference, deliver);
  } catch {
    // Eine bezahlte Bestellung bleibt bei SMTP-Störungen im separaten Versandlauf.
    console.error('Vertragsbestätigung ausstehend. Der Versand wird wiederholt.');
  }
}

function discountLabel(invoice: Stripe.Invoice, item: Stripe.Invoice.TotalDiscountAmount) {
  const discount =
    typeof item.discount === 'string'
      ? invoice.discounts.find((entry) => typeof entry === 'object' && entry.id === item.discount)
      : item.discount;
  if (!discount || typeof discount === 'string') return 'Rabatt';
  const promo = discount.promotion_code;
  const code = typeof promo === 'object' && promo ? promo.code : null;
  const label = code ? 'Rabattcode ' + code : 'Rabatt';
  const coupon = discount.source.coupon;
  if (!coupon || typeof coupon === 'string') return label;
  const details = [];
  if (coupon.percent_off) details.push(coupon.percent_off.toLocaleString('de-DE') + ' %');
  if (coupon.duration === 'once') details.push('einmalig');
  if (coupon.duration === 'forever') details.push('dauerhaft');
  if (coupon.duration === 'repeating' && coupon.duration_in_months)
    details.push(
      'für ' + coupon.duration_in_months + (coupon.duration_in_months === 1 ? ' Monat' : ' Monate'),
    );
  return details.length ? label + ' (' + details.join(', ') + ')' : label;
}

function firstInvoiceDiscount(invoice: Stripe.Invoice) {
  if (invoice.billing_reason !== 'subscription_create') return null;
  const discounts = invoice.total_discount_amounts?.filter((item) => item.amount > 0);
  if (!discounts?.length) return null;
  // Stripe rundet pro Position. Kontoguthaben beeinflusst die Zahlung, nicht den Preis.
  return [
    'Erste Rechnung',
    ...discounts.map((item) => discountLabel(invoice, item) + ': −' + euros(item.amount)),
    'Gesamtpreis nach Rabatt: ' + euros(invoice.total),
    ...(invoice.amount_paid !== invoice.total ? ['Zahlbetrag: ' + euros(invoice.amount_paid)] : []),
    '',
    'Reguläre Konditionen ohne Rabatt',
  ].join('\n');
}

export async function confirmContract(
  db: SupabaseClient,
  reference: string,
  {
    invoice,
    deliver = sendBetaEmail,
  }: { invoice?: Stripe.Invoice; deliver?: typeof sendBetaEmail } = {},
) {
  const discount = invoice && firstInvoiceDiscount(invoice);
  const confirmation: { confirmed_at: string; contract_text?: string } = {
    confirmed_at: new Date().toISOString(),
  };
  if (discount) {
    const { data: snapshot, error } = await db
      .from(table)
      .select('contract_text')
      .eq('reference', reference)
      .is('confirmed_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!snapshot) return;
    // Den ursprünglichen Wortlaut erhalten und den endgültigen Preis beim ersten
    // Bestätigen mit sichern. Auch ein späterer Versand braucht so kein Stripe.
    confirmation.contract_text = discount + '\n' + snapshot.contract_text;
  }
  const { data, error } = await db
    .from(table)
    .update(confirmation)
    .eq('reference', reference)
    .is('confirmed_at', null)
    .select('reference')
    .maybeSingle();
  if (error) throw error;
  if (data) await finishMailInBackground(attemptDelivery(db, reference, deliver));
}

export async function retryContractConfirmations(db: SupabaseClient, deliver = sendBetaEmail) {
  const { data, error } = await db
    .from(table)
    .select('reference')
    .not('confirmed_at', 'is', null)
    .is('sent_at', null)
    .lte('next_mail_attempt_at', new Date().toISOString())
    .order('next_mail_attempt_at')
    .limit(5);
  if (error) throw error;
  await finishMailInBackground(
    Promise.all((data ?? []).map(({ reference }) => attemptDelivery(db, reference, deliver))).then(
      () => undefined,
    ),
  );
}
