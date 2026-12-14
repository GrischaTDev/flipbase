import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  LucideCheck,
  LucideImage,
  LucidePlus,
  LucideSparkles,
  LucideTrash2,
  LucideUpload,
} from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import {
  EMPTY_VINTED_MEDIA_USAGE,
  formatMediaStorageSize,
  isAiMediaSource,
  mediaUsagePercent,
  type VintedMediaAsset,
  type VintedMediaFilter,
  type VintedMediaUsage,
} from '../../models/vinted-media-library';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import { VintedMediaPreviewComponent } from './vinted-media-preview.component';

const MAX_LISTING_PHOTOS = 20;

@Component({
  selector: 'app-vinted-media-library',
  imports: [
    VintedMediaPreviewComponent,
    SegmentedChoiceComponent,
    ButtonComponent,
    CardComponent,
    DatePipe,
    NoticeBannerComponent,
  ],
  templateUrl: './vinted-media-library.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 space-y-4' },
})
export class VintedMediaLibraryComponent {
  private readonly auth = inject(AuthService, { optional: true });
  private readonly workspace = inject(WorkspaceService);
  private readonly store = inject(MarketplaceAccountStore);
  private readonly api = inject(VintedMediaLibraryService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly icons = {
    upload: LucideUpload,
    trash: LucideTrash2,
    create: LucidePlus,
    ai: LucideSparkles,
    image: LucideImage,
    check: LucideCheck,
  };

  protected readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);
  protected readonly canManage = computed(() => this.store.canManage());
  protected readonly loading = signal(false);
  protected readonly uploading = signal(false);
  protected readonly deleting = signal(false);
  protected readonly dragOver = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly items = signal<readonly VintedMediaAsset[]>([]);
  protected readonly usage = signal<VintedMediaUsage>(EMPTY_VINTED_MEDIA_USAGE);
  protected readonly filter = signal<VintedMediaFilter>('all');
  protected readonly selectedIds = signal<ReadonlySet<string>>(new Set());

  protected readonly busy = computed(() => this.uploading() || this.deleting());
  protected readonly usagePercent = computed(() => mediaUsagePercent(this.usage()));
  protected readonly formattedUsed = computed(() => formatMediaStorageSize(this.usage().usedBytes));
  protected readonly formattedLimit = computed(() =>
    formatMediaStorageSize(this.usage().limitBytes),
  );
  protected readonly quotaFull = computed(
    () => this.usage().usedBytes >= this.usage().limitBytes && this.usage().limitBytes > 0,
  );
  protected readonly quotaWarning = computed(() => !this.quotaFull() && this.usagePercent() >= 80);

  protected readonly filteredItems = computed(() => {
    const mode = this.filter();
    const all = this.items();
    if (mode === 'ai') return all.filter((item) => isAiMediaSource(item.source));
    if (mode === 'upload') return all.filter((item) => item.source === 'upload');
    return all;
  });

  protected readonly selectedItems = computed(() => {
    const chosen = this.selectedIds();
    return this.items().filter((item) => chosen.has(item.id));
  });

  protected readonly selectedCount = computed(() => this.selectedItems().length);

  private loadGeneration = 0;

  constructor() {
    effect(() => {
      const workspaceId = this.workspaceId();
      untracked(() => void this.reload(workspaceId));
    });
  }

  protected async reload(workspaceId = this.workspaceId()): Promise<void> {
    const generation = ++this.loadGeneration;
    this.error.set(null);
    if (!workspaceId) {
      this.items.set([]);
      this.usage.set(EMPTY_VINTED_MEDIA_USAGE);
      this.selectedIds.set(new Set());
      return;
    }
    const userId = this.auth?.currentUser?.()?.id ?? '__anonymous__';
    const cached = this.workspaceCache.getMediaLibrary(userId, workspaceId);
    if (cached) {
      this.items.set(cached.items);
      this.usage.set(cached.usage);
      this.loading.set(false);
    } else {
      this.loading.set(true);
    }
    try {
      const snapshot = await this.api.load(workspaceId);
      if (generation !== this.loadGeneration) return;
      this.workspaceCache.setMediaLibrary(userId, workspaceId, snapshot);
      this.items.set(snapshot.items);
      this.usage.set(snapshot.usage);
      const existingIds = new Set(snapshot.items.map((item) => item.id));
      this.selectedIds.update(
        (current) => new Set([...current].filter((id) => existingIds.has(id))),
      );
    } catch (error) {
      if (generation === this.loadGeneration && !cached) {
        this.error.set(
          error instanceof Error ? error.message : 'Die Mediathek konnte nicht geladen werden.',
        );
      }
    } finally {
      if (generation === this.loadGeneration) this.loading.set(false);
    }
  }

  protected setFilter(next: VintedMediaFilter): void {
    this.filter.set(next);
  }

  protected isSelected(id: string): boolean {
    return this.selectedIds().has(id);
  }

  protected toggleSelect(id: string): void {
    this.selectedIds.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected clearSelection(): void {
    this.selectedIds.set(new Set());
  }

  protected formatSize(bytes: number): string {
    return formatMediaStorageSize(bytes);
  }

  protected onFileInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length) void this.uploadFiles(files);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.busy() && !this.quotaFull() && this.canManage()) this.dragOver.set(true);
  }

  protected onDragLeave(): void {
    this.dragOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    if (this.busy() || this.quotaFull() || !this.canManage()) return;
    const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
      file.type.startsWith('image/'),
    );
    if (files.length) void this.uploadFiles(files);
  }

  protected async uploadFiles(files: readonly File[]): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || !this.canManage() || this.busy() || !files.length) return;
    this.uploading.set(true);
    this.error.set(null);
    let uploaded = 0;
    try {
      for (const file of files) {
        await this.api.save(workspaceId, file, { source: 'upload', label: file.name });
        uploaded++;
      }
      this.toast.success(
        uploaded === 1
          ? '1 Foto in der Vinted-Mediathek gespeichert.'
          : `${uploaded} Fotos in der Vinted-Mediathek gespeichert.`,
      );
      await this.reload(workspaceId);
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Mindestens ein Foto konnte nicht hochgeladen werden.',
      );
      if (uploaded > 0) await this.reload(workspaceId);
    } finally {
      this.uploading.set(false);
    }
  }

  protected async deleteSelected(): Promise<void> {
    const workspaceId = this.workspaceId();
    const targets = this.selectedItems();
    if (!workspaceId || !targets.length || this.busy() || !this.canManage()) return;
    const confirmed = await this.confirm.frage({
      titel:
        targets.length === 1 ? 'Bild aus Mediathek löschen?' : `${targets.length} Bilder löschen?`,
      text: 'Die ausgewählten Bilder werden dauerhaft aus deiner Vinted-Mediathek entfernt und geben sofort Speicherplatz frei. Bereits veröffentlichte Inserate bleiben unverändert.',
      bestaetigenText: 'Löschen',
      abbrechenText: 'Abbrechen',
      gefahr: true,
    });
    if (!confirmed) return;

    this.deleting.set(true);
    this.error.set(null);
    try {
      await this.api.removeMany(workspaceId, targets);
      this.selectedIds.set(new Set());
      this.toast.success(
        targets.length === 1
          ? '1 Bild gelöscht.'
          : `${targets.length} Bilder aus der Mediathek gelöscht.`,
      );
      await this.reload(workspaceId);
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Die Bilder konnten nicht gelöscht werden.',
      );
    } finally {
      this.deleting.set(false);
    }
  }

  protected startNewListingWithSelection(): void {
    const chosen = this.selectedItems().slice(0, MAX_LISTING_PHOTOS);
    if (!chosen.length) return;
    if (this.selectedItems().length > MAX_LISTING_PHOTOS) {
      this.toast.info(`Für ein Inserat werden die ersten ${MAX_LISTING_PHOTOS} Bilder übernommen.`);
    }
    this.api.stageForNewListing(chosen);
    void this.router.navigate(['/marketplaces/vinted/listings/new']);
  }
}
