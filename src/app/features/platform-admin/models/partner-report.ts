import type { Tables } from '../../../core/models/supabase.types';
export type Partner = Tables<'referral_partners'>;
export type Promotion = Tables<'billing_promotions'>;
export interface Commission {
  id: number;
  account_id: string;
  partner_id: number;
  paid_at: string;
  available_at: string;
  reward_cents: number;
  stripe_code_id: string;
  first_order: boolean;
  state: keyof typeof commissionStates;
}
export interface Membership {
  plan: string;
  since: string | null;
  paid: boolean;
  status: string;
  until: string | null;
  ends: string | null;
  scheduled: string | null;
  seats: number;
  extras: number;
  used: number;
  capacity?: number;
  bookings: {
    quantity: number;
    gift: boolean;
    paidUntil: string | null;
    cancelsAt: string | null;
  }[];
  credit: { credits: number; planUsed: number };
  balance: number;
}
export interface PartnerReport {
  plans: string[];
  partners: Partner[];
  codes: Promotion[];
  commissions: Commission[];
  payouts: Tables<'partner_payouts'>[];
  customers: Partial<Record<string, Membership>>;
  gifts: Tables<'customer_extras'>[];
  invoices: (Pick<
    Tables<'membership_receipts'>,
    'account_id' | 'first_order' | 'paid_at' | 'paid_cents' | 'discount_cents' | 'stripe_code_id'
  > & { refunded: boolean })[];
}
export const commissionStates = {
  waiting: 'Wartefrist',
  ready: 'Fällig',
  paid: 'Abgerechnet',
  correction: 'Korrektur',
  refunded: 'Erstattet',
};
export function settlement(rows: Commission[]) {
  const payable = rows.filter((c) => c.state === 'ready' || c.state === 'correction');
  return {
    amount: payable.reduce(
      (total, row) => total + (row.state === 'ready' ? 1 : -1) * row.reward_cents,
      0,
    ),
    items: payable.map((c) => c.id).sort((a, b) => a - b),
  };
}
export const purchaseMonth = (date: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date(date));
export function referralCSV(rows: Commission[], report: PartnerReport) {
  const groups = new Map<string, Commission[]>();
  for (const c of rows) {
    const code = report.codes.find((p) => p.stripe_code_id === c.stripe_code_id);
    const partner = report.partners.find((p) => p.id === c.partner_id);
    const key = [purchaseMonth(c.paid_at), partner?.handle, code?.code]
      .map((v) => String(v ?? '').replace(/^[=+@-]/, "'$&"))
      .join(';');
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [
    'Kaufmonat;Partner;Rabattcode;Neukunden;Wartefrist;Fällig;Abgerechnet;Erstattet;Korrektur;Offen in EUR',
    ...[...groups].map(([key, items]) =>
      [
        key,
        items.filter((c) => c.first_order && !['refunded', 'correction'].includes(c.state)).length,
        ...['waiting', 'ready', 'paid', 'refunded', 'correction'].map(
          (s) => items.filter((c) => c.state === s).length,
        ),
        (settlement(items).amount / 100).toFixed(2).replace('.', ','),
      ].join(';'),
    ),
  ].join('\r\n');
}
