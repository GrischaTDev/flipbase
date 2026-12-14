import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import {
  AiAssistantService,
  type AiVisualScanResult,
} from '../../../../core/services/ai-assistant.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { AiPhotoScannerModalComponent } from './ai-photo-scanner-modal.component';

const product: AiVisualScanResult = {
  title: 'Jeansjacke',
  brand: 'Muster',
  model: 'Classic',
  category: 'Jacken',
  condition: 'very_good',
  conditionNotes: 'Kaum getragen',
  estimatedMarketValue: 48,
  confidenceScore: 0.9,
  detectedLabels: ['Jeans'],
};

let restore: () => void;
const originalMedia = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
beforeAll(async () => {
  registerLocaleData(localeDe);
  restore = await prepareMarketplaceRendering([
    {
      type: AiPhotoScannerModalComponent,
      path: 'src/app/features/inventory/components/ai-photo-scanner-modal/ai-photo-scanner-modal.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  if (originalMedia) Object.defineProperty(navigator, 'mediaDevices', originalMedia);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

function render() {
  const analyzeImage = vi.fn<AiAssistantService['analyzeImage']>().mockResolvedValue(product);
  const getUserMedia = vi.fn<MediaDevices['getUserMedia']>();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  TestBed.configureTestingModule({
    imports: [AiPhotoScannerModalComponent],
    providers: [
      { provide: AiAssistantService, useValue: { analyzeImage } },
      { provide: LoggerService, useValue: { error: vi.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(AiPhotoScannerModalComponent);
  const closed = vi.fn();
  const detected = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  fixture.componentInstance.productDetected.subscribe(detected);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const [upload, camera] = root.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  const action = (name: string) =>
    [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === name)!;
  const chooseFile = async () => {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['abc'], 'jacke.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(analyzeImage).toHaveBeenCalled());
    fixture.detectChanges();
  };
  return {
    fixture,
    root,
    upload,
    camera,
    action,
    chooseFile,
    analyzeImage,
    getUserMedia,
    detected,
    closed,
  };
}

describe('Artikel per Foto erkennen', () => {
  it('verknüpft die Reiter mit ihren Flächen und lässt nach verweigerter Kamera den Upload zu', async () => {
    const { fixture, root, upload, camera, getUserMedia, action, closed } = render();
    expect(root.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
      'Artikel per Foto erkennen',
    );
    for (const tab of [upload, camera]) {
      const panel = root.querySelector<HTMLElement>('#' + tab.getAttribute('aria-controls'))!;
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(panel.hidden).toBe(tab === camera);
    }
    getUserMedia.mockRejectedValue(new Error('Zugriff verweigert'));
    upload.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(camera.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Kamerazugriff');
    expect(action('Foto aufnehmen & analysieren').disabled).toBe(true);
    action('Zum Datei-Upload wechseln').click();
    fixture.detectChanges();
    expect(upload.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(upload);
    root.querySelector<HTMLButtonElement>('[aria-label="Fotoerkennung schließen"]')!.click();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('stoppt eine verspätete Kamerafreigabe nach Rückkehr zum Upload', async () => {
    const { fixture, camera, upload, getUserMedia } = render();
    const stop = vi.fn();
    let grant!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise((resolve) => (grant = resolve)));
    camera.click();
    fixture.detectChanges();
    upload.click();
    fixture.detectChanges();
    grant({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await fixture.whenStable();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.isCameraActive()).toBe(false);
  });

  it('beendet die laufende Kamera beim Schließen mit Escape', async () => {
    const { fixture, root, camera, getUserMedia, closed } = render();
    const stop = vi.fn();
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    camera.click();
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.isCameraActive()).toBe(true));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(closed).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(root.querySelector('video')?.srcObject).toBeNull();
  });

  it('übernimmt das Kamerabild und stoppt die Kamera vor der Analyse', async () => {
    const { fixture, root, camera, getUserMedia, action, analyzeImage, detected, closed } =
      render();
    const stop = vi.fn();
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const image = 'data:image/jpeg;base64,YWJj';
    const drawImage = vi.fn();
    Object.assign(root.querySelector('canvas')!, {
      getContext: () => ({ drawImage }),
      toDataURL: () => image,
    });
    camera.click();
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.isCameraActive()).toBe(true));
    fixture.detectChanges();
    const capture = action('Foto aufnehmen & analysieren');
    expect(capture.disabled).toBe(false);
    capture.click();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.scanResult()?.title).toBe(product.title),
    );
    fixture.detectChanges();
    expect(drawImage).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledBefore(analyzeImage);
    expect(analyzeImage).toHaveBeenCalledWith(image, 'camera_capture.jpg');
    expect(root.textContent).toContain(product.title);
    action('Attribute übernehmen').click();
    expect(detected).toHaveBeenCalledWith({ ...product, previewImageUrl: image });
    expect(closed).toHaveBeenCalledOnce();
  });

  it('zeigt die Übernahme beim Upload von Anfang an gesperrt und verwirft überholte Ergebnisse', async () => {
    const { fixture, chooseFile, analyzeImage, action, root, detected } = render();
    let finish!: (result: AiVisualScanResult) => void;
    analyzeImage.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await chooseFile();
    expect(analyzeImage).toHaveBeenCalledWith('data:image/jpeg;base64,YWJj', 'jacke.jpg');
    const apply = action('Attribute übernehmen');
    expect(apply.disabled).toBe(true);
    expect(root.querySelector('[role="status"]')?.textContent).toContain('KI analysiert');
    apply.click();
    expect(detected).not.toHaveBeenCalled();
    action('Anderes Foto').click();
    fixture.detectChanges();
    finish(product);
    await fixture.whenStable();
    expect(fixture.componentInstance.scanResult()).toBeNull();
    expect(fixture.componentInstance.previewImage()).toBeNull();
  });

  it('meldet eine fehlgeschlagene Analyse im Bild, ohne die Übernahme freizugeben', async () => {
    const { chooseFile, root, analyzeImage, action } = render();
    analyzeImage.mockRejectedValue(new Error('Analyse fehlgeschlagen'));
    await chooseFile();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('nicht analysiert');
    expect(action('Attribute übernehmen').disabled).toBe(true);
    expect(action('Anderes Foto').disabled).toBe(false);
  });
});
