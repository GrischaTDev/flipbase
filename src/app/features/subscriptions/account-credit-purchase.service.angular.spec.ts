import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../core/services/supabase.service';
import { AccountCreditPurchaseService } from './account-credit-purchase.service';

const balance = {
  packs: [
    { credits: 500, cents: 990 },
    { credits: 1200, cents: 1990 },
  ],
  planLimit: 500,
  planAvailable: 360,
  personalLimit: 0,
  personalAvailable: 0,
  purchasedAvailable: 1200,
  receiptCredits: null,
};

describe('Verfügbarkeit der KI-Credit-Pakete', () => {
  const invoke = vi.fn();
  let service: AccountCreditPurchaseService;

  beforeEach(() => {
    invoke.mockReset().mockResolvedValue({ data: balance, error: null });
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: { functions: { invoke } } } }],
    });
    service = TestBed.inject(AccountCreditPurchaseService);
  });
  afterEach(() => TestBed.resetTestingModule());

  it('übernimmt bei einer älteren Serverantwort ausschließlich die tatsächlich angebotenen Pakete', async () => {
    const result = await service.status(null, new AbortController().signal);
    expect(result.packs).toEqual(balance.packs.map((pack) => ({ ...pack, available: true })));
    expect(result.purchaseBlockedReason).toBeNull();
  });

  it('behandelt eine leere ältere Antwort als nicht verfügbare Kasse', async () => {
    invoke.mockResolvedValue({ data: { ...balance, packs: [] }, error: null });
    const result = await service.status(null, new AbortController().signal);
    expect(result.packs).toEqual([]);
    expect(result.purchaseBlockedReason).toBe('unavailable');
  });

  it('gibt eine vom Server gesperrte Adminzahlung nicht über die Paketfelder frei', async () => {
    invoke.mockResolvedValue({
      data: {
        ...balance,
        purchaseBlockedReason: 'admin_live',
        packs: balance.packs.map((pack) => ({ ...pack, available: true })),
      },
      error: null,
    });
    const result = await service.status(null, new AbortController().signal);
    expect(result.purchaseBlockedReason).toBe('admin_live');
    expect(result.packs.every((pack) => !pack.available)).toBe(true);
  });

  it('unterscheidet verfügbare und noch nicht konfigurierte Pakete', async () => {
    invoke.mockResolvedValue({
      data: {
        ...balance,
        purchaseBlockedReason: null,
        packs: balance.packs.map((pack) => ({ ...pack, available: pack.credits === 1200 })),
      },
      error: null,
    });
    const result = await service.status(null, new AbortController().signal);
    expect(result.packs.map((pack) => pack.available)).toEqual([false, true]);
    expect(result.purchaseBlockedReason).toBeNull();
  });

  it('zeigt keine beschädigten Paketpreise aus einer unvollständigen Serverantwort an', async () => {
    invoke.mockResolvedValue({
      data: { ...balance, packs: [{ credits: 500, cents: -990 }] },
      error: null,
    });
    await expect(service.status(null, new AbortController().signal)).rejects.toThrow(
      'Das KI-Guthaben konnte nicht geladen werden.',
    );
  });
});
