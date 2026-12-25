import {
  PROBEABLE_INTERFACE_COUNT,
  findProbeableInterface,
  probeInterfaceTarget,
  scanVintedWebBundles,
  type BundleScanResult,
  type InterfaceProbeResult,
} from './endpoints.ts';

export interface ProviderInterfaceProbeDependencies {
  authenticate(token: string): Promise<{ id: string } | null>;
  isOperator(userId: string, token: string): Promise<boolean>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export const PROBE_LIMIT_PER_MINUTE = 30;
const RATE_WINDOW_MS = 60_000;
const RATE_TRACKED_USERS = 1_000;

const allowedOrigins = new Set([
  'https://app.flipbase.de',
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  'http://localhost',
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowedOrigins.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function respond(data: unknown, status: number, origin: string | null): Response {
  return Response.json(data, { status, headers: corsHeaders(origin) });
}

function createRateLimiter(now: () => number) {
  const windows = new Map<string, { startedAt: number; count: number }>();
  return (userId: string): boolean => {
    const time = now();
    if (windows.size >= RATE_TRACKED_USERS) {
      for (const [key, window] of windows) {
        if (time - window.startedAt >= RATE_WINDOW_MS) windows.delete(key);
      }
    }
    const current = windows.get(userId);
    if (!current || time - current.startedAt >= RATE_WINDOW_MS) {
      windows.set(userId, { startedAt: time, count: 1 });
      return true;
    }
    if (current.count >= PROBE_LIMIT_PER_MINUTE) return false;
    current.count++;
    return true;
  };
}

async function runBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]!);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createProviderInterfaceProbeHandler(
  dependencies: ProviderInterfaceProbeDependencies,
) {
  const now = dependencies.now ?? Date.now;
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const allowProbe = createRateLimiter(now);

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST') return respond({ error: 'method_not_allowed' }, 405, origin);
    if (origin && !allowedOrigins.has(origin)) {
      return respond({ error: 'origin_not_allowed' }, 403, origin);
    }

    const authorization = request.headers.get('authorization') ?? '';
    if (!authorization.startsWith('Bearer ')) {
      return respond({ error: 'unauthorized' }, 401, origin);
    }
    const token = authorization.slice(7);
    let user: { id: string };
    try {
      const authenticated = await dependencies.authenticate(token);
      if (!authenticated) return respond({ error: 'unauthorized' }, 401, origin);
      user = authenticated;
    } catch {
      return respond({ error: 'authorization_unavailable' }, 503, origin);
    }

    try {
      if (!(await dependencies.isOperator(user.id, token))) {
        return respond({ error: 'forbidden' }, 403, origin);
      }
    } catch {
      return respond({ error: 'authorization_unavailable' }, 503, origin);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return respond({ error: 'invalid_body' }, 400, origin);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return respond({ error: 'invalid_body' }, 400, origin);
    }

    const action = (body as { action?: unknown }).action;
    if (action !== 'probe' && action !== 'scan_web_bundles') {
      return respond({ error: 'invalid_action' }, 400, origin);
    }

    if (!allowProbe(user.id)) return respond({ error: 'rate_limited' }, 429, origin);

    if (action === 'scan_web_bundles') {
      const scan: BundleScanResult = await scanVintedWebBundles(fetchImpl, now);
      return respond(scan, 200, origin);
    }

    const rawIds = (body as { endpointIds?: unknown }).endpointIds;
    if (
      !Array.isArray(rawIds) ||
      rawIds.length === 0 ||
      rawIds.length > PROBEABLE_INTERFACE_COUNT
    ) {
      return respond({ error: 'invalid_endpoint_ids' }, 400, origin);
    }
    const targets = rawIds
      .filter((entry): entry is string => typeof entry === 'string')
      .map((id) => findProbeableInterface(id));
    if (targets.length !== rawIds.length || targets.some((target) => target === null)) {
      return respond({ error: 'unknown_endpoint' }, 400, origin);
    }

    const deduplicated = [...new Map(targets.map((target) => [target!.id, target!])).values()];
    const results: InterfaceProbeResult[] = await runBounded(deduplicated, 4, (target) =>
      probeInterfaceTarget(target, fetchImpl, now),
    );
    return respond(
      {
        checkedAt: new Date(now()).toISOString(),
        results,
      },
      200,
      origin,
    );
  };
}
