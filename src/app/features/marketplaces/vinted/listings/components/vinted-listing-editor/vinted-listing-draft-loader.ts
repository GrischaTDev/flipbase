import { inject } from '@angular/core';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import {
  vintedListingSourceContent,
  VintedListingRelistPlanNavigation,
  VintedListingCopyNavigation,
} from '../../models/vinted-listing-source';
import { VintedListingOriginalPhotoService } from '../../../photos/services/vinted-listing-original-photo.service';
import { VintedSoldItemCopyService } from '../../services/vinted-sold-item-copy.service';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { MarketplaceApiService } from '../../../../shared/services/marketplace-api.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
import {
  readVintedEditableDraft,
  type VintedEditableDraft,
} from '../../services/vinted-editable-draft';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import type { VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import type { VintedListingPhotoStudio } from './vinted-listing-photo-studio';
import type { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';
import type { VintedListingRelistSchedule } from './vinted-listing-relist-schedule';

export class VintedListingDraftLoader {
  private readonly jobsApi = inject(VintedListingJobService);
  private readonly store = inject(MarketplaceAccountStore);
  private readonly toast = inject(ToastService);
  private readonly api = inject(VintedListingDraftService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly marketplaceApi = inject(MarketplaceApiService);
  private readonly originals = inject(VintedListingOriginalPhotoService);
  private readonly soldItems = inject(VintedSoldItemCopyService);

  constructor(
    private readonly session: VintedListingEditorSession,
    private readonly fields: VintedListingDraftFields,
    private readonly photos: VintedListingDraftPhotos,
    private readonly studio: VintedListingPhotoStudio,
    private readonly discount: VintedListingFavoriteDiscount,
    private readonly relist: VintedListingRelistSchedule,
  ) {}

  // Ein Konto- oder Routenwechsel verwirft noch ausstehende Antworten der vorherigen Ansicht.
  async load(context: string, generation: number, idOverride: string | null): Promise<void> {
    const workspaceId = this.session.workspaceId()!;
    this.relist.clearSourceBaseline();
    try {
      let plan: VintedListingJob | null = null;
      const routeJobId = this.session.params().get('jobId');
      if (routeJobId) {
        const navigation = this.session.navigationInfo;
        if (
          navigation instanceof VintedListingRelistPlanNavigation &&
          navigation.userId === this.session.auth.currentUser()?.id &&
          navigation.job.workspaceId === workspaceId &&
          navigation.job.id === routeJobId
        ) {
          plan = navigation.job;
        } else {
          const plans = await this.jobsApi.listWorkspaceRelistingPlans(workspaceId);
          if (!this.session.current(generation, context)) return;
          const found = plans.find(
            (candidate) => candidate.job.relistExternalId && candidate.job.id === routeJobId,
          );
          if (!found)
            throw new Error(
              'Das geplante Relisting wurde nicht gefunden oder ist bereits abgeschlossen.',
            );
          plan = found.job;
        }
        this.session.plannedJob.set(plan);
      }
      const id = idOverride ?? plan?.draftId ?? this.session.params().get('draftId');
      if (plan) {
        let paused = this.session.waitingPlan();
        if (!paused) {
          paused = await this.jobsApi.editPlan(plan, true);
          if (!this.session.current(generation, context)) {
            await this.jobsApi.editPlan(paused, false);
            return;
          }
          this.session.waitingPlan.set(paused);
        }
        this.relist.restoreTiming(paused);
      }
      if (!id && this.session.copyingSale()) {
        await this.loadSaleCopy(workspaceId, generation, context);
      } else if (!id && this.session.startedFromListing()) {
        await this.loadSourceListing(workspaceId, generation, context);
      } else if (id) {
        const key = vintedPreparedReadKeys.listingDraft(workspaceId, id);
        const read = () => readVintedEditableDraft(this.api, this.photos.imageApi, workspaceId, id);
        // Nach dem Speichern oder bei einem Konflikt zählt nur der neu gelesene Stand.
        const editable = idOverride
          ? await read()
          : (this.preparedReads.take<VintedEditableDraft>(key)?.value ??
            (await this.preparedReads.read(key, read)));
        if (!this.session.current(generation, context)) return;
        this.applyDraft(editable, !!plan);
      } else {
        this.selectInitialAccount(workspaceId);
        const staged = this.studio.mediaLibrary.consumeStagedForNewListing();
        if (staged.length) {
          const downloaded: File[] = [];
          for (const asset of staged.slice(0, 20)) {
            try {
              downloaded.push(await this.studio.mediaLibrary.downloadAsFile(asset));
            } catch {
              // Fehlende Einzelbilder überspringen, restliche übernehmen.
            }
            if (!this.session.current(generation, context)) return;
          }
          if (downloaded.length) {
            this.studio.addMediaLibraryPhotos({ files: downloaded, includesAi: false });
          }
        }
      }
    } catch (error) {
      if (this.session.current(generation, context))
        this.session.loadError.set(
          error instanceof Error ? error.message : 'Der Entwurf konnte nicht geladen werden.',
        );
    }
    if (!this.session.current(generation, context)) return;
    this.session.loading.set(false);
    const revisionBeforeCategories = this.session.changed();
    await this.fields.reloadCategories();
    if (
      this.session.current(generation, context) &&
      this.session.relistingListing() &&
      !this.session.preparingSourcePhotos() &&
      this.session.changed() === revisionBeforeCategories
    ) {
      this.relist.rememberSourceBaseline();
    }
  }

  private async loadSaleCopy(
    workspaceId: string,
    generation: number,
    context: string,
  ): Promise<void> {
    const connectionId = this.session.query().get('connectionId');
    const account = this.store
      .connections()
      .find(
        (account) =>
          account.connectionId === connectionId &&
          account.workspaceId === workspaceId &&
          account.status === 'connected' &&
          account.executionMode === 'cloud',
      );
    if (!account || this.session.query().get('workspaceId') !== workspaceId)
      throw new Error('Wähle das verbundene Vinted-Konto dieses Verkaufs aus.');
    let copied = await this.soldItems.read(
      { workspaceId, connectionId: account.connectionId },
      this.session.query().get('copySaleId')!,
      this.session.query().get('copyItemId') ?? '',
    );
    if (!this.session.current(generation, context)) return;
    this.applySaleCopy(copied, account.connectionId, false);
    this.session.dirty.set(true);
    if (copied.needsCurrent) {
      this.session.loading.set(false);
      this.session.preparingSource.set(true);
      try {
        const token = this.session.auth.session()?.access_token;
        if (!token || !account.externalAccountId) throw new Error('Die Kontoverbindung fehlt.');
        copied = await this.soldItems.refresh(
          { workspaceId, connectionId: account.connectionId },
          this.session.query().get('copySaleId')!,
          this.session.query().get('copyItemId') ?? '',
          account.externalAccountId,
          token,
          copied,
        );
        if (!this.session.current(generation, context)) return;
        this.photos.releaseUrls();
        this.applySaleCopy(copied, account.connectionId, this.fields.form.controls.aiPhoto.value);
      } catch (error) {
        if (this.session.current(generation, context))
          this.session.error.set(
            error instanceof Error
              ? error.message
              : 'Der Verkaufsartikel konnte nicht vollständig geladen werden.',
          );
      } finally {
        if (this.session.current(generation, context)) this.session.preparingSource.set(false);
      }
    }
  }

  private applySaleCopy(
    copied: Awaited<ReturnType<VintedSoldItemCopyService['read']>>,
    connectionId: string,
    aiPhoto: boolean,
  ): void {
    this.session.copyPhotoError.set(copied.photoError ?? null);
    const content = { ...copied.content, aiPhoto };
    this.fields.referenceContent.set(content);
    this.fields.patch(content, connectionId);
    this.photos.images.set(copied.files.map((file) => this.photos.createPhoto(file)));
    this.session.changed.update((value) => value + 1);
  }

  private async loadSourceListing(
    workspaceId: string,
    generation: number,
    context: string,
  ): Promise<void> {
    const entryId = this.session.query().get('templateListingId');
    const connectionId = this.session.query().get('connectionId');
    const account = this.store
      .connections()
      .find(
        (account) =>
          account.workspaceId === workspaceId &&
          account.connectionId === connectionId &&
          account.marketplace === 'vinted',
      );
    if (!entryId || !account || this.session.query().get('workspaceId') !== workspaceId)
      throw new Error('Das Vinted-Konto dieser Vorlage ist nicht mehr verfügbar.');
    const matches = (entry: MarketplaceEntry) =>
      entry.id === entryId &&
      entry.workspaceId === workspaceId &&
      entry.connectionId === account.connectionId;
    const navigation = this.session.navigationInfo;
    const fromNavigation =
      navigation instanceof VintedListingCopyNavigation &&
      navigation.userId === this.session.auth.currentUser()?.id &&
      matches(navigation.entry);
    const entry = fromNavigation
      ? navigation.entry
      : await this.preparedReads.read(
          vintedPreparedReadKeys.publication(account.connectionId, entryId),
          () =>
            this.marketplaceApi.readPublication(
              { workspaceId, connectionId: account.connectionId },
              entryId,
            ),
        );
    if (!this.session.current(generation, context)) return;
    if (!entry || !matches(entry) || entry.publicationState === 'draft')
      throw new Error('Das gespeicherte Inserat konnte nicht als Vorlage geladen werden.');
    if (
      this.session.relistingListing() &&
      (!entry.externalId ||
        entry.publicationState !== 'active' ||
        account.status !== 'connected' ||
        account.accountBanned)
    )
      throw new Error(
        'Dieses Inserat lässt sich nicht neu einstellen, weil es bei Vinted nicht mehr aktiv oder das Konto nicht verbunden ist.',
      );
    this.session.sourceListing.set(entry);
    const description = this.store.cachedListingDescription(account.connectionId, entry);
    const content = { ...vintedListingSourceContent(entry, description), aiPhoto: false };
    this.fields.referenceContent.set(content);
    this.fields.patch(content, account.connectionId);
    this.session.dirty.set(true);
    this.session.changed.update((value) => value + 1);
    // Navigationsdaten können unvollständig sein oder abgelaufene signierte URLs enthalten.
    if (entry.externalId && (fromNavigation || entry.listingPhotosEdited)) {
      if (this.session.relistingListing()) this.relist.rememberSourceBaseline();
      void this.loadSourceListingPhotos(entry, description, generation, context);
    } else {
      this.photos.setListingSourcePhotos(this.photos.entryPhotos(entry));
      if (this.session.relistingListing()) this.relist.rememberSourceBaseline();
    }
  }

  private applyDraft({ draft, images }: VintedEditableDraft, editingPlan: boolean): void {
    this.session.draft.set(draft);
    this.discount.favoriteDiscountOverride.set(draft.favoriteDiscountPercent);
    this.fields.referenceContent.set(draft.content);
    this.fields.patch(
      draft.content,
      draft.connectionId ?? this.fields.onlyAccount()?.connectionId ?? null,
    );
    this.photos.restoreDraftPhotos(draft, images);
    if (editingPlan) {
      this.relist.rememberBaseline();
    }
  }

  // Das zuletzt geöffnete Konto darf nie still zum Zielkonto werden.
  private selectInitialAccount(workspaceId: string): void {
    const requestedId = this.session.route.snapshot.queryParamMap?.get('connectionId');
    const requestedWorkspace = this.session.route.snapshot.queryParamMap?.get('workspaceId');
    const requestedAccount =
      requestedId && requestedWorkspace === workspaceId
        ? this.store
            .connections()
            .find(
              (account) =>
                account.connectionId === requestedId && account.workspaceId === workspaceId,
            )
        : null;
    this.fields.form.controls.connectionId.setValue(
      requestedId
        ? (requestedAccount?.connectionId ?? null)
        : (this.fields.onlyAccount()?.connectionId ?? null),
      { emitEvent: false },
    );
    if (requestedId && !requestedAccount)
      this.session.error.set(
        'Das ausgewählte Vinted-Konto ist nicht mehr verfügbar. Wähle es erneut aus.',
      );
  }

  private async loadSourceListingPhotos(
    entry: MarketplaceEntry,
    description: string | null,
    generation: number,
    context: string,
  ): Promise<void> {
    const { workspaceId, connectionId, externalId } = entry;
    if (!externalId) return;
    const revision = this.session.changed();
    this.session.preparingSourcePhotos.set(true);
    try {
      const source = await this.preparedReads.read(
        vintedPreparedReadKeys.listingPhotoSource(connectionId, externalId),
        () => this.originals.readSource({ workspaceId, connectionId }, externalId, true),
      );
      if (!this.session.current(generation, context)) return;
      if (!source) {
        const photos = this.photos.entryPhotos(entry, entry.providerImageUrls);
        if (!photos.length && entry.listingPhotosEdited)
          throw new Error('Die Vorlage enthält keine Fotos. Du kannst Fotos hinzufügen.');
        const untouched = this.session.changed() === revision;
        this.photos.setListingSourcePhotos(photos);
        this.session.changed.update((value) => value + 1);
        if (untouched && this.session.relistingListing()) this.relist.rememberSourceBaseline();
        return;
      }
      const untouched = this.session.changed() === revision;
      if (!entry.listingContent && untouched) {
        const content = {
          ...vintedListingSourceContent({ ...entry, listingContent: source.content }, description),
          aiPhoto: false,
        };
        this.fields.referenceContent.set(content);
        this.fields.patch(content, this.fields.form.controls.connectionId.value);
      }
      const photos = await this.photos.imageApi.previews(source);
      if (!this.session.current(generation, context)) return;
      const stillUntouched = untouched && this.session.changed() === revision;
      this.photos.setListingSourcePhotos(photos);
      this.session.changed.update((value) => value + 1);
      if (stillUntouched && this.session.relistingListing()) this.relist.rememberSourceBaseline();
    } catch (error) {
      if (this.session.current(generation, context))
        this.toast.error(
          error instanceof Error
            ? error.message
            : 'Die Originalfotos konnten nicht geladen werden.',
        );
    } finally {
      if (this.session.current(generation, context)) this.session.preparingSourcePhotos.set(false);
    }
  }
}
