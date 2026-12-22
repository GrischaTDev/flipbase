import type { Logger } from '../log.js';

const DEFAULT_FAILURE_REPORT_THRESHOLD = 3;

interface RetentionFailureInfo {
  errorName: string;
  code?: string;
  httpStatus?: number;
}

function classifyRetentionError(error: unknown): RetentionFailureInfo {
  const info: RetentionFailureInfo = {
    errorName:
      error instanceof Error && error.name && error.name !== 'Error'
        ? error.name.slice(0, 40)
        : 'Error',
  };
  if (error && typeof error === 'object') {
    const candidate = error as { code?: unknown; status?: unknown };
    if (typeof candidate.code === 'string' && /^[a-z0-9_.-]{1,32}$/i.test(candidate.code)) {
      info.code = candidate.code;
    }
    if (
      typeof candidate.status === 'number' &&
      Number.isInteger(candidate.status) &&
      candidate.status >= 100 &&
      candidate.status <= 599
    ) {
      info.httpStatus = candidate.status;
    }
  }
  return info;
}

function formatRetentionErrorMessage(info: RetentionFailureInfo): string {
  const details: string[] = [];
  if (info.code) details.push(`code=${info.code}`);
  if (info.httpStatus !== undefined) details.push(`http=${info.httpStatus}`);
  if (details.length === 0 && info.errorName !== 'Error') details.push(info.errorName);
  return details.length > 0
    ? `Alte Artikel konnten nicht bereinigt werden (${details.join(', ')}). Der Dienst versucht es erneut.`
    : 'Alte Artikel konnten nicht bereinigt werden. Der Dienst versucht es erneut.';
}

/**
 * Kleine Bereinigungspakete; einzelne kurzzeitige Aussetzer werden protokolliert,
 * im Systemzustand aber erst ab wiederholten Fehlversuchen in Folge gemeldet.
 */
export class ListingRetention {
  private nextAttemptAt = 0;
  private running = false;
  private consecutiveFailures = 0;
  error: string | null = null;

  constructor(
    private readonly purge: () => Promise<number>,
    private readonly log: Logger,
    private readonly clock: () => number = Date.now,
    private readonly failureReportThreshold = DEFAULT_FAILURE_REPORT_THRESHOLD,
  ) {}

  async runIfDue(): Promise<void> {
    if (this.running || this.clock() < this.nextAttemptAt) return;
    this.running = true;
    let retryDelayMs = 60_000;
    try {
      const deleted = await this.purge();
      this.consecutiveFailures = 0;
      this.error = null;
      // Volles Paket: Rueckstand im naechsten Sammeltakt weiter abbauen.
      // Sonst koennte der Zulauf schneller sein als ein Paket pro Minute.
      if (deleted >= 1000) retryDelayMs = 0;
      if (deleted > 0) this.log.info('listings_expired', { deleted });
    } catch (error) {
      this.consecutiveFailures += 1;
      const info = classifyRetentionError(error);
      const message = formatRetentionErrorMessage(info);
      if (this.consecutiveFailures >= this.failureReportThreshold) {
        this.error = message;
      }
      this.log.error('listing_retention_failed', {
        reason: message,
        consecutiveFailures: this.consecutiveFailures,
        errorName: info.errorName,
        ...(info.code ? { code: info.code } : {}),
        ...(info.httpStatus !== undefined ? { httpStatus: info.httpStatus } : {}),
      });
    } finally {
      this.nextAttemptAt = this.clock() + retryDelayMs;
      this.running = false;
    }
  }
}
