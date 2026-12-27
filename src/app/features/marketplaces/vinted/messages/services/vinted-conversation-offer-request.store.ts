import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import type {
  ConversationOfferScope,
  ConversationOfferTarget,
} from '../models/vinted-conversation-offer';
import type { VintedAction } from '../../actions/models/vinted-action-overview';
import type { NegotiationReceipt, NegotiationState } from '../models/vinted-negotiation';

interface OfferRequest {
  readonly id: string;
  readonly target: ConversationOfferTarget;
  readonly priceCents: number;
  readonly inFlight: boolean;
  readonly uncertain: boolean;
  readonly receipt: NegotiationReceipt | null;
}

const pendingStates = new Set<NegotiationState>([
  'queued',
  'claimed',
  'sending',
  'outcome_unknown',
]);

/** Hält unbestätigte Anfragen auch beim Wechsel oder erneuten Öffnen des Chats zusammen. */
@Injectable({ providedIn: 'root' })
export class VintedConversationOfferRequestStore {
  private readonly auth = inject(AuthService);
  private readonly requests = signal<ReadonlyMap<string, OfferRequest>>(new Map());

  key(scope: ConversationOfferScope): string {
    return JSON.stringify([
      this.auth.currentUser()?.id,
      scope.workspaceId,
      scope.connectionId,
      scope.conversationId,
    ]);
  }

  get(key: string): OfferRequest | null {
    return this.requests().get(key) ?? null;
  }

  pending(key: string): boolean {
    const request = this.get(key);
    return (
      !!request &&
      (request.inFlight || !!(request.receipt && pendingStates.has(request.receipt.state)))
    );
  }

  begin(key: string, target: ConversationOfferTarget, priceCents: number): OfferRequest | null {
    const previous = this.get(key);
    if (this.pending(key)) return null;
    if (
      previous?.uncertain &&
      (previous.target.itemId !== target.itemId ||
        previous.target.originalPriceCents !== target.originalPriceCents ||
        previous.priceCents !== priceCents)
    )
      return null;
    const request: OfferRequest = {
      id: previous?.uncertain ? previous.id : crypto.randomUUID(),
      target,
      priceCents,
      inFlight: true,
      uncertain: true,
      receipt: null,
    };
    this.requests.update((requests) => new Map(requests).set(key, request));
    return request;
  }

  confirm(key: string, id: string, receipt: NegotiationReceipt): void {
    const request = this.get(key);
    if (request?.id !== id) return;
    this.requests.update((requests) =>
      new Map(requests).set(key, { ...request, inFlight: false, uncertain: false, receipt }),
    );
  }

  fail(key: string, id: string, definitive: boolean): void {
    const request = this.get(key);
    if (request?.id !== id) return;
    this.requests.update((requests) =>
      new Map(requests).set(key, { ...request, inFlight: false, uncertain: !definitive }),
    );
  }

  /** Ein frischer Gesprächsstand kann den Blocker lösen, ohne einen Versandstatus zu erfinden. */
  releaseConfirmed(key: string, id: string, receiptId: string): void {
    const request = this.get(key);
    if (
      request?.id !== id ||
      request.inFlight ||
      request.uncertain ||
      request.receipt?.id !== receiptId
    )
      return;
    this.requests.update((requests) => {
      const remaining = new Map(requests);
      remaining.delete(key);
      return remaining;
    });
  }

  reconcile(key: string, actions: readonly VintedAction[]): void {
    const request = this.get(key);
    if (!request?.receipt) return;
    const action = actions.find(
      (candidate) =>
        candidate.source === 'negotiation' &&
        candidate.kind === 'send_offer' &&
        candidate.sourceId === request.receipt?.id &&
        candidate.conversationId === request.target.conversationId,
    );
    if (!action) return;
    const state: NegotiationState =
      action.state === 'running' ? 'sending' : action.state === 'succeeded' ? 'sent' : action.state;
    if (state !== request.receipt.state)
      this.confirm(key, request.id, { id: request.receipt.id, state });
  }
}
