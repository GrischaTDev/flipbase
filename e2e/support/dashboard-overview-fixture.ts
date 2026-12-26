import type { Page } from '@playwright/test';
import {
  type DashboardOverviewRequest,
  dashboardOverviewArguments,
} from '../../src/app/features/dashboard/models/dashboard-overview-data';
import {
  type DashboardRecords,
  dashboardOverviewFromRecords,
} from '../../src/app/features/dashboard/testing/dashboard-overview-from-records';

export type OverviewArguments = ReturnType<typeof dashboardOverviewArguments>;

/** Dieselbe Antwort, die die Datenbank für diese Datensätze gäbe. */
export function answerDashboardOverview(args: OverviewArguments, records: DashboardRecords) {
  const request = (['today', 'last_7_days', 'month', 'year'] as const)
    .map((range): DashboardOverviewRequest => ({
      range,
      platform: args.p_platform ?? 'all',
      today: new Date(`${args.p_to}T00:00:00`),
    }))
    .find((candidate) => {
      const expected = dashboardOverviewArguments(args.p_workspace_id, candidate);
      return (
        expected.p_from === args.p_from &&
        expected.p_previous_from === args.p_previous_from &&
        expected.p_monthly === args.p_monthly
      );
    });
  if (!request) throw new Error(`Unbekannter Zeitraum: ${JSON.stringify(args)}`);
  return dashboardOverviewFromRecords(request, records);
}

export async function mockDashboardOverview(page: Page, records: DashboardRecords): Promise<void> {
  await page.route('**/rest/v1/rpc/read_dashboard_overview', (route) =>
    route.fulfill({ json: answerDashboardOverview(route.request().postDataJSON(), records) }),
  );
}
