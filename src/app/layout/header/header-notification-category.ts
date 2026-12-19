import type { AppNotification, NotificationCategory } from '../../core/models/webhook.models';

export type NotificationCategoryFilter = NotificationCategory | 'all';

export const notificationCategoryLabels: readonly {
  readonly value: NotificationCategoryFilter;
  readonly label: string;
}[] = [
  { value: 'all', label: 'Alle Meldungen' },
  { value: 'sales', label: 'Verkäufe' },
  { value: 'messages', label: 'Nachrichten' },
  { value: 'favorites', label: 'Favoriten' },
  { value: 'feedback', label: 'Bewertungen' },
  { value: 'listings', label: 'Inserate' },
  { value: 'purchases', label: 'Einkäufe' },
  { value: 'system', label: 'System' },
];

/** Ordnet eine Meldung einer Auswahl zu; eine ausdrücklich gesetzte Art hat Vorrang. */
export function notificationCategory(
  entry: Pick<AppNotification, 'id' | 'type' | 'category'>,
): NotificationCategory {
  if (entry.category) return entry.category;
  if (entry.id.startsWith('community:')) return 'system';
  if (entry.id.startsWith('ebay-sale:')) return 'sales';
  if (entry.id.startsWith('marketplace-message:')) return 'messages';
  if (entry.id.startsWith('marketplace-feedback:')) return 'feedback';
  if (entry.id.startsWith('marketplace:')) return 'favorites';
  if (entry.type === 'sale') return 'sales';
  if (entry.type === 'purchase') return 'purchases';
  return 'system';
}
