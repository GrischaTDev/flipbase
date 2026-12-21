import { describe, expect, it } from 'vitest';
import {
  favoriteOfferPriceAfterDiscount,
  isFavoriteChatOfferPending,
  parseFavoriteChatDraft,
  validateFavoriteOfferPrice,
} from './vinted-favorite-chat-draft';

const scope = {
  workspaceId: 'workspace-a',
  connectionId: 'account-a',
  notificationId: 'a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
};
const draft = {
  ...scope,
  accountName: 'Konto A',
  itemId: '456',
  actorId: '789',
  favoritedAt: '2026-12-09T10:00:00Z',
  entryId: 'c43bc2e8-f2d5-4f2d-97d7-e0c82166d3a8',
  title: 'Boots',
  imageUrl: 'https://images.example.test/boots.jpg',
  price: 20,
  currency: 'EUR',
  available: true,
  canSend: true,
  canStart: true,
  conversationId: null,
  request: null,
};

describe('Favoriten-Chat-Entwurf', () => {
  it('liest Artikel, Preis in Cent, Nutzerdaten und Startfreigabe', () => {
    const result = parseFavoriteChatDraft(
      {
        ...draft,
        actorName: 'anna_vintage',
        actorAvatarUrl: 'https://images.example.test/anna.jpg',
        actorLastActiveAt: '2026-12-09T09:50:00Z',
        actorFeedbackCount: 12,
        actorFeedbackReputation: 0.98,
      },
      scope,
    );
    expect(result.priceCents).toBe(2000);
    expect(result.canStart).toBe(true);
    expect(result.request).toBeNull();
    expect(result.actorName).toBe('anna_vintage');
    expect(result.actorAvatarUrl).toBe('https://images.example.test/anna.jpg');
    expect(result.actorLastActiveAt).toBe('2026-12-09T09:50:00Z');
    expect(result.actorFeedbackCount).toBe(12);
    expect(result.actorFeedbackReputation).toBe(0.98);
  });
  it('lehnt Antworten eines anderen Kontos oder Favoriten ab', () => {
    expect(() => parseFavoriteChatDraft({ ...draft, connectionId: 'account-b' }, scope)).toThrow();
    expect(() => parseFavoriteChatDraft({ ...draft, actorId: '73&other=1' }, scope)).toThrow();
  });
  it('verwirft unsichere Bildadressen', () => {
    expect(
      parseFavoriteChatDraft({ ...draft, imageUrl: 'javascript:alert(1)' }, scope).imageUrl,
    ).toBeNull();
  });
  it('erlaubt Angebote ab dem halben Preis und unter dem vollen Preis', () => {
    expect(validateFavoriteOfferPrice(10, 2000)).toBe(1000);
    expect(validateFavoriteOfferPrice(9.99, 2000)).toBeNull();
    expect(validateFavoriteOfferPrice(20, 2000)).toBeNull();
    expect(validateFavoriteOfferPrice(15.005, 2000)).toBeNull();
    expect(validateFavoriteOfferPrice(10, 1999)).toBe(1000);
  });
  it('rundet Schnellnachlässe auf volle Cent ab', () => {
    expect(favoriteOfferPriceAfterDiscount(2000, 10)).toBe(1800);
    expect(favoriteOfferPriceAfterDiscount(1999, 15)).toBe(1699);
  });
  it('zeigt das Angebot als laufend, bis Vinted es bestätigt', () => {
    const request = parseFavoriteChatDraft(
      {
        ...draft,
        canStart: false,
        request: {
          origin: 'manual',
          state: 'sent',
          offerState: 'pending',
          text: 'Hallo',
          offerPriceCents: 1500,
          originalPriceCents: 2000,
          errorCode: null,
          offerErrorCode: null,
          updatedAt: '2026-12-09T10:01:00Z',
        },
      },
      scope,
    ).request!;
    expect(isFavoriteChatOfferPending(request)).toBe(true);
    expect(isFavoriteChatOfferPending({ ...request, offerState: 'sent' })).toBe(false);
    expect(isFavoriteChatOfferPending({ ...request, offerPriceCents: null })).toBe(false);
  });
});
