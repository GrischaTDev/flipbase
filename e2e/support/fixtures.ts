import { test as base, expect, type Page } from '@playwright/test';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createUserClient } from './local-supabase';
import { createLocalTestAccount, type LocalTestAccount, sessionStorageState } from './test-account';

export interface TestWorkspace {
  readonly id: string;
  readonly client: SupabaseClient;
}

/** Jeder Fall hat ein eigenes lokales Konto, auch bei Wiederholungen im selben Worker. */
export const test = base.extend<{
  testAccount: LocalTestAccount;
  workspace: TestWorkspace;
  accountSession: Session;
  shopEnabled: boolean;
}>({
  shopEnabled: [true, { option: true }],
  // Playwright verlangt ein Destrukturierungsmuster auch ohne Fixture-Abhängigkeiten.
  // eslint-disable-next-line no-empty-pattern
  testAccount: async ({}, use) => {
    await use(await createLocalTestAccount());
  },
  accountSession: async ({ testAccount }, use) => {
    await use(testAccount.session);
  },
  // Vor dem Context-Aufbau. Bewusst leere/eigene test.use-Zustände bleiben vorrangig.
  storageState: async ({ accountSession }, use) => {
    await use(sessionStorageState(accountSession));
  },
  workspace: [
    async ({ testAccount, shopEnabled }, use) => {
      const { workspaceId, session } = testAccount;
      const client = createUserClient(session.access_token);
      if (shopEnabled) {
        const activation = await client.rpc('set_workspace_shop_enabled', {
          p_workspace_id: workspaceId,
          p_enabled: true,
          p_expected_version: 0,
        });
        if (activation.error)
          throw new Error(`Shop-Testaufbau fehlgeschlagen: ${activation.error.message}`);
      }
      const { error: supplierError } = await client.from('suppliers').insert({
        workspace_id: workspaceId,
        name: 'E2E Verkäufer',
        seller_type: 'private',
        is_active: true,
      });
      if (supplierError) {
        throw new Error(`Test-Verkäufer fehlt: ${supplierError.message}`);
      }
      await use({ id: workspaceId, client });
    },
    { auto: true },
  ],
});

export { expect };

/** Öffnet die App im angemeldeten Testkonto. */
export async function openDashboard(page: Page): Promise<void> {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Übersicht', exact: true })).toBeVisible();
}

export async function selectDefaultPurchaseSeller(page: Page): Promise<void> {
  await page.getByRole('combobox', { name: 'Verkäufer auswählen' }).click();
  await page.getByRole('option', { name: 'E2E Verkäufer', exact: true }).click();
}
