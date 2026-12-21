import { readFile } from 'node:fs/promises';
import { cpus, freemem, loadavg, totalmem } from 'node:os';

export interface ChromiumBrowserInstanceMetric {
  readonly index: number;
  readonly cpuPercent: number;
  readonly memoryBytes: number;
  readonly memoryLimitBytes: number;
  readonly pids: number;
}

export interface ChromiumPoolMetrics {
  readonly measuredAt: string;
  readonly hostCapacity: number;
  readonly activeBrowsers: number;
  readonly totalBrowserCpuPercent: number;
  readonly totalBrowserMemoryBytes: number;
  readonly hostCpuCores: number;
  readonly hostLoad1m: number;
  readonly hostMemoryTotalBytes: number;
  readonly hostMemoryAvailableBytes: number;
  readonly browsers: readonly ChromiumBrowserInstanceMetric[];
}

const memoryUnitMultiplier: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1_000,
  mb: 1_000_000,
  gb: 1_000_000_000,
  tb: 1_000_000_000_000,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
};

/** Wandelt Docker-Speicherangaben wie „382.4MiB“ oder „2GiB“ verlustarm in Bytes um. */
export function parseDockerMemoryBytes(value: string): number {
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]+)\s*$/.exec(value);
  if (!match) return 0;
  const amount = Number(match[1]);
  const multiplier = memoryUnitMultiplier[match[2]!.toLowerCase()];
  if (!Number.isFinite(amount) || amount < 0 || !multiplier) return 0;
  return Math.round(amount * multiplier);
}

/** Parst Zeilen aus `docker stats --no-stream --format "{{.CPUPerc}}\t{{.MemUsage}}\t{{.PIDs}}"`. */
export function parseDockerStatsOutput(output: string): ChromiumBrowserInstanceMetric[] {
  const rows: ChromiumBrowserInstanceMetric[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const cpuMatch = /^([0-9]+(?:\.[0-9]+)?)%$/.exec(parts[0]!.trim());
    const cpuPercent = cpuMatch ? Math.round(Number(cpuMatch[1]) * 10) / 10 : 0;
    const [usageRaw, limitRaw] = parts[1]!.split('/').map((entry) => entry.trim());
    const memoryBytes = parseDockerMemoryBytes(usageRaw ?? '');
    const memoryLimitBytes = parseDockerMemoryBytes(limitRaw ?? '');
    const pidsValue = Number(parts[2]!.trim());
    const pids = Number.isInteger(pidsValue) && pidsValue >= 0 ? pidsValue : 0;
    rows.push({
      index: rows.length + 1,
      cpuPercent,
      memoryBytes,
      memoryLimitBytes,
      pids,
    });
  }
  return rows;
}

/** Liest verfügbare Host-Ressourcen (auf Linux inklusive `MemAvailable` aus `/proc/meminfo`). */
export async function readHostResources(): Promise<{
  hostCpuCores: number;
  hostLoad1m: number;
  hostMemoryTotalBytes: number;
  hostMemoryAvailableBytes: number;
}> {
  const hostMemoryTotalBytes = Math.max(0, Math.round(totalmem()));
  let hostMemoryAvailableBytes = Math.max(0, Math.round(freemem()));
  try {
    const meminfo = await readFile('/proc/meminfo', 'utf8');
    const availableMatch = /^MemAvailable:\s+([0-9]+)\s+kB$/m.exec(meminfo);
    if (availableMatch) {
      hostMemoryAvailableBytes = Math.min(hostMemoryTotalBytes, Number(availableMatch[1]) * 1024);
    }
  } catch {
    // Außerhalb von Linux greift der os.freemem()-Fallback.
  }
  const hostCpuCores = Math.max(1, cpus().length);
  const load = loadavg()[0] ?? 0;
  const hostLoad1m = Number.isFinite(load) && load >= 0 ? Math.round(load * 100) / 100 : 0;
  return {
    hostCpuCores,
    hostLoad1m,
    hostMemoryTotalBytes,
    hostMemoryAvailableBytes,
  };
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Validiert eine vom Host-Broker gelieferte Metrikantwort strikt vor Weiterleitung. */
export function parseChromiumPoolMetrics(value: unknown): ChromiumPoolMetrics {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Ungültige Browser-Leistungsdaten');
  const record = value as Record<string, unknown>;
  if (
    typeof record.measuredAt !== 'string' ||
    !Number.isFinite(Date.parse(record.measuredAt)) ||
    !isNonNegativeNumber(record.hostCapacity) ||
    !Number.isInteger(record.hostCapacity) ||
    record.hostCapacity < 1 ||
    record.hostCapacity > 8 ||
    !isNonNegativeNumber(record.activeBrowsers) ||
    !Number.isInteger(record.activeBrowsers) ||
    !isNonNegativeNumber(record.totalBrowserCpuPercent) ||
    !isNonNegativeNumber(record.totalBrowserMemoryBytes) ||
    !isNonNegativeNumber(record.hostCpuCores) ||
    !Number.isInteger(record.hostCpuCores) ||
    record.hostCpuCores < 1 ||
    !isNonNegativeNumber(record.hostLoad1m) ||
    !isNonNegativeNumber(record.hostMemoryTotalBytes) ||
    !isNonNegativeNumber(record.hostMemoryAvailableBytes) ||
    !Array.isArray(record.browsers) ||
    record.browsers.length > 16
  )
    throw new Error('Ungültige Browser-Leistungsdaten');

  const browsers: ChromiumBrowserInstanceMetric[] = record.browsers.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error('Ungültige Browser-Leistungsdaten');
    const item = entry as Record<string, unknown>;
    if (
      !isNonNegativeNumber(item.cpuPercent) ||
      !isNonNegativeNumber(item.memoryBytes) ||
      !isNonNegativeNumber(item.memoryLimitBytes) ||
      !isNonNegativeNumber(item.pids) ||
      !Number.isInteger(item.pids)
    )
      throw new Error('Ungültige Browser-Leistungsdaten');
    return {
      index: idx + 1,
      cpuPercent: item.cpuPercent,
      memoryBytes: item.memoryBytes,
      memoryLimitBytes: item.memoryLimitBytes,
      pids: item.pids,
    };
  });

  return {
    measuredAt: record.measuredAt,
    hostCapacity: record.hostCapacity,
    activeBrowsers: record.activeBrowsers,
    totalBrowserCpuPercent: record.totalBrowserCpuPercent,
    totalBrowserMemoryBytes: record.totalBrowserMemoryBytes,
    hostCpuCores: record.hostCpuCores,
    hostLoad1m: record.hostLoad1m,
    hostMemoryTotalBytes: record.hostMemoryTotalBytes,
    hostMemoryAvailableBytes: record.hostMemoryAvailableBytes,
    browsers,
  };
}
