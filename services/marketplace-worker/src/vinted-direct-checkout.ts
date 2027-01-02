import {
  VintedCheckoutError,
  type CheckoutState,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { buyerListingFromHtml, matchesBuyerAccount } from './vinted-buyer-read.ts';
import {
  checkoutBuildBody,
  checkoutBuildUrl,
  checkoutDraftFromResponse,
  type CheckoutDraft,
  type CheckoutPreparation,
} from './vinted-checkout-draft.ts';
import type { VintedDirectResponse } from './vinted-direct-allowed-addresses.ts';
import { identifierOrNull as id, recordOrNull as record } from './vinted-response-values.ts';

export const inquiryUrl = 'https://api.vinted.de/messaging/main/inquiries';
export interface CheckoutPayload {
  token: string;
  body: { item_ids: [string]; receiver_id: string } | ReturnType<typeof checkoutBuildBody>;
}
export type PreparationStep = 'verify' | 'inquiry' | 'build';
export type PreparationResult =
  | { kind: 'ready' | 'browser' | 'blocked' | 'limited' | VintedCheckoutError['code'] }
  | { kind: 'draft'; draft: CheckoutDraft; review: CheckoutState | null };

function json(response: VintedDirectResponse) {
  if (
    response.failure ||
    response.isChallenge ||
    !response.isJson ||
    response.status < 200 ||
    response.status >= 300
  )
    return null;
  try {
    return record(JSON.parse(response.body));
  } catch {
    return null;
  }
}

// Jede Freigabe gilt für genau einen Schritt. Der Aufrufer kann weder URL noch Transaktion vorgeben.
export function checkoutPreparation(
  target: CheckoutPreparation,
  send: (path: string, payload?: CheckoutPayload) => Promise<VintedDirectResponse>,
  pageCsrfToken: (html: string) => string | null,
) {
  const { accountId, command } = target;
  let next: PreparationStep | null = 'verify';
  let token: string | null = null;
  let transactionId: string | null = null;
  return async (step: PreparationStep): Promise<PreparationResult> => {
    if (!next || step !== next) throw new Error('Ungültiger Kassenschritt');
    next = null;
    try {
      if (step === 'verify') {
        const [profile, article] = await Promise.all([
          send('/api/v2/users/current'),
          send('/items/' + command.itemId),
        ]);
        if (profile.status === 429 || article.status === 429) return { kind: 'limited' };
        if ([profile, article].some((r) => r.isChallenge || r.status === 403))
          return { kind: 'blocked' };
        const current = json(profile);
        if (!current) return { kind: 'browser' };
        if (!matchesBuyerAccount(current, accountId)) return { kind: 'checkout_account' };
        if (article.status === 404 || article.status === 410) return { kind: 'checkout_item' };
        if (article.status !== 200 || !article.isHtml || article.failure)
          return { kind: 'browser' };
        const listing = buyerListingFromHtml(article.body, command.itemId);
        if (
          listing.sellerId !== command.sellerId ||
          listing.priceCents !== command.priceCents ||
          listing.currency !== 'EUR' ||
          listing.canBuy === false
        )
          return { kind: 'checkout_item' };
        token = pageCsrfToken(article.body);
        if (!token || listing.canBuy !== true) return { kind: 'browser' };
        next = 'inquiry';
        return { kind: 'ready' };
      }
      if (!token) return { kind: 'checkout_navigation' };
      if (step === 'inquiry') {
        const response = await send(inquiryUrl, {
          token,
          body: { item_ids: [command.itemId], receiver_id: command.sellerId },
        });
        if (response.status === 429) return { kind: 'limited' };
        if (response.status === 403 || response.status === 401) return { kind: 'blocked' };
        transactionId = id(json(response)?.['transaction_id']);
        if (!transactionId) return { kind: 'checkout_navigation' };
        next = 'build';
        return { kind: 'ready' };
      }
      if (!transactionId) return { kind: 'checkout_navigation' };
      const response = await send(checkoutBuildUrl, {
        token,
        body: checkoutBuildBody(transactionId),
      });
      if (response.status === 429) return { kind: 'limited' };
      if (response.status === 403 || response.status === 401)
        return { kind: 'draft', draft: { transactionId, purchaseId: null }, review: null };
      const payload = json(response);
      if (!payload) return { kind: 'checkout_navigation' };
      return { kind: 'draft', ...checkoutDraftFromResponse(payload, transactionId, target) };
    } catch (error) {
      if (error instanceof VintedCheckoutError) return { kind: error.code };
      return { kind: step === 'verify' ? 'browser' : 'checkout_navigation' };
    }
  };
}
