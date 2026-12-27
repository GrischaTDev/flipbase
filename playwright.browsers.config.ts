import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

// Breite Regression in allen drei Browsern; startet nur von Hand über „Optional quality checks“.
export default defineConfig({
  ...baseConfig,
  grep: /@pr-smoke\b|@core-smoke\b|@pwa-layout\b/,
  forbidOnly: true,
  retries: 1,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
