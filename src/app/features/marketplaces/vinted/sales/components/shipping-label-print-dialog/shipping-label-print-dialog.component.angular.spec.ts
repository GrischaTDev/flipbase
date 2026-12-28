import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import type { VintedShippingLabel } from '../../models/vinted-shipping-label';
import { BluetoothLabelPrinterService } from '../../services/bluetooth-label-printer.service';
import { ShippingLabelRendererService } from '../../services/shipping-label-renderer.service';
import { VintedShippingLabelStore } from '../../services/vinted-shipping-label.store';
import { ShippingLabelPrintDialogComponent } from './shipping-label-print-dialog.component';

const sampleLabel: VintedShippingLabel = {
  id: '42',
  workspaceId: 'workspace-1',
  connectionId: 'connection-1',
  transactionId: '99887766',
  shipmentId: '55443322',
  conversationId: null,
  title: 'Nike Vintage Hoodie',
  carrierName: 'Hermes PaketShop',
  labelType: 'printable',
  storagePath: 'workspace-1/connection-1/99887766.pdf',
  mimeType: 'application/pdf',
  requestedByFlipbase: true,
  fetchedAt: '2026-12-28T09:00:00Z',
};

const downloadBytes = vi.fn<(_: VintedShippingLabel) => Promise<Uint8Array>>();
const analyzeDocument = vi.fn();
const renderCroppedPage = vi.fn();
const canvasToBlobUrl = vi.fn();
const canvasToPngBytes = vi.fn();
const btConnect = vi.fn();
const btDisconnect = vi.fn();
const btSendRaw = vi.fn();
const btPrintMunbynLabels = vi.fn();
const btIsConnected = vi.fn();
const btConnectedName = signal<string | null>(null);
const btConnectedProtocol = signal<'munbyn-ble' | 'tspl' | null>(null);
const toastSuccess = vi.fn();
const toastError = vi.fn();

let reset: (() => void) | undefined;

function fakeCanvas(width: number, height: number): HTMLCanvasElement {
  return {
    width,
    height,
    getContext: () => ({
      getImageData: () => ({
        data: new Uint8ClampedArray(width * height * 4).fill(255),
      }),
    }),
  } as unknown as HTMLCanvasElement;
}

beforeAll(async () => {
  reset = await prepareMarketplaceRendering([
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: CustomCheckboxComponent,
      path: 'src/app/shared/components/custom-checkbox/custom-checkbox.component.ts',
    },
    {
      type: CustomSelectComponent,
      path: 'src/app/shared/components/custom-select/custom-select.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: ShippingLabelPrintDialogComponent,
      path: 'src/app/features/marketplaces/vinted/sales/components/shipping-label-print-dialog/shipping-label-print-dialog.component.ts',
    },
  ]);
});

afterAll(() => reset?.());

beforeEach(async () => {
  TestBed.resetTestingModule();
  localStorage.removeItem('flipbase-shipping-label-format');
  btConnectedName.set(null);
  btConnectedProtocol.set(null);
  for (const mock of [
    downloadBytes,
    analyzeDocument,
    renderCroppedPage,
    canvasToBlobUrl,
    canvasToPngBytes,
    btConnect,
    btDisconnect,
    btSendRaw,
    btPrintMunbynLabels,
    btIsConnected,
    toastSuccess,
    toastError,
  ]) {
    mock.mockReset();
  }

  downloadBytes.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
  analyzeDocument.mockResolvedValue([
    {
      pageIndex: 0,
      pageWidthPt: 595,
      pageHeightPt: 842,
      // Querformat-Ausschnitt auf oberer A4-Hälfte → sollte automatisch 90° gedreht werden.
      detectedCrop: { x: 0.05, y: 0.05, width: 0.9, height: 0.42 },
    },
  ]);
  renderCroppedPage.mockImplementation(
    async (
      _bytes: Uint8Array,
      _mimeType: string,
      _page: number,
      options: { targetWidthPx: number; targetHeightPx: number },
    ) => fakeCanvas(options.targetWidthPx, options.targetHeightPx),
  );
  canvasToBlobUrl.mockResolvedValue('blob:label-preview');
  canvasToPngBytes.mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
  btIsConnected.mockReturnValue(false);
  btConnect.mockImplementation(async () => {
    btConnectedName.set('RW403B-N289F');
    btConnectedProtocol.set('munbyn-ble');
    btIsConnected.mockReturnValue(true);
    return { status: 'connected', deviceName: 'RW403B-N289F', protocol: 'munbyn-ble' };
  });
  btSendRaw.mockResolvedValue(undefined);
  btPrintMunbynLabels.mockResolvedValue(undefined);

  await TestBed.configureTestingModule({
    imports: [ShippingLabelPrintDialogComponent],
    providers: [
      { provide: VintedShippingLabelStore, useValue: { downloadBytes } },
      {
        provide: ShippingLabelRendererService,
        useValue: { analyzeDocument, renderCroppedPage, canvasToBlobUrl, canvasToPngBytes },
      },
      {
        provide: BluetoothLabelPrinterService,
        useValue: {
          supported: true,
          connectedDeviceName: btConnectedName,
          connectedProtocol: btConnectedProtocol,
          connecting: signal(false),
          printing: signal(false),
          progress: signal(0),
          isConnected: btIsConnected,
          connect: btConnect,
          disconnect: btDisconnect,
          sendRaw: btSendRaw,
          printMunbynLabels: btPrintMunbynLabels,
        },
      },
      {
        provide: ToastService,
        useValue: { success: toastSuccess, error: toastError, info: vi.fn(), warning: vi.fn() },
      },
    ],
  }).compileComponents();
});

describe('ShippingLabelPrintDialogComponent', () => {
  async function openDialog() {
    const fixture = TestBed.createComponent(ShippingLabelPrintDialogComponent);
    fixture.componentRef.setInput('labels', [sampleLabel]);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.previewUrl()).toBe('blob:label-preview'),
    );
    fixture.detectChanges();
    return fixture;
  }

  it('erkennt Zuschnitt und Querformat-Drehung automatisch und zeigt die Vorschau', async () => {
    const fixture = await openDialog();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Versandschein drucken');
    expect(text).toContain('100 × 150 mm');
    expect(text).toContain('Automatisch zugeschnitten');
    expect(text).toContain('Um 90° gedreht');
    expect(text).not.toContain('Zurücksetzen');
    expect(fixture.componentInstance.activeRotation()).toBe(90);
    expect(fixture.componentInstance.previewUrl()).toBe('blob:label-preview');

    fixture.componentInstance.rotateActivePage();
    fixture.detectChanges();
    expect(fixture.componentInstance.activeRotation()).toBe(180);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Zurücksetzen');

    fixture.componentInstance.resetActiveRotation();
    fixture.detectChanges();
    expect(fixture.componentInstance.activeRotation()).toBe(90);
  });

  it('verbindet einen Munbyn RW403B und druckt über das Munbyn-BLE-Protokoll (832 Dots)', async () => {
    const fixture = await openDialog();

    await fixture.componentInstance.printViaBluetooth();

    expect(btConnect).toHaveBeenCalledOnce();
    expect(btPrintMunbynLabels).toHaveBeenCalledOnce();
    expect(btSendRaw).not.toHaveBeenCalled();
    const rasters = btPrintMunbynLabels.mock.calls[0]?.[0] as { width: number; rowBytes: number }[];
    expect(rasters).toHaveLength(1);
    expect(rasters[0]?.width).toBe(832);
    expect(rasters[0]?.rowBytes).toBe(104);
    expect(toastSuccess).toHaveBeenCalledOnce();
  });

  it('sendet bei einem generischen TSPL-Drucker ein 203-DPI-TSPL-Etikett', async () => {
    btConnect.mockImplementationOnce(async () => {
      btConnectedName.set('ITPP130B');
      btConnectedProtocol.set('tspl');
      btIsConnected.mockReturnValue(true);
      return { status: 'connected', deviceName: 'ITPP130B', protocol: 'tspl' };
    });
    const fixture = await openDialog();

    await fixture.componentInstance.printViaBluetooth();

    expect(btSendRaw).toHaveBeenCalledOnce();
    expect(btPrintMunbynLabels).not.toHaveBeenCalled();
    const sent = btSendRaw.mock.calls[0]?.[0] as Uint8Array;
    const header = new TextDecoder().decode(sent.slice(0, 80));
    expect(header).toContain('SIZE 100 mm,150 mm');
    expect(header).toContain('BITMAP 0,0,');
    expect(toastSuccess).toHaveBeenCalledOnce();
  });

  it('merkt sich eine geänderte Etikettengröße und öffnet das Systemdruckfenster', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    try {
      const fixture = await openDialog();

      fixture.componentInstance.onFormatChange('a6-105x148');
      expect(localStorage.getItem('flipbase-shipping-label-format')).toBe('a6-105x148');

      await fixture.componentInstance.printViaSystemDialog();
      expect(printSpy).toHaveBeenCalledOnce();
      expect(fixture.componentInstance.printSheetUrls()).toHaveLength(1);
    } finally {
      printSpy.mockRestore();
    }
  });

  it('lädt und druckt auch QR-Code-Bilder (PNG) über dieselbe Druckvorschau', async () => {
    const qrLabel: VintedShippingLabel = {
      ...sampleLabel,
      id: '43',
      title: 'Digitaler QR-Schein',
      labelType: 'digital',
      mimeType: 'image/png',
    };
    const fixture = TestBed.createComponent(ShippingLabelPrintDialogComponent);
    fixture.componentRef.setInput('labels', [qrLabel]);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.previewUrl()).toBe('blob:label-preview'),
    );

    expect(analyzeDocument).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/png');
    await fixture.componentInstance.printViaBluetooth();
    expect(btPrintMunbynLabels).toHaveBeenCalledOnce();
  });
});
