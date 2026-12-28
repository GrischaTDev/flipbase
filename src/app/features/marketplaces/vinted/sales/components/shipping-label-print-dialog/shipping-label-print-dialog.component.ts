import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideBluetooth,
  LucideChevronLeft,
  LucideChevronRight,
  LucideDownload,
  LucidePrinter,
  LucideRotateCcw,
  LucideRotateCw,
  LucideUnplug,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { isFullPageCrop, recommendLabelRotation } from '../../models/shipping-label-crop';
import {
  FULL_PAGE_CROP,
  SHIPPING_LABEL_FORMATS,
  THERMAL_PRINTER_DPI,
  alignDotsToByteWidth,
  getShippingLabelFormat,
  isShippingLabelFormatId,
  mmToPrinterDots,
  readSavedShippingLabelFormat,
  resolveLabelTargetSizeMm,
  resolveThermalSizeMm,
  rotateClockwise,
  saveShippingLabelFormat,
  type LabelRotation,
  type NormalizedCropRect,
  type ShippingLabelFormatId,
} from '../../models/shipping-label-formats';
import {
  MUNBYN_DOTS_PER_MM,
  MUNBYN_HEAD_WIDTH_DOTS,
  rgbaToMunbynRaster,
  type MunbynLabelRaster,
} from '../../models/munbyn-ble-protocol';
import { buildCroppedLabelsPdf } from '../../models/shipping-label-pdf-layout';
import { concatByteArrays, encodeTsplBitmapLabel } from '../../models/tspl-label-encoder';
import {
  vintedShippingLabelFileName,
  type VintedShippingLabel,
} from '../../models/vinted-shipping-label';
import { BluetoothLabelPrinterService } from '../../services/bluetooth-label-printer.service';
import { ShippingLabelRendererService } from '../../services/shipping-label-renderer.service';
import { VintedShippingLabelStore } from '../../services/vinted-shipping-label.store';

interface PreparedLabelPage {
  readonly key: string;
  readonly label: VintedShippingLabel;
  readonly bytes: Uint8Array;
  readonly pageIndex: number;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly detectedCrop: NormalizedCropRect;
  readonly manualRotation: LabelRotation | null;
}

const PREVIEW_DPI = 160;
const SYSTEM_PRINT_DPI = 240;
const THERMAL_MARGIN_MM = 1.5;

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    } else {
      setTimeout(resolve, 20);
    }
  });
}

/**
 * Druckvorschau für einzelne oder mehrere Vinted-Versandscheine mit automatischem Zuschnitt,
 * Formatwahl, Bluetooth-TSPL-Direktdruck (z. B. Munbyn RW403B) und Systemdruckfenster.
 */
@Component({
  selector: 'app-shipping-label-print-dialog',
  imports: [
    ModalShellComponent,
    ButtonComponent,
    CustomSelectComponent,
    CustomCheckboxComponent,
    BadgeComponent,
  ],
  templateUrl: './shipping-label-print-dialog.component.html',
  styleUrl: './shipping-label-print-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShippingLabelPrintDialogComponent {
  readonly labels = input.required<readonly VintedShippingLabel[]>();
  readonly closed = output<void>();

  private readonly labelStore = inject(VintedShippingLabelStore);
  private readonly renderer = inject(ShippingLabelRendererService);
  readonly bluetooth = inject(BluetoothLabelPrinterService);
  private readonly toast = inject(ToastService);

  readonly icons = {
    printer: LucidePrinter,
    bluetooth: LucideBluetooth,
    download: LucideDownload,
    rotateCw: LucideRotateCw,
    reset: LucideRotateCcw,
    prev: LucideChevronLeft,
    next: LucideChevronRight,
    disconnect: LucideUnplug,
  };

  readonly formatOptions: readonly SelectOption<ShippingLabelFormatId>[] =
    SHIPPING_LABEL_FORMATS.map((format) => ({
      value: format.id,
      label: format.label,
    }));

  readonly formatId = signal<ShippingLabelFormatId>(readSavedShippingLabelFormat());
  readonly autoCrop = signal(true);
  readonly pages = signal<readonly PreparedLabelPage[]>([]);
  readonly activeIndex = signal(0);
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly busyAction = signal<'bluetooth' | 'system' | 'pdf' | null>(null);
  readonly statusMessage = signal<string | null>(null);

  readonly previewUrl = signal<string | null>(null);
  readonly previewRendering = signal(false);
  readonly printSheetUrls = signal<readonly string[]>([]);

  private loadRevision = 0;
  private previewRevision = 0;
  private activePreviewUrl: string | null = null;
  private activePrintUrls: string[] = [];

  readonly selectedFormat = computed(() => getShippingLabelFormat(this.formatId()));

  readonly activePage = computed(() => {
    const list = this.pages();
    const index = Math.min(Math.max(0, this.activeIndex()), Math.max(0, list.length - 1));
    return list[index] ?? null;
  });

  readonly activeCrop = computed(() => {
    const page = this.activePage();
    if (!page) return FULL_PAGE_CROP;
    return this.autoCrop() ? page.detectedCrop : FULL_PAGE_CROP;
  });

  readonly activeRotation = computed<LabelRotation>(() => {
    const page = this.activePage();
    if (!page) return 0;
    return this.effectiveRotationFor(page);
  });

  readonly activeAutoRotated = computed(() => {
    const page = this.activePage();
    if (!page || page.manualRotation !== null) return false;
    return this.recommendedRotationFor(page) !== 0;
  });

  readonly activeWasCropped = computed(() => {
    const page = this.activePage();
    return !!page && this.autoCrop() && !isFullPageCrop(page.detectedCrop);
  });

  readonly activeHasManualRotation = computed(() => {
    const page = this.activePage();
    return !!page && page.manualRotation !== null;
  });

  readonly previewAspectRatio = computed(() => {
    const page = this.activePage();
    const target = resolveLabelTargetSizeMm(
      this.formatId(),
      page?.pageWidthPt ?? 283.46,
      page?.pageHeightPt ?? 425.2,
    );
    return `${target.widthMm} / ${target.heightMm}`;
  });

  readonly dialogTitle = computed(() => {
    const count = this.pages().length || this.labels().length;
    return count > 1 ? `Versandscheine drucken (${count})` : 'Versandschein drucken';
  });

  readonly dialogSubtitle = computed(() => {
    const page = this.activePage();
    if (this.pages().length === 1 && page) {
      return page.label.carrierName
        ? `${page.label.title} · ${page.label.carrierName}`
        : page.label.title;
    }
    return 'Automatischer Zuschnitt und Druckvorschau für Etikettendrucker';
  });

  readonly isBusy = computed(
    () => this.loading() || this.busyAction() !== null || this.bluetooth.connecting(),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.loadRevision++;
      this.previewRevision++;
      this.revokePreviewUrl();
      this.revokePrintSheetUrls();
    });

    effect(() => {
      const requested = this.labels();
      untracked(() => void this.prepareLabels(requested));
    });

    effect(() => {
      const page = this.activePage();
      const format = this.formatId();
      const crop = this.activeCrop();
      const rotation = this.activeRotation();
      if (!page) {
        this.revokePreviewUrl();
        return;
      }
      untracked(() => void this.renderActivePreview(page, format, crop, rotation));
    });
  }

  onFormatChange(value: string | null): void {
    if (!isShippingLabelFormatId(value)) return;
    this.formatId.set(value);
    saveShippingLabelFormat(value);
  }

  setAutoCrop(enabled: boolean): void {
    this.autoCrop.set(enabled);
  }

  rotateActivePage(): void {
    const page = this.activePage();
    if (!page) return;
    const next = rotateClockwise(this.effectiveRotationFor(page));
    this.pages.update((list) =>
      list.map((entry) => (entry.key === page.key ? { ...entry, manualRotation: next } : entry)),
    );
  }

  resetActiveRotation(): void {
    const page = this.activePage();
    if (!page) return;
    this.pages.update((list) =>
      list.map((entry) => (entry.key === page.key ? { ...entry, manualRotation: null } : entry)),
    );
  }

  stepPage(delta: number): void {
    const total = this.pages().length;
    if (total <= 1) return;
    this.activeIndex.update((index) => Math.min(total - 1, Math.max(0, index + delta)));
  }

  retryLoad(): void {
    void this.prepareLabels(this.labels());
  }

  async connectOrSwitchBluetooth(): Promise<void> {
    if (this.isBusy()) return;
    try {
      const result = await this.bluetooth.connect();
      if (result.status === 'connected') {
        this.toast.success(`Mit ${result.deviceName} verbunden.`);
      }
    } catch (error) {
      this.toast.error(
        error instanceof Error ? error.message : 'Bluetooth-Drucker konnte nicht verbunden werden.',
      );
    }
  }

  disconnectBluetooth(): void {
    this.bluetooth.disconnect();
  }

  async printViaBluetooth(): Promise<void> {
    const list = this.pages();
    if (!list.length || this.isBusy()) return;

    this.busyAction.set('bluetooth');
    this.statusMessage.set(null);
    try {
      if (!this.bluetooth.isConnected()) {
        this.statusMessage.set('Wähle Deinen Bluetooth-Drucker im Browser-Fenster aus …');
        const connection = await this.bluetooth.connect();
        if (connection.status === 'cancelled') return;
      }

      const thermalSize = resolveThermalSizeMm(this.formatId());
      const protocol = this.bluetooth.connectedProtocol();

      if (protocol === 'munbyn-ble') {
        const contentWidthDots = Math.min(
          MUNBYN_HEAD_WIDTH_DOTS,
          Math.max(8, Math.round(thermalSize.widthMm * MUNBYN_DOTS_PER_MM)),
        );
        const heightDots = Math.max(8, Math.round(thermalSize.heightMm * MUNBYN_DOTS_PER_MM));
        const marginDots = Math.round(THERMAL_MARGIN_MM * MUNBYN_DOTS_PER_MM);

        const rasters: MunbynLabelRaster[] = [];
        for (let i = 0; i < list.length; i++) {
          const page = list[i];
          this.statusMessage.set(
            list.length > 1
              ? `Bereite Etikett ${i + 1} von ${list.length} für Munbyn vor …`
              : 'Bereite Etikett für den Munbyn-Druck vor …',
          );
          const crop = this.autoCrop() ? page.detectedCrop : FULL_PAGE_CROP;
          const rotation = this.effectiveRotationFor(page);
          const canvas = await this.renderer.renderCroppedPage(
            page.bytes,
            page.label.mimeType,
            page.pageIndex,
            {
              crop,
              rotation,
              targetWidthPx: contentWidthDots,
              targetHeightPx: heightDots,
              marginPx: marginDots,
            },
          );
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error('Etikettenbild konnte nicht gelesen werden.');
          const imageData = ctx.getImageData(0, 0, contentWidthDots, heightDots);
          rasters.push(
            rgbaToMunbynRaster(imageData.data, contentWidthDots, heightDots, {
              headWidthDots: MUNBYN_HEAD_WIDTH_DOTS,
            }),
          );
        }

        await this.bluetooth.printMunbynLabels(rasters, (percent) => {
          this.statusMessage.set(`Drucke über Munbyn Bluetooth … ${percent} %`);
        });
      } else {
        const widthDots = alignDotsToByteWidth(
          mmToPrinterDots(thermalSize.widthMm, THERMAL_PRINTER_DPI),
        );
        const heightDots = mmToPrinterDots(thermalSize.heightMm, THERMAL_PRINTER_DPI);
        const marginDots = Math.round((THERMAL_MARGIN_MM * THERMAL_PRINTER_DPI) / 25.4);

        const payloads: Uint8Array[] = [];
        for (let i = 0; i < list.length; i++) {
          const page = list[i];
          this.statusMessage.set(
            list.length > 1
              ? `Bereite Etikett ${i + 1} von ${list.length} auf …`
              : 'Bereite Etikett für den Thermodruck auf …',
          );
          const crop = this.autoCrop() ? page.detectedCrop : FULL_PAGE_CROP;
          const rotation = this.effectiveRotationFor(page);
          const canvas = await this.renderer.renderCroppedPage(
            page.bytes,
            page.label.mimeType,
            page.pageIndex,
            {
              crop,
              rotation,
              targetWidthPx: widthDots,
              targetHeightPx: heightDots,
              marginPx: marginDots,
            },
          );
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error('Etikettenbild konnte nicht gelesen werden.');
          const imageData = ctx.getImageData(0, 0, widthDots, heightDots);
          payloads.push(
            encodeTsplBitmapLabel({
              rgba: imageData.data,
              widthDots,
              heightDots,
              widthMm: thermalSize.widthMm,
              heightMm: thermalSize.heightMm,
            }),
          );
        }

        const stream = concatByteArrays(payloads);
        await this.bluetooth.sendRaw(stream, (percent) => {
          this.statusMessage.set(`Sende an Drucker … ${percent} %`);
        });
      }

      this.toast.success(
        list.length === 1
          ? 'Versandschein wurde an den Bluetooth-Drucker gesendet.'
          : `${list.length} Versandscheine wurden an den Bluetooth-Drucker gesendet.`,
      );
    } catch (error) {
      this.toast.error(
        error instanceof Error ? error.message : 'Der Druck über Bluetooth ist fehlgeschlagen.',
      );
    } finally {
      this.statusMessage.set(null);
      this.busyAction.set(null);
    }
  }

  async printViaSystemDialog(): Promise<void> {
    const list = this.pages();
    if (!list.length || this.isBusy()) return;

    this.busyAction.set('system');
    this.statusMessage.set('Bereite Druckseiten vor …');
    try {
      const urls: string[] = [];
      const format = this.formatId();

      for (const page of list) {
        const targetMm = resolveLabelTargetSizeMm(format, page.pageWidthPt, page.pageHeightPt);
        const widthPx = mmToPrinterDots(targetMm.widthMm, SYSTEM_PRINT_DPI);
        const heightPx = mmToPrinterDots(targetMm.heightMm, SYSTEM_PRINT_DPI);
        const marginPx =
          format === 'original' ? 0 : Math.round((THERMAL_MARGIN_MM * SYSTEM_PRINT_DPI) / 25.4);
        const crop = this.autoCrop() ? page.detectedCrop : FULL_PAGE_CROP;
        const rotation = this.effectiveRotationFor(page);

        const canvas = await this.renderer.renderCroppedPage(
          page.bytes,
          page.label.mimeType,
          page.pageIndex,
          {
            crop,
            rotation,
            targetWidthPx: widthPx,
            targetHeightPx: heightPx,
            marginPx,
          },
        );
        urls.push(await this.renderer.canvasToBlobUrl(canvas));
      }

      this.replacePrintSheetUrls(urls);
      await nextAnimationFrame();
      window.print();
    } catch (error) {
      this.toast.error(
        error instanceof Error
          ? error.message
          : 'Das Druckfenster konnte nicht vorbereitet werden.',
      );
    } finally {
      this.statusMessage.set(null);
      this.busyAction.set(null);
    }
  }

  async downloadCroppedPdf(): Promise<void> {
    const list = this.pages();
    if (!list.length || this.isBusy()) return;

    this.busyAction.set('pdf');
    this.statusMessage.set('Erstelle zugeschnittene PDF-Datei …');
    try {
      const format = this.formatId();
      const specs = [];
      for (const page of list) {
        const crop = this.autoCrop() ? page.detectedCrop : FULL_PAGE_CROP;
        const rotation = this.effectiveRotationFor(page);
        if (page.label.mimeType === 'application/pdf') {
          specs.push({
            kind: 'pdf' as const,
            pdfBytes: page.bytes,
            pageIndex: page.pageIndex,
            crop,
            rotation,
          });
        } else {
          const targetMm = resolveLabelTargetSizeMm(format, page.pageWidthPt, page.pageHeightPt);
          const widthPx = mmToPrinterDots(targetMm.widthMm, SYSTEM_PRINT_DPI);
          const heightPx = mmToPrinterDots(targetMm.heightMm, SYSTEM_PRINT_DPI);
          const marginPx =
            format === 'original' ? 0 : Math.round((THERMAL_MARGIN_MM * SYSTEM_PRINT_DPI) / 25.4);
          const canvas = await this.renderer.renderCroppedPage(
            page.bytes,
            page.label.mimeType,
            page.pageIndex,
            {
              crop,
              rotation,
              targetWidthPx: widthPx,
              targetHeightPx: heightPx,
              marginPx,
            },
          );
          specs.push({
            kind: 'png-sheet' as const,
            pngBytes: await this.renderer.canvasToPngBytes(canvas),
            targetWidthMm: targetMm.widthMm,
            targetHeightMm: targetMm.heightMm,
          });
        }
      }

      const pdfBytes = await buildCroppedLabelsPdf(specs, format);
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download =
        list.length === 1
          ? vintedShippingLabelFileName(list[0].label).replace(
              /\.(?:pdf|png|jpe?g)$/i,
              '-etikett.pdf',
            )
          : 'Flipbase-Versandscheine-Etiketten.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      this.toast.error(
        error instanceof Error
          ? error.message
          : 'Die zugeschnittene PDF-Datei konnte nicht erstellt werden.',
      );
    } finally {
      this.statusMessage.set(null);
      this.busyAction.set(null);
    }
  }

  private async prepareLabels(requested: readonly VintedShippingLabel[]): Promise<void> {
    const revision = ++this.loadRevision;
    this.loading.set(true);
    this.loadError.set(null);
    this.pages.set([]);
    this.activeIndex.set(0);
    this.revokePreviewUrl();
    this.revokePrintSheetUrls();

    try {
      if (!requested.length) {
        throw new Error('Für diese Auswahl sind keine Versandscheine vorhanden.');
      }

      const prepared: PreparedLabelPage[] = [];
      for (const label of requested) {
        const bytes = await this.labelStore.downloadBytes(label);
        if (revision !== this.loadRevision) return;
        const analyzed = await this.renderer.analyzeDocument(bytes, label.mimeType);
        if (revision !== this.loadRevision) return;
        for (const page of analyzed) {
          prepared.push({
            key: `${label.id}:${page.pageIndex}`,
            label,
            bytes,
            pageIndex: page.pageIndex,
            pageWidthPt: page.pageWidthPt,
            pageHeightPt: page.pageHeightPt,
            detectedCrop: page.detectedCrop,
            manualRotation: null,
          });
        }
      }

      if (!prepared.length) {
        throw new Error('Im Versandschein wurden keine druckbaren Seiten gefunden.');
      }

      this.pages.set(prepared);
    } catch (error) {
      if (revision !== this.loadRevision) return;
      this.loadError.set(
        error instanceof Error
          ? error.message
          : 'Die Versandscheine konnten nicht für die Druckvorschau geladen werden.',
      );
    } finally {
      if (revision === this.loadRevision) {
        this.loading.set(false);
      }
    }
  }

  private async renderActivePreview(
    page: PreparedLabelPage,
    format: ShippingLabelFormatId,
    crop: NormalizedCropRect,
    rotation: LabelRotation,
  ): Promise<void> {
    const revision = ++this.previewRevision;
    this.previewRendering.set(true);
    try {
      const targetMm = resolveLabelTargetSizeMm(format, page.pageWidthPt, page.pageHeightPt);
      const widthPx = mmToPrinterDots(targetMm.widthMm, PREVIEW_DPI);
      const heightPx = mmToPrinterDots(targetMm.heightMm, PREVIEW_DPI);
      const marginPx =
        format === 'original' ? 0 : Math.round((THERMAL_MARGIN_MM * PREVIEW_DPI) / 25.4);
      const canvas = await this.renderer.renderCroppedPage(
        page.bytes,
        page.label.mimeType,
        page.pageIndex,
        {
          crop,
          rotation,
          targetWidthPx: widthPx,
          targetHeightPx: heightPx,
          marginPx,
        },
      );
      if (revision !== this.previewRevision) return;
      const url = await this.renderer.canvasToBlobUrl(canvas);
      if (revision !== this.previewRevision) {
        URL.revokeObjectURL(url);
        return;
      }
      this.revokePreviewUrl();
      this.activePreviewUrl = url;
      this.previewUrl.set(url);
    } catch {
      if (revision === this.previewRevision) {
        this.revokePreviewUrl();
      }
    } finally {
      if (revision === this.previewRevision) {
        this.previewRendering.set(false);
      }
    }
  }

  private recommendedRotationFor(page: PreparedLabelPage): LabelRotation {
    const format = this.formatId();
    if (format === 'original') return 0;
    const crop = this.autoCrop() ? page.detectedCrop : FULL_PAGE_CROP;
    const target = resolveLabelTargetSizeMm(format, page.pageWidthPt, page.pageHeightPt);
    return recommendLabelRotation(
      page.pageWidthPt * crop.width,
      page.pageHeightPt * crop.height,
      target.widthMm,
      target.heightMm,
    );
  }

  private effectiveRotationFor(page: PreparedLabelPage): LabelRotation {
    return page.manualRotation ?? this.recommendedRotationFor(page);
  }

  private revokePreviewUrl(): void {
    if (this.activePreviewUrl) {
      URL.revokeObjectURL(this.activePreviewUrl);
      this.activePreviewUrl = null;
    }
    this.previewUrl.set(null);
  }

  private replacePrintSheetUrls(urls: string[]): void {
    this.revokePrintSheetUrls();
    this.activePrintUrls = urls;
    this.printSheetUrls.set(urls);
  }

  private revokePrintSheetUrls(): void {
    for (const url of this.activePrintUrls) {
      URL.revokeObjectURL(url);
    }
    this.activePrintUrls = [];
    this.printSheetUrls.set([]);
  }
}
