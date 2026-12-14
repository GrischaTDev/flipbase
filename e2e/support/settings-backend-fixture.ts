import type { Page } from '@playwright/test';
import { defaultNumberSeries } from '../../src/app/features/settings/models/numbering.models';
import { mockMarketplace, workspaceId } from './marketplace-account-fixture';

/** Gemeinsamer Mock für Einstellungs- und Tarifseiten ohne lokale Datenbank. */
export async function settingsBackend(page: Page) {
  const userId = '25000000-0000-4000-8000-000000000001';
  await mockMarketplace(
    page,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      origin: process.env['PWA_TEST_BACKEND_ORIGIN'] ?? 'http://127.0.0.1:54351',
      userId,
    },
  );
  await page.route('**/rest/v1/workspace_members**', (route) =>
    route.fulfill({
      json: [
        {
          id: '25000000-0000-4000-8000-000000000051',
          workspace_id: workspaceId,
          user_id: userId,
          role: 'owner',
          created_at: '2026-10-01T12:00:00Z',
          profile: { email: 'marketplace@example.test', full_name: 'Marktplatz-Test' },
        },
      ],
    }),
  );
  await page.route('**/rest/v1/rpc/get_workspace_company_settings', (route) =>
    route.fulfill({
      json: {
        can_edit: true,
        tax_mode: 'diff_25a',
        profile: {
          workspace_id: workspaceId,
          company_name: 'Testladen',
          legal_name: 'Anna Beispiel',
          street: 'Testweg',
          house_number: '1',
          postal_code: '12345',
          city: 'Bonn',
          country_code: 'DE',
          created_at: '2026-10-01T12:00:00Z',
          updated_at: '2026-10-01T12:00:00Z',
        },
      },
    }),
  );
  await page.route('**/rest/v1/rpc/get_team_overview', (route) =>
    route.fulfill({ json: { limit: 3, used: 1, invitations: [] } }),
  );
  await page.route('**/rest/v1/rpc/get_number_settings', (route) =>
    route.fulfill({
      json: {
        can_edit: true,
        timezone: 'Europe/Berlin',
        series: [defaultNumberSeries('purchase'), defaultNumberSeries('sale')],
      },
    }),
  );
  await page.route('**/functions/v1/push-settings', (route) =>
    route.fulfill({
      json: {
        enabled: false,
        publicKey: Buffer.alloc(65, 4).toString('base64url'),
        keyId: 'key1',
        binding: null,
        preferences: [],
        allowedCategories: ['message', 'order', 'favorite', 'connection'],
      },
    }),
  );
}
