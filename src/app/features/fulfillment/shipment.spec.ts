import { describe, it, expect } from 'vitest';
import { deadlineTime, vintedShipment, defaultOptions } from './shipment';
import type { VintedShippingLabel } from '../marketplaces/models/vinted-shipping-label';
const account = {
  id: 'a',
  workspace_id: 'w',
  display_name: 'Studio',
  execution_mode: 'cloud',
  external_account_id: '4',
  status: 'connected',
  account_banned: false,
  options: defaultOptions,
};
const row = {
  id: 1,
  workspace_id: 'w',
  connection_id: 'a',
  seller_id: '4',
  sale_id: 'sale',
  sale_state: 'sold',
  observed_at: '2026-12-30T12:00:00Z',
  shipment_status: null,
  label_pending: false,
  issue: null,
};
const sale = {
  external_id: '1',
  sort_at: row.observed_at,
  body: { title: 'Schal', saleState: 'sold', shippingLabelAction: 'order', shipmentId: '33' },
};
const label: VintedShippingLabel = {
  id: '1',
  connectionId: 'a',
  workspaceId: 'w',
  transactionId: '1',
  shipmentId: '33',
  storagePath: 'file',
  title: 'Schal',
  mimeType: 'application/pdf',
  labelType: 'printable',
  carrierName: 'DHL',
  conversationId: null,
  requestedByFlipbase: false,
  fetchedAt: row.observed_at,
};
describe('Versand', () => {
  it('berechnet Jahreswechsel und lässt unbekannte Fristen offen', () => {
    expect(deadlineTime('2 Jan. 10:00', row.observed_at)).toBe(new Date(2027, 0, 2, 10).getTime());
    expect(deadlineTime('unbekannt', row.observed_at)).toBeNull();
  });
  it('akzeptiert nur den Schein der passenden Sendung', () => {
    expect(vintedShipment(row, sale, account, label).status).toBe('Versandbereit');
    for (const change of [
      { connectionId: 'b' },
      { workspaceId: 'x' },
      { transactionId: '2' },
      { shipmentId: '34' },
    ]) {
      const item = vintedShipment(row, sale, account, { ...label, ...change });
      expect(item.label).toBeUndefined();
      expect(item.action).toBe('order');
    }
  });
  it('unterdrückt Aktionen bei Storno, ungeklärten Aufträgen oder pausierter veralteter Anzeige', () => {
    const cancelled = vintedShipment({ ...row, sale_state: 'cancelled' }, sale, account, label);
    expect(cancelled.label).toBeUndefined();
    expect(cancelled.status).toBe('Storniert');
    expect(
      vintedShipment({ ...row, issue: 'outcome_unknown' }, sale, account).action,
    ).toBeUndefined();
    expect(
      vintedShipment(row, { ...sale, body: { ...sale.body, saleState: 'shipped' } }, account)
        .action,
    ).toBeUndefined();
  });
  it('trennt „zugestellt“ vom Abschluss der Transaktion', () => {
    expect(
      vintedShipment(
        { ...row, sale_state: 'shipped', shipment_status: 'Zugestellt' },
        sale,
        account,
      ).stage,
    ).toBe('delivered');
    expect(
      vintedShipment(
        { ...row, sale_state: 'completed', shipment_status: 'Zugestellt' },
        sale,
        account,
      ).stage,
    ).toBe('completed');
  });
});
