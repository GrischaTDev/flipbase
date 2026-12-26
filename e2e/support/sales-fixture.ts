import type { Page } from '@playwright/test';
import type { Sale } from '../../src/app/core/models/flipbase.models';
import { salesPage } from '../../src/test-support/sales-page.fixture';
import { listTableResponse } from './list-table-response';

interface SalesPageRequest {
  readonly p_search?: string;
  readonly p_platform?: string;
  readonly p_platform_group?: readonly string[];
  readonly p_from?: string;
  readonly p_to?: string;
}

/** Beantwortet Verkaufstabelle und Verkaufsliste mit denselben Verkäufen. */
export async function mockSales(page: Page, sales: readonly Sale[]): Promise<void> {
  await page.route('**/rest/v1/sales?**', (route) => route.fulfill(listTableResponse(sales)));
  await page.route('**/rest/v1/rpc/read_sales_page', (route) => {
    const request = route.request().postDataJSON() as SalesPageRequest;
    const matching = sales.filter(
      (sale) =>
        (!request.p_platform || sale.platform === request.p_platform) &&
        (!request.p_platform_group || request.p_platform_group.includes(sale.platform)) &&
        (!request.p_from || sale.sale_date >= request.p_from) &&
        (!request.p_to || sale.sale_date <= request.p_to),
    );
    return route.fulfill({ json: salesPage(matching, request.p_search) });
  });
}
