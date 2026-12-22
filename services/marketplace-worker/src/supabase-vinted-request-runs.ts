import { randomUUID } from 'node:crypto';
import type { VintedReadAttempt, VintedReadPurpose } from './vinted-sync-direct-or-browser.ts';

interface RequestRunsOptions {
  url: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
}

/** Meldet Messwerte an die Administration. Ein Fehler hier ändert nie einen Abgleich. */
export class SupabaseVintedRequestRuns {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly request: typeof fetch;

  constructor(options: RequestRunsOptions) {
    this.baseUrl = options.url.replace(/\/$/, '');
    this.serviceRoleKey = options.serviceRoleKey;
    this.request = options.fetch ?? fetch;
  }

  async record(
    connectionId: string,
    attempts: readonly VintedReadAttempt[],
    purpose: VintedReadPurpose | 'shipping' = 'sync',
  ): Promise<void> {
    const label = await this.accountLabel(connectionId);
    const response = await this.request(`${this.baseUrl}/rest/v1/rpc/vinted_request_runs_record`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_runs: attempts.map((attempt) => ({
          run_key: `worker:${randomUUID()}`,
          started_at: new Date(attempt.startedAt).toISOString(),
          account_label: label,
          method: attempt.method,
          result: attempt.result,
          duration_ms: Math.max(0, Math.round(attempt.durationMs)),
          requests: attempt.steps,
          // Kurze Einzelabrufe bleiben dadurch aus dem Zeitvergleich der Abgleiche heraus.
          ...(purpose === 'sync'
            ? {}
            : {
                detail: {
                  anlass:
                    purpose === 'shipping'
                      ? 'Versandschein'
                      : purpose === 'conversation'
                        ? 'Chat geöffnet'
                        : 'Inserat geprüft',
                },
              }),
        })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error('Messwerte wurden nicht gespeichert');
  }

  private async accountLabel(connectionId: string): Promise<string> {
    const url = new URL('/rest/v1/marketplace_connections', this.baseUrl);
    url.searchParams.set('select', 'display_name');
    url.searchParams.set('id', `eq.${connectionId}`);
    const response = await this.request(url, {
      headers: this.headers(),
      signal: AbortSignal.timeout(10_000),
    });
    const rows: unknown = response.ok ? await response.json() : null;
    const name: unknown = Array.isArray(rows)
      ? (rows[0] as { display_name?: unknown } | undefined)?.display_name
      : null;
    return typeof name === 'string' && name.trim() ? name.slice(0, 120) : 'Unbekanntes Konto';
  }

  private headers(): Record<string, string> {
    return { apikey: this.serviceRoleKey, Authorization: `Bearer ${this.serviceRoleKey}` };
  }
}
