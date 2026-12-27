import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { LucideFolder, LucidePencil, LucideSparkles, LucideTrash2 } from '@lucide/angular';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { StoredImagePreviewDirective } from '../../../../../../shared/directives/stored-image-preview.directive';
import {
  vintedMediaPreview,
  type VintedMediaAsset,
  type VintedMediaFolder,
} from '../../models/vinted-media-library';

export const VINTED_MEDIA_DRAG_MIME = 'application/x-flipbase-vinted-media-ids';

export function readDraggedMediaAssetIds(dataTransfer: DataTransfer | null): readonly string[] {
  if (!dataTransfer) return [];
  const raw = dataTransfer.getData(VINTED_MEDIA_DRAG_MIME);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === 'string' && value.length > 0);
  } catch {
    return [];
  }
}

@Component({
  selector: 'app-vinted-media-folder-card',
  imports: [BadgeComponent, ButtonComponent, DatePipe, StoredImagePreviewDirective],
  templateUrl: './vinted-media-folder-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedMediaFolderCardComponent {
  readonly folder = input.required<VintedMediaFolder>();
  readonly items = input.required<readonly VintedMediaAsset[]>();
  readonly canManage = input(false);
  readonly droppable = input(false);
  readonly showSelectAction = input(true);

  readonly opened = output<void>();
  readonly selectAllRequested = output<void>();
  readonly renameRequested = output<void>();
  readonly deleteRequested = output<void>();
  readonly filesDropped = output<readonly File[]>();
  readonly assetsDropped = output<readonly string[]>();

  protected readonly preview = vintedMediaPreview;
  protected readonly icons = {
    folder: LucideFolder,
    ai: LucideSparkles,
    rename: LucidePencil,
    delete: LucideTrash2,
  };

  protected readonly dragOver = signal(false);
  private dragDepth = 0;

  protected readonly isAiFolder = computed(() => this.folder().kind === 'ai_listing');
  protected readonly previewSlots = computed<readonly (VintedMediaAsset | null)[]>(() => {
    const list = this.items();
    return [list[0] ?? null, list[1] ?? null, list[2] ?? null, list[3] ?? null];
  });
  protected readonly overflowCount = computed(() => Math.max(0, this.items().length - 4));

  protected onDragEnter(event: DragEvent): void {
    if (!this.canAcceptDrop(event)) return;
    event.preventDefault();
    this.dragDepth++;
    this.dragOver.set(true);
  }

  protected onDragOver(event: DragEvent): void {
    if (!this.canAcceptDrop(event)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = event.dataTransfer.types.includes(VINTED_MEDIA_DRAG_MIME)
        ? 'move'
        : 'copy';
    }
    this.dragOver.set(true);
  }

  protected onDragLeave(): void {
    if (this.dragDepth > 0) this.dragDepth--;
    if (this.dragDepth === 0) this.dragOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    this.dragDepth = 0;
    this.dragOver.set(false);
    if (!this.droppable() || !this.canManage()) return;

    const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
      file.type.startsWith('image/'),
    );
    if (files.length) {
      event.preventDefault();
      this.filesDropped.emit(files);
      return;
    }

    const draggedIds = readDraggedMediaAssetIds(event.dataTransfer);
    if (draggedIds.length) {
      event.preventDefault();
      this.assetsDropped.emit(draggedIds);
    }
  }

  private canAcceptDrop(event: DragEvent): boolean {
    if (!this.droppable() || !this.canManage()) return false;
    const types = Array.from(event.dataTransfer?.types ?? []);
    return types.includes('Files') || types.includes(VINTED_MEDIA_DRAG_MIME);
  }
}
