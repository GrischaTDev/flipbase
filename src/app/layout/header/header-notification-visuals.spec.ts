import { describe, expect, it } from 'vitest';
import type { AppNotification } from '../../core/models/webhook.models';
import {
  messageNotificationToInbox,
  type VintedNotificationKind,
} from '../../features/marketplaces/vinted/messages/models/marketplace-message-notifications';
import { notificationCategory } from './header-notification-category';
import {
  formatNotificationTime,
  groupNotificationsByDay,
  resolveNotificationVisual,
} from './header-notification-visuals';

describe('header-notification-visuals', () => {
  describe('resolveNotificationVisual', () => {
    it('erkennt Vinted anhand von Marktplatz-Favoriten-IDs', () => {
      const visual = resolveNotificationVisual({
        id: 'marketplace:123',
        title: 'Artikel wurde favorisiert · Maike Vintage',
        message: 'Burberrys Schal',
        link: '/marketplaces/vinted/listings',
      });
      expect(visual.platform).toBe('vinted');
      expect(visual.logo).toBe('/images/platforms/vinted.svg');
    });

    it('erkennt Vinted anhand von Marktplatz-Feedback-IDs', () => {
      const visual = resolveNotificationVisual({
        id: 'marketplace-feedback:456',
        title: 'Neue Bewertung · Maike Vintage',
        message: 'Neue Vinted-Bewertung · 5 von 5 Sternen.',
      });
      expect(visual.platform).toBe('vinted');
      expect(visual.logo).toBe('/images/platforms/vinted.svg');
    });

    it('erkennt Vinted anhand von Marktplatz-Nachrichten-IDs', () => {
      const visual = resolveNotificationVisual({
        id: 'marketplace-message:789',
        title: 'Neuer Preisvorschlag · Maike Vintage',
        message: 'Neuer Preisvorschlag von ebruj.',
      });
      expect(visual.platform).toBe('vinted');
      expect(visual.logo).toBe('/images/platforms/vinted.svg');
    });

    it('erkennt Vinted bei Verkäufen auf Vinted', () => {
      const visual = resolveNotificationVisual({
        id: 'general-1',
        title: 'Neuer Verkauf: Vintage Jacke',
        message: 'Verkauft für 45,00 € auf Vinted. Reingewinn: +25,00 €.',
        link: '/sales',
      });
      expect(visual.platform).toBe('vinted');
      expect(visual.logo).toBe('/images/platforms/vinted.svg');
    });

    it('erkennt eBay bei Verkäufen oder Links auf eBay', () => {
      const visual = resolveNotificationVisual({
        id: 'general-2',
        title: 'Neuer Verkauf: Polo Shirt',
        message: 'Verkauft für 35,00 € auf eBay. Reingewinn: +18,50 €.',
        link: '/sales',
      });
      expect(visual.platform).toBe('ebay');
      expect(visual.logo).toBe('/images/platforms/ebay.svg');
    });

    it('erkennt Kleinanzeigen bei Verkäufen oder Links auf Kleinanzeigen', () => {
      const visual = resolveNotificationVisual({
        id: 'general-3',
        title: 'Neuer Verkauf: Sneaker',
        message: 'Verkauft für 60,00 € auf Kleinanzeigen. Reingewinn: +30,00 €.',
        link: '/sales',
      });
      expect(visual.platform).toBe('kleinanzeigen');
      expect(visual.logo).toBe('/images/platforms/kleinanzeigen.svg');
    });

    it('zeigt ohne Marktplatz kein Logo', () => {
      const visual = resolveNotificationVisual({
        id: 'alert-1',
        title: 'Marge unter Schwellenwert',
        message: 'Die Marge liegt unter 20%.',
      });
      expect(visual).toEqual({ platform: null, name: '', logo: null });
    });
  });

  it('formatiert die Uhrzeit zweistellig und ungültige Zeitstempel leer', () => {
    expect(formatNotificationTime(new Date(2026, 9, 9, 8, 7).toISOString())).toBe('08:07');
    expect(formatNotificationTime('invalid-date')).toBe('');
  });

  it('gruppiert nach Heute, Gestern und Datum, auch über den Jahreswechsel', () => {
    const now = new Date(2027, 0, 1, 12);
    const entry = (id: string, date: Date): AppNotification => ({
      id,
      type: 'sale',
      title: id,
      message: '',
      timestamp: date.toISOString(),
      read: true,
    });
    const days = groupNotificationsByDay(
      [
        entry('a', new Date(2027, 0, 1, 11)),
        entry('b', new Date(2027, 0, 1, 0, 1)),
        entry('c', new Date(2026, 11, 31, 23, 59)),
        entry('d', new Date(2026, 11, 30, 9)),
      ],
      now,
    );
    expect(days.map((day) => [day.label, day.entries.map((row) => row.id)])).toEqual([
      ['Heute', ['a', 'b']],
      ['Gestern', ['c']],
      ['30. Dezember 2026', ['d']],
    ]);
  });
});

describe('notificationCategory', () => {
  it.each([
    ['community:1', 'system', 'system'],
    ['ebay-sale:1', 'alert', 'sales'],
    ['marketplace-message:1', 'alert', 'messages'],
    ['marketplace-feedback:1', 'alert', 'feedback'],
    ['marketplace:native:1', 'alert', 'favorites'],
    ['uuid', 'sale', 'sales'],
    ['uuid', 'purchase', 'purchases'],
    ['uuid', 'alert', 'system'],
  ] as const)('ordnet %s (%s) der Auswahl %s zu', (id, type, expected) => {
    expect(notificationCategory({ id, type })).toBe(expected);
  });

  it('zeigt Verkaufsstände aus Vinted-Gesprächen unter Verkäufe', () => {
    const item = {
      id: '7',
      connectionId: 'a',
      accountName: 'Testkonto',
      observedAt: '2026-12-19T08:00:00Z',
      read: false,
      senderName: null,
      conversationId: 'c',
      eventKind: 'status_message' as const,
    };
    const category = (notificationKind: VintedNotificationKind) =>
      notificationCategory(messageNotificationToInbox({ ...item, notificationKind }));
    expect(category('sale_sold')).toBe('sales');
    expect(category('refund_completed')).toBe('sales');
    expect(category('feedback_received')).toBe('feedback');
    expect(category('offer_received')).toBe('messages');
  });
});
