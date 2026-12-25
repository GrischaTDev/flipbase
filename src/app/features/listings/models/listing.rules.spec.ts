import { describe, expect, it } from 'vitest';
import type { InventoryItem } from '../../../core/models/flipbase.models';
import { LISTING_LIMITS, canPrepareListing, listingStatusLabel } from './listing.rules';

const item = (
  status: InventoryItem['status'],
  archivedAt: string | null = null,
): InventoryItem => ({
  id: '11111111-1111-4111-8111-111111111111',
  workspace_id: '22222222-2222-4222-8222-222222222222',
  title: 'Bosch Akkuschrauber',
  condition: 'very_good',
  status,
  allocated_purchase_cost: 20,
  archived_at: archivedAt,
});

describe('listing rules', () => {
  it.each(['received', 'needs_review', 'researched', 'ready', 'listed', 'returned'] as const)(
    'allows %s inventory items',
    (status) => expect(canPrepareListing(item(status))).toEqual({ allowed: true }),
  );

  it.each(['reserved', 'sold', 'defective', 'archived'] as const)(
    'rejects %s inventory items with a user-facing reason',
    (status) => expect(canPrepareListing(item(status))).toMatchObject({ allowed: false }),
  );

  it('rejects archived metadata independently of the status', () => {
    expect(canPrepareListing(item('ready', '2026-09-20T00:00:00Z'))).toMatchObject({
      allowed: false,
    });
  });

  it('allows catalog products with available quantity', () => {
    expect(
      canPrepareListing({
        targetKind: 'catalog_product',
        availableQuantity: 5,
      }),
    ).toEqual({ allowed: true });
  });

  it('rejects archived catalog products despite available quantity', () => {
    expect(
      canPrepareListing({
        targetKind: 'catalog_product',
        availableQuantity: 5,
        archivedAt: '2026-09-24T00:00:00Z',
      }),
    ).toEqual({ allowed: false, reason: 'Der Artikel ist archiviert.' });
  });

  it('rejects catalog products with zero or negative available quantity', () => {
    expect(
      canPrepareListing({
        targetKind: 'catalog_product',
        availableQuantity: 0,
      }),
    ).toEqual({
      allowed: false,
      reason: 'Kein verfügbarer Bestand für dieses Produkt vorhanden.',
    });
  });

  it('uses the agreed German status labels', () => {
    expect((['prepared', 'online', 'ended'] as const).map(listingStatusLabel)).toEqual([
      'Vorbereitet',
      'Online',
      'Beendet',
    ]);
  });
});
