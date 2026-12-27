import { parseVintedListingPhotoOptions } from '../../photos/models/vinted-listing-photo-options';
import { expect, it } from 'vitest';
import { vintedSaleItemIds } from './vinted-listing-source';
import { parseMarketplacePage } from '../../../shared/models/marketplace-response';

it('trennt Artikel eines Verkaufs von seiner Transaktionskennung und verwirft ungültige Kennungen', () => {
  const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
  const entry = (values: Record<string, unknown>) =>
    parseMarketplacePage(
      {
        items: [{ ...scope, id: 'sale-a', externalId: '999', ...values }],
        total: 1,
        nextCursor: null,
      },
      scope,
    ).items[0];
  expect(vintedSaleItemIds(entry({ itemIds: ['123', '456', '123', 'ungültig'] }))).toEqual([
    '123',
    '456',
  ]);
  expect(vintedSaleItemIds(entry({ itemId: '123' }))).toEqual(['123']);
  expect(vintedSaleItemIds(entry({}))).toEqual([]);
});

it('bindet den Ausgabeausschnitt an ein vorhandenes Original und bewahrt normalisierte Koordinaten', () => {
  const crop = { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 90 };
  expect(parseVintedListingPhotoOptions({ resize: 1600, crops: { '7': crop } }, ['7'])).toEqual({
    resize: 1600,
    crops: { '7': crop },
  });
  for (const options of [
    { resize: 42, crops: {} },
    { resize: null, crops: { '8': crop } },
    { resize: null, crops: { '7': { ...crop, width: 2 } } },
  ])
    expect(() => parseVintedListingPhotoOptions(options, ['7'])).toThrow();
});
