import '@angular/compiler';
import { describe, it, expect } from 'vitest';
import {
  purchaseMonth,
  referralCSV,
  settlement,
  type Commission,
  type PartnerReport,
} from './partner-report';
import { customerProfile } from './customer-directory';
import type { PlatformUser } from './platform-user.model';
const rows: Commission[] = (['ready', 'correction', 'waiting', 'paid', 'refunded'] as const).map(
  (state, i) => ({
    id: 8 - i,
    account_id: 'private-user',
    partner_id: 1,
    paid_at: '2026-03-31T23:10:00Z',
    available_at: '2026-04-14T23:10:00Z',
    reward_cents: state === 'ready' ? 700 : 500,
    stripe_code_id: 'promo',
    first_order: i === 0,
    state,
  }),
);
describe('Partnerabrechnung', () => {
  it('berücksichtigt nur fällige Posten und verrechnet ausgezahlte Erstattungen', () => {
    expect(settlement(rows)).toEqual({ items: [7, 8], amount: 200 });
  });
  it('exportiert nur Summen und berücksichtigt die Berliner Monatsgrenze', () => {
    expect(purchaseMonth(rows[0].paid_at)).toBe('2026-04');
    const csv = referralCSV(rows, {
      partners: [{ id: 1, handle: 'sarah' }],
      codes: [{ stripe_code_id: 'promo', code: 'SARAH10' }],
    } as PartnerReport);
    expect(csv).toContain('2026-04;sarah;SARAH10;1;1;1;1;1;1;2,00');
    expect(csv).not.toContain('private-user');
  });
  it('trennt eine bezahlte Beta dauerhaft vom Testzeitraum und weist Gratisplätze ohne Kosten aus', () => {
    const user: PlatformUser = {
      userId: 'one',
      fullName: 'Lena Hoffmann',
      email: 'lena@example.org',
      workspaceId: null,
      workspaceName: null,
      invitationStatus: null,
      betaStartsAt: '2026-01-01',
      betaEndsAt: '2026-03-02',
      lastSignInAt: null,
      lastActionAt: null,
      purchasesCreated30Days: 0,
      salesRecorded30Days: 0,
      isPlatformOperator: false,
      applicationId: 'beta',
      applicationStatus: 'accepted',
      registeredAt: '2026-01-01',
      licenseStatus: 'active',
    };
    const r: PartnerReport = {
      partners: [],
      plans: [],
      invoices: [],
      gifts: [],
      commissions: [],
      codes: [],
      payouts: [],
      customers: {},
    };
    expect(customerProfile(user, r, 0).group).toBe(1);
    r.customers['one'] = {
      status: 'active',
      plan: 'beta',
      since: '2026-02-01',
      paid: true,
      until: null,
      ends: null,
      scheduled: null,
      seats: 1,
      extras: 0,
      used: 0,
      capacity: 10,
      bookings: [{ quantity: 3, gift: true, cancelsAt: null, paidUntil: null }],
      credit: { credits: 250, planUsed: 20 },
      balance: 440,
    };
    expect(customerProfile(user, r, 0)).toMatchObject({
      group: 0,
      monthly: 999,
      free: 3,
      cloudCapacity: 10,
      maxCloudGift: 6,
      credits: 670,
    });
    r.customers['one'].capacity = 4;
    expect(customerProfile(user, r, 0)).toMatchObject({
      cloudCapacity: 4,
      maxCloudGift: 0,
    });
    r.customers['one'].paid = false;
    r.customers['one'].status = 'canceled';
    expect(customerProfile(user, r, 0).group).toBe(3);
  });
});
