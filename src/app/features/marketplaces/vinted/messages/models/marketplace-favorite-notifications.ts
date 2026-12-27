import type { AppNotification } from '../../../../../core/models/webhook.models';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';

export interface FavoriteNotificationListing {
  readonly entryId: string;
  readonly title: string;
  readonly imageUrl?: string;
  readonly previousFavorites: number;
  readonly favorites: number;
}
export interface FavoriteNotification {
  readonly id: string;
  readonly connectionId: string;
  readonly accountName: string;
  readonly observedAt: string;
  readonly read: boolean;
  readonly listings: readonly FavoriteNotificationListing[];
  readonly nativeFavorite?: NativeFavoriteTarget;
}

interface NativeFavoriteTarget {
  readonly itemId: string;
  readonly actorId: string;
  readonly actorName?: string;
  readonly actorAvatarUrl?: string;
  readonly conversationId?: string;
}
const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const nativeEventId = new RegExp(`^native:${uuid}$`, 'iu');
const conversationIdPattern = new RegExp(`^${uuid}$`, 'iu');
const externalId = /^[1-9][0-9]{0,31}$/u;

export interface FavoriteNotificationFeed {
  readonly workspaceId: string;
  readonly items: readonly FavoriteNotification[];
  readonly unreadCount: number;
}
export interface VintedNotificationScope {
  readonly workspaceId: string;
  readonly connectionId?: string;
}
export interface FavoriteNotificationSettings extends VintedNotificationScope {
  readonly enabled: boolean;
  readonly version: number;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MarketplaceResponseError();
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000 || /\p{Cc}/u.test(value))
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
export function favoriteListingImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}
export function parseFavoriteNotificationFeed(
  value: unknown,
  workspaceId: string,
): FavoriteNotificationFeed {
  const feed = record(value);
  if (
    feed['workspaceId'] !== workspaceId ||
    !Array.isArray(feed['items']) ||
    feed['items'].length > 50
  )
    throw new MarketplaceResponseError();
  const items = feed['items'].map((value): FavoriteNotification => {
    const item = record(value);
    const observedAt = text(item['observedAt']);
    if (
      !Number.isFinite(Date.parse(observedAt)) ||
      !Array.isArray(item['listings']) ||
      !item['listings'].length
    )
      throw new MarketplaceResponseError();
    const listings = item['listings'].map((value): FavoriteNotificationListing => {
      const listing = record(value);
      const previousFavorites = counter(listing['previousFavorites']);
      const favorites = counter(listing['favorites']);
      if (favorites <= previousFavorites) throw new MarketplaceResponseError();
      const imageUrl = favoriteListingImageUrl(listing['imageUrl']);
      return {
        entryId: text(listing['entryId']),
        title: text(listing['title']),
        previousFavorites,
        favorites,
        ...(imageUrl ? { imageUrl } : {}),
      };
    });
    const id = text(item['id']);
    const target = item['nativeFavorite'];
    let nativeFavorite: NativeFavoriteTarget | undefined;
    if (
      nativeEventId.test(id) &&
      listings.length === 1 &&
      target &&
      typeof target === 'object' &&
      !Array.isArray(target)
    ) {
      const { itemId, actorId, actorName, actorAvatarUrl, conversationId } = record(target);
      if (
        typeof itemId === 'string' &&
        externalId.test(itemId) &&
        typeof actorId === 'string' &&
        externalId.test(actorId) &&
        (conversationId == null ||
          (typeof conversationId === 'string' && conversationIdPattern.test(conversationId)))
      ) {
        const parsedName =
          typeof actorName === 'string' &&
          actorName.trim() &&
          actorName.length <= 120 &&
          !/\p{Cc}/u.test(actorName)
            ? actorName.trim()
            : undefined;
        const parsedAvatar = favoriteListingImageUrl(actorAvatarUrl);
        nativeFavorite = {
          itemId,
          actorId,
          ...(parsedName ? { actorName: parsedName } : {}),
          ...(parsedAvatar ? { actorAvatarUrl: parsedAvatar } : {}),
          ...(typeof conversationId === 'string' ? { conversationId } : {}),
        };
      }
    }
    return {
      id,
      connectionId: text(item['connectionId']),
      accountName: text(item['accountName']),
      observedAt,
      read: boolean(item['read']),
      listings,
      ...(nativeFavorite ? { nativeFavorite } : {}),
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
export function parseFavoriteNotificationSettings(
  value: unknown,
  scope: VintedNotificationScope,
): FavoriteNotificationSettings {
  const settings = record(value);
  if (
    settings['workspaceId'] !== scope.workspaceId ||
    settings['connectionId'] !== scope.connectionId
  )
    throw new MarketplaceResponseError();
  return { ...scope, enabled: boolean(settings['enabled']), version: counter(settings['version']) };
}
export function favoriteNotificationToInbox(item: FavoriteNotification): AppNotification {
  const listing = item.listings[0];
  const isSingle = item.listings.length === 1;
  const target = isSingle && nativeEventId.test(item.id) ? item.nativeFavorite : undefined;
  const fallbackInboxLink = `/marketplaces/vinted/messages?connectionId=${encodeURIComponent(item.connectionId)}`;
  return {
    id: `marketplace:${item.id}`,
    type: 'alert',
    title: isSingle
      ? `Artikel wurde favorisiert · ${item.accountName}`
      : `${item.listings.length} Artikel wurden favorisiert · ${item.accountName}`,
    message: isSingle ? listing.title : `${item.listings.length} Inserate wurden favorisiert.`,
    timestamp: item.observedAt,
    read: item.read,
    ...(isSingle && listing.imageUrl ? { thumbnailUrl: listing.imageUrl } : {}),
    ...(target?.conversationId
      ? {
          link: `/marketplaces/vinted/messages?connectionId=${encodeURIComponent(item.connectionId)}&conversationId=${encodeURIComponent(target.conversationId)}`,
        }
      : target
        ? {
            // Öffnet den Chat-Entwurf in Flipbase; vinted.de würde auf Mobilgeräten die Vinted-App starten.
            link: `/marketplaces/vinted/messages?connectionId=${encodeURIComponent(item.connectionId)}&favoriteId=${encodeURIComponent(item.id.slice('native:'.length))}`,
          }
        : { link: fallbackInboxLink }),
  };
}
