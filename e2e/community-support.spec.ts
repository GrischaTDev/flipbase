import { useNewDesign } from './support/new-design';
import { expect, test, type Locator, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mockMarketplace } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
test.beforeEach(useNewDesign);

const user = { id: '25000000-0000-4000-8000-000000000001', name: 'Mara', handle: 'mara' };
const peer = {
  id: '25000000-0000-4000-8000-000000000002',
  name: 'Tom',
  handle: 'tom',
  badge: 'support',
};
const message = {
  id: 1,
  author: peer,
  body: 'Habt ihr eine Idee?',
  createdAt: '2026-12-13T15:00:00Z',
  mentions: [] as (typeof user)[],
  reply: null,
};

async function expectAccessible(area: Locator) {
  const violations = await area.evaluate(async (el) =>
    (
      await (window as typeof window & { axe: typeof axe }).axe.run(el, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      })
    ).violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
  );
  expect(violations).toEqual([]);
}

async function mockCommunity(page: Page, permissions: readonly string[]) {
  await mockMarketplace(page);
  await page.route('**/rest/v1/support_faqs*', (route) =>
    route.fulfill({
      json: [
        {
          id: 1,
          category: 'Marktplätze',
          position: 1,
          question: 'Wo finde ich meine Versandscheine?',
          answer: 'Öffne den Bereich Verkauf & Versand.',
        },
      ],
    }),
  );
  await page.route('**/rest/v1/rpc/is_platform_operator', (route) =>
    route.fulfill({ json: permissions.includes('admin') }),
  );
  const messages = [message];
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action: action, p_payload: payload } = route.request().postDataJSON() as {
      p_action: string;
      p_payload: { body: string; mentionIds: string[] };
    };
    switch (action) {
      case 'overview':
        return route.fulfill({
          json: {
            profile: user,
            paid: true,
            staff: permissions.length > 0,
            permissions,
            tickets: 0,
            reports: 0,
            popular: [],
          },
        });
      case 'inbox':
        return route.fulfill({ json: { items: [], unread: 0, permissions, invited: false } });
      case 'ticket_list':
      case 'feedback_list':
        return route.fulfill({ json: { items: [], more: false } });
      case 'chat_read':
        return route.fulfill({
          json: {
            access: 'paid',
            people: [peer],
            peer: null,
            direct: null,
            messages,
            chats: [],
            restriction: null,
            hasOlder: false,
            hasNewer: false,
          },
        });
      case 'chat_send':
        messages.push({
          ...message,
          id: 2,
          author: user,
          body: payload.body,
          mentions: payload.mentionIds.includes(peer.id) ? [peer] : [],
        });
        return route.fulfill({ json: { id: 2 } });
      default:
        return route.fulfill({ status: 400, json: { message: 'Unbekannte Aktion' } });
    }
  });
}

test('hält Ticketfilter nach dem Designwechsel auch bei leerer Suche bedienbar', async ({
  page,
}) => {
  await mockCommunity(page, []);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action, p_payload } = route.request().postDataJSON();
    if (p_action !== 'ticket_list') return route.fallback();
    const solution = {
      id: 5,
      title: 'Versandschein',
      category: 'Konto',
      status: 'solved',
      updatedAt: message.createdAt,
      unread: false,
    };
    const items =
      p_payload.filter === 'active' || p_payload.query === 'ohne Treffer' ? [] : [solution];
    return route.fulfill({ json: { items, more: false } });
  });
  await page.goto('/community/tickets');
  await page.getByRole('button', { name: 'Altes Design' }).click();
  const status = page.getByRole('combobox', { name: 'Tickets filtern' });
  const search = page.getByRole('searchbox', { name: 'Tickets suchen' });
  await status.click();
  await page.getByRole('option', { name: 'Gelöst' }).click();
  await search.fill('ohne Treffer');
  await expect(page.getByText('Keine passenden Tickets')).toBeVisible();
  await page.getByRole('button', { name: 'Neues Design' }).click();
  await expect(status).toContainText('Gelöst');
  await expect(search).toHaveValue('ohne Treffer');
  await expect(page.getByText('Keine passenden Tickets')).toBeVisible();
  await search.clear();
  await expect(
    page.locator('[data-support-home] details[open]').getByText('Versandschein', { exact: true }),
  ).toBeVisible();
  await status.click();
  await page.getByRole('option', { name: 'Aktiv' }).click();
  await expect(page.getByText('Keine passenden Tickets')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'FAQ durchsuchen' })).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  await expectAccessible(page.locator('[aria-labelledby=my-tickets]'));
});
test('verwaltet FAQ als Admin und durchsucht auf der Hilfeseite auch die Antworten', async ({
  page,
}) => {
  await mockCommunity(page, ['admin']);
  const items = [
    {
      id: 1,
      category: 'Konto',
      question: 'Wo finde ich meine Daten?',
      answer: 'Unter Einstellungen.',
      position: 1,
    },
  ];
  await page.route('**/rest/v1/support_faqs*', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const created = { id: 2, ...req.postDataJSON() };
      items.push(created);
      return route.fulfill({ json: created });
    }
    if (req.method() === 'PATCH') {
      expect(new URL(req.url()).searchParams.get('id')).toBe('eq.2');
      Object.assign(items[1], req.postDataJSON());
      return route.fulfill({ json: items[1] });
    }
    return route.fulfill({ json: items });
  });
  await page.goto('/admin/faq');
  const list = page.locator('app-support-faq-list');
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Speichern' });
  await page.getByRole('button', { name: 'Frage anlegen' }).click();
  await expect(save).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Kategorie' }).click();
  await dialog.getByRole('button', { name: 'Neue Kategorie' }).click();
  await dialog.getByLabel('Neue Kategorie').fill('Darstellung');
  const question = 'Wie wechsle ich den Modus?';
  await dialog.locator('[formcontrolname=question] input').fill(question);
  const answer = dialog.locator('textarea');
  await answer.fill('   ');
  await expect(save).toBeDisabled();
  await answer.fill('Über das Symbol.');
  await save.click();
  await list.getByRole('button', { name: 'Bearbeiten – ' + question }).click();
  await expect(save).toBeDisabled();
  await answer.fill('Über das Symbol mit dem Mond.');
  await answer.fill('Über das Symbol.');
  await expect(save).toBeDisabled();
  await answer.fill('Über das Symbol mit dem Mond.');
  await dialog.getByRole('combobox', { name: 'Kategorie' }).click();
  await page.getByRole('option', { name: 'Konto', exact: true }).click();
  await dialog.getByRole('spinbutton').fill('2');
  await save.click();
  await expect(dialog).toBeHidden();
  await page.goto('/community/tickets');
  await expect(list.locator('summary')).toHaveText([items[0].question, question]);
  await expect(list.getByRole('button', { name: /Bearbeiten/ })).toHaveCount(0);
  await list.locator('input').fill('Konto MOND');
  await expect(list.locator('summary')).toHaveText([question]);
  await list.locator('summary').press('Enter');
  await expect(list.locator('details[open] p')).toHaveText('Über das Symbol mit dem Mond.');
});

test('springt aus der Glocke zur Privatnachricht und zur Erwähnung im allgemeinen Chat', async ({
  page,
}) => {
  await mockCommunity(page, []);
  let unreadDirect = 2;
  const items = [
    { id: 20, kind: 'direct', target: 'direct', entity: peer.id, messageId: 7 },
    { id: 19, kind: 'mention', target: 'chat', entity: '1' },
  ].map((item) => ({ ...item, read: false, timestamp: message.createdAt }));
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action: action, p_payload: payload } = route.request().postDataJSON();
    if (action === 'inbox')
      return route.fulfill({
        json: {
          items,
          unread: items.filter((item) => !item.read).length,
          unreadDirect,
          permissions: [],
        },
      });
    if (action === 'read') {
      for (const item of items)
        if (item.id === payload.id || item.target === payload.target) item.read = true;
      return route.fulfill({ json: { ok: true } });
    }
    if (action === 'chat_read' && payload.peerId === peer.id) {
      return route.fulfill({
        json: {
          access: 'paid',
          peer,
          people: [peer],
          chats: [],
          restriction: null,
          hasOlder: false,
          hasNewer: false,
          direct: { peer, status: 'active', blocked: false, unread: !!unreadDirect },
          messages: [
            { ...message, id: 6 },
            { ...message, id: 7, body: 'Meine private Nachricht' },
          ],
        },
      });
    }
    if (action === 'chat_contact' && payload.action === 'read' && payload.messageId === 7) {
      unreadDirect = 0;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fallback();
  });
  await page.goto('/community');
  const header = page.locator('app-header');
  const bell = header.getByRole('button', { name: 'Benachrichtigungen', exact: true });
  await expect(page.locator('app-sidebar [data-unread-direct]')).toHaveText('2');
  await bell.click();
  await header.getByRole('link', { name: /Neue Direktnachricht/ }).click();
  await expect(page.locator('[data-message-id="7"].bg-fb-well')).toContainText(
    'Meine private Nachricht',
  );
  await expect(page.locator('app-sidebar [data-unread-direct]')).toHaveCount(0);
  await bell.click();
  await header.getByRole('link', { name: /Du wurdest im Chat erwähnt/ }).click();
  await expect(
    page.getByRole('log', { name: 'Allgemeiner Chat' }).locator('[data-message-id="1"].bg-fb-well'),
  ).toBeVisible();
});

test('hält die Teameinladung über 50 neueren Meldungen fest und öffnet nur freigegebene Aufgaben', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const permissions: string[] = [];
  await mockCommunity(page, permissions);
  let invited = true;
  const answers: string[] = [];
  const items = Array.from({ length: 50 }, (_, index) => ({
    id: index + 10,
    kind: 'mention',
    target: 'chat',
    entity: String(index + 1),
    timestamp: message.createdAt,
    read: true,
  }));
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action, p_payload } = route.request().postDataJSON();
    if (p_action === 'inbox')
      return route.fulfill({ json: { permissions, invited, items, unread: 0 } });
    if (p_action === 'team_invitation')
      return route.fulfill({
        json: {
          id: 8,
          role: 'Support',
          permissions: ['tickets'],
          admin: false,
          expiresAt: '2027-01-01T10:00:00Z',
        },
      });
    if (p_action === 'team_accept' || p_action === 'team_decline') {
      expect(p_payload).toEqual({ id: 8 });
      answers.push(p_action);
      invited = false;
      if (p_action === 'team_accept') permissions.push('tickets');
      return route.fulfill({ json: { ok: true } });
    }
    if (p_action === 'ticket_list') return route.fulfill({ json: { items: [], more: false } });
    return route.fallback();
  });
  await page.goto('/community/home');
  const header = page.locator('app-header');
  const bell = header.getByRole('button', { name: 'Benachrichtigungen', exact: true });
  const pin = header.getByRole('button', { name: 'Einladung ins Flipbase-Team' });
  const shield = header.getByRole('link', { name: 'Support-Center öffnen' });
  await bell.click();
  await pin.click({ trial: true });
  await expect(shield).toHaveCount(0);
  const position = await pin.boundingBox();
  await header
    .getByRole('link', { name: /Du wurdest im Chat erwähnt/ })
    .last()
    .scrollIntoViewIfNeeded();
  expect(await pin.boundingBox()).toEqual(position);
  await pin.click();
  const dialog = page.getByRole('dialog', { name: 'Einladung ins Flipbase-Team' });
  await expect(dialog).toContainText('Support-Team');
  await page.addScriptTag({ content: axe.source });
  await expectAccessible(dialog);
  await dialog.getByRole('button', { name: 'Dialog schließen' }).click();
  await expect(bell).toBeFocused();
  await expect(page).toHaveURL(/\/community\/home$/);
  await bell.click();
  await pin.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(answers).toEqual([]);
  await bell.click();
  await pin.click();
  await dialog.getByRole('button', { name: 'Annehmen' }).click();
  await expect(page.getByRole('heading', { name: 'Support-Center' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Community und Support' }).getByRole('link'),
  ).toHaveText(['Tickets']);
  await page.getByRole('link', { name: 'Zurück zu Flipbase' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await bell.click();
  await expect(pin).toHaveCount(0);
  await expect(shield).toHaveAttribute('title', 'Support-Center');
  await shield.click();
  await expect(page.locator('app-community-tickets')).toBeVisible();
  expect(answers).toEqual(['team_accept']);
  await page.getByRole('link', { name: 'Community & Support' }).click();
  await page.getByRole('link', { name: 'Zurück zu Flipbase' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/beta-ended');
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('behält eine Einladung nach dem Leeren und einem Fehler bis zur bestätigten Ablehnung', async ({
  page,
}) => {
  await mockCommunity(page, []);
  let invited = true;
  let cleared = false;
  let attempts = 0;
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action } = route.request().postDataJSON();
    if (p_action === 'inbox')
      return route.fulfill({
        json: {
          invited,
          permissions: [],
          unread: 0,
          items: cleared
            ? []
            : [
                {
                  id: 10,
                  kind: 'team_invite',
                  target: 'team_invite',
                  entity: '8',
                  timestamp: message.createdAt,
                  read: true,
                },
              ],
        },
      });
    if (p_action === 'clear') {
      cleared = true;
      return route.fulfill({ json: {} });
    }
    if (p_action === 'team_invitation')
      return route.fulfill({
        json: {
          id: 8,
          role: 'Moderation',
          permissions: ['moderate'],
          admin: false,
          expiresAt: '2027-01-01T10:00:00Z',
        },
      });
    if (p_action === 'team_decline') {
      if (++attempts === 1)
        return route.fulfill({
          status: 400,
          json: { code: 'P0001', message: 'Bitte erneut versuchen.' },
        });
      invited = false;
      return route.fulfill({ json: {} });
    }
    return route.fallback();
  });
  await page.goto('/support/home');
  const menu = page.locator('#header-notification-menu');
  const bell = page.getByRole('button', { name: 'Benachrichtigungen', exact: true });
  await bell.click();
  await expect(menu.getByText('Einladung ins Flipbase-Team')).toHaveCount(1);
  await menu.getByRole('button', { name: 'Benachrichtigungsverlauf leeren' }).click();
  await expect.poll(() => cleared).toBe(true);
  await page.reload();
  await bell.click();
  await menu.getByRole('button', { name: 'Einladung ins Flipbase-Team' }).click();
  const dialog = page.getByRole('dialog', { name: 'Einladung ins Flipbase-Team' });
  const decline = dialog.getByRole('button', { name: 'Ablehnen' });
  await expect(dialog).toContainText('Moderation');
  await decline.click();
  await expect(dialog.getByRole('alert')).toHaveText('Bitte erneut versuchen.');
  await decline.click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/support\/home$/);
  await bell.click();
  await expect(menu).toContainText('Keine neuen Meldungen');
  await expect(page.getByRole('link', { name: 'Support-Center öffnen' })).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('öffnet auf dem Smartphone die verlinkte Antwort im Team und den eigenen Community-Bereich', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await mockCommunity(page, ['tickets']);
  const ticket = {
    id: 5,
    title: 'Rückfrage',
    category: 'Konto',
    author: peer.name,
    status: 'open',
    updatedAt: message.createdAt,
    mine: true,
    unread: true,
    assigned: user.name,
  };
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action: action, p_payload: payload } = route.request().postDataJSON();
    if (action === 'inbox')
      return route.fulfill({
        json: {
          items: [
            {
              id: 42,
              kind: 'ticket_reply',
              target: 'team',
              entity: '5',
              messageId: 9,
              read: false,
              timestamp: message.createdAt,
            },
          ],
          unread: 1,
          unreadDirect: 0,
          permissions: ['tickets'],
        },
      });
    if (action === 'team_invitation' || action === 'read')
      return route.fulfill({ body: 'null', contentType: 'application/json' });
    if (action === 'ticket_list') return route.fulfill({ json: { items: [ticket], more: false } });
    if (action === 'ticket_get' && payload.admin && payload.id === 5)
      return route.fulfill({
        json: {
          ticket,
          more: false,
          messages: [{ ...message, id: 9, author: peer.name, staff: false, path: null }],
        },
      });
    return route.fallback();
  });
  await page.goto('/team');
  const header = page.locator('app-header');
  await header.getByRole('button', { name: 'Benachrichtigungen', exact: true }).click();
  await expect(header.getByRole('button', { name: 'Gelesen', exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    header.getByRole('button', { name: 'Benachrichtigungsverlauf leeren' }),
  ).toBeInViewport({ ratio: 1 });
  await header.getByRole('link', { name: /Neue Antwort im Ticket/ }).click();
  await expect(page).toHaveURL(/\/team\/community\/tickets\?target=5&message=9$/);
  await expect(page.locator('[data-ticket-message-id="9"].bg-fb-well')).toBeVisible();
  await page.getByRole('button', { name: 'Emoji einfügen' }).click();
  const picker = page.getByRole('dialog', { name: 'Emojis' });
  await picker.getByRole('button', { name: 'Menschen & Körper' }).click();
  await expect(picker).toBeInViewport({ ratio: 1 });
  await picker.getByRole('button', { name: 'winkende Hand', exact: true }).click();
  await picker
    .getByRole('button', { name: 'winkende Hand: mittlere Hautfarbe', exact: true })
    .click();
  await expect(page.getByRole('textbox', { name: 'Privat antworten' })).toHaveValue('👋🏽');
  await expect(picker).toBeHidden();
  await header.getByRole('link', { name: 'Community & Support' }).click();
  await expect(page.getByRole('log', { name: 'Allgemeiner Chat' })).toBeVisible();
  await page.reload();
  const emojiButton = page.getByRole('button', { name: 'Emoji einfügen' });
  await emojiButton.click();
  const recent = picker.getByRole('button', { name: 'Zuletzt verwendet', pressed: true });
  await expect(recent).toBeInViewport({ ratio: 1 });
  const wave = picker.getByRole('button', {
    name: 'winkende Hand: mittlere Hautfarbe',
    exact: true,
  });
  await wave.click();
  const composer = page.getByRole('textbox', { name: 'Nachricht an alle …' });
  await expect(composer).toHaveValue('👋🏽');
  await emojiButton.click();
  await picker.getByRole('searchbox', { name: 'Emojis suchen' }).fill('Rakete');
  await picker.getByRole('button', { name: 'Rakete', exact: true }).click();
  await emojiButton.click();
  const glyphs = picker.locator('button[title] span[aria-hidden="true"]');
  await expect(glyphs).toHaveText(['🚀', '👋🏽']);
  await wave.click();
  await expect(composer).toHaveValue('👋🏽🚀👋🏽');
  await emojiButton.click();
  await expect(glyphs).toHaveText(['👋🏽', '🚀']);
  expect(await page.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test.describe('Community-Beitritt im Dunkelmodus', () => {
  test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  test('vergibt bei gleichem Namen ein freies Kürzel und markiert den Kanal nur einmal', async ({
    page,
  }) => {
    await mockCommunity(page, []);
    await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
    const attempts: string[] = [];
    let profile: typeof user | null = null;
    await page.route('**/rest/v1/rpc/community_request', async (route) => {
      const { p_action, p_payload } = route.request().postDataJSON();
      if (p_action === 'overview') {
        return route.fulfill({
          json: {
            profile,
            paid: true,
            staff: false,
            permissions: [],
            tickets: 0,
            reports: 0,
            popular: [],
          },
        });
      }
      if (p_action !== 'profile') return route.fallback();
      attempts.push(p_payload.handle);
      if (attempts.length === 1) {
        return route.fulfill({
          status: 400,
          json: { code: 'P0001', message: 'Dieses Kürzel ist schon vergeben.' },
        });
      }
      profile = { id: user.id, name: p_payload.name, handle: p_payload.handle };
      return route.fulfill({ json: profile });
    });
    await page.goto('/community');
    await page.getByRole('button', { name: 'Community-Profil erstellen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Community-Profil erstellen' });
    const save = dialog.getByRole('button', { name: 'Profil erstellen', exact: true });
    const name = dialog.getByRole('textbox');
    await expect(name).toHaveCount(1);
    await expect(save).toBeDisabled();
    await name.fill(' Admin ');
    await expect(save).toBeDisabled();
    await name.fill(' Léa M. ');
    await expect(save).toBeEnabled();
    await name.press('Enter');
    await expect(dialog).toBeHidden();
    expect(attempts).toEqual(['lea_m', expect.stringMatching(/^lea_m_[a-f0-9]{6}$/)]);
    expect(profile).toMatchObject({ name: 'Léa M.' });
    const selected = page.locator('app-sidebar .menu [aria-current="page"]');
    await expect(selected).toHaveText(/Live-Chat/);
    await expect(page.locator('app-sidebar app-chat-contacts')).toBeVisible();
    await expect(page.locator('app-community-chat aside app-chat-contacts')).toBeHidden();
  });
});

async function openTeamInvitation(page: Page) {
  await mockCommunity(page, ['admin', 'tickets']);
  const people = Array.from({ length: 6 }, (_, i) => ({
    userId: 'candidate-' + i,
    name: 'Romy Winter ' + i,
    email: 'romy' + i + '@example.test',
  }));
  const invitations: unknown[] = [];
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action: action, p_payload: payload } = route.request().postDataJSON();
    if (action === 'team_directory')
      return route.fulfill({
        json: {
          ownerId: user.id,
          members: [],
          events: [],
          roles: [{ id: 2, code: 'support', name: 'Support', permissions: ['tickets'] }],
        },
      });
    if (action === 'team_search') {
      const { query, offset, limit } = payload;
      const matches = people.filter((row) => row.email.includes(query) || row.name.includes(query));
      return route.fulfill({
        json: matches
          .slice(offset, offset + limit)
          .map((row) => ({ ...row, total: matches.length })),
      });
    }
    if (action === 'team_invite') {
      invitations.push(payload);
      return route.fulfill({ json: { ok: true } });
    }
    return route.fallback();
  });
  await page.goto('/admin/team/members');
  await page.getByRole('button', { name: 'Einladen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Mitglied einladen' });
  const submit = dialog.getByRole('button', { name: 'Einladen', exact: true });
  const search = dialog.getByRole('searchbox', { name: 'Registriertes Konto suchen' });
  return { dialog, submit, search, invitations };
}

test('listet einladbare Konten sofort und lädt nur das ausgewählte Mitglied mit Rolle ein', async ({
  page,
}) => {
  const { dialog, submit, search, invitations } = await openTeamInvitation(page);
  await expect(dialog.getByRole('columnheader')).toHaveText(['Name', 'E-Mail'], {
    useInnerText: true,
  });
  await expect(dialog.getByRole('row')).toHaveCount(5);
  await expect(submit).toBeDisabled();
  await dialog.locator('[data-modal-surface]').evaluate(async (surface) => {
    await Promise.all(surface.getAnimations().map((animation) => animation.finished));
  });
  const submitTop = await submit.evaluate((el) => el.getBoundingClientRect().top);
  await dialog.getByRole('cell', { name: 'romy0@example.test', exact: true }).click();
  await expect(dialog.getByRole('button', { pressed: true, name: /Romy Winter 0/ })).toBeVisible();
  await expect(submit).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Rolle' }).click();
  await page.getByRole('option', { name: 'Support' }).click();
  await expect(submit).toBeEnabled();
  await dialog.getByRole('button', { name: 'Nächste Seite' }).click();
  await expect(dialog.getByText('Romy Winter 5', { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();
  await search.fill('3@');
  await dialog.getByRole('button', { name: /Romy Winter 3/ }).click();
  await expect(submit).toBeEnabled();
  await search.fill('unbekannt');
  await expect(submit).toBeDisabled();
  await expect(dialog.getByText('Kein verfügbares Konto gefunden')).toBeVisible();
  expect(await submit.evaluate((el) => el.getBoundingClientRect().top)).toBe(submitTop);
  await search.fill('Winter 2');
  await dialog.getByRole('button', { name: /Romy Winter 2/ }).click();
  await submit.click();
  await expect(dialog).toHaveCount(0);
  expect(invitations).toEqual([{ userId: 'candidate-2', roleId: 2 }]);
});

test('zeigt im schmalen Einladungsdialog Name und E-Mail ohne seitliches Scrollen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { dialog, submit, invitations } = await openTeamInvitation(page);
  const row = dialog.getByRole('row').filter({ hasText: 'Romy Winter 0' });
  await expect(
    row.getByText('romy0@example.test', { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(dialog.getByRole('row').last()).toBeInViewport({ ratio: 1 });
  await expect(submit).toBeInViewport();
  expect(
    await dialog
      .getByRole('table')
      .evaluate((table) => table.scrollWidth <= table.parentElement!.clientWidth),
  ).toBe(true);
  await page.evaluate(axe.source);
  await expectAccessible(dialog);
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  expect(invitations).toHaveLength(0);
});

test('schützt das Hauptkonto und speichert eigene Rollen erst mit Berechtigung', async ({
  page,
}) => {
  const roles = [
    {
      id: 1,
      code: 'admin',
      name: 'Admin',
      permissions: ['moderate', 'tickets', 'private_reports', 'feedback'],
    },
  ];
  await mockCommunity(page, ['admin', ...roles[0].permissions]);
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action, p_payload } = route.request().postDataJSON();
    if (p_action === 'team_directory')
      return route.fulfill({
        json: {
          ownerId: user.id,
          roles,
          events: [
            {
              id: 1,
              action: 'team_save_role',
              actor: user.name,
              subject: 'Support',
              before: 'moderate',
              after: 'feedback',
              at: '2026-12-13T15:00:00Z',
            },
          ],
          members: [
            {
              userId: user.id,
              name: user.name,
              email: 'mara@example.test',
              roleId: 1,
              invitationId: null,
              expiresAt: null,
            },
          ],
        },
      });
    if (p_action === 'team_save_role') {
      roles.push({ ...p_payload, code: null, id: 2 });
      return route.fulfill({ body: 'null', contentType: 'application/json' });
    }
    return route.fallback();
  });
  await page.goto('/admin/team/members');
  const team = page.locator('app-platform-team');
  const members = team.getByRole('region', { name: 'Teammitglieder' });
  const memberSearch = members.getByRole('searchbox', { name: 'Mitglieder suchen' });
  await expect(members.getByText('Super-Admin').filter({ visible: true })).toBeVisible();
  await expect(
    page.locator('app-sidebar').getByText('Administration', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Support-Center öffnen' })).toHaveCount(0);
  await expect(members.getByText('Geschützt').filter({ visible: true })).toBeVisible();
  await expect(members.getByRole('button', { name: /Bearbeiten für/ })).toHaveCount(0);
  await memberSearch.fill('unbekannt');
  await expect(members.getByText('Keine passenden Mitglieder')).toBeVisible();
  await memberSearch.fill(' SUPER-admin ');
  await expect(members.getByText('mara@example.test').filter({ visible: true })).toBeVisible();
  await page.goto('/admin/team/log');
  const log = team.getByRole('region', { name: 'Teamprotokoll' });
  const logSearch = log.getByRole('searchbox', { name: 'Protokoll durchsuchen' });
  await logSearch.fill('Einladung');
  await expect(log.getByText('Keine passenden Teamänderungen')).toBeVisible();
  await logSearch.fill('Ideen');
  await expect(log.getByText('Rolle gespeichert').filter({ visible: true })).toBeVisible();
  await expect(
    log.getByText('Live-Chat moderieren → Bugs & Ideen verwalten').filter({ visible: true }),
  ).toBeVisible();
  await page.goto('/admin/team/roles');
  await expect(team.locator('app-data-table')).toHaveCount(0);
  await expect(team.getByRole('heading', { name: 'Super-Admin' })).toBeVisible();
  await team.getByRole('button', { name: 'Rolle erstellen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rolle erstellen' });
  const save = dialog.getByRole('button', { name: 'Erstellen', exact: true });
  await dialog.getByRole('textbox').fill('Redaktion');
  await expect(save).toBeDisabled();
  const checkbox = dialog.getByText('Bugs & Ideen verwalten');
  await checkbox.click();
  await expect(save).toBeEnabled();
  await checkbox.click();
  await expect(save).toBeDisabled();
  await checkbox.click();
  await save.click();
  await expect(team.getByRole('button', { name: /Redaktion/ })).toBeVisible();
});
test('zeigt der Moderation nur öffentliche Meldungen und den Chat', async ({ page }) => {
  await mockCommunity(page, ['moderate']);
  await page.route('**/rest/v1/rpc/community_request', async (route) => {
    const { p_action } = route.request().postDataJSON();
    if (p_action === 'chat_reports')
      return route.fulfill({ json: { reports: [], count: 0, hasOlder: false } });
    return route.fallback();
  });
  await page.goto('/team/community/tickets');
  await expect(
    page.getByRole('navigation', { name: 'Community und Support' }).getByRole('link'),
  ).toHaveText(['Meldungen', 'Live-Chat']);
  await expect(page.locator('app-community-moderation')).toBeVisible();
  await expect(page.locator('app-community-tickets')).toHaveCount(0);
});

for (const width of [1440, 834, 390]) {
  const touch = width < 1000;
  const theme = width === 834 ? 'dark' : 'light';
  test.describe(`Community & Support ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: touch, colorScheme: theme });
    test('öffnet das Personenmenü und sendet eine Erwähnung mit gesuchtem Emoji', async ({
      page,
    }) => {
      await mockCommunity(page, []);
      if (theme === 'dark')
        await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
      await page.goto('/community');
      const headerLink = page.locator('app-header [data-community-link]');
      const railLink = page.locator('app-sidebar [data-community-link]');
      await expect(headerLink).toHaveCount(0);
      if (width < 768)
        await page.locator('app-header').getByRole('button', { name: 'Menü', exact: true }).click();
      await expect(railLink).toBeVisible();
      await expect(page.getByRole('link', { name: 'Community', exact: true })).toBeVisible();
      if (width < 768) {
        const drawer = page.getByRole('dialog', { name: 'Menü', exact: true });
        await expect(drawer.getByRole('link', { name: 'Live-Chat' })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await drawer.getByRole('button', { name: 'Menü schließen', exact: true }).click();
        await expect(drawer).toHaveCount(0);
      }
      const tabs = page.getByRole('navigation', { name: 'Community', exact: true });
      await expect(tabs.getByRole('link', { name: 'Live-Chat' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(tabs.getByRole('link')).toHaveText(['Live-Chat', 'Bugs & Ideen']);
      await expect(railLink).toHaveAttribute('aria-current', 'true');
      if (width === 1440) {
        await expect(page.locator('app-sidebar .heading')).toContainText('Community');
        await expect(page.locator('app-community app-route-tabs')).toBeHidden();
        await tabs.getByRole('link', { name: 'Bugs & Ideen' }).click();
        await expect(page).toHaveURL(/\/community\/feedback$/);
        await page.locator('app-sidebar [data-area=support]').click();
        await expect(page).toHaveURL(/\/community\/tickets$/);
        await expect(page.locator('app-sidebar .heading')).toContainText('Support');
        await expect(page.getByRole('button', { name: 'Ticket erstellen' })).toBeVisible();
        const question = page.locator('[aria-labelledby="questions-title"] summary').first();
        await question.click();
        await expect(
          page.locator('[aria-labelledby="questions-title"] details[open] p'),
        ).toBeVisible();
        await railLink.click();
      }
      expect(await page.locator('html').evaluate((el) => el.classList.contains('dark'))).toBe(
        theme === 'dark',
      );

      const log = page.getByRole('log', { name: 'Allgemeiner Chat' });
      await expect(log.locator('app-community-role-badge')).toHaveText('Support');
      const live = page.locator('app-community-chat app-badge').filter({ hasText: 'Live' });
      const dot = live.locator('[aria-hidden="true"]');
      await expect(dot).toBeVisible();
      await expect(dot).toHaveCSS('width', '7px');
      await expect(dot).toHaveCSS('height', '7px');

      const field = page.locator('app-chat-composer .linear-input');
      const composer = page.getByRole('textbox', { name: 'Nachricht an alle …' });
      await expect(field).toHaveCSS('box-shadow', 'none');
      await composer.focus();
      await expect(field).toHaveCSS('box-shadow', /rgb\(252, 198, 1\).*2px/);
      await expect(composer).toHaveCSS('border-width', '0px');
      await expect(composer).toHaveCSS('box-shadow', 'none');
      const actions = field.getByRole('button');
      await expect(actions).toHaveCount(3);
      const offsets = await actions.evaluateAll((buttons) =>
        buttons.map((button) => {
          const icon = button.querySelector('svg')!.getBoundingClientRect();
          const bounds = button.getBoundingClientRect();
          const frame = button.closest('.linear-input')!.getBoundingClientRect();
          return Math.max(
            Math.abs(icon.x + icon.width / 2 - (bounds.x + bounds.width / 2)),
            Math.abs(icon.y + icon.height / 2 - (bounds.y + bounds.height / 2)),
            Math.abs(icon.y + icon.height / 2 - (frame.y + frame.height / 2)),
          );
        }),
      );
      expect(Math.max(...offsets)).toBeLessThanOrEqual(0.5);
      const row = log.getByRole('article').filter({ hasText: message.body });
      if (touch) {
        await row.getByRole('button', { name: peer.name, exact: true }).tap();
      } else {
        // Auch die freie Fläche am Zeilenrand gehört zum markierten Eintrag.
        await row.click({ button: 'right', position: { x: 4, y: 4 } });
      }
      const menu = page.getByRole('dialog', { name: peer.name, exact: true });
      await expect(menu.getByRole('button', { name: 'Privaten Chat starten' })).toBeVisible();
      await menu.getByRole('button', { name: 'Erwähnen' }).click();
      await expect(composer).toHaveValue('@tom ');
      const emojis = page.getByRole('button', { name: 'Emoji einfügen' });
      if (touch) await emojis.tap();
      else await emojis.press('Enter');
      const picker = page.getByRole('dialog', { name: 'Emojis' });
      const glyphs = picker.locator('button[title] span[aria-hidden="true"]');
      await expect(glyphs).toHaveCount(48);
      await expect(picker).toBeInViewport({ ratio: 1 });
      await expect(picker.getByRole('combobox')).toHaveCount(0);
      await page.evaluate(axe.source);
      await expectAccessible(picker);
      const bounds = (await picker.boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual((await emojis.boundingBox())!.y);
      const categories = picker.getByRole('group', { name: 'Emoji-Kategorien' });
      const recent = categories.getByRole('button').first();
      await expect(recent).toHaveAccessibleName('Zuletzt verwendet');
      await expect(categories.getByRole('button', { pressed: true })).toHaveAccessibleName(
        'Smileys & Emotionen',
      );
      await glyphs.last().scrollIntoViewIfNeeded();
      await expect(glyphs).toHaveCount(96);
      await categories.getByRole('button', { name: 'Tiere & Natur' }).click();
      await expect(categories.getByRole('button', { pressed: true })).toHaveAccessibleName(
        'Tiere & Natur',
      );
      await expect(glyphs.first()).toBeInViewport();
      // Ein einzelner Suchtreffer kann die ganze Zeile belegen. Die volle
      // Auswahl muss auch bei der schmalsten Spaltenbreite lesbar bleiben.
      expect(
        await glyphs.evaluateAll((items) =>
          items.every((item) => {
            const parent = item.parentElement!;
            const box = item.getBoundingClientRect();
            const bounds = parent.getBoundingClientRect();
            return box.width > 0 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
          }),
        ),
      ).toBe(true);
      const search = picker.getByRole('searchbox', { name: 'Emojis suchen' });
      const flags = categories.getByRole('button', { name: 'Flaggen' });
      if (touch) await flags.tap();
      else await flags.click();
      await expect(picker.getByRole('button', { name: 'Zielflagge', exact: true })).toBeVisible();
      await expect(flags).toBeInViewport({ ratio: 1 });
      if (!touch) {
        await search.press('Escape');
        await expect(picker).toBeHidden();
        await expect(emojis).toBeFocused();
        await emojis.press('Enter');
      } else {
        await composer.tap();
        await expect(picker).toBeHidden();
        await emojis.tap();
      }
      await expect(recent).toBeInViewport({ ratio: 1 });
      await recent.click();
      await expect(picker.getByRole('status')).toHaveText('Noch keine Emojis verwendet');
      await search.fill('Rakete');
      await picker.getByRole('button', { name: 'Rakete', exact: true }).click();
      await expect(picker).toBeHidden();
      await expect(composer).toHaveValue('@tom 🚀');
      await page.getByRole('button', { name: 'Senden', exact: true }).click();
      const reply = log.getByRole('article').filter({ hasText: '@tom 🚀' });
      await expect(reply.getByText('@tom', { exact: true })).toBeVisible();
      for (const [article, outgoing] of [
        [row, false],
        [reply, true],
      ] as const) {
        const alignment = await article.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const bubble = element.querySelector('app-message-bubble p')!.getBoundingClientRect();
          return { left: bubble.left - bounds.left, right: bounds.right - bubble.right };
        });
        expect(alignment.left > alignment.right).toBe(outgoing);
      }
      await expect(composer).toHaveValue('');

      await expectAccessible(page.locator('app-community'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  });
}
