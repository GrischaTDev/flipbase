import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import {
  AccountSubscriptionService,
  type AccountSubscription,
  type SubscriptionChangeQuote,
} from '../account-subscription.service';
import { plans } from '../models/subscription-plans';
import { SubscriptionBookingComponent } from './subscription-booking.component';

const account: AccountSubscription = {
  paid: false,
  canBook: true,
  eligible: true,
  capacity: 10,
  seats: 0,
  used: 0,
  status: null,
  cancelsAt: null,
  paidUntil: '2027-01-09T12:00:00Z',
  hasCustomer: false,
  planKey: null,
  monthlyCredits: 0,
  includedSeats: 0,
  includedUsed: 0,
  includedFree: 0,
  addonSeats: 0,
  addonUsed: 0,
  availablePlans: ['beta', 'standard', 'pro', 'ultra'],
  availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
  additionalSeatPriceCents: 899,
  pendingChange: null,
  pendingChangeId: null,
  pendingChangeStatus: null,
  legacyPilotBlockedReason: null,
  legacyPilotWorkspaceId: null,
};

const quote: SubscriptionChangeQuote = {
  id: 'server-quote',
  kind: 'upgrade',
  fromPlanKey: 'beta',
  toPlanKey: 'pro',
  periodStart: '2026-12-09T12:00:00Z',
  periodEnd: '2027-01-09T12:00:00Z',
  prorationDate: 1796904000,
  expiresAt: '2099-01-01T00:00:00Z',
  currency: 'eur',
  creditAmountCents: 965,
  chargeAmountCents: 3479,
  amountDueCents: 2014,
  nextAmountCents: 3599,
  adjustmentAmountCents: -500,
  adjustmentLabel: 'Verrechnung mit Geldguthaben',
  creditGrant: 1209,
  creditsAvailableBefore: 190,
  creditsAvailableAfter: 1399,
  includedSeats: 3,
  includedUsed: 1,
  includedFree: 2,
  addonSeats: 2,
  addonUsed: 1,
  canConfirm: true,
  lines: [],
  effectiveAt: '2026-12-10T12:00:00Z',
};

let restore: () => void;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: SubscriptionBookingComponent,
      path: 'src/app/features/subscriptions/components/subscription-booking.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('Kontoweite Paketbuchung', () => {
  const billing = {
    subscription: signal<AccountSubscription>(account),
    pending: signal(false),
    message: signal(''),
    state: { error: signal(undefined), isLoading: signal(false), reload: vi.fn() },
    open: vi.fn().mockResolvedValue(undefined),
    previewChange: vi.fn().mockResolvedValue(quote),
    confirmChange: vi.fn().mockResolvedValue({ status: 'pending_payment' }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    billing.subscription.set({ ...account });
    billing.pending.set(false);
    billing.message.set('');
    TestBed.configureTestingModule({
      imports: [SubscriptionBookingComponent],
      providers: [{ provide: AccountSubscriptionService, useValue: billing }],
    });
  });

  async function create(seats: number) {
    const fixture = TestBed.createComponent(SubscriptionBookingComponent);
    fixture.componentRef.setInput('plan', plans[2]);
    fixture.componentRef.setInput('seats', seats);
    fixture.componentRef.setInput('identity', 'konto@example.test');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('bucht Pro mit separat berechneten Zusatzplätzen und sperrt nicht konfigurierte Zusatzkäufe', async () => {
    const fixture = await create(5);
    const component = fixture.componentInstance;
    const content = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(content()).toContain('53,97');
    expect(component.canCheckout()).toBe(false);
    await component.checkout();
    expect(billing.open).not.toHaveBeenCalled();
    const checkboxes = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      '[role="checkbox"]',
    );
    expect(checkboxes).toHaveLength(1);
    const start = checkboxes[0];
    start.click();
    fixture.detectChanges();
    expect(start.getAttribute('aria-checked')).toBe('true');
    expect(component.canCheckout()).toBe(true);
    component.extras.set(1);
    fixture.detectChanges();
    expect(start.getAttribute('aria-checked')).toBe('false');
    expect(component.canCheckout()).toBe(false);
    component.extras.set(2);
    fixture.detectChanges();
    expect(start.getAttribute('aria-checked')).toBe('false');
    start.click();
    expect(component.canCheckout()).toBe(true);
    await component.checkout();
    expect(billing.open).toHaveBeenCalledWith('account_checkout', 'pro', 2, {
      termsNotice: 'subscription-checkout-v1',
      immediateStart: true,
      legalVersion: '2026-12-12',
    });
    expect(billing.previewChange).not.toHaveBeenCalled();

    billing.subscription.set({ ...account, availableAddonPlans: ['beta'] });
    fixture.detectChanges();
    expect(component.canCheckout()).toBe(false);
    await component.checkout();
    expect(billing.open).toHaveBeenCalledTimes(1);
    expect(content()).toContain('Weitere Cloud-Konten sind gerade nicht verfügbar.');
  });

  it('übernimmt den Empfehlungscode und erneuert die Zustimmung nach einer Änderung', async () => {
    sessionStorage.setItem('flipbase-referral', 'START10');
    try {
      const fixture = await create(4);
      const component = fixture.componentInstance;
      expect(component.discount()).toBe('START10');
      component.startRequested.set(true);
      expect(component.canCheckout()).toBe(true);
      component.discount.set('sarah20');
      fixture.detectChanges();
      expect(component.canCheckout()).toBe(false);
      expect(fixture.nativeElement.textContent).toContain('Monatspreis vor Rabatt');
      component.startRequested.set(true);
      await component.checkout();
      expect(billing.open).toHaveBeenCalledWith(
        'account_checkout',
        'pro',
        1,
        {
          termsNotice: 'subscription-checkout-v1',
          immediateStart: true,
          legalVersion: '2026-12-12',
        },
        'SARAH20',
      );
    } finally {
      sessionStorage.removeItem('flipbase-referral');
    }
  });

  it('kennzeichnet auch ein Upgrade ohne Sofortzahlung als kostenpflichtig und nennt die Folgerate', async () => {
    billing.subscription.set({ ...account, paid: true, canBook: false, planKey: 'beta' });
    billing.previewChange.mockResolvedValueOnce({
      ...quote,
      amountDueCents: 0,
      nextTotalCents: 5597,
    });
    const fixture = await create(3);
    const footer = (fixture.nativeElement as HTMLElement).querySelector('footer')!;
    expect(footer.textContent).toContain('Zahlungspflichtig wechseln');
    expect(footer.textContent).toMatch(/09\.01\.2027 monatlich 55,97\s*€/u);
    expect(footer.textContent).toContain('hinterlegte Zahlungsmittel');
    expect(footer.textContent).not.toContain('bezahlen und wechseln');
  });

  it('startet mit gesetzten Pflichtinputs und bestätigt ausschließlich die angezeigte Servervorschau', async () => {
    billing.subscription.set({
      ...account,
      paid: true,
      canBook: false,
      planKey: 'beta',
      seats: 3,
      used: 2,
      includedSeats: 1,
      includedUsed: 1,
      addonSeats: 2,
      addonUsed: 1,
    });
    const fixture = await create(3);
    const content = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(billing.previewChange).toHaveBeenCalledExactlyOnceWith('pro', expect.any(AbortSignal));
    expect(content).toContain('9,65');
    expect(content).toContain('34,79');
    expect(content).toContain('Verrechnung mit Geldguthaben');
    expect(content).toContain('-5,00');
    expect(content).toContain('20,14');
    expect(content).toContain('1.399');
    expect(content).toMatch(/1 von 3 belegt\s*·\s*2 frei/u);
    expect(content).toContain('1 von 2 belegt');
    expect(fixture.componentInstance.canCheckout()).toBe(false);
    (fixture.nativeElement as HTMLElement)
      .querySelectorAll<HTMLButtonElement>('[role="checkbox"]')
      .forEach((checkbox) => checkbox.click());
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    await fixture.componentInstance.checkout();

    expect(billing.confirmChange).toHaveBeenCalledExactlyOnceWith('server-quote', {
      termsAccepted: true,
      immediateStart: true,
      legalVersion: '2026-12-12',
    });
    expect(billing.open).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledOnce();
  });
});
