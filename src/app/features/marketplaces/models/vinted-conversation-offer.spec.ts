import { describe, expect, it } from 'vitest';
import { parseConversationOfferContext } from './vinted-conversation-offer';

const scope = { workspaceId: 'workspace', connectionId: 'account', conversationId: 'chat' };
const context = {
  ok: true,
  ...scope,
  available: true,
  canSend: true,
  pending: false,
  itemId: '123',
  originalPriceCents: 5000,
  currency: 'EUR',
};

describe('Gespeicherter Angebotskontext eines Chats', () => {
  it('übernimmt Verfügbarkeit unabhängig von einer Nachricht oder einem bisherigen Angebot', () => {
    expect(parseConversationOfferContext(context, scope)).toEqual({
      ...scope,
      available: true,
      canSend: true,
      pending: false,
      itemId: '123',
      originalPriceCents: 5000,
      currency: 'EUR',
    });
    expect(
      parseConversationOfferContext({ ...context, available: false, canSend: false }, scope)
        .available,
    ).toBe(false);
  });

  it('akzeptiert einen vollständig nicht verfügbaren Artikel', () => {
    expect(
      parseConversationOfferContext(
        {
          ...context,
          available: false,
          canSend: false,
          itemId: null,
          originalPriceCents: null,
          currency: null,
        },
        scope,
      ).available,
    ).toBe(false);
  });

  it.each([
    { workspaceId: 'foreign' },
    { connectionId: 'foreign' },
    { conversationId: 'foreign' },
    { ok: false },
    { available: 'true' },
    { canSend: undefined },
    { pending: 0 },
    { itemId: null },
    { itemId: '123/456' },
    { originalPriceCents: 1 },
    { originalPriceCents: 50.1 },
    { originalPriceCents: Number.POSITIVE_INFINITY },
    { currency: 'USD' },
    { currency: null },
  ])('weist fremde oder unvollständige Freigaben ab: %j', (override) => {
    expect(() => parseConversationOfferContext({ ...context, ...override }, scope)).toThrow();
  });
});
