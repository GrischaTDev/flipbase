import { VintedRatingComponent } from '../../../accounts/components/vinted-rating/vinted-rating.component';
import { ElementRef, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ActionStatusIndicatorComponent } from '../../../../shared/components/action-status-indicator/action-status-indicator.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import {
  MarketplaceApiError,
  MarketplaceApiService,
} from '../../../../shared/services/marketplace-api.service';
import { VintedCloudBrowserApiService } from '../../../accounts/services/vinted-cloud-browser-api.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedInboxUnreadCountStore } from '../../services/vinted-inbox-unread-count.store';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import {
  parseMarketplacePage,
  parseMarketplaceSnapshot,
} from '../../../../shared/models/marketplace-response';
import type { AccountScope } from '../../../../shared/models/marketplace.models';
import type {
  LocalQueuedMessage,
  MarketplaceEntry,
  MarketplacePage,
} from '../../../../shared/models/marketplace-read.models';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { VintedMessagesComponent } from './vinted-messages.component';
import { AppDisplayPreferencesService } from '../../../../../../core/services/app-display-preferences.service';
import { VintedActionOverviewApiService } from '../../../actions/services/vinted-action-overview-api.service';
import { VintedActionOverviewComponent } from '../../../actions/components/vinted-action-overview/vinted-action-overview.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { VintedOfferActionsComponent } from '../vinted-offer-actions/vinted-offer-actions.component';
import { VintedShippingLabelStore } from '../../../sales/services/vinted-shipping-label.store';
import { VintedShippingLabelActionsComponent } from '../../../sales/components/vinted-shipping-label-actions/vinted-shipping-label-actions.component';
import { VintedNegotiationApiService } from '../../services/vinted-negotiation-api.service';
import { VintedConversationOfferApiService } from '../../services/vinted-conversation-offer-api.service';
import type { ConversationOfferScope } from '../../models/vinted-conversation-offer';
import { VintedNegotiationActionStore } from '../../services/vinted-negotiation-action.store';
import { VintedChatPendingBubbleComponent } from '../vinted-chat-pending-bubble/vinted-chat-pending-bubble.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { VintedLocalExtensionStore } from '../../../accounts/services/vinted-local-extension.store';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';
import { VintedAccountViewService } from '../../../accounts/services/vinted-account-view.service';
import { CustomSearchInputComponent } from '../../../../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import imageCompression from 'browser-image-compression';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';

vi.mock('browser-image-compression', () => ({
  default: Object.assign(vi.fn(), { getDataUrlFromFile: vi.fn() }),
}));

const accounts = createMarketplaceFixtures().connections;
const detailResult = { status: 'success', observedAt: '2026-10-06T10:00:00Z' } as const;
const emptyPage = { items: [], total: 0, nextCursor: null };
function snapshot(scope: AccountScope) {
  return parseMarketplaceSnapshot(
    {
      ...scope,
      profile: null,
      publications: emptyPage,
      sales: emptyPage,
      activity: emptyPage,
      conversations: {
        items: [
          {
            ...scope,
            id: 'conversation-1',
            title: 'Anfrage zum Schal',
            text: 'Ist er noch da?',
            unread: true,
            occurredAt: '2026-10-01T12:00:00Z',
          },
        ],
        total: 1,
        nextCursor: null,
      },
    },
    scope,
  );
}
function messages(
  scope: AccountScope,
  items: Record<string, unknown>[] = [
    {
      id: 'message-1',
      text: '<b>Hallo!</b>',
      direction: 'inbound',
      messageType: 'text',
      occurredAt: '2026-10-01T12:00:00Z',
    },
    {
      id: 'message-2',
      title: 'Preisangebot',
      text: 'Kannst du 12 Euro machen?',
      priceLabel: '12,00 €',
      direction: 'outbound',
      messageType: 'offer_message',
    },
    { id: 'message-3', text: 'Bestellung abgeschlossen', messageType: 'status_message' },
  ],
  nextCursor: string | null = null,
): MarketplacePage<MarketplaceEntry> {
  return parseMarketplacePage(
    {
      items: items.map((item) => ({ ...scope, ...item, conversationId: 'conversation-1' })),
      total: items.length,
      nextCursor,
    },
    scope,
    'conversation-1',
  );
}
let restore: (() => void) | undefined;
let workspace = signal({ id: accounts[0].workspaceId, archived_at: null });
let params = new BehaviorSubject(convertToParamMap({}));
let api: {
  listConnections: ReturnType<typeof vi.fn>;
  readSnapshot: ReturnType<typeof vi.fn>;
  readPage: ReturnType<typeof vi.fn>;
  readVintedList: ReturnType<typeof vi.fn<MarketplaceApiService['readVintedList']>>;
  markConversationRead: ReturnType<typeof vi.fn>;
};
let store: MarketplaceAccountStore;
let overviewEnabled = signal(false);
let browserApi: { readConversation: ReturnType<typeof vi.fn> };
let local: {
  error: ReturnType<typeof signal<string | null>>;
  busy: ReturnType<typeof signal<boolean>>;
  messagesAllowed: ReturnType<typeof signal<boolean>>;
  sellerOffersAvailable: ReturnType<typeof signal<boolean>>;
  inboxImported: ReturnType<typeof signal<null>>;
  hasValidBinding: ReturnType<typeof vi.fn<() => boolean>>;
  approveInbox: ReturnType<typeof vi.fn>;
  syncInbox: ReturnType<typeof vi.fn>;
  openInboxConversation: ReturnType<typeof vi.fn>;
};
let messaging: {
  canSend: ReturnType<typeof vi.fn<() => boolean>>;
  cloudSendAllowed: ReturnType<typeof signal<boolean>>;
  localSendUpdateRequired: ReturnType<typeof signal<boolean>>;
  revokeCloudSend: ReturnType<typeof vi.fn>;
  messages: ReturnType<typeof signal<LocalQueuedMessage[]>>;
  busy: ReturnType<typeof signal<boolean>>;
  error: ReturnType<typeof signal<string | null>>;
  load: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  sendRemaining: ReturnType<typeof vi.fn>;
  retry: ReturnType<typeof vi.fn>;
};
let dialog: { ask: ReturnType<typeof vi.fn>; showNotice: ReturnType<typeof vi.fn> };
beforeAll(async () => {
  registerLocaleData(localeDe, 'de');
  restore = await prepareMarketplaceRendering([
    {
      type: VintedRatingComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-rating/vinted-rating.component.ts',
    },
    {
      type: ActionStatusIndicatorComponent,
      path: 'src/app/features/marketplaces/shared/components/action-status-indicator/action-status-indicator.component.ts',
    },
    {
      type: VintedActionOverviewComponent,
      path: 'src/app/features/marketplaces/vinted/actions/components/vinted-action-overview/vinted-action-overview.component.ts',
    },
    {
      type: VintedOfferActionsComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-offer-actions/vinted-offer-actions.component.ts',
    },
    {
      type: VintedShippingLabelActionsComponent,
      path: 'src/app/features/marketplaces/vinted/sales/components/vinted-shipping-label-actions/vinted-shipping-label-actions.component.ts',
    },
    {
      type: VintedChatPendingBubbleComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-chat-pending-bubble/vinted-chat-pending-bubble.component.ts',
    },
    {
      type: VintedMessagesComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-messages/vinted-messages.component.ts',
    },
    ...[
      [ButtonComponent, 'button'],
      [BadgeComponent, 'badge'],
      [CardComponent, 'card'],
      [ProductThumbnailComponent, 'product-thumbnail'],
      [CustomSearchInputComponent, 'custom-search-input'],
      [CustomSelectComponent, 'custom-select'],
      [TextFieldComponent, 'text-field'],
      [LoadingIndicatorComponent, 'loading-indicator'],
      [ModalShellComponent, 'modal-shell'],
      [NumberInputComponent, 'number-input'],
      [NoticeBannerComponent, 'notice-banner'],
    ].map(([type, name]) => ({
      type,
      path: `src/app/shared/components/${name}/${name}.component.ts`,
    })),
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());
beforeEach(() => {
  overviewEnabled = signal(false);
  vi.mocked(imageCompression).mockReset();
  vi.mocked(imageCompression.getDataUrlFromFile).mockReset();
  workspace = signal({ id: accounts[0].workspaceId, archived_at: null });
  params = new BehaviorSubject(convertToParamMap({}));
  api = {
    listConnections: vi.fn().mockResolvedValue({ canManage: true, connections: accounts }),
    readSnapshot: vi.fn().mockImplementation(async (scope: AccountScope) => snapshot(scope)),
    readPage: vi.fn().mockImplementation(async (scope: AccountScope) => messages(scope)),
    readVintedList: vi.fn().mockResolvedValue({ ...emptyPage, filterCounts: {} }),
    markConversationRead: vi.fn().mockResolvedValue(true),
  };
  local = {
    error: signal<string | null>(null),
    busy: signal(false),
    messagesAllowed: signal(false),
    sellerOffersAvailable: signal(false),
    inboxImported: signal(null),
    hasValidBinding: vi.fn().mockReturnValue(true),
    approveInbox: vi.fn().mockResolvedValue(undefined),
    syncInbox: vi.fn().mockResolvedValue(undefined),
    openInboxConversation: vi.fn().mockResolvedValue(detailResult),
  };
  messaging = {
    canSend: vi.fn().mockImplementation(() => {
      const store = TestBed.inject(MarketplaceAccountStore);
      return (
        store.canManage() &&
        store.selectedConnection()?.status === 'connected' &&
        (store.selectedConnection()?.executionMode === 'cloud' ||
          (local.hasValidBinding() && local.messagesAllowed()))
      );
    }),
    cloudSendAllowed: signal(false),
    localSendUpdateRequired: signal(false),
    revokeCloudSend: vi.fn(),
    messages: signal([]),
    busy: signal(false),
    error: signal(null),
    load: vi.fn().mockResolvedValue(undefined),
    send: vi.fn().mockResolvedValue(true),
    sendRemaining: vi.fn().mockResolvedValue(undefined),
    retry: vi.fn().mockResolvedValue(true),
  };
  dialog = {
    ask: vi.fn().mockResolvedValue(false),
    showNotice: vi.fn().mockResolvedValue(true),
  };
  browserApi = { readConversation: vi.fn().mockResolvedValue(detailResult.observedAt) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: VintedShippingLabelStore,
        useValue: {
          load: vi.fn(),
          findForSale: vi.fn(),
          request: vi.fn(),
          requesting: signal(new Set<string>()),
        },
      },
      MarketplaceAccountStore,
      {
        provide: AppDisplayPreferencesService,
        useValue: { actionOverviewEnabled: overviewEnabled },
      },
      {
        provide: VintedActionOverviewApiService,
        useValue: { read: vi.fn().mockResolvedValue({ actions: [] }) },
      },
      { provide: VintedLocalExtensionStore, useValue: local },
      { provide: VintedMessagingStore, useValue: messaging },
      { provide: VintedNegotiationApiService, useValue: { enqueue: vi.fn(), read: vi.fn() } },
      {
        provide: VintedConversationOfferApiService,
        useValue: {
          read: vi.fn().mockImplementation(async (scope: ConversationOfferScope) => ({
            ...scope,
            available: false,
            canSend: false,
            pending: false,
            itemId: null,
            originalPriceCents: null,
            currency: null,
          })),
          enqueue: vi.fn(),
        },
      },
      { provide: ConfirmDialogService, useValue: dialog },
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: params, snapshot: { queryParamMap: params.value } },
      },
      {
        provide: AuthService,
        useValue: {
          currentUser: signal({ id: 'user-a' }),
          session: signal({ access_token: 'test-token' }),
        },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: MarketplaceApiService, useValue: api },
      { provide: VintedCloudBrowserApiService, useValue: browserApi },
    ],
  });
  store = TestBed.inject(MarketplaceAccountStore);
  vi.spyOn(store, 'refreshCloudConversation').mockResolvedValue({ status: 'cancelled' });
});
async function settle(fixture: ComponentFixture<VintedMessagesComponent>) {
  fixture.detectChanges();
  TestBed.tick();
  for (let index = 0; index < 15; index++) await Promise.resolve();
  fixture.detectChanges();
  TestBed.tick();
}
async function render() {
  const fixture = TestBed.createComponent(VintedMessagesComponent);
  // Der vorhandene Vitest-JIT-Lauf erzeugt keine Signal-ViewQuery-Metadaten.
  // Nur diese Frameworkabfrage ergänzen; Fokus und Scrollverhalten laufen im echten DOM.
  for (const [property, selector] of [
    ['heading', '[data-conversation-heading]'],
    ['listHeading', '#vinted-conversations-title'],
    ['log', '[role="log"]'],
  ]) {
    Object.defineProperty(fixture.componentInstance, property, {
      value: () => {
        const element = fixture.nativeElement.querySelector(selector);
        return element ? new ElementRef(element) : undefined;
      },
    });
  }
  await settle(fixture);
  return fixture;
}
function button(fixture: ComponentFixture<VintedMessagesComponent>, text: string) {
  const result = [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
  ].find((node) => node.textContent?.includes(text) || node.getAttribute('aria-label') === text);
  if (!result) throw new Error(`Button fehlt: ${text}`);
  return result;
}
describe('Freigabe aktueller Käuferangebote', () => {
  it('zeigt Angebot senden im Artikelstreifen eines bestehenden Chats mit reiner Favoritennachricht', async () => {
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'favorite-message',
          direction: 'outbound',
          messageType: 'text',
          text: 'Danke für Deinen Favoriten!',
          isAutomated: true,
        },
      ]),
    );
    vi.spyOn(TestBed.inject(VintedConversationOfferApiService), 'read').mockImplementation(
      async (scope) => ({
        ...scope,
        available: true,
        canSend: true,
        pending: false,
        itemId: '123',
        originalPriceCents: 5000,
        currency: 'EUR',
      }),
    );
    messaging.cloudSendAllowed.set(true);
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    await fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    const offerButton = fixture.nativeElement.querySelector('[data-conversation-offer-open]');
    expect(offerButton?.textContent).toContain('Angebot senden');
    expect(offerButton?.closest('[data-conversation-item-row]')).not.toBeNull();
    expect(offerButton?.closest('a')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-offer-actions]')).toBeNull();
  });

  function offerComponent() {
    const scope = { workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId };
    const account = {
      ...accounts[0],
      externalAccountId: '22',
      executionMode: 'cloud' as const,
      status: 'connected' as const,
    };
    vi.spyOn(store, 'selectedConnection').mockReturnValue(account);
    vi.spyOn(store, 'canManage').mockReturnValue(true);
    vi.spyOn(store, 'loadingMessages').mockReturnValue(false);
    messaging.canSend.mockReturnValue(true);
    messaging.cloudSendAllowed.set(true);
    const component = TestBed.createComponent(VintedMessagesComponent).componentInstance;
    const offer = {
      offerId: '123',
      transactionId: '456',
      itemId: '789',
      buyerId: '11',
      sellerId: '22',
      originalPriceCents: 5000,
      offeredPriceCents: 2000,
      currency: 'EUR',
      status: 'pending',
    };
    const entry = messages(scope, [
      {
        id: 'offer',
        occurredAt: '2026-09-01T12:00:00Z',
        direction: 'inbound',
        messageType: 'offer_request_message',
        negotiationOffer: offer,
      },
    ]).items[0];
    const conversation = signal({
      ...entry,
      id: 'conversation-1',
      partnerId: '11',
      itemId: '789',
      transactionStatus: 'negotiating',
    });
    const transcript = signal<readonly MarketplaceEntry[]>([entry]);
    Object.defineProperty(component.chat, 'conversation', { value: conversation });
    Object.defineProperty(component.chat, 'transcript', { value: transcript });
    Object.defineProperty(component.chat, 'context', { value: () => 'context' });
    Object.defineProperty(component.chat, 'isRefreshingConversation', { value: () => false });
    Object.defineProperty(component.chat, 'conversationReadError', { value: () => null });
    return { component, entry, transcript, conversation };
  }
  it('erlaubt ein zeitlich altes, aber weiterhin aktuelles belegtes Angebot', () => {
    const { component, entry } = offerComponent();
    expect(component.presentation.canActOnOffer(entry)).toBe(true);
    messaging.cloudSendAllowed.set(false);
    expect(component.presentation.canActOnOffer(entry)).toBe(false);
  });
  it('zeigt eine beauftragte Annahme als eigene Kachel, bis Vinted den neuen Angebotsstand liefert', () => {
    const { component, entry } = offerComponent();
    const actions = TestBed.inject(VintedNegotiationActionStore);
    expect(component.presentation.offerActionTile(entry)).toBeNull();
    actions.record(actions.key(entry), { id: 'job-1', state: 'queued' }, 'accept');
    expect(component.presentation.offerActionTile(entry)).toMatchObject({
      title: 'Angebot annehmen',
      detail: '20,00 €',
      statusLabel: 'Preis wird angenommen',
      pending: true,
    });
    actions.record(actions.key(entry), { id: 'job-1', state: 'failed' });
    expect(component.presentation.offerActionTile(entry)).toMatchObject({
      statusLabel: 'Fehlgeschlagen',
      statusTone: 'critical',
      pending: false,
    });
    actions.record(actions.key(entry), { id: 'job-1', state: 'sent' });
    expect(component.presentation.offerActionTile(entry)).toMatchObject({
      statusLabel: 'Angebot angenommen',
      pending: false,
    });
    expect(
      component.presentation.offerActionTile({ ...entry, offerStatus: 'accepted' }),
    ).toBeNull();
  });
  it('sperrt überholte, unvollständige und fremde Angebote', () => {
    const { component, entry, transcript } = offerComponent();
    expect(component.presentation.canActOnOffer({ ...entry, negotiationOffer: null })).toBe(false);
    expect(component.presentation.canActOnOffer({ ...entry, connectionId: 'foreign' })).toBe(false);
    expect(component.presentation.canActOnOffer({ ...entry, offerStatus: 'accepted' })).toBe(false);
    transcript.set([
      entry,
      {
        ...entry,
        id: 'newer',
        occurredAt: '2026-10-09T12:00:00Z',
        direction: 'outbound',
        messageType: 'offer_message',
        negotiationOffer: null,
      },
    ]);
    expect(component.presentation.canActOnOffer(entry)).toBe(false);
  });
  it('sperrt falsche Artikel und abgeschlossene Gespräche', () => {
    const { component, entry, conversation } = offerComponent();
    conversation.update((current) => ({ ...current, itemId: 'foreign' }));
    expect(component.presentation.canActOnOffer(entry)).toBe(false);
    conversation.update((current) => ({ ...current, itemId: '789', transactionStatus: 'sold' }));
    expect(component.presentation.canActOnOffer(entry)).toBe(false);
  });
  it('sperrt Angebote auch mit einem ausgeblendeten bestätigten Kaufbeleg', () => {
    const { component, entry, transcript } = offerComponent();
    transcript.set([
      entry,
      {
        ...entry,
        id: 'purchase',
        messageType: 'purchase',
        negotiationOffer: null,
        negotiationEvent: { id: '71', transactionId: '71', type: 'purchased', confirmed: true },
      },
    ]);
    expect(component.presentation.canActOnOffer(entry)).toBe(false);
    expect(
      component.presentation.datedTranscript().some((row) => row.entry.id === 'purchase'),
    ).toBe(false);
  });
});
describe('Vollständiges Laden eines Gesprächs', () => {
  function useLocalAccount() {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    local.messagesAllowed.set(true);
  }

  it('liest beim bewussten Übersichtseinstieg denselben Vinted-Detailverlauf', async () => {
    useLocalAccount();
    params.next(
      convertToParamMap({
        connectionId: accounts[0].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    const fixture = await render();
    await settle(fixture);
    expect(local.openInboxConversation).toHaveBeenCalledWith(
      'conversation-1',
      expect.any(Function),
    );
  });
  it('wartet beim Übersichtseinstieg die noch laufende Prüfung des Nachrichtenzugriffs ab', async () => {
    useLocalAccount();
    local.messagesAllowed.set(false);
    local.busy.set(true);
    let finish: (() => void) | undefined;
    local.openInboxConversation.mockImplementation(() =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }).then(() => detailResult),
    );
    params.next(
      convertToParamMap({
        connectionId: accounts[0].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    const fixture = await render();
    await settle(fixture);
    expect(local.openInboxConversation).toHaveBeenCalledWith(
      'conversation-1',
      expect.any(Function),
    );
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Wird aktualisiert',
    );
    local.messagesAllowed.set(true);
    local.busy.set(false);
    finish?.();
    await settle(fixture);
    expect(local.openInboxConversation).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])(
    'kennzeichnet Cache auch mit Aktionsübersicht=%s neutral',
    async (enabled) => {
      overviewEnabled.set(enabled);
      const fixture = await render();
      button(fixture, 'Anfrage zum Schal').click();
      await settle(fixture);
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).toContain('Gespeicherter Stand');
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).not.toContain('Synchronisiert');
      expect(
        fixture.nativeElement.querySelector('[data-conversation-item]')?.textContent,
      ).toContain('Artikel noch nicht geladen');
    },
  );
  it('ersetzt im Verkaufschat den Abruf durch den Link zur gespeicherten Datei', async () => {
    const base = snapshot(accounts[0]);
    const savedLabelId = signal<string | null>(null);
    const labels = TestBed.inject(VintedShippingLabelStore);
    vi.mocked(labels.findForSale).mockImplementation((sale) =>
      savedLabelId() && sale.shipmentId === '51458635363'
        ? ({ id: savedLabelId(), connectionId: sale.connectionId } as ReturnType<
            typeof labels.findForSale
          >)
        : null,
    );
    api.readSnapshot.mockImplementation(async (scope: AccountScope) =>
      parseMarketplaceSnapshot(
        {
          ...scope,
          profile: null,
          publications: emptyPage,
          activity: emptyPage,
          conversations: { items: base.conversations.items, total: 1, nextCursor: null },
          sales: {
            items: [
              {
                ...scope,
                id: 'sale-1',
                shipmentId: '51458635363',
                title: 'Schal',
                saleState: 'sold',
                conversationId: 'conversation-1',
                shippingLabelAction: 'available',
                shippingDeadline: '16 Nov. 10:00',
              },
            ],
            total: 1,
            nextCursor: null,
          },
        },
        scope,
      ),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const actions = fixture.nativeElement.querySelector('[data-conversation-shipping-label]');
    expect(actions?.textContent).toContain('Versandschein abholen');
    button(fixture, 'Versandschein abholen').click();
    expect(labels.request).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sale-1' }),
      accounts[0].displayName,
    );
    expect(actions?.textContent).toContain('Verschicken bis 16 Nov. 10:00');
    expect(labels.load).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: accounts[0].connectionId }),
    );
    savedLabelId.set('7');
    await settle(fixture);
    expect(actions?.textContent).not.toContain('Versandschein abholen');
    expect(actions?.querySelector('a')?.getAttribute('href')).toContain('labelId=7');
  });
  it('überträgt einen fremden lokalen Fehler nicht auf ein gespeichertes Gespräch', async () => {
    const fixture = await render();
    local.error.set('Ein anderer Abruf ist fehlgeschlagen');
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Gespeicherter Stand',
    );
  });
  it.each([false, true])(
    'zeigt bestätigten Gesprächsabgleich auch mit Aktionsübersicht=%s',
    async (enabled) => {
      overviewEnabled.set(enabled);
      useLocalAccount();
      let checked = false;
      api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
        const current = snapshot(scope);
        return {
          ...current,
          conversations: {
            ...current.conversations,
            items: current.conversations.items.map((entry) => ({
              ...entry,
              detailCheckedAt: checked ? '2026-10-06T10:00:00Z' : null,
            })),
          },
        };
      });
      const fixture = await render();
      const entry = store.snapshot()?.conversations.items[0];
      if (!entry) throw new Error('Testgespräch fehlt');
      local.openInboxConversation.mockImplementation(async () => {
        checked = true;
        await store.refreshLocalConnection(entry, true);
        return detailResult;
      });
      await fixture.componentInstance.openConversation(entry);
      await settle(fixture);
      const status = fixture.nativeElement.querySelector('[data-conversation-sync]');
      expect(status?.textContent).toContain('Synchronisiert');
      expect(status?.getAttribute('title')).toContain('06.10.2026');
    },
  );
  it('zeigt ein Cloud-Gespräch nach tatsächlicher Detailübernahme als synchronisiert', async () => {
    vi.mocked(store.refreshCloudConversation).mockRestore();
    let checked = false;
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'cloud-message',
          text: checked ? 'Aktuelle Cloud-Nachricht' : 'Alter Verlauf',
          direction: 'inbound',
        },
      ]),
    );
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      return {
        ...current,
        conversations: {
          ...current.conversations,
          items: current.conversations.items.map((entry) => ({
            ...entry,
            detailCheckedAt: checked ? detailResult.observedAt : null,
          })),
        },
      };
    });
    browserApi.readConversation.mockImplementation(async () => {
      checked = true;
      return detailResult.observedAt;
    });
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    await fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Synchronisiert',
    );
    expect(local.openInboxConversation).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="log"]')?.textContent).toContain(
      'Aktuelle Cloud-Nachricht',
    );
  });
  it('keeps purchase proof for offer protection without displaying it as a chat message', async () => {
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'sold',
          title: 'Verkauft',
          text: 'Verkauft',
          messageType: 'status_message',
          occurredAt: '2026-10-07T16:47:22Z',
        },
        {
          id: 'purchase',
          title: 'Kauf',
          messageType: 'purchase',
          occurredAt: '2026-10-07T16:47:22Z',
          negotiationEvent: { id: '71', transactionId: '71', type: 'purchased', confirmed: true },
        },
        {
          id: 'text',
          text: 'Danke für Deinen Kauf',
          messageType: 'message',
          occurredAt: '2026-10-07T16:48:22Z',
        },
      ]),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-message-row="sold"]')?.textContent).toContain('Verkauft');
    expect(host.querySelector('[data-message-row="purchase"]')).toBeNull();
    expect(host.querySelector('[data-message-row="text"]')?.textContent).toContain(
      'Danke für Deinen Kauf',
    );
    expect(
      fixture.componentInstance.chat.transcript().find((entry) => entry.id === 'purchase')
        ?.negotiationEvent?.confirmed,
    ).toBe(true);
  });

  it.each(['cloud', 'local'] as const)(
    'markiert ein erfolgreich geöffnetes %s-Gespräch als gelesen',
    async (executionMode) => {
      vi.mocked(store.refreshCloudConversation).mockResolvedValue(detailResult);
      api.listConnections.mockResolvedValue({
        canManage: true,
        connections: [{ ...accounts[0], executionMode }],
      });
      api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
        const current = snapshot(scope);
        return {
          ...current,
          conversations: {
            ...current.conversations,
            items: current.conversations.items.map((entry) => ({
              ...entry,
              readVersion: 'a'.repeat(32),
              detailCheckedAt: detailResult.observedAt,
            })),
          },
        };
      });
      const fixture = await render();
      button(fixture, 'Anfrage zum Schal').click();
      await settle(fixture);
      expect(api.markConversationRead).toHaveBeenCalledOnce();
      expect(store.snapshot()?.conversations.items[0].unread).toBe(false);
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).toContain('Synchronisiert');
      expect(
        fixture.nativeElement.querySelector('[aria-label="Gespräch"]')?.textContent,
      ).not.toContain('Ungelesen');
    },
  );
  it.each([false, true])(
    'behält fehlgeschlagenen Gesprächsabgleich auch mit Aktionsübersicht=%s',
    async (enabled) => {
      overviewEnabled.set(enabled);
      vi.mocked(store.refreshCloudConversation).mockRestore();
      browserApi.readConversation.mockRejectedValue(new Error('Gespräch nicht erreichbar'));
      const fixture = await render();
      const entry = store.snapshot()?.conversations.items[0];
      if (!entry) throw new Error('Testgespräch fehlt');
      await fixture.componentInstance.openConversation(entry);
      await settle(fixture);
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).toContain('Aktualisierung fehlgeschlagen');
      expect(fixture.nativeElement.querySelector('[role="log"]')?.textContent).toContain(
        '<b>Hallo!</b>',
      );
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).not.toContain('Synchronisiert');
    },
  );

  it('bestätigt nach fehlgeschlagenem Snapshotlesen keinen alten Gesprächsstempel als neuen Abgleich', async () => {
    useLocalAccount();
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      return {
        ...current,
        conversations: {
          ...current.conversations,
          items: current.conversations.items.map((entry) => ({
            ...entry,
            detailCheckedAt: '2026-10-05T10:00:00Z',
          })),
        },
      };
    });
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    local.openInboxConversation.mockImplementation(async () => {
      api.readSnapshot.mockRejectedValueOnce(new Error('Snapshot nicht erreichbar'));
      await store.refreshLocalConnection(entry, true);
      return detailResult;
    });
    await fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    const status = fixture.nativeElement.querySelector('[data-conversation-sync]');
    expect(status?.textContent).not.toContain('Synchronisiert');
    expect(status?.textContent).toContain('Aktualisierung fehlgeschlagen');
    expect(fixture.nativeElement.querySelector('[role="log"]')?.textContent).toContain(
      '<b>Hallo!</b>',
    );
  });
  it('behält einen Detailfehler beim betroffenen Gespräch und nicht beim nächsten', async () => {
    useLocalAccount();
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      return {
        ...current,
        conversations: {
          ...current.conversations,
          items: [
            current.conversations.items[0],
            { ...current.conversations.items[0], id: 'conversation-2', title: 'Ben' },
          ],
          total: 2,
        },
      };
    });
    local.openInboxConversation.mockResolvedValueOnce({
      status: 'failed',
      error: 'Vinted ist nicht erreichbar',
    });
    const fixture = await render();
    const entries = store.snapshot()?.conversations.items;
    if (!entries) throw new Error('Testgespräche fehlen');
    await fixture.componentInstance.openConversation(entries[0]);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Aktualisierung fehlgeschlagen',
    );
    expect(fixture.nativeElement.textContent).toContain('Vinted ist nicht erreichbar');
    await fixture.componentInstance.openConversation(entries[1]);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Gespeicherter Stand',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Vinted ist nicht erreichbar');
  });

  it('zeigt bekannte Kopfdaten sofort auch während ein leerer Verlauf geprüft wird', async () => {
    useLocalAccount();
    let finishRead: ((page: MarketplacePage<MarketplaceEntry>) => void) | undefined;
    api.readPage.mockReturnValueOnce(
      new Promise<MarketplacePage<MarketplaceEntry>>((resolve) => {
        finishRead = resolve;
      }),
    );
    let finishProvider: (() => void) | undefined;
    local.openInboxConversation.mockImplementation(() =>
      new Promise<void>((resolve) => {
        finishProvider = resolve;
      }).then(() => detailResult),
    );
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    const opening = fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-loading]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-conversation-heading]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-conversation-item]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-message-composer]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Wird aktualisiert',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Nachrichten werden geladen');
    api.readPage.mockResolvedValue(messages(accounts[0], []));
    finishRead?.(messages(accounts[0], []));
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-loading]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="log"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelectorAll('[data-message-kind]')).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Wird aktualisiert',
    );
    finishProvider?.();
    await opening;
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Gespeicherter Stand',
    );
  });

  it('zeigt gespeicherte Daten während der Vinted-Prüfung und aktualisiert nur den Status', async () => {
    useLocalAccount();
    let finishProvider: (() => void) | undefined;
    local.openInboxConversation.mockImplementation(() =>
      new Promise<void>((resolve) => {
        finishProvider = resolve;
      }).then(() => detailResult),
    );
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    const opening = fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(local.openInboxConversation).toHaveBeenCalledWith(entry.id, expect.any(Function));
    expect(root.querySelector('[data-conversation-loading]')).toBeNull();
    expect(root.querySelector('[data-conversation-heading]')).not.toBeNull();
    expect(root.querySelector('[data-conversation-item]')).not.toBeNull();
    expect(root.querySelector('[role="log"]')?.textContent).toContain('<b>Hallo!</b>');
    expect(root.querySelector('[data-message-composer]')).not.toBeNull();
    expect(root.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Wird aktualisiert',
    );
    expect(root.querySelector('[data-conversation-sync] .bg-fb-badge-warning')).not.toBeNull();
    let finishReload: ((page: MarketplacePage<MarketplaceEntry>) => void) | undefined;
    api.readPage.mockReturnValueOnce(
      new Promise<MarketplacePage<MarketplaceEntry>>((resolve) => {
        finishReload = resolve;
      }),
    );
    finishProvider?.();
    await settle(fixture);
    expect(store.loadingMessages()).toBe(true);
    expect(root.textContent).not.toContain('Nachrichten werden geladen');
    expect(root.querySelector('[role="log"]')?.textContent).toContain('<b>Hallo!</b>');
    expect(root.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Wird aktualisiert',
    );
    finishReload?.(
      messages(accounts[0], [
        { id: 'message-1', text: 'Aktualisierte Nachricht', direction: 'inbound' },
      ]),
    );
    await opening;
    await settle(fixture);
    expect(root.querySelector('[data-conversation-loading]')).toBeNull();
    expect(root.querySelector('[data-conversation-heading]')).not.toBeNull();
    expect(root.querySelector('[data-conversation-item]')?.textContent).toContain(
      'Artikel noch nicht geladen',
    );
    expect(root.querySelector('[data-message-composer]')).not.toBeNull();
    expect(root.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Gespeicherter Stand',
    );
    expect(root.querySelector('[role="log"]')?.textContent).toContain('Aktualisierte Nachricht');
    expect(document.activeElement).not.toBe(root.querySelector('[data-conversation-heading]'));
  });

  it('beendet den Spinner bei Fehlern und behauptet keinen erfolgreichen Abgleich', async () => {
    useLocalAccount();
    local.openInboxConversation.mockImplementation(async () => {
      local.error.set('Vinted ist nicht erreichbar');
      return { status: 'failed', error: 'Vinted ist nicht erreichbar' };
    });
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    await fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-loading]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Aktualisierung fehlgeschlagen',
    );
    expect(fixture.nativeElement.querySelector('[role="log"]')).not.toBeNull();
  });

  it('lässt einen älteren Abruf den Spinner des inzwischen gewählten Gesprächs nicht entfernen', async () => {
    useLocalAccount();
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      return {
        ...current,
        conversations: {
          items: [
            current.conversations.items[0],
            { ...current.conversations.items[0], id: 'conversation-2', title: 'Ben' },
          ],
          total: 2,
          nextCursor: null,
        },
      };
    });
    const completions: (() => void)[] = [];
    local.openInboxConversation.mockImplementation(() =>
      new Promise<void>((resolve) => completions.push(resolve)).then(() => detailResult),
    );
    const fixture = await render();
    const entries = store.snapshot()?.conversations.items;
    if (!entries) throw new Error('Testgespräche fehlen');
    const first = fixture.componentInstance.openConversation(entries[0]);
    await settle(fixture);
    const second = fixture.componentInstance.openConversation(entries[1]);
    await settle(fixture);
    completions[0]();
    await first;
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent).toContain(
      'Wird aktualisiert',
    );
    completions[1]();
    await second;
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-loading]')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-conversation-heading]')?.textContent,
    ).toContain('Ben');
  });

  it('behält das bekannte Artikelbild bei fehlenden Artikeldetails und zeigt das Partnerbild im Kopf', async () => {
    useLocalAccount();
    let available = true;
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      return {
        ...current,
        conversations: {
          ...current.conversations,
          items: [
            {
              ...current.conversations.items[0],
              imageUrl: 'https://images.example.org/avatar.jpg',
              itemImageUrl: available ? 'https://images.example.org/scarf.jpg' : null,
              itemTitle: available ? 'Seidenschal' : null,
              itemPrice: available ? 58 : null,
              itemCurrency: available ? 'EUR' : null,
              lastActiveAt: available ? '2026-10-05T10:00:00Z' : null,
            },
          ],
        },
      };
    });
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    local.openInboxConversation.mockImplementation(async () => {
      available = false;
      await store.refreshLocalConnection(
        { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
        true,
      );
      return detailResult;
    });
    await fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    const strip = fixture.nativeElement.querySelector('[data-conversation-item]');
    expect(strip?.textContent).toContain('Seidenschal');
    expect(fixture.componentInstance.chat.conversation()).toMatchObject({
      itemPrice: 58,
      itemCurrency: 'EUR',
      lastActiveAt: '2026-10-05T10:00:00Z',
    });
    expect(strip?.querySelector('img')?.getAttribute('src')).toBe(
      'https://images.example.org/scarf.jpg',
    );
    expect(
      fixture.nativeElement.querySelector('img[src="https://images.example.org/avatar.jpg"]'),
    ).not.toBeNull();
  });

  it('entfernt technische Angebotstitel und erhält echte zusätzliche Texte und Entscheidungen', async () => {
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'offer-1',
          messageType: 'offer_message',
          direction: 'outbound',
          isAutomated: true,
          title: 'Offer Message',
          text: 'offer_message',
          priceLabel: '11,00 € statt 14,00 €',
          offerStatus: 'rejected',
        },
        {
          id: 'offer-2',
          messageType: 'offer_request_message',
          title: 'offer_request_message',
          text: 'Kannst Du 12 Euro machen?',
          priceLabel: '12,00 €',
        },
      ]),
    );
    const fixture = await render();
    const entry = store.snapshot()?.conversations.items[0];
    if (!entry) throw new Error('Testgespräch fehlt');
    await fixture.componentInstance.openConversation(entry);
    await settle(fixture);
    const log = fixture.nativeElement.querySelector('[role="log"]');
    expect(log?.textContent).not.toMatch(/Offer Message|offer_message|offer_request_message/);
    expect(log?.textContent).toContain('11,00 €');
    const offer = log?.querySelector('[data-message-row="offer-1"]');
    expect(offer?.textContent).toContain('Angebot gesendet');
    expect(offer?.querySelector('del')?.textContent).toBe('14,00 €');
    expect(offer?.textContent).toMatch(/14,00 €\s*Angebotspreis\s*11,00 €/u);
    expect(log?.textContent).toContain('Abgelehnt');
    expect(log?.textContent).toContain('Kannst Du 12 Euro machen?');
  });
});

describe('Kompakter gespeicherter Vinted-Gesprächsbereich', () => {
  it('zählt alle Filter einschließlich leerer Kategorien und sortiert datierte Angebotsereignisse', async () => {
    const fixture = await render();
    expect(fixture.componentInstance.filterOptions().map((option) => option.label)).toEqual([
      'Alle',
      'Ungelesen (1)',
      'Fragen (1)',
      'Verhandlung (0)',
      'Verkauft (0)',
      'Systemnachrichten (0)',
    ]);
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'later',
          text: 'Verkauft',
          occurredAt: '2026-10-02T08:00:00Z',
          messageType: 'status_message',
        },
        {
          id: 'offer',
          occurredAt: '2026-10-01T20:00:00Z',
          direction: 'inbound',
          messageType: 'offer_request_message',
          priceLabel: '11,00 € statt 14,00 €',
          offerStatus: 'rejected',
        },
      ]),
    );
    const conversation = store.snapshot()?.conversations.items[0];
    if (!conversation) throw new Error('Testgespräch fehlt');
    await fixture.componentInstance.openConversation(conversation);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(
      [...root.querySelectorAll('[data-message-kind]')].map((entry) =>
        entry.getAttribute('data-message-kind'),
      ),
    ).toEqual(['offer', 'system']);
    expect(root.querySelectorAll('[data-message-day]')).toHaveLength(2);
    expect(root.querySelector('del')?.textContent).toBe('14,00 €');
    expect(root.textContent).toContain('Angebot erhalten');
    expect(root.textContent).toContain('Abgelehnt');
    expect(root.querySelector('[data-partner-activity]')).toBeNull();
  });

  it('zeigt den Produktbezug und Nachrichtbilder und sortiert nur nach vorhandenen Zeitangaben', async () => {
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      return {
        ...current,
        conversations: {
          ...current.conversations,
          items: [
            {
              ...current.conversations.items[0],
              title: 'Anna',
              itemTitle: 'Seidenschal',
              itemPrice: 12,
              itemCurrency: 'EUR',
              itemImageUrl: 'https://images.example.org/scarf.jpg',
              lastActiveAt: '2026-10-01T11:00:00Z',
              partnerFeedbackCount: 0,
            },
            {
              ...current.conversations.items[0],
              id: 'conversation-2',
              title: 'Ben',
              occurredAt: '2026-09-30T12:00:00Z',
              unread: false,
            },
          ],
          total: 2,
        },
      };
    });
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'message-image',
          text: 'Hier das Bild',
          imageUrls: ['https://images.example.org/message.jpg'],
        },
        {
          id: 'message-image-only',
          title: 'Message',
          text: null,
          messageType: 'message',
          imageUrls: ['https://images.example.org/image-only.jpg'],
        },
      ]),
    );
    const fixture = await render();
    expect(fixture.componentInstance.visibleConversations().map((entry) => entry.title)).toEqual([
      'Anna',
      'Ben',
    ]);
    fixture.componentInstance.conversationSort.set('oldest');
    expect(fixture.componentInstance.visibleConversations().map((entry) => entry.title)).toEqual([
      'Ben',
      'Anna',
    ]);
    fixture.componentInstance.search.set('Seidenschal');
    await settle(fixture);
    button(fixture, 'Anna').click();
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Seidenschal');
    expect(fixture.nativeElement.textContent).toContain('12,00');
    expect(fixture.nativeElement.textContent).toContain('Zuletzt aktiv');
    expect(fixture.nativeElement.querySelector('[data-partner-activity]').textContent).toContain(
      '0 Bewertungen',
    );
    expect(
      fixture.nativeElement.querySelector('img[src="https://images.example.org/message.jpg"]'),
    ).not.toBeNull();
    const imageOnly = fixture.nativeElement.querySelector(
      '[data-message-row="message-image-only"]',
    );
    expect(imageOnly.querySelector('img')).not.toBeNull();
    expect(imageOnly.textContent).not.toContain('Message');
    expect(fixture.nativeElement.textContent).toContain('Hier das Bild');
  });
  it('findet ungelesene Gespräche jenseits der ersten Seite im ausgewählten Konto', async () => {
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => ({
      ...snapshot(scope),
      conversations: {
        items: [{ ...snapshot(scope).conversations.items[0], unread: false }],
        total: 51,
        nextCursor: 'page-2',
      },
    }));
    const unread = { ...snapshot(accounts[0]).conversations.items[0], id: 'later' };
    api.readVintedList.mockResolvedValue({
      items: [unread],
      total: 1,
      nextCursor: null,
      filterCounts: { unread: 1 },
    });
    const fixture = await render();
    TestBed.inject(VintedInboxUnreadCountStore).publish(1);
    const component = fixture.componentInstance;
    expect(component.filterOptions().find((option) => option.value === 'unread')?.label).toBe(
      'Ungelesen (1)',
    );
    component.conversationFilter.set('unread');
    await settle(fixture);
    expect(api.readVintedList).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionId: accounts[0].connectionId,
        kind: 'conversation',
        filter: 'unread',
      }),
    );
    expect(component.visibleConversations()).toEqual([unread]);
    component.conversationFilter.set('all');
    await settle(fixture);
    expect(component.conversationPage()?.nextCursor).toBe('page-2');
  });

  it('zeigt die gespeicherte Version sofort als gelesen und nimmt eine abgelehnte Markierung zurück', async () => {
    const entry = { ...snapshot(accounts[0]).conversations.items[0], readVersion: 'a'.repeat(32) };
    api.readSnapshot.mockResolvedValue({
      ...snapshot(accounts[0]),
      conversations: { ...emptyPage, total: 1, items: [entry] },
    });
    let finish!: (marked: boolean) => void;
    api.markConversationRead.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
    const fixture = await render();
    const component = fixture.componentInstance;
    const opening = component.openConversation(entry);
    expect(component.chat.conversation()?.unread).toBe(false);
    expect(api.markConversationRead).not.toHaveBeenCalled();
    await settle(fixture);
    expect(api.markConversationRead).toHaveBeenCalledWith(
      { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
      entry.id,
      entry.readVersion,
      undefined,
    );
    expect(component.visibleConversations()[0].unread).toBe(false);
    expect(component.chat.conversation()?.unread).toBe(false);
    finish(false);
    await opening;
    expect(component.visibleConversations()[0].unread).toBe(true);
    expect(component.chat.conversation()?.unread).toBe(true);
  });

  it('sucht in echten Gesprächsdaten und filtert ungelesene Gespräche', async () => {
    const fixture = await render();
    fixture.componentInstance.search.set('Schal');
    fixture.componentInstance.conversationFilter.set('unread');
    expect(fixture.componentInstance.visibleConversations()).toHaveLength(1);
    fixture.componentInstance.search.set('Nicht vorhanden');
    expect(fixture.componentInstance.visibleConversations()).toHaveLength(0);
    fixture.componentInstance.search.set('');
    fixture.componentInstance.conversationFilter.set('negotiating');
    expect(fixture.componentInstance.visibleConversations()).toHaveLength(0);
  });
  it('übernimmt einen Versandauftrag und löscht den Entwurf erst bei bestätigter Einreihung', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    local.messagesAllowed.set(true);
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    expect(local.openInboxConversation).toHaveBeenCalledWith(
      'conversation-1',
      expect.any(Function),
    );
    fixture.componentInstance.outbox.composer.controls.text.setValue('Hallo!');
    messaging.send.mockResolvedValue(false);
    await fixture.componentInstance.outbox.sendMessage();
    expect(fixture.componentInstance.outbox.composer.controls.text.value).toBe('Hallo!');
    messaging.send.mockResolvedValue(true);
    await fixture.componentInstance.outbox.sendMessage();
    expect(messaging.send).toHaveBeenLastCalledWith(
      { workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId },
      'conversation-1',
      'Hallo!',
      null,
    );
    expect(fixture.componentInstance.outbox.composer.controls.text.value).toBe('');
  });
  it('kennzeichnet einen unklaren Versand und verlangt vor der Wiederholung eine Bestätigung', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    local.messagesAllowed.set(true);
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    messaging.messages.set([
      {
        id: 'queued-1',
        requestId: 'request-1',
        conversationId: 'conversation-1',
        text: 'Versand prüfen',
        state: 'outcome_unknown',
        createdAt: '2026-10-05T00:00:00Z',
        updatedAt: '2026-10-05T00:00:00Z',
        externalMessageId: null,
        errorCode: 'timeout',
        attachment: null,
      },
    ]);
    await settle(fixture);
    const queued = fixture.nativeElement.querySelector('[data-queue-state="outcome_unknown"]');
    expect(queued.textContent).toContain('Versandstatus unklar');
    expect(queued.textContent).not.toContain('Gesendet');
    expect(queued.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Versand prüfen und wiederholen',
    );
    button(fixture, 'Versand prüfen und wiederholen').click();
    await settle(fixture);
    expect(dialog.ask).toHaveBeenCalledOnce();
    expect(messaging.retry).not.toHaveBeenCalled();
    dialog.ask.mockResolvedValue(true);
    button(fixture, 'Versand prüfen und wiederholen').click();
    await settle(fixture);
    expect(messaging.retry).toHaveBeenCalledWith(
      { workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId },
      'conversation-1',
      'queued-1',
      true,
    );
    expect(fixture.nativeElement.querySelector('[role="log"]').lastElementChild).toBe(
      fixture.nativeElement.querySelector('[data-conversation-sync]'),
    );
  });
  it('zeigt eine gesendete Nachricht nur einmal nach exakter externer Zuordnung', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    api.readPage.mockImplementation(async (scope: AccountScope) => {
      const page = messages(scope, [
        { id: 'message-sent', text: 'Bestätigte Nachricht', direction: 'outbound' },
      ]);
      return { ...page, items: page.items.map((entry) => ({ ...entry, externalId: '123' })) };
    });
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const queued: LocalQueuedMessage = {
      id: 'queued-1',
      requestId: 'request-1',
      conversationId: 'conversation-1',
      text: 'Bestätigte Nachricht',
      state: 'sent',
      createdAt: '2026-10-05T00:00:00Z',
      updatedAt: '2026-10-05T00:00:00Z',
      externalMessageId: '123',
      errorCode: null,
      attachment: null,
    };
    messaging.messages.set([queued]);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-queue-state="sent"]')).toBeNull();
    messaging.messages.set([{ ...queued, externalMessageId: '124' }]);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-queue-state="sent"]')).not.toBeNull();
  });
  it('lädt den Verlauf nach der Bestätigung zweier Bilder einmal und ersetzt die Versandplätze', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    let imported = false;
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(
        scope,
        imported
          ? ['81', '82'].map((id) => ({
              id: `image-${id}`,
              externalId: id,
              title: 'Message',
              direction: 'outbound',
              text: null,
              messageType: 'message',
              imageUrls: [`https://images.example.org/${id}.jpg`],
            }))
          : [],
      ),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    local.openInboxConversation.mockImplementation(async () => {
      imported = true;
      return detailResult;
    });
    const queued = ['81', '82'].map((id): LocalQueuedMessage => ({
      id: `queue-${id}`,
      requestId: `request-${id}`,
      conversationId: 'conversation-1',
      text: null,
      state: 'sending',
      createdAt: '2026-11-24T12:00:00Z',
      updatedAt: '2026-11-24T12:00:05Z',
      externalMessageId: null,
      errorCode: null,
      attachment: { name: `bild-${id}.png`, mimeType: 'image/png' },
    }));
    messaging.messages.set(queued);
    await settle(fixture);
    expect(fixture.nativeElement.querySelectorAll('[data-queue-state="sending"]')).toHaveLength(2);
    messaging.messages.set(
      queued.map((message, index) => ({
        ...message,
        state: 'sent',
        externalMessageId: String(81 + index),
      })),
    );
    await settle(fixture);
    expect(local.openInboxConversation).toHaveBeenCalledTimes(2);
    expect(
      fixture.nativeElement.querySelectorAll('a[aria-label="Nachrichtenbild öffnen"]'),
    ).toHaveLength(2);
    expect(fixture.nativeElement.querySelectorAll('[data-queue-state]')).toHaveLength(0);
  });
  it('zeigt eine bereits im Verlauf stehende Nachricht nicht zusätzlich als wartend an', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'older',
          text: 'Danke',
          direction: 'outbound',
          occurredAt: '2026-10-05T09:00:00Z',
        },
        {
          id: 'delivered',
          text: 'Bin unterwegs',
          direction: 'outbound',
          occurredAt: '2026-10-05T10:00:05Z',
        },
      ]),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const queued = (id: string, text: string): LocalQueuedMessage => ({
      id,
      requestId: `request-${id}`,
      conversationId: 'conversation-1',
      text,
      state: 'queued',
      createdAt: '2026-10-05T10:00:00Z',
      updatedAt: '2026-10-05T10:00:00Z',
      externalMessageId: null,
      errorCode: null,
      attachment: null,
    });
    // Veralteter Warteschlangenstand: Vinted zeigt die erste Nachricht schon.
    messaging.messages.set([
      queued('first', 'Bin unterwegs'),
      queued('second', 'Bin unterwegs'),
      queued('third', 'Danke'),
    ]);
    await settle(fixture);
    expect(fixture.componentInstance.outbox.queuedMessages().map((message) => message.id)).toEqual([
      'second',
      'third',
    ]);
    const pending = fixture.nativeElement.querySelectorAll('[data-queue-state="queued"]');
    expect(pending).toHaveLength(2);
    const bubble = pending[0].querySelector('[data-chat-pending-bubble]');
    expect(bubble.getAttribute('aria-busy')).toBe('true');
    expect(bubble.querySelector('[data-chat-pending-status]').textContent).toContain(
      'In der Warteschlange',
    );
  });
  it('sendet einen unklaren Auftrag nicht erneut, wenn der frische Verlauf denselben Text enthält', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    local.messagesAllowed.set(true);
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'already-sent',
          text: 'Schon gesendet',
          direction: 'outbound',
          occurredAt: '2026-10-05T10:01:00Z',
        },
      ]),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const queued: LocalQueuedMessage = {
      id: 'queued-1',
      requestId: 'request-1',
      conversationId: 'conversation-1',
      text: 'Schon gesendet',
      state: 'outcome_unknown',
      createdAt: '2026-10-05T10:00:00Z',
      updatedAt: '2026-10-05T10:00:30Z',
      externalMessageId: null,
      errorCode: 'timeout',
      attachment: null,
    };
    messaging.messages.set([queued]);
    await fixture.componentInstance.outbox.retryMessage(queued);
    expect(local.openInboxConversation).toHaveBeenCalledTimes(2);
    expect(dialog.showNotice).toHaveBeenCalledOnce();
    expect(dialog.ask).not.toHaveBeenCalled();
    expect(messaging.retry).not.toHaveBeenCalled();
  });
  it('begrenzt den Dateinamen und zeigt die Bildvorschau vor dem Senden', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const file = new File(['small'], `${'ä'.repeat(180)}.png`, { type: 'image/png' });
    vi.mocked(imageCompression).mockResolvedValue(file);
    vi.mocked(imageCompression.getDataUrlFromFile).mockResolvedValue(
      'data:image/png;base64,aGVsbG8=',
    );
    const input = document.createElement('input');
    input.type = 'file';
    Object.defineProperty(input, 'files', { value: [file] });
    await fixture.componentInstance.outbox.selectAttachments({ target: input } as unknown as Event);
    await settle(fixture);
    expect([...(fixture.componentInstance.outbox.attachments()[0]?.name ?? '')]).toHaveLength(120);
    expect(fixture.componentInstance.outbox.attachments()[0]?.name).toMatch(/\.png$/u);
    expect(
      fixture.nativeElement.querySelector('img[alt="Bildvorschau vor dem Senden"]'),
    ).not.toBeNull();
    expect(messaging.send).not.toHaveBeenCalled();
  });
  it('sendet mehrere Bilder einzeln und behält nach einem Fehler nur die offenen', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    local.messagesAllowed.set(true);
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const outbox = fixture.componentInstance.outbox;
    vi.mocked(imageCompression).mockImplementation(async (file) => file);
    vi.mocked(imageCompression.getDataUrlFromFile).mockImplementation(
      async (file) => `data:image/png;base64,${btoa((file as File).name)}`,
    );
    const input = document.createElement('input');
    input.type = 'file';
    const select = async (names: readonly string[]) => {
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: names.map((name) => new File([name], name, { type: 'image/png' })),
      });
      await outbox.selectAttachments({ target: input } as unknown as Event);
      await settle(fixture);
    };
    const names = () => outbox.attachments().map((attachment) => attachment.name);
    await select(['a.png', 'b.png']);
    await select(['c.png']);
    expect(names()).toEqual(['a.png', 'b.png', 'c.png']);
    expect(
      fixture.nativeElement.querySelectorAll('img[alt="Bildvorschau vor dem Senden"]'),
    ).toHaveLength(3);
    outbox.composer.controls.text.setValue('Hier die Bilder');
    messaging.send.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await outbox.sendMessage();
    expect(messaging.send.mock.calls.map((call) => [call[2], call[3]?.name])).toEqual([
      ['Hier die Bilder', 'a.png'],
      ['', 'b.png'],
    ]);
    expect(names()).toEqual(['b.png', 'c.png']);
    expect(outbox.composer.controls.text.value).toBe('');
    expect(outbox.sendingDraft()).toBe(false);
    messaging.send.mockResolvedValue(true);
    await outbox.sendMessage();
    expect(messaging.send).toHaveBeenCalledTimes(4);
    expect(names()).toEqual([]);
    await select(Array.from({ length: 11 }, (_, index) => `${index}.png`));
    expect(names()).toHaveLength(10);
    expect(outbox.composerError()).toContain('höchstens 10');
  });
  it('reiht die restlichen Bilder auch nach dem Verlassen des Chats ein', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const outbox = fixture.componentInstance.outbox;
    const images = ['a.png', 'b.png', 'c.png'].map((name) => ({
      name,
      mimeType: 'image/png' as const,
      base64: btoa(name),
    }));
    const conversationId = store.selectedConversationId();
    for (const [queued, firstOpen] of [
      [true, 1],
      [false, 0],
    ] as const) {
      messaging.send.mockClear();
      messaging.sendRemaining.mockClear();
      outbox.attachments.set(images);
      let finish: (accepted: boolean) => void = () => undefined;
      messaging.send.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      const sending = outbox.sendMessage();
      await vi.waitFor(() => expect(messaging.send).toHaveBeenCalledOnce());
      if (queued) {
        await store.selectConnection(accounts[1].connectionId);
        await settle(fixture);
      } else fixture.destroy();
      finish(queued);
      await sending;
      expect(messaging.send).toHaveBeenCalledOnce();
      expect(messaging.sendRemaining.mock.calls[0]?.slice(1)).toEqual([
        conversationId,
        images.slice(firstOpen).map((attachment) => ({ text: '', attachment })),
      ]);
      if (queued) {
        await store.selectConnection(accounts[0].connectionId);
        await settle(fixture);
        button(fixture, 'Anfrage zum Schal').click();
        await settle(fixture);
      }
    }
  });
  it('weist überlange Texte ab und verwirft Entwürfe bei Kontowechsel', async () => {
    const fixture = await render();
    fixture.componentInstance.outbox.composer.controls.text.setValue('x'.repeat(5001));
    await fixture.componentInstance.outbox.sendMessage();
    expect(messaging.send).not.toHaveBeenCalled();
    await store.selectConnection(accounts[1].connectionId);
    await settle(fixture);
    expect(fixture.componentInstance.outbox.composer.controls.text.value).toBe('');
  });
  it('verkleinert nur PNG/JPEG und übernimmt kein Bild nach einem Kontowechsel', async () => {
    const fixture = await render();
    const input = document.createElement('input');
    input.type = 'file';
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['file'], 'image.gif', { type: 'image/gif' })],
    });
    await fixture.componentInstance.outbox.selectAttachments({ target: input } as unknown as Event);
    expect(fixture.componentInstance.outbox.composerError()).toContain('PNG');
    expect(imageCompression).not.toHaveBeenCalled();
    let complete: ((file: File) => void) | undefined;
    vi.mocked(imageCompression).mockReturnValue(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    vi.mocked(imageCompression.getDataUrlFromFile).mockResolvedValue(
      'data:image/png;base64,aGVsbG8=',
    );
    Object.defineProperty(input, 'files', {
      value: [new File(['file'], 'image.png', { type: 'image/png' })],
    });
    const preparation = fixture.componentInstance.outbox.selectAttachments({
      target: input,
    } as unknown as Event);
    await store.selectConnection(accounts[1].connectionId);
    await settle(fixture);
    complete?.(new File(['small'], 'image.png', { type: 'image/png' }));
    await preparation;
    expect(fixture.componentInstance.outbox.attachments()).toEqual([]);
    expect(imageCompression).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({ maxSizeMB: 0.25, maxWidthOrHeight: 1600 }),
    );
  });
  it('fragt vor der lokalen Nachrichtenfreigabe und übernimmt eine Ablehnung', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    const fixture = await render();
    button(fixture, 'Nachrichtenzugriff erlauben').click();
    await settle(fixture);
    expect(dialog.ask).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: 'Nachrichtenzugriff erlauben' }),
    );
    expect(local.approveInbox).not.toHaveBeenCalled();
    dialog.ask.mockResolvedValue(true);
    button(fixture, 'Nachrichtenzugriff erlauben').click();
    await settle(fixture);
    expect(local.approveInbox).toHaveBeenCalledOnce();
  });
  it('zeigt bei freigegebenem Postfach keine zusätzliche Sync-Karte', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    local.messagesAllowed.set(true);
    const fixture = await render();
    expect(fixture.nativeElement.textContent).not.toContain('Lokales Postfach');
    expect(fixture.nativeElement.textContent).not.toContain('Nachrichtenzugriff erlauben');
    expect(dialog.ask).not.toHaveBeenCalled();
  });
  it('erteilt nach Workspacewechsel während des Dialogs keine Nachrichtenfreigabe', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [{ ...accounts[0], executionMode: 'local' }],
    });
    let finish: ((accepted: boolean) => void) | undefined;
    dialog.ask.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    const fixture = await render();
    button(fixture, 'Nachrichtenzugriff erlauben').click();
    workspace.set({ id: 'other-workspace', archived_at: null });
    finish?.(true);
    await settle(fixture);
    expect(local.approveInbox).not.toHaveBeenCalled();
  });
  it('öffnet gespeicherte Nachrichten als Text und kennzeichnet Angebote ohne Schreibaktion', async () => {
    const fixture = await render();
    expect(fixture.nativeElement.textContent).toContain('Anfrage zum Schal');
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('<b>Hallo!</b>');
    expect(host.querySelector('b')).toBeNull();
    expect(host.querySelector('[data-message-direction="outbound"]')?.textContent).toContain(
      '12,00 €',
    );
    expect(host.querySelector('[data-message-kind="system"]')?.textContent).toContain(
      'Bestellung abgeschlossen',
    );
    expect(host.querySelector('textarea')).not.toBeNull();
    expect(messaging.send).not.toHaveBeenCalled();
    expect(host.querySelector('button')?.textContent).not.toContain('Annehmen');
  });
  it.each(['cloud', 'local'] as const)(
    'zeigt in %s nur für bestätigte eigene automatische Nachrichten ein Bot-Icon',
    async (executionMode) => {
      api.listConnections.mockResolvedValue({
        canManage: true,
        connections: [{ ...accounts[0], executionMode }],
      });
      api.readPage.mockImplementation(async (scope: AccountScope) =>
        messages(scope, [
          {
            id: 'auto',
            text: 'Hallo!',
            direction: 'outbound',
            messageType: 'text',
            isAutomated: true,
          },
          {
            id: 'auto-offer',
            direction: 'outbound',
            messageType: 'offer_message',
            priceLabel: '15,30 € statt 17,00 €',
            isAutomated: true,
          },
          {
            id: 'manual-offer',
            direction: 'outbound',
            messageType: 'offer_message',
            priceLabel: '15,30 € statt 17,00 €',
          },
          { id: 'manual', text: 'Hallo!', direction: 'outbound', messageType: 'text' },
          {
            id: 'incoming',
            text: 'Hallo!',
            direction: 'inbound',
            messageType: 'text',
            isAutomated: true,
          },
          {
            id: 'system',
            text: 'Status',
            direction: 'outbound',
            messageType: 'status_message',
            isAutomated: true,
          },
        ]),
      );
      const fixture = await render();
      button(fixture, 'Anfrage zum Schal').click();
      await settle(fixture);
      const host = fixture.nativeElement as HTMLElement;
      const bot = host.querySelector('[data-message-row="auto"] [data-automated-message-avatar]');
      expect(bot?.getAttribute('aria-label')).toBe('Automatisch von Flipbase gesendet');
      expect(bot?.getAttribute('title')).toBe('Automatisch von Flipbase gesendet');
      expect(bot?.querySelector('svg')).not.toBeNull();
      expect(bot?.querySelector('app-product-thumbnail')).toBeNull();
      expect(host.querySelectorAll('[data-automated-message-avatar]')).toHaveLength(2);
      expect(
        host
          .querySelector('[data-message-row="auto-offer"] [data-automated-message-avatar]')
          ?.getAttribute('aria-label'),
      ).toBe('Automatisch von Flipbase gesendet');
      expect(
        host.querySelector('[data-message-row="manual-offer"] app-product-thumbnail'),
      ).not.toBeNull();
      expect(
        host.querySelector('[data-message-row="manual"] app-product-thumbnail'),
      ).not.toBeNull();
      expect(
        host.querySelector('[data-message-row="incoming"] app-product-thumbnail'),
      ).not.toBeNull();
      expect(host.querySelector('[data-message-row="system"] [data-message-avatar]')).toBeNull();
      expect((await axe.run(host)).violations).toEqual([]);
      expect(messaging.send).not.toHaveBeenCalled();
    },
  );
  it.each(['cloud', 'local'] as const)(
    'zeigt in %s die Profilbilder des richtigen Absenders und neutrale Platzhalter',
    async (executionMode) => {
      api.listConnections.mockResolvedValue({
        canManage: true,
        connections: [{ ...accounts[0], executionMode }],
      });
      api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
        const current = snapshot(scope);
        return {
          ...current,
          profile: {
            ...scope,
            username: 'testkonto',
            imageUrl: 'https://images.example.test/self.jpg',
          },
          conversations: {
            ...current.conversations,
            items: current.conversations.items.map((entry) => ({
              ...entry,
              imageUrl: 'https://images.example.test/partner.jpg',
            })),
          },
        };
      });
      const fixture = await render();
      button(fixture, 'Anfrage zum Schal').click();
      await settle(fixture);
      const host = fixture.nativeElement as HTMLElement;
      const inbound = host.querySelector('[data-message-row="message-1"] [data-message-avatar]');
      const outbound = host.querySelector('[data-message-row="message-2"] [data-message-avatar]');
      expect(inbound?.querySelector('img')?.getAttribute('src')).toBe(
        'https://images.example.test/partner.jpg',
      );
      expect(outbound?.querySelector('img')?.getAttribute('src')).toBe(
        'https://images.example.test/self.jpg',
      );
      expect(inbound?.querySelector('.rounded-full')).not.toBeNull();
      expect(outbound?.querySelector('.rounded-full')).not.toBeNull();
      expect(host.querySelector('[data-message-row="message-3"] [data-message-avatar]')).toBeNull();
      inbound?.querySelector('img')?.dispatchEvent(new Event('error'));
      outbound?.querySelector('img')?.dispatchEvent(new Event('error'));
      await settle(fixture);
      expect(inbound?.querySelector('[data-product-placeholder]')?.getAttribute('aria-label')).toBe(
        'Profilbild von Anfrage zum Schal',
      );
      expect(
        outbound?.querySelector('[data-product-placeholder]')?.getAttribute('aria-label'),
      ).toBe('Profilbild von testkonto');
      expect(messaging.send).not.toHaveBeenCalled();
    },
  );

  it('zeigt für Cloud das Schreibfeld ohne Versandverwaltung unter dem Chat', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-message-composer]')).not.toBeNull();
    fixture.componentInstance.outbox.composer.controls.text.setValue('Cloudtest');
    await fixture.componentInstance.outbox.sendMessage();
    expect(messaging.send).toHaveBeenLastCalledWith(
      { workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId },
      'conversation-1',
      'Cloudtest',
      null,
    );
    expect(local.openInboxConversation).not.toHaveBeenCalled();
    messaging.cloudSendAllowed.set(true);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).not.toContain('Cloud-Versandfreigabe widerrufen');
    expect(messaging.revokeCloudSend).not.toHaveBeenCalled();
  });
  it('verschiebt bei einem Mausklick den Fokus nicht auf den Gesprächstitel', async () => {
    const fixture = await render();
    const trigger = button(fixture, 'Anfrage zum Schal');
    trigger.focus();
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await settle(fixture);
    expect(document.activeElement).toBe(trigger);
  });
  it('führt bei Tastaturbedienung Fokus zum Gespräch und beim Zurück zur ausgewählten Zeile', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    expect(document.activeElement?.getAttribute('data-conversation-heading')).toBe('');
    button(fixture, 'Zur Gesprächsliste').click();
    await settle(fixture);
    expect(store.selectedConversationId()).toBeNull();
    expect(document.activeElement?.textContent).toContain('Anfrage zum Schal');
  });
  it('erklärt den noch nicht gespeicherten ungelesenen Verlauf ohne Lesestatusgarantie', async () => {
    api.readPage.mockResolvedValue(emptyPage);
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('ungelesenen Verlauf gespeichert');
    expect(fixture.nativeElement.textContent).not.toContain('Lesestatus bleibt unverändert');
    expect(fixture.nativeElement.querySelector('a[href*="vinted.de"]')).toBeNull();
  });
  it('wählt bei einem Direktlink ausschließlich ein vorhandenes Konto und dessen Gespräch', async () => {
    params.next(
      convertToParamMap({
        connectionId: accounts[1].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    const fixture = await render();
    await settle(fixture);
    expect(store.selectedConnection()?.connectionId).toBe(accounts[1].connectionId);
    expect(
      fixture.nativeElement.querySelector('[data-message-direction="inbound"]')?.textContent,
    ).toContain('Hallo!');
    params.next(
      convertToParamMap({ connectionId: 'foreign-account', conversationId: 'conversation-1' }),
    );
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('nicht verfügbar');
    expect(store.selectedConnection()?.connectionId).toBe(accounts[1].connectionId);
  });
  it('liest beim Wechsel den neuen Cloud-Chat sofort und wartet nicht auf den vorherigen', async () => {
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const current = snapshot(scope);
      const [first] = current.conversations.items;
      return {
        ...current,
        conversations: {
          ...current.conversations,
          items: [first!, { ...first!, id: 'conversation-second', externalId: '902' }],
        },
      };
    });
    const fixture = await render();
    const [first, second] = store.snapshot()!.conversations.items;
    const isFirstCurrent: (() => boolean)[] = [];
    vi.mocked(store.refreshCloudConversation).mockClear();
    vi.mocked(store.refreshCloudConversation).mockImplementation((id, isCurrent) => {
      if (id !== first!.id) return Promise.resolve(detailResult);
      isFirstCurrent.push(isCurrent);
      return new Promise(() => undefined);
    });
    void fixture.componentInstance.openConversation(first!);
    await vi.waitFor(() => expect(isFirstCurrent).toHaveLength(1));
    expect(isFirstCurrent[0]!()).toBe(true);
    await fixture.componentInstance.openConversation(second!);
    expect(isFirstCurrent[0]!()).toBe(false);
    expect(store.refreshCloudConversation).toHaveBeenLastCalledWith(
      second!.id,
      expect.any(Function),
    );
    expect(fixture.componentInstance.chat.isRefreshingConversation()).toBe(false);
  });
  it('erholt die Liste unter Alle Konten nach einem Gesprächsdirektlink ohne erneuten Klick', async () => {
    const accountView = TestBed.inject(VintedAccountViewService);
    const storageKey = `flipbase:vinted:all-accounts:${JSON.stringify(['user-a', accounts[0].workspaceId])}`;
    const previousSelection = localStorage.getItem(storageKey);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      accountView.selectAccountView(true);
      const target = {
        ...snapshot(accounts[1]).conversations.items[0],
        readVersion: 'a'.repeat(32),
        detailCheckedAt: detailResult.observedAt,
      };
      const other = {
        ...snapshot(accounts[0]).conversations.items[0],
        title: 'Weiteres Gespräch von Konto A',
      };
      api.readSnapshot.mockImplementation(async (scope: AccountScope) => ({
        ...snapshot(scope),
        conversations: emptyPage,
      }));
      api.readPage.mockImplementation(async (scope: AccountScope) =>
        messages(scope, [
          {
            id: 'offer-from-notification',
            messageType: 'offer_request_message',
            direction: 'inbound',
            title: 'Preisvorschlag',
            text: '23,39 €',
            priceLabel: '23,39 €',
            offerStatus: 'pending',
          },
        ]),
      );
      let listAttempts = 0;
      api.readVintedList.mockImplementation(async (request) => {
        if (request.connectionId === accounts[1].connectionId && request.entryId === target.id)
          return { items: [target], total: 1, nextCursor: null, filterCounts: {} };
        if (++listAttempts <= 2)
          throw new MarketplaceApiError('request_failed', { code: 'PGRST003', status: 504 });
        return { items: [target, other], total: 2, nextCursor: null, filterCounts: {} };
      });
      let finishRead!: (observedAt: string) => void;
      vi.mocked(store.refreshCloudConversation).mockRestore();
      browserApi.readConversation.mockImplementation(
        () => new Promise<string>((resolve) => (finishRead = resolve)),
      );
      params.next(
        convertToParamMap({
          connectionId: accounts[1].connectionId,
          conversationId: target.id,
        }),
      );
      const fixture = await render();
      await settle(fixture);
      await vi.advanceTimersByTimeAsync(300);
      await settle(fixture);
      expect(store.selectedConnection()?.connectionId).toBe(accounts[1].connectionId);
      expect(store.selectedConversationId()).toBe(target.id);
      expect(accountView.showAllAccounts()).toBe(true);
      expect(
        fixture.nativeElement
          .querySelector('[data-conversation-heading]')
          ?.parentElement.querySelector('app-badge'),
      ).toBeNull();
      expect(fixture.nativeElement.querySelector('[role="log"]')?.textContent).toContain('23,39 €');
      expect(fixture.componentInstance.visibleConversations()).toHaveLength(1);

      finishRead(detailResult.observedAt);
      await settle(fixture);
      await settle(fixture);
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).toContain('Synchronisiert');
      expect(listAttempts).toBe(2);

      // Nach dem vorübergehenden Lesefehler findet die Ansicht selbst zurück zur vollständigen Liste.
      await vi.advanceTimersByTimeAsync(2_000);
      await settle(fixture);
      expect(fixture.componentInstance.accountList.error()).toBeNull();
      expect(fixture.componentInstance.visibleConversations()).toHaveLength(2);
      expect(fixture.nativeElement.textContent).toContain('Weiteres Gespräch von Konto A');
      expect(fixture.nativeElement.textContent).not.toContain(
        'Die Vinted-Daten konnten nicht geladen werden.',
      );
      expect(store.selectedConnection()?.connectionId).toBe(accounts[1].connectionId);
      expect(store.selectedConversationId()).toBe(target.id);
      expect(accountView.showAllAccounts()).toBe(true);
      expect(
        fixture.nativeElement.querySelector('[data-conversation-sync]')?.textContent,
      ).toContain('Synchronisiert');
    } finally {
      TestBed.resetTestingModule();
      if (previousSelection === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, previousSelection);
      vi.useRealTimers();
    }
  });
  it('scrollt bei einem Direktlink die gewählte Zeile in der Gesprächsliste sichtbar', async () => {
    const scrolled: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset['conversationRow'] ?? '');
    };
    try {
      params.next(
        convertToParamMap({
          connectionId: accounts[1].connectionId,
          conversationId: 'conversation-1',
        }),
      );
      const fixture = await render();
      await settle(fixture);
      expect(scrolled).toEqual(['conversation-1']);
      await settle(fixture);
      expect(scrolled).toEqual(['conversation-1']);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
  it('verarbeitet wechselnde und erneut ausgewählte Gesprächsdirektlinks reaktiv', async () => {
    params.next(
      convertToParamMap({
        connectionId: accounts[1].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    const fixture = await render();
    await settle(fixture);
    params.next(
      convertToParamMap({
        connectionId: accounts[0].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    await settle(fixture);
    await settle(fixture);
    expect(store.selectedConnection()?.connectionId).toBe(accounts[0].connectionId);
    params.next(
      convertToParamMap({
        connectionId: accounts[1].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    await settle(fixture);
    await settle(fixture);
    expect(store.selectedConnection()?.connectionId).toBe(accounts[1].connectionId);
    button(fixture, 'Zur Gesprächsliste').click();
    await settle(fixture);
    params.next(convertToParamMap({}));
    await settle(fixture);
    params.next(
      convertToParamMap({
        connectionId: accounts[1].connectionId,
        conversationId: 'conversation-1',
      }),
    );
    await settle(fixture);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-conversation-heading]')).not.toBeNull();
  });
  it('erhält die Lesestelle beim Voranstellen älterer Nachrichten', async () => {
    const scope = { workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId };
    api.readPage.mockResolvedValueOnce(
      messages(
        scope,
        [
          { id: 'new-1', text: 'Neue 1' },
          { id: 'new-2', text: 'Neue 2' },
        ],
        'older',
      ),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const log = fixture.nativeElement.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, 'scrollHeight', {
      configurable: true,
      get: () => log.querySelectorAll('article').length * 100,
    });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 100 });
    log.scrollTop = 40;
    log.dispatchEvent(new Event('scroll'));
    api.readPage.mockResolvedValue(
      messages(scope, [
        { id: 'old-1', text: 'Ältere 1' },
        { id: 'old-2', text: 'Ältere 2' },
      ]),
    );
    button(fixture, 'Ältere Nachrichten').click();
    await settle(fixture);
    expect(log.scrollTop).toBe(240);
    expect(log.textContent?.indexOf('Ältere')).toBeLessThan(log.textContent?.indexOf('Neue') ?? -1);
  });
  it('zeigt verspätete Antworten nach dem Workspacewechsel nicht im neuen Kontext', async () => {
    let resolve!: (value: MarketplacePage<MarketplaceEntry>) => void;
    api.readPage.mockImplementation(
      () => new Promise<MarketplacePage<MarketplaceEntry>>((done) => (resolve = done)),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    api.listConnections.mockResolvedValue({ canManage: true, connections: [] });
    workspace.set({ id: 'workspace-b', archived_at: null });
    await settle(fixture);
    resolve(
      messages({ workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId }),
    );
    await settle(fixture);
    expect(fixture.nativeElement.textContent).not.toContain('Hallo!');
    expect(fixture.nativeElement.querySelector('[role="log"]')).toBeNull();
  });
  it('erhält Gespräch, Fokus und Leseposition nach einem Hintergrundimport', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const log = fixture.nativeElement.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, 'scrollHeight', {
      configurable: true,
      get: () => log.querySelectorAll('article').length * 100,
    });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 100 });
    log.scrollTop = 45;
    log.dispatchEvent(new Event('scroll'));
    const focused = button(fixture, 'Anfrage zum Schal');
    focused.focus();
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        { id: 'message-4', text: 'Neue Antwort' },
        { id: 'message-1', text: 'Alte Nachricht' },
      ]),
    );
    const connection = store.selectedConnection()!;
    await store.refreshImportedSnapshot(
      { workspaceId: connection.workspaceId, connectionId: connection.connectionId },
      '2026-10-02T12:00:00Z',
    );
    await settle(fixture);
    expect(log.scrollTop).toBe(45);
    expect(document.activeElement).toBe(focused);
    expect(fixture.nativeElement.textContent).toContain('Neue Antwort');
    expect(store.selectedConversationId()).toBe('conversation-1');
  });
  it('behält validierte Gesprächsmetadaten wenn das ausgewählte Gespräch außerhalb der ersten Seite liegt', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => ({
      ...snapshot(scope),
      conversations: { items: [], total: 80, nextCursor: 'next-page' },
    }));
    const connection = store.selectedConnection()!;
    await store.refreshImportedSnapshot(
      { workspaceId: connection.workspaceId, connectionId: connection.connectionId },
      '2026-10-02T12:00:00Z',
    );
    await settle(fixture);
    expect(
      fixture.nativeElement.querySelector('[data-conversation-heading]')?.textContent,
    ).toContain('Anfrage zum Schal');
    expect(fixture.nativeElement.textContent).toContain('Hallo!');
  });
  it('zeigt bei einem Lesefehler eine gezielte Wiederholenaktion und anschließend gespeicherte Daten', async () => {
    api.readPage.mockRejectedValueOnce(new Error('Netzfehler'));
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    button(fixture, 'Nachrichten erneut laden').click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Hallo!');
  });
  it('hat einen zugänglichen Gesprächsbereich ohne neue AXE-Verstöße', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const result = await axe.run(fixture.nativeElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('behält geladene Nachrichten und die Lesestelle bei einem Fehler der älteren Seite und wiederholt genau diese Seite', async () => {
    const scope = { workspaceId: accounts[0].workspaceId, connectionId: accounts[0].connectionId };
    api.readPage.mockResolvedValueOnce(
      messages(scope, [{ id: 'new-1', text: 'Bereits geladene Nachricht' }], 'older-page'),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const log = fixture.nativeElement.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, 'scrollHeight', {
      configurable: true,
      get: () => log.querySelectorAll('article').length * 100,
    });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 30 });
    log.scrollTop = 35;
    log.dispatchEvent(new Event('scroll'));
    const previousArticle = log.querySelector('article');
    api.readPage.mockRejectedValueOnce(new Error('Netzfehler beim Nachladen'));
    button(fixture, 'Ältere Nachrichten').click();
    await settle(fixture);
    expect(previousArticle?.isConnected).toBe(true);
    expect(log.textContent).toContain('Bereits geladene Nachricht');
    expect(log.scrollTop).toBe(35);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    api.readPage.mockResolvedValueOnce(
      messages(scope, [{ id: 'old-1', text: 'Erfolgreich nachgeladene alte Nachricht' }]),
    );
    button(fixture, 'Ältere Nachrichten erneut laden').click();
    await settle(fixture);
    expect(log.textContent).toContain('Bereits geladene Nachricht');
    expect(log.textContent).toContain('Erfolgreich nachgeladene alte Nachricht');
    expect(log.scrollTop).toBe(135);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('behält den vorhandenen Verlauf bei einem fehlgeschlagenen Hintergrundlesen', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const log = fixture.nativeElement.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 100 });
    log.scrollTop = 175;
    log.dispatchEvent(new Event('scroll'));
    const previousArticle = log.querySelector('article');
    api.readPage.mockRejectedValueOnce(new Error('Hintergrundlesen fehlgeschlagen'));
    await store.refreshImportedSnapshot(accounts[0], '2026-10-02T12:00:00Z');
    await settle(fixture);
    expect(previousArticle?.isConnected).toBe(true);
    expect(log.textContent).toContain('Hallo!');
    expect(log.scrollTop).toBe(175);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('wiederholt das zuvor gewählte gespeicherte Gespräch auch außerhalb der ersten Snapshotseite', async () => {
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => ({
      ...snapshot(scope),
      conversations: { items: [], total: 80, nextCursor: 'next-page' },
    }));
    api.readPage.mockRejectedValueOnce(new Error('Netzfehler'));
    await store.refreshImportedSnapshot(accounts[0], '2026-10-02T12:00:00Z');
    await settle(fixture);
    api.readPage.mockImplementationOnce(async (scope: AccountScope) =>
      messages(scope, [{ id: 'retried', text: 'Erneut geladener gespeicherter Verlauf' }]),
    );
    button(fixture, 'Nachrichten erneut laden').click();
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Erneut geladener gespeicherter Verlauf');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(store.selectedConnection()?.connectionId).toBe(accounts[0].connectionId);
    expect(store.selectedConversationId()).toBe('conversation-1');
  });

  it('behält den Verlauf bei einem Gesprächslistenfehler und wiederholt nur diese Seite', async () => {
    api.readSnapshot.mockImplementation(async (scope: AccountScope) => {
      const result = snapshot(scope);
      return {
        ...result,
        conversations: { ...result.conversations, total: 2, nextCursor: 'next-conversations' },
      };
    });
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const log = fixture.nativeElement.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 100 });
    log.scrollTop = 175;
    log.dispatchEvent(new Event('scroll'));
    const previousArticle = log.querySelector('article');
    api.readPage.mockRejectedValueOnce(new Error('Gesprächsliste nicht erreichbar'));
    button(fixture, 'Weitere Gespräche laden').click();
    await settle(fixture);
    expect(previousArticle?.isConnected).toBe(true);
    expect(log.scrollTop).toBe(175);
    api.readPage.mockImplementationOnce(async (scope: AccountScope) => ({
      items: [
        {
          ...snapshot(scope).conversations.items[0],
          id: 'conversation-2',
          title: 'Weiteres Gespräch',
        },
      ],
      total: 2,
      nextCursor: null,
    }));
    button(fixture, 'Weitere Gespräche erneut laden').click();
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Weiteres Gespräch');
    expect(log.textContent).toContain('Hallo!');
    expect(log.scrollTop).toBe(175);
    expect(store.selectedConversationId()).toBe('conversation-1');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('stellt Statusmeldungen als Badge-Pill mit passendem Icon dar', async () => {
    api.readPage.mockImplementation(async (scope: AccountScope) =>
      messages(scope, [
        {
          id: 'status-1',
          text: 'Sendung wurde an Käufer verschickt',
          direction: 'unknown',
          messageType: 'status_message',
          occurredAt: '2026-10-01T16:25:00Z',
        },
      ]),
    );
    const fixture = await render();
    button(fixture, 'Anfrage zum Schal').click();
    await settle(fixture);
    const host = fixture.nativeElement as HTMLElement;
    const badge = host.querySelector('[data-message-kind="system"]');
    expect(badge).not.toBeNull();
    expect(badge?.classList.contains('rounded-full')).toBe(true);
    expect(badge?.textContent).toContain('📦');
    expect(badge?.textContent).toContain('Sendung wurde an Käufer verschickt');
    expect(badge?.textContent).toContain('Uhr');
  });

  it('zeigt im Kopfbereich einen Profil-Button zum Vinted-Mitglied, wenn partnerId vorhanden ist', async () => {
    api.readSnapshot.mockResolvedValue(
      parseMarketplaceSnapshot(
        {
          ...accounts[0],
          profile: null,
          publications: emptyPage,
          sales: emptyPage,
          activity: emptyPage,
          conversations: {
            items: [
              {
                ...accounts[0],
                id: 'conversation-1',
                title: 'laura_m',
                text: 'Hallo!',
                unread: false,
                partnerId: '987654321',
                occurredAt: '2026-10-01T12:00:00Z',
              },
            ],
            total: 1,
            nextCursor: null,
          },
        },
        accounts[0],
      ),
    );
    const fixture = await render();
    button(fixture, 'laura_m').click();
    await settle(fixture);
    const host = fixture.nativeElement as HTMLElement;
    const profileLink = host.querySelector<HTMLAnchorElement>(
      'a[aria-label*="Profil von laura_m"]',
    );
    expect(profileLink).not.toBeNull();
    expect(profileLink?.getAttribute('href')).toBe('https://www.vinted.de/member/987654321');
    expect(profileLink?.getAttribute('target')).toBe('_blank');
    expect(profileLink?.textContent).toContain('Profil');
  });

  it('wählt bei einem direkten Postfachlink mit connectionId das verlinkte Konto aus', async () => {
    params.next(convertToParamMap({ connectionId: accounts[1].connectionId }));
    const fixture = await render();
    await settle(fixture);
    expect(store.selectedConnection()?.connectionId).toBe(accounts[1].connectionId);
  });
});
