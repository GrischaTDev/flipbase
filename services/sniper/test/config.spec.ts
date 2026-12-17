import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const validEnv = {
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
};

describe('loadConfig', () => {
  it('keeps browser control private and the profile separate by default', () => {
    const config = loadConfig(validEnv);
    expect(config.browserHost).toBe('127.0.0.1');
    expect(config.browserPort).toBe(8081);
    expect(config.browserProfileDir).toBe('/var/lib/flipbase-sniper/browser');
    expect(config.browserCdpPort).toBe(9228);
    expect(() => loadConfig({ ...validEnv, SNIPER_BROWSER_HOST: '0.0.0.0' })).toThrow();
  });
  it('loads configurable request spacing and timeout', () => {
    const config = loadConfig({
      ...validEnv,
      SNIPER_REQUEST_MIN_INTERVAL_MS: '15000',
      SNIPER_REQUEST_TIMEOUT_MS: '30000',
    });
    expect(config.requestMinIntervalMs).toBe(15_000);
    expect(config.requestTimeoutMs).toBe(30_000);
  });
  it.each(['SNIPER_REQUEST_MIN_INTERVAL_MS', 'SNIPER_REQUEST_TIMEOUT_MS'])(
    'rejects unsafe %s',
    (key) => {
      expect(() => loadConfig({ ...validEnv, [key]: '0' })).toThrow();
    },
  );
  it('applies documented defaults', () => {
    const config = loadConfig(validEnv);

    expect(config.vintedBaseUrl).toBe('https://www.vinted.de');
    expect(config.requestsPerMinute).toBe(24);
    expect(config.tickIntervalMs).toBe(1000);
    expect(config.requestMinIntervalMs).toBe(2500);
    expect(config.browserMaxRequestsPerTab).toBe(40);
    expect(config.browserConcurrency).toBe(2);
    expect(config.maxRequestsPerCycle).toBe(4);
    expect(config.categoryMaxAgeMs).toBe(86_400_000);
    expect(config.freshCatalogRequests).toBe(true);
  });

  it('limits the deployed 40-start budget by the actual spacing and respects lower budgets', () => {
    expect(loadConfig({ ...validEnv, SNIPER_REQUESTS_PER_MINUTE: '40' }).requestsPerMinute).toBe(
      24,
    );
    expect(loadConfig({ ...validEnv, SNIPER_REQUESTS_PER_MINUTE: '12' }).requestsPerMinute).toBe(
      12,
    );
  });

  it('loads configurable tab reuse, concurrency and cycle batch limits', () => {
    const config = loadConfig({
      ...validEnv,
      SNIPER_BROWSER_MAX_REQUESTS_PER_TAB: '200',
      SNIPER_BROWSER_CONCURRENCY: '3',
      SNIPER_MAX_REQUESTS_PER_CYCLE: '6',
    });
    expect(config.browserMaxRequestsPerTab).toBe(200);
    expect(config.browserConcurrency).toBe(3);
    expect(config.maxRequestsPerCycle).toBe(6);
    expect(() => loadConfig({ ...validEnv, SNIPER_BROWSER_MAX_REQUESTS_PER_TAB: '4' })).toThrow();
    expect(() => loadConfig({ ...validEnv, SNIPER_BROWSER_CONCURRENCY: '0' })).toThrow();
    expect(() => loadConfig({ ...validEnv, SNIPER_BROWSER_CONCURRENCY: '5' })).toThrow();
    expect(() => loadConfig({ ...validEnv, SNIPER_MAX_REQUESTS_PER_CYCLE: '0' })).toThrow();
  });

  it('switches fresh catalog requests off only on an explicit false', () => {
    expect(
      loadConfig({ ...validEnv, SNIPER_FRESH_CATALOG_REQUESTS: 'false' }).freshCatalogRequests,
    ).toBe(false);
    expect(() => loadConfig({ ...validEnv, SNIPER_FRESH_CATALOG_REQUESTS: 'nein' })).toThrow();
  });

  it('rejects a missing service role key', () => {
    expect(() => loadConfig({ SUPABASE_URL: 'http://127.0.0.1:54321' })).toThrow();
  });

  it('rejects a request budget below one per minute', () => {
    expect(() => loadConfig({ ...validEnv, SNIPER_REQUESTS_PER_MINUTE: '0' })).toThrow();
  });

  it('rejects a category age below one minute', () => {
    expect(() => loadConfig({ ...validEnv, SNIPER_CATEGORY_MAX_AGE_MS: '59000' })).toThrow();
  });
});
