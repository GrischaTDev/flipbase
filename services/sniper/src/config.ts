import { z } from 'zod';

const EnvSchema = z.object({
  SUPABASE_URL: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_ANON_KEY: z.string().default(''),
  SNIPER_BROWSER_HOST: z
    .string()
    .refine(
      (host) => host === '127.0.0.1' || host === '172.18.0.1',
      'Browser control must use a private address',
    )
    .default('127.0.0.1'),
  SNIPER_BROWSER_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  SNIPER_BROWSER_CDP_PORT: z.coerce.number().int().min(1).max(65535).default(9228),
  SNIPER_BROWSER_PROFILE_DIR: z.string().min(1).default('/var/lib/flipbase-sniper/browser'),
  VINTED_BASE_URL: z.string().min(1).default('https://www.vinted.de'),
  SNIPER_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).default(24),
  SNIPER_TICK_INTERVAL_MS: z.coerce.number().int().min(1000).default(1000),
  SNIPER_REQUEST_MIN_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(2500),
  SNIPER_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(20_000),
  SNIPER_BROWSER_MAX_REQUESTS_PER_TAB: z.coerce.number().int().min(5).max(1000).default(40),
  SNIPER_BROWSER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
  SNIPER_MAX_REQUESTS_PER_CYCLE: z.coerce.number().int().min(1).max(20).default(4),
  SNIPER_USER_AGENT: z
    .string()
    .min(1)
    .default(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    ),
  SNIPER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  SNIPER_CATEGORY_MAX_AGE_MS: z.coerce.number().int().min(60_000).default(86_400_000),
  // Notschalter ohne Neubau, falls Vinted die wechselnde Preisgrenze ablehnt.
  SNIPER_FRESH_CATALOG_REQUESTS: z.enum(['true', 'false']).default('true'),
  SNIPER_SHARE_PRICE_RANGES: z.enum(['true', 'false']).default('true'),
});

export interface SnipeConfig {
  supabaseAnonKey: string;
  browserHost: string;
  browserPort: number;
  browserCdpPort: number;
  browserProfileDir: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  vintedBaseUrl: string;
  requestsPerMinute: number;
  tickIntervalMs: number;
  requestMinIntervalMs: number;
  requestTimeoutMs: number;
  browserMaxRequestsPerTab: number;
  browserConcurrency: number;
  maxRequestsPerCycle: number;
  userAgent: string;
  healthPort: number;
  categoryMaxAgeMs: number;
  freshCatalogRequests: boolean;
  sharePriceRanges: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv): SnipeConfig {
  const parsed = EnvSchema.parse(env);

  return {
    supabaseAnonKey: parsed.SUPABASE_ANON_KEY,
    browserHost: parsed.SNIPER_BROWSER_HOST,
    browserPort: parsed.SNIPER_BROWSER_PORT,
    browserCdpPort: parsed.SNIPER_BROWSER_CDP_PORT,
    browserProfileDir: parsed.SNIPER_BROWSER_PROFILE_DIR,
    supabaseUrl: parsed.SUPABASE_URL,
    supabaseServiceRoleKey: parsed.SUPABASE_SERVICE_ROLE_KEY,
    vintedBaseUrl: parsed.VINTED_BASE_URL,
    requestsPerMinute: Math.min(
      parsed.SNIPER_REQUESTS_PER_MINUTE,
      Math.ceil(60_000 / parsed.SNIPER_REQUEST_MIN_INTERVAL_MS),
    ),
    tickIntervalMs: parsed.SNIPER_TICK_INTERVAL_MS,
    requestMinIntervalMs: parsed.SNIPER_REQUEST_MIN_INTERVAL_MS,
    requestTimeoutMs: parsed.SNIPER_REQUEST_TIMEOUT_MS,
    browserMaxRequestsPerTab: parsed.SNIPER_BROWSER_MAX_REQUESTS_PER_TAB,
    browserConcurrency: parsed.SNIPER_BROWSER_CONCURRENCY,
    maxRequestsPerCycle: parsed.SNIPER_MAX_REQUESTS_PER_CYCLE,
    userAgent: parsed.SNIPER_USER_AGENT,
    healthPort: parsed.SNIPER_HEALTH_PORT,
    categoryMaxAgeMs: parsed.SNIPER_CATEGORY_MAX_AGE_MS,
    freshCatalogRequests: parsed.SNIPER_FRESH_CATALOG_REQUESTS === 'true',
    sharePriceRanges: parsed.SNIPER_SHARE_PRICE_RANGES === 'true',
  };
}
