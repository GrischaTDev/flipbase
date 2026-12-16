import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../core/services/auth.service';
import {
  AccountCreditPurchaseService,
  type CreditPurchaseStatus,
} from '../account-credit-purchase.service';
import { AccountSubscriptionService } from '../account-subscription.service';
import { AccountCreditPurchasesComponent } from './account-credit-purchases.component';

const subscription = {
  paid: true,
  planKey: 'standard',
  monthlyCredits: 500,
  paidUntil: '2027-01-11T08:00:00Z',
};
const balance: CreditPurchaseStatus = {
  packs: [
    { credits: 500, cents: 990, available: true },
    { credits: 1200, cents: 1990, available: true },
    { credits: 3000, cents: 3990, available: true },
  ],
  purchaseBlockedReason: null,
  planLimit: 500,
  planAvailable: 360,
  personalLimit: 0,
  personalAvailable: 0,
  purchasedAvailable: 1200,
  receiptCredits: null,
};

let restore: () => void;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: AccountCreditPurchasesComponent,
      path: 'src/app/features/subscriptions/components/account-credit-purchases.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
});

describe('KI-Guthaben und Credit-Angebote', () => {
  const auth = { currentUser: signal<{ id: string } | null>({ id: 'owner-a' }) };
  const billing = { subscription: signal<typeof subscription | null>(subscription) };
  const purchases = {
    status: vi.fn().mockResolvedValue(balance),
    checkout: vi.fn(),
  };
  let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  beforeEach(() => {
    vi.clearAllMocks();
    auth.currentUser.set({ id: 'owner-a' });
    billing.subscription.set({ ...subscription });
    purchases.status.mockReset().mockResolvedValue(balance);
    purchases.checkout.mockReset();
    queryParams = new BehaviorSubject(convertToParamMap({}));
    TestBed.configureTestingModule({
      imports: [AccountCreditPurchasesComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: AccountSubscriptionService, useValue: billing },
        { provide: AccountCreditPurchaseService, useValue: purchases },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: queryParams,
            snapshot: { queryParamMap: queryParams.value },
          },
        },
      ],
    });
  });

  async function create(showOffers = false) {
    const fixture = TestBed.createComponent(AccountCreditPurchasesComponent);
    fixture.componentRef.setInput('showOffers', showOffers);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('behält das Guthaben beim Nachladen eines inhaltlich identischen Abos', async () => {
    const fixture = await create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('360 von 500 übrig');
    expect(purchases.status).toHaveBeenCalledOnce();

    billing.subscription.set({ ...subscription });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host.textContent).toContain('360 von 500 übrig');
    expect(purchases.status).toHaveBeenCalledOnce();
  });

  it('startet beim ersten Eintreffen der Abo-Daten keinen zweiten Guthabenabruf', async () => {
    billing.subscription.set(null);
    const fixture = await create();
    billing.subscription.set({ ...subscription });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(purchases.status).toHaveBeenCalledOnce();
  });

  it('aktualisiert eine neue Abo-Periode ohne das vorhandene Guthaben beim Nachladen zu leeren', async () => {
    const fixture = await create();
    const host = fixture.nativeElement as HTMLElement;
    let finish!: (data: CreditPurchaseStatus) => void;
    purchases.status.mockImplementationOnce(
      () =>
        new Promise<CreditPurchaseStatus>((resolve) => {
          finish = resolve;
        }),
    );

    billing.subscription.set({ ...subscription, paidUntil: '2027-02-11T08:00:00Z' });
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    expect(purchases.status).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('360 von 500 übrig');

    finish({ ...balance, planAvailable: 500 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.textContent).toContain('500 von 500 übrig');
  });

  it('zeigt in den Einstellungen nur die Guthabenübersicht ohne Kaufzugang', async () => {
    purchases.status.mockResolvedValue({
      ...balance,
      packs: [],
      purchaseBlockedReason: 'unavailable',
    });
    const fixture = await create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('360 von 500 übrig');
    expect(host.querySelector('a[href="/plans/credits"]')).toBeNull();
    expect(host.querySelector('[aria-label="Credit-Pakete"]')).toBeNull();
  });

  it('zeigt Admins die Pakete und nennt die gesperrte Livezahlung ausdrücklich', async () => {
    purchases.status.mockResolvedValue({
      ...balance,
      purchaseBlockedReason: 'admin_live',
      packs: balance.packs.map((pack) => ({ ...pack, available: false })),
    });
    const fixture = await create(true);
    const host = fixture.nativeElement as HTMLElement;
    const offers = host.querySelector('[aria-label="Credit-Pakete"]')!;

    expect(offers.querySelectorAll('article')).toHaveLength(3);
    expect(offers.textContent).toContain(
      'Für Administratorkonten sind Käufe im Livebetrieb deaktiviert.',
    );
    expect(
      Array.from(offers.querySelectorAll<HTMLButtonElement>('article button')).every(
        (button) => button.disabled,
      ),
    ).toBe(true);
    expect(purchases.checkout).not.toHaveBeenCalled();
  });

  it('öffnet nur ein verfügbares Paket und übergibt die gewählte Creditmenge an die Kasse', async () => {
    purchases.status.mockResolvedValue({
      ...balance,
      packs: balance.packs.map((pack) => ({ ...pack, available: pack.credits === 1200 })),
    });
    purchases.checkout.mockRejectedValue(new Error('checkout unavailable'));
    const fixture = await create(true);
    const host = fixture.nativeElement as HTMLElement;
    const buttons = host.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Credit-Pakete"] article button',
    );

    expect(buttons[0].disabled).toBe(true);
    expect(buttons[1].disabled).toBe(false);
    buttons[1].click();
    fixture.detectChanges();
    await fixture.whenStable();
    const dialog = host.querySelector('[role="dialog"]')!;
    const choices = dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(choices[0].disabled).toBe(true);
    expect(choices[1].checked).toBe(true);
    expect(choices[2].disabled).toBe(true);
    expect(dialog.querySelectorAll('[role="checkbox"]')).toHaveLength(1);
    dialog.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click();
    fixture.detectChanges();
    Array.from(dialog.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Zur Kasse')!
      .click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(purchases.checkout).toHaveBeenCalledExactlyOnceWith(
      1200,
      expect.stringMatching(/^[a-f0-9-]{36}$/),
      { termsAccepted: true, immediateStart: false, legalVersion: '2026-12-12' },
    );
    expect(dialog.textContent).toContain('Die Kasse ist gerade nicht erreichbar.');
  });

  it('entfernt Guthaben und offene Kaufdialoge sofort beim Wechsel des Kontos', async () => {
    const fixture = await create(true);
    const host = fixture.nativeElement as HTMLElement;
    host.querySelector<HTMLButtonElement>('[aria-label="Credit-Pakete"] article button')!.click();
    fixture.detectChanges();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    let finish!: (data: CreditPurchaseStatus) => void;
    purchases.status.mockImplementationOnce(
      () =>
        new Promise<CreditPurchaseStatus>((resolve) => {
          finish = resolve;
        }),
    );

    auth.currentUser.set({ id: 'owner-b' });
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).not.toContain('360 von 500 übrig');
    expect(host.textContent).not.toContain('1.200 übrig');

    finish({ ...balance, planAvailable: 20, purchasedAvailable: 0 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.textContent).toContain('20 von 500 übrig');
    expect(purchases.checkout).not.toHaveBeenCalled();
  });

  it('liest nach einer anderen Checkout-Rückkehr die neue Sitzung statt der alten Gutschrift', async () => {
    queryParams.next(convertToParamMap({ credit_checkout: 'cs_test_first' }));
    purchases.status.mockResolvedValueOnce({ ...balance, receiptCredits: 500 });
    const fixture = await create(true);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('500 KI-Credits gutgeschrieben.');

    queryParams.next(convertToParamMap({ credit_checkout: 'cs_test_second' }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(purchases.status).toHaveBeenLastCalledWith('cs_test_second', expect.any(AbortSignal));
    expect(host.textContent).toContain('Zahlungsbestätigung steht aus.');
    expect(host.textContent).not.toContain('500 KI-Credits gutgeschrieben.');

    queryParams.next(convertToParamMap({}));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.textContent).not.toContain('Zahlungsbestätigung steht aus.');
  });

  it('bietet nach einem Ladefehler einen erneuten Abruf an', async () => {
    purchases.status.mockRejectedValueOnce(new Error('network unavailable'));
    const fixture = await create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('Das KI-Guthaben konnte nicht geladen werden.');
    Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Aktualisieren')!
      .click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host.textContent).toContain('360 von 500 übrig');
    expect(host.textContent).not.toContain('Das KI-Guthaben konnte nicht geladen werden.');
  });
});
