import type {
  AppNotification,
  NotificationCategory,
} from '../../../../../core/models/webhook.models';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
import {
  favoriteListingImageUrl,
  type VintedNotificationScope,
} from './marketplace-favorite-notifications';

export const vintedNotificationCategories = [
  { key: 'messages', label: 'Neue Nachrichten' },
  { key: 'offers', label: 'Preisvorschläge' },
  { key: 'orders', label: 'Bestellungen und Verkäufe' },
  { key: 'shipping', label: 'Versandlabel, Versand und Rückversand' },
  { key: 'ready_for_pickup', label: 'Sendung abholbereit' },
  { key: 'delivered', label: 'Sendung zugestellt' },
  { key: 'order_completed', label: 'Bestellung abgeschlossen' },
  { key: 'payments', label: 'Zahlungen und Rückerstattungen' },
  { key: 'feedback', label: 'Neue Bewertungen' },
  { key: 'other', label: 'Supportchat beendet und sonstige Vinted-Updates' },
] as const;
export type VintedNotificationCategory = (typeof vintedNotificationCategories)[number]['key'];
export type VintedNotificationCategorySettings = Readonly<
  Record<VintedNotificationCategory, boolean>
>;

export const vintedNotificationTitles = {
  message: 'Neue Nachricht',
  offer_received: 'Neuer Preisvorschlag',
  offer_rejected: 'Preisvorschlag abgelehnt',
  sale_sold: 'Artikel verkauft',
  purchase_created: 'Artikel gekauft',
  order_cancelled: 'Bestellung storniert',
  transaction_cancelled: 'Transaktion abgebrochen',
  item_relisted: 'Artikel wieder eingestellt',
  shipping_label_ready: 'Versandlabel verfügbar',
  shipment_sent: 'Sendung verschickt',
  ready_for_pickup: 'Sendung abholbereit',
  delivered: 'Sendung zugestellt',
  order_completed: 'Bestellung abgeschlossen',
  order_suspended: 'Bestellung unterbrochen',
  issue_reported: 'Problem gemeldet',
  refund_started: 'Rückerstattung eingeleitet',
  refund_completed: 'Rückerstattung abgeschlossen',
  refund_accepted: 'Rückerstattung angenommen',
  return_shipped: 'Rücksendung verschickt',
  feedback_received: 'Neue Bewertung',
  feedback_sent: 'Bewertung abgegeben',
  support_closed: 'Supportchat beendet',
  item_unavailable: 'Artikel nicht verfügbar',
  other_status: 'Status bei Vinted aktualisiert',
} as const;
export type VintedNotificationKind = keyof typeof vintedNotificationTitles;

export interface MessageNotificationSettings extends VintedNotificationScope {
  readonly enabled: boolean;
  readonly version: number;
  readonly categories?: VintedNotificationCategorySettings;
}
export interface MessageNotification {
  readonly id: string;
  readonly connectionId: string;
  readonly accountName: string;
  readonly observedAt: string;
  readonly read: boolean;
  readonly senderName: string | null;
  readonly itemImageUrl?: string;
  readonly conversationId: string;
  readonly eventKind:
    | 'message'
    | 'offer_request_message'
    | 'offer_rejected'
    | 'status_message'
    | 'action_message'
    | 'payment_message';
  readonly notificationKind?: VintedNotificationKind;
}
export interface MessageNotificationFeed {
  readonly workspaceId: string;
  readonly items: readonly MessageNotification[];
  readonly unreadCount: number;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MarketplaceResponseError();
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 1000 ||
    /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    throw new MarketplaceResponseError();
  return value;
}
function counter(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new MarketplaceResponseError();
  return value;
}
function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new MarketplaceResponseError();
  return value;
}

export function messageNotificationCategorySettings(
  settings: Pick<MessageNotificationSettings, 'enabled' | 'categories'>,
): VintedNotificationCategorySettings {
  return (
    settings.categories ?? {
      messages: settings.enabled,
      offers: settings.enabled,
      orders: settings.enabled,
      shipping: settings.enabled,
      ready_for_pickup: settings.enabled,
      delivered: settings.enabled,
      order_completed: settings.enabled,
      payments: settings.enabled,
      feedback: settings.enabled,
      other: settings.enabled,
    }
  );
}

export function parseMessageNotificationSettings(
  value: unknown,
  scope: VintedNotificationScope,
): MessageNotificationSettings {
  const settings = record(value);
  if (
    settings['workspaceId'] !== scope.workspaceId ||
    settings['connectionId'] !== scope.connectionId
  )
    throw new MarketplaceResponseError();
  const enabled = boolean(settings['enabled']);
  let categories = messageNotificationCategorySettings({ enabled });
  if (settings['categories'] !== undefined) {
    const source = record(settings['categories']);
    if (
      Object.keys(source).length !== vintedNotificationCategories.length ||
      Object.keys(source).some(
        (key) => !vintedNotificationCategories.some((category) => category.key === key),
      )
    )
      throw new MarketplaceResponseError();
    categories = {
      messages: boolean(source['messages']),
      offers: boolean(source['offers']),
      orders: boolean(source['orders']),
      shipping: boolean(source['shipping']),
      ready_for_pickup: boolean(source['ready_for_pickup']),
      delivered: boolean(source['delivered']),
      order_completed: boolean(source['order_completed']),
      payments: boolean(source['payments']),
      feedback: boolean(source['feedback']),
      other: boolean(source['other']),
    };
    if (categories.messages !== enabled) throw new MarketplaceResponseError();
  }
  return { ...scope, enabled, version: counter(settings['version']), categories };
}

export function parseMessageNotificationFeed(
  value: unknown,
  workspaceId: string,
): MessageNotificationFeed {
  const feed = record(value);
  if (
    feed['workspaceId'] !== workspaceId ||
    !Array.isArray(feed['items']) ||
    feed['items'].length > 50
  )
    throw new MarketplaceResponseError();
  const items = feed['items'].map((value): MessageNotification => {
    const item = record(value);
    const observedAt = text(item['observedAt']);
    const eventKind = item['eventKind'];
    const notificationKind = item['notificationKind'];
    if (
      !Number.isFinite(Date.parse(observedAt)) ||
      (eventKind === 'offer_rejected') !== (notificationKind === 'offer_rejected') ||
      (eventKind !== 'message' &&
        eventKind !== 'offer_request_message' &&
        eventKind !== 'offer_rejected' &&
        eventKind !== 'status_message' &&
        eventKind !== 'action_message' &&
        eventKind !== 'payment_message')
    )
      throw new MarketplaceResponseError();
    if (
      notificationKind !== undefined &&
      notificationKind !== null &&
      (typeof notificationKind !== 'string' ||
        !Object.hasOwn(vintedNotificationTitles, notificationKind) ||
        (eventKind === 'message') !== (notificationKind === 'message') ||
        (eventKind === 'offer_request_message') !== (notificationKind === 'offer_received'))
    )
      throw new MarketplaceResponseError();
    return {
      id: text(item['id']),
      connectionId: text(item['connectionId']),
      accountName: text(item['accountName']),
      observedAt,
      read: boolean(item['read']),
      senderName: item['senderName'] === null ? null : text(item['senderName']),
      conversationId: text(item['conversationId']),
      itemImageUrl: favoriteListingImageUrl(item['itemImageUrl']),
      eventKind,
      ...(notificationKind == null
        ? {}
        : { notificationKind: notificationKind as VintedNotificationKind }),
    };
  });
  const unreadCount = counter(feed['unreadCount']);
  if (
    unreadCount < items.filter((item) => !item.read).length ||
    new Set(items.map((item) => item.id)).size !== items.length
  )
    throw new MarketplaceResponseError();
  return { workspaceId, items, unreadCount };
}
/** Vinted liefert auch Verkaufs- und Versandstände als Gesprächsmeldung. */
const notificationCategories: Readonly<Record<VintedNotificationKind, NotificationCategory>> = {
  message: 'messages',
  offer_received: 'messages',
  offer_rejected: 'messages',
  sale_sold: 'sales',
  purchase_created: 'purchases',
  order_cancelled: 'sales',
  transaction_cancelled: 'sales',
  item_relisted: 'listings',
  shipping_label_ready: 'sales',
  shipment_sent: 'sales',
  ready_for_pickup: 'sales',
  delivered: 'sales',
  order_completed: 'sales',
  order_suspended: 'sales',
  issue_reported: 'sales',
  refund_started: 'sales',
  refund_completed: 'sales',
  refund_accepted: 'sales',
  return_shipped: 'sales',
  feedback_received: 'feedback',
  feedback_sent: 'feedback',
  support_closed: 'messages',
  item_unavailable: 'listings',
  other_status: 'messages',
};

export function messageNotificationToInbox(item: MessageNotification): AppNotification {
  const kind =
    item.notificationKind ??
    (item.eventKind === 'message'
      ? 'message'
      : item.eventKind === 'offer_request_message'
        ? 'offer_received'
        : 'other_status');
  const title = vintedNotificationTitles[kind];
  const sender = (kind === 'message' || kind === 'offer_received') && item.senderName;
  return {
    id: 'marketplace-message:' + item.id,
    type: kind === 'sale_sold' ? 'sale' : 'alert',
    ...(item.itemImageUrl ? { thumbnailUrl: item.itemImageUrl } : {}),
    category: notificationCategories[kind],
    title:
      kind === 'offer_rejected' && item.senderName
        ? item.senderName + ' hat deinen Preisvorschlag abgelehnt'
        : title + (sender ? ' von ' + sender : ''),
    message: 'Vinted-Konto: ' + item.accountName + '.',
    timestamp: item.observedAt,
    read: item.read,
    link: messageNotificationLink(item.connectionId, item.conversationId),
  };
}

export function messageNotificationLink(connectionId: string, conversationId: string): string {
  return (
    '/marketplaces/vinted/messages?connectionId=' +
    encodeURIComponent(connectionId) +
    '&conversationId=' +
    encodeURIComponent(conversationId)
  );
}
