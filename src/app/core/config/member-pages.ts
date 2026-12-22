const marketPages: Record<string, readonly string[]> = {
  vinted: [
    'overview',
    'profile',
    'messages',
    'monitor',
    'listings',
    'sales',
    'shipping-labels',
    'listing-drafts',
    'statistics',
    'activity',
    'automatic-negotiation',
    'favorite-messages',
    'feed',
    'media',
  ],
  ebay: ['messages', 'listings', 'orders', 'statistics', 'fee-calculator'],
  kleinanzeigen: ['listings'],
};

export function isMemberPage(url: string, permissions: readonly string[]): boolean {
  const path = url.split(/[?#]/u)[0].replace(/\/$/u, '');
  if (path === '/settings' || path === '/settings/notifications') return true;
  if (path === '/fulfillment') return permissions.some((p) => Object.hasOwn(marketPages, p));
  if (/^\/(purchases|catalog|inventory|sales|sellers|listings)(\/|$)/u.test(path))
    return permissions.includes('inventory');
  if (/^\/(analytics|accounting|expenses)(\/|$)/u.test(path))
    return permissions.includes('finance');
  const [, section, market, page] = path.split('/');
  return (
    section === 'marketplaces' &&
    permissions.includes(market) &&
    Object.hasOwn(marketPages, market) &&
    (!page || marketPages[market].includes(page))
  );
}

export function memberHome(permissions: readonly string[]): string {
  for (const market of Object.keys(marketPages)) {
    if (permissions.includes(market)) return '/marketplaces/' + market + '/listings';
  }
  if (permissions.includes('inventory')) return '/sales';
  return permissions.includes('finance') ? '/accounting' : '/settings/notifications';
}
