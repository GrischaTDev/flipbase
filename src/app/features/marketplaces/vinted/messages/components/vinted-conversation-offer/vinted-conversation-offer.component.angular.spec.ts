import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { VintedBuyerContactComponent } from '../../../accounts/components/vinted-buyer-contact/vinted-buyer-contact.component';
import { VintedBuyerService } from '../../../accounts/services/vinted-buyer.service';
import { VintedMessagingApiService } from '../../services/vinted-messaging-api.service';
import { VintedBuyerOfferComponent } from '../vinted-buyer-offer/vinted-buyer-offer.component';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { AuthService } from '../../../../../../core/services/auth.service';
import { parseMarketplacePage } from '../../../../shared/models/marketplace-response';
import type { VintedAction } from '../../../actions/models/vinted-action-overview';
import type {
  ConversationOfferContext,
  ConversationOfferScope,
} from '../../models/vinted-conversation-offer';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedActionOverviewStore } from '../../../actions/services/vinted-action-overview.store';
import {
  ConversationOfferApiError,
  VintedConversationOfferApiService,
} from '../../services/vinted-conversation-offer-api.service';
import { VintedLocalExtensionStore } from '../../../accounts/services/vinted-local-extension.store';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';
import { VintedConversationOfferRequestStore } from '../../services/vinted-conversation-offer-request.store';
import { VintedConversationOfferComponent } from './vinted-conversation-offer.component';

const scope = { workspaceId: 'workspace', connectionId: 'account', conversationId: 'chat' };
const context: ConversationOfferContext = {
  ...scope,
  available: true,
  canSend: true,
  pending: false,
  itemId: '123',
  originalPriceCents: 5000,
  currency: 'EUR',
};
const conversation = parseMarketplacePage(
  {
    items: [
      {
        ...scope,
        id: scope.conversationId,
        itemId: '123',
        itemPrice: 50,
        itemCurrency: 'EUR',
        title: 'Anna',
      },
    ],
    total: 1,
    nextCursor: null,
  },
  scope,
  scope.conversationId,
).items[0];
const account = signal({ ...scope, status: 'connected', executionMode: 'cloud' });
const selectedConversationId = signal(scope.conversationId);
const selectionVersion = signal(0);
const manage = signal(true);
const permission = signal(true);
const sellerOffersAvailable = signal(false);
const overviewActions = signal<readonly VintedAction[]>([]);
const overviewRefresh = vi.fn();
const completedOffer: VintedAction = {
  id: 'negotiation:job',
  source: 'negotiation',
  sourceId: 'job',
  isAutomated: false,
  kind: 'send_offer',
  state: 'succeeded',
  conversationId: 'chat',
  messageId: null,
  offerId: '321',
  partnerName: 'Anna',
  itemTitle: 'Schal',
  priceCents: 3500,
  currency: 'EUR',
  textPreview: null,
  createdAt: '2026-12-11T12:00:00Z',
  updatedAt: '2026-12-11T12:01:00Z',
  errorCode: null,
};
let api: { read: ReturnType<typeof vi.fn>; enqueue: ReturnType<typeof vi.fn> };
let restore: (() => void) | undefined;

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedBuyerContactComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-buyer-contact/vinted-buyer-contact.component.ts',
    },
    {
      type: VintedBuyerOfferComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-buyer-offer/vinted-buyer-offer.component.ts',
    },
    {
      type: VintedConversationOfferComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-conversation-offer/vinted-conversation-offer.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
beforeEach(() => {
  account.set({ ...scope, status: 'connected', executionMode: 'cloud' });
  selectedConversationId.set(scope.conversationId);
  selectionVersion.set(0);
  manage.set(true);
  permission.set(true);
  sellerOffersAvailable.set(false);
  overviewActions.set([]);
  overviewRefresh.mockReset();
  api = {
    read: vi
      .fn()
      .mockImplementation(async (scope: ConversationOfferScope) => ({ ...context, ...scope })),
    enqueue: vi.fn().mockResolvedValue({ id: 'job', state: 'queued' }),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user' }) } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          selectedConnection: account,
          selectedConversationId,
          selectionVersion,
          canManage: manage,
        },
      },
      {
        provide: VintedMessagingStore,
        useValue: { canSend: permission, cloudSendAllowed: permission },
      },
      {
        provide: VintedLocalExtensionStore,
        useValue: {
          hasValidBinding: () => true,
          binding: () => ({ messagesSend: permission() }),
          sellerOffersAvailable,
        },
      },
      {
        provide: VintedActionOverviewStore,
        useValue: { actions: overviewActions, refresh: overviewRefresh, enabled: () => false },
      },
      { provide: VintedConversationOfferApiService, useValue: api },
    ],
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle(fixture: ComponentFixture<VintedConversationOfferComponent>) {
  fixture.detectChanges();
  TestBed.tick();
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  fixture.detectChanges();
  TestBed.tick();
}
async function render() {
  const fixture = TestBed.createComponent(VintedConversationOfferComponent);
  fixture.componentRef.setInput('conversation', conversation);
  await settle(fixture);
  return {
    fixture,
    component: fixture.componentInstance,
    element: fixture.nativeElement as HTMLElement,
  };
}

describe('Angebot zu einem fremden Artikel im Käuferchat', () => {
  function buyerChat() {
    account.set({ ...account(), ...{ externalAccountId: '42' } });
    const readItem = vi.fn().mockResolvedValue({
      available: true,
      itemId: '123',
      sellerId: '33',
      currency: 'EUR',
      priceCents: 5000,
      images: [],
      title: 'Hemd',
      options: { remaining: 2, limit: 25, minCents: 3000, maxCents: 5000, suggestions: [] },
    });
    const send = vi.fn().mockResolvedValue({ outcome: 'sent' });
    const syncInbox = vi.fn();
    TestBed.overrideProvider(WorkspaceService, {
      useValue: {
        currentWorkspace: signal({ id: scope.workspaceId }),
        canManageMarketplaceAccounts: signal(true),
      },
    });
    TestBed.overrideProvider(VintedBuyerService, { useValue: { readItem, send, syncInbox } });
    TestBed.overrideProvider(VintedMessagingApiService, {
      useValue: { readPermission: async () => ({ executionMode: 'cloud', allowed: true }) },
    });
    const fixture = TestBed.createComponent(VintedBuyerOfferComponent);
    fixture.componentRef.setInput('conversation', {
      ...conversation,
      buyerConversationId: '171',
      partnerId: '33',
    });
    fixture.detectChanges();
    return { fixture, readItem, send, syncInbox };
  }
  it('bietet nach einer einfachen Nachricht im selben Chat und fordert dessen Aktualisierung an', async () => {
    const { fixture, readItem, send, syncInbox } = buyerChat();
    const sent = vi.fn();
    fixture.componentInstance.sent.subscribe(sent);
    expect(readItem).not.toHaveBeenCalled();
    await fixture.componentInstance.open();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const contact = fixture.debugElement
      .query(By.directive(VintedBuyerContactComponent))
      .injector.get(VintedBuyerContactComponent);
    contact.offerPrice.set(40);
    await contact.send();
    await contact.send();
    expect(send).toHaveBeenCalledExactlyOnceWith(account(), {
      kind: 'offer',
      itemId: '123',
      conversationId: '171',
      sellerId: '33',
      originalPriceCents: 5000,
      currency: 'EUR',
      priceCents: 4000,
    });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(syncInbox).not.toHaveBeenCalled();
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  it('verwirft nach dem Chatwechsel die verspätete Artikelantwort', async () => {
    const { fixture, readItem, send } = buyerChat();
    const opening = fixture.componentInstance.open();
    selectionVersion.update((version) => version + 1);
    await opening;
    expect(readItem).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.item()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Angebotsknopf im bestehenden Chat', () => {
  it('öffnet ohne vorhandenes Angebot nur den kompakten Preisdialog', async () => {
    const { fixture, component, element } = await render();
    expect(api.read).toHaveBeenCalledExactlyOnceWith(scope);
    const button = element.querySelector<HTMLButtonElement>(
      '[data-conversation-offer-open] button',
    );
    expect(button?.disabled).toBe(false);
    button?.click();
    await settle(fixture);
    expect(component.dialogOpen()).toBe(true);
    expect(element.querySelector('[role="dialog"]')?.textContent).toContain('Artikelpreis');
    expect(element.querySelector('#conversation-offer-price')).not.toBeNull();
    expect(element.querySelector('textarea')).toBeNull();
    expect(api.enqueue).not.toHaveBeenCalled();
  });

  it('blendet verkaufte oder nicht mehr verfügbare Artikel aus', async () => {
    api.read.mockResolvedValue({ ...context, available: false, canSend: false });
    const { component, element } = await render();
    expect(element.querySelector('[data-conversation-offer-open]')).toBeNull();
    component.openOffer();
    expect(component.dialogOpen()).toBe(false);
  });

  it('lässt den Knopf bei fehlender Versandfreigabe sichtbar und deaktiviert', async () => {
    permission.set(false);
    const { fixture, component, element } = await render();
    expect(
      element.querySelector<HTMLButtonElement>('[data-conversation-offer-open] button')?.disabled,
    ).toBe(true);
    component.openOffer();
    expect(component.dialogOpen()).toBe(false);
    permission.set(true);
    manage.set(false);
    await settle(fixture);
    expect(element.querySelector('[data-conversation-offer-open]')).not.toBeNull();
    expect(component.canSend()).toBe(false);
  });

  it.each([
    { mode: 'local', supported: false, allowed: false },
    { mode: 'local', supported: true, allowed: true },
    { mode: 'cloud', supported: false, allowed: true },
  ])(
    'prüft bei $mode die lokale Angebotsfähigkeit $supported vor dem Einreihen',
    async ({ mode, supported, allowed }) => {
      account.set({ ...account(), executionMode: mode });
      sellerOffersAvailable.set(supported);
      const { component, element } = await render();
      expect(
        element.querySelector<HTMLButtonElement>('[data-conversation-offer-open] button')?.disabled,
      ).toBe(!allowed);
      expect(element.textContent?.includes('Erweiterung aktualisieren.')).toBe(
        mode === 'local' && !supported,
      );
      component.openOffer();
      component.offerPrice.setValue(35);
      await component.sendOffer();
      expect(api.enqueue).toHaveBeenCalledTimes(allowed ? 1 : 0);
    },
  );

  it('reiht nach verlorener lokaler Angebotsfähigkeit auch aus einem offenen Dialog nichts ein', async () => {
    account.set({ ...account(), executionMode: 'local' });
    sellerOffersAvailable.set(true);
    const { component } = await render();
    component.openOffer();
    expect(component.dialogOpen()).toBe(true);
    component.offerPrice.setValue(35);
    sellerOffersAvailable.set(false);
    await component.sendOffer();
    expect(api.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { price: null, message: 'Gib einen gültigen Betrag ein.' },
    { price: 24.99, message: 'Gib mindestens 25,00' },
    { price: 50, message: 'Gib weniger als 50,00' },
    { price: 35.001, message: 'Verwende höchstens zwei Nachkommastellen.' },
  ])('prüft $price erst beim Absenden direkt am Feld', async ({ price, message }) => {
    const { component, fixture, element } = await render();
    component.openOffer();
    await settle(fixture);
    component.offerPrice.setValue(price);
    await settle(fixture);
    expect(component.priceError()).toBeNull();
    await component.sendOffer();
    await settle(fixture);
    expect(component.priceError()).toContain(message);
    expect(element.querySelector('[role="dialog"]')?.textContent).toContain(message);
    expect(api.enqueue).not.toHaveBeenCalled();
  });

  it('sendet genau einen Auftrag und aktualisiert die bestehende Aktionsübersicht', async () => {
    const { component } = await render();
    component.openOffer();
    component.offerPrice.setValue(25);
    await Promise.all([component.sendOffer(), component.sendOffer()]);
    expect(api.enqueue).toHaveBeenCalledOnce();
    expect(api.enqueue.mock.calls[0]).toEqual([
      expect.objectContaining({ ...scope, itemId: '123', originalPriceCents: 5000 }),
      expect.any(String),
      2500,
    ]);
    expect(overviewRefresh).toHaveBeenCalledOnce();
    expect(component.dialogOpen()).toBe(false);
    expect(component.canSend()).toBe(false);
  });

  it('behält eine unklare Anfrage beim Wiederöffnen und sperrt einen geänderten Betrag', async () => {
    api.enqueue.mockRejectedValueOnce(new Error('network'));
    const first = await render();
    first.component.openOffer();
    first.component.offerPrice.setValue(35);
    await first.component.sendOffer();
    const requestId = api.enqueue.mock.calls[0][1];
    first.fixture.destroy();
    const second = await render();
    second.component.openOffer();
    expect(second.component.offerPrice.value).toBe(35);
    second.component.offerPrice.setValue(40);
    await second.component.sendOffer();
    expect(api.enqueue).toHaveBeenCalledOnce();
    expect(second.component.error()).toContain('unbestätigt');
    second.component.offerPrice.setValue(35);
    await second.component.sendOffer();
    expect(api.enqueue.mock.calls[1][1]).toBe(requestId);
  });

  it('bindet eine unklare Wiederholung auch an den ursprünglichen Artikelpreis', async () => {
    api.enqueue.mockRejectedValueOnce(new Error('network'));
    const { component, fixture } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    await component.sendOffer();
    const requestId = api.enqueue.mock.calls[0][1];
    component.closeOffer();
    api.read.mockResolvedValue({ ...context, originalPriceCents: 6000 });
    await component.refresh();
    await settle(fixture);
    component.openOffer();
    await component.sendOffer();
    expect(api.enqueue.mock.calls[1][0].originalPriceCents).toBe(5000);
    expect(api.enqueue.mock.calls[1][1]).toBe(requestId);
  });

  it('schließt beim Gesprächswechsel und übernimmt keine verspätete Antwort', async () => {
    let finish: ((value: { id: string; state: string }) => void) | undefined;
    api.enqueue.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { component, fixture } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    const sending = component.sendOffer();
    selectedConversationId.set('other-chat');
    fixture.componentRef.setInput('conversation', { ...conversation, id: 'other-chat' });
    await settle(fixture);
    component.openOffer();
    expect(component.dialogOpen()).toBe(true);
    finish?.({ id: 'old-job', state: 'queued' });
    await sending;
    await settle(fixture);
    expect(component.dialogOpen()).toBe(true);
    expect(component.offerPrice.value).toBeNull();
    expect(component.canSend()).toBe(true);
  });

  it('verwirft einen verspäteten Kontext eines zuvor ausgewählten Kontos', async () => {
    let finish: ((value: ConversationOfferContext) => void) | undefined;
    api.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { component, fixture } = await render();
    expect(component.visible()).toBe(false);
    account.set({ ...account(), connectionId: 'other-account' });
    selectionVersion.update((version) => version + 1);
    fixture.componentRef.setInput('conversation', {
      ...conversation,
      connectionId: 'other-account',
    });
    api.read.mockResolvedValue({ ...context, connectionId: 'other-account', available: false });
    await settle(fixture);
    finish?.(context);
    await settle(fixture);
    expect(component.visible()).toBe(false);
    expect(component.offer()?.connectionId).toBe('other-account');
  });

  it('lässt nach einer bestätigten Ablehnung eine neue korrigierte Anfrage zu', async () => {
    api.enqueue.mockRejectedValueOnce(new ConversationOfferApiError('22023'));
    const { component, fixture } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    await component.sendOffer();
    await settle(fixture);
    component.offerPrice.setValue(40);
    await component.sendOffer();
    expect(api.enqueue).toHaveBeenCalledTimes(2);
    expect(api.enqueue.mock.calls[1][1]).not.toBe(api.enqueue.mock.calls[0][1]);
  });

  it('entsperrt nach bestätigtem Abschluss und erzeugt für ein neues Angebot eine neue Kennung', async () => {
    const { component, fixture } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    await component.sendOffer();
    overviewActions.set([
      {
        id: 'negotiation:job',
        source: 'negotiation',
        sourceId: 'job',
        isAutomated: false,
        kind: 'send_offer',
        state: 'succeeded',
        conversationId: 'chat',
        messageId: null,
        offerId: '321',
        partnerName: 'Anna',
        itemTitle: 'Schal',
        priceCents: 3500,
        currency: 'EUR',
        textPreview: null,
        createdAt: '2026-12-11T12:00:00Z',
        updatedAt: '2026-12-11T12:01:00Z',
        errorCode: null,
      },
    ]);
    await settle(fixture);
    expect(component.canSend()).toBe(true);
    component.openOffer();
    component.offerPrice.setValue(35);
    await component.sendOffer();
    expect(api.enqueue).toHaveBeenCalledTimes(2);
    expect(api.enqueue.mock.calls[1][1]).not.toBe(api.enqueue.mock.calls[0][1]);
  });

  it('aktualisiert die Freigabe auch nach Abschluss einer anderen Verhandlungsaktion', async () => {
    const counter: VintedAction = {
      id: 'negotiation:counter',
      source: 'negotiation',
      sourceId: 'counter',
      isAutomated: false,
      kind: 'counter',
      state: 'queued',
      conversationId: 'chat',
      messageId: 'message',
      offerId: '321',
      partnerName: 'Anna',
      itemTitle: 'Schal',
      priceCents: 3500,
      currency: 'EUR',
      textPreview: null,
      createdAt: '2026-12-11T12:00:00Z',
      updatedAt: '2026-12-11T12:00:00Z',
      errorCode: null,
    };
    overviewActions.set([counter]);
    api.read.mockResolvedValueOnce({ ...context, pending: true });
    const { component, fixture } = await render();
    expect(component.canSend()).toBe(false);
    overviewActions.set([{ ...counter, state: 'succeeded', updatedAt: '2026-12-11T12:01:00Z' }]);
    await settle(fixture);
    expect(api.read).toHaveBeenCalledTimes(2);
    expect(component.canSend()).toBe(true);
  });

  it('holt den Abschluss auch ohne erstes Übersichtsergebnis bei deaktivierter Aktionsübersicht nach', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { component, fixture } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    await component.sendOffer();
    expect(overviewRefresh).toHaveBeenCalledOnce();
    expect(overviewActions()).toEqual([]);
    expect(component.canSend()).toBe(false);

    overviewRefresh.mockImplementationOnce(async () => overviewActions.set([completedOffer]));
    visibility.mockReturnValue('hidden');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(overviewRefresh).toHaveBeenCalledOnce();
    visibility.mockReturnValue('visible');
    await vi.advanceTimersByTimeAsync(15_000);
    await settle(fixture);
    expect(overviewRefresh).toHaveBeenCalledTimes(2);
    expect(component.canSend()).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(overviewRefresh).toHaveBeenCalledTimes(2);
    expect(api.enqueue).toHaveBeenCalledOnce();
  });

  it('prüft einen Favoritenauftrag ohne Übersichtseintrag bis zum Abschluss und erholt sich von Lesefehlern', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    api.read.mockResolvedValueOnce({ ...context, pending: true });
    const { component, fixture } = await render();
    expect(component.canSend()).toBe(false);
    api.read.mockRejectedValueOnce(new Error('temporarily unavailable'));
    await vi.advanceTimersByTimeAsync(15_000);
    await settle(fixture);
    expect(component.offer()?.pending).toBe(true);
    expect(component.canSend()).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    await settle(fixture);
    expect(component.offer()?.pending).toBe(false);
    expect(component.canSend()).toBe(true);
    expect(overviewActions()).toEqual([]);
    expect(overviewRefresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(overviewRefresh).toHaveBeenCalledTimes(2);
    expect(api.enqueue).not.toHaveBeenCalled();
  });

  it('gleicht eine verspätete Warteschlangenantwort mit einem unveränderten bestätigten Verlauf ab', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    let finish: ((value: { id: string; state: string }) => void) | undefined;
    api.enqueue.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { component, fixture } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    const sending = component.sendOffer();
    overviewActions.set([completedOffer]);
    await settle(fixture);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(overviewRefresh).not.toHaveBeenCalled();
    finish?.({ id: 'job', state: 'queued' });
    await sending;
    await settle(fixture);
    expect(component.canSend()).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    await settle(fixture);
    expect(component.canSend()).toBe(true);
    expect(overviewRefresh).toHaveBeenCalledTimes(2);
  });

  it('löst einen bestätigten lokalen Blocker anhand des frischen Kontexts, wenn sein Abschluss nicht mehr in der Übersicht steht', async () => {
    const first = await render();
    first.component.openOffer();
    first.component.offerPrice.setValue(35);
    await first.component.sendOffer();
    const requests = TestBed.inject(VintedConversationOfferRequestStore);
    const key = requests.key(scope);
    expect(requests.get(key)?.receipt?.state).toBe('queued');
    first.fixture.destroy();

    overviewActions.set(
      Array.from({ length: 10 }, (_, index) => ({
        ...completedOffer,
        id: `negotiation:other-${index}`,
        sourceId: `other-${index}`,
        conversationId: `other-chat-${index}`,
      })),
    );
    const second = await render();
    expect(second.component.offer()?.pending).toBe(false);
    expect(second.component.canSend()).toBe(true);
    expect(requests.get(key)).toBeNull();
    expect(api.enqueue).toHaveBeenCalledOnce();
    expect(overviewActions().some((action) => action.sourceId === 'job')).toBe(false);
  });

  it('löst den Blocker nicht durch einen vor der Auftragsbestätigung gestarteten Kontextabruf', async () => {
    let finishEnqueue: ((value: { id: string; state: string }) => void) | undefined;
    api.enqueue.mockReturnValue(
      new Promise((resolve) => {
        finishEnqueue = resolve;
      }),
    );
    const { component } = await render();
    component.openOffer();
    component.offerPrice.setValue(35);
    const sending = component.sendOffer();
    let finishRead: ((value: ConversationOfferContext) => void) | undefined;
    api.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    const reading = component.refresh();

    finishEnqueue?.({ id: 'job', state: 'queued' });
    await sending;
    finishRead?.(context);
    await reading;
    const requests = TestBed.inject(VintedConversationOfferRequestStore);
    const key = requests.key(scope);
    expect(component.canSend()).toBe(false);
    expect(requests.get(key)?.receipt?.state).toBe('queued');

    await component.refresh();
    expect(component.canSend()).toBe(true);
    expect(requests.get(key)).toBeNull();
    expect(api.enqueue).toHaveBeenCalledOnce();
  });
});
