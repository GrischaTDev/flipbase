import { createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import type { ChromiumNetworkProfiles } from './chromium-network-profiles.ts';

interface Options {
  url: string;
  serviceRoleKey: string;
  networks: Pick<ChromiumNetworkProfiles, 'resolve'>;
  fetch?: typeof fetch;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function verifiedAddress(options: Options, row: Record<string, unknown>): string | null {
  if (typeof row['network_id'] !== 'string' || !row['verified_at']) return null;
  try {
    const network = options.networks.resolve(row['network_id']);
    if (network.kind !== 'proxy') return null;
    const ip = new URL(network.server).hostname;
    return isIPv4(ip) &&
      createHash('sha256').update(ip).digest('hex') === row['exit_ip_fingerprint']
      ? ip
      : null;
  } catch {
    // Bei einer fehlenden Bindung weder Verbindungsdaten noch Fehlermeldungen ausgeben.
    return null;
  }
}

/** Die Kundenliste erhält nur Summen. Erst die Einzelansicht löst die Netzwerkadresse auf. */
export async function customerCloudAccounts(options: Options, accountId?: string) {
  const url = new URL('/rest/v1/marketplace_cloud_ips', options.url);
  const columns = ['slot_owner_id', 'enabled', 'retired_after_ban_at', 'admin_retired_at'];
  if (accountId) columns.push('id', 'network_id', 'exit_ip_fingerprint', 'verified_at');
  columns.push(
    'marketplace_cloud_setups(requested_by,state,marketplace_connections(account_banned' +
      (accountId ? ',display_name' : '') +
      '))',
  );
  url.searchParams.set('select', columns.join(','));
  url.searchParams.set('slot_owner_id', accountId ? 'eq.' + accountId : 'not.is.null');
  url.searchParams.set('expires_at', 'gt.' + new Date().toISOString());
  url.searchParams.set('marketplace_cloud_setups.state', 'neq.cancelled');
  url.searchParams.set('order', 'id.asc');
  const unavailable = () => new Error('Cloud-Zuordnungen nicht verfügbar');
  const response = await (options.fetch ?? fetch)(url, {
    headers: { apikey: options.serviceRoleKey, Authorization: 'Bearer ' + options.serviceRoleKey },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw unavailable();
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw unavailable();
  const customers = new Map<string, { accounts: number; activeIps: number; totalIps: number }>();
  const addresses = [];
  for (const row of rows) {
    if (
      !record(row) ||
      typeof row['slot_owner_id'] !== 'string' ||
      !Array.isArray(row['marketplace_cloud_setups'])
    )
      throw unavailable();
    const owner = row['slot_owner_id'];
    if (accountId && owner !== accountId) throw unavailable();
    const retired = row['retired_after_ban_at'] !== null || row['admin_retired_at'] != null;
    const available = row['enabled'] === true && !retired;
    const accounts = [];
    let active = 0;
    for (const setup of row['marketplace_cloud_setups'] as unknown[]) {
      if (
        !record(setup) ||
        setup['requested_by'] !== owner ||
        !record(setup['marketplace_connections'])
      )
        throw unavailable();
      const connection = setup['marketplace_connections'];
      const banned = connection['account_banned'] === true;
      const connected = setup['state'] === 'completed';
      if (available && connected && !banned) active++;
      if (accountId) {
        const name = connection['display_name'];
        if (typeof name !== 'string') throw unavailable();
        accounts.push({
          name,
          status: banned
            ? 'banned'
            : setup['state'] === 'cleanup_pending'
              ? 'removing'
              : connected
                ? 'connected'
                : 'pending',
        });
      }
    }
    const totals = customers.get(owner) ?? { accounts: 0, activeIps: 0, totalIps: 0 };
    totals.totalIps++;
    totals.accounts += active;
    if (active) totals.activeIps++;
    customers.set(owner, totals);
    if (accountId)
      addresses.push({
        cloudIpId: Number.isSafeInteger(row['id']) ? row['id'] : null,
        ip: verifiedAddress(options, row),
        status: retired
          ? 'retired'
          : !available
            ? 'inactive'
            : active
              ? 'active'
              : accounts.length
                ? 'reserved'
                : 'free',
        accounts,
      });
  }
  if (accountId)
    return {
      addresses: addresses.sort(
        (a, b) => Number(b.status === 'active') - Number(a.status === 'active'),
      ),
      ...(customers.get(accountId) ?? { accounts: 0, activeIps: 0, totalIps: 0 }),
    };
  return { customers: Array.from(customers, ([id, { accounts }]) => ({ id, accounts })) };
}
