import { createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { probeGermanExit } from './register-marketplace-cloud-ip.ts';

export type ChromiumProfileNetwork =
  { kind: 'direct' } | { kind: 'proxy'; server: string; username?: string; password?: string };

export interface LoginNetwork {
  cloudIpId: number | null;
  exitIpId: number | null;
  proxyProvider?: 'iproyal';
  exitAsn?: number;
  probe: 'matched' | 'different' | 'unavailable' | 'direct';
}

interface Options {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
  probe?: typeof probeGermanExit;
}

/** Nur Bestandsschlüssel verlassen den Worker. Die Stichprobe nutzt denselben Proxy ohne Browser-Cookies. */
export async function inspectLoginNetwork(
  network: ChromiumProfileNetwork,
  options: Options,
): Promise<LoginNetwork> {
  const result: LoginNetwork = { cloudIpId: null, exitIpId: null, probe: 'unavailable' };
  if (network.kind === 'direct') return { ...result, probe: 'direct' };
  const configured = new URL(network.server).hostname;
  const exit = await (options.probe ?? probeGermanExit)(network, 5000, true).catch(() => undefined);
  const observed = exit && isIPv4(exit.ip) ? exit.ip : undefined;
  const asn = exit?.asn;
  if (observed && typeof asn === 'number' && Number.isInteger(asn) && asn > 0 && asn < 2 ** 32)
    result.exitAsn = asn;
  if (observed && isIPv4(configured))
    result.probe = configured === observed ? 'matched' : 'different';

  const fingerprint = (ip: string) => createHash('sha256').update(ip).digest('hex');
  const expected = isIPv4(configured) ? fingerprint(configured) : undefined;
  const actual = observed ? fingerprint(observed) : undefined;
  const ids = [...new Set([expected, actual].filter(Boolean))];
  if (!ids.length) return result;
  const url = new URL('/rest/v1/marketplace_cloud_ips', options.supabaseUrl);
  url.searchParams.set('select', 'id,exit_ip_fingerprint,provider');
  url.searchParams.set('exit_ip_fingerprint', 'in.(' + ids.join(',') + ')');
  const response = await (options.fetch ?? fetch)(url, {
    headers: { apikey: options.serviceRoleKey, Authorization: 'Bearer ' + options.serviceRoleKey },
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return result;
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) return result;
  for (const row of rows) {
    if (!row || !Number.isSafeInteger(row.id) || row.id <= 0) continue;
    if (expected && row.exit_ip_fingerprint === expected) {
      result.cloudIpId = row.id;
      if (row.provider === 'iproyal') result.proxyProvider = 'iproyal';
    }
    if (actual && row.exit_ip_fingerprint === actual) result.exitIpId = row.id;
  }
  return result;
}
