import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketplaceOverviewAccount } from '../../models/marketplace-overview.models';
import { MarketplaceOverviewStore } from '../../services/marketplace-overview.store';
import { MarketplaceListingsComponent } from './marketplace-listings.component';

const account = (connectionId: string) =>
  ({
    platform: 'vinted',
    workspaceId: 'ws-a',
    connectionId,
    displayName: connectionId,
    status: 'connected',
  }) as MarketplaceOverviewAccount;
const listing = (connectionId: string, externalId: string) => ({
  reference: { platform: 'vinted', workspaceId: 'ws-a', connectionId, externalId },
  title: connectionId + externalId,
  state: 'active',
});
const section = (connectionId: string, ids: readonly string[] | null) => ({
  account: account(connectionId),
  expanded: true,
  error: null,
  page: ids && { items: ids.map((id) => listing(connectionId, id)) },
});

describe('Alle Inserate', () => {
  const platforms = signal<readonly object[]>([]);
  const sections = signal<Record<string, object>>({});
  const titles = (page: MarketplaceListingsComponent) => {
    TestBed.tick();
    return page.results().map(({ item }) => item.title);
  };
  const open = () => TestBed.runInInjectionContext(() => new MarketplaceListingsComponent());

  beforeEach(() => {
    vi.useFakeTimers();
    platforms.set([
      { platform: 'vinted', accounts: [account('a'), account('b')], loading: false, error: null },
    ]);
    sections.set({ a: section('a', ['1', '2']), b: section('b', null) });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: MarketplaceOverviewStore,
          useValue: {
            platforms,
            section: ({ connectionId }: MarketplaceOverviewAccount) => sections()[connectionId],
            expand: vi.fn(),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('mischt die Konten erst, wenn beim Öffnen alle da sind, und behält die Liste danach', () => {
    const page = open();
    expect(titles(page)).toEqual([]);
    expect(page.loading()).toBe(true);
    sections.update((all) => ({ ...all, b: section('b', ['1', '2']) }));
    expect(titles(page)).toEqual(['a1', 'b1', 'a2', 'b2']);
    platforms.update(([group]) => [{ ...group, loading: true }]);
    expect(titles(page)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });

  it('wartet nicht dauerhaft auf ein sehr langsames Konto', () => {
    const page = open();
    expect(titles(page)).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(titles(page)).toEqual(['a1', 'a2']);
  });
});
