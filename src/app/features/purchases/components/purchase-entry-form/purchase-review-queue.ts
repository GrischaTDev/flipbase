import { Injector, type WritableSignal } from '@angular/core';
import {
  CreatePurchasePayload,
  CreatePurchaseResult,
} from '../../../../core/services/purchase.service';
import { PurchaseLineDraft } from '../purchase-line-editor/purchase-line-editor.component';
import { PurchaseCostDraft } from '../purchase-cost-editor/purchase-cost-adjustments';
import type { PendingPurchaseDocument } from '../../../../core/models/purchase-document.models';
import { OfflinePurchaseTransferService } from '../../services/offline-purchase-transfer.service';
import { PurchaseBufferService } from '../../services/purchase-buffer.service';
import { OfflinePurchaseDraftStore } from '../../services/offline-purchase-draft.store';
import {
  OfflinePurchaseDraft,
  OfflinePurchaseReview,
} from '../../models/offline-purchase-draft.models';
import { validateOfflineContent } from '../../utils/offline-purchase-validation';
import type { PurchaseDraftForm } from './purchase-draft-form';

/** Verzögerte Gerätesicherung und explizites Speichern schreiben nacheinander. */
export class PurchaseReviewQueue {
  constructor(
    private readonly injector: Injector,
    private readonly offlineDraft: WritableSignal<OfflinePurchaseDraft | null>,
    private readonly offlineSaving: WritableSignal<boolean>,
  ) {}
  private reviewTimer: ReturnType<typeof setTimeout> | null = null;
  private reviewQueue: Promise<void> = Promise.resolve();
  private bufferDraftPromise: Promise<OfflinePurchaseDraft> | null = null;

  cancelTimer(): void {
    if (this.reviewTimer) {
      clearTimeout(this.reviewTimer);
      this.reviewTimer = null;
    }
  }

  schedule(save: () => Promise<void>, failure: (message: string) => void): void {
    if (this.reviewTimer) clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(
      () =>
        void save().catch((reason: unknown) =>
          failure(
            reason instanceof Error
              ? reason.message
              : 'Die Onlineergänzungen konnten nicht lokal gesichert werden.',
          ),
        ),
      500,
    );
  }
  async persist(
    enabled: boolean,
    purchaseDate: string,
    assignRequestId: (id: string) => void,
    snapshot: () => {
      form: ReturnType<PurchaseDraftForm['form']['getRawValue']>;
      lines: readonly PurchaseLineDraft[];
      costs: readonly PurchaseCostDraft[];
      documents: readonly PendingPurchaseDocument[];
    },
  ): Promise<void> {
    this.cancelTimer();
    let initial = this.offlineDraft();
    if (!initial && enabled) {
      this.bufferDraftPromise ??= this.injector.get(PurchaseBufferService).create(purchaseDate);
      try {
        initial = await this.bufferDraftPromise;
        this.offlineDraft.set(initial);
        assignRequestId(initial.requestId);
      } catch (reason) {
        this.bufferDraftPromise = null;
        throw reason;
      }
    }
    if (!initial) return;
    const { form, lines, costs, documents } = snapshot();
    const review: OfflinePurchaseReview = {
      form,
      lines,
      costs,
      documents,
      content: {
        ...initial.content,
        purchaseDate: form.purchase_date,
        lines: lines.map((line) => ({
          lineId: line.draftId ?? crypto.randomUUID(),
          title: line.titleSnapshot,
          ean: line.ean ?? null,
          condition: line.condition,
          quantity: line.orderedQuantity,
          unitPriceCents: line.unitPurchasePrice === null ? null : line.unitPurchasePrice * 100,
        })),
      },
    };
    try {
      review.content.lines = review.content.lines.map((line) => ({
        ...line,
        unitPriceCents:
          line.unitPriceCents === null ? null : this.offlinePriceCents(line.unitPriceCents / 100),
      }));
      validateOfflineContent(review.content);
    } catch {
      review.content = initial.content;
    }
    const saving = this.reviewQueue.then(async () => {
      const draft = this.offlineDraft();
      if (!draft || draft.draftId !== initial.draftId)
        throw new Error('Der lokale Entwurf hat sich geändert.');
      this.offlineSaving.set(true);
      try {
        if (draft.review && JSON.stringify(draft.review) === JSON.stringify(review)) return;
        this.offlineDraft.set(
          await this.injector.get(OfflinePurchaseTransferService).saveReview(draft, review),
        );
      } finally {
        this.offlineSaving.set(false);
      }
    });
    this.reviewQueue = saving.catch(() => undefined);
    return saving;
  }

  private offlinePriceCents(price: number): number {
    const scaled = price * 100;
    if (Math.abs(scaled - Math.round(scaled)) > Number.EPSILON * Math.max(1, Math.abs(scaled)) * 8)
      throw new Error('Gib Preise mit höchstens zwei Nachkommastellen an.');
    return Math.round(scaled);
  }

  async transfer(
    payload: CreatePurchasePayload,
    pendingDocuments: WritableSignal<readonly PendingPurchaseDocument[]>,
  ): Promise<CreatePurchaseResult> {
    const draft = this.offlineDraft();
    if (!draft) throw new Error('Der lokale Entwurf konnte nicht gesichert werden.');
    await this.injector.get(OfflinePurchaseTransferService).queue(draft, payload);
    if (navigator.onLine === false)
      throw new Error(
        'Die Verbindung ist unterbrochen. Deine Eingaben bleiben erhalten; das Speichern wird bei erreichbarer Verbindung fortgesetzt.',
      );
    const result = await this.injector.get(OfflinePurchaseTransferService).transfer(draft, payload);
    if (result.data) {
      const attempt = await this.injector
        .get(OfflinePurchaseTransferService)
        .getAttempt(draft.draftId);
      pendingDocuments.update((documents) =>
        documents.filter((document) => !attempt?.uploadedDocumentIds?.includes(document.id)),
      );
    }
    return result;
  }

  async discard(): Promise<void> {
    const draft = this.offlineDraft();
    if (!draft) return;
    const transfer = this.injector.get(OfflinePurchaseTransferService);
    const attempt = await transfer.getAttempt(draft.draftId);
    if (attempt && attempt.state !== 'rejected') return;
    await this.injector.get(OfflinePurchaseDraftStore).remove(draft.draftId);
  }

  async clearConfirmed(
    purchaseId?: string,
    uploadedDocumentIds?: readonly string[],
  ): Promise<boolean> {
    const draft = this.offlineDraft();
    if (!draft) return false;
    if (this.reviewTimer) clearTimeout(this.reviewTimer);
    await this.reviewQueue;
    try {
      if (purchaseId)
        await this.injector
          .get(OfflinePurchaseDraftStore)
          .attachOnlinePurchase(draft, purchaseId, uploadedDocumentIds);
      await this.injector.get(PurchaseBufferService).removeConfirmed(draft);
      this.offlineDraft.set(null);
      return true;
    } catch {
      // Ein ungeklärter oder inzwischen geänderter Versuch bleibt für die sichere Wiederaufnahme erhalten.
      return false;
    }
  }
}
