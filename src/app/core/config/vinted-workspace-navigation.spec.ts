import { describe, expect, it } from 'vitest';
import {
  VINTED_WORKSPACE_NAVIGATION,
  VINTED_WORKSPACE_NAVIGATION_GROUPS,
  isVintedNavigationActive,
  isVintedWorkspaceRoute,
} from './vinted-workspace-navigation';

describe('Vinted-Bereichsgrenzen', () => {
  it('ordnet Konten, Einstellungen und Mediathek vor den fachlichen Gruppen', () => {
    expect(VINTED_WORKSPACE_NAVIGATION.slice(0, 3).map((item) => item.label)).toEqual([
      'Konten',
      'Einstellungen',
      'Mediathek',
    ]);
    expect(VINTED_WORKSPACE_NAVIGATION_GROUPS.map((group) => group.label)).toEqual([
      'Konto',
      'Automatisierungen',
      'Feed',
    ]);
    expect(VINTED_WORKSPACE_NAVIGATION_GROUPS[0].items.map((item) => item.label)).toEqual([
      'Übersicht',
      'Postfach',
      'Kleiderschrank',
      'Verkäufe',
      'Versandscheine',
      'Inserat erstellen',
      'Entwürfe',
      'Statistik',
      'Verlauf',
    ]);
    expect(VINTED_WORKSPACE_NAVIGATION_GROUPS[1].items.map((item) => item.label)).toEqual([
      'Verhandlung',
      'Favoritennachrichten',
    ]);
    expect(VINTED_WORKSPACE_NAVIGATION_GROUPS[1].items.map((item) => item.icon)).toEqual([
      'handshake',
      'messageCircle',
    ]);
    expect(VINTED_WORKSPACE_NAVIGATION.slice(3)).toEqual(
      VINTED_WORKSPACE_NAVIGATION_GROUPS.flatMap((group) => group.items),
    );
  });
  it('führt Feed und Favoriten als eigenen Bereich mit genau einem aktiven Link', () => {
    const feed = VINTED_WORKSPACE_NAVIGATION_GROUPS.find((group) => group.id === 'feed');
    expect(feed?.items.map((item) => [item.label, item.path])).toEqual([
      ['Feed', '/marketplaces/vinted/feed'],
      ['Favoriten', '/marketplaces/vinted/feed/favorites'],
    ]);
    for (const path of ['/marketplaces/vinted/feed', '/marketplaces/vinted/feed/favorites']) {
      expect(
        feed?.items
          .filter((item) => isVintedNavigationActive(item.path, `${path}?sort=asc#list`))
          .map((item) => item.path),
      ).toEqual([path]);
    }
    expect(
      isVintedNavigationActive('/marketplaces/vinted/feed', '/marketplaces/vinted/feed-old'),
    ).toBe(false);
  });
  it('ordnet den Bewertungstab dem Bereich Übersicht zu', () => {
    expect(
      isVintedNavigationActive(
        '/marketplaces/vinted/overview',
        '/marketplaces/vinted/profile#reviews',
      ),
    ).toBe(true);
  });
  it('markiert die Statistik nicht als Kleiderschrank', () => {
    const url = '/marketplaces/vinted/statistics';
    expect(isVintedNavigationActive('/marketplaces/vinted/statistics', url)).toBe(true);
    expect(isVintedNavigationActive('/marketplaces/vinted/listings', url)).toBe(false);
  });
  it('behält Einrichtung außerhalb des täglichen Menüs', () => {
    expect(
      VINTED_WORKSPACE_NAVIGATION.some((item) => item.path === '/marketplaces/vinted/setup'),
    ).toBe(false);
  });
  it.each([
    ['/marketplaces/vinted?connectionId=account-a', true],
    ['/marketplaces/vinted/local-connect/account-a', true],
    ['/marketplaces/vinted/listings/account-a/item-a#details', true],
    ['/marketplaces/vinted-other', false],
    ['/vinted-bot', false],
    ['/marketplaces/ebay', false],
    ['/dashboard', false],
  ])('ordnet %s dem richtigen Menükontext zu', (url, expected) => {
    expect(isVintedWorkspaceRoute(url)).toBe(expected);
  });
  it('ordnet Details den Inseraten zu, ohne ähnlich benannte Routen einzuschließen', () => {
    expect(
      isVintedNavigationActive(
        '/marketplaces/vinted/listings',
        '/marketplaces/vinted/listings/new',
      ),
    ).toBe(false);
    expect(
      isVintedNavigationActive(
        '/marketplaces/vinted/listings/new',
        '/marketplaces/vinted/listings/new',
      ),
    ).toBe(true);
    expect(
      isVintedNavigationActive(
        '/marketplaces/vinted/listings',
        '/marketplaces/vinted/listings/account-a/item-a',
      ),
    ).toBe(true);
    expect(
      isVintedNavigationActive(
        '/marketplaces/vinted/listings',
        '/marketplaces/vinted/listings-other',
      ),
    ).toBe(false);
    expect(
      isVintedNavigationActive('/marketplaces/vinted/accounts', '/marketplaces/vinted?source=menu'),
    ).toBe(true);
  });
});
