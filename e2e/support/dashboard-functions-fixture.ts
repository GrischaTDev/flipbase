import type { Page } from '@playwright/test';

/**
 * Beantwortet die Server-Funktionen, die die Übersicht beim Öffnen abfragt.
 * Ohne Ersatzantwort lehnt die Testumgebung sie mit 403 ab: Kleinanzeigen wegen
 * des fehlenden Pakets im Testkonto, Push wegen der Testadresse.
 */
export async function mockDashboardFunctions(page: Page): Promise<void> {
  await page.route('**/functions/v1/kleinanzeigen-account', (route) =>
    route.fulfill({
      json: {
        workspaceId: (route.request().postDataJSON() as { workspaceId: string }).workspaceId,
        canManage: true,
        accounts: [],
      },
    }),
  );
  await page.route('**/functions/v1/push-settings', (route) =>
    route.fulfill({
      json: {
        enabled: false,
        publicKey: '',
        keyId: '',
        binding: null,
        preferences: [],
        allowedCategories: [],
      },
    }),
  );
}
