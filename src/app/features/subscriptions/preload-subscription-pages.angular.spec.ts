import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, convertToParamMap } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { LastKnownValuesService } from '../../core/services/last-known-values.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { AccountCreditStatusStore } from './account-credit-status.store';
import { AccountSubscriptionService } from './account-subscription.service';
import { preloadSubscriptionSettings } from './preload-subscription-pages';

const account = { canBook: true, capacity: 5, paid: true, planKey: 'pro' };
const credits = {
  packs: [{ credits: 500, cents: 990 }],
  planLimit: 500,
  planAvailable: 360,
  personalLimit: 0,
  personalAvailable: 0,
  purchasedAvailable: 0,
  receiptCredits: null,
};

describe('Vorbereitung der Abo- und Guthabenseiten', () => {
  const currentUser = signal<{ id: string } | null>({ id: 'owner-a' });
  const invoke = vi.fn();
  const query = signal<Record<string, string>>({});
  const actions = () => invoke.mock.calls.map(([, { body }]) => body);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    currentUser.set({ id: 'owner-a' });
    query.set({});
    invoke
      .mockReset()
      .mockImplementation(async (_name: string, { body }: { body: { action: string } }) => ({
        data: body.action === 'account_status' ? account : credits,
        error: null,
      }));
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser } },
        { provide: SupabaseService, useValue: { client: { functions: { invoke } } } },
        {
          provide: LastKnownValuesService,
          useValue: { readFromDevice: () => null, storeOnDevice: vi.fn() },
        },
        {
          provide: Router,
          useValue: {
            currentNavigation: () => ({ finalUrl: { queryParamMap: convertToParamMap(query()) } }),
          },
        },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  async function prepare() {
    const prepared = preloadSubscriptionSettings(TestBed.inject(Injector));
    TestBed.tick();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(TestBed.inject(AccountSubscriptionService).state.isLoading()).toBe(false);
      expect(TestBed.inject(AccountCreditStatusStore).status.isLoading()).toBe(false);
    });
    TestBed.tick();
    await prepared;
  }

  it('liest nur den Stand und lässt ihn die geöffnete Seite nicht noch einmal lesen', async () => {
    await prepare();
    expect(actions()).toEqual([
      { action: 'account_status' },
      { action: 'credit_status', sessionId: null },
    ]);

    const billing = TestBed.inject(AccountSubscriptionService);
    const store = TestBed.inject(AccountCreditStatusStore);
    billing.refreshOnOpen();
    store.refreshOnOpen();
    expect(billing.state.isLoading()).toBe(false);
    expect(store.status.isLoading()).toBe(false);

    vi.setSystemTime(Date.now() + 10_001);
    billing.refreshOnOpen();
    store.refreshOnOpen();
    expect(billing.state.isLoading()).toBe(true);
    expect(billing.subscription()?.planKey).toBe('pro');
    expect(store.status.isLoading()).toBe(true);
    expect(store.status.value()?.planAvailable).toBe(360);
  });

  it('liest nach der Rückkehr aus der Kasse gleich den Stand dieses Kaufs', async () => {
    query.set({ credit_checkout: 'cs_test_abc' });
    await prepare();
    expect(actions()).toContainEqual({ action: 'credit_status', sessionId: 'cs_test_abc' });
    expect(actions()).toHaveLength(2);
  });

  it('endet auch nach einem Fehler und versucht es beim Öffnen erneut', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('offline') });
    await prepare();
    const billing = TestBed.inject(AccountSubscriptionService);
    expect(billing.state.error()).toBeTruthy();
    billing.refreshOnOpen();
    expect(billing.state.isLoading()).toBe(true);
  });

  it('zeigt nach einem Kontowechsel keinen Stand des vorigen Kontos', async () => {
    await prepare();
    currentUser.set({ id: 'owner-b' });
    expect(TestBed.inject(AccountSubscriptionService).subscription()).toBeNull();
    expect(TestBed.inject(AccountCreditStatusStore).status.hasValue()).toBe(false);
  });
});
