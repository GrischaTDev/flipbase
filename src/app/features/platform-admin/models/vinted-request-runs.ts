import type { BadgeTone } from '../../../shared/components/badge/badge.component';

export type VintedRequestMethod = 'direct' | 'browser';

export interface VintedRequestStep {
  readonly label: string;
  readonly status: number;
  readonly durationMs: number | null;
  readonly blocked: boolean;
}

/** Ein gemessener Lauf: direkter Abruf oder Abgleich mit Chrome. */
export interface VintedRequestRun {
  readonly id: number;
  readonly startedAt: string;
  readonly accountLabel: string;
  readonly method: VintedRequestMethod;
  readonly result: string;
  readonly durationMs: number | null;
  readonly cpuMs: number | null;
  readonly serverLoadPercent: number | null;
  readonly memoryBytes: number | null;
  readonly steps: readonly VintedRequestStep[];
  readonly detail: readonly { readonly label: string; readonly value: string }[];
}

export interface VintedRequestMethodSummary {
  readonly runs: number;
  readonly succeeded: number;
  readonly durationMs: number | null;
  readonly cpuMs: number | null;
  readonly serverLoadPercent: number | null;
  readonly memoryBytes: number | null;
}

/** Folge abgewiesener direkter Läufe bis zum nächsten Erfolg. */
export interface VintedRequestBlock {
  readonly accountLabel: string;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly attempts: number;
}

/** Läufe eines Zeitabschnitts; `problems` enthält keine planmäßigen Wechsel zu Chrome. */
export interface VintedRequestBucket {
  readonly startedAt: string;
  readonly direct: number;
  readonly browser: number;
  readonly problems: number;
}

export interface VintedRequestSummary {
  readonly bucketMinutes: number;
  readonly buckets: readonly VintedRequestBucket[];
  readonly direct: VintedRequestMethodSummary;
  readonly browser: VintedRequestMethodSummary;
  readonly blocks: readonly VintedRequestBlock[];
}

export const VINTED_REQUEST_METHOD_LABELS: Readonly<Record<VintedRequestMethod, string>> = {
  direct: 'Direkt',
  browser: 'Chrome',
};

const RESULTS: Readonly<Record<string, { label: string; tone: BadgeTone }>> = {
  ok: { label: 'Erfolgreich', tone: 'success' },
  blocked: { label: 'Blockiert', tone: 'critical' },
  rate_limited: { label: 'Zu viele Anfragen', tone: 'critical' },
  unauthorized: { label: 'Nicht angemeldet', tone: 'caution' },
  forbidden: { label: 'Abgelehnt', tone: 'critical' },
  network: { label: 'Netzwerkfehler', tone: 'caution' },
  token_short: { label: 'Zugang läuft ab', tone: 'neutral' },
};

const STEP_LABELS: Readonly<Record<string, string>> = {
  konto: 'Konto',
  inserat: 'Inseratdetail',
  chats: 'Chatliste',
  chat: 'Chat',
  verkauf: 'Verkauf',
  versand: 'Versand',
  bewertungen: 'Bewertungen',
  geldbeutel: 'Geldbeutel',
};

const DETAIL_LABELS: Readonly<Record<string, string>> = {
  lauf: 'Lauf',
  anlass: 'Anlass',
  at: 'Abgewiesen bei',
  reason: 'Grund',
  token_min: 'Zugang gültig (Min.)',
  items: 'Inserate',
  chats: 'Chats',
  letzter_chrome: 'Letzter Chrome-Lauf',
  retry_after: 'Wartevorgabe',
};

export function vintedRequestResult(result: string): { label: string; tone: BadgeTone } {
  return RESULTS[result] ?? { label: 'Fehlgeschlagen', tone: 'critical' };
}

/** Ein ablaufender Zugang ist kein Problem: Chrome übernimmt diesen Lauf planmäßig. */
export function isVintedRequestProblem(result: string): boolean {
  return result !== 'ok' && result !== 'token_short';
}

export function vintedRequestRunColor(run: Pick<VintedRequestRun, 'method' | 'result'>): string {
  if (isVintedRequestProblem(run.result)) return 'bg-fb-chart-failed-request';
  return run.method === 'direct' ? 'bg-fb-chart-direct-request' : 'bg-fb-chart-browser-request';
}

export function vintedRequestStepLabel(label: string): string {
  const page = /^schrank(\d+)$/.exec(label);
  return page ? `Kleiderschrank ${page[1]}` : (STEP_LABELS[label] ?? label);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function amount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Anteil an der Leistung aller Serverkerne, solange der Lauf dauerte. */
export function serverLoadPercent(
  cpuMs: number | null,
  durationMs: number | null,
  cores: number | null,
): number | null {
  return cpuMs === null || !durationMs || !cores ? null : (100 * cpuMs) / (durationMs * cores);
}

export function parseVintedRequestRuns(rows: readonly unknown[]): VintedRequestRun[] {
  return rows.flatMap((value): VintedRequestRun[] => {
    const row = record(value);
    const method = row['method'];
    if (
      typeof row['id'] !== 'number' ||
      typeof row['started_at'] !== 'string' ||
      typeof row['account_label'] !== 'string' ||
      typeof row['result'] !== 'string' ||
      (method !== 'direct' && method !== 'browser')
    )
      return [];
    const durationMs = amount(row['duration_ms']);
    const cpuMs = amount(row['cpu_ms']);
    return [
      {
        id: row['id'],
        startedAt: row['started_at'],
        accountLabel: row['account_label'],
        method,
        result: row['result'],
        durationMs,
        cpuMs,
        serverLoadPercent: serverLoadPercent(cpuMs, durationMs, amount(row['server_cores'])),
        memoryBytes: amount(row['memory_bytes']),
        steps: (Array.isArray(row['requests']) ? row['requests'] : []).map((entry) => {
          const step = record(entry);
          return {
            label: vintedRequestStepLabel(String(step['label'] ?? '')),
            status: amount(step['status']) ?? 0,
            durationMs: amount(step['ms']),
            blocked: typeof step['mitigated'] === 'string',
          };
        }),
        detail: Object.entries(record(row['detail']))
          .filter(([, entry]) => ['string', 'number'].includes(typeof entry))
          .map(([key, entry]) => ({
            label: DETAIL_LABELS[key] ?? key,
            value: key === 'at' ? vintedRequestStepLabel(String(entry)) : String(entry),
          })),
      },
    ];
  });
}

export function parseVintedRequestSummary(value: unknown): VintedRequestSummary {
  const data = record(value);
  if (!Array.isArray(data['blocks']) || !data['methods'])
    throw new Error('Die Auswertung der Vinted-Abrufe ist ungültig.');
  const methods = record(data['methods']);
  const method = (name: VintedRequestMethod): VintedRequestMethodSummary => {
    const entry = record(methods[name]);
    return {
      runs: amount(entry['runs']) ?? 0,
      succeeded: amount(entry['succeeded']) ?? 0,
      durationMs: amount(entry['durationMs']),
      cpuMs: amount(entry['cpuMs']),
      serverLoadPercent: amount(entry['serverLoadPercent']),
      memoryBytes: amount(entry['memoryBytes']),
    };
  };
  return {
    bucketMinutes: amount(data['bucketMinutes']) ?? 60,
    buckets: (Array.isArray(data['buckets']) ? data['buckets'] : []).map((entry) => {
      const bucket = record(entry);
      return {
        startedAt: String(bucket['startedAt'] ?? ''),
        direct: amount(bucket['direct']) ?? 0,
        browser: amount(bucket['browser']) ?? 0,
        problems: amount(bucket['problems']) ?? 0,
      };
    }),
    direct: method('direct'),
    browser: method('browser'),
    blocks: data['blocks'].map((entry) => {
      const block = record(entry);
      return {
        accountLabel: String(block['accountLabel'] ?? ''),
        startedAt: String(block['startedAt'] ?? ''),
        endedAt: typeof block['endedAt'] === 'string' ? block['endedAt'] : null,
        attempts: amount(block['attempts']) ?? 0,
      };
    }),
  };
}

const NUMBER = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

export function formatSeconds(milliseconds: number | null): string {
  if (milliseconds === null) return '–';
  return `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: milliseconds < 1000 ? 2 : 1 }).format(milliseconds / 1000)} s`;
}

export function formatPercent(value: number | null): string {
  return value === null ? '–' : `${NUMBER.format(value)} %`;
}

export function formatMegabytes(bytes: number | null): string {
  return bytes === null ? '–' : `${Math.round(bytes / 1024 / 1024).toLocaleString('de-DE')} MB`;
}

export function formatBlockDuration(block: VintedRequestBlock): string {
  if (!block.endedAt) return 'Noch blockiert';
  const minutes = Math.round((Date.parse(block.endedAt) - Date.parse(block.startedAt)) / 60_000);
  return minutes < 60 ? `${minutes} Min.` : `${Math.floor(minutes / 60)} Std. ${minutes % 60} Min.`;
}

/** Um wie viel der direkte Weg weniger braucht, etwa „15× weniger“. */
export function savingFactor(direct: number | null, browser: number | null): string {
  return !direct || !browser || browser <= direct
    ? '–'
    : `${NUMBER.format(browser / direct)}× weniger`;
}
