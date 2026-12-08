import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { sendBetaEmail } from '../_shared/beta-email-delivery.ts';
import { readLimitedJsonBody } from '../_shared/limited-request-body.ts';

const table = 'subscription_cancellations';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// Nodemailer darf hier genau eine Adresse ohne Anzeigename oder Listen erhalten.
const emailAddress = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const pendingMail = 'receipt_sent_at.is.null,operator_notified_at.is.null';
const mailRetryDelay = 2 * 60_000;

interface CancellationDeclaration {
  request_id: string;
  email: string;
  kind: 'ordinary' | 'extraordinary';
  contract_details: string;
  reason: string;
  requested_end: string | null;
}

interface ReceivedCancellation extends CancellationDeclaration {
  received_at: string;
  receipt_sent_at: string | null;
  operator_notified_at: string | null;
}

export function parseCancellation(body: unknown): CancellationDeclaration | null {
  if (!body || typeof body !== 'object') return null;
  const { requestId, email, kind, contractDetails, reason, requestedEnd } = body as Record<
    string,
    unknown
  >;
  if (
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    typeof email !== 'string' ||
    email.length > 254 ||
    !emailAddress.test(email.trim()) ||
    (kind !== 'ordinary' && kind !== 'extraordinary') ||
    typeof contractDetails !== 'string' ||
    contractDetails.length > 300 ||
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
    request_id: requestId.toLowerCase(),
    email: email.trim(),
    kind,
    contract_details: contractDetails.trim(),
    reason: kind === 'extraordinary' ? reason.trim() : '',
    requested_end: requestedEnd || null,
  };
}

export function cancellationReceipt(row: ReceivedCancellation) {
  const end = row.requested_end
    ? row.requested_end.split('-').reverse().join('.')
    : 'Zum frühestmöglichen Zeitpunkt';
  return [
    'Kündigung über „Jetzt kündigen“ eingereicht',
    'Referenz: ' + row.request_id,
    'Eingang: ' +
      new Intl.DateTimeFormat('de-DE', {
        dateStyle: 'medium',
        timeStyle: 'long',
        timeZone: 'Europe/Berlin',
      }).format(new Date(row.received_at)),
    'E-Mail-Adresse: ' + row.email,
    'Vertrag: Flipbase-Abonnement',
    'Kündigung: ' + (row.kind === 'ordinary' ? 'Ordentlich' : 'Außerordentlich'),
    'Gewünschtes Vertragsende: ' + end,
    ...(row.contract_details ? ['Angaben zur Zuordnung: ' + row.contract_details] : []),
    ...(row.reason ? ['Kündigungsgrund: ' + row.reason] : []),
  ].join('\n');
}

async function sendCancellationEmails(db: SupabaseClient, requestId: string) {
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
  const row = data as ReceivedCancellation;
  const receipt = cancellationReceipt(row);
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
    deliver(
      row.email,
      'Eingangsbestätigung deiner Kündigung · Flipbase',
      'receipt_sent_at',
      'Wir haben deine Kündigung erhalten.\n\n' + receipt,
    ),
    deliver(
      operator,
      'Flipbase · Kündigung eingegangen',
      'operator_notified_at',
      receipt +
        '\n\nOrdne den Eingang in Stripe zu und bearbeite die Kündigung ab dem oben angegebenen Eingangszeitpunkt.',
    ),
  ]);
  if (deliveries.some((result) => result.status === 'rejected')) {
    console.error('Eine Kündigungs-E-Mail konnte nicht zugestellt werden.');
  }
}

function finishMailInBackground(delivery: Promise<void>): Promise<void> | void {
  const runtime = (
    globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil(task: Promise<void>): void };
    }
  ).EdgeRuntime;
  if (runtime) runtime.waitUntil(delivery);
  else return delivery;
}

export async function retryCancellationEmails(db: SupabaseClient) {
  const { data, error } = await db
    .from(table)
    .select('request_id')
    .lte('next_mail_attempt_at', new Date().toISOString())
    .or(pendingMail)
    .order('next_mail_attempt_at')
    .limit(5);
  if (error) throw error;
  await finishMailInBackground(
    Promise.all((data ?? []).map(({ request_id }) => sendCancellationEmails(db, request_id)))
      .then(() => undefined)
      .catch(() =>
        console.error('Offene Kündigungs-E-Mails konnten nicht erneut versendet werden.'),
      ),
  );
}

export async function receiveCancellation(request: Request, db: SupabaseClient) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return { status: 415, body: { error: 'content_type' } };
  const body = await readLimitedJsonBody(request, 4096).catch(() => null);
  const declaration = parseCancellation(body);
  if (!declaration) return { status: 400, body: { error: 'invalid' } };

  const { error: insertError } = await db
    .from(table)
    .upsert(declaration, { onConflict: 'request_id', ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error } = await db
    .from(table)
    .select('*')
    .eq('request_id', declaration.request_id)
    .single();
  if (error) throw error;
  const row = data as ReceivedCancellation;
  if (
    Object.entries(declaration).some(
      ([field, value]) => row[field as keyof CancellationDeclaration] !== value,
    )
  )
    return { status: 409, body: { error: 'request_id' } };

  const delivery = sendCancellationEmails(db, row.request_id).catch(() => {
    console.error('Der Versand der Kündigungsbestätigung wird wiederholt.');
  });
  await finishMailInBackground(delivery);
  return { status: 202, body: { receipt: cancellationReceipt(row) } };
}
