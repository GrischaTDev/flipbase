import { setTimeout as delay } from 'node:timers/promises';
import type { PushWorkerConfig } from './config.ts';

const hour = 60 * 60 * 1000;
const retry = 5 * 60 * 1000;

interface CleanupRuntime {
  fetch: typeof fetch;
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<void>;
  log(message: string): void;
}

const workerRuntime: CleanupRuntime = {
  fetch,
  now: () => performance.now(),
  wait: (ms, signal) => delay(ms, undefined, { signal }),
  log: (message) => process.stderr.write(message),
};

// Die Datenbank koordiniert den Tageslauf über alle Instanzen hinweg.
// Push-Freigabe, Statusmeldungen und Bestellabgleich haben eigene Zeitpläne.
export async function runPrivacyCleanup(
  { supabaseUrl, serviceKey }: Pick<PushWorkerConfig, 'supabaseUrl' | 'serviceKey'>,
  shutdown: AbortSignal,
  runtime: CleanupRuntime = workerRuntime,
): Promise<void> {
  if (!supabaseUrl.trim() || !serviceKey.trim()) return;
  const url = supabaseUrl.replace(/\/$/u, '') + '/rest/v1/rpc/run_privacy_cleanup';
  while (!shutdown.aborted) {
    const started = runtime.now();
    let interval = hour;
    try {
      const response = await runtime.fetch(url, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: 'Bearer ' + serviceKey,
          'Content-Type': 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.any([shutdown, AbortSignal.timeout(60000)]),
        body: '{}',
      });
      const result: unknown = response.ok ? await response.json() : null;
      if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true)
        throw new Error();
    } catch {
      if (shutdown.aborted) return;
      runtime.log('Datenschutzprüfung fehlgeschlagen.\n');
      interval = retry;
    }
    try {
      await runtime.wait(Math.max(0, interval - (runtime.now() - started)), shutdown);
    } catch (error) {
      if (!shutdown.aborted) throw error;
    }
  }
}
