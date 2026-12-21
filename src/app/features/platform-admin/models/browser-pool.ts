export const BROWSER_POOL_LIMITS = {
  min: 1,
  max: 8,
} as const;

export interface BrowserInstanceMetric {
  readonly index: number;
  readonly cpuPercent: number;
  readonly memoryBytes: number;
  readonly memoryLimitBytes: number;
  readonly pids: number;
}

export interface BrowserPoolMetrics {
  readonly measuredAt: string;
  readonly hostCapacity: number;
  readonly activeBrowsers: number;
  readonly totalBrowserCpuPercent: number;
  readonly totalBrowserMemoryBytes: number;
  readonly hostCpuCores: number;
  readonly hostLoad1m: number;
  readonly hostMemoryTotalBytes: number;
  readonly hostMemoryAvailableBytes: number;
  readonly browsers: readonly BrowserInstanceMetric[];
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseBrowserPoolMetrics(value: unknown): BrowserPoolMetrics {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Die Browser-Leistungsdaten sind ungültig.');
  const raw = value as Record<string, unknown>;
  const hostCapacity = nonNegativeNumber(raw['hostCapacity']);
  const activeBrowsers = nonNegativeNumber(raw['activeBrowsers']);
  const totalBrowserCpuPercent = nonNegativeNumber(raw['totalBrowserCpuPercent']);
  const totalBrowserMemoryBytes = nonNegativeNumber(raw['totalBrowserMemoryBytes']);
  const hostCpuCores = nonNegativeNumber(raw['hostCpuCores']);
  const hostLoad1m = nonNegativeNumber(raw['hostLoad1m']);
  const hostMemoryTotalBytes = nonNegativeNumber(raw['hostMemoryTotalBytes']);
  const hostMemoryAvailableBytes = nonNegativeNumber(raw['hostMemoryAvailableBytes']);
  if (
    typeof raw['measuredAt'] !== 'string' ||
    !Number.isFinite(Date.parse(raw['measuredAt'])) ||
    hostCapacity === null ||
    !Number.isInteger(hostCapacity) ||
    hostCapacity < BROWSER_POOL_LIMITS.min ||
    hostCapacity > BROWSER_POOL_LIMITS.max ||
    activeBrowsers === null ||
    !Number.isInteger(activeBrowsers) ||
    totalBrowserCpuPercent === null ||
    totalBrowserMemoryBytes === null ||
    hostCpuCores === null ||
    !Number.isInteger(hostCpuCores) ||
    hostCpuCores < 1 ||
    hostLoad1m === null ||
    hostMemoryTotalBytes === null ||
    hostMemoryAvailableBytes === null ||
    !Array.isArray(raw['browsers'])
  )
    throw new Error('Die Browser-Leistungsdaten sind ungültig.');

  const browsers: BrowserInstanceMetric[] = raw['browsers'].map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error('Die Browser-Leistungsdaten sind ungültig.');
    const item = entry as Record<string, unknown>;
    const cpuPercent = nonNegativeNumber(item['cpuPercent']);
    const memoryBytes = nonNegativeNumber(item['memoryBytes']);
    const memoryLimitBytes = nonNegativeNumber(item['memoryLimitBytes']);
    const pids = nonNegativeNumber(item['pids']);
    if (
      cpuPercent === null ||
      memoryBytes === null ||
      memoryLimitBytes === null ||
      pids === null ||
      !Number.isInteger(pids)
    )
      throw new Error('Die Browser-Leistungsdaten sind ungültig.');
    return {
      index: idx + 1,
      cpuPercent,
      memoryBytes,
      memoryLimitBytes,
      pids,
    };
  });

  return {
    measuredAt: raw['measuredAt'],
    hostCapacity,
    activeBrowsers,
    totalBrowserCpuPercent,
    totalBrowserMemoryBytes,
    hostCpuCores,
    hostLoad1m,
    hostMemoryTotalBytes,
    hostMemoryAvailableBytes,
    browsers,
  };
}

export function formatMemorySize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gib = bytes / 1024 ** 3;
  if (gib >= 1) return `${gib.toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`;
  const mib = bytes / 1024 ** 2;
  return `${Math.round(mib).toLocaleString('de-DE')} MB`;
}

export function hostMemoryUsedPercent(metrics: BrowserPoolMetrics): number {
  if (metrics.hostMemoryTotalBytes <= 0) return 0;
  const used = Math.max(0, metrics.hostMemoryTotalBytes - metrics.hostMemoryAvailableBytes);
  return Math.min(100, Math.round((used / metrics.hostMemoryTotalBytes) * 100));
}
