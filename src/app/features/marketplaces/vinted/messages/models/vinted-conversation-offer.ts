import type { AccountScope } from '../../../shared/models/marketplace.models';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';

export interface ConversationOfferScope extends AccountScope {
  readonly conversationId: string;
}

/** Gespeicherter Artikelstand für eine neue Verkäuferofferte im bestehenden Chat. */
export interface ConversationOfferContext extends ConversationOfferScope {
  readonly available: boolean;
  readonly canSend: boolean;
  readonly pending: boolean;
  readonly itemId: string | null;
  readonly originalPriceCents: number | null;
  readonly currency: 'EUR' | null;
}

export interface ConversationOfferTarget extends ConversationOfferScope {
  readonly itemId: string;
  readonly originalPriceCents: number;
}

export function parseConversationOfferContext(
  value: unknown,
  scope: ConversationOfferScope,
): ConversationOfferContext {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MarketplaceResponseError();
  const context = value as Record<string, unknown>;
  const itemId = context['itemId'];
  const originalPriceCents = context['originalPriceCents'];
  const currency = context['currency'];
  const available = context['available'];
  const canSend = context['canSend'];
  const pending = context['pending'];
  if (
    context['ok'] !== true ||
    context['workspaceId'] !== scope.workspaceId ||
    context['connectionId'] !== scope.connectionId ||
    context['conversationId'] !== scope.conversationId ||
    typeof available !== 'boolean' ||
    typeof canSend !== 'boolean' ||
    typeof pending !== 'boolean' ||
    (itemId !== null && (typeof itemId !== 'string' || !/^[1-9][0-9]{0,31}$/u.test(itemId))) ||
    (originalPriceCents !== null &&
      (typeof originalPriceCents !== 'number' ||
        !Number.isSafeInteger(originalPriceCents) ||
        originalPriceCents <= 0)) ||
    (currency !== null && currency !== 'EUR') ||
    (available &&
      (itemId === null ||
        originalPriceCents === null ||
        originalPriceCents < 2 ||
        currency !== 'EUR'))
  )
    throw new MarketplaceResponseError();
  return { ...scope, available, canSend, pending, itemId, originalPriceCents, currency };
}
