export type ProbeStatus = 'ok' | 'warn' | 'error';
export type InterfaceLifecycle = 'active' | 'deprecated_field' | 'migration_expected' | 'retired';

export interface ProviderInterfaceTarget {
  readonly id: string;
  readonly method: 'GET' | 'POST';
  readonly probeUrl: string;
  readonly probeMode: 'cors_preflight' | 'route_probe';
  readonly lifecycle: InterfaceLifecycle;
  readonly requestHeaders: readonly string[];
  readonly expectedCorsOrigin?: string;
  readonly expectedCorsHeaders?: readonly string[];
}

export interface InterfaceProbeResult {
  readonly id: string;
  readonly status: ProbeStatus;
  readonly httpStatus: number | null;
  readonly latencyMs: number;
  readonly checkedAt: string;
  readonly summary: string;
  readonly steps: readonly string[];
}

export interface BundleScanResult {
  readonly checkedAt: string;
  readonly status: 'ok' | 'blocked' | 'unavailable';
  readonly scannedScripts: number;
  readonly knownPathsFound: readonly string[];
  readonly unknownPaths: readonly string[];
  readonly note: string;
}

export const PROVIDER_INTERFACE_TARGETS: readonly ProviderInterfaceTarget[] = [
  {
    id: 'vinted-favorite-inquiries',
    method: 'POST',
    probeUrl: 'https://api.vinted.de/messaging/main/inquiries',
    probeMode: 'cors_preflight',
    lifecycle: 'active',
    requestHeaders: ['content-type', 'x-csrf-token'],
    expectedCorsOrigin: 'https://www.vinted.de',
    expectedCorsHeaders: ['content-type', 'x-csrf-token', 'read-after-write-token'],
  },
  {
    id: 'vinted-favorite-replies',
    method: 'POST',
    probeUrl:
      'https://api.vinted.de/messaging/main/conversations/00000000-0000-4000-8000-000000000000/replies',
    probeMode: 'cors_preflight',
    lifecycle: 'active',
    requestHeaders: ['content-type', 'x-csrf-token'],
    expectedCorsOrigin: 'https://www.vinted.de',
    expectedCorsHeaders: ['content-type', 'x-csrf-token', 'read-after-write-token'],
  },
  {
    id: 'vinted-legacy-conversations-create',
    method: 'POST',
    probeUrl: 'https://www.vinted.de/api/v2/conversations',
    probeMode: 'route_probe',
    lifecycle: 'retired',
    requestHeaders: ['content-type'],
  },
  {
    id: 'vinted-messaging-inbox',
    method: 'GET',
    probeUrl: 'https://api.vinted.de/messaging/main/inbox',
    probeMode: 'cors_preflight',
    lifecycle: 'active',
    requestHeaders: ['content-type'],
    expectedCorsOrigin: 'https://www.vinted.de',
    expectedCorsHeaders: ['content-type', 'read-after-write-token'],
  },
  {
    id: 'vinted-messaging-conversation-detail',
    method: 'GET',
    probeUrl:
      'https://api.vinted.de/messaging/main/conversations/00000000-0000-4000-8000-000000000000',
    probeMode: 'cors_preflight',
    lifecycle: 'deprecated_field',
    requestHeaders: ['read-after-write-token'],
    expectedCorsOrigin: 'https://www.vinted.de',
    expectedCorsHeaders: ['read-after-write-token'],
  },
  {
    id: 'vinted-v2-conversation-detail',
    method: 'GET',
    probeUrl: 'https://www.vinted.de/api/v2/conversations/1',
    probeMode: 'route_probe',
    lifecycle: 'migration_expected',
    requestHeaders: [],
  },
  {
    id: 'vinted-v2-conversation-replies',
    method: 'POST',
    probeUrl: 'https://www.vinted.de/api/v2/conversations/1/replies',
    probeMode: 'route_probe',
    lifecycle: 'migration_expected',
    requestHeaders: ['content-type'],
  },
  {
    id: 'vinted-favorite-notifications',
    method: 'GET',
    probeUrl:
      'https://www.vinted.de/web/api/notifications/notifications?page=1&per_page=1&mark_as_read=false',
    probeMode: 'route_probe',
    lifecycle: 'active',
    requestHeaders: [],
  },
  {
    id: 'vinted-transaction-offers',
    method: 'POST',
    probeUrl: 'https://www.vinted.de/api/v2/transactions/1/offers',
    probeMode: 'route_probe',
    lifecycle: 'active',
    requestHeaders: ['content-type'],
  },
  {
    id: 'vinted-transaction-detail',
    method: 'GET',
    probeUrl: 'https://www.vinted.de/api/v2/transactions/1',
    probeMode: 'route_probe',
    lifecycle: 'active',
    requestHeaders: [],
  },
  {
    id: 'vinted-wardrobe-items',
    method: 'GET',
    probeUrl: 'https://www.vinted.de/api/v2/wardrobe/1/items?page=1&per_page=1',
    probeMode: 'route_probe',
    lifecycle: 'active',
    requestHeaders: [],
  },
  {
    id: 'vinted-shipping-package-suggestion',
    method: 'POST',
    probeUrl: 'https://api.vinted.de/shipping-estimation/external/package_sizes/suggestion',
    probeMode: 'cors_preflight',
    lifecycle: 'active',
    requestHeaders: ['content-type', 'x-csrf-token', 'locale'],
    expectedCorsOrigin: 'https://www.vinted.de',
    expectedCorsHeaders: ['content-type', 'x-csrf-token', 'locale'],
  },
  {
    id: 'vinted-users-current',
    method: 'GET',
    probeUrl: 'https://www.vinted.de/api/v2/users/current',
    probeMode: 'route_probe',
    lifecycle: 'active',
    requestHeaders: [],
  },
  {
    id: 'vinted-wallet-balance',
    method: 'GET',
    probeUrl: 'https://www.vinted.de/api/v2/wallet/invoices/current',
    probeMode: 'route_probe',
    lifecycle: 'active',
    requestHeaders: [],
  },
];

const targetMap = new Map(PROVIDER_INTERFACE_TARGETS.map((target) => [target.id, target]));

export function findProviderInterfaceTarget(id: string): ProviderInterfaceTarget | null {
  return targetMap.get(id) ?? null;
}

function lifecycleResult(
  target: ProviderInterfaceTarget,
  httpStatus: number,
  latencyMs: number,
  checkedAt: string,
  baseNote: string,
  steps: string[],
): InterfaceProbeResult {
  if (target.lifecycle === 'retired') {
    return {
      id: target.id,
      status: 'error',
      httpStatus,
      latencyMs,
      checkedAt,
      summary: 'Abgelöster Alt-Pfad (durch Nachfolger ersetzt)',
      steps: [
        ...steps,
        'Hinweis: Endpunkt für Favoritengespräche ersetzt durch messaging/main/inquiries.',
      ],
    };
  }
  if (target.lifecycle === 'deprecated_field') {
    return {
      id: target.id,
      status: 'warn',
      httpStatus,
      latencyMs,
      checkedAt,
      summary: 'Erreichbar · nutzt abgekündigtes Feld core_id_deprecated',
      steps: [
        ...steps,
        'Warnung: Zuordnung hängt weiterhin am abgekündigten Feld core_id_deprecated.',
      ],
    };
  }
  if (target.lifecycle === 'migration_expected') {
    return {
      id: target.id,
      status: 'warn',
      httpStatus,
      latencyMs,
      checkedAt,
      summary: `${baseNote} · Alt-API unter Beobachtung`,
      steps: [...steps, 'Warnung: Vinted baut /api/v2/conversations schrittweise ab.'],
    };
  }
  return {
    id: target.id,
    status: 'ok',
    httpStatus,
    latencyMs,
    checkedAt,
    summary: baseNote,
    steps,
  };
}

export function classifyProbeResponse(
  target: ProviderInterfaceTarget,
  response: Response,
  latencyMs: number,
  checkedAt: string,
): InterfaceProbeResult {
  const status = response.status;
  const steps = [
    `${target.probeMode === 'cors_preflight' ? 'OPTIONS' : target.method} ${target.probeUrl}`,
    `HTTP ${status} (${latencyMs} ms)`,
  ];

  if (status === 404 || status === 410) {
    return {
      id: target.id,
      status: 'error',
      httpStatus: status,
      latencyMs,
      checkedAt,
      summary: `Endpunkt nicht erreichbar (HTTP ${status})`,
      steps: [...steps, 'Befund: Pfad antwortet mit 404/410 — mögliche Abschaltung durch Vinted.'],
    };
  }
  if (status === 429) {
    return {
      id: target.id,
      status: 'warn',
      httpStatus: status,
      latencyMs,
      checkedAt,
      summary: 'Rate-Limit bei Prüfung (HTTP 429)',
      steps: [...steps, 'Hinweis: Prüfung durch Vinted vorübergehend gedrosselt.'],
    };
  }
  if (status >= 500) {
    return {
      id: target.id,
      status: 'error',
      httpStatus: status,
      latencyMs,
      checkedAt,
      summary: `Anbieterfehler (HTTP ${status})`,
      steps: [...steps, 'Befund: Gegenseite meldet Serverfehler.'],
    };
  }

  if (target.probeMode === 'cors_preflight') {
    if (status !== 200 && status !== 204) {
      return {
        id: target.id,
        status: 'error',
        httpStatus: status,
        latencyMs,
        checkedAt,
        summary: `Unerwarteter Preflight-Status (HTTP ${status})`,
        steps: [...steps, 'Befund: CORS-Preflight wurde nicht bestätigt.'],
      };
    }
    const allowOrigin = response.headers.get('access-control-allow-origin');
    const allowCreds = response.headers.get('access-control-allow-credentials');
    const allowHeaders = (response.headers.get('access-control-allow-headers') ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    const allowMethods = (response.headers.get('access-control-allow-methods') ?? '')
      .split(',')
      .map((entry) => entry.trim().toUpperCase())
      .filter(Boolean);

    const missingHeaders = (target.expectedCorsHeaders ?? []).filter(
      (header) => !allowHeaders.includes(header.toLowerCase()),
    );
    if (
      (target.expectedCorsOrigin && allowOrigin !== target.expectedCorsOrigin) ||
      allowCreds !== 'true' ||
      !allowMethods.includes(target.method) ||
      missingHeaders.length > 0
    ) {
      const reasons: string[] = [];
      if (target.expectedCorsOrigin && allowOrigin !== target.expectedCorsOrigin)
        reasons.push(`Origin ${allowOrigin ?? 'fehlt'}`);
      if (allowCreds !== 'true') reasons.push('Credentials nicht erlaubt');
      if (!allowMethods.includes(target.method)) reasons.push(`Methode ${target.method} fehlt`);
      if (missingHeaders.length > 0) reasons.push(`Header fehlen: ${missingHeaders.join(', ')}`);
      return {
        id: target.id,
        status: 'error',
        httpStatus: status,
        latencyMs,
        checkedAt,
        summary: `CORS-Vertrag verletzt (${reasons.join(' · ')})`,
        steps: [...steps, `Abweichung: ${reasons.join('; ')}`],
      };
    }
    return lifecycleResult(
      target,
      status,
      latencyMs,
      checkedAt,
      `OPTIONS ${status} · CORS & Header bestätigt`,
      [
        ...steps,
        `Origin ${allowOrigin} & Header (${(target.expectedCorsHeaders ?? []).join(', ')}) bestätigt.`,
      ],
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (status === 403 && !contentType.includes('application/json')) {
    return {
      id: target.id,
      status: target.lifecycle === 'retired' ? 'error' : 'warn',
      httpStatus: status,
      latencyMs,
      checkedAt,
      summary: 'Sicherheitsprüfung bei Direktprobe (HTTP 403)',
      steps: [...steps, 'Hinweis: Unangemeldete Direktabfrage traf auf Cloudflare-Schutzseite.'],
    };
  }
  if (status === 200 || status === 204 || status === 401 || status === 403) {
    const label =
      status === 401 ? 'HTTP 401 (Route aktiv, Auth-Pflicht)' : `HTTP ${status} (Route aktiv)`;
    return lifecycleResult(target, status, latencyMs, checkedAt, label, [
      ...steps,
      'Route antwortet ohne 404/410 — Pfad beim Anbieter vorhanden.',
    ]);
  }
  return {
    id: target.id,
    status: 'warn',
    httpStatus: status,
    latencyMs,
    checkedAt,
    summary: `Unerwartete Antwort (HTTP ${status})`,
    steps,
  };
}

export async function probeInterfaceTarget(
  target: ProviderInterfaceTarget,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<InterfaceProbeResult> {
  const started = now();
  const checkedAt = new Date(started).toISOString();
  try {
    const headers: Record<string, string> =
      target.probeMode === 'cors_preflight'
        ? {
            Origin: target.expectedCorsOrigin ?? 'https://www.vinted.de',
            'Access-Control-Request-Method': target.method,
            ...(target.requestHeaders.length
              ? { 'Access-Control-Request-Headers': target.requestHeaders.join(',') }
              : {}),
          }
        : {
            Accept: 'application/json',
            Origin: 'https://www.vinted.de',
            ...(target.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          };

    const response = await fetchImpl(target.probeUrl, {
      method: target.probeMode === 'cors_preflight' ? 'OPTIONS' : target.method,
      headers,
      ...(target.probeMode === 'route_probe' && target.method === 'POST' ? { body: '{}' } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    const latencyMs = Math.max(1, Math.round(now() - started));
    return classifyProbeResponse(target, response, latencyMs, checkedAt);
  } catch {
    const latencyMs = Math.max(1, Math.round(now() - started));
    return {
      id: target.id,
      status: 'error',
      httpStatus: null,
      latencyMs,
      checkedAt,
      summary: 'Zeitüberschreitung oder Verbindungsfehler',
      steps: [`${target.method} ${target.probeUrl}`, `Abgebrochen nach ${latencyMs} ms`],
    };
  }
}

const KNOWN_PATH_PREFIXES = [
  '/messaging/main/inquiries',
  '/messaging/main/inbox',
  '/messaging/main/conversations',
  '/shipping-estimation/external/',
  '/api/v2/users/current',
  '/api/v2/wardrobe/',
  '/api/v2/conversations',
  '/api/v2/transactions/',
  '/api/v2/wallet/invoices/current',
  '/api/v2/item_upload/',
  '/api/v2/photos',
  '/api/v2/feedbacks',
  '/api/v2/shipments/',
  '/web/api/notifications/notifications',
];

const ALLOWED_BUNDLE_HOSTS = new Set(['www.vinted.de', 'static.vinted.com', 'assets.vinted.com']);

function extractApiPaths(source: string): string[] {
  const matches = new Set<string>();
  for (const match of source.matchAll(
    /(?:https:\/\/api\.vinted\.de(\/[a-z0-9_./{}-]{3,120})|(\/(?:api\/v2|web\/api|messaging\/main)\/[a-z0-9_./{}-]{3,120}))/gi,
  )) {
    const raw = (match[1] ?? match[2] ?? '').replace(/[)'"`,;]+$/g, '');
    if (raw.length >= 6) matches.add(raw);
  }
  return [...matches];
}

export async function scanVintedWebBundles(
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<BundleScanResult> {
  const checkedAt = new Date(now()).toISOString();
  try {
    const home = await fetchImpl('https://www.vinted.de/', {
      method: 'GET',
      headers: { Accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(6_000),
    });
    if (home.status === 403 || home.status === 429) {
      return {
        checkedAt,
        status: 'blocked',
        scannedScripts: 0,
        knownPathsFound: [],
        unknownPaths: [],
        note: `Vinted hat den Web-Skript-Abruf vorübergehend abgewiesen (HTTP ${home.status}).`,
      };
    }
    if (!home.ok) {
      return {
        checkedAt,
        status: 'unavailable',
        scannedScripts: 0,
        knownPathsFound: [],
        unknownPaths: [],
        note: `Vinted-Startseite lieferte HTTP ${home.status}.`,
      };
    }
    const html = (await home.text()).slice(0, 1_500_000);
    const collected = new Set(extractApiPaths(html));

    const scriptUrls: string[] = [];
    for (const match of html.matchAll(/<script[^>]+src=["']([^"']+\.js(?:\?[^"']*)?)["']/gi)) {
      const candidate = match[1];
      if (!candidate) continue;
      try {
        const resolved = new URL(candidate, 'https://www.vinted.de');
        if (
          resolved.protocol === 'https:' &&
          ALLOWED_BUNDLE_HOSTS.has(resolved.hostname) &&
          resolved.pathname.includes('/_next/static/chunks/') &&
          !scriptUrls.includes(resolved.href)
        ) {
          scriptUrls.push(resolved.href);
          if (scriptUrls.length >= 3) break;
        }
      } catch {
        /* Ungültige Script-URL überspringen. */
      }
    }

    let scannedScripts = 0;
    for (const url of scriptUrls) {
      try {
        const res = await fetchImpl(url, {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(4_000),
        });
        if (!res.ok) continue;
        scannedScripts++;
        const text = (await res.text()).slice(0, 1_000_000);
        for (const path of extractApiPaths(text)) collected.add(path);
      } catch {
        /* Einzelnes Chunk-Timeout stoppt die Auswertung nicht. */
      }
    }

    const knownPathsFound: string[] = [];
    const unknownPaths: string[] = [];
    for (const path of [...collected].sort()) {
      if (KNOWN_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) {
        knownPathsFound.push(path);
      } else if (unknownPaths.length < 25) {
        unknownPaths.push(path);
      }
    }

    return {
      checkedAt,
      status: 'ok',
      scannedScripts,
      knownPathsFound: knownPathsFound.slice(0, 30),
      unknownPaths,
      note:
        unknownPaths.length > 0
          ? `${scannedScripts} Web-Skripte geprüft · ${unknownPaths.length} neue/unbekannte Pfade entdeckt.`
          : `${scannedScripts} Web-Skripte geprüft · keine unbekannten Pfade in den geladenen Chunks.`,
    };
  } catch {
    return {
      checkedAt,
      status: 'unavailable',
      scannedScripts: 0,
      knownPathsFound: [],
      unknownPaths: [],
      note: 'Vinted-Webseite war für den Skript-Abgleich nicht rechtzeitig erreichbar.',
    };
  }
}
