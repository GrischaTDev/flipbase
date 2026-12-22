import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import {
  LucideArrowLeft,
  LucideCheck,
  LucideFolder,
  LucideFolderInput,
  LucideFolderPlus,
  LucideImage,
  LucidePencil,
  LucidePlus,
  LucideSparkles,
  LucideTrash2,
  LucideUpload,
} from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSearchInputComponent } from '../../../../shared/components/custom-search-input/custom-search-input.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import {
  EMPTY_VINTED_MEDIA_USAGE,
  VINTED_MEDIA_FOLDER_NAME_MAX_LENGTH,
  filterFolderMediaItems,
  filterLooseMediaItems,
  filterMediaFolders,
  formatMediaStorageSize,
  mediaUsagePercent,
  normalizeMediaFolderName,
  type VintedMediaAsset,
  type VintedMediaFilter,
  type VintedMediaFolder,
  type VintedMediaUsage,
} from '../../models/vinted-media-library';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { MarketplaceApiError } from '../../services/marketplace-api.service';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import {
  VINTED_MEDIA_DRAG_MIME,
  VintedMediaFolderCardComponent,
  readDraggedMediaAssetIds,
} from './vinted-media-folder-card.component';
import { VintedMediaPreviewComponent, watchMediaPreviews } from './vinted-media-preview.component';

const MAX_LISTING_PHOTOS = 20;

@Component({
  selector: 'app-vinted-media-library',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CustomSearchInputComponent,
    DatePipe,
    ModalShellComponent,
    NoticeBannerComponent,
    ReactiveFormsModule,
    SegmentedChoiceComponent,
    TextFieldComponent,
    VintedMediaFolderCardComponent,
    VintedMediaPreviewComponent,
  ],
  templateUrl: './vinted-media-library.component.html',
  styleUrl: './vinted-media-library.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 space-y-4' },
})
export class VintedMediaLibraryComponent {
  private readonly auth = inject(AuthService);
  private readonly userId = computed(() => this.auth.currentUser()?.id);
  private readonly destroyRef = inject(DestroyRef);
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
    folder: LucideFolder,
    folderPlus: LucideFolderPlus,
    folderMove: LucideFolderInput,
    back: LucideArrowLeft,
    rename: LucidePencil,
  };

  protected readonly maxFolderNameLength = VINTED_MEDIA_FOLDER_NAME_MAX_LENGTH;
  protected readonly workspaceId = computed(() => {
    const workspace = this.workspace.currentWorkspace();
    return this.canManage() && workspace && !workspace.archived_at ? workspace.id : null;
  });
  protected readonly canManage = computed(() => this.store.canManage());
  protected readonly loading = signal(false);
  protected readonly uploading = signal(false);
  protected readonly deleting = signal(false);
  protected readonly savingFolder = signal(false);
  protected readonly movingAssets = signal(false);
  protected readonly dragOver = signal(false);
  protected readonly rootBreadcrumbDragOver = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly folders = signal<readonly VintedMediaFolder[]>([]);
  protected readonly items = signal<readonly VintedMediaAsset[]>([]);
  protected readonly usage = signal<VintedMediaUsage>(EMPTY_VINTED_MEDIA_USAGE);
  protected readonly filter = signal<VintedMediaFilter>('all');
  protected readonly searchQuery = signal('');
  protected readonly currentFolderId = signal<string | null>(null);
  protected readonly selectedIds = signal<ReadonlySet<string>>(new Set());

  protected readonly folderModalMode = signal<'create' | 'rename' | null>(null);
  protected readonly editingFolderId = signal<string | null>(null);
  protected readonly folderModalMoveSelection = signal(false);
  protected readonly folderNameError = signal<string | null>(null);
  protected readonly folderNameControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(VINTED_MEDIA_FOLDER_NAME_MAX_LENGTH)],
  });
  protected readonly folderForm = new FormGroup({
    name: this.folderNameControl,
  });
  protected readonly moveModalOpen = signal(false);

  protected readonly busy = computed(
    () => this.uploading() || this.deleting() || this.savingFolder() || this.movingAssets(),
  );
  protected readonly usagePercent = computed(() => mediaUsagePercent(this.usage()));
  protected readonly formattedUsed = computed(() => formatMediaStorageSize(this.usage().usedBytes));
  protected readonly formattedLimit = computed(() =>
    formatMediaStorageSize(this.usage().limitBytes),
  );
  protected readonly quotaFull = computed(
    () => this.usage().usedBytes >= this.usage().limitBytes && this.usage().limitBytes > 0,
  );
  protected readonly quotaWarning = computed(() => !this.quotaFull() && this.usagePercent() >= 80);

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

  protected readonly currentFolderItems = computed(() => {
    const opened = this.currentFolder();
    return opened ? this.itemsForFolder(opened.id) : [];
  });

  protected readonly canUploadHere = computed(
    () => this.canManage() && this.currentFolder()?.kind !== 'ai_listing',
  );

  protected readonly canCreateFolderHere = computed(
    () => this.canManage() && !this.currentFolder() && this.filter() !== 'ai',
  );

  protected readonly selectedItems = computed(() => {
    const chosen = this.selectedIds();
    return this.items().filter((item) => chosen.has(item.id));
  });

  protected readonly selectedCount = computed(() => this.selectedItems().length);

  private loadGeneration = 0;

  constructor() {
    watchMediaPreviews(this.items, () => [
      ...this.visibleFolders().flatMap((folder) => this.itemsForFolder(folder.id).slice(0, 4)),
      ...this.visibleItems(),
    ]);
    effect(() => {
      const workspaceId = this.workspaceId();
      this.userId();
      this.workspace.readContext?.();
      untracked(() => {
        this.currentFolderId.set(null);
        this.folderModalMode.set(null);
        this.selectedIds.set(new Set());
        this.moveModalOpen.set(false);
        void this.reload(workspaceId);
      });
    });
  }

  protected async reload(workspaceId = this.workspaceId()): Promise<void> {
    if (this.destroyRef.destroyed || workspaceId !== this.workspaceId()) return;
    const generation = ++this.loadGeneration;
    const userId = this.userId();
    const access = this.workspace.readContext?.();
    const current = () =>
      !this.destroyRef.destroyed &&
      generation === this.loadGeneration &&
      workspaceId === this.workspaceId() &&
      userId === this.userId() &&
      access === this.workspace.readContext?.();
    this.error.set(null);
    if (!workspaceId || !userId) {
      this.folders.set([]);
      this.items.set([]);
      this.usage.set(EMPTY_VINTED_MEDIA_USAGE);
      this.selectedIds.set(new Set());
      this.currentFolderId.set(null);
      this.loading.set(false);
      return;
    }
    const cached = this.workspaceCache.getMediaLibrary(userId, workspaceId);
    if (cached) {
      this.folders.set(cached.folders ?? []);
      this.items.set(this.api.cachedItems(cached.items));
      this.usage.set(cached.usage);
      this.loading.set(false);
    } else {
      this.folders.set([]);
      this.items.set([]);
      this.usage.set(EMPTY_VINTED_MEDIA_USAGE);
      this.loading.set(true);
    }
    try {
      if (this.busy()) this.workspaceCache.invalidateRead(['media', workspaceId]);
      const snapshot = await this.api.load(workspaceId);
      if (!current()) return;
      const folders = snapshot.folders ?? [];
      this.workspaceCache.setMediaLibrary(userId, workspaceId, { ...snapshot, folders });
      this.folders.set(folders);
      this.items.set(snapshot.items);
      this.usage.set(snapshot.usage);
      const existingFolderIds = new Set(folders.map((folder) => folder.id));
      if (this.currentFolderId() && !existingFolderIds.has(this.currentFolderId()!)) {
        this.currentFolderId.set(null);
      }
      const existingIds = new Set(snapshot.items.map((item) => item.id));
      this.selectedIds.update(
        (current) => new Set([...current].filter((id) => existingIds.has(id))),
      );
    } catch (error) {
      if (!current()) return;
      if (error instanceof MarketplaceApiError && error.code === 'forbidden')
        this.store.revokeAccess();
      else if (cached) this.toast.error('Mediathek konnte nicht aktualisiert werden.');
      else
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
    this.rootBreadcrumbDragOver.set(false);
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

  protected selectAllInFolder(folderId: string): void {
    const folderItems = this.itemsForFolder(folderId);
    if (!folderItems.length) return;
    this.selectedIds.update((current) => {
      const next = new Set(current);
      for (const item of folderItems) next.add(item.id);
      return next;
    });
    const folderName = this.folders().find((f) => f.id === folderId)?.name;
    this.toast.success(
      folderName
        ? `${folderItems.length} Bilder aus „${folderName}“ ausgewählt.`
        : `${folderItems.length} Bilder ausgewählt.`,
    );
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
    if (files.length) void this.uploadFiles(files, this.currentFolderId());
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.busy() && !this.quotaFull() && this.canUploadHere()) this.dragOver.set(true);
  }

  protected onDragLeave(): void {
    this.dragOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    if (this.busy() || this.quotaFull() || !this.canUploadHere()) return;
    const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
      file.type.startsWith('image/'),
    );
    if (files.length) void this.uploadFiles(files, this.currentFolderId());
  }

  protected onAssetDragStart(event: DragEvent, assetId: string): void {
    if (!this.canManage() || this.busy() || !event.dataTransfer) return;
    const chosen = this.selectedIds();
    const ids = chosen.has(assetId) && chosen.size > 1 ? Array.from(chosen) : [assetId];
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(VINTED_MEDIA_DRAG_MIME, JSON.stringify(ids));
  }

  protected onRootBreadcrumbDragOver(event: DragEvent): void {
    if (!this.canManage() || this.busy()) return;
    const types = Array.from(event.dataTransfer?.types ?? []);
    if (!types.includes(VINTED_MEDIA_DRAG_MIME)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.rootBreadcrumbDragOver.set(true);
  }

  protected onRootBreadcrumbDragLeave(): void {
    this.rootBreadcrumbDragOver.set(false);
  }

  protected onRootBreadcrumbDrop(event: DragEvent): void {
    this.rootBreadcrumbDragOver.set(false);
    if (!this.canManage() || this.busy()) return;
    const ids = readDraggedMediaAssetIds(event.dataTransfer);
    if (!ids.length) return;
    event.preventDefault();
    void this.moveAssetsToFolder(ids, null);
  }

  protected async uploadFiles(
    files: readonly File[],
    targetFolderId: string | null = this.currentFolderId(),
  ): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || !this.canManage() || this.busy() || !files.length) return;
    this.uploading.set(true);
    this.error.set(null);
    let uploaded = 0;
    try {
      for (const file of files) {
        await this.api.save(workspaceId, file, {
          source: 'upload',
          label: file.name,
          folderId: targetFolderId,
        });
        uploaded++;
      }
      const folderName = targetFolderId
        ? this.folders().find((f) => f.id === targetFolderId)?.name
        : null;
      this.toast.success(
        folderName
          ? `${uploaded} ${uploaded === 1 ? 'Foto' : 'Fotos'} in „${folderName}“ gespeichert.`
          : uploaded === 1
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

  protected openCreateFolderModal(moveSelectionAfter = false): void {
    if (!this.canManage() || this.busy()) return;
    this.folderNameError.set(null);
    this.editingFolderId.set(null);
    this.folderModalMoveSelection.set(moveSelectionAfter);
    this.folderNameControl.setValue('');
    this.folderModalMode.set('create');
  }

  protected openRenameFolderModal(folder: VintedMediaFolder): void {
    if (!this.canManage() || this.busy() || folder.kind === 'ai_listing') return;
    this.folderNameError.set(null);
    this.editingFolderId.set(folder.id);
    this.folderModalMoveSelection.set(false);
    this.folderNameControl.setValue(folder.name);
    this.folderModalMode.set('rename');
  }

  protected closeFolderModal(): void {
    if (this.savingFolder()) return;
    this.folderModalMode.set(null);
    this.editingFolderId.set(null);
    this.folderModalMoveSelection.set(false);
    this.folderNameError.set(null);
  }

  protected canSaveFolder(): boolean {
    const name = normalizeMediaFolderName(this.folderNameControl.value);
    return (
      !!name &&
      this.folderForm.valid &&
      !this.savingFolder() &&
      this.canManage() &&
      (this.folderModalMode() === 'create' ||
        this.folders().some(
          (folder) =>
            folder.id === this.editingFolderId() && normalizeMediaFolderName(folder.name) !== name,
        ))
    );
  }

  protected async submitFolderModal(): Promise<void> {
    const workspaceId = this.workspaceId();
    const mode = this.folderModalMode();
    if (!workspaceId || !mode || !this.canSaveFolder()) return;

    const normalized = normalizeMediaFolderName(this.folderNameControl.value);

    this.savingFolder.set(true);
    this.folderNameError.set(null);
    try {
      if (mode === 'rename') {
        const folderId = this.editingFolderId();
        if (!folderId) return;
        const updated = await this.api.renameFolder(workspaceId, folderId, normalized);
        this.folderModalMode.set(null);
        this.editingFolderId.set(null);
        this.toast.success(`Ordner in „${updated.name}“ umbenannt.`);
        await this.reload(workspaceId);
        return;
      }

      const created = await this.api.createFolder(workspaceId, normalized, 'custom');
      const shouldMove = this.folderModalMoveSelection() && this.selectedCount() > 0;
      const moveIds = shouldMove ? Array.from(this.selectedIds()) : [];
      this.folderModalMode.set(null);
      this.folderModalMoveSelection.set(false);
      if (moveIds.length) {
        await this.api.moveManyToFolder(workspaceId, moveIds, created.id);
        this.selectedIds.set(new Set());
        this.toast.success(
          `Ordner „${created.name}“ angelegt und ${moveIds.length} ${
            moveIds.length === 1 ? 'Bild' : 'Bilder'
          } verschoben.`,
        );
      } else {
        this.toast.success(`Ordner „${created.name}“ angelegt.`);
      }
      await this.reload(workspaceId);
    } catch (error) {
      this.folderNameError.set(
        error instanceof Error ? error.message : 'Der Ordner konnte nicht gespeichert werden.',
      );
    } finally {
      this.savingFolder.set(false);
    }
  }

  protected async deleteFolder(folder: VintedMediaFolder): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || !this.canManage() || this.busy() || folder.kind === 'ai_listing') return;
    const count = this.itemsForFolder(folder.id).length;
    const confirmed = await this.confirm.frage({
      titel: `Ordner „${folder.name}“ entfernen?`,
      text:
        count > 0
          ? `Der Ordner wird entfernt. Die ${count} enthaltenen Bilder bleiben in deiner Mediathek erhalten.`
          : 'Der leere Ordner wird aus deiner Mediathek entfernt.',
      bestaetigenText: 'Ordner entfernen',
      abbrechenText: 'Abbrechen',
      gefahr: false,
    });
    if (!confirmed) return;

    this.savingFolder.set(true);
    this.error.set(null);
    try {
      await this.api.deleteFolder(workspaceId, folder.id);
      if (this.currentFolderId() === folder.id) {
        this.currentFolderId.set(null);
      }
      this.toast.success(`Ordner „${folder.name}“ entfernt.`);
      await this.reload(workspaceId);
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Der Ordner konnte nicht entfernt werden.',
      );
    } finally {
      this.savingFolder.set(false);
    }
  }

  protected openMoveModal(): void {
    if (!this.canManage() || this.busy() || !this.selectedCount()) return;
    this.moveModalOpen.set(true);
  }

  protected closeMoveModal(): void {
    if (!this.movingAssets()) this.moveModalOpen.set(false);
  }

  protected createFolderFromMoveModal(): void {
    this.moveModalOpen.set(false);
    this.openCreateFolderModal(true);
  }

  protected async moveSelectedToFolder(targetFolderId: string | null): Promise<void> {
    const ids = Array.from(this.selectedIds());
    if (!ids.length) return;
    this.moveModalOpen.set(false);
    await this.moveAssetsToFolder(ids, targetFolderId);
    this.selectedIds.set(new Set());
  }

  protected async moveAssetsToFolder(
    assetIds: readonly string[],
    targetFolderId: string | null,
  ): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || !this.canManage() || this.busy() || !assetIds.length) return;
    const byId = new Map(this.items().map((item) => [item.id, item]));
    const changedIds = assetIds.filter((id) => {
      const asset = byId.get(id);
      return asset && asset.folderId !== targetFolderId;
    });
    if (!changedIds.length) return;

    this.movingAssets.set(true);
    this.error.set(null);
    try {
      await this.api.moveManyToFolder(workspaceId, changedIds, targetFolderId);
      const targetName = targetFolderId
        ? this.folders().find((f) => f.id === targetFolderId)?.name
        : null;
      this.toast.success(
        targetName
          ? `${changedIds.length} ${changedIds.length === 1 ? 'Bild' : 'Bilder'} in „${targetName}“ verschoben.`
          : `${changedIds.length} ${changedIds.length === 1 ? 'Bild' : 'Bilder'} aus dem Ordner gelöst.`,
      );
      await this.reload(workspaceId);
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Die ausgewählten Bilder konnten nicht verschoben werden.',
      );
    } finally {
      this.movingAssets.set(false);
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
