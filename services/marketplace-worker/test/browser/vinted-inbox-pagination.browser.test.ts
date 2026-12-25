import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { readVintedAccountImport } from '../../src/vinted-account-import.ts';
import { knownConversations, messagingIdFor } from '../messaging-conversation-fixture.ts';

test('beendet das Postfach nach 80 Gesprächen trotz fortlaufend wachsender Seitenangabe', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const inboxPages: number[] = [];
    const messagingId = '00000000-0000-4000-8000-000000000701';
    let useCursor = false;
    let detailReads = 0;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin !==
        (url.pathname.startsWith('/messaging/main/')
          ? 'https://api.vinted.de'
          : 'https://www.vinted.de')
      )
        throw new Error('Unerwartetes Testziel');
      if (useCursor && url.origin === 'https://api.vinted.de') {
        const headers = {
          'access-control-allow-origin': 'https://www.vinted.de',
          'access-control-allow-credentials': 'true',
        };
        if (url.pathname === '/messaging/main/conversations/' + messagingId) {
          detailReads++;
          return route.fulfill({
            headers,
            json: {
              id: messagingId,
              core_id_deprecated: 701,
              is_unread_by_current_user: false,
              messages: [],
            },
          });
        }
        if (url.pathname === '/messaging/main/inbox') {
          const next = url.searchParams.get('next_cursor');
          inboxPages.push(next === 'x+y' ? 2 : 1);
          return route.fulfill({
            headers,
            json: next
              ? { conversations: [], pagination: { has_next: false } }
              : {
                  conversations: [
                    {
                      id: messagingId,
                      is_unread_by_current_user: false,
                      created_at: '2026-03-04T00:00:00Z',
                    },
                  ],
                  pagination: { has_next: true, next_cursor: 'x+y' },
                },
          });
        }
      }
      if (url.pathname === '/')
        return route.fulfill({ contentType: 'text/html', body: '<body>Testkonto</body>' });
      if (url.pathname === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'testkonto' } } });
      if (url.pathname === '/messaging/main/inbox') {
        const pageNumber = Number(url.searchParams.get('page') ?? 1);
        inboxPages.push(pageNumber);
        return route.fulfill({
          json: {
            conversations: Array.from({ length: pageNumber <= 4 ? 20 : 0 }, (_, index) => ({
              id: messagingIdFor((pageNumber - 1) * 20 + index + 1),
              unread: true,
            })),
            pagination: {
              page: pageNumber,
              current_page: pageNumber,
              per_page: 20,
              total_entries: (pageNumber + 1) * 20,
              total_pages: pageNumber + 1,
            },
          },
        });
      }
      if (url.pathname === '/api/v2/wardrobe/123/items')
        return route.fulfill({ json: { items: [], pagination: { total_pages: 1 } } });
      if (url.pathname === '/api/v2/feedbacks')
        return route.fulfill({ json: { user_feedbacks: [], pagination: { total_pages: 1 } } });
      if (url.pathname === '/api/v2/wallet/invoices/current')
        return route.fulfill({
          json: {
            balance: { amount: '12.5', currency_code: 'EUR' },
            pending_balance: { amount: '115.0', currency_code: 'EUR' },
            has_bank_account: true,
          },
        });
      throw new Error('Unerwartete Testanfrage');
    });
    await page.goto('https://www.vinted.de/');
    const snapshot = await readVintedAccountImport(
      page,
      async () => undefined,
      undefined,
      knownConversations(Array.from({ length: 80 }, (_, index) => index + 1)),
    );
    assert.deepEqual(snapshot.areas.conversations, { status: 'complete' });
    assert.deepEqual(inboxPages, [1, 2, 3, 4, 5]);
    assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 80);
    assert.equal(snapshot.areas.messages.failure, undefined);
    assert.equal(snapshot.areas.sales.failure, undefined);
    assert.equal(snapshot.wallet?.availableCents, 1250);
    assert.equal(snapshot.wallet?.pendingCents, 11500);
    useCursor = true;
    inboxPages.length = 0;
    const current = await readVintedAccountImport(page, async () => undefined);
    assert.deepEqual(current.areas.conversations, { status: 'complete' });
    assert.deepEqual(inboxPages, [1, 2]);
    assert.equal(detailReads, 1);
    assert.equal(current.entries.find((entry) => entry.kind === 'conversation')?.externalId, '701');
  } finally {
    await browser.close();
  }
});
