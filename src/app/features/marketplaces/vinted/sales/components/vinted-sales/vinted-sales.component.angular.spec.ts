import { LOCALE_ID, signal } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { parseMarketplaceSnapshot } from '../../../../shared/models/marketplace-response';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { MarketplaceApiService } from '../../../../shared/services/marketplace-api.service';
import { VintedShippingLabelStore } from '../../services/vinted-shipping-label.store';
import type { VintedShippingLabel } from '../../models/vinted-shipping-label';
import { VintedShippingLabelActionsComponent } from '../vinted-shipping-label-actions/vinted-shipping-label-actions.component';
import { VintedCardPhotoOverlaysComponent } from '../../../photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component';
import { VintedSalesComponent } from './vinted-sales.component';
import { TableActionMenuComponent } from '../../../../../../shared/components/table-action-menu/table-action-menu.component';

const scope = { workspaceId: 'workspace-1', connectionId: 'connection-1' };
const empty = { items: [], total: 0, nextCursor: null };
const makeSnapshot = (
  items: Record<string, unknown>[] = [],
  nextCursor: string | null = null,
  snapshotScope = scope,
) =>
  parseMarketplaceSnapshot(
    {
      ...snapshotScope,
      profile: null,
      publications: empty,
      conversations: empty,
      activity: empty,
      sales: {
        items: items.map((item, index) => ({
          ...snapshotScope,
          id: `sale-${index}`,
          title: '6 Artikel',
          ...item,
        })),
        total: items.length,
        nextCursor,
      },
    },
    snapshotScope,
  );
const current = signal(makeSnapshot());
const unavailable = signal(false);
const loadMore = vi.fn();
const labelList = signal<readonly VintedShippingLabel[]>([]);
const requestLabel = vi.fn();
const loadLabels = vi.fn();
const selected = signal<{
  workspaceId: string;
  connectionId: string;
  executionMode: string;
  status?: string;
} | null>(null);
const connections = signal<readonly NonNullable<ReturnType<typeof selected>>[]>([]);
const selectConnection = vi.fn();
const selectionVersion = signal(0);
const readVisibleSale = vi.fn();

it('bietet einzelne Artikel eines Verkaufs als unabhängiges neues Inserat an', async () => {
  selected.set({ ...scope, executionMode: 'cloud', status: 'connected' });
  current.set(
    makeSnapshot([{ saleState: 'completed', externalId: '999', itemIds: ['123', '456'] }]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  element
    .querySelector<HTMLButtonElement>('[data-sale-footer] button[aria-haspopup="dialog"]')!
    .click();
  fixture.detectChanges();
  const links = [...element.querySelectorAll<HTMLAnchorElement>('a')].filter((link) =>
    link.textContent?.includes('neu einstellen'),
  );
  expect(links).toHaveLength(2);
  expect(links[0].getAttribute('href')).toContain('/marketplaces/vinted/listings/new?');
  expect(links[0].getAttribute('href')).toContain('copySaleId=sale-0');
  expect(links[0].getAttribute('href')).toContain('copyItemId=123');
  expect(links[1].getAttribute('href')).toContain('copyItemId=456');
});
let reset: (() => void) | undefined;
beforeAll(async () => {
  registerLocaleData(localeDe);
  reset = await prepareMarketplaceRendering([
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    { type: CardComponent, path: 'src/app/shared/components/card/card.component.ts' },
    {
      type: TableActionMenuComponent,
      path: 'src/app/shared/components/table-action-menu/table-action-menu.component.ts',
    },
    {
      type: ProductThumbnailComponent,
      path: 'src/app/shared/components/product-thumbnail/product-thumbnail.component.ts',
    },
    {
      type: VintedShippingLabelActionsComponent,
      path: 'src/app/features/marketplaces/vinted/sales/components/vinted-shipping-label-actions/vinted-shipping-label-actions.component.ts',
    },
    {
      type: VintedCardPhotoOverlaysComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component.ts',
    },
    {
      type: VintedSalesComponent,
      path: 'src/app/features/marketplaces/vinted/sales/components/vinted-sales/vinted-sales.component.ts',
    },
  ]);
});
afterAll(() => reset?.());
beforeEach(async () => {
  TestBed.resetTestingModule();
  current.set(makeSnapshot());
  unavailable.set(false);
  loadMore.mockReset();
  labelList.set([]);
  selected.set(null);
  connections.set([]);
  selectionVersion.set(0);
  for (const mock of [requestLabel, loadLabels, selectConnection, readVisibleSale])
    mock.mockReset();
  await TestBed.configureTestingModule({
    imports: [VintedSalesComponent],
    providers: [
      provideRouter([{ path: 'marketplaces/vinted/sales', component: VintedSalesComponent }]),
      { provide: LOCALE_ID, useValue: 'de' },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          snapshot: current,
          localSalesUnavailable: unavailable,
          loadingPage: signal(null),
          loadMore,
          selectedConnection: selected,
          connections,
          selectConnection,
          selectionVersion,
          loading: signal(false),
          canManage: () => true,
        },
      },
      { provide: MarketplaceApiService, useValue: { readVisibleSale } },
      {
        provide: VintedShippingLabelStore,
        useValue: {
          findForSale: (sale: MarketplaceEntry) =>
            labelList().find((label) => label.shipmentId === sale.shipmentId) ?? null,
          requesting: signal(new Set<string>()),
          load: loadLabels,
          request: requestLabel,
        },
      },
    ],
  }).compileComponents();
});

it('lädt und fokussiert einen verlinkten Verkauf außerhalb der ersten Seite gezielt', async () => {
  const account = { ...scope, executionMode: 'cloud', displayName: 'Konto A' };
  selected.set(account);
  connections.set([account]);
  current.set(makeSnapshot([{ title: 'Jüngerer Verkauf', saleState: 'sold' }], 'next'));
  readVisibleSale.mockResolvedValue(
    makeSnapshot([{ id: 'older-sale', title: 'Älterer Verkauf', saleState: 'completed' }]).sales
      .items[0],
  );
  const scroll = vi.fn();
  const prototype = HTMLElement.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, 'scrollIntoView');
  Object.defineProperty(prototype, 'scrollIntoView', { configurable: true, value: scroll });
  try {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      '/marketplaces/vinted/sales?workspaceId=workspace-1&connectionId=connection-1&saleId=older-sale',
      VintedSalesComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      const target = harness.routeNativeElement?.querySelector('[data-vinted-sale-target]');
      expect(target?.textContent).toContain('Älterer Verkauf');
      expect(target).toBe(document.activeElement);
    });
    expect(harness.routeNativeElement?.textContent).toContain('Jüngerer Verkauf');
    expect(readVisibleSale).toHaveBeenCalledExactlyOnceWith(scope, 'older-sale');
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(loadMore).not.toHaveBeenCalled();
    expect(selectConnection).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(prototype, 'scrollIntoView', original);
    else Reflect.deleteProperty(prototype, 'scrollIntoView');
  }
});

it('wendet Verkaufslinks mit einem fremden Workspace oder Konto nicht auf die aktuelle Liste an', async () => {
  const account = { ...scope, executionMode: 'local', displayName: 'Konto A' };
  selected.set(account);
  connections.set([account]);
  current.set(makeSnapshot([{ title: 'Eigener Verkauf', saleState: 'sold' }]));
  const harness = await RouterTestingHarness.create();
  for (const query of [
    'workspaceId=other-workspace&connectionId=connection-1',
    'workspaceId=workspace-1&connectionId=other-connection',
  ]) {
    await harness.navigateByUrl(
      `/marketplaces/vinted/sales?${query}&saleId=sale-0`,
      VintedSalesComponent,
    );
    expect(harness.routeNativeElement?.textContent).toContain('Eigener Verkauf');
    expect(harness.routeNativeElement?.querySelector('[data-vinted-sale-target]')).toBeNull();
  }
  expect(selectConnection).not.toHaveBeenCalled();
  expect(readVisibleSale).not.toHaveBeenCalled();
});

it('öffnet einen schon geladenen Verkauf im verlinkten Vinted-Konto', async () => {
  const account = { ...scope, executionMode: 'cloud', displayName: 'Konto A' };
  const otherScope = { ...scope, connectionId: 'connection-2' };
  const otherAccount = { ...otherScope, executionMode: 'cloud', displayName: 'Konto B' };
  selected.set(account);
  connections.set([account, otherAccount]);
  current.set(makeSnapshot([{ title: 'Verkauf von Konto A', saleState: 'sold' }]));
  selectConnection.mockImplementation(async () => {
    selectionVersion.update((version) => version + 1);
    selected.set(otherAccount);
    current.set(
      makeSnapshot([{ title: 'Verkauf von Konto B', saleState: 'sold' }], null, otherScope),
    );
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(
    '/marketplaces/vinted/sales?connectionId=connection-2&saleId=sale-0',
    VintedSalesComponent,
  );
  expect(selectConnection).toHaveBeenCalledExactlyOnceWith('connection-2');
  expect(
    harness.routeNativeElement?.querySelector('[data-vinted-sale-target]')?.textContent,
  ).toContain('Verkauf von Konto B');
  expect(harness.routeNativeElement?.textContent).not.toContain('Verkauf von Konto A');
  expect(readVisibleSale).not.toHaveBeenCalled();
});

it('zeigt einen stornierten Paketverkauf kompakt mit echtem Gesamtpreis und gebundenem Chat', () => {
  current.set(
    makeSnapshot([
      {
        saleState: 'cancelled',
        price: 40,
        currency: 'EUR',
        occurredAt: '2026-10-21T10:00:00Z',
        itemCount: 6,
        itemIds: ['41', '42', '43', '44', '45', '46'],
        conversationId: 'conversation-1',
      },
    ]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.querySelector('app-badge')?.textContent).toContain('Storniert');
  expect(element.textContent).toContain('40,00');
  expect(element.querySelector('details')).toBeNull();
  expect(element.textContent).not.toContain('Verkaufsdetails');
  expect(element.textContent).not.toContain('21.10.2026');
  expect(element.querySelector('a')?.getAttribute('href')).toContain('connectionId=connection-1');
  expect(element.querySelector('a')?.getAttribute('href')).toContain(
    'conversationId=conversation-1',
  );
  const details = element.querySelector<HTMLButtonElement>(
    'article button[aria-haspopup="dialog"]',
  )!;
  expect(details.textContent).toContain('Artikeldetails zu');
  expect(details.textContent).toContain('Storniert');
  details.click();
  fixture.detectChanges();
  const preview = element.querySelector('[role="dialog"]')!;
  expect(preview.textContent).toContain('Ursprünglicher Verkaufspreis');
  expect(preview.textContent).toContain('21.10.2026');
  expect(preview.textContent).toContain('41, 42, 43, 44, 45, 46');
  expect(preview.querySelector('[data-shipping-label-actions]')).toBeNull();
  preview.querySelector<HTMLButtonElement>('button[aria-label="Dialog schließen"]')!.click();
  fixture.detectChanges();
  expect(element.querySelector('[role="dialog"]')).toBeNull();
});

it('öffnet das Verkaufsfoto im rechten Artikelpanel mit den Aktionen des gewählten Kontos', () => {
  const account = { ...scope, executionMode: 'cloud', status: 'connected', displayName: 'Konto A' };
  selected.set(account);
  connections.set([account]);
  current.set(
    makeSnapshot([
      {
        title: 'Jacke',
        brand: 'Jako',
        size: '34',
        saleState: 'sold',
        externalId: '79',
        imageUrl: 'https://images1.vinted.net/fixture/coat.webp',
        itemIds: ['123'],
        conversationId: 'chat',
        shippingLabelAction: 'order',
        shippingDeadline: '16 Nov. 10:00',
      },
    ]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  element.querySelector<HTMLImageElement>('article img')!.click();
  fixture.detectChanges();
  const panel = element.querySelector('[role="dialog"][aria-label="Artikeldetails"]')!;
  expect(panel.getAttribute('data-mobile-layout')).toBe('drawer');
  expect(panel.querySelector('.fb-drawer-slide-right')).not.toBeNull();
  expect(panel.querySelector('app-product-gallery img')?.classList.contains('object-contain')).toBe(
    true,
  );
  expect(panel.textContent).toContain('Konto A');
  expect(panel.textContent).toContain('Jako');
  expect(panel.textContent).toMatch(/Transaktions-ID\s*79/);
  expect(panel.textContent).toContain('Verschicken bis 16 Nov. 10:00');
  expect(panel.querySelector('a[title="Chat öffnen"]')?.getAttribute('href')).toContain(
    'connectionId=connection-1&conversationId=chat',
  );
  expect(panel.querySelector('a[title="Neu einstellen"]')?.getAttribute('href')).toContain(
    'copySaleId=sale-0&copyItemId=123',
  );
  expect(requestLabel).not.toHaveBeenCalled();
  selectionVersion.update((version) => version + 1);
  fixture.detectChanges();
  expect(element.querySelector('[role="dialog"]')).toBeNull();
  expect(element.querySelector('[data-sale-footer] a[title="Chat öffnen"]')).not.toBeNull();
});

it('entfernt bestätigte Wiederaufnahmen aus den Verkäufen und behält Stornierungen', () => {
  current.set(
    makeSnapshot([
      { title: 'Aktueller Verkauf', saleState: 'sold' },
      { title: 'Stornierter Verkauf', saleState: 'cancelled' },
      { title: 'Historisches Paket', saleState: 'relisted' },
    ]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.querySelector('[aria-label="Aktuelle Verkaufsvorgänge"]')?.textContent).toContain(
    'Aktueller Verkauf',
  );
  expect(
    element.querySelector('[aria-label="Aktuelle Verkaufsvorgänge"]')?.textContent,
  ).not.toContain('Historisches Paket');
  expect(element.textContent).toContain('Stornierter Verkauf');
  expect(element.textContent).not.toContain('Historisches Paket');
  expect(element.textContent).not.toContain('wieder eingestellt');
});

it('erhält beim Ausblenden einer ganzen Teilseite den Nachladeweg ohne falschen Leerzustand', () => {
  current.set(makeSnapshot([{ title: 'Wiederaufnahme', saleState: 'relisted' }], 'next'));
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.querySelector('article')).toBeNull();
  expect(element.textContent).not.toContain('Noch keine bestätigten Verkäufe gespeichert');
  expect(element.textContent).toContain('Weitere Verkäufe laden');
});

it('zeigt nach Wiederaufnahme aller geladenen Vorgänge ohne Folgeseite den Leerzustand', () => {
  current.set(makeSnapshot([{ title: 'Wiederaufnahme', saleState: 'relisted' }]));
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('article')).toBeNull();
  expect(fixture.nativeElement.textContent).toContain(
    'Noch keine bestätigten Verkäufe gespeichert',
  );
});

it('entfernt eine geladene Stornierung nach bestätigter Wiederaufnahme ohne Datenlöschung', () => {
  current.set(makeSnapshot([{ title: 'Jacke', saleState: 'cancelled' }]));
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('article')).not.toBeNull();
  current.set(makeSnapshot([{ title: 'Jacke', saleState: 'relisted' }]));
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('article')).toBeNull();
  expect(current().sales.items).toHaveLength(1);
});

it('zeigt unbekannte Paketzuordnung und Preise ehrlich und lädt die nächste Seite', () => {
  current.set(
    makeSnapshot([{ saleState: 'sold', itemCount: 6, itemIds: ['41'], price: null }], 'next'),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.textContent).toContain('Paket mit 6 Artikeln');
  expect(element.textContent).toContain('Preis unbekannt');
  [...element.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('Weitere Verkäufe'))
    ?.click();
  expect(loadMore).toHaveBeenCalledWith('sale');
});

it('erhält gespeicherte Verkäufe bei nicht angebundener lokaler Quelle', () => {
  unavailable.set(true);
  current.set(makeSnapshot([{ title: 'Gespeicherter Verkauf' }]));
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('noch nicht synchronisiert');
  expect(fixture.nativeElement.textContent).toContain('Gespeicherter Verkauf');
});

it('verwendet die Kleiderschrankstruktur mit gekürztem Titel und kompakter Fußzeile', () => {
  current.set(
    makeSnapshot([
      {
        title: 'Sehr langer verkaufter Artikel '.repeat(8),
        brand: 'Jako',
        size: '34',
        saleState: 'completed',
        shipmentStatus: 'Zugestellt',
        conversationId: 'chat',
      },
    ]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.querySelector('h3')?.classList.contains('truncate')).toBe(true);
  expect(element.querySelector('app-card')?.getAttribute('padding')).toBe('none');
  expect(element.querySelector('[data-sale-details]')?.textContent).toContain('Jako');
  expect(element.querySelector('app-vinted-card-photo-overlays app-badge')?.textContent).toContain(
    'Abgeschlossen',
  );
  expect(element.querySelector('[data-sale-footer] a')?.getAttribute('aria-label')).toContain(
    'Chat zu',
  );
  expect(element.textContent).not.toContain('Zugestellt');
});

it('bietet bei einem frischen Verkauf das Anfordern des Versandscheins mit Frist an', () => {
  const account = { ...scope, executionMode: 'cloud', displayName: 'Konto A' };
  selected.set(account);
  connections.set([account]);
  current.set(
    makeSnapshot([
      {
        externalId: '24052549356',
        title: 'Carhartt WIP Teddy-Fleecejacke',
        saleState: 'sold',
        shippingLabelAction: 'order',
        shippingDeadline: '16 Nov. 10:00',
      },
    ]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(loadLabels).toHaveBeenCalledWith(scope);
  const actions = element.querySelector('[data-shipping-label-actions]');
  expect(actions?.textContent).toContain('Verschicken bis 16 Nov. 10:00');
  const button = actions?.querySelector<HTMLButtonElement>(
    'button[aria-label="Versandschein anfordern"]',
  );
  expect(button?.title).toContain('Verschicken bis 16 Nov. 10:00');
  expect(button?.closest('[data-sale-footer]')).not.toBeNull();
  button?.click();
  expect(requestLabel).toHaveBeenCalledWith(expect.objectContaining({ id: 'sale-0' }), 'Konto A');
});

it('verlinkt den gespeicherten Versandschein als erste, gelbe Aktion in der Kartenleiste', () => {
  selected.set({ ...scope, executionMode: 'cloud', status: 'connected' });
  const label: VintedShippingLabel = {
    id: '7',
    workspaceId: scope.workspaceId,
    connectionId: scope.connectionId,
    transactionId: '24052549356',
    shipmentId: '51458635363',
    conversationId: '500969788562',
    title: 'Carhartt WIP Teddy-Fleecejacke',
    carrierName: 'DPD Shop2Shop',
    labelType: 'printable',
    storagePath: 'workspace-1/connection-1/24052549356.pdf',
    mimeType: 'application/pdf',
    requestedByFlipbase: true,
    fetchedAt: '2026-11-13T10:00:00Z',
  };
  labelList.set([label]);
  current.set(
    makeSnapshot([
      {
        title: 'Schal',
        shipmentId: label.shipmentId,
        saleState: 'shipped',
        itemIds: ['123'],
        conversationId: 'chat',
      },
    ]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.textContent).not.toContain('Versandschein anfordern');
  expect(element.textContent).not.toContain('Versandschein abholen');
  const open = element.querySelector('[data-shipping-label-actions] a');
  expect(
    [...element.querySelectorAll('[data-sale-footer] a')].map((link) =>
      link.getAttribute('aria-label'),
    ),
  ).toEqual(['Zum Versandschein', 'Schal neu einstellen', 'Chat zu Schal öffnen']);
  expect(open?.classList.contains('linear-btn-primary')).toBe(true);
  expect(open?.textContent?.trim()).toBe('');
  const destination = new URL(open!.getAttribute('href')!, 'https://flipbase.test');
  expect(destination.pathname).toBe('/marketplaces/vinted/shipping-labels');
  expect(destination.searchParams.get('labelId')).toBe(label.id);
  expect(destination.searchParams.has('connectionId')).toBe(false);
  expect(requestLabel).not.toHaveBeenCalled();
});

it('zeigt für stornierte Verkäufe keine Versandschein-Aktionen', () => {
  current.set(
    makeSnapshot([{ externalId: '1', saleState: 'cancelled', shippingLabelAction: 'order' }]),
  );
  const fixture = TestBed.createComponent(VintedSalesComponent);
  fixture.detectChanges();
  expect(
    (fixture.nativeElement as HTMLElement).querySelector('[data-shipping-label-actions]'),
  ).toBeNull();
});
