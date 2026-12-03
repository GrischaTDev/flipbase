import type { MarketplaceListing } from './listing.js';

/**
 * Die Angaben eines Angebots, nach denen persönliche Feeds filtern.
 *
 * Ändert sich einer dieser Werte zwischen zwei Abrufen, kann ein vorher
 * unpassender Artikel jetzt zu einem Feed passen. Bilder, Verkäuferdaten und
 * der Kaufstatus gehören bewusst nicht dazu: Sie entscheiden nicht, ob ein
 * Artikel in einem Feed erscheint, und würden ihn sonst grundlos neu einreihen.
 */
export function listingFeedFingerprint(listing: MarketplaceListing): string {
  return JSON.stringify([
    listing.title,
    listing.itemPrice.amount,
    listing.itemPrice.currency,
    listing.brand,
    listing.size,
    listing.condition,
  ]);
}
