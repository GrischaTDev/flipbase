import { DatePipe } from '@angular/common';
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
import { LucideArrowLeft, LucideCheck } from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../../shared/components/custom-search-input/custom-search-input.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import {
  EMPTY_VINTED_MEDIA_USAGE,
  filterFolderMediaItems,
  filterLooseMediaItems,
  filterMediaFolders,
  formatMediaStorageSize,
  isAiMediaSource,
  type VintedMediaAsset,
  type VintedMediaFilter,
  type VintedMediaFolder,
  type VintedMediaUsage,
} from '../../models/vinted-media-library';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedMediaFolderCardComponent } from './vinted-media-folder-card.component';
import { VintedMediaPreviewComponent, watchMediaPreviews } from './vinted-media-preview.component';

export interface VintedMediaPickerResult {
  readonly files: readonly File[];
  readonly includesAi: boolean;
}

@Component({
  selector: 'app-vinted-media-picker-modal',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CustomSearchInputComponent,
    DatePipe,
    ModalShellComponent,
    NoticeBannerComponent,
    SegmentedChoiceComponent,
    VintedMediaFolderCardComponent,
    VintedMediaPreviewComponent,
  ],
  templateUrl: './vinted-media-picker-modal.component.html',
  styleUrl: './vinted-media-picker-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedMediaPickerModalComponent {
  readonly workspaceId = input.required<string>();
  readonly maxSelectable = input(20);
  readonly initialFilter = input<VintedMediaFilter>('all');

  readonly confirmed = output<VintedMediaPickerResult>();
  readonly dismissed = output<void>();

  private readonly api = inject(VintedMediaLibraryService);
  private readonly destroyRef = inject(DestroyRef);
  private loadGeneration = 0;

  protected readonly checkIcon = LucideCheck;
  protected readonly backIcon = LucideArrowLeft;
  protected readonly loading = signal(false);
  protected readonly applying = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly folders = signal<readonly VintedMediaFolder[]>([]);
  protected readonly items = signal<readonly VintedMediaAsset[]>([]);
  protected readonly usage = signal<VintedMediaUsage>(EMPTY_VINTED_MEDIA_USAGE);
  protected readonly filter = signal<VintedMediaFilter>('all');
  protected readonly searchQuery = signal('');
  protected readonly currentFolderId = signal<string | null>(null);
  protected readonly selectedOrder = signal<readonly string[]>([]);

  protected readonly currentFolder = computed(() => {
    const id = this.currentFolderId();
    if (!id) return null;
    return this.folders().find((folder) => folder.id === id) ?? null;
  });

  protected readonly folderItemsMap = computed(() => {
    const grouped = new Map<string, VintedMediaAsset[]>();
    for (const item of this.items()) {
      if (!item.folderId) continue;
      const bucket = grouped.get(item.folderId);
      if (bucket) bucket.push(item);
      else grouped.set(item.folderId, [item]);
    }
    return grouped;
  });

  protected readonly visibleFolders = computed(() =>
    this.currentFolder()
      ? []
      : filterMediaFolders(this.folders(), this.items(), this.filter(), this.searchQuery()),
  );

  protected readonly visibleItems = computed(() => {
    const opened = this.currentFolder();
    if (opened) {
      return filterFolderMediaItems(this.items(), opened.id, this.searchQuery());
    }
    return filterLooseMediaItems(this.items(), this.filter(), this.searchQuery());
  });

  protected readonly selectedAssets = computed(() => {
    const byId = new Map(this.items().map((item) => [item.id, item]));
    return this.selectedOrder().flatMap((id) => byId.get(id) ?? []);
  });

  protected readonly canAddMore = computed(
    () => this.selectedOrder().length < Math.max(1, this.maxSelectable()),
  );

  constructor() {
    watchMediaPreviews(this.items, () => [
      ...this.visibleFolders().flatMap((folder) => this.itemsForFolder(folder.id).slice(0, 4)),
      ...this.visibleItems(),
    ]);
    effect(() => {
      const workspaceId = this.workspaceId();
      const initial = this.initialFilter();
      untracked(() => {
        this.filter.set(initial);
        this.currentFolderId.set(null);
        this.items.set([]);
        this.folders.set([]);
        this.selectedOrder.set([]);
        this.usage.set(EMPTY_VINTED_MEDIA_USAGE);
        void this.load(workspaceId);
      });
    });
  }

  protected async load(workspaceId: string): Promise<void> {
    const generation = ++this.loadGeneration;
    const current = () =>
      generation === this.loadGeneration &&
      !this.destroyRef.destroyed &&
      this.workspaceId() === workspaceId;
    this.loading.set(true);
    this.error.set(null);
    try {
      const snapshot = await this.api.load(workspaceId);
      if (!current()) return;
      this.folders.set(snapshot.folders ?? []);
      this.items.set(snapshot.items);
      this.usage.set(snapshot.usage);
    } catch (error) {
      if (!current()) return;
      this.error.set(
        error instanceof Error ? error.message : 'Die Mediathek konnte nicht geladen werden.',
      );
    } finally {
      if (current()) this.loading.set(false);
    }
  }

  protected itemsForFolder(folderId: string): readonly VintedMediaAsset[] {
    return this.folderItemsMap().get(folderId) ?? [];
  }

  protected setFilter(next: VintedMediaFilter | null): void {
    if (!next) return;
    this.filter.set(next);
    this.currentFolderId.set(null);
  }

  protected setSearchQuery(next: string): void {
    this.searchQuery.set(next);
  }

  protected openFolder(folderId: string): void {
    this.currentFolderId.set(folderId);
  }

  protected closeCurrentFolder(): void {
    this.currentFolderId.set(null);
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

  protected selectAllInFolder(folderId: string): void {
    if (this.applying()) return;
    const limit = Math.max(1, this.maxSelectable());
    const folderItems = this.itemsForFolder(folderId);
    if (!folderItems.length) return;
    this.selectedOrder.update((current) => {
      const next = [...current];
      for (const item of folderItems) {
        if (next.length >= limit) break;
        if (!next.includes(item.id)) next.push(item.id);
      }
      return next;
    });
  }

  protected formatSize(bytes: number): string {
    return formatMediaStorageSize(bytes);
  }

  protected async confirm(): Promise<void> {
    const assets = this.selectedAssets();
    const generation = this.loadGeneration;
    if (!assets.length || this.applying()) return;
    this.applying.set(true);
    this.error.set(null);
    try {
      const files: File[] = [];
      for (const asset of assets) {
        files.push(await this.api.downloadAsFile(asset));
        if (
          this.destroyRef.destroyed ||
          generation !== this.loadGeneration ||
          asset.workspaceId !== this.workspaceId()
        )
          return;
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
