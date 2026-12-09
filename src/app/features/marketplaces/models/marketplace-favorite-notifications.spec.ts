import { describe, expect, it } from 'vitest';
import {
  parseFavoriteNotificationFeed,
  parseFavoriteNotificationSettings,
  favoriteNotificationToInbox,
} from './marketplace-favorite-notifications';

const item = {
  id: '7',
  connectionId: 'account-a',
  accountName: 'Mein Konto',
  observedAt: '2026-10-01T12:00:00Z',
  read: false,
  listings: [{ entryId: 'listing-a', title: 'Schal', previousFavorites: 0, favorites: 2 }],
};
describe('Gespeicherte Favoritenmeldungen', () => {
  it('behält den echten Gesamtzähler jenseits der geladenen Seite', () => {
    const feed = parseFavoriteNotificationFeed(
      { workspaceId: 'workspace-a', items: [item], unreadCount: 67 },
      'workspace-a',
    );
    expect(feed.unreadCount).toBe(67);
    expect(feed.items[0].listings[0].favorites).toBe(2);
  });
  it('verwirft einen Feed aus einem fremden Workspace', () => {
    expect(() =>
      parseFavoriteNotificationFeed(
        { workspaceId: 'other', items: [item], unreadCount: 1 },
        'workspace-a',
      ),
    ).toThrow();
  });
  it.each([null, -1, 1.5, Number.POSITIVE_INFINITY])(
    'verwirft unbekannte oder ungültige Zähler: %s',
    (favorites) => {
      expect(() =>
        parseFavoriteNotificationFeed(
          {
            workspaceId: 'workspace-a',
            items: [{ ...item, listings: [{ ...item.listings[0], favorites }] }],
            unreadCount: 1,
          },
          'workspace-a',
        ),
      ).toThrow();
    },
  );
  it('erstellt einen kontogebundenen Inseratlink und keinen externen Link', () => {
    expect(favoriteNotificationToInbox(item)).toMatchObject({
      id: 'marketplace:7',
      title: 'Artikel wurde favorisiert · Mein Konto',
      message: 'Schal',
      link: '/marketplaces/vinted/listings/account-a/listing-a',
    });
  });
  it('zeigt bei einer Einzelmeldung das Artikelbild statt des Vinted-Logos', () => {
    const listing = { ...item.listings[0], imageUrl: 'https://images.vinted.net/schal.jpg' };
    expect(favoriteNotificationToInbox({ ...item, listings: [listing] }).thumbnailUrl).toBe(
      listing.imageUrl,
    );
  });
  it('behält eine Meldung lesbar, wenn das Artikelbild fehlt oder ungültig ist', () => {
    const feed = parseFavoriteNotificationFeed(
      {
        workspaceId: 'workspace-a',
        items: [{ ...item, listings: [{ ...item.listings[0], imageUrl: 'javascript:alert(1)' }] }],
        unreadCount: 1,
      },
      'workspace-a',
    );
    expect(favoriteNotificationToInbox(feed.items[0]).thumbnailUrl).toBeUndefined();
  });
  it('fasst mehrere Inserate in einer Kontoansicht zusammen', () => {
    const inbox = favoriteNotificationToInbox({
      ...item,
      listings: [item.listings[0], { ...item.listings[0], entryId: 'listing-b', title: 'Hose' }],
    });
    expect(inbox.title).toBe('2 Artikel wurden favorisiert · Mein Konto');
    expect(inbox.message).toContain('2 Inserate');
    expect(inbox.link).toBe('/marketplaces/vinted/listings?connectionId=account-a');
  });
  it('öffnet bei einem belegten Einzelfavoriten das passende importierte Gespräch', () => {
    const inbox = favoriteNotificationToInbox(
      parseFavoriteNotificationFeed(
        {
          workspaceId: 'workspace-a',
          unreadCount: 1,
          items: [
            {
              ...item,
              id: 'native:a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
              nativeFavorite: {
                itemId: '42',
                actorId: '73',
                conversationId: 'c43bc2e8-f2d5-4f2d-97d7-e0c82166d3a8',
              },
            },
          ],
        },
        'workspace-a',
      ).items[0],
    );
    expect(inbox.link).toBe(
      '/marketplaces/vinted/messages?connectionId=account-a&conversationId=c43bc2e8-f2d5-4f2d-97d7-e0c82166d3a8',
    );
    expect(inbox.vintedFavoriteChatUrl).toBeUndefined();
  });
  it('leitet einen belegten Favoriten ohne importierten Chat an die native Vinted-Ansicht', () => {
    const inbox = favoriteNotificationToInbox(
      parseFavoriteNotificationFeed(
        {
          workspaceId: 'workspace-a',
          unreadCount: 1,
          items: [
            {
              ...item,
              id: 'native:a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
              nativeFavorite: { itemId: '42', actorId: '73' },
            },
          ],
        },
        'workspace-a',
      ).items[0],
    );
    expect(inbox.link).toBeUndefined();
    expect(inbox.vintedFavoriteChatUrl).toBe(
      'https://www.vinted.de/items/42/want_it/new?offering_id=73',
    );
  });
  it('springt bei ungültigen Favoritendetails nicht zu fremden Links', () => {
    const inbox = favoriteNotificationToInbox(
      parseFavoriteNotificationFeed(
        {
          workspaceId: 'workspace-a',
          unreadCount: 1,
          items: [
            {
              ...item,
              id: 'native:a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
              nativeFavorite: {
                itemId: '42',
                actorId: '73&other=1',
                conversationId: '//other.example',
              },
            },
          ],
        },
        'workspace-a',
      ).items[0],
    );
    expect(inbox.link).toBe('/marketplaces/vinted/listings/account-a/listing-a');
    expect(inbox.vintedFavoriteChatUrl).toBeUndefined();
  });
  it('prüft Kontozuordnung und Einstellungsfassung', () => {
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    expect(
      parseFavoriteNotificationSettings({ ...scope, enabled: true, version: 0 }, scope),
    ).toEqual({ ...scope, enabled: true, version: 0 });
    expect(() =>
      parseFavoriteNotificationSettings(
        { ...scope, connectionId: 'foreign', enabled: true, version: 0 },
        scope,
      ),
    ).toThrow();
  });
});
