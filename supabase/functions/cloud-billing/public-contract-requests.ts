import { finishMailInBackground } from './contract-mail-delivery.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { sendBetaEmail } from '../_shared/beta-email-delivery.ts';
import { readLimitedJsonBody } from '../_shared/limited-request-body.ts';

export type ContractRequestRoute = 'cancel' | 'withdraw';
const requestSettings = {
  cancel: {
    table: 'subscription_cancellations',
    requestLabel: 'Kündigung',
    notification: 'Ordne die Erklärung dem Vertrag zu und bearbeite die Kündigung in Stripe.',
  },
  withdraw: {
    table: 'subscription_withdrawals',
    requestLabel: 'Widerruf',
    notification:
      'Ordne die Erklärung dem Vertrag zu und prüfe den Widerruf sowie eine etwaige Rückzahlung in Stripe.',
  },
} as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// Nodemailer darf hier genau eine Adresse ohne Anzeigename oder Listen erhalten.
const emailAddress = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const pendingMail = 'receipt_sent_at.is.null,operator_notified_at.is.null';
const mailRetryDelay = 2 * 60_000;

interface ContractContact {
  request_id: string;
  email: string;
  contract_details: string;
}

interface CancellationDeclaration extends ContractContact {
  full_name: string | null;
  kind: 'ordinary' | 'extraordinary';
  reason: string;
  requested_end: string | null;
}

interface WithdrawalDeclaration extends ContractContact {
  full_name: string;
}

interface ReceiptMetadata {
  received_at: string;
  receipt_sent_at: string | null;
  operator_notified_at: string | null;
}

type ContractDeclaration = CancellationDeclaration | WithdrawalDeclaration;
type ReceivedRequest = ContractDeclaration & ReceiptMetadata;

function parseContact(body: Record<string, unknown>): ContractContact | null {
  const { requestId, email, contractDetails } = body;
  if (
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    typeof email !== 'string' ||
    email.length > 254 ||
    !emailAddress.test(email.trim()) ||
    typeof contractDetails !== 'string' ||
    contractDetails.length > 300
  )
    return null;
  return {
    request_id: requestId.toLowerCase(),
    email: email.trim(),
    contract_details: contractDetails.trim(),
  };
}

export function parseWithdrawal(body: unknown): WithdrawalDeclaration | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const contact = parseContact(record);
  const name = typeof record.fullName === 'string' ? record.fullName.trim() : '';
  if (!contact || !name || name.length > 200 || /[\r\n]/u.test(name)) return null;
  return { ...contact, full_name: name };
}

export function parseCancellation(body: unknown): CancellationDeclaration | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const contact = parseContact(record);
  const { kind, reason, requestedEnd, fullName = '' } = record;
  if (
    !contact ||
    typeof fullName !== 'string' ||
    fullName.length > 200 ||
    /[\r\n]/u.test(fullName) ||
    (kind !== 'ordinary' && kind !== 'extraordinary') ||
    typeof reason !== 'string' ||
    reason.length > 500 ||
    typeof requestedEnd !== 'string'
  )
    return null;
  if (requestedEnd) {
    const date = new Date(requestedEnd + 'T00:00:00Z');
    if (
      !isoDate.test(requestedEnd) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== requestedEnd ||
      requestedEnd.startsWith('0000')
    )
      return null;
  }
  return {
    ...contact,
    full_name: fullName.trim() || null,
    kind,
    reason: kind === 'extraordinary' ? reason.trim() : '',
    requested_end: requestedEnd || null,
  };
}

function receiptContact(row: ContractContact & ReceiptMetadata) {
  return [
    'Referenz: ' + row.request_id,
    'Eingang: ' +
      new Intl.DateTimeFormat('de-DE', {
        dateStyle: 'medium',
        timeStyle: 'long',
        timeZone: 'Europe/Berlin',
      }).format(new Date(row.received_at)),
    'E-Mail-Adresse: ' + row.email,
    'Anbieter: Flipbase',
  ];
}

export function withdrawalReceipt(row: WithdrawalDeclaration & ReceiptMetadata) {
  return [
    'Widerruf über „Widerruf bestätigen“ eingereicht',
    'Hiermit widerrufe ich den angegebenen Vertrag oder Vertragsteil mit Flipbase.',
    ...receiptContact(row),
    'Name: ' + row.full_name,
    'Vertrag oder Vertragsteil: ' +
      (row.contract_details || 'Flipbase-Vertrag zu dieser E-Mail-Adresse'),
  ].join('\n');
}

export function cancellationReceipt(row: CancellationDeclaration & ReceiptMetadata) {
  const end = row.requested_end
    ? row.requested_end.split('-').reverse().join('.')
    : 'Zum frühestmöglichen Zeitpunkt';
  return [
    'Kündigung über „Jetzt kündigen“ eingereicht',
    'Hiermit kündige ich den angegebenen Vertrag mit Flipbase.',
    ...receiptContact(row),
    ...(row.full_name ? ['Name: ' + row.full_name] : []),
    'Kündigung: ' + (row.kind === 'ordinary' ? 'Ordentlich' : 'Außerordentlich'),
    'Gewünschtes Vertragsende: ' + end,
    'Vertrag: ' + (row.contract_details || 'Flipbase-Abonnement zu dieser E-Mail-Adresse'),
    ...(row.reason ? ['Kündigungsgrund: ' + row.reason] : []),
  ].join('\n');
}

function receiptFor(row: ReceivedRequest) {
  return 'kind' in row ? cancellationReceipt(row) : withdrawalReceipt(row);
}

async function sendContractRequestEmails(
  db: SupabaseClient,
  route: ContractRequestRoute,
  requestId: string,
) {
  const { table, requestLabel, notification } = requestSettings[route];
  const now = new Date();
  const { data, error } = await db
    .from(table)
    .update({ next_mail_attempt_at: new Date(now.getTime() + mailRetryDelay).toISOString() })
    .eq('request_id', requestId)
    .lte('next_mail_attempt_at', now.toISOString())
    .or(pendingMail)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const row = data as ReceivedRequest;
  const receipt = receiptFor(row);
  const operator = Deno.env.get('CLOUD_BILLING_CANCELLATION_EMAIL') || 'kontakt@flipbase.de';
  const deliver = async (
    recipient: string,
    subject: string,
    column: 'receipt_sent_at' | 'operator_notified_at',
    text: string,
  ) => {
    if (row[column]) return;
    await sendBetaEmail({ to: recipient, subject, text, html: '' });
    const { error: updateError } = await db
      .from(table)
      .update({ [column]: new Date().toISOString() })
      .eq('request_id', requestId);
    if (updateError) throw updateError;
  };
  const deliveries = await Promise.allSettled([
    deliver(row.email, `${requestLabel} eingegangen · Flipbase`, 'receipt_sent_at', receipt),
    deliver(
      operator,
      `Flipbase · ${requestLabel} eingegangen`,
      'operator_notified_at',
      receipt + '\n\n' + notification,
    ),
  ]);
  if (deliveries.some((result) => result.status === 'rejected')) {
    console.error(`Eine E-Mail zum Vertrag konnte nicht zugestellt werden (${route}).`);
  }
}

async function retryRequestEmails(db: SupabaseClient, route: ContractRequestRoute) {
  const { data, error } = await db
    .from(requestSettings[route].table)
    .select('request_id')
    .lte('next_mail_attempt_at', new Date().toISOString())
    .or(pendingMail)
    .order('next_mail_attempt_at')
    .limit(5);
  if (error) throw error;
  await finishMailInBackground(
    Promise.all(
      (data ?? []).map(({ request_id }) => sendContractRequestEmails(db, route, request_id)),
    )
      .then(() => undefined)
      .catch(() =>
        console.error(
          `Offene E-Mails zum Vertrag konnten nicht erneut versendet werden (${route}).`,
        ),
      ),
  );
}

export async function retryContractRequestEmails(db: SupabaseClient) {
  await Promise.all([retryRequestEmails(db, 'cancel'), retryRequestEmails(db, 'withdraw')]);
}

export async function receiveContractRequest(
  request: Request,
  db: SupabaseClient,
  route: ContractRequestRoute,
) {
  const { table } = requestSettings[route];
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return { status: 415, body: { error: 'content_type' } };
  const body = await readLimitedJsonBody(request, 4096).catch(() => null);
  const declaration = route === 'withdraw' ? parseWithdrawal(body) : parseCancellation(body);
  if (!declaration) return { status: 400, body: { error: 'invalid' } };

  const { error: insertError } = await db
    .from(table)
    .upsert<ContractDeclaration>(declaration, { onConflict: 'request_id', ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error } = await db
    .from(table)
    .select('*')
    .eq('request_id', declaration.request_id)
    .single();
  if (error) throw error;
  const row = data as ReceivedRequest;
  if (Object.entries(declaration).some(([field, value]) => Reflect.get(row, field) !== value))
    return { status: 409, body: { error: 'request_id' } };

  const delivery = sendContractRequestEmails(db, route, row.request_id).catch(() => {
    console.error(`Der Versand der Eingangsbestätigung wird wiederholt (${route}).`);
  });
  await finishMailInBackground(delivery);
  return { status: 202, body: { receipt: receiptFor(row) } };
}
