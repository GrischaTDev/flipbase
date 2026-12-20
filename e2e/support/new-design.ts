import type { Page } from '@playwright/test';

export async function useNewDesign({ page }: { page: Page }): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('flipbase_new_design', 'true'));
}
