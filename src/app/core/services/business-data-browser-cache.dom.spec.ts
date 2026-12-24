import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { PriceTrackerService } from '../../features/research/services/price-tracker.service';
import { ReturnService } from '../../features/sales/services/return.service';
import { FulfillmentService } from './fulfillment.service';
import { InvoiceService } from './invoice.service';
import { prepareBrowserStorage } from '../utils/browser-storage-initialization';

describe('Geschäftsdaten im Browser-Cache', () => {
  it('übernimmt keine Retouren aus einem globalen Browser-Cache', () => {
    localStorage.setItem(
      'flipbase_saved_returns',
      JSON.stringify([{ id: 'return-a', workspace_id: 'workspace-a' }]),
    );
    prepareBrowserStorage(localStorage);

    const service = runInInjectionContext(
      Injector.create({ providers: [] }),
      () => new ReturnService(),
    );

    expect(service.returns()).toEqual([]);
    expect(localStorage.getItem('flipbase_saved_returns')).toBeNull();
  });

  it('übernimmt keine Preisbeobachtungen aus einem globalen Browser-Cache', () => {
    localStorage.setItem(
      'flipbase_price_radar_items',
      JSON.stringify([{ id: 'track-a', workspace_id: 'workspace-a' }]),
    );
    prepareBrowserStorage(localStorage);

    const service = runInInjectionContext(
      Injector.create({ providers: [] }),
      () => new PriceTrackerService(),
    );

    expect(service.trackedItems()).toEqual([]);
    expect(localStorage.getItem('flipbase_price_radar_items')).toBeNull();
  });

  it('übernimmt keine Versanddaten aus einem globalen Browser-Cache', () => {
    localStorage.setItem(
      'flipbase_shipping_orders',
      JSON.stringify([{ id: 'shipping-a', workspace_id: 'workspace-a' }]),
    );
    localStorage.setItem(
      'flipbase_carrier_config',
      JSON.stringify({ dhlEnabled: true, dhlEkp: 'foreign-account' }),
    );
    prepareBrowserStorage(localStorage);

    const service = runInInjectionContext(
      Injector.create({ providers: [] }),
      () => new FulfillmentService(),
    );

    expect(service.orders()).toEqual([]);
    expect(service.carrierConfig()).toMatchObject({ dhlEnabled: false, dhlEkp: '' });
    expect(localStorage.getItem('flipbase_shipping_orders')).toBeNull();
    expect(localStorage.getItem('flipbase_carrier_config')).toBeNull();
  });

  it('entfernt frühere Rechnungen und E-Mail-Bestätigungen und liest sie nicht mehr ein', () => {
    const invoices = JSON.stringify([{ id: 'invoice-a', invoiceNumber: 'RE-A' }]);
    const emails = JSON.stringify([{ id: 'email-a', to: 'a@example.test' }]);
    localStorage.setItem('flipbase_generated_invoices', invoices);
    localStorage.setItem('flipbase_sent_emails', emails);

    const createService = () =>
      runInInjectionContext(Injector.create({ providers: [] }), () => new InvoiceService());
    const beforeCleanup = createService();
    expect(beforeCleanup.invoices()).toEqual([]);
    expect(beforeCleanup.sentEmails()).toEqual([]);

    prepareBrowserStorage(localStorage);

    expect(localStorage.getItem('flipbase_generated_invoices')).toBeNull();
    expect(localStorage.getItem('flipbase_sent_emails')).toBeNull();
  });
});
