interface RenewalOptions {
  token: string;
  paymentMethodId: number;
  reportFailure?: (event: {
    inventoryId: number | null;
    action: 'read' | 'enable' | 'disable' | 'verify';
    status?: number;
  }) => void;
  url: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
}
export interface CloudIpRenewalResult {
  enabled: number;
  disabled: number;
  failed: number;
}
function record(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}
const unavailable = () => new Error('Cloud-IP-Verlängerung konnte nicht sicher geprüft werden.');
const orderPattern = /^[1-9][0-9]{0,15}$/;

/**
 * Eine genutzte IP verlängert sich automatisch, eine freigegebene läuft zum Ende der
 * bezahlten Zeit aus. Maßgeblich ist der Stand beim Anbieter, nicht eine eigene Kopie.
 */
export class IpRoyalCloudIpRenewal {
  private readonly observed = new Map<string, { renewal: boolean; paidUntil: string | null }>();
  status(order: string) {
    return this.observed.get(order) ?? null;
  }
  private pending?: Promise<CloudIpRenewalResult>;
  private readonly options: RenewalOptions;
  constructor(options: RenewalOptions) {
    if (
      !options.token.trim() ||
      !options.serviceRoleKey ||
      !Number.isSafeInteger(options.paymentMethodId) ||
      options.paymentMethodId < 1
    )
      throw unavailable();
    this.options = options;
  }

  reconcile(): Promise<CloudIpRenewalResult> {
    this.pending ??= this.synchronize()
      .catch(() => {
        // Anbieter- und Datenbankantworten können private Angaben enthalten.
        throw unavailable();
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }

  private async database(query: string): Promise<unknown[]> {
    const base = new URL(this.options.url);
    const response = await (this.options.fetch ?? fetch)(
      `${base.origin}${base.pathname.replace(/\/$/, '')}/rest/v1/${query}`,
      {
        headers: {
          apikey: this.options.serviceRoleKey,
          Authorization: `Bearer ${this.options.serviceRoleKey}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw unavailable();
    const rows: unknown = await response.json();
    if (!Array.isArray(rows) || rows.length > 128) throw unavailable();
    return rows;
  }

  private provider(path: string, body?: Record<string, unknown>): Promise<Response> {
    return (this.options.fetch ?? fetch)(`https://apid.iproyal.com/v1/reseller/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Access-Token': this.options.token, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  private async synchronize(): Promise<CloudIpRenewalResult> {
    const inventory = await this.database(
      'marketplace_cloud_ips?select=id,order_reference,retired_after_ban_at,expires_at,marketplace_cloud_setups(state,cloud_subscription_id,cloud_beta_subscriptions(paid_until,cancels_at,subscription_status))&provider=eq.iproyal&limit=129',
    );
    // Eine bezahlte IP, die noch auf ihre Kontoeinrichtung wartet, gilt als genutzt.
    const waiting = new Set(
      (
        await this.database(
          'marketplace_cloud_ip_purchases?select=provider_order_id&state=eq.ordered&limit=129',
        )
      ).map((purchase) => (record(purchase) ? purchase['provider_order_id'] : undefined)),
    );
    const result: CloudIpRenewalResult = { enabled: 0, disabled: 0, failed: 0 };
    for (const row of inventory) {
      if (
        !record(row) ||
        typeof row['order_reference'] !== 'string' ||
        !Array.isArray(row['marketplace_cloud_setups'])
      )
        throw unavailable();
      const reference = row['order_reference'];
      this.observed.delete(reference);
      // Von Hand eingetragene Bestellungen ohne Anbieterkennung bleiben unberührt.
      if (!orderPattern.test(reference) || !Number.isSafeInteger(Number(reference))) continue;
      const used =
        row['retired_after_ban_at'] === null &&
        (waiting.has(reference) ||
          row['marketplace_cloud_setups'].some((setup: unknown) => {
            if (
              !record(setup) ||
              setup['state'] === 'cancelled' ||
              setup['state'] === 'cleanup_pending'
            )
              return false;
            if (setup['cloud_subscription_id'] == null) return true;
            const booking = setup['cloud_beta_subscriptions'];
            if (
              !record(booking) ||
              !['active', 'past_due'].includes(String(booking['subscription_status']))
            )
              return false;
            const paidUntil = Date.parse(String(booking['paid_until']));
            const providerEnd = Date.parse(String(row['expires_at']));
            const cancelAt = booking['cancels_at']
              ? Date.parse(String(booking['cancels_at']))
              : Infinity;
            return Math.min(paidUntil, cancelAt) > Math.max(Date.now(), providerEnd);
          }));
      if (row['retired_after_ban_at'] !== null && typeof row['retired_after_ban_at'] !== 'string')
        throw unavailable();
      let action: 'read' | 'enable' | 'disable' | 'verify' = 'read';
      const fail = (status?: number) => {
        result.failed++;
        this.options.reportFailure?.({
          inventoryId: typeof row['id'] === 'number' ? row['id'] : null,
          action,
          status,
        });
      };
      try {
        const read = async () => {
          const response = await this.provider(`orders/${reference}`);
          const order: unknown = response.ok ? await response.json() : undefined;
          const settings = record(order) ? order['auto_extend_settings'] : undefined;
          if (
            !record(order) ||
            String(order['id']) !== reference ||
            order['status'] !== 'confirmed' ||
            order['is_test'] !== false ||
            order['product_name'] !== 'ISP Dedicated' ||
            order['quantity'] !== 1 ||
            !record(settings) ||
            typeof settings['is_enabled'] !== 'boolean'
          ) {
            fail(response.status);
            return undefined;
          }
          const expiry = order['expire_date'];
          this.observed.set(reference, {
            renewal: settings['is_enabled'],
            paidUntil:
              typeof expiry === 'string' && /^\d{4}-\d{2}-\d{2} /.test(expiry)
                ? expiry.slice(0, 10)
                : null,
          });
          return settings['is_enabled'];
        };
        const current = await read();
        if (current === undefined || current === used) continue;
        action = used ? 'enable' : 'disable';
        this.observed.delete(reference);
        const changed = await this.provider('orders/toggle-auto-extend', {
          order_id: Number(reference),
          is_enabled: used,
          // Auch beim Abschalten lehnt der Anbieter eine mitgesendete alte Zahlungsart ab.
          ...(used ? { payment_type: 'card', card_id: this.options.paymentMethodId } : {}),
        });
        if (!changed.ok) {
          fail(changed.status);
          continue;
        }
        action = 'verify';
        const confirmed = await read();
        if (confirmed === undefined) continue;
        if (confirmed !== used) fail();
        else if (used) result.enabled++;
        else result.disabled++;
      } catch {
        fail();
      }
    }
    return result;
  }
}
