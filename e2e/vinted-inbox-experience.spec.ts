import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  mockMarketplace,
  workspaceId,
  accountIds,
  emptyPage,
} from './support/marketplace-account-fixture';
import { waitForThemeTransition } from './support/theme-transition';
import type { VintedAccountAction } from '../src/app/features/marketplaces/vinted/actions/models/vinted-account-action';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
const connectionId = accountIds[0];
const conversationId = '25000000-0000-4000-8000-000000000051';
const secondConversationId = '25000000-0000-4000-8000-000000000052';
const listingId = '25000000-0000-4000-8000-000000000053';
const saleId = '25000000-0000-4000-8000-000000000054';
const scope = { workspaceId, connectionId };
const imageUrl = 'https://images.example.test/jacket.svg';
const partnerAvatarUrl = 'https://images.example.test/partner.svg';
const accountAvatarUrl = 'https://images.example.test/account.svg';
const expiresAt = '2099-10-05T12:00:00Z';

async function inboxFixture(
  page: Page,
  longHistory = false,
  cloud = false,
  automatedReply = false,
) {
  await mockMarketplace(page, false, false, false, false, []);
  const now = new Date().toISOString();
  const account = {
    ...scope,
    marketplace: 'vinted',
    executionMode: cloud ? 'cloud' : 'local',
    displayName: cloud ? 'Cloud-Testkonto' : 'Lokales Testkonto',
    externalAccountId: '123',
    status: 'connected',
    capabilities: { 'conversations.read': 'verified' },
    allowedActions: [],
    lastSyncedAt: now,
  };
  const conversations = [
    {
      ...scope,
      id: conversationId,
      externalId: '51',
      title: 'Anna',
      text: 'Ist die Jacke noch da?',
      occurredAt: now,
      unread: true,
      readVersion: 'a'.repeat(32),
      imageUrl: partnerAvatarUrl,
      itemId: '456',
      itemTitle: 'Vintage Lederjacke',
      itemImageUrl: imageUrl,
      itemPrice: 58,
      itemCurrency: 'EUR',
      partnerId: '991',
      lastActiveAt: now,
      partnerFeedbackCount: 126,
      partnerFeedbackReputation: 0.96,
      detailCheckedAt: null as string | null,
      transactionStatus: 'Offen',
    },
    {
      ...scope,
      id: secondConversationId,
      externalId: '52',
      title: 'Ben',
      text: 'Danke für die Maße.',
      occurredAt: '2026-10-01T10:00:00Z',
      unread: false,
      readVersion: 'a'.repeat(32),
      itemId: '457',
      itemTitle: 'Blauer Schal',
      itemImageUrl: imageUrl,
      itemPrice: 12,
      itemCurrency: 'EUR',
      detailCheckedAt: null as string | null,
    },
  ];
  const publications: Record<string, unknown>[] = [];
  const sales: Record<string, unknown>[] = [];
  const queue: Record<string, unknown>[] = [];
  const importedImages: Record<string, unknown>[] = [];
  const accountActions = new Map<string, VintedAccountAction>();
  const enqueues: Record<string, unknown>[] = [];
  const retries: Record<string, unknown>[] = [];
  const bridgeCalls: string[] = [];
  let providerRequests = 0;
  let pendingDetail: Promise<void> | null = null;
  let finishDetail: (() => void) | undefined;
  let pendingStoredMessages: Promise<void> | null = null;
  let finishStoredMessages: (() => void) | undefined;
  await page.route('https://www.vinted.de/**', (route) => {
    providerRequests++;
    return route.abort();
  });
  await page.exposeFunction(
    'inboxBridgeObserved',
    async (type: string, requestedConversationId?: string) => {
      bridgeCalls.push(type);
      if (type === 'FLIPBASE_VINTED_LOCAL_INBOX_DETAIL' && pendingDetail) await pendingDetail;
      if (type === 'FLIPBASE_VINTED_LOCAL_INBOX_DETAIL') {
        const conversation = conversations.find((entry) => entry.id === requestedConversationId);
        if (conversation) conversation.detailCheckedAt = now;
      }
      account.lastSyncedAt = new Date().toISOString();
    },
  );
  await page.addInitScript(
    ({ scope, expiresAt, observedAt }) => {
      window.addEventListener('message', async (event) => {
        if (event.source === window && event.data?.type === 'FLIPBASE_CHECK_EXTENSION') {
          window.postMessage(
            {
              type: 'FLIPBASE_EXTENSION_STATUS',
              installed: true,
              vintedLocal: true,
              localAccount: {
                boundUsername: 'synthetic-test',
                boundConnectionId: scope.connectionId,
                expiresAt,
                state: 'linked',
              },
            },
            location.origin,
          );
          return;
        }
        if (event.source !== window || !event.data?.type?.startsWith('FLIPBASE_VINTED_LOCAL_'))
          return;
        if (event.data.type === 'FLIPBASE_VINTED_LOCAL_RESULT') return;
        if (
          ['FLIPBASE_VINTED_LOCAL_READINESS', 'FLIPBASE_VINTED_LOCAL_RECHECK'].includes(
            event.data.type,
          )
        ) {
          window.postMessage(
            {
              type: 'FLIPBASE_VINTED_LOCAL_RESULT',
              requestId: event.data.requestId,
              success: true,
              result: {
                state: 'ready',
                ...scope,
                externalAccountId: '123',
                checkedAt: observedAt,
                version: '1.0.0',
              },
            },
            location.origin,
          );
          return;
        }
        await (
          window as unknown as {
            inboxBridgeObserved(type: string, conversationId?: string): Promise<void>;
          }
        ).inboxBridgeObserved(event.data.type, event.data.payload?.conversationId);
        window.postMessage(
          {
            type: 'FLIPBASE_VINTED_LOCAL_RESULT',
            requestId: event.data.requestId,
            success: true,
            result: {
              ...scope,
              externalAccountId: '123',
              expiresAt,
              observedAt,
              counts: { conversation: 2, message: 3 },
              nextPage: 1,
              conversationsComplete: false,
            },
          },
          location.origin,
        );
      });
    },
    { scope, expiresAt, observedAt: now },
  );
  await page.route('https://images.example.test/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body:
        route.request().url() === imageUrl
          ? '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="140"><rect width="120" height="140" fill="#ccd7d2"/><path d="M40 20l-20 25 15 20 8-8v65h34V57l8 8 15-20-20-25-20 8z" fill="#435c51"/></svg>'
          : `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#e4e4e7"/><text x="60" y="78" text-anchor="middle" font-family="sans-serif" font-size="52" fill="#3f3f46">${route.request().url() === partnerAvatarUrl ? 'A' : 'T'}</text></svg>`,
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_list_connections', (route) =>
    route.fulfill({ json: { canManage: true, connections: [account] } }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_local_extension', (route) =>
    route.fulfill({
      json: {
        binding: {
          externalAccountId: '123',
          expiresAt,
          revoked: false,
          lastSeenAt: now,
          inboxSyncedAt: now,
          messagesRead: true,
          messagesSend: true,
        },
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) =>
    route.fulfill({
      json: {
        ...scope,
        profile: {
          ...scope,
          displayName: account.displayName,
          username: 'synthetic-test',
          location: 'Deutschland',
          bio: null,
          imageUrl: accountAvatarUrl,
        },
        publications: { items: publications, total: publications.length, nextCursor: null },
        conversations: { items: conversations, total: 2, nextCursor: null },
        sales: { items: sales, total: sales.length, nextCursor: null },
        activity: emptyPage(),
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_page', async (route) => {
    const body = route.request().postDataJSON();
    if (body['p_kind'] !== 'message') return route.fallback();
    if (pendingStoredMessages) await pendingStoredMessages;
    if (body['p_parent_id'] === secondConversationId) return route.fulfill({ json: emptyPage() });
    return route.fulfill({
      json: {
        items: [
          ...importedImages,
          ...(automatedReply
            ? [
                {
                  ...scope,
                  id: '25000000-0000-4000-8000-000000000065',
                  conversationId: body['p_parent_id'],
                  text: 'Ja, sie ist verfügbar.',
                  direction: 'outbound',
                  occurredAt: now,
                  messageType: 'text_message',
                  isAutomated: true,
                },
              ]
            : []),
          ...(longHistory
            ? Array.from({ length: 24 }, (_, index) => ({
                ...scope,
                id: `25000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`,
                conversationId: body['p_parent_id'],
                title: 'Nachricht',
                text: `Ältere Nachricht ${index + 1}: Vielen Dank für Deine Rückmeldung zur Jacke.`,
                direction: index % 2 ? 'outbound' : 'inbound',
                occurredAt: now,
                messageType: 'text_message',
              }))
            : []),
          ...(automatedReply
            ? [
                {
                  ...scope,
                  id: '25000000-0000-4000-8000-000000000066',
                  conversationId: body['p_parent_id'],
                  title: 'Angebot',
                  direction: 'outbound',
                  occurredAt: now,
                  messageType: 'offer_message',
                  priceLabel: '50,00 € statt 58,00 €',
                  isAutomated: true,
                },
              ]
            : []),
          {
            ...scope,
            id: '25000000-0000-4000-8000-000000000061',
            conversationId: body['p_parent_id'],
            title: 'Nachricht',
            text: 'Ist die Jacke noch da?',
            direction: 'inbound',
            occurredAt: now,
            messageType: 'text_message',
          },
          {
            ...scope,
            id: '25000000-0000-4000-8000-000000000062',
            conversationId: body['p_parent_id'],
            title: 'Nachricht',
            text: 'Ja, sie ist verfügbar.',
            direction: 'outbound',
            occurredAt: now,
            messageType: 'text_message',
          },
          {
            ...scope,
            id: '25000000-0000-4000-8000-000000000063',
            conversationId: body['p_parent_id'],
            title: 'Preisangebot',
            text: 'Ein neues Angebot',
            direction: 'inbound',
            occurredAt: now,
            messageType: 'offer_request_message',
            offerStatus: 'rejected',
            priceLabel: '50,00 € statt 58,00 €',
            imageUrls: [imageUrl],
          },
          {
            ...scope,
            id: '25000000-0000-4000-8000-000000000064',
            conversationId: body['p_parent_id'],
            title: 'Verkauft',
            text: 'Verkauft',
            direction: 'unknown',
            occurredAt: now,
            messageType: 'status_message',
          },
        ].reverse(),
        total: (longHistory ? 28 : 4) + (automatedReply ? 2 : 0) + importedImages.length,
        nextCursor: null,
      },
    });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (route) => {
    const request = route.request().postDataJSON();
    if (request['p_kind'] !== 'conversation' || request['p_filter'] !== 'unread')
      return route.fallback();
    const items = conversations.filter((entry) => entry.unread);
    return route.fulfill({
      json: {
        items,
        total: items.length,
        nextCursor: null,
        filterCounts: { unread: items.length },
      },
    });
  });
  await page.route('**/rest/v1/rpc/marketplace_mark_message_notifications', (route) => {
    const request = route.request().postDataJSON();
    if (
      request['p_workspace_id'] !== workspaceId ||
      (request['p_notification_id'] !== undefined && request['p_notification_id'] !== null) ||
      request['p_clear'] !== false
    )
      return route.fallback();
    for (const conversation of conversations) conversation.unread = false;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/rest/v1/rpc/marketplace_mark_conversation_read', (route) => {
    const request = route.request().postDataJSON();
    const conversation = conversations.find((entry) => entry.id === request['p_conversation_id']);
    const marked =
      !!conversation &&
      request['p_workspace_id'] === workspaceId &&
      request['p_connection_id'] === connectionId &&
      conversation.readVersion === request['p_read_version'] &&
      (request['p_observed_at'] === undefined ||
        (conversation.detailCheckedAt !== null &&
          request['p_observed_at'] === conversation.detailCheckedAt));
    if (conversation && marked) conversation.unread = false;
    return route.fulfill({ json: { ok: true, marked } });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_message_permission', (route) =>
    route.fulfill({
      json: { executionMode: account.executionMode, allowed: true, authorizationVersion: 1 },
    }),
  );
  await page.route('**/marketplace-browser/conversations/read', async (route) => {
    const requested: unknown = route.request().postDataJSON();
    if (!requested || typeof requested !== 'object' || Array.isArray(requested))
      return route.fulfill({ status: 400 });
    const body = requested as Record<string, unknown>;
    if (typeof body['requestId'] !== 'string') return route.fulfill({ status: 400 });
    expect(body).toEqual({
      ...scope,
      conversationId: body['conversationId'],
      requestId: expect.any(String),
    });
    const conversation = conversations.find((entry) => entry.id === body['conversationId']);
    if (!conversation) throw new Error('Cloud-Testgespräch fehlt');
    const existing = [...accountActions.values()].find(
      (action) => action.requestId === body['requestId'],
    );
    if (existing) return route.fulfill({ status: 202, json: { action: existing } });
    const action: VintedAccountAction = {
      ...scope,
      id: `25000000-0000-4000-8000-${String(81 + accountActions.size).padStart(12, '0')}`,
      requestId: body['requestId'],
      kind: 'conversations_read',
      entryId: conversation.id,
      title: conversation.itemTitle,
      state: 'queued',
      version: 1,
      waitReason: 'account_busy',
      errorCode: null,
      result: null,
      blockedByActionId: null,
      historyPurged: false,
      resultExpired: false,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    };
    accountActions.set(action.id, action);
    const complete = () => {
      conversation.detailCheckedAt = now;
      accountActions.set(action.id, {
        ...action,
        state: 'succeeded',
        waitReason: null,
        version: 2,
        result: { conversationId: conversation.id, observedAt: now },
        startedAt: now,
        finishedAt: now,
      });
    };
    if (pendingDetail) void pendingDetail.then(complete);
    else complete();
    return route.fulfill({ status: 202, json: { action: accountActions.get(action.id) } });
  });
  await page.route('**/marketplace-browser/actions/status', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (
      body['workspaceId'] !== scope.workspaceId ||
      body['connectionId'] !== scope.connectionId ||
      typeof body['actionId'] !== 'string'
    )
      return route.fulfill({ status: 403 });
    const action = accountActions.get(body['actionId']);
    return action ? route.fulfill({ json: { action } }) : route.fulfill({ status: 404 });
  });
  await page.route('**/rest/v1/rpc/marketplace_account_actions_read', (route) =>
    route.fulfill({ json: { actions: [...accountActions.values()] } }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_messages', (route) =>
    route.fulfill({
      json: {
        ok: true,
        ...scope,
        messages: queue.filter(
          (message) =>
            message['conversationId'] === route.request().postDataJSON()['p_conversation_id'],
        ),
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_enqueue_message', (route) => {
    const body = route.request().postDataJSON();
    enqueues.push(body);
    const message = {
      id: '25000000-0000-4000-8000-000000000071',
      requestId: body['p_request_id'],
      conversationId: body['p_conversation_id'],
      text: body['p_text'],
      state: 'queued',
      createdAt: now,
      updatedAt: now,
      externalMessageId: null,
      errorCode: null,
      attachment: null,
    };
    queue.push(message);
    return route.fulfill({ json: { ok: true, ...scope, message } });
  });
  await page.route('**/rest/v1/rpc/marketplace_retry_message', (route) => {
    const body = route.request().postDataJSON();
    retries.push(body);
    const source = queue.find((message) => message['id'] === body['p_message_id']);
    if (!source) throw new Error('Wiederholte Nachricht fehlt in der Testwarteschlange');
    source['state'] = 'cancelled';
    source['errorCode'] = 'retried';
    const message = {
      ...source,
      id: '25000000-0000-4000-8000-000000000072',
      requestId: body['p_message_id'],
      state: 'queued',
      errorCode: null,
      updatedAt: now,
    };
    queue.push(message);
    return route.fulfill({ json: { ok: true, ...scope, message } });
  });
  return {
    enqueues,
    retries,
    get unreadConversationIds() {
      return conversations.filter((entry) => entry.unread).map((entry) => entry.id);
    },
    receiveSecondConversationMessage() {
      conversations[1].unread = true;
      conversations[1].readVersion = 'b'.repeat(32);
    },
    addConversationArticleTargets() {
      publications.push({
        ...scope,
        id: listingId,
        externalId: '456',
        title: 'Vintage Lederjacke',
        occurredAt: now,
        publicationState: 'active',
        imageUrl,
        price: 58,
        currency: 'EUR',
      });
      sales.push({
        ...scope,
        id: saleId,
        conversationId: secondConversationId,
        title: 'Blauer Schal',
        saleState: 'completed',
        occurredAt: now,
        itemIds: ['457'],
        price: 12,
        currency: 'EUR',
      });
    },
    addUncertainMessage() {
      queue.push({
        id: '25000000-0000-4000-8000-000000000071',
        requestId: '25000000-0000-4000-8000-000000000073',
        conversationId,
        text: 'Diese Testnachricht wurde noch nicht bestätigt.',
        state: 'outcome_unknown',
        createdAt: now,
        updatedAt: now,
        externalMessageId: null,
        errorCode: 'timeout',
        attachment: null,
      });
    },
    addUncertainImageReplies() {
      for (const index of [1, 2]) {
        const externalId = String(80 + index);
        importedImages.push({
          ...scope,
          id: `25000000-0000-4000-8000-00000000008${index}`,
          externalId,
          conversationId,
          title: 'Message',
          text: index === 2 ? 'Hier ist das zweite Bild.' : null,
          messageType: 'message',
          direction: 'outbound',
          occurredAt: now,
          imageUrls: [`https://images.example.test/chat-${index}.svg`],
        });
        queue.push({
          id: `25000000-0000-4000-8000-00000000009${index}`,
          requestId: `25000000-0000-4000-8000-00000000007${index}`,
          conversationId,
          text: null,
          state: 'outcome_unknown',
          createdAt: now,
          updatedAt: now,
          externalMessageId: null,
          errorCode: 'reply_unconfirmed',
          attachment: { name: `bild-${index}.png`, mimeType: 'image/png' },
        });
      }
    },
    bridgeCalls,
    pauseStoredMessages() {
      pendingStoredMessages = new Promise<void>((resolve) => {
        finishStoredMessages = resolve;
      });
    },
    resumeStoredMessages() {
      finishStoredMessages?.();
      pendingStoredMessages = null;
    },
    pauseDetails() {
      pendingDetail = new Promise<void>((resolve) => {
        finishDetail = resolve;
      });
    },
    resumeDetails() {
      finishDetail?.();
      pendingDetail = null;
    },
    get providerRequests() {
      return providerRequests;
    },
  };
}

for (const cloud of [true, false]) {
  test(`Geöffnetes ${cloud ? 'Cloud' : 'Extension'}-Gespräch wird vor Abschluss des Abgleichs gelesen @core-smoke`, async ({
    page,
  }) => {
    const fixture = await inboxFixture(page, false, cloud);
    fixture.pauseDetails();
    fixture.pauseStoredMessages();
    await page.goto('/marketplaces/vinted/messages');
    const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
    const inboxUnread = page.locator(
      'a[href="/marketplaces/vinted/messages"] [data-vinted-inbox-unread]',
    );
    const firstRow = page.locator(`[data-conversation-row="${conversationId}"]`);
    const secondRow = page.locator(`[data-conversation-row="${secondConversationId}"]`);
    await expect(inboxUnread).toHaveText('1 ungelesen');
    const counter = inboxUnread.locator('> span');
    await expect(counter).toHaveCSS('background-color', 'rgb(232, 235, 239)');
    await expect(counter).toHaveCSS('color', 'rgb(71, 81, 93)');
    expect(await counter.evaluate((element) => element.clientWidth - element.clientHeight)).toBe(0);
    await expect(firstRow.getByText('Neu', { exact: true })).toBeVisible();
    await firstRow.getByRole('button').click();
    await expect(conversation.locator('[data-conversation-sync]')).toContainText(
      'Wird aktualisiert',
    );
    await expect(conversation.getByText('Ungelesen', { exact: true })).toHaveCount(0);
    await expect(firstRow.getByText('Neu', { exact: true })).toHaveCount(0);
    await expect(inboxUnread).toHaveCount(0);
    expect(fixture.unreadConversationIds).toEqual([conversationId]);
    fixture.resumeStoredMessages();
    await expect.poll(() => fixture.unreadConversationIds).toEqual([]);
    fixture.resumeDetails();
    await expect(conversation.getByText('Synchronisiert', { exact: true })).toBeVisible();
    await expect(conversation.getByText('Ungelesen', { exact: true })).toHaveCount(0);
    await expect(inboxUnread).toHaveCount(0);
    // Nach dem Neuladen ist nur der neue Eingang ohne Glockenmeldung ungelesen.
    fixture.receiveSecondConversationMessage();
    await page.reload();
    await expect(inboxUnread).toHaveText('1 ungelesen');
    await expect(firstRow).toBeVisible();
    await expect(firstRow.getByText('Neu', { exact: true })).toHaveCount(0);
    await expect(secondRow.getByText('Neu', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Benachrichtigungen', exact: true }).click();
    const notifications = page.locator('#header-notification-menu');
    await expect(notifications).toContainText('Keine neuen Meldungen vorhanden.');
    const markRead = notifications.getByRole('button', { name: 'Gelesen', exact: true });
    await expect(markRead).toHaveAttribute('title', 'Alle als gelesen markieren');
    await markRead.click();
    await expect.poll(() => fixture.unreadConversationIds).toEqual([]);
    await expect(inboxUnread).toHaveCount(0);
    await expect(secondRow.getByText('Neu', { exact: true })).toHaveCount(0);
    expect(fixture.providerRequests).toBe(0);
  });
  for (const width of [1440, 390]) {
    test(`Bot-Icon für automatische Antwort ${cloud ? 'Cloud' : 'Extension'} ${width}px @core-smoke`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 960 });
      await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
      const fixture = await inboxFixture(page, false, cloud, true);
      await page.goto(
        `/marketplaces/vinted/messages?connectionId=${connectionId}&conversationId=${conversationId}`,
      );
      if (width === 390) {
        await page.getByRole('button', { name: 'Dunkles Design aktivieren', exact: true }).click();
        await expect(page.locator('html')).toHaveClass(/dark/u);
        await page.evaluate(async () => {
          await Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
              .map((animation) => animation.finished.catch(() => undefined)),
          );
        });
      }
      const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
      const bot = conversation
        .locator('[data-automated-message-avatar]')
        .filter({ visible: true })
        .first();
      await expect(conversation.locator('[data-automated-message-avatar]')).toHaveCount(2);
      await expect(
        conversation.locator(
          '[data-message-row="25000000-0000-4000-8000-000000000066"] [data-automated-message-avatar]',
        ),
      ).toHaveAttribute('aria-label', 'Automatisch von Flipbase gesendet');
      await expect(bot).toBeVisible();
      await expect(bot).toHaveAttribute('title', 'Automatisch von Flipbase gesendet');
      await expect(
        conversation
          .getByRole('img', { name: 'Automatisch von Flipbase gesendet', exact: true })
          .first(),
      ).toBeVisible();
      await expect(
        conversation.locator('[data-message-row="25000000-0000-4000-8000-000000000062"]'),
      ).toContainText('Ja, sie ist verfügbar.');
      await expect(
        conversation.getByRole('img', { name: 'Profilbild von synthetic-test', exact: true }),
      ).toBeVisible();
      await expect(bot.locator('svg')).toBeVisible();
      const avatarBounds = await bot.boundingBox();
      expect(avatarBounds?.width).toBe(44);
      expect(avatarBounds?.height).toBe(44);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await checkAxe(page);
      expect(fixture.enqueues).toHaveLength(0);
      expect(fixture.providerRequests).toBe(0);
      const screenshotDirectory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
      if (screenshotDirectory) {
        await mkdir(screenshotDirectory, { recursive: true });
        await conversation.getByRole('log').evaluate((element) => {
          element.scrollTop = 0;
        });
        await conversation.screenshot({
          path: join(
            screenshotDirectory,
            `vinted-bot-avatar-${cloud ? 'cloud' : 'extension'}-${width}.png`,
          ),
        });
      }
    });
  }
}

test('prüft unklaren Versand vor der Wiederholung und versetzt den Mausfokus nicht @core-smoke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const fixture = await inboxFixture(page);
  fixture.addUncertainMessage();
  await page.goto('/marketplaces/vinted/messages');
  const rows = page.locator('[data-conversation-row]');
  await expect(rows).toHaveCount(2);
  await rows.nth(0).getByRole('button').click();
  const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
  await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).not.toBeFocused();
  const retry = conversation.getByRole('button', { name: 'Versand prüfen und wiederholen' });
  await expect(retry).toBeVisible();
  await checkAxe(page);
  const screenshotDirectory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({
      path: join(screenshotDirectory, 'vinted-message-retry.png'),
      fullPage: true,
    });
  }
  await retry.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Prüfe den Vinted-Verlauf');
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  expect(fixture.retries).toHaveLength(0);
  await retry.click();
  await dialog.getByRole('button', { name: 'Nicht gesendet – erneut senden', exact: true }).click();
  await expect(conversation.locator('[data-queue-state="queued"]')).toContainText(
    'Diese Testnachricht wurde noch nicht bestätigt.',
  );
  await expect(conversation.locator('[data-queue-state="outcome_unknown"]')).toHaveCount(0);
  expect(fixture.retries).toHaveLength(1);
  expect(fixture.retries[0]['p_confirmed_unknown']).toBe(true);
  expect(fixture.bridgeCalls).toContain('FLIPBASE_VINTED_LOCAL_MESSAGES_SEND');
  expect(
    await conversation
      .getByRole('log')
      .evaluate((element) => element.lastElementChild?.hasAttribute('data-conversation-sync')),
  ).toBe(true);
  await checkAxe(page);
});

test.describe('Unklarer Bildversand auf Touch-Geräten', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('blendet alte Versandeinträge gezielt aus und lässt beide importierten Bilder im Chat', async ({
    page,
  }) => {
    const fixture = await inboxFixture(page);
    fixture.addUncertainImageReplies();
    const url = `/marketplaces/vinted/messages?connectionId=${connectionId}&conversationId=${conversationId}`;
    await page.goto(url);
    await page.getByRole('button', { name: 'Dunkles Design aktivieren', exact: true }).tap();
    await expect(page.locator('html')).toHaveClass(/dark/u);
    const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
    const images = conversation
      .getByRole('link', { name: 'Nachrichtenbild öffnen' })
      .and(conversation.locator('a[href^="https://images.example.test/chat-"]'));
    const unclear = conversation.locator('[data-queue-state="outcome_unknown"]');
    await expect(images).toHaveCount(2);
    await expect(conversation.getByText('Message', { exact: true })).toHaveCount(0);
    await expect(conversation.getByText('Hier ist das zweite Bild.')).toBeVisible();
    await expect(unclear).toHaveCount(2);
    await waitForThemeTransition(page);
    await checkAxe(page);
    const dialog = page.getByRole('dialog');
    await unclear.first().getByRole('button', { name: 'Versand prüfen und wiederholen' }).tap();
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).tap();
    await expect(unclear).toHaveCount(2);
    for (const remaining of [1, 0]) {
      await unclear
        .first()
        .getByRole('button', { name: 'Unklaren Versandeintrag ausblenden' })
        .tap();
      await dialog.getByRole('button', { name: 'Ausblenden', exact: true }).tap();
      await expect(unclear).toHaveCount(remaining);
    }
    await page.reload();
    await expect(images).toHaveCount(2);
    await expect(unclear).toHaveCount(0);
    expect(fixture.retries).toHaveLength(0);
    expect(fixture.enqueues).toHaveLength(0);
    expect(fixture.providerRequests).toBe(0);
  });
});

for (const width of [1440, 390]) {
  test(`Cloud-Glocke öffnet das richtige Gespräch und sendet ohne Extension bei ${width}px @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 960 });
    const fixture = await inboxFixture(page, false, true);
    const marks: Record<string, unknown>[] = [];
    const readIds = new Set<string>();
    await page.route('**/rest/v1/rpc/marketplace_read_message_notifications', (route) =>
      route.fulfill({
        json: {
          workspaceId,
          unreadCount: 3 - readIds.size,
          items: [
            {
              id: '7',
              connectionId,
              conversationId,
              accountName: 'Cloud-Testkonto',
              senderName: 'Anna',
              eventKind: 'message',
              observedAt: new Date().toISOString(),
              read: readIds.has('7'),
            },
            {
              id: '8',
              connectionId,
              conversationId,
              accountName: 'Cloud-Testkonto',
              senderName: 'Anna',
              eventKind: 'status_message',
              notificationKind: 'order_cancelled',
              itemImageUrl: imageUrl,
              observedAt: new Date().toISOString(),
              read: readIds.has('8'),
            },
            {
              id: '9',
              connectionId,
              conversationId,
              accountName: 'Cloud-Testkonto',
              senderName: null,
              eventKind: 'payment_message',
              notificationKind: 'refund_completed',
              observedAt: new Date().toISOString(),
              read: readIds.has('9'),
            },
          ],
        },
      }),
    );
    await page.route('**/rest/v1/rpc/marketplace_mark_message_notifications', (route) => {
      const action = route.request().postDataJSON();
      marks.push(action);
      if (typeof action['p_notification_id'] === 'string') readIds.add(action['p_notification_id']);
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto('/marketplaces/vinted/messages');
    await page.getByRole('button', { name: 'Benachrichtigungen', exact: true }).click();
    const notifications = page.locator('#header-notification-menu');
    await expect(notifications).toContainText('Bestellung storniert');
    await expect(notifications).not.toContainText('3 neu');
    await expect(
      notifications
        .getByRole('link')
        .filter({ hasText: 'Bestellung storniert' })
        .locator('app-product-thumbnail img'),
    ).toHaveAttribute('src', imageUrl);
    await expect(notifications).toContainText('Rückerstattung abgeschlossen');
    await expect(notifications).toContainText('Vinted-Konto: Cloud-Testkonto.');
    await expect(notifications).not.toContainText('Neue Postfachmeldung');
    await page.getByRole('link').filter({ hasText: 'Neue Nachricht von Anna' }).click();
    await expect(page).toHaveURL(
      new RegExp(`connectionId=${connectionId}.*conversationId=${conversationId}`),
    );
    const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
    await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
    await expect(conversation.getByText('Vintage Lederjacke', { exact: true })).toBeVisible();
    const inbound = conversation.locator(
      '[data-message-row="25000000-0000-4000-8000-000000000061"]',
    );
    const outbound = conversation.locator(
      '[data-message-row="25000000-0000-4000-8000-000000000062"]',
    );
    await expect(
      inbound.getByRole('img', { name: 'Profilbild von Anna', exact: true }),
    ).toBeVisible();
    await expect(
      outbound.getByRole('img', { name: 'Profilbild von synthetic-test', exact: true }),
    ).toBeVisible();
    expect(
      await inbound.locator('[data-message-avatar] > span').evaluate((element) => {
        const styles = getComputedStyle(element);
        return parseFloat(styles.borderRadius) >= element.clientWidth / 2;
      }),
    ).toBe(true);
    const inboundAvatar = await inbound.locator('[data-message-avatar]').boundingBox();
    const inboundBubble = await inbound.locator('article').boundingBox();
    const outboundAvatar = await outbound.locator('[data-message-avatar]').boundingBox();
    const outboundBubble = await outbound.locator('article').boundingBox();
    expect(
      inboundAvatar && inboundBubble && inboundAvatar.x + inboundAvatar.width <= inboundBubble.x,
    ).toBe(true);
    expect(
      outboundAvatar &&
        outboundBubble &&
        outboundBubble.x + outboundBubble.width <= outboundAvatar.x,
    ).toBe(true);
    const screenshotDirectory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
    if (screenshotDirectory) {
      await mkdir(screenshotDirectory, { recursive: true });
      await page.screenshot({
        path: join(screenshotDirectory, `vinted-message-avatars-${width}.png`),
        fullPage: true,
      });
      await conversation.screenshot({
        path: join(screenshotDirectory, `vinted-message-avatar-conversation-${width}.png`),
      });
    }
    await conversation.getByRole('textbox', { name: 'Deine Nachricht', exact: true }).fill('OK');
    await conversation.getByRole('button', { name: 'Senden', exact: true }).click();
    const queued = conversation.locator('[data-queue-state="queued"]');
    await expect(queued).toContainText('OK');
    await expect(queued.getByRole('status')).toContainText('In der Warteschlange');
    const spinner = queued.getByRole('status').locator('app-loading-indicator svg');
    await expect(spinner).toBeVisible();
    await expect(spinner).toHaveCSS('animation-name', 'spin');
    const bubble = await queued.boundingBox();
    const status = await spinner.boundingBox();
    expect(Math.abs(status!.x + status!.width / 2 - bubble!.x - bubble!.width / 2)).toBeLessThan(1);
    expect(Math.abs(status!.y + status!.height / 2 - bubble!.y - bubble!.height / 2)).toBeLessThan(
      1,
    );
    await expect(queued.locator('app-badge')).toHaveCount(0);
    const header = conversation.locator('[data-conversation-heading]').locator('..');
    await expect(header).not.toContainText('Cloud-Testkonto');
    await expect(header.locator('app-vinted-rating')).toContainText('126 Bewertungen');
    await expect(header.locator('app-vinted-rating')).toContainText(/4[.,]8/);
    if (screenshotDirectory) {
      await conversation.screenshot({
        path: join(screenshotDirectory, `vinted-message-queued-${width}.png`),
      });
    }
    expect(fixture.enqueues).toHaveLength(1);
    expect(fixture.enqueues[0]).toMatchObject({
      p_workspace_id: workspaceId,
      p_connection_id: connectionId,
      p_conversation_id: conversationId,
      p_text: 'OK',
    });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ p_workspace_id: workspaceId, p_notification_id: '7' });
    await expect(header.locator('app-vinted-rating svg')).toHaveCSS('fill', 'rgb(252, 198, 1)');
    if (width === 390) {
      await conversation.getByRole('button', { name: 'Zur Gesprächsliste' }).click();
      await expect(conversation).not.toBeVisible();
    } else {
      await page.locator(`[data-conversation-row="${secondConversationId}"]`).click();
      await expect(conversation.getByRole('heading', { name: 'Ben', exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Benachrichtigungen', exact: true }).click();
    await notifications.getByRole('link').filter({ hasText: 'Bestellung storniert' }).click();
    await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
    expect(fixture.bridgeCalls.filter((type) => type.includes('LOCAL_'))).toEqual([]);
    expect(fixture.providerRequests).toBe(0);
    await checkAxe(page);
  });
}

async function checkAxe(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(
    async () =>
      (
        await (window as unknown as { axe: typeof axe }).axe.run(
          document.querySelector('app-vinted-messages') as Element,
        )
      ).violations,
  );
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('zeigt einen bekannten Chat sofort auch während Datenbank und Vinted noch aktualisieren @core-smoke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const fixture = await inboxFixture(page);
  await page.goto('/marketplaces/vinted/messages');
  const rows = page.locator('[data-conversation-row]');
  await expect(rows).toHaveCount(2);
  const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
  await rows.nth(0).getByRole('button').click();
  await expect(conversation.locator('[data-conversation-sync]')).toContainText('Synchronisiert');
  const firstMessageBounds = await conversation
    .locator('[data-message-kind]')
    .first()
    .boundingBox();
  fixture.pauseStoredMessages();
  fixture.pauseDetails();
  await rows.nth(1).getByRole('button').click();
  await expect(conversation.getByRole('heading', { name: 'Ben', exact: true })).toBeVisible();
  await expect(conversation.getByText('Blauer Schal', { exact: true })).toBeVisible();
  await expect(conversation.locator('[data-message-composer]')).toBeVisible();
  await expect(conversation.locator('[data-conversation-loading]')).toHaveCount(0);
  await expect(conversation.locator('[data-message-kind]')).toHaveCount(0);
  await expect(conversation.locator('[data-conversation-sync]')).toContainText('Wird aktualisiert');
  await expect(conversation.getByText('Nachrichten werden geladen', { exact: false })).toHaveCount(
    0,
  );
  fixture.resumeStoredMessages();
  await expect
    .poll(
      () =>
        fixture.bridgeCalls.filter((type) => type === 'FLIPBASE_VINTED_LOCAL_INBOX_DETAIL').length,
    )
    .toBe(2);
  await expect(conversation.locator('[data-conversation-loading]')).toHaveCount(0);
  await expect(conversation.locator('[data-message-kind]')).toHaveCount(0);
  await checkAxe(page);
  const screenshotDirectory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({
      path: join(screenshotDirectory, 'vinted-empty-chat-refreshing.png'),
      fullPage: true,
    });
  }
  fixture.resumeDetails();
  await expect(conversation.locator('[data-conversation-sync]')).toContainText('Synchronisiert');
  await expect(conversation.locator('div[data-conversation-item]')).toContainText('Blauer Schal');
  fixture.pauseStoredMessages();
  fixture.pauseDetails();
  await rows.nth(0).getByRole('button').click();
  await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
  await expect(conversation.getByText('Vintage Lederjacke', { exact: true })).toBeVisible();
  await expect(conversation.getByRole('log')).toContainText('Abgelehnt');
  await expect(conversation.locator('[data-conversation-loading]')).toHaveCount(0);
  await expect(conversation.locator('[data-conversation-sync]')).toContainText('Wird aktualisiert');
  await expect(conversation.getByText('Nachrichten werden geladen', { exact: false })).toHaveCount(
    0,
  );
  expect((await conversation.locator('[data-message-kind]').first().boundingBox())?.y).toBe(
    firstMessageBounds?.y,
  );
  fixture.resumeStoredMessages();
  await expect
    .poll(
      () =>
        fixture.bridgeCalls.filter((type) => type === 'FLIPBASE_VINTED_LOCAL_INBOX_DETAIL').length,
    )
    .toBe(3);
  await expect(conversation.locator('[data-conversation-sync]')).toContainText('Wird aktualisiert');
  fixture.resumeDetails();
  await expect(conversation.locator('[data-conversation-sync]')).toContainText('Synchronisiert');
  await checkAxe(page);
});

// Eine Telefon- und eine Desktopvariante; das Farbschema wechselt zwischen beiden.
for (const { width, theme } of [
  { width: 390, theme: 'light' },
  { width: 1440, theme: 'dark' },
]) {
  test(`lokales Postfach mit Artikel, Suche, Filter und Versandwarteschlange ${width}px ${theme} @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 960 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const fixture = await inboxFixture(page, theme === 'dark');
    fixture.addConversationArticleTargets();
    await page.goto('/marketplaces/vinted/messages');
    await expect(page.getByRole('heading', { name: 'Gespräche', exact: true })).toBeVisible({
      timeout: 15000,
    });
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Dunkles Design aktivieren', exact: true }).click();
      await expect(page.locator('html')).toHaveClass(/dark/u);
    }
    const rows = page.locator('[data-conversation-row]');
    await expect(rows).toHaveCount(2);
    await checkAxe(page);
    const screenshotDirectory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
    if (screenshotDirectory) {
      await mkdir(screenshotDirectory, { recursive: true });
      await page.screenshot({
        path: join(screenshotDirectory, `vinted-inbox-list-${width}-${theme}.png`),
        fullPage: true,
      });
    }
    await page.getByRole('button', { name: 'Nachrichten aktualisieren', exact: true }).click();
    await expect
      .poll(() => fixture.bridgeCalls.includes('FLIPBASE_VINTED_LOCAL_INBOX_SYNC'))
      .toBe(true);
    await expect(
      page.getByRole('button', { name: 'Nachrichten aktualisieren', exact: true }),
    ).toBeEnabled();
    const search = page.getByRole('searchbox', { name: 'Gespräche suchen' });
    await search.fill('Lederjacke');
    await expect(rows).toHaveCount(1);
    await search.fill('');
    await page.getByRole('combobox', { name: 'Gespräche filtern' }).click();
    await expect(page.getByRole('option', { name: 'Alle', exact: true })).toBeVisible();
    await expect(
      page.getByRole('option', { name: 'Systemnachrichten (0)', exact: true }),
    ).toBeVisible();
    const systemFilter = page.getByRole('option', { name: 'Systemnachrichten (0)', exact: true });
    await expect
      .poll(async () => (await systemFilter.boundingBox())?.width ?? 0)
      .toBeGreaterThan(200);
    expect(
      await systemFilter
        .locator('span')
        .first()
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.getByRole('option', { name: 'Ungelesen (1)', exact: true }).click();
    await expect(rows).toHaveCount(1);
    const productImage = rows.first().locator('img');
    if (width >= 1024) await expect(productImage).toHaveCSS('object-fit', 'cover');
    fixture.pauseDetails();
    fixture.pauseStoredMessages();
    await rows.first().getByRole('button').click();
    const conversation = page.getByRole('region', { name: 'Gespräch', exact: true });
    await expect(conversation.locator('[data-conversation-loading]')).toHaveCount(0);
    await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
    await expect(conversation.locator('[data-conversation-item]')).toBeVisible();
    await expect(conversation.getByRole('log')).toBeVisible();
    await expect(conversation.locator('[data-message-composer]')).toBeVisible();
    await expect(conversation.locator('[data-conversation-sync]')).toContainText(
      'Wird aktualisiert',
    );
    await expect(
      conversation.getByText('Nachrichten werden geladen', { exact: false }),
    ).toHaveCount(0);
    if (screenshotDirectory)
      await page.screenshot({
        path: join(screenshotDirectory, `vinted-inbox-loading-${width}-${theme}.png`),
        fullPage: true,
      });
    fixture.resumeStoredMessages();
    await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
    await expect(conversation.locator('[data-conversation-loading]')).toHaveCount(0);
    await expect(conversation.getByRole('log')).toBeVisible();
    await expect(conversation.locator('[data-message-composer]')).toBeVisible();
    await expect(conversation.locator('[data-conversation-sync]')).toContainText(
      'Wird aktualisiert',
    );
    await checkAxe(page);
    if (screenshotDirectory)
      await page.screenshot({
        path: join(screenshotDirectory, `vinted-inbox-refreshing-${width}-${theme}.png`),
        fullPage: true,
      });
    fixture.resumeDetails();
    await expect(conversation.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
    await expect(conversation.locator('[data-conversation-loading]')).toHaveCount(0);
    await expect(conversation.locator('[data-conversation-sync]')).toContainText('Synchronisiert');
    await expect(conversation.getByText('Vintage Lederjacke', { exact: true })).toBeVisible();
    await expect(conversation.locator('a[data-conversation-item]')).toHaveAttribute(
      'href',
      `/marketplaces/vinted/listings/${connectionId}/${listingId}`,
    );
    await expect(
      conversation.locator('[data-conversation-item]').getByText('58,00 €', { exact: true }),
    ).toBeVisible();
    await expect(conversation.getByRole('img', { name: 'Vintage Lederjacke' })).toBeVisible();
    await expect(conversation.getByText('Zuletzt aktiv', { exact: false })).toBeVisible();
    await expect(page.getByRole('log')).toContainText('50,00 €');
    await expect(page.getByRole('log').locator('del')).toHaveText('58,00 €');
    await expect(page.locator('[data-message-kind="offer"]')).toContainText(/58,00 €.*50,00 €/u);
    await expect(page.getByRole('log')).toContainText('Abgelehnt');
    await expect(page.locator('[data-message-kind="system"]')).toBeVisible();
    await expect(page.locator('[data-message-kind="system"]')).toHaveClass(/rounded-full/);
    await expect(page.locator('[data-message-day]')).toHaveCount(1);
    await expect(page.locator('[data-message-day]')).toHaveText('Heute');
    await expect(rows).toHaveCount(0);
    const composer = conversation.locator('form');
    const composerBounds = await composer.boundingBox();
    const cardBounds = await conversation.locator('app-card').boundingBox();
    expect(composerBounds).not.toBeNull();
    expect(cardBounds).not.toBeNull();
    expect(
      (cardBounds?.y ?? 0) +
        (cardBounds?.height ?? 0) -
        ((composerBounds?.y ?? 0) + (composerBounds?.height ?? 0)),
    ).toBeLessThan(20);
    await expect(conversation.getByRole('textbox', { name: 'Deine Nachricht' })).toHaveAttribute(
      'rows',
      '1',
    );
    await expect(conversation.getByRole('textbox', { name: 'Deine Nachricht' })).toHaveCSS(
      'border-radius',
      '16px',
    );
    const sentBubble = conversation.locator('[data-message-direction="outbound"]').last();
    await expect(sentBubble).toHaveCSS(
      'background-color',
      theme === 'dark' ? 'rgb(252, 198, 1)' : /^rgba\(252, 198, 1, 0\./,
    );
    if (theme === 'dark') {
      const log = page.getByRole('log');
      expect(await log.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
        true,
      );
      const footerBeforeScroll = await composer.boundingBox();
      await log.evaluate((element) => {
        element.scrollTop = 0;
      });
      expect((await composer.boundingBox())?.y).toBe(footerBeforeScroll?.y);
    }
    await expect
      .poll(() => fixture.bridgeCalls.includes('FLIPBASE_VINTED_LOCAL_INBOX_DETAIL'))
      .toBe(true);
    await conversation
      .getByRole('textbox', { name: 'Deine Nachricht' })
      .fill('Testantwort\nmit zweiter Zeile');
    await conversation.getByRole('button', { name: 'Senden', exact: true }).click();
    const pendingMessage = conversation.locator('[data-queue-state="queued"]');
    await expect(pendingMessage).toContainText('Testantwort');
    const pendingBubble = pendingMessage.locator('[data-chat-pending-bubble]');
    await expect(pendingBubble).toHaveCSS(
      'background-color',
      await sentBubble.evaluate((bubble) => getComputedStyle(bubble).backgroundColor),
    );
    const overlay = pendingMessage.getByRole('status');
    await expect(overlay).toHaveCSS('background-color', /(?:,|\/) 0\.35\)$/);
    await expect(overlay).toHaveCSS('backdrop-filter', 'blur(1px)');
    await expect(overlay).toHaveCSS(
      'border-radius',
      await pendingBubble.evaluate((bubble) => getComputedStyle(bubble).borderRadius),
    );
    await expect(pendingMessage.locator('app-loading-indicator svg')).toHaveCSS(
      'animation-name',
      'none',
    );
    await expect(pendingMessage.locator('time')).toHaveText(/^\d{2}:\d{2} Uhr$/u);
    expect(
      await page
        .getByRole('log')
        .evaluate((element) => element.lastElementChild?.hasAttribute('data-conversation-sync')),
    ).toBe(true);
    expect(fixture.enqueues).toHaveLength(1);
    expect(fixture.enqueues[0]['p_text']).toBe('Testantwort\nmit zweiter Zeile');
    await expect
      .poll(() => fixture.bridgeCalls.includes('FLIPBASE_VINTED_LOCAL_MESSAGES_SEND'))
      .toBe(true);
    await expect(conversation.getByRole('textbox', { name: 'Deine Nachricht' })).toBeEmpty();
    if (width < 1024) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const sendButton = await conversation
        .getByRole('button', { name: 'Senden', exact: true })
        .boundingBox();
      const navigation = await page.locator('[data-shell-bottom-nav] nav').boundingBox();
      expect(sendButton).not.toBeNull();
      expect(navigation).not.toBeNull();
      expect((sendButton?.y ?? 0) + (sendButton?.height ?? 0)).toBeLessThanOrEqual(
        navigation?.y ?? 0,
      );
    }
    await checkAxe(page);
    const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
    if (directory) {
      await page.getByRole('log').evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await mkdir(directory, { recursive: true });
      await page.screenshot({
        path: join(directory, `vinted-inbox-conversation-${width}-${theme}.png`),
        fullPage: true,
      });
    }
    if (width < 1024) {
      await page.getByRole('button', { name: 'Zur Gesprächsliste' }).click();
      await expect(page.getByRole('heading', { name: 'Gespräche', exact: true })).toBeVisible();
      await expect(page.getByRole('searchbox', { name: 'Gespräche suchen' })).toBeVisible();
    }
    await page.getByRole('combobox', { name: 'Gespräche filtern' }).click();
    await page.getByRole('option', { name: 'Alle', exact: true }).click();
    await page
      .locator(`[data-conversation-row="${secondConversationId}"]`)
      .getByRole('button')
      .click();
    await expect(conversation.getByRole('heading', { name: 'Ben', exact: true })).toBeVisible();
    const saleLink = conversation.locator('a[data-conversation-item]');
    await expect(saleLink).toHaveAttribute('href', /\/marketplaces\/vinted\/sales\?/u);
    await saleLink.click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/marketplaces/vinted/sales' &&
        url.searchParams.get('workspaceId') === workspaceId &&
        url.searchParams.get('connectionId') === connectionId &&
        url.searchParams.get('saleId') === saleId,
    );
    const saleCard = page.locator('[data-vinted-sale-target]');
    await expect(
      saleCard.getByRole('heading', { name: 'Blauer Schal', exact: true }),
    ).toBeVisible();
    await expect(saleCard).toBeFocused();
    expect(fixture.providerRequests).toBe(0);
    expect(errors).toEqual([]);
  });
}
