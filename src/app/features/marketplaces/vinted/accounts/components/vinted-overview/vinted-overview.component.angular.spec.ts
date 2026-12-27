import { VintedAccountHeaderComponent } from '../vinted-account-header/vinted-account-header.component';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceSnapshot } from '../../../../shared/models/marketplace-read.models';
import {
  parseMarketplacePage,
  parseMarketplaceSnapshot,
} from '../../../../shared/models/marketplace-response';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { MarketplaceApiService } from '../../../../shared/services/marketplace-api.service';
import { VintedAccountViewService } from '../../services/vinted-account-view.service';
import { VintedListFirstPages } from '../../services/vinted-list-first-pages';
import { SupabaseService } from '../../../../../../core/services/supabase.service';
import { SummaryMetricComponent } from '../../../../../../shared/components/summary-metric/summary-metric.component';
import { VintedRatingComponent } from '../vinted-rating/vinted-rating.component';
import { VintedWalletBalanceComponent } from '../vinted-wallet-balance/vinted-wallet-balance.component';
import { VintedOverviewComponent } from './vinted-overview.component';

const scope = { workspaceId: 'workspace-1', connectionId: 'connection-1' };
const otherScope = { ...scope, connectionId: 'connection-2' };
const emptyPage = { items: [], total: 0, nextCursor: null };
const entry = (id: string, occurredAt: string | null = null) => ({
  ...scope,
  id,
  title: id,
  occurredAt,
  price: null,
  unread: null,
  metrics: {},
});
function snapshot(overrides: Record<string, unknown> = {}): MarketplaceSnapshot {
  return parseMarketplaceSnapshot(
    {
      ...scope,
      profile: null,
      publications: emptyPage,
      conversations: emptyPage,
      sales: emptyPage,
      activity: emptyPage,
      ...overrides,
    },
    scope,
  );
}

describe('VintedOverviewComponent', () => {
  let fixture: ComponentFixture<VintedOverviewComponent>;
  let resetBindings: (() => void) | undefined;
  const accountSnapshot = signal<MarketplaceSnapshot | null>(null);
  const localInboxUnavailable = signal(false);
  const localSalesUnavailable = signal(false);
  const showAllAccounts = signal(false);
  const readVintedList = vi.fn<MarketplaceApiService['readVintedList']>();
  const readAccountPreview = vi.fn<MarketplaceApiService['readAccountPreview']>();
  const accountList = () => [
    { ...scope, displayName: 'Konto A', executionMode: 'cloud', status: 'connected' },
    { ...otherScope, displayName: 'Konto B', executionMode: 'cloud', status: 'connected' },
  ];
  const connections = signal(accountList());
  const wallet = (connectionId: string, available: number, pending: number) => ({
    connection_id: connectionId,
    available_cents: available,
    pending_cents: pending,
    currency: 'EUR',
    payout_allowed: true,
    observed_at: '2026-12-04T10:00:00.000Z',
  });
  let walletRows: unknown[] = [];
  const supabase = { client: { rpc: async () => ({ data: walletRows, error: null }) } };
  const selectedConnection = signal({ ...scope, displayName: 'Konto A' });

  beforeAll(async () => {
    resetBindings = await prepareMarketplaceRendering([
      {
        type: VintedAccountHeaderComponent,
        path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-account-header/vinted-account-header.component.ts',
      },
      { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
      { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
      { type: CardComponent, path: 'src/app/shared/components/card/card.component.ts' },
      {
        type: ProductThumbnailComponent,
        path: 'src/app/shared/components/product-thumbnail/product-thumbnail.component.ts',
      },
      {
        type: VintedRatingComponent,
        path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-rating/vinted-rating.component.ts',
      },
      {
        type: SummaryMetricComponent,
        path: 'src/app/shared/components/summary-metric/summary-metric.component.ts',
      },
      {
        type: VintedWalletBalanceComponent,
        path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-wallet-balance/vinted-wallet-balance.component.ts',
      },
      {
        type: VintedOverviewComponent,
        path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-overview/vinted-overview.component.ts',
      },
    ]);
  });
  afterAll(() => resetBindings?.());

  beforeEach(async () => {
    TestBed.resetTestingModule();
    accountSnapshot.set(snapshot());
    localInboxUnavailable.set(false);
    localSalesUnavailable.set(false);
    showAllAccounts.set(false);
    connections.set(accountList());
    walletRows = [];
    readVintedList.mockReset();
    readAccountPreview.mockReset().mockImplementation(async (accountScope) => ({
      workspaceId: accountScope.workspaceId,
      connectionId: accountScope.connectionId,
      profile: null,
      publicationCount: 0,
      saleCount: 0,
    }));
    await TestBed.configureTestingModule({
      imports: [VintedOverviewComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: scope.workspaceId }) },
        },
        { provide: VintedAccountViewService, useValue: { showAllAccounts } },
        { provide: SupabaseService, useValue: supabase },
        { provide: MarketplaceApiService, useValue: { readVintedList, readAccountPreview } },
        {
          provide: MarketplaceAccountStore,
          useValue: {
            snapshot: accountSnapshot,
            localInboxUnavailable,
            localSalesUnavailable,
            canManage: signal(true),
            connections,
            selectedConnection,
            selectionVersion: signal(0),
            vintedListFirstPages: new VintedListFirstPages(),
            observeCombinedImports: () => () => undefined,
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(VintedOverviewComponent);
  });

  async function settle() {
    for (let pass = 0; pass < 3; pass++) {
      fixture.detectChanges();
      await fixture.whenStable();
      for (let step = 0; step < 8; step++) await Promise.resolve();
    }
    fixture.detectChanges();
  }

  it('zeigt Guthaben und ausstehenden Betrag des gewählten Kontos', async () => {
    accountSnapshot.set(
      snapshot({
        profile: {
          ...scope,
          username: 'shop',
          displayName: 'Mein Shop',
          feedbackCount: null,
          feedbackReputation: null,
        },
      }),
    );
    walletRows = [wallet(scope.connectionId, 1250, 11500)];
    const header = TestBed.createComponent(VintedAccountHeaderComponent);
    header.componentRef.setInput('canManageAccount', true);
    header.componentRef.setInput('account', { ...accountList()[0], externalAccountId: '1234' });
    header.componentRef.setInput('profile', accountSnapshot()?.profile);
    header.detectChanges();
    await vi.waitFor(() => {
      header.detectChanges();
      expect(header.nativeElement.querySelector('[data-wallet-available]')?.textContent).toMatch(
        /12[.,]50/,
      );
    });
    header.detectChanges();
    const element = header.nativeElement as HTMLElement;
    expect(element.querySelector('a[href="https://www.vinted.de/member/1234"]')).not.toBeNull();
    expect(element.querySelector('button[aria-label="Profilbild ändern"]')).not.toBeNull();
    expect(element.querySelector('[data-wallet-payout]')).not.toBeNull();
    header.componentRef.setInput('canManageAccount', false);
    header.detectChanges();
    expect(element.querySelector('[data-wallet-available]')?.textContent).toMatch(/12[.,]50/);
    expect(element.querySelector('[data-wallet-pending]')?.textContent).toMatch(/115[.,]00/);
    expect(element.querySelector('[data-wallet-payout]')).toBeNull();
    expect(element.querySelector('app-vinted-profile-editor')).toBeNull();
    expect(element.querySelector('button[aria-label="Profilbild ändern"]')).toBeNull();
    header.componentRef.setInput('canManageAccount', true);
    header.componentRef.setInput('account', { ...accountList()[0], accountBanned: true });
    header.detectChanges();
    expect(element.querySelector('app-vinted-profile-editor')).toBeNull();
    header.componentRef.setInput('account', { ...accountList()[0], executionMode: 'local' });
    header.detectChanges();
    expect(element.querySelector('button[aria-label="Profilbild ändern"]')).toBeNull();
    expect(element.querySelector('[data-wallet-available]')?.textContent).toMatch(/12[.,]50/);
    expect(element.querySelector('[data-wallet-pending]')?.textContent).toMatch(/115[.,]00/);
    expect(element.querySelector('[data-wallet-total-available]')).toBeNull();
  });

  it('zeigt bei allen Konten Geldbeutel je Karte und die Summe', async () => {
    showAllAccounts.set(true);
    readVintedList.mockResolvedValue({ ...emptyPage, filterCounts: {} });
    walletRows = [
      wallet(scope.connectionId, 1250, 11500),
      wallet(otherScope.connectionId, 0, 4999),
    ];
    await settle();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('[data-vinted-wallet]')).toHaveLength(2);
    expect(element.querySelector('[data-wallet-total-available]')?.textContent).toMatch(/12[.,]50/);
    expect(element.querySelector('[data-wallet-total-pending]')?.textContent).toMatch(/164[.,]99/);
    expect(element.querySelector('[data-wallet-payout]')).toBeNull();
    const cardLinks = element.querySelectorAll<HTMLAnchorElement>('[aria-label^="Kontoübersicht"]');
    expect([...cardLinks].map((link) => link.getAttribute('href'))).toEqual([
      '/marketplaces/vinted/overview?accountView=connection-1',
      '/marketplaces/vinted/overview?accountView=connection-2',
    ]);
    const results = await axe.run(element, { runOnly: ['wcag2a', 'wcag2aa'] });
    expect(results.violations).toEqual([]);
  });

  it('zeigt die Kontogesamtsummen und verlinkt Inserate und Verkäufe mit ihrem Namensbadge', async () => {
    const totals = { publication: 81, conversation: 27, sale: 12, provider_draft: 0, activity: 0 };
    readVintedList.mockImplementation(async ({ kind }) => {
      const title =
        kind === 'publication' ? 'Neues Inserat' : kind === 'sale' ? 'Letzter Verkauf' : 'Frage';
      return {
        ...parseMarketplacePage(
          {
            total: totals[kind],
            nextCursor: 'next',
            items: [{ ...entry(title), ...otherScope, id: kind, publicationState: 'active' }],
          },
          otherScope,
        ),
        filterCounts: {},
      };
    });
    showAllAccounts.set(true);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const values = () =>
      [...element.querySelectorAll('[data-overview-total] .metric-value')].map((node) =>
        node.textContent?.trim(),
      );
    expect(values()).toEqual(['–', '–', '–']);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(values()).toEqual(['81', '27', '12']);
    });
    expect(
      element.querySelector('[data-listing-preview] [data-overview-account]')?.textContent,
    ).toContain('Konto B');
    expect(element.querySelector('[data-listing-preview] a')?.getAttribute('href')).toBe(
      '/marketplaces/vinted/listings/connection-2/publication',
    );
    expect(
      element.querySelector('[data-sale-preview] [data-overview-account]')?.textContent,
    ).toContain('Konto B');
    expect(element.querySelector('[data-sale-preview] a')?.getAttribute('href')).toBe(
      '/marketplaces/vinted/sales?connectionId=connection-2&saleId=sale',
    );
  });

  it('zeigt fehlende lokale Datenquellen als unbekannt und erhält gespeicherte Daten', () => {
    localInboxUnavailable.set(true);
    localSalesUnavailable.set(true);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(
      [...element.querySelectorAll('[data-overview-total] .metric-value')].map((node) =>
        node.textContent?.trim(),
      ),
    ).toEqual(['0', '–', '–']);
    expect(element.textContent).toContain('Noch nicht lokal synchronisiert');
    accountSnapshot.set(
      snapshot({
        conversations: { items: [entry('Gespeichertes Gespräch')], total: 1, nextCursor: null },
        sales: { items: [entry('Gespeicherter Verkauf')], total: 1, nextCursor: null },
      }),
    );
    fixture.detectChanges();
    expect(
      [...element.querySelectorAll('[data-overview-total] .metric-value')].map((node) =>
        node.textContent?.trim(),
      ),
    ).toEqual(['0', '1', '1']);
    expect(element.textContent).toContain('Gespeichertes Gespräch');
    expect(element.textContent).toContain('Gespeicherter Verkauf');
  });

  it('zeigt Wiederaufnahmen auch in den letzten Verkäufen nicht mehr an', () => {
    accountSnapshot.set(
      snapshot({
        sales: {
          items: [
            { ...entry('Wiederaufnahme'), saleState: 'relisted' },
            { ...entry('Stornierung'), saleState: 'cancelled' },
            { ...entry('Verkauf'), saleState: 'sold' },
          ],
          total: 3,
          nextCursor: null,
        },
      }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).not.toContain('Wiederaufnahme');
    expect(element.textContent).toContain('Stornierung');
    expect(element.textContent).toContain('Verkauf');
  });

  it('overviewUsesStoredTotals: zeigt Kontogesamtzahlen statt der geladenen Teilseite', () => {
    const items = Array.from({ length: 50 }, (_, index) => entry(`listing-${index}`));
    accountSnapshot.set(
      snapshot({
        publications: { items, total: 87, nextCursor: 'next' },
        conversations: { items: [entry('conversation-1')], total: 23, nextCursor: 'next' },
        sales: { items: [entry('sale-1')], total: 11, nextCursor: 'next' },
      }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(
      [...element.querySelectorAll('[data-overview-total] .metric-value')].map((node) =>
        node.textContent?.trim(),
      ),
    ).toEqual(['87', '23', '11']);
    expect(element.querySelector('a[href="/marketplaces/vinted/listings"]')).not.toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted/messages"]')).not.toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted/sales"]')).not.toBeNull();
  });

  it('overviewKeepsUnknownValues: zeigt unbekannte Preise und Zeitpunkte ohne erfundene Kennzahlen', () => {
    accountSnapshot.set(
      snapshot({ sales: { items: [entry('sale-unknown')], total: 1, nextCursor: null } }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const sale = element.querySelector('[data-sale-preview]');
    expect(sale?.querySelector('[data-price]')?.textContent?.trim()).toBe('—');
    expect(sale?.textContent).toContain('Zeitpunkt unbekannt');
    expect(
      [...element.querySelectorAll('[data-overview-total] .metric-value')].map((node) =>
        node.textContent?.trim(),
      ),
    ).toEqual(['0', '0', '1']);
    expect(element.textContent).not.toMatch(/Umsatz|Gewinn|Ungelesen|Angebote/);
  });

  it('begrenzt Vorschauen auf drei neueste bekannte Zeitpunkte und lässt unbekannte hinten', () => {
    const items = [
      entry('unknown'),
      entry('older', '2026-09-01T10:00:00Z'),
      entry('newest', '2026-10-01T10:00:00Z'),
      entry('middle', '2026-09-20T10:00:00Z'),
      entry('oldest', '2026-08-01T10:00:00Z'),
    ];
    accountSnapshot.set(
      snapshot({
        conversations: { items, total: 5, nextCursor: null },
        sales: { items, total: 5, nextCursor: null },
      }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(
      [...element.querySelectorAll('[data-conversation-preview] [data-preview-title]')].map(
        (node) => node.textContent?.trim(),
      ),
    ).toEqual(['newest', 'middle', 'older']);
    expect(
      [...element.querySelectorAll('[data-sale-preview] [data-preview-title]')].map((node) =>
        node.textContent?.trim(),
      ),
    ).toEqual(['newest', 'middle', 'older']);
    expect(accountSnapshot()?.conversations.items.map((item) => item.id)).toEqual([
      'unknown',
      'older',
      'newest',
      'middle',
      'oldest',
    ]);
  });

  it('bindet Gesprächslinks an das Konto und entfernt Vorschauen bei Kontextverlust', () => {
    accountSnapshot.set(
      snapshot({ conversations: { items: [entry('conversation-1')], total: 1, nextCursor: null } }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-conversation-preview] a')?.getAttribute('href')).toBe(
      '/marketplaces/vinted/messages?connectionId=connection-1&conversationId=conversation-1',
    );
    accountSnapshot.set(null);
    fixture.detectChanges();
    expect(element.querySelector('[data-conversation-preview]')).toBeNull();
  });

  it('zeigt einen echten Nullpreis und öffnet den Inserateditor ohne vorgewähltes Konto', () => {
    accountSnapshot.set(
      snapshot({
        profile: {
          ...scope,
          username: 'shop',
          displayName: 'Mein Shop',
          feedbackCount: null,
          feedbackReputation: null,
        },
        sales: {
          items: [{ ...entry('free'), price: 0, currency: 'EUR' }],
          total: 1,
          nextCursor: null,
        },
      }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-price]')?.textContent).toMatch(/0[.,]00/);
    expect(element.querySelector('a[href="/marketplaces/vinted/listings/new"]')).not.toBeNull();
  });

  it('zeigt am Seitenende keinen eigenen Beschreibungsbereich', () => {
    accountSnapshot.set(
      snapshot({ profile: { ...scope, bio: 'Mein Vintage-Shop', bioState: 'loaded' } }),
    );
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('details')).toBeNull();
  });

  it('hält Vorschauen und Bereichslinks zugänglich', async () => {
    accountSnapshot.set(
      snapshot({
        profile: { ...scope, username: 'shop', feedbackCount: 2, feedbackReputation: 1 },
        conversations: {
          items: [{ ...entry('Anfrage zum Schal'), unread: true }],
          total: 1,
          nextCursor: null,
        },
        sales: { items: [entry('Schal')], total: 1, nextCursor: null },
      }),
    );
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    document.body.appendChild(element);
    try {
      const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
      expect(result.violations.map((violation) => violation.id)).toEqual([]);
    } finally {
      element.remove();
    }
  });
});
