import {
  vintedInterfaces,
  type VintedInterface,
} from '../../../../../supabase/functions/_shared/vinted-interfaces';
import type { BadgeTone } from '../../../shared/components/badge/badge.component';

export type ProviderPlatform = 'vinted' | 'kleinanzeigen' | 'ebay';
export type InterfaceHealthStatus = 'ok' | 'warn' | 'error';

export interface InterfaceProbeHistoryEntry {
  readonly checkedAt: string;
  readonly status: InterfaceHealthStatus;
  readonly httpStatus: number | null;
  readonly latencyMs: number;
  readonly note: string;
}

export interface ProviderInterfaceEntry extends VintedInterface {
  readonly platform: ProviderPlatform;
  readonly status: InterfaceHealthStatus | 'unchecked';
  readonly lastFinding: string;
  readonly latencyMs: number | null;
  readonly latencyHistory: readonly number[];
  readonly lastCheckedAt: string | null;
  readonly liveSteps: readonly string[];
  readonly history: readonly InterfaceProbeHistoryEntry[];
}

export interface InterfaceProbeResult {
  readonly id: string;
  readonly status: InterfaceHealthStatus;
  readonly httpStatus: number | null;
  readonly latencyMs: number;
  readonly checkedAt: string;
  readonly summary: string;
  readonly steps: readonly string[];
}

export interface InterfaceProbeResponse {
  readonly checkedAt: string;
  readonly results: readonly InterfaceProbeResult[];
}

export interface BundleScanResult {
  readonly checkedAt: string;
  readonly status: 'ok' | 'blocked' | 'unavailable';
  readonly scannedScripts: number;
  readonly knownPathsFound: readonly string[];
  readonly unknownPaths: readonly string[];
  readonly note: string;
}

export interface InterfaceSummary {
  readonly total: number;
  readonly ok: number;
  readonly warn: number;
  readonly error: number;
  readonly okPercent: number;
  readonly averageLatencyMs: number | null;
  readonly firstWarning: string | null;
  readonly firstError: string | null;
}

/** Vor der ersten Prüfung ist nur ein bereits bekanntes veraltetes Feld eine Warnung. */
export const PROVIDER_INTERFACES: readonly ProviderInterfaceEntry[] = vintedInterfaces.map(
  (entry) => ({
    ...entry,
    platform: 'vinted',
    status: entry.deprecatedField ? 'warn' : 'unchecked',
    lastFinding: entry.deprecatedField
      ? `Nutzt das veraltete Feld ${entry.deprecatedField}`
      : 'Noch nicht geprüft',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    liveSteps: [],
    history: [],
  }),
);

const channelByFolder = [
  ['services/marketplace-worker/', 'Cloud-Worker'],
  ['services/sniper/', 'Vinted Bot'],
  ['tools/flipbase-extension/', 'Erweiterung'],
  ['supabase/functions/', 'Edge Function'],
] as const;

export function interfaceChannels(entry: VintedInterface): readonly string[] {
  return channelByFolder
    .filter(([folder]) => entry.usedIn.some((path) => path.startsWith(folder)))
    .map(([, label]) => label);
}

export function interfaceFiles(entry: VintedInterface): readonly string[] {
  return entry.usedIn.map((path) => path.slice(path.lastIndexOf('/') + 1));
}

export function methodBadgeTone(method: VintedInterface['method']): BadgeTone {
  switch (method) {
    case 'GET':
      return 'neutral';
    case 'POST':
    case 'PUT':
      return 'brand';
  }
}

export function statusBadgePresentation({ status, deprecatedField }: ProviderInterfaceEntry): {
  readonly tone: BadgeTone;
  readonly label: string;
} {
  switch (status) {
    case 'ok':
      return { tone: 'success', label: 'Erreichbar' };
    case 'warn':
      return { tone: 'caution', label: deprecatedField ? 'Feld veraltet' : 'Prüfen' };
    case 'error':
      return { tone: 'critical', label: 'Gestört' };
    case 'unchecked':
      return { tone: 'neutral', label: 'Ungeprüft' };
  }
}

export function summarizeInterfaces(entries: readonly ProviderInterfaceEntry[]): InterfaceSummary {
  const total = entries.length;
  const ok = entries.filter((entry) => entry.status === 'ok').length;
  const warn = entries.filter((entry) => entry.status === 'warn').length;
  const error = entries.filter((entry) => entry.status === 'error').length;
  const measured = entries.filter(
    (entry): entry is ProviderInterfaceEntry & { latencyMs: number } => entry.latencyMs !== null,
  );
  const averageLatencyMs = measured.length
    ? Math.round(measured.reduce((sum, entry) => sum + entry.latencyMs, 0) / measured.length)
    : null;
  const firstName = (status: InterfaceHealthStatus) =>
    entries.find((entry) => entry.status === status)?.name ?? null;
  return {
    total,
    ok,
    warn,
    error,
    okPercent: total > 0 ? Math.round((ok / total) * 100) : 0,
    averageLatencyMs,
    firstWarning: firstName('warn'),
    firstError: firstName('error'),
  };
}

export function filterInterfaces(
  entries: readonly ProviderInterfaceEntry[],
  filters: {
    readonly platform: ProviderPlatform;
    readonly status: 'all' | InterfaceHealthStatus;
    readonly area: string;
    readonly query: string;
  },
): ProviderInterfaceEntry[] {
  const normalizedQuery = filters.query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (entry.platform !== filters.platform) return false;
    if (filters.status !== 'all' && entry.status !== filters.status) return false;
    if (filters.area !== 'all' && entry.area !== filters.area) return false;
    if (!normalizedQuery) return true;
    const haystack = [entry.name, entry.url, entry.area, entry.method, ...entry.usedIn]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

export function applyProbeResults(
  entries: readonly ProviderInterfaceEntry[],
  results: readonly InterfaceProbeResult[],
): ProviderInterfaceEntry[] {
  const byId = new Map(results.map((result) => [result.id, result]));
  return entries.map((entry) => {
    const probe = byId.get(entry.id);
    if (!probe) return entry;
    const historyEntry: InterfaceProbeHistoryEntry = {
      checkedAt: probe.checkedAt,
      status: probe.status,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      note: probe.summary,
    };
    return {
      ...entry,
      status: probe.status,
      lastFinding: probe.summary,
      latencyMs: probe.latencyMs,
      latencyHistory: [...entry.latencyHistory, probe.latencyMs].slice(-5),
      lastCheckedAt: probe.checkedAt,
      liveSteps: [...probe.steps],
      history: [historyEntry, ...entry.history].slice(0, 8),
    };
  });
}

export function parseProbeResponse(input: unknown): InterfaceProbeResponse {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Ungültige Antwort der Schnittstellenprüfung.');
  }
  const record = input as Record<string, unknown>;
  if (typeof record['checkedAt'] !== 'string' || !Array.isArray(record['results'])) {
    throw new Error('Ungültige Antwort der Schnittstellenprüfung.');
  }
  const results: InterfaceProbeResult[] = [];
  for (const raw of record['results']) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const status = item['status'];
    if (
      typeof item['id'] !== 'string' ||
      (status !== 'ok' && status !== 'warn' && status !== 'error') ||
      typeof item['latencyMs'] !== 'number' ||
      !Number.isFinite(item['latencyMs']) ||
      typeof item['checkedAt'] !== 'string' ||
      typeof item['summary'] !== 'string'
    ) {
      continue;
    }
    const httpStatus = item['httpStatus'];
    const steps = Array.isArray(item['steps'])
      ? item['steps'].filter((step): step is string => typeof step === 'string')
      : [];
    results.push({
      id: item['id'],
      status,
      httpStatus: typeof httpStatus === 'number' && Number.isFinite(httpStatus) ? httpStatus : null,
      latencyMs: Math.max(0, Math.round(item['latencyMs'])),
      checkedAt: item['checkedAt'],
      summary: item['summary'],
      steps,
    });
  }
  return { checkedAt: record['checkedAt'], results };
}

export function parseBundleScanResult(input: unknown): BundleScanResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Ungültige Antwort beim Web-Skript-Abgleich.');
  }
  const record = input as Record<string, unknown>;
  const status = record['status'];
  if (
    typeof record['checkedAt'] !== 'string' ||
    (status !== 'ok' && status !== 'blocked' && status !== 'unavailable') ||
    typeof record['scannedScripts'] !== 'number' ||
    typeof record['note'] !== 'string'
  ) {
    throw new Error('Ungültige Antwort beim Web-Skript-Abgleich.');
  }
  const stringList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return {
    checkedAt: record['checkedAt'],
    status,
    scannedScripts: record['scannedScripts'],
    knownPathsFound: stringList(record['knownPathsFound']),
    unknownPaths: stringList(record['unknownPaths']),
    note: record['note'],
  };
}
