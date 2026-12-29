/** Schlüssel, unter denen die Seitenvorbereitung ihre Abrufe an die geöffnete Vinted-Seite übergibt. */
export const vintedPreparedReadKeys = {
  negotiation: (workspaceId: string) => `vintedNegotiation:${workspaceId}`,
  favoriteMessages: (workspaceId: string) => `vintedFavoriteMessages:${workspaceId}`,
  automaticMessages: (workspaceId: string) => `vintedAutomaticMessages:${workspaceId}`,
  shippingSettings: (workspaceId: string) => `vintedShippingSettings:${workspaceId}`,
  favoriteNotifications: (workspaceId: string) => `vintedFavoriteNotifications:${workspaceId}`,
  messageNotifications: (workspaceId: string) => `vintedMessageNotifications:${workspaceId}`,
  publicationCategories: () => 'vintedPublicationCategories',
  categoryCatalog: (categoryId: number) => `vintedCategoryCatalog:${categoryId}`,
  listingDraft: (workspaceId: string, draftId: string) =>
    `vintedListingDraft:${workspaceId}:${draftId}`,
  publication: (connectionId: string, entryId: string) =>
    `vintedPublication:${connectionId}:${entryId}`,
  /** Ohne Artikelnummer gilt der Rabatt des Kontos für ein neues Inserat. */
  listingDiscount: (connectionId: string, itemId?: string) =>
    `vintedListingDiscount:${connectionId}:${itemId ?? 'new'}`,
  listingPhotoSource: (connectionId: string, itemId: string) =>
    `vintedListingPhotoSource:${connectionId}:${itemId}`,
  moderationArchive: () => 'vintedModerationArchive',
} as const;
