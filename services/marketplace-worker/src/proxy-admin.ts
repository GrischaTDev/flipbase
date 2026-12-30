import { verifiedAddress } from './customer-cloud-accounts.ts';
import type { IpRoyalCloudIpPurchase } from './iproyal-cloud-ip-purchase.ts';
import type { IpRoyalCloudIpRenewal } from './iproyal-cloud-ip-renewal.ts';

type Options = Parameters<typeof verifiedAddress>[0] & {
  purchase?: Pick<IpRoyalCloudIpPurchase, 'quote' | 'submit'>;
  renewal?: Pick<IpRoyalCloudIpRenewal, 'status' | 'reconcile'> &
    Partial<Pick<IpRoyalCloudIpRenewal, 'costSummary'>>;
  refresh?: () => Promise<void>;
};
const uuid = (v: unknown) =>
  typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const id = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;

export async function proxyAdmin(
  options: Options,
  actor: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { action, requestId, source, target, owner, setup, setups, price } = body;
  const { purchase, renewal } = options;
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const response = await (options.fetch ?? fetch)(
      new URL('/rest/v1/rpc/marketplace_proxy_admin', options.url),
      {
        method: 'POST',
        headers: {
          apikey: options.serviceRoleKey,
          Authorization: 'Bearer ' + options.serviceRoleKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_actor: actor, p_action: name, p_args: args }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error('Proxy-Auftrag nicht bestätigt');
    return response.json();
  };
  if (action === 'list') {
    const data = await rpc(action, {});
    return {
      canBuy: !!purchase && !!renewal,
      canManage: !!renewal,
      costs: renewal?.costSummary?.(data.ips) ?? null,
      history: data.history,
      ips: data.ips.map((row: Record<string, unknown>) => ({
        id: row['id'],
        owner: row['owner'],
        capacity: row['capacity'],
        created: row['created'],
        expires: row['expires'],
        enabled: row['enabled'],
        retired: row['retired'],
        managed: row['managed'],
        busy: row['busy'],
        accounts: row['accounts'],
        address: verifiedAddress(options, row),
        ...(renewal?.status(String(row['order_reference'])) ?? {
          renewal: null,
          paidUntil: null,
          tariffCents: null,
        }),
      })),
    };
  }
  if (!renewal) return { error: 'unavailable' };
  if (action === 'quote' || action === 'buy' || action === 'replace') {
    if (!purchase) return { error: 'unavailable' };
    const offer = await purchase.quote();
    if (typeof offer === 'string' || offer.priceCents <= 0) return { error: 'quote' };
    if (action === 'quote') return { price: offer.priceCents };
    if (
      !uuid(requestId) ||
      !uuid(owner) ||
      price !== offer.priceCents ||
      (action === 'replace' &&
        (!id(source) || !Array.isArray(setups) || setups.length > 10 || !setups.every(uuid)))
    )
      return { error: 'changed' };
    await rpc(action, {
      requestId,
      owner,
      price,
      ...(action === 'replace' ? { source, setups } : {}),
    });
    const result = await purchase.submit(offer.selection, false);
    if (result === 'purchase_failed') {
      await rpc('failed', { requestId });
      return { error: 'rejected' };
    }
    if (result === 'purchase_pending') return { error: 'uncertain' };
    await rpc('ordered', { requestId, orderId: result.orderId });
    // Der periodische Import übernimmt auch nach Neustart oder noch laufender Bereitstellung.
    void options.refresh?.().catch(() => undefined);
    return { pending: true };
  }
  if (
    typeof action !== 'string' ||
    !['disable', 'retire', 'enable', 'move'].includes(action) ||
    !uuid(requestId) ||
    !id(source) ||
    (owner !== null && !uuid(owner)) ||
    (action === 'move' && (!id(target) || !uuid(setup)))
  )
    return { error: 'invalid' };
  await rpc(action, { requestId, source, owner, ...(action === 'move' ? { target, setup } : {}) });
  if (action !== 'move') void renewal.reconcile().catch(() => undefined);
  return { pending: action === 'move' };
}
