import type { AppNotification } from '../../core/models/webhook.models';

export type NotificationPlatform = 'vinted' | 'ebay' | 'kleinanzeigen';

export interface NotificationVisual {
  readonly platform: NotificationPlatform | null;
  readonly name: string;
  readonly logo: string | null;
}

/** Eine Tagesgruppe im Glockenfenster. */
export interface NotificationDay {
  readonly label: string;
  readonly entries: readonly AppNotification[];
}

/** Ermittelt den Marktplatz einer Benachrichtigung für das kleine Logo am Symbol. */
export function resolveNotificationVisual(
  notification: Pick<AppNotification, 'id' | 'title' | 'message' | 'link'>,
): NotificationVisual {
  // 1. Vinted-Erkennung: Marktplatz-IDs, Links oder Texte
  if (
    notification.id.startsWith('marketplace:') ||
    notification.id.startsWith('marketplace-feedback:') ||
    notification.id.startsWith('marketplace-message:') ||
    notification.link?.includes('/marketplaces/vinted/') ||
    /\bvinted\b/i.test(notification.title) ||
    /\bvinted\b/i.test(notification.message)
  ) {
    return {
      platform: 'vinted',
      name: 'Vinted',
      logo: '/images/platforms/vinted.svg',
    };
  }

  // 2. eBay-Erkennung
  if (
    notification.id.startsWith('ebay-sale:') ||
    notification.link?.includes('/sales/ebay/') ||
    notification.link?.includes('/marketplaces/ebay/') ||
    /\bebay\b/i.test(notification.title) ||
    /\bebay\b/i.test(notification.message)
  ) {
    return {
      platform: 'ebay',
      name: 'eBay',
      logo: '/images/platforms/ebay.svg',
    };
  }

  // 3. Kleinanzeigen-Erkennung
  if (
    notification.link?.includes('/marketplaces/kleinanzeigen/') ||
    /\bkleinanzeigen\b/i.test(notification.title) ||
    /\bkleinanzeigen\b/i.test(notification.message)
  ) {
    return {
      platform: 'kleinanzeigen',
      name: 'Kleinanzeigen',
      logo: '/images/platforms/kleinanzeigen.svg',
    };
  }

  return { platform: null, name: '', logo: null };
}

/** Uhrzeit der Meldung (HH:mm); den Tag nennt die Gruppenüberschrift. */
export function formatNotificationTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

/** Überschrift der Tagesgruppe: Heute, Gestern oder das Datum, mit Jahr nur außerhalb des laufenden Jahres. */
export function notificationDayLabel(timestamp: string, now = new Date()): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Ohne Datum';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return 'Heute';
  if (date.toDateString() === yesterday.toDateString()) return 'Gestern';
  return date.toLocaleDateString('de-DE', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** Fasst bereits absteigend sortierte Meldungen nach Tagen zusammen. */
export function groupNotificationsByDay(
  entries: readonly AppNotification[],
  now = new Date(),
): readonly NotificationDay[] {
  const days = new Map<string, AppNotification[]>();
  for (const entry of entries) {
    const label = notificationDayLabel(entry.timestamp, now);
    days.set(label, [...(days.get(label) ?? []), entry]);
  }
  return [...days].map(([label, rows]) => ({ label, entries: rows }));
}
