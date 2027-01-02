import { createDealFavoritesFixture } from '../../../../../test-support/deal-favorites.fixture';
import '@angular/compiler';
import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { VintedBuyerOfferStore } from '../../../marketplaces/vinted/actions/services/vinted-buyer-offer.store';
import { VintedBuyerContactComponent } from '../../../marketplaces/vinted/accounts/components/vinted-buyer-contact/vinted-buyer-contact.component';
import { VintedMessagingApiService } from '../../../marketplaces/vinted/messages/services/vinted-messaging-api.service';
import { MarketplaceAccountStore } from '../../../marketplaces/vinted/accounts/services/marketplace-account.store';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../../core/services/auth.service';
import {
  VintedBuyerRateLimitError,
  VintedBuyerService,
  type VintedBuyerItem,
} from '../../../marketplaces/vinted/accounts/services/vinted-buyer.service';
import { DealBuyerSelection } from '../../services/deal-buyer-selection';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DealDetailModalComponent } from './deal-detail-modal.component';
import { FeedItem } from '../../models/deal-monitor.model';
import { DealFavoritesService } from '../../services/deal-favorites.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
const mockItem: FeedItem = {
  id: 'item-10',
  title: 'Vintage Trackjacket',
  url: 'https://www.vinted.de/items/10',
  image_urls: [
    'https://images1.vinted.net/t/01_abc/f800/10_1.jpeg',
    'https://images1.vinted.net/t/01_abc/f800/10_2.jpeg',
  ],
  item_price: 35,
  total_price: 38.5,
  currency: 'EUR',
  brand: 'Adidas',
  size: 'XL',
  condition: 'Sehr gut',
  is_hidden: false,
  first_seen_at: '2026-09-14T12:00:00Z',
  catalog_id: 1,
  category_path: 'Herren > Jacken',
};

describe('DealDetailModalComponent', () => {
  let restore: () => void;
  const account = {
    workspaceId: 'ws-1',
    connectionId: 'cloud-1',
    externalAccountId: '123',
    displayName: 'Käufer 1',
    executionMode: 'cloud',
  };
  const localAccount = {
    ...account,
    connectionId: 'local-1',
    externalAccountId: '456',
    executionMode: 'local',
  };
  const item: VintedBuyerItem = {
    itemId: '10',
    title: mockItem.title,
    description: 'Dünne Jacke',
    images: [...mockItem.image_urls, 'https://images1.vinted.net/3.jpg'],
    sellerId: '33',
    sellerAvatarUrl: 'https://images1.vinted.net/avatar.jpg',
    sellerName: 'Profil',
    sellerRating: 4.8,
    sellerReviews: 24,
    priceCents: 6500,
    currency: 'EUR',
    available: true,
    shippingLabel: 'Versand ab 4 €',
    rateLimited: false,
    retryAt: null,
    options: {
      minCents: 3900,
      maxCents: 36500,
      remaining: 3,
      limit: 25,
      suggestions: [
        { label: '5 % weniger', priceCents: 6180 },
        { label: '10 % weniger', priceCents: 5850 },
      ],
    },
  };
  const api = {
    listAccounts: vi.fn(),
    readItem: vi.fn(),
    readOfferTotal: vi.fn(),
    send: vi.fn(),
    syncInbox: vi.fn(),
  };
  const permission = { readPermission: vi.fn() };
  beforeAll(async () => {
    restore = await prepareMarketplaceRendering([
      {
        type: DealDetailModalComponent,
        path: 'src/app/features/deal-monitor/components/deal-detail-modal/deal-detail-modal.component.ts',
      },
    ]);
  });
  afterAll(() => restore?.());

  let currentWorkspace: ReturnType<typeof signal<{ id: string; name: string } | null>>;

  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    api.listAccounts.mockResolvedValue([account, localAccount]);
    api.readItem.mockResolvedValue(item);
    api.send.mockResolvedValue({ outcome: 'sent' });
    api.syncInbox.mockResolvedValue(undefined);
    permission.readPermission.mockResolvedValue({ executionMode: 'cloud', allowed: true });
    currentWorkspace = signal<{ id: string; name: string } | null>({
      id: 'ws-1',
      name: 'Test Studio',
    });

    TestBed.resetTestingModule();
    TestBed.overrideProvider(MarketplaceAccountStore, {
      useValue: { canManage: () => false, loading: () => false },
    });
    TestBed.configureTestingModule({
      imports: [DealDetailModalComponent],
      providers: [
        provideRouter([]),
        DealBuyerSelection,
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        { provide: VintedBuyerService, useValue: api },
        { provide: VintedMessagingApiService, useValue: permission },
        { provide: DealFavoritesService, useValue: createDealFavoritesFixture() },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace, canManageMarketplaceAccounts: signal(true) },
        },
        { provide: ElementRef, useValue: new ElementRef(document.createElement('div')) },
      ],
    });
  });

  it('cycles through images', () => {
    const fixture = TestBed.createComponent(DealDetailModalComponent);
    fixture.componentRef.setInput('item', mockItem);
    fixture.detectChanges();

    const comp = fixture.componentInstance;
    expect(comp.validImages().length).toBe(2);
    expect(comp.activeImageIndex()).toBe(0);

    comp.nextImage();
    expect(comp.activeImageIndex()).toBe(1);

    comp.nextImage();
    expect(comp.activeImageIndex()).toBe(0);

    comp.prevImage();
    expect(comp.activeImageIndex()).toBe(1);
  });

  it('toggles favorites status', () => {
    const fixture = TestBed.createComponent(DealDetailModalComponent);
    fixture.componentRef.setInput('item', mockItem);
    fixture.detectChanges();

    const comp = fixture.componentInstance;
    expect(comp.isFavorite()).toBe(false);

    comp.toggleFavorite();
    expect(comp.isFavorite()).toBe(true);

    comp.toggleFavorite();
    expect(comp.isFavorite()).toBe(false);
  });

  async function render() {
    const fixture = TestBed.createComponent(DealDetailModalComponent);
    fixture.componentRef.setInput('item', mockItem);
    fixture.detectChanges();
    await fixture.whenStable();
    const modal = fixture.componentInstance;
    expect(modal.buyer.selected()).toBe(account);
    fixture.detectChanges();
    expect(api.readItem).toHaveBeenCalledExactlyOnceWith(account, '10', expect.any(AbortSignal));
    return fixture;
  }

  async function openContact(
    fixture: Awaited<ReturnType<typeof render>>,
    mode: 'offer' | 'message' = 'offer',
  ) {
    fixture.componentInstance.openBuyer(mode);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.debugElement
      .query(By.directive(VintedBuyerContactComponent))
      .injector.get(VintedBuyerContactComponent);
  }

  it('lädt mit dem ersten Konto Bilder, Verkäuferdaten und Preisvorschläge in Cent', async () => {
    const fixture = await render();
    const modal = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    expect(modal.validImages()).toHaveLength(3);
    expect(host.textContent).toContain('Profil');
    expect(
      host.querySelector('app-vinted-rating svg.fill-current.text-fb-brand-strong'),
    ).not.toBeNull();
    expect(host.textContent).not.toMatch(/Entdeckt|Veröffentlicht/);
    expect(host.textContent).toContain('24 Bewertungen');
    expect(host.textContent).toContain('3 von 25');
    expect(modal.buyer.offerStatus()?.text).toBe('3/25');
    const contact = await openContact(fixture);
    expect(host.textContent).toContain('5 % weniger');
    expect(contact.command()).toBeNull();
    for (const price of [38.99, 365.01, 39.123]) {
      contact.offerPrice.set(price);
      expect(contact.offerError()).not.toBeNull();
      expect(contact.offerTotal()).toBeNull();
      await contact.send();
      expect(api.send).not.toHaveBeenCalled();
    }
    contact.offerPrice.set(39);
    expect(contact.offerError()).toBeNull();
    Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent.includes('5 % weniger'))
      ?.click();
    await Promise.all([contact.send(), contact.send()]);
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send).toHaveBeenCalledWith(account, {
      kind: 'offer',
      itemId: '10',
      sellerId: '33',
      conversationId: null,
      currency: 'EUR',
      priceCents: 6180,
      originalPriceCents: 6500,
    });
    expect(api.syncInbox).toHaveBeenCalledWith(account);
    expect(modal.buyer.offerStatus()).toBeUndefined();
    fixture.destroy();
  });

  it('zeigt nur den von Vinted bestätigten Käuferschutz zum aktuellen Wunschpreis', async () => {
    const publishedAt = '2026-09-10T10:00:00Z';
    api.readItem.mockResolvedValueOnce({
      ...item,
      publishedAt,
      priceCents: 1200,
      options: { ...item.options!, minCents: 720 },
    });
    const fixture = await render();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('Veröffentlicht');
    expect(host.querySelector('time')?.dateTime).toBe(publishedAt);
    const contact = await openContact(fixture);
    expect(contact.offerTotal()).toBeNull();
    api.readOfferTotal
      .mockResolvedValueOnce(1197)
      .mockRejectedValueOnce(new Error('Keine Preisauskunft'));
    contact.offerPrice.set(10);
    fixture.detectChanges();
    contact.offerPrice.set(10.8);
    fixture.detectChanges();
    expect(contact.offerTotal()).toBeNull();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.readOfferTotal).toHaveBeenCalledExactlyOnceWith(
      account,
      contact.item(),
      1080,
      expect.any(AbortSignal),
    );
    expect(contact.offerTotal()).toEqual({ feeCents: 117, totalCents: 1197 });
    expect(host.querySelector('dl dd:last-of-type')?.textContent).toMatch(/11[.,]97/);
    expect(host.textContent).not.toContain('ca. ');
    contact.offerPrice.set(7.3);
    expect(contact.offerTotal()).toBeNull();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('dl dd:last-of-type')?.textContent).toContain('Nicht verfügbar');
    expect(contact.command()?.kind).toBe('offer');
    contact.offerPrice.set(7.19);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(contact.offerTotal()).toBeNull();
    expect(api.readOfferTotal).toHaveBeenCalledTimes(2);
    expect(api.send).not.toHaveBeenCalled();
  });

  it('übernimmt beim unveränderten Preis den bekannten Gesamtbetrag und die relative Veröffentlichung', async () => {
    api.readItem.mockResolvedValueOnce({
      ...item,
      publicationAgeLabel: 'vor 5 Minuten',
      priceCents: 3500,
      options: { ...item.options!, minCents: 2100 },
    });
    const fixture = await render();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('vor 5 Minuten');
    const contact = await openContact(fixture);
    expect(contact.offerTotal()).toEqual({ feeCents: 350, totalCents: 3850 });
    expect(contact.command()).toBeNull();
    contact.offerPrice.set(35);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(contact.offerTotal()).toEqual({ feeCents: 350, totalCents: 3850 });
    expect(api.readOfferTotal).not.toHaveBeenCalled();
  });

  it('schätzt keine Eurogebühr in Fremdwährung', async () => {
    api.readItem.mockResolvedValueOnce({ ...item, currency: 'PLN' });
    const modal = (await render()).componentInstance;
    modal.openBuyer('offer');
    expect(modal.action()).toBeNull();
  });

  it.each(['offer', 'message'] as const)(
    'erhält bei erneut gelesenen Daten den aktiven Entwurf für %s',
    async (mode) => {
      const fixture = await render();
      const modal = fixture.componentInstance;
      const contact = await openContact(fixture, mode);
      contact.message.setValue('Welche Länge?');
      contact.offerPrice.set(42.5);
      api.listAccounts.mockResolvedValueOnce([{ ...account }, localAccount]);
      modal.buyer.accounts.reload();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(api.readItem).toHaveBeenCalledOnce();
      api.readItem.mockResolvedValueOnce({ ...item });
      modal.details.reload();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(modal.action()).toBe(mode);
      const active = fixture.debugElement.query(
        By.directive(VintedBuyerContactComponent),
      ).componentInstance;
      expect(active).toBe(contact);
      expect(contact.offerPrice()).toBe(42.5);
      expect(contact.message.value).toBe('Welche Länge?');
      expect(api.send).not.toHaveBeenCalled();
    },
  );

  it('erhält beim Cloud-Kontowechsel Bilder und Profil, aber keine Versanddaten oder Freigaben', async () => {
    const second = { ...account, connectionId: 'cloud-2', externalAccountId: '456' };
    api.listAccounts.mockResolvedValueOnce([account, second]);
    const fixture = await render();
    const modal = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    modal.nextImage();
    let finish!: (item: VintedBuyerItem) => void;
    api.readItem.mockReturnValueOnce(
      new Promise<VintedBuyerItem>((resolve) => {
        finish = resolve;
      }),
    );
    modal.buyer.select(second.connectionId);
    fixture.detectChanges();
    expect(modal.detail()).toBeNull();
    expect(modal.canBuy()).toBe(false);
    expect(modal.canOffer()).toBe(false);
    expect(modal.buyer.offerStatus()).toBeUndefined();
    expect(host.textContent).toContain('Käuferkonto wird geprüft');
    expect(host.textContent).not.toMatch(/3 von 25|Versand ab|Artikeldetails werden geladen/);
    expect(host.textContent).toContain('24 Bewertungen');
    expect(modal.activeImage()).toBe(item.images[1]);
    finish({ ...item, options: { ...item.options!, remaining: 1 } });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(modal.activeImage()).toBe(item.images[1]);
    expect(host.textContent).toContain('1 von 25');
    expect(modal.canOffer()).toBe(true);
    currentWorkspace.set(null);
    fixture.detectChanges();
    expect(modal.displayItem()).toBeNull();
  });

  it('verwirft beim Kontowechsel den Wunschpreis und startet lokal keinen Cloud-Zugriff', async () => {
    const fixture = await render();
    const modal = fixture.componentInstance;
    const contact = await openContact(fixture);
    contact.offerPrice.set(42.5);
    modal.buyer.select(localAccount.connectionId);
    fixture.detectChanges();
    expect(modal.detail()).toBeNull();
    expect(modal.action()).toBeNull();
    expect(fixture.debugElement.query(By.directive(VintedBuyerContactComponent))).toBeNull();
    modal.openBuyer('buy');
    expect(modal.action()).toBeNull();
    expect(api.readItem).toHaveBeenCalledTimes(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Wähle für den Kauf in Flipbase ein Cloud-Konto.',
    );
  });

  it('schließt beim Maximalrabatt sofort und führt den Versand nach dem Schließen zu Ende', async () => {
    api.readItem.mockResolvedValueOnce({ ...item, options: { ...item.options!, minCents: 4225 } });
    const fixture = await render();
    const contact = await openContact(fixture);
    const host = fixture.nativeElement as HTMLElement;
    Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent.includes('Maximalrabatt'))
      ?.click();
    fixture.detectChanges();
    expect(host.textContent).toContain('35 %');
    expect(contact.offerPrice()).toBe(42.25);
    expect(contact.command()).toMatchObject({ priceCents: 4225 });
    expect(api.send).not.toHaveBeenCalled();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    const offers = TestBed.inject(VintedBuyerOfferStore);
    const pending = contact.send();
    expect(closed).toHaveBeenCalledOnce();
    expect(offers.groups()[0].actions[0]).toMatchObject({
      kind: 'send_offer',
      state: 'running',
      priceCents: 4225,
    });
    expect(contact.command()).toBeNull();
    fixture.destroy();
    await pending;
    expect(offers.groups()[0].actions[0].state).toBe('succeeded');
    expect(api.syncInbox).toHaveBeenCalledWith(account);
    expect(api.send).toHaveBeenCalledOnce();
  });

  it('meldet eine fehlgeschlagene Vorprüfung ohne Verkaufsbehauptung und ohne Erfolgshaken', async () => {
    const fixture = await render();
    const contact = await openContact(fixture);
    contact.offerPrice.set(40);
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    api.send.mockResolvedValueOnce({ outcome: 'failed', errorCode: 'offer_price' });
    await contact.send();
    fixture.detectChanges();
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/Angebotspreis.*nichts gesendet/),
      account.displayName,
    );
    expect(TestBed.inject(VintedBuyerOfferStore).groups()[0].actions[0].state).toBe('failed');
    expect(fixture.nativeElement.querySelector('app-action-status-indicator')).toBeNull();
    expect(api.syncInbox).not.toHaveBeenCalled();
  });

  it('wiederholt ein unbestätigtes Angebot nicht und weist auf das Postfach hin', async () => {
    const fixture = await render();
    const contact = await openContact(fixture);
    const warning = vi.spyOn(TestBed.inject(ToastService), 'warning');
    api.send.mockRejectedValueOnce(new Error('offline'));
    contact.offerPrice.set(40);
    await contact.send();
    await contact.send();
    expect(TestBed.inject(VintedBuyerOfferStore).groups()[0].actions[0].state).toBe(
      'outcome_unknown',
    );
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Postfach'), account.displayName);
    expect(api.send).toHaveBeenCalledOnce();
    expect(api.syncInbox).not.toHaveBeenCalled();
  });

  it('übernimmt laufende Angebote und verspätete Bestätigungen nicht in einen anderen Arbeitsbereich', async () => {
    const fixture = await render();
    const contact = await openContact(fixture);
    const success = vi.spyOn(TestBed.inject(ToastService), 'success');
    contact.offerPrice.set(40);
    const pending = contact.send();
    currentWorkspace.set({ id: 'ws-2', name: 'Anderes Team' });
    await pending;
    expect(TestBed.inject(VintedBuyerOfferStore).groups()).toHaveLength(0);
    expect(success).not.toHaveBeenCalled();
    expect(api.syncInbox).not.toHaveBeenCalled();
  });

  it('warnt beim Schließen während des Versands und startet keinen neuen Versuch', async () => {
    const fixture = await render();
    const warning = vi.spyOn(TestBed.inject(ToastService), 'warning');
    const contact = await openContact(fixture, 'message');
    contact.message.setValue('Welche Länge?');
    api.send.mockResolvedValueOnce({ outcome: 'unknown', errorCode: 'unconfirmed' });
    const pending = contact.send();
    fixture.destroy();
    await pending;
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining('Prüfe vor einem erneuten Versand dein Postfach'),
    );
    expect(api.send).toHaveBeenCalledOnce();
    warning.mockRestore();
  });

  it('sendet eine Frage erst nach Bestätigung und wiederholt bei unbekanntem Ergebnis nichts', async () => {
    const fixture = await render();
    const contact = await openContact(fixture, 'message');
    contact.message.setValue('   ');
    await contact.send();
    expect(api.send).not.toHaveBeenCalled();
    contact.message.setValue('  Wie lang sind die Ärmel? ');
    api.send.mockResolvedValueOnce({ outcome: 'unknown', errorCode: 'unconfirmed' });
    await contact.send();
    await contact.send();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send).toHaveBeenCalledWith(
      account,
      {
        kind: 'message',
        itemId: '10',
        sellerId: '33',
        conversationId: null,
        currency: 'EUR',
        text: 'Wie lang sind die Ärmel?',
        originalPriceCents: 6500,
      },
      expect.any(AbortSignal),
    );
    expect(contact.issue()).toContain('Postfach');
    expect(api.syncInbox).not.toHaveBeenCalled();
  });

  it('sperrt den Versand ohne Cloud-Freigabe', async () => {
    permission.readPermission.mockResolvedValueOnce({ executionMode: 'cloud', allowed: false });
    const fixture = await render();
    const contact = await openContact(fixture);
    contact.offerPrice.set(45);
    expect(contact.command()).toBeNull();
  });
  it('sperrt den Kontakt bei eigenem Artikel', async () => {
    api.readItem.mockResolvedValueOnce({ ...item, sellerId: account.externalAccountId });
    const modal = (await render()).componentInstance;
    expect(modal.canContact()).toBe(false);
  });

  it('sperrt bei einer Anbieterpause den erneuten Abruf bis zum angegebenen Zeitpunkt', async () => {
    api.readItem.mockRejectedValueOnce(new VintedBuyerRateLimitError('2099-12-30T12:00:00.000Z'));
    const fixture = await render();
    const modal = fixture.componentInstance;
    expect(modal.buyer.offerStatus()?.text).toBe('Pause');
    expect(modal.canRetry()).toBe(false);
    expect(modal.canBuy()).toBe(false);
    expect(modal.canOffer()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Tageslimit');
  });

  it.each([
    [{ ...item, options: { ...item.options!, remaining: 0 } }, 'Tageslimit erreicht'],
    [{ ...item, options: null, rateLimited: true }, 'vorübergehend gesperrt'],
  ] as const)('unterscheidet Tageslimit und vorübergehende Sperre', async (response, reason) => {
    api.readItem.mockResolvedValueOnce(response);
    const fixture = await render();
    const modal = fixture.componentInstance;
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(reason);
    modal.openBuyer('offer');
    expect(modal.action()).toBeNull();
    modal.openBuyer('buy');
    expect(modal.action()).toBe('buy');
    fixture.destroy();
  });

  it('zeigt vor dem Kauf Artikel und Auswahl, ohne die Kasse zu öffnen', async () => {
    const fixture = TestBed.createComponent(DealDetailModalComponent);
    fixture.componentRef.setInput('item', mockItem);
    fixture.componentRef.setInput('initialAction', 'buy');
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[role=status] app-loading-indicator'),
    ).not.toBeNull();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    await fixture.whenStable();
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('app-vinted-buyer-dialog');
    expect(dialog).toBeNull();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('app-loading-indicator')).toBeNull();
    expect(host.querySelector('app-product-thumbnail img')?.getAttribute('src')).toBe(
      item.sellerAvatarUrl,
    );
    expect(host.textContent).toContain('24 Bewertungen');
    expect(host.textContent).toContain('3 von 25');
    expect(host.textContent).toContain(item.title);
    expect(host.textContent).toContain('Verhandeln');
    expect(host.textContent).toContain('Zur Kasse');
    expect(host.querySelector('app-vinted-cloud-browser')).toBeNull();
    expect(api.readItem).toHaveBeenCalledExactlyOnceWith(account, '10', expect.any(AbortSignal));
    fixture.componentInstance.openBuyer('offer');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host.querySelector('app-vinted-buyer-contact')).not.toBeNull();
    expect(api.send).not.toHaveBeenCalled();
  });

  it('öffnet direkt die Preiswahl mit den geprüften Artikeldaten, ohne zu senden', async () => {
    const fixture = TestBed.createComponent(DealDetailModalComponent);
    fixture.componentRef.setInput('item', mockItem);
    fixture.componentRef.setInput('initialAction', 'offer');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.action()).toBe('offer');
    expect(fixture.nativeElement.querySelector('app-vinted-buyer-contact')).not.toBeNull();
    expect(api.readItem).toHaveBeenCalledTimes(1);
    expect(api.send).not.toHaveBeenCalled();
  });

  it('merkt die bewusste Auswahl und wechselt bei ungültig gewordener Kontoverbindung nie auf ein anderes Konto', async () => {
    const fixture = await render();
    const modal = fixture.componentInstance;
    const scope = currentWorkspace()!;
    modal.buyer.select(account.connectionId);
    api.listAccounts.mockResolvedValueOnce([]);
    currentWorkspace.set({ ...scope, id: 'ws-2' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(modal.buyer.selected()).toBeNull();
    currentWorkspace.set(scope);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(modal.buyer.selected()?.connectionId).toBe(account.connectionId);
    api.listAccounts.mockResolvedValueOnce([
      { ...account, externalAccountId: '999' },
      localAccount,
    ]);
    modal.buyer.accounts.reload();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(modal.buyer.selected()).toBeNull();
    expect(modal.canBuy()).toBe(false);
  });
});
