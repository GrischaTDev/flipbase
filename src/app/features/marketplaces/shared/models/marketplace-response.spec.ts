import { describe, expect, it } from 'vitest';
import { emptyVintedListingContent } from '../../vinted/listings/models/vinted-listing-content';
import { createMarketplaceFixtures } from '../testing/marketplace-fixtures';
import {
  parseMarketplaceConnections,
  parseMarketplacePage,
  parseMarketplaceSnapshot,
} from './marketplace-response';

const scope = { workspaceId: 'fixture-workspace', connectionId: 'fixture-account-a' };
const emptyPage = () => ({ items: [], total: 0, nextCursor: null });
const snapshot = () => ({
  ...scope,
  profile: null,
  publications: emptyPage(),
  conversations: emptyPage(),
  sales: emptyPage(),
  activity: emptyPage(),
});
const entry = (body: object = {}) => ({ ...scope, id: 'entry-a', title: 'Schal', ...body });

describe('Marktplatz-Antworten', () => {
  it('übernimmt die Käufernummer auch bei fehlender externer Gesprächsnummer und verwirft Widersprüche', () => {
    const parse = (buyerConversationId: unknown, externalId?: string) =>
      parseMarketplacePage(
        {
          items: [entry({ buyerConversationId, externalId })],
          total: 1,
          nextCursor: null,
        },
        scope,
      ).items[0].buyerConversationId;
    expect(parse('51')).toBe('51');
    expect(parse('51', '51')).toBe('51');
    expect(parse('51', '52')).toBeNull();
    for (const value of ['0', '01', 'entry-a', 51, null]) expect(parse(value)).toBeNull();
  });
  it('übernimmt gespeicherte Artikeldetails und weist beschädigte Daten zurück', () => {
    const listingContent = { ...emptyVintedListingContent(), categoryId: 2738, sizeLabel: '40' };
    const page = (content: unknown) =>
      parseMarketplacePage(
        { items: [entry({ listingContent: content })], total: 1, nextCursor: null },
        scope,
      );
    expect(page(listingContent).items[0].listingContent).toEqual(listingContent);
    expect(page(null).items[0].listingContent).toBeUndefined();
    expect(() => page({ ...listingContent, categoryId: '2738' })).toThrow();
  });
  it('übernimmt das gerundete Anbieter-Alter getrennt vom Veröffentlichungsdatum', () => {
    const publicationAge = { value: 2, unit: 'day', observedAt: '2026-10-15T10:00:00Z' };
    const result = parseMarketplacePage(
      {
        items: [entry({ publicationAge, publicationState: 'active' })],
        total: 1,
        nextCursor: null,
      },
      scope,
    ).items[0];
    expect(result.publishedAt).toBeNull();
    expect(result.publicationAge).toEqual(publicationAge);
  });
  it('trennt die explizite Veröffentlichungszeit von Änderungs- und Abrufzeiten', () => {
    for (const updatedAt of ['2026-10-14T10:00:00Z', '2026-10-15T10:00:00Z']) {
      const values = [
        entry({ occurredAt: '2026-10-01T10:00:00Z', publicationState: 'active', updatedAt }),
        entry({ updatedAt }),
      ];
      const result = values.map(
        (value) =>
          parseMarketplacePage({ items: [value], total: 1, nextCursor: null }, scope).items[0],
      );
      expect(result.map((value) => value.publishedAt)).toEqual(['2026-10-01T10:00:00Z', null]);
      expect(result[1].occurredAt).toBe(updatedAt);
    }
  });
  it.each(['draft', 'hidden', 'processing', 'unknown', 'ended', 'not-a-state', undefined])(
    'zeigt bei Status %s keine alten Veröffentlichungsdaten als Online-Alter',
    (publicationState) => {
      const result = parseMarketplacePage(
        {
          items: [
            entry({
              publicationState,
              createdAt: '2026-10-01T10:00:00Z',
              occurredAt: '2026-10-15T10:00:00Z',
              publicationAge: { value: 7, unit: 'day', observedAt: '2026-10-22T10:00:00Z' },
              isClosed: false,
              isReserved: false,
              status: 'Sehr gut',
            }),
          ],
          total: 1,
          nextCursor: null,
        },
        scope,
      ).items[0];
      expect(result.createdAt).toBe('2026-10-01T10:00:00Z');
      expect(result.publicationState).toBe(
        publicationState === undefined || publicationState === 'not-a-state'
          ? 'unknown'
          : publicationState,
      );
      expect(result.publishedAt).toBeNull();
      if (result.publicationState === 'unknown') {
        expect(result.publicationAge).toEqual({
          value: 7,
          unit: 'day',
          observedAt: '2026-10-22T10:00:00Z',
        });
      } else expect(result.publicationAge).toBeNull();
      expect(result.status).toBe('Sehr gut');
    },
  );
  it.each([
    ['a'.repeat(32), 'a'.repeat(32)],
    ['invalid', null],
    [undefined, null],
  ])('validiert die Gesprächsversion (%s)', (readVersion, expected) => {
    const result = parseMarketplacePage(
      { items: [entry({ readVersion })], total: 1, nextCursor: null },
      scope,
    );
    expect(result.items[0].readVersion).toBe(expected);
  });
  it.each([
    ['outbound', true, true],
    ['outbound', false, false],
    ['outbound', undefined, false],
    ['outbound', 'true', false],
    ['inbound', true, false],
    ['unknown', true, false],
  ])(
    'übernimmt die Automatikherkunft nur als bestätigtes Boolean für eigene Nachrichten (%s, %s)',
    (direction, isAutomated, expected) => {
      const result = parseMarketplacePage(
        { items: [entry({ direction, isAutomated })], total: 1, nextCursor: null },
        scope,
      );
      expect(result.items[0].isAutomated).toBe(expected);
    },
  );
  it('trennt Artikelbilder und Partnerbild und normalisiert optionale Gesprächsdaten', () => {
    const conversation = parseMarketplacePage(
      {
        items: [
          entry({
            imageUrl: 'https://images.vinted.net/avatar.jpg',
            itemImageUrl: 'https://images.vinted.net/boots.jpg',
            itemId: '123',
            itemTitle: 'Chelsea Boots',
            itemPrice: 58,
            itemCurrency: 'EUR',
            partnerId: '456',
            lastActiveAt: '2026-10-05T10:00:00Z',
            partnerFeedbackCount: 126,
            partnerFeedbackReputation: 0.96,
            detailCheckedAt: '2026-10-06T10:00:00Z',
            transactionStatus: 'completed',
          }),
        ],
        total: 1,
        nextCursor: null,
      },
      scope,
    ).items[0];
    expect(conversation).toMatchObject({
      imageUrl: 'https://images.vinted.net/avatar.jpg',
      itemImageUrl: 'https://images.vinted.net/boots.jpg',
      itemPrice: 58,
      itemTitle: 'Chelsea Boots',
      lastActiveAt: '2026-10-05T10:00:00Z',
      partnerFeedbackCount: 126,
      partnerFeedbackReputation: 0.96,
      detailCheckedAt: '2026-10-06T10:00:00Z',
      transactionStatus: 'completed',
    });
  });
  it('lässt ungültige Artikeldaten und letzte Aktivität leer', () => {
    const conversation = parseMarketplacePage(
      {
        items: [
          entry({
            itemImageUrl: 'javascript:alert(1)',
            itemPrice: -10,
            itemCurrency: '???',
            lastActiveAt: 'irgendwann',
            partnerFeedbackCount: -1,
            partnerFeedbackReputation: -1,
          }),
        ],
        total: 1,
        nextCursor: null,
      },
      scope,
    ).items[0];
    expect(conversation).toMatchObject({
      itemImageUrl: null,
      itemPrice: null,
      itemCurrency: null,
      lastActiveAt: null,
      partnerFeedbackCount: null,
      partnerFeedbackReputation: null,
    });
  });
  it('übernimmt ausschließlich echte Konten des angefragten Workspaces', () => {
    const data = { canManage: true, connections: createMarketplaceFixtures().connections };
    const result = parseMarketplaceConnections(data, scope.workspaceId);
    expect(result.connections).toEqual(data.connections);
    expect(result.connections[0]).not.toBe(data.connections[0]);
    expect(result.canManage).toBe(true);
  });
  it('erfindet bei einer leeren Kontoliste keine Testkonten', () => {
    expect(
      parseMarketplaceConnections({ canManage: true, connections: [] }, scope.workspaceId)
        .connections,
    ).toEqual([]);
  });
  it('weist ein Konto aus einem fremden Workspace zurück', () => {
    const connections = createMarketplaceFixtures().connections;
    connections[1] = { ...connections[1], workspaceId: 'foreign' };
    expect(() =>
      parseMarketplaceConnections({ canManage: true, connections }, scope.workspaceId),
    ).toThrow();
  });
  it('weist doppelte Konto-IDs und unbekannte Verbindungszustände zurück', () => {
    const connection = createMarketplaceFixtures().connections[0];
    expect(() =>
      parseMarketplaceConnections(
        { canManage: true, connections: [connection, connection] },
        scope.workspaceId,
      ),
    ).toThrow();
    expect(() =>
      parseMarketplaceConnections(
        { canManage: true, connections: [{ ...connection, status: 'pretend_connected' }] },
        scope.workspaceId,
      ),
    ).toThrow();
  });
  it('akzeptiert keinen erfundenen Berechtigungswert', () => {
    expect(() =>
      parseMarketplaceConnections({ canManage: 'true', connections: [] }, scope.workspaceId),
    ).toThrow();
  });
  it('liest einen kontogebundenen leeren Snapshot ohne Kennzahlen zu erfinden', () => {
    expect(parseMarketplaceSnapshot(snapshot(), scope)).toEqual(snapshot());
  });
  it('prüft den Kontobezug auch in verschachtelten Datensätzen', () => {
    const data = snapshot();
    expect(() =>
      parseMarketplaceSnapshot(
        {
          ...data,
          publications: {
            ...emptyPage(),
            total: 1,
            items: [entry({ connectionId: 'fixture-account-b' })],
          },
        },
        scope,
      ),
    ).toThrow();
    expect(() =>
      parseMarketplaceSnapshot(
        { ...data, profile: { ...scope, connectionId: 'fixture-account-b' } },
        scope,
      ),
    ).toThrow();
  });
  it('unterscheidet fehlende Kennzahlen ausdrücklich von gemessenen Nullen', () => {
    const result = parseMarketplacePage(
      {
        items: [
          entry(),
          entry({
            id: 'entry-b',
            metrics: { views: 0, favorites: 0, observedAt: '2026-09-26T00:00:00Z' },
          }),
        ],
        total: 2,
        nextCursor: null,
      },
      scope,
    );
    expect(result.items[0].metrics).toEqual({ views: null, favorites: null, observedAt: null });
    expect(result.items[1].metrics.views).toBe(0);
    expect(result.items[1].metrics.favorites).toBe(0);
  });
  it('erhält serverseitige Gesamtzahl und Cursor statt aus 50 Zeilen zu zählen', () => {
    const result = parseMarketplacePage(
      { items: [entry()], total: 61, nextCursor: 'entry-a' },
      scope,
    );
    expect(result.total).toBe(61);
    expect(result.nextCursor).toBe('entry-a');
  });
  it('weist beschädigte Pagination zurück', () => {
    for (const data of [
      { items: [], total: -1, nextCursor: null },
      { items: [entry()], total: 0, nextCursor: null },
      { items: [], total: 3, nextCursor: 10 },
    ]) {
      expect(() => parseMarketplacePage(data, scope)).toThrow();
    }
  });
  it('zeigt weder unsichere Bildadressen noch ungültige Zahlen oder Zeitstempel', () => {
    const result = parseMarketplacePage(
      {
        items: [
          entry({
            imageUrl: 'javascript:alert(1)',
            price: -1,
            occurredAt: 'invalid',
            metrics: { views: -8 },
          }),
        ],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    expect(result.items[0]).toMatchObject({ imageUrl: null, price: null, occurredAt: null });
    expect(result.items[0].metrics.views).toBeNull();
  });
  it('erhält Nachrichtentext und prüft die Gesprächszuordnung', () => {
    const message = entry({
      conversationId: 'conversation-a',
      text: '  Hallo\nWelt  ',
      direction: 'outbound',
    });
    expect(
      parseMarketplacePage(
        { items: [message], total: 1, nextCursor: null },
        scope,
        'conversation-a',
      ).items[0].text,
    ).toBe('  Hallo\nWelt  ');
    expect(() =>
      parseMarketplacePage(
        { items: [message], total: 1, nextCursor: null },
        scope,
        'conversation-b',
      ),
    ).toThrow();
  });
  it('übernimmt Profil-Feedbacks mit Kennzeichnung für automatische Bewertungen', () => {
    const data = {
      ...snapshot(),
      profile: {
        ...scope,
        displayName: 'Test Shop',
        feedbackCount: 2,
        feedbackReputation: 5,
        feedbacks: [
          {
            id: 'fb-1',
            authorName: 'marie',
            authorImageUrl: 'https://example.com/pic.jpg',
            rating: 5,
            text: 'Super Ware!',
            occurredAt: '2026-09-20T10:00:00Z',
            isAutomatic: false,
            itemTitle: 'Jeans',
          },
          {
            id: 'fb-2',
            authorName: 'Vinted',
            rating: 5,
            text: 'Automatische Bewertung: Die Transaktion wurde erfolgreich abgeschlossen.',
            isAutomatic: true,
          },
        ],
      },
    };
    const result = parseMarketplaceSnapshot(data, scope);
    expect(result.profile?.feedbacks).toHaveLength(2);
    expect(result.profile?.feedbacks?.[0].isAutomatic).toBe(false);
    expect(result.profile?.feedbacks?.[1].isAutomatic).toBe(true);
    expect(result.profile?.feedbacks?.[0].authorName).toBe('marie');
  });

  it('erfindet für fehlende oder beschädigte Bewertungen weder Sterne noch Herkunft oder Autor', () => {
    for (const rating of [undefined, null, -1, 6, 4.5, Number.NaN, Infinity, '5']) {
      const result = parseMarketplaceSnapshot(
        {
          ...snapshot(),
          profile: { ...scope, feedbacks: [{ id: 'unknown-feedback', rating }] },
        },
        scope,
      );
      expect(result.profile?.feedbacks?.[0]).toMatchObject({
        rating: null,
        isAutomatic: null,
        authorName: null,
      });
    }
  });

  it('übernimmt nur ganzzahlige Sterne von null bis fünf und ausdrückliche Herkunftsangaben', () => {
    for (const rating of [0, 1, 5]) {
      for (const isAutomatic of [false, true]) {
        const result = parseMarketplaceSnapshot(
          {
            ...snapshot(),
            profile: { ...scope, feedbacks: [{ id: 'known-feedback', rating, isAutomatic }] },
          },
          scope,
        );
        expect(result.profile?.feedbacks?.[0]).toMatchObject({ rating, isAutomatic });
      }
    }
    for (const isAutomatic of [null, undefined, 'true', 1]) {
      const result = parseMarketplaceSnapshot(
        {
          ...snapshot(),
          profile: { ...scope, feedbacks: [{ id: 'unknown-origin', isAutomatic }] },
        },
        scope,
      );
      expect(result.profile?.feedbacks?.[0].isAutomatic).toBeNull();
    }
  });

  it('übernimmt den Vinted-Sperrstatus der Verbindung und prüft ungültige Werte', () => {
    const base = createMarketplaceFixtures().connections[0];
    const banned = parseMarketplaceConnections(
      {
        canManage: true,
        connections: [
          {
            ...base,
            accountBanned: true,
            accountBannedAt: '2026-12-06T13:00:00.000Z',
            accountBanUntil: null,
          },
        ],
      },
      base.workspaceId,
    ).connections[0];
    expect(banned.accountBanned).toBe(true);
    expect(banned.accountBannedAt).toBe('2026-12-06T13:00:00.000Z');
    expect(banned.accountBanUntil).toBeNull();

    const {
      accountBanned: _banned,
      accountBannedAt: _bannedAt,
      accountBanUntil: _banUntil,
      ...legacyPayload
    } = base;
    const legacy = parseMarketplaceConnections(
      { canManage: true, connections: [legacyPayload] },
      base.workspaceId,
    ).connections[0];
    expect(legacy.accountBanned).toBe(false);
    expect(legacy.accountBannedAt).toBeNull();

    expect(() =>
      parseMarketplaceConnections(
        { canManage: true, connections: [{ ...base, accountBanned: 'yes' }] },
        base.workspaceId,
      ),
    ).toThrow();
  });
});
