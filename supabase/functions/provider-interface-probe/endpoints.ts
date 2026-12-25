import {
  canProbeVintedInterface,
  vintedInterfaces,
  type VintedInterface,
} from '../_shared/vinted-interfaces.ts';

const vintedWebOrigin = 'https://www.vinted.de';
const vintedApiOrigin = 'https://api.vinted.de';

export type ProbeStatus = 'ok' | 'warn' | 'error';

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

const probeableInterfaces = new Map(
  vintedInterfaces.filter(canProbeVintedInterface).map((entry) => [entry.id, entry]),
);
export const PROBEABLE_INTERFACE_COUNT = probeableInterfaces.size;

export function findProbeableInterface(id: string): VintedInterface | null {
  return probeableInterfaces.get(id) ?? null;
}

/** Setzt Platzhalterkennungen ein, die keinem echten Datensatz gehören müssen. */
function probeUrl({ url }: VintedInterface): string {
  return url.replaceAll('{uuid}', '00000000-0000-4000-8000-000000000000').replaceAll('{id}', '1');
}

/** Die Nachrichten- und Versanddienste bestätigen ihre Adressen schon ohne Anmeldung per CORS. */
function usesPreflight({ url }: VintedInterface): boolean {
  return url.startsWith(vintedApiOrigin);
}

/** `Accept` ist immer erlaubt und wird in einer CORS-Anfrage nicht aufgeführt. */
function preflightHeaders({ headers }: VintedInterface): string[] {
  return headers.filter((header) => header !== 'accept');
}

function reachable(
  target: VintedInterface,
  httpStatus: number,
  latencyMs: number,
  checkedAt: string,
  summary: string,
  steps: string[],
): InterfaceProbeResult {
  const { id, deprecatedField } = target;
  return deprecatedField
    ? {
        id,
        status: 'warn',
        httpStatus,
        latencyMs,
        checkedAt,
        summary: `Erreichbar · nutzt das veraltete Feld ${deprecatedField}`,
        steps,
      }
    : { id, status: 'ok', httpStatus, latencyMs, checkedAt, summary, steps };
}

export function classifyProbeResponse(
  target: VintedInterface,
  response: Response,
  latencyMs: number,
  checkedAt: string,
): InterfaceProbeResult {
  const status = response.status;
  const preflight = usesPreflight(target);
  const steps = [
    `${preflight ? 'OPTIONS' : target.method} ${probeUrl(target)}`,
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

  if (preflight) {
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

    const missingHeaders = preflightHeaders(target).filter(
      (header) => !allowHeaders.includes(header),
    );
    if (
      allowOrigin !== vintedWebOrigin ||
      allowCreds !== 'true' ||
      !allowMethods.includes(target.method) ||
      missingHeaders.length > 0
    ) {
      const reasons: string[] = [];
      if (allowOrigin !== vintedWebOrigin) reasons.push(`Origin ${allowOrigin ?? 'fehlt'}`);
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
    return reachable(
      target,
      status,
      latencyMs,
      checkedAt,
      `OPTIONS ${status} · CORS & Header bestätigt`,
      [
        ...steps,
        `Origin, Methode ${target.method} und Header (${preflightHeaders(target).join(', ') || 'keine besonderen'}) bestätigt.`,
      ],
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (status === 403 && !contentType.includes('application/json')) {
    return {
      id: target.id,
      status: 'warn',
      httpStatus: status,
      latencyMs,
      checkedAt,
      summary: 'Sicherheitsprüfung bei Direktprobe (HTTP 403)',
      steps: [...steps, 'Hinweis: Unangemeldete Direktabfrage traf auf Cloudflare-Schutzseite.'],
    };
  }
  if (status === 200 || status === 204 || status === 401 || status === 403) {
    // Vinted fragt nach der Anmeldung, bevor es die Adresse prüft: Ein 401 belegt nur, dass der
    // Dienst antwortet. Eine Abschaltung zeigt sich dort erst im angemeldeten Betrieb.
    return reachable(
      target,
      status,
      latencyMs,
      checkedAt,
      status === 401 || status === 403
        ? `HTTP ${status} · Dienst antwortet, Funktion nur angemeldet prüfbar`
        : `HTTP ${status} · Adresse antwortet`,
      steps,
    );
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
  target: VintedInterface,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<InterfaceProbeResult> {
  const started = now();
  const checkedAt = new Date(started).toISOString();
  try {
    const preflight = usesPreflight(target);
    const requestedHeaders = preflightHeaders(target);
    const response = await fetchImpl(probeUrl(target), {
      method: preflight ? 'OPTIONS' : 'GET',
      headers: preflight
        ? {
            Origin: vintedWebOrigin,
            'Access-Control-Request-Method': target.method,
            ...(requestedHeaders.length
              ? { 'Access-Control-Request-Headers': requestedHeaders.join(',') }
              : {}),
          }
        : { Accept: 'application/json' },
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
      steps: [`${target.method} ${probeUrl(target)}`, `Abgebrochen nach ${latencyMs} ms`],
    };
  }
}

/** Fester Teil jeder bekannten Adresse bis zur ersten Kennung. */
const knownPathPrefixes = vintedInterfaces.map(({ url }) => {
  const path = url.slice(new URL(url).origin.length);
  return path.split('{')[0]!;
});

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
      if (knownPathPrefixes.some((prefix) => path.startsWith(prefix))) {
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
