import type { Tables, Json } from '../../core/models/supabase.types';
import type { ShippingOrder } from '../../core/models/fulfillment.models';
import type { VintedShippingLabel } from '../marketplaces/models/vinted-shipping-label';
import { vintedShippingLabelErrorMessage } from '../marketplaces/models/vinted-shipping-label';

export const defaultOptions = {
  auto_fetch: true,
  auto_request: false,
  prefer_print: true,
  allow_qr: true,
  sync_status: true,
  notify_issues: true,
};
export type ShippingOptions = typeof defaultOptions;
export interface ShippingAccount {
  id: string;
  workspace_id: string;
  display_name: string;
  external_account_id: string | null;
  execution_mode: string;
  status: string;
  account_banned: boolean;
  options: ShippingOptions;
}
export interface Shipment {
  id: string;
  number: string;
  title: string;
  image: string | null;
  count: number;
  platform: string;
  account: string;
  carrier: string;
  method: 'platform' | 'own' | 'pickup';
  stage: 'open' | 'transit' | 'delivered' | 'completed' | 'cancelled';
  status: string;
  deadline: string | null;
  due: number | null;
  date: string;
  issue: string | null;
  source?: { workspaceId: string; connectionId: string; id: string };
  action?: 'available' | 'order';
  pending?: boolean;
  label?: VintedShippingLabel;
  tracking?: string;
  recipient?: string;
  conversation?: string | null;
  lastUpdate?: string;
  providerStatus?: string | null;
  paused?: boolean;
}

const months = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];
// Vinted liefert auch Fristen ohne Jahr. Dezember und Januar müssen über den Jahreswechsel stimmen.
export function deadlineTime(raw: string | null, soldAt: string) {
  if (!raw) return null;
  if (/^\d{4}-\d\d-\d\dT/.test(raw)) return Date.parse(raw) || null;
  const match =
    /^(\d{1,2})\.?\s*([a-zä]+)\.?(?:\s+(\d{4}))?,?\s*(?:um\s*)?(\d{1,2}):(\d{2})/iu.exec(raw);
  if (!match) return null;
  const sold = new Date(soldAt);
  const month = months.indexOf(match[2].toLowerCase().slice(0, 3).replace('mrz', 'mär'));
  if (month < 0 || isNaN(sold.getTime())) return null;
  const year = match[3]
    ? Number(match[3])
    : sold.getFullYear() + (month === 0 && sold.getMonth() === 11 ? 1 : 0);
  const d = new Date(year, month, +match[1], +match[4], +match[5]);
  return d.getMonth() === month && +match[4] < 24 && +match[5] < 60 ? d.getTime() : null;
}
export function vintedShipment(
  row: Tables<'vinted_shipments'>,
  sale: { external_id: string; body: Json; sort_at: string },
  account: ShippingAccount,
  file?: VintedShippingLabel,
): Shipment {
  const data = sale.body;
  const field = (key: string) =>
    data && typeof data === 'object' && !Array.isArray(data) && typeof data[key] === 'string'
      ? data[key]
      : null;
  const shipmentId = field('shipmentId');
  const label =
    file &&
    file.transactionId === sale.external_id &&
    file.connectionId === account.id &&
    file.workspaceId === row.workspace_id &&
    (!shipmentId || file.shipmentId === shipmentId)
      ? file
      : undefined;
  const sent = row.sale_state === 'shipped',
    cancelled = ['cancelled', 'relisted'].includes(row.sale_state);
  const stage = cancelled
    ? 'cancelled'
    : row.sale_state === 'completed'
      ? 'completed'
      : /^(?:Zugestellt|Geliefert|Sendung zugestellt)[.!]?$/i.test(row.shipment_status ?? '')
        ? 'delivered'
        : sent
          ? 'transit'
          : 'open';
  const date = field('occurredAt') ?? sale.sort_at;
  const deadline = stage === 'open' ? field('shippingDeadline') : null;
  const pending = stage === 'open' && !label && row.label_pending;
  const action = field('shippingLabelAction');
  const connected =
    account.status === 'connected' && !account.account_banned && account.execution_mode === 'cloud';
  const liveState = field('saleState');
  const canRequest =
    connected &&
    !label &&
    !pending &&
    !cancelled &&
    row.issue !== 'outcome_unknown' &&
    ((stage === 'open' && liveState === 'sold') ||
      (stage === 'transit' && liveState === 'shipped' && action === 'available'));
  const problem =
    row.shipment_status === 'Problem gemeldet' || row.shipment_status === 'Rücksendung unterwegs';
  const issue = problem
    ? row.shipment_status
    : stage !== 'open' || label || pending
      ? null
      : liveState !== 'sold'
        ? 'Aktuellen Status übernehmen'
        : row.issue === 'outcome_unknown'
          ? 'Schein bei Vinted prüfen. Die Anforderung ist noch nicht bestätigt.'
          : row.issue === 'pending'
            ? 'Vinted hat den Schein noch nicht bereitgestellt.'
            : row.issue
              ? vintedShippingLabelErrorMessage(row.issue)
              : !connected
                ? account.execution_mode === 'local'
                  ? 'Versandschein direkt bei Vinted öffnen.'
                  : 'Vinted-Verbindung prüfen'
                : !action
                  ? 'Versandangaben bei Vinted prüfen'
                  : null;
  const status = cancelled
    ? 'Storniert'
    : stage === 'completed'
      ? 'Abgeschlossen'
      : stage === 'delivered'
        ? 'Zugestellt'
        : issue
          ? 'Zu prüfen'
          : stage === 'transit'
            ? row.shipment_status === 'Abholbereit'
              ? 'Abholbereit'
              : 'Unterwegs'
            : label
              ? 'Versandbereit'
              : pending
                ? 'In Bearbeitung'
                : action === 'available'
                  ? 'Schein verfügbar'
                  : 'Schein fehlt';
  return {
    id: row.sale_id,
    number: sale.external_id,
    title: field('title') || 'Vinted-Verkauf',
    image: field('imageUrl'),
    count:
      data && typeof data === 'object' && !Array.isArray(data) ? Number(data['itemCount']) || 1 : 1,
    platform: 'vinted',
    account: account.display_name,
    carrier: label?.carrierName ?? field('shippingCarrierName') ?? 'Vinted',
    method: 'platform',
    stage,
    status,
    deadline,
    due: deadlineTime(deadline, date),
    date,
    issue,
    source: { workspaceId: row.workspace_id, connectionId: row.connection_id, id: row.sale_id },
    action: canRequest && (action === 'available' || action === 'order') ? action : undefined,
    pending,
    label: cancelled ? undefined : label,
    providerStatus: row.shipment_status,
    conversation: field('externalConversationId'),
    lastUpdate: row.observed_at,
    paused: !account.options.sync_status,
  };
}
export function packOrder(order: ShippingOrder): Shipment {
  return {
    id: order.id,
    number: order.order_number,
    title: order.item_title,
    image: null,
    count: order.bundled_item_titles?.length || 1,
    platform: order.platform.toLowerCase(),
    account: 'Packtisch',
    method: order.carrier === 'pickup' ? 'pickup' : 'own',
    carrier: order.carrier === 'pickup' ? 'Abholung' : order.carrier?.toUpperCase() || 'Offen',
    stage:
      order.status === 'delivered' ? 'delivered' : order.status === 'shipped' ? 'transit' : 'open',
    status: {
      delivered: 'Zugestellt',
      shipped: 'Unterwegs',
      ready_to_pack: 'Zu verpacken',
      label_printed: 'Versandbereit',
    }[order.status],
    deadline: null,
    due: null,
    date: order.order_date,
    issue: null,
    tracking: order.tracking_number,
    recipient: order.customer?.name,
  };
}
