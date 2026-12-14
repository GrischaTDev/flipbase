import type { Page } from '@playwright/test';

// AXE soll die Endfarben nach dem Designwechsel messen. Dauerhafte Effekte laufen weiter.
export async function waitForThemeTransition(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished),
    );
  });
}
