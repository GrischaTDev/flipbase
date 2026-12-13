import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { LucideCheck } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import {
  EMPTY_VINTED_MEDIA_USAGE,
  formatMediaStorageSize,
  isAiMediaSource,
  mediaSourceBadgeLabel,
  type VintedMediaAsset,
  type VintedMediaFilter,
  type VintedMediaUsage,
} from '../../models/vinted-media-library';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';

import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
export interface VintedMediaPickerResult {
  readonly files: readonly File[];
  readonly includesAi: boolean;
}

@Component({
  selector: 'app-vinted-media-picker-modal',
  imports: [
    SegmentedChoiceComponent,
    ButtonComponent,
    DatePipe,
    ModalShellComponent,
    NoticeBannerComponent,
  ],
  templateUrl: './vinted-media-picker-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedMediaPickerModalComponent {
  readonly workspaceId = input.required<string>();
  readonly maxSelectable = input(20);
  readonly initialFilter = input<VintedMediaFilter>('all');

  readonly confirmed = output<VintedMediaPickerResult>();
  readonly dismissed = output<void>();

  private readonly api = inject(VintedMediaLibraryService);

  protected readonly checkIcon = LucideCheck;
  protected readonly loading = signal(false);
  protected readonly applying = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly items = signal<readonly VintedMediaAsset[]>([]);
  protected readonly usage = signal<VintedMediaUsage>(EMPTY_VINTED_MEDIA_USAGE);
  protected readonly filter = signal<VintedMediaFilter>('all');
  protected readonly selectedOrder = signal<readonly string[]>([]);

  protected readonly filteredItems = computed(() => {
    const mode = this.filter();
    const all = this.items();
    if (mode === 'ai') return all.filter((item) => isAiMediaSource(item.source));
    if (mode === 'upload') return all.filter((item) => item.source === 'upload');
    return all;
  });

  protected readonly selectedAssets = computed(() => {
    const byId = new Map(this.items().map((item) => [item.id, item]));
    return this.selectedOrder().flatMap((id) => byId.get(id) ?? []);
  });

  protected readonly canAddMore = computed(
    () => this.selectedOrder().length < Math.max(1, this.maxSelectable()),
  );

  constructor() {
    effect(() => {
      const workspaceId = this.workspaceId();
      const initial = this.initialFilter();
      untracked(() => {
        this.filter.set(initial);
        void this.load(workspaceId);
      });
    });
  }

  protected async load(workspaceId: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const snapshot = await this.api.load(workspaceId);
      this.items.set(snapshot.items);
      this.usage.set(snapshot.usage);
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Die Mediathek konnte nicht geladen werden.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  protected setFilter(next: VintedMediaFilter): void {
    this.filter.set(next);
  }

  protected selectionNumber(id: string): number {
    const index = this.selectedOrder().indexOf(id);
    return index >= 0 ? index + 1 : 0;
  }

  protected toggleSelect(id: string): void {
    if (this.applying()) return;
    this.selectedOrder.update((current) => {
      if (current.includes(id)) return current.filter((entry) => entry !== id);
      if (current.length >= Math.max(1, this.maxSelectable())) return current;
      return [...current, id];
    });
  }

  protected badgeLabel(item: VintedMediaAsset): string {
    return mediaSourceBadgeLabel(item.source);
  }

  protected isAi(item: VintedMediaAsset): boolean {
    return isAiMediaSource(item.source);
  }

  protected formatSize(bytes: number): string {
    return formatMediaStorageSize(bytes);
  }

  protected async confirm(): Promise<void> {
    const assets = this.selectedAssets();
    if (!assets.length || this.applying()) return;
    this.applying.set(true);
    this.error.set(null);
    try {
      const files: File[] = [];
      for (const asset of assets) {
        files.push(await this.api.downloadAsFile(asset));
      }
      this.confirmed.emit({
        files,
        includesAi: assets.some((asset) => isAiMediaSource(asset.source)),
      });
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Die ausgewählten Bilder konnten nicht übernommen werden.',
      );
    } finally {
      this.applying.set(false);
    }
  }

  protected close(): void {
    if (!this.applying()) this.dismissed.emit();
  }
}
