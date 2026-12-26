import type { Page } from '@playwright/test';
import type { Purchase } from '../../src/app/core/models/flipbase.models';
import {
  purchasesPage,
  type PurchasesPageRequest,
} from '../../src/test-support/purchases-page.fixture';
import { listTableResponse } from './list-table-response';

/** Beantwortet Einkaufstabelle, Einzelabruf und Einkaufsliste mit denselben Einkäufen. */
export async function mockPurchases(page: Page, readPurchases: () => unknown[]): Promise<void> {
  const purchases = () => readPurchases() as Purchase[];
  await page.route('**/rest/v1/purchases?**', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id')?.replace(/^eq\./, '');
    return route.fulfill(
      id
        ? { json: purchases().find((purchase) => purchase.id === id) ?? null }
        : listTableResponse(purchases()),
    );
  });
  await page.route('**/rest/v1/rpc/read_purchases_page', (route) =>
    route.fulfill({
      json: purchasesPage(purchases(), route.request().postDataJSON() as PurchasesPageRequest),
    }),
  );
}
