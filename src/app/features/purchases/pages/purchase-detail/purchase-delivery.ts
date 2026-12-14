import { computed, inject, signal, type WritableSignal } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { MediaService } from '../../../../core/services/media.service';
import { InboundTrackingService } from '../../services/inbound-tracking.service';
import { CroppedImageResult } from '../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import { LoggerService } from '../../../../core/services/logger.service';
import {
  InboundTrackingStatus,
  ItemCondition,
  TrackingCarrier,
} from '../../../../core/models/flipbase.models';
import { SelectOption } from '../../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { StockService } from '../../../../core/services/stock.service';
import { PurchaseLine } from '../../../../core/models/flipbase.models';

/** Sendungsverfolgung und Wareneingang eines geöffneten Einkaufs. */
export class PurchaseDelivery {
  readonly purchaseService = inject(PurchaseService);
  readonly stockService = inject(StockService);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  /** Haengt am Dienst und wird deshalb berechnet. */
  readonly carrierOptions = computed<SelectOption<TrackingCarrier | null>[]>(() => [
    { value: null, label: 'Auto-Erkennung' },
    ...this.trackingService.carrierOptions.map((c) => ({
      value: c.value as TrackingCarrier,
      label: c.label,
    })),
  ]);

  readonly trackingNumberControl = new FormControl('', { nonNullable: true });
  private readonly logger = inject(LoggerService, { optional: true }) ?? new LoggerService();
  private readonly mediaService = inject(MediaService);
  readonly trackingService = inject(InboundTrackingService);
  /** Fortschrittsstufen der Sendungsverfolgung – typisiert, damit der Zugriff auf statusConfig im Template typsicher bleibt. */
  readonly trackingSteps: readonly InboundTrackingStatus[] = [
    'pending',
    'in_transit',
    'out_for_delivery',
    'delivered',
  ];

  readonly isAddingItem = signal<boolean>(false);
  readonly isReceivingLines = signal<boolean>(false);
  readonly receivingQuantities = signal<Record<string, number>>({});
  readonly isCropperOpen = signal<boolean>(false);
  readonly selectedImageFile = signal<File | null>(null);
  readonly selectedImageDataUrl = signal<string | null>(null);
  readonly isEditingTracking = signal<boolean>(false);
  readonly trackingNumberDraft = signal<string>('');
  readonly trackingCarrierDraft = signal<TrackingCarrier | null>(null);
  readonly trackingCopied = signal<boolean>(false);
  readonly isMarkingDelivered = signal<boolean>(false);
  /** Die Sendungsverfolgung zeigt standardmaessig nur Status und Fortschrittsbalken. */
  readonly isTrackingExpanded = signal<boolean>(false);

  readonly trackingInfo = computed(() => {
    const p = this.purchaseService.selectedPurchase();
    if (!p?.tracking_number) return null;
    return this.trackingService.getTrackingInfo(
      p.tracking_number,
      p.tracking_carrier,
      p.tracking_status,
    );
  });

  readonly quantityPurchaseLines = computed(() =>
    this.purchaseService.purchaseLines().filter((line) => line.line_kind === 'quantity'),
  );
  readonly selectedReceiptLines = computed(() =>
    this.quantityPurchaseLines().flatMap((line) => {
      const receivedQuantity = this.receivingQuantities()[line.id] ?? 0;
      const remainingQuantity = line.ordered_quantity - line.received_quantity;
      return receivedQuantity >= 1 && receivedQuantity <= remainingQuantity
        ? [{ purchaseLineId: line.id, receivedQuantity }]
        : [];
    }),
  );
  readonly individualPurchaseLines = computed(() =>
    this.purchaseService
      .purchaseLines()
      .filter((line) => line.line_kind === 'individual' && !line.is_package),
  );
  readonly hasOutstandingReceiptLines = computed(() =>
    [...this.quantityPurchaseLines(), ...this.individualPurchaseLines()].some(
      (line) => line.received_quantity < line.ordered_quantity,
    ),
  );
  readonly itemForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
    condition: new FormControl<ItemCondition>('used', { nonNullable: true }),
    expected_value: new FormControl<number | null>(null),
  });

  constructor(
    private readonly historyRevision: WritableSignal<number>,
    private readonly isLifecycleSubmitting: WritableSignal<boolean>,
    private readonly hasOpenPricesForStock: () => boolean,
    private readonly editsPending: () => boolean,
  ) {
    this.trackingNumberControl.valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
      this.trackingNumberDraft.set(value);
      if (value.trim())
        this.trackingCarrierDraft.set(this.trackingService.autoDetectCarrier(value));
    });
  }
  onImageCropped(result: CroppedImageResult): void {
    this.selectedImageFile.set(result.file);
    this.selectedImageDataUrl.set(result.dataUrl);
    this.isCropperOpen.set(false);
  }

  removeSelectedImage(): void {
    this.selectedImageFile.set(null);
    this.selectedImageDataUrl.set(null);
  }

  startReceivingLines(): void {
    if (
      this.purchaseService.selectedPurchase()?.entry_status === 'finalized' ||
      this.hasOpenPricesForStock() ||
      !this.hasOutstandingReceiptLines() ||
      this.editsPending()
    )
      return;
    const quantities = this.quantityPurchaseLines().reduce<Record<string, number>>(
      (result, line) => {
        result[line.id] = Math.max(0, line.ordered_quantity - line.received_quantity);
        return result;
      },
      {},
    );
    this.receivingQuantities.set(quantities);
    this.isReceivingLines.set(true);
  }

  updateReceivingQuantity(lineId: string, value: number): void {
    this.receivingQuantities.update((quantities) => ({
      ...quantities,
      [lineId]: Math.max(0, Math.floor(value || 0)),
    }));
  }

  async receivePurchaseLine(line: PurchaseLine): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    const nowReceived = this.receivingQuantities()[line.id] ?? 0;
    const remaining = line.ordered_quantity - line.received_quantity;
    if (
      !purchase ||
      purchase.entry_status === 'finalized' ||
      this.hasOpenPricesForStock() ||
      this.editsPending() ||
      nowReceived < 1 ||
      nowReceived > remaining
    )
      return;

    const result = await this.purchaseService.receivePurchaseLines(purchase.id, [
      { purchaseLineId: line.id, receivedQuantity: nowReceived },
    ]);
    if (result.error) {
      this.reportLocalError('Wareneingang konnte nicht gebucht werden.', result.error);
      return;
    }

    await Promise.all([
      this.purchaseService.getPurchaseById(purchase.id),
      this.stockService.loadPositions(purchase.workspace_id),
    ]);
    this.toast.success('Wareneingang wurde gebucht.');
  }

  async receiveSelectedPurchaseLines(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    const lines = this.selectedReceiptLines();
    if (
      !purchase ||
      purchase.entry_status === 'finalized' ||
      this.hasOpenPricesForStock() ||
      this.editsPending() ||
      this.isLifecycleSubmitting() ||
      lines.length === 0
    )
      return;

    this.isLifecycleSubmitting.set(true);
    const result = await this.purchaseService.receivePurchaseLines(purchase.id, lines);
    if (result.error) {
      this.isLifecycleSubmitting.set(false);
      this.reportLocalError('Wareneingang konnte nicht gebucht werden.', result.error);
      return;
    }

    await Promise.all([
      this.purchaseService.getPurchaseById(purchase.id),
      this.stockService.loadPositions(purchase.workspace_id),
    ]);
    this.isLifecycleSubmitting.set(false);
    this.isReceivingLines.set(false);
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success('Wareneingang wurde gebucht.');
  }

  async captureIndividualItem(line: PurchaseLine): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (
      !purchase ||
      purchase.entry_status === 'finalized' ||
      this.hasOpenPricesForStock() ||
      this.editsPending() ||
      line.received_quantity >= line.ordered_quantity
    )
      return;

    const receiptResult = await this.purchaseService.receiveIndividualPurchaseLine(
      purchase.id,
      line.id,
      {
        title: line.title_snapshot,
        condition: 'used',
      },
    );
    if (receiptResult.error) {
      this.reportLocalError(
        'Wareneingang für den Einzelartikel konnte nicht gebucht werden.',
        receiptResult.error,
      );
      return;
    }

    this.toast.success('Einzelartikel wurde erfasst.');
  }

  captureIndividualItemById(lineId: string): void {
    const line = this.individualPurchaseLines().find((candidate) => candidate.id === lineId);
    if (line) void this.captureIndividualItem(line);
  }

  async onAddItem(): Promise<void> {
    const purchase = this.purchaseService.selectedPurchase();
    if (
      !purchase ||
      purchase.entry_status === 'finalized' ||
      this.hasOpenPricesForStock() ||
      this.itemForm.invalid
    )
      return;

    const val = this.itemForm.getRawValue();
    const res = await this.purchaseService.addItemToPurchase(purchase.id, {
      title: val.title,
      condition: val.condition,
      expected_value: val.expected_value || undefined,
    });

    if (res.error) {
      this.reportLocalError('Artikel konnte nicht gespeichert werden.', res.error);
      return;
    }

    let bildFehlgeschlagen = false;
    if (res.data && this.selectedImageFile()) {
      try {
        await this.mediaService.uploadItemMedia(res.data.id, this.selectedImageFile()!, true);
      } catch (err) {
        this.logger.warn('Image upload error on item create in purchase detail:', err);
        bildFehlgeschlagen = true;
      }
    }

    this.removeSelectedImage();
    this.itemForm.reset({ title: '', condition: 'used', expected_value: null });
    this.isAddingItem.set(false);
    if (bildFehlgeschlagen) {
      this.toast.warning('Artikel wurde angelegt.', 'Das Bild konnte nicht hochgeladen werden.');
    } else {
      this.toast.success('Artikel wurde angelegt.');
    }
  }

  startEditTracking(): void {
    const p = this.purchaseService.selectedPurchase();
    this.trackingNumberDraft.set(p?.tracking_number || '');
    this.trackingNumberControl.setValue(p?.tracking_number || '', { emitEvent: false });
    this.trackingCarrierDraft.set(p?.tracking_carrier || null);
    this.isEditingTracking.set(true);
  }

  async saveTracking(): Promise<void> {
    const p = this.purchaseService.selectedPurchase();
    if (!p || this.editsPending()) return;
    const num = this.trackingNumberDraft().trim();
    let ergebnis: { error: Error | null };
    try {
      const carrier = this.trackingCarrierDraft();
      ergebnis =
        num && !carrier
          ? { error: new Error('Zur Sendungsnummer wird ein Dienstleister benötigt.') }
          : await this.purchaseService.updatePurchaseTracking(
              p.id,
              num || null,
              num ? carrier : null,
              'pending',
            );
    } catch (cause: unknown) {
      ergebnis = { error: this.asError(cause) };
    }
    const { error } = ergebnis;
    if (error) {
      this.reportLocalError('Sendungsverfolgung konnte nicht gespeichert werden.', error);
      return;
    }
    this.isEditingTracking.set(false);
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success(
      num ? 'Sendungsverfolgung wurde gespeichert.' : 'Sendungsverfolgung wurde entfernt.',
    );
  }

  toggleTrackingDetails(): void {
    this.isTrackingExpanded.update((offen) => !offen);
  }

  cancelEditTracking(): void {
    this.isEditingTracking.set(false);
  }

  copyTrackingNumber(): void {
    const info = this.trackingInfo();
    if (!info) return;
    navigator.clipboard.writeText(info.tracking_number);
    this.trackingCopied.set(true);
    setTimeout(() => this.trackingCopied.set(false), 2000);
  }

  openTrackingPortal(): void {
    const info = this.trackingInfo();
    if (!info?.tracking_url) return;
    window.open(info.tracking_url, '_blank', 'noopener,noreferrer');
  }

  async markDeliveredAndSync(): Promise<void> {
    const p = this.purchaseService.selectedPurchase();
    if (!p || this.hasOpenPricesForStock() || this.editsPending()) return;
    this.isMarkingDelivered.set(true);
    let ergebnis: { error: Error | null };
    try {
      ergebnis = await this.purchaseService.markPurchaseDeliveredAndSyncItems(p.id);
    } catch (cause: unknown) {
      ergebnis = { error: this.asError(cause) };
    }
    this.isMarkingDelivered.set(false);
    const { error } = ergebnis;
    if (error) {
      this.reportLocalError('Einkauf konnte nicht als zugestellt markiert werden.', error);
      return;
    }
    this.historyRevision.update((revision) => revision + 1);
    this.toast.success('Einkauf wurde als zugestellt markiert.');
  }

  private reportLocalError(title: string, error: Error): void {
    if (!this.syncStatus.istZentralGemeldet(error)) this.toast.error(title, error.message);
  }

  private asError(cause: unknown): Error {
    return cause instanceof Error ? cause : new Error('Die Aktion ist fehlgeschlagen.');
  }
}
