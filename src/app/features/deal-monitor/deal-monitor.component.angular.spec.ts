import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideRouter } from '@angular/router';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../core/services/auth.service';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { VintedBrandSearchService } from '../../core/services/vinted-brand-search.service';
import { VintedCategoryService } from '../../core/services/vinted-category.service';
import { DealMonitorComponent } from './deal-monitor.component';
import { DealBuyerSelection } from './services/deal-buyer-selection';
import { PersonalFeed } from './models/deal-monitor.model';
import {
  DealMonitorService,
  FEED_PLAN_REQUIRED_MESSAGE,
  FeedPlanRequiredError,
} from './services/deal-monitor.service';
import { feedPreparedReadKeys } from './services/feed-prepared-reads';

const pausedFeed: PersonalFeed = {
  id: 'feed-1',
  workspace_id: 'workspace-1',
  title: 'Ralph Lauren',
  catalog_id: null,
  brand: 'Ralph Lauren',
  brand_id: 88,
  search_text: null,
  price_from: null,
  price_to: 20,
  condition: null,
  audience: null,
  sizes: [],
  is_active: false,
  started_at: null,
};

describe('Persönliche Vinted-Feeds', () => {
  const workspace = signal<{ id: string } | null>(null);
  const currentUser = signal({ id: 'user-1' });
  const widescreen = signal(false);
  const setViewportLocked = vi.fn();
  const setForceFullWidth = vi.fn();
  const api = {
    personalFeeds: vi.fn(),
    save: vi.fn(),
    setActive: vi.fn(),
    delete: vi.fn(),
  };
  const confirm = vi.fn();
  let page: DealMonitorComponent;

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    workspace.set({ id: 'workspace-1' });
    currentUser.set({ id: 'user-1' });
    widescreen.set(false);
    TestBed.configureTestingModule({
      providers: [
        DealMonitorComponent,
        { provide: DealBuyerSelection, useValue: {} },
        { provide: AuthService, useValue: { currentUser } },
        { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
        {
          provide: PageLayoutService,
          useValue: { widescreen, setViewportLocked, setForceFullWidth },
        },
        { provide: DealMonitorService, useValue: api },
        { provide: ConfirmDialogService, useValue: { ask: confirm } },
      ],
    });
    TestBed.overrideComponent(DealMonitorComponent, { set: { template: '', imports: [] } });
    page = TestBed.inject(DealMonitorComponent);
    page.canMultiView.set(true);
  });

  afterEach(() => TestBed.resetTestingModule());

  it('behält den Feed samt offenen Dialogen bei erneuerter Sitzung desselben Nutzers', async () => {
    api.personalFeeds.mockResolvedValue([pausedFeed]);
    TestBed.tick();
    await Promise.resolve();
    expect(page.selectedFeed()?.id).toBe(pausedFeed.id);
    currentUser.set({ id: 'user-1' });
    TestBed.tick();
    expect(page.selectedFeed()?.id).toBe(pausedFeed.id);
    expect(api.personalFeeds).toHaveBeenCalledTimes(1);
    currentUser.set({ id: 'user-2' });
    TestBed.tick();
    expect(page.selectedFeed()).toBeUndefined();
  });

  it('behält gespeicherte Feeds bei einer Tarifsperre und lädt sie nach Freischaltung wieder', async () => {
    api.personalFeeds.mockRejectedValueOnce(new FeedPlanRequiredError());
    TestBed.tick();
    await Promise.resolve();
    expect(page.planRequired()).toBe(true);
    expect(page.error()).toBeNull();
    page.openEditor();
    expect(page.editorOpen()).toBe(false);
    expect(api.delete).not.toHaveBeenCalled();

    api.personalFeeds.mockResolvedValueOnce([pausedFeed]);
    await page.loadFeeds();
    expect(page.planRequired()).toBe(false);
    expect(page.selectedFeed()).toEqual(pausedFeed);
  });

  it.each([
    { answer: [pausedFeed], shown: ['feed-1'], planRequired: false },
    { answer: new FeedPlanRequiredError(), shown: [], planRequired: true },
  ])('zeigt die vorbereitete Antwort beim ersten Zeichnen ($planRequired)', async (expected) => {
    await TestBed.inject(PreparedReadService).prepare(
      feedPreparedReadKeys.feeds('workspace-1'),
      async () => expected.answer,
      () => true,
    );
    TestBed.tick();
    expect(page.loadingFeeds()).toBe(false);
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(expected.shown);
    expect(page.planRequired()).toBe(expected.planRequired);
    expect(api.personalFeeds).not.toHaveBeenCalled();
  });

  it('startet leer und wählt einen neu gespeicherten gestoppten Feed aus', async () => {
    api.personalFeeds.mockResolvedValueOnce([]);
    TestBed.tick();
    await Promise.resolve();
    expect(page.selectedFeed()).toBeUndefined();

    page.openEditor();
    api.save.mockResolvedValue(pausedFeed.id);
    api.personalFeeds.mockResolvedValueOnce([pausedFeed]);
    const { workspace_id, is_active, started_at, ...draft } = pausedFeed;
    await page.save({ ...draft, id: null });

    expect(api.save).toHaveBeenCalledWith(workspace_id, { ...draft, id: null });
    expect(page.editorOpen()).toBe(false);
    expect(page.selectedFeed()).toEqual({ ...pausedFeed, is_active, started_at });
  });

  it('startet und stoppt den ausgewählten Feed serverseitig', async () => {
    api.personalFeeds.mockResolvedValueOnce([pausedFeed]);
    TestBed.tick();
    await Promise.resolve();
    const running = { ...pausedFeed, is_active: true, started_at: '2026-11-22T21:31:00Z' };
    api.personalFeeds.mockResolvedValueOnce([running]).mockResolvedValueOnce([pausedFeed]);

    await page.toggle(pausedFeed);
    expect(page.selectedFeed()).toEqual(running);
    await page.toggle(running);

    expect(api.setActive.mock.calls).toEqual([
      ['workspace-1', pausedFeed.id, true],
      ['workspace-1', pausedFeed.id, false],
    ]);
    expect(page.selectedFeed()).toEqual(pausedFeed);
  });

  it('löscht nur einen bestätigten eigenen Feed', async () => {
    api.personalFeeds.mockResolvedValueOnce([pausedFeed]);
    TestBed.tick();
    await Promise.resolve();
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await page.remove(pausedFeed);
    expect(api.delete).not.toHaveBeenCalled();
    api.personalFeeds.mockResolvedValueOnce([]);
    localStorage.setItem(
      'flipbase:vinted-feed:live-filters:workspace-1:feed-1',
      JSON.stringify({ query: 'Polo', sizes: ['m'], minPrice: 10, maxPrice: null }),
    );
    await page.remove(pausedFeed);
    expect(api.delete).toHaveBeenCalledOnce();
    expect(api.delete).toHaveBeenCalledWith('workspace-1', pausedFeed.id);
    expect(page.selectedFeed()).toBeUndefined();
    expect(localStorage.getItem('flipbase:vinted-feed:live-filters:workspace-1:feed-1')).toBeNull();
  });

  it('verwirft die verspätete Feed-Liste des vorherigen Arbeitsbereichs', async () => {
    let finish!: (value: PersonalFeed[]) => void;
    api.personalFeeds
      .mockImplementationOnce(
        () =>
          new Promise<PersonalFeed[]>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce([]);
    TestBed.tick();
    workspace.set({ id: 'workspace-2' });
    TestBed.tick();
    finish([pausedFeed]);
    await Promise.resolve();
    expect(page.feeds()).toEqual([]);
  });

  it('lädt die persönlichen Feeds bei einem Benutzerwechsel im gleichen Arbeitsbereich neu', async () => {
    api.personalFeeds.mockResolvedValueOnce([pausedFeed]).mockResolvedValueOnce([]);
    TestBed.tick();
    await Promise.resolve();
    expect(page.selectedFeed()).toEqual(pausedFeed);
    currentUser.set({ id: 'user-2' });
    TestBed.tick();
    await Promise.resolve();
    expect(api.personalFeeds).toHaveBeenCalledTimes(2);
    expect(page.selectedFeed()).toBeUndefined();
  });

  it('zeigt mehrere Feeds nebeneinander und behält die Ansicht beim Pausieren', async () => {
    const second: PersonalFeed = {
      ...pausedFeed,
      id: 'feed-2',
      title: 'Test 1',
      is_active: true,
      started_at: '2026-11-23T22:00:00Z',
    };
    const firstActive: PersonalFeed = {
      ...pausedFeed,
      is_active: true,
      started_at: '2026-11-23T22:00:00Z',
    };
    localStorage.setItem('flipbase:vinted-feed:selected:workspace-1', 'feed-2');
    api.personalFeeds.mockResolvedValueOnce([firstActive, second]);
    TestBed.tick();
    await Promise.resolve();
    expect(page.selectedFeed()?.id).toBe('feed-2');
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['feed-2', 'feed-1']);
    expect(page.showColumns()).toBe(true);

    // Beim Pausieren eines Feeds bleibt die Nebeneinander-Ansicht erhalten.
    api.personalFeeds.mockResolvedValueOnce([pausedFeed, second]);
    await page.toggle(firstActive);
    expect(page.showColumns()).toBe(true);

    page.selectFeed(firstActive);
    expect(localStorage.getItem('flipbase:vinted-feed:selected:workspace-1')).toBe('feed-1');
  });

  it('blendet Feeds per Klick ohne Obergrenze ein und aus und springt per Fokus schnell hinein', async () => {
    const rows = ['a', 'b', 'c', 'd'].map((id): PersonalFeed => ({
      ...pausedFeed,
      id,
      title: `Feed ${id}`,
    }));
    api.personalFeeds.mockResolvedValueOnce(rows);
    TestBed.tick();
    await Promise.resolve();
    expect(page.effectiveViewMode()).toBe('multi');
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['a', 'b', 'c']);

    // Ein weiterer Klick blendet den vierten Feed direkt mit ein, ohne Tauschdialog.
    page.selectFeed(rows[3]);
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd']);
    expect(JSON.parse(localStorage.getItem('flipbase:vinted-feed:visible:workspace-1')!)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);

    // Ein Klick auf einen sichtbaren Feed blendet ihn nur aus, ohne ihn zu löschen.
    page.selectFeed(rows[1]);
    expect(api.delete).not.toHaveBeenCalled();
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['a', 'c', 'd']);

    // 1-Klick-Fokus zoomt auf genau einen Feed und erlaubt die Rückkehr zu den offenen Spalten.
    page.quickFocus(rows[2]);
    expect(page.effectiveViewMode()).toBe('focus');
    expect(page.cameFromMulti()).toBe(true);
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['c']);

    page.returnToMulti();
    expect(page.effectiveViewMode()).toBe('multi');
    expect(page.cameFromMulti()).toBe(false);
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['a', 'c', 'd']);

    // Die letzte Spalte bleibt immer stehen.
    page.selectFeed(rows[0]);
    page.selectFeed(rows[2]);
    page.selectFeed(rows[3]);
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['d']);
  });

  it('erzwingt auf Mobilgeräten den Fokus-Modus und wechselt per Select-Box', async () => {
    const rows = ['a', 'b', 'c', 'd'].map((id): PersonalFeed => ({
      ...pausedFeed,
      id,
      title: `Feed ${id}`,
    }));
    localStorage.setItem(
      'flipbase:vinted-feed:visible:workspace-1',
      JSON.stringify(['d', 'x', 'b']),
    );
    api.personalFeeds.mockResolvedValueOnce(rows);
    TestBed.tick();
    await Promise.resolve();
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['d', 'b']);

    page.canMultiView.set(false);
    expect(page.effectiveViewMode()).toBe('focus');
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['a']);
    expect(page.compactFeeds()).toBe(true);
    page.selectMobileFeed('c');
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['c']);

    // Zurück auf dem Desktop bleibt die Nebeneinander-Auswahl erhalten.
    page.canMultiView.set(true);
    expect(page.effectiveViewMode()).toBe('multi');
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['d', 'b']);
  });

  it('ergänzt einen neu gespeicherten Feed direkt in der Ansicht', async () => {
    const rows = ['a', 'b', 'c'].map((id): PersonalFeed => ({
      ...pausedFeed,
      id,
      title: `Feed ${id}`,
    }));
    api.personalFeeds.mockResolvedValueOnce(rows);
    TestBed.tick();
    await Promise.resolve();
    const created: PersonalFeed = { ...pausedFeed, id: 'new', title: 'Neu' };
    api.save.mockResolvedValue('new');
    api.personalFeeds.mockResolvedValueOnce([...rows, created]);
    const { workspace_id, is_active, started_at, ...draft } = created;
    await page.save({ ...draft, id: null });
    expect(page.shownFeeds().map(({ id }) => id)).toEqual(['a', 'b', 'c', 'new']);
  });

  it('markiert Feeds mit geänderter Kategorie, zeigt Zielgruppe als Badge und erzwingt volle Breite', async () => {
    const outdated: PersonalFeed = { ...pausedFeed, id: 'feed-old', catalog_id: 999999 };
    const valid: PersonalFeed = {
      ...pausedFeed,
      id: 'feed-ok',
      catalog_id: 5555,
      audience: 'women',
    };
    api.personalFeeds.mockResolvedValueOnce([outdated, valid]);
    Object.assign(api, {
      categories: vi.fn().mockResolvedValue([
        {
          id: 5555,
          parentId: 5496,
          title: 'Tücher & Schals',
          path: 'Modeaccessoires > Tücher & Schals',
        },
      ]),
    });
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(page.hasOutdatedCategory(outdated)).toBe(true);
    expect(page.hasOutdatedCategory(valid)).toBe(false);
    expect(page.feedBadges(valid)).toContain('Modeaccessoires > Tücher & Schals');
    expect(page.feedBadges(valid)).toContain('Damen');
    expect(setViewportLocked).toHaveBeenCalledWith(true);
    expect(setForceFullWidth).toHaveBeenCalledWith(true);
  });

  it('merkt sich den gewählten Kartenstil (Foto-Karten oder kompakte Liste) je Konto', async () => {
    api.personalFeeds.mockResolvedValueOnce([pausedFeed]);
    TestBed.tick();
    await Promise.resolve();
    expect(page.cardStyle()).toBe('photo');

    page.setCardStyle('list');
    expect(page.cardStyle()).toBe('list');
    expect(localStorage.getItem('flipbase:vinted-feed:card-style:workspace-1')).toBe('list');
  });
});

describe('Tarifhinweis am Feed-Einstieg', () => {
  let restore: () => void;
  beforeAll(async () => {
    restore = await prepareMarketplaceRendering([
      {
        type: DealMonitorComponent,
        path: 'src/app/features/deal-monitor/deal-monitor.component.ts',
      },
    ]);
  });
  afterAll(() => restore?.());
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt bei Standard den Tarifgrund mit Planlink und verhindert einen leeren Feed-Editor', async () => {
    TestBed.configureTestingModule({
      imports: [DealMonitorComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'workspace-1' }) },
        },
        { provide: PageLayoutService, useValue: { setViewportLocked: vi.fn() } },
        {
          provide: DealMonitorService,
          useValue: {
            personalFeeds: vi.fn().mockRejectedValue(new FeedPlanRequiredError()),
            categories: vi.fn().mockResolvedValue([]),
          },
        },
        { provide: ConfirmDialogService, useValue: {} },
      ],
    });
    TestBed.overrideProvider(DealBuyerSelection, { useValue: {} });
    const fixture = TestBed.createComponent(DealMonitorComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain(FEED_PLAN_REQUIRED_MESSAGE);
    expect(host.querySelector('a[href="/plans"]')?.textContent).toContain('Tarife ansehen');
    expect(host.textContent).not.toContain('Konto wird geladen …');
    expect(host.textContent).not.toContain('Noch keine Feeds');
    const newFeed = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Neuer Feed'),
    );
    expect(newFeed?.disabled).toBe(true);
    expect(host.querySelector('app-personal-feed-editor')).toBeNull();
  });
});

describe('Live-Abruf eines persönlichen Feeds', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('übergibt beim inkrementellen Abruf alle Parameter der aktuellen RPC-Signatur', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { items: [] }, error: null });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: { rpc } } },
        { provide: VintedBrandSearchService, useValue: {} },
        { provide: VintedCategoryService, useValue: {} },
      ],
    });
    const afterTime = '2026-11-22T21:30:00.000Z';
    await TestBed.inject(DealMonitorService).feed({
      workspace: 'workspace-1',
      watchlist: 'feed-1',
      afterTime,
      titleQuery: 'Polo',
      sizes: ['xxl'],
      minPrice: 10,
      maxPrice: 40,
    });
    expect(rpc).toHaveBeenCalledWith('sniper_feed_search', {
      p_workspace_id: 'workspace-1',
      p_watchlist_id: 'feed-1',
      p_brand: null,
      p_size: null,
      p_min_price: 10,
      p_max_price: 40,
      p_before_time: null,
      p_before_id: null,
      p_limit: 100,
      p_title_query: 'Polo',
      p_catalog_id: null,
      p_audience: null,
      p_sizes: ['xxl'],
      p_query_id: null,
      p_after_time: afterTime,
    });
  });
});
