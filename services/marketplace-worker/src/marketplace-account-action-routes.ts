/** Kontoaktionen, die die App über die Browserschnittstelle anlegen darf. */
export const accountActionRoutes: Readonly<Record<string, string>> = {
  '/marketplace-browser/listings/price/save': 'price_save',
  '/marketplace-browser/listings/delete': 'listing_delete',
  '/marketplace-browser/listings/edit/read': 'listing_edit_read',
  '/marketplace-browser/listings/edit/save': 'listing_edit_save',
  '/marketplace-browser/listings/content/read': 'listing_content_read',
  '/marketplace-browser/listings/content/save': 'listing_content_save',
  '/marketplace-browser/listings/edit/intent': 'listing_edit_intent',
  '/marketplace-browser/listings/category/read': 'listing_category_read',
  '/marketplace-browser/conversations/read': 'conversations_read',
  '/marketplace-browser/profile/details/read': 'profile_details_read',
  '/marketplace-browser/profile/details/save': 'profile_details_save',
  '/marketplace-browser/profile/cities/read': 'profile_cities_read',
  '/marketplace-browser/profile/edit/read': 'profile_edit_read',
  '/marketplace-browser/profile/edit/save': 'profile_edit_save',
  '/marketplace-browser/shipping-labels/request': 'shipping_label_request',
};
