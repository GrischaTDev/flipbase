import { CurrencyPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  type OnDestroy,
  afterNextRender,
  inject,
  output,
  signal,
  ViewChild,
} from '@angular/core';
import {
  LucideCamera,
  LucideCheckCircle2,
  LucideDynamicIcon,
  LucideRefreshCw,
  LucideSparkles,
  LucideUpload,
  LucideZap,
} from '@lucide/angular';
import {
  AiAssistantService,
  type AiVisualScanResult,
} from '../../../../core/services/ai-assistant.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { SegmentedTabsComponent } from '../../../../shared/components/segmented-tabs/segmented-tabs.component';

@Component({
  selector: 'app-ai-photo-scanner-modal',
  imports: [
    ButtonComponent,
    ModalShellComponent,
    SegmentedTabsComponent,
    CurrencyPipe,
    LucideDynamicIcon,
  ],
  templateUrl: './ai-photo-scanner-modal.component.html',
  styleUrl: './ai-photo-scanner-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiPhotoScannerModalComponent implements OnDestroy {
  private readonly aiService = inject(AiAssistantService);
  private readonly logger = inject(LoggerService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @ViewChild('videoElement') private video!: ElementRef<HTMLVideoElement>;
  @ViewChild('canvasElement') private canvas!: ElementRef<HTMLCanvasElement>;

  readonly closed = output<void>();
  readonly productDetected = output<AiVisualScanResult>();

  readonly cameraIcon = LucideCamera;
  readonly uploadIcon = LucideUpload;
  readonly sparklesIcon = LucideSparkles;
  readonly checkIcon = LucideCheckCircle2;
  readonly refreshIcon = LucideRefreshCw;
  readonly zapIcon = LucideZap;
  readonly sources = [
    { value: 'upload', label: 'Foto hochladen', icon: LucideUpload },
    { value: 'camera', label: 'Live-Kamera', icon: LucideCamera },
  ];

  readonly activeTab = signal<'camera' | 'upload'>('upload');
  readonly isCameraActive = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly previewImage = signal<string | null>(null);
  readonly isAnalyzing = signal(false);
  readonly scanResult = signal<AiVisualScanResult | null>(null);

  private mediaStream: MediaStream | null = null;
  private reader: FileReader | null = null;
  // Eine verspätete Kamerafreigabe oder Analyse gehört nur zur ursprünglichen Auswahl.
  private requestId = 0;

  selectSource(source: string): void {
    if (source !== 'camera' && source !== 'upload') return;
    this.cancelPending();
    this.activeTab.set(source);
    this.errorMessage.set(null);
    this.previewImage.set(null);
    this.scanResult.set(null);
    if (source === 'camera') void this.startCamera();
  }

  private async startCamera(): Promise<void> {
    const requestId = this.requestId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (requestId !== this.requestId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.mediaStream = stream;
      const video = this.video.nativeElement;
      video.srcObject = stream;
      await video.play();
      if (requestId === this.requestId) this.isCameraActive.set(true);
    } catch {
      if (requestId !== this.requestId) return;
      this.cancelPending();
      this.errorMessage.set(
        'Kamerazugriff wurde abgelehnt oder ist auf diesem Gerät nicht verfügbar.',
      );
    }
  }

  private cancelPending(): void {
    this.requestId++;
    this.reader?.abort();
    this.reader = null;
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
      this.video.nativeElement.srcObject = null;
    }
    this.isCameraActive.set(false);
    this.isAnalyzing.set(false);
  }

  capturePhoto(): void {
    if (!this.isCameraActive()) return;
    const video = this.video.nativeElement;
    const canvas = this.canvas.nativeElement;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const context = canvas.getContext('2d');
    if (!context) {
      this.cancelPending();
      this.errorMessage.set('Das Foto konnte nicht aufgenommen werden.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    void this.analyzeCapturedImage(canvas.toDataURL('image/jpeg', 0.85), 'camera_capture.jpg');
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.cancelPending();
    this.errorMessage.set(null);
    input.value = '';
    const reader = new FileReader();
    this.reader = reader;
    reader.onload = () => {
      if (reader === this.reader && typeof reader.result === 'string') {
        void this.analyzeCapturedImage(reader.result, file.name);
      }
    };
    reader.onerror = () => {
      if (reader === this.reader) this.errorMessage.set('Das Foto konnte nicht geladen werden.');
    };
    reader.readAsDataURL(file);
  }

  private async analyzeCapturedImage(imageSrc: string, filename: string): Promise<void> {
    this.cancelPending();
    const requestId = this.requestId;
    this.previewImage.set(imageSrc);
    this.isAnalyzing.set(true);
    this.focusAfterRender('[data-scan-preview]');
    try {
      const result = await this.aiService.analyzeImage(imageSrc, filename);
      if (requestId === this.requestId)
        this.scanResult.set({ ...result, previewImageUrl: imageSrc });
    } catch (error) {
      if (requestId !== this.requestId) return;
      this.logger.error('Fotoanalyse fehlgeschlagen', error);
      this.errorMessage.set('Das Foto konnte nicht analysiert werden.');
    } finally {
      if (requestId === this.requestId) this.isAnalyzing.set(false);
    }
  }

  resetScan(source = this.activeTab()): void {
    this.selectSource(source);
    this.focusAfterRender('[role="tab"][aria-selected="true"]');
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  applyResult(): void {
    const result = this.scanResult();
    if (!result || this.isAnalyzing()) return;
    this.productDetected.emit(result);
    this.close();
  }

  close(): void {
    this.cancelPending();
    this.closed.emit();
  }

  ngOnDestroy(): void {
    this.cancelPending();
  }
}
