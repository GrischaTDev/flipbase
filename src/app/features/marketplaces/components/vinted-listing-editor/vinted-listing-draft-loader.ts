import { inject } from '@angular/core';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import {
  vintedListingSourceContent,
  VintedListingRelistNavigation,
  VintedListingRelistPlanNavigation,
  VintedListingTemplateNavigation,
} from '../../models/vinted-listing-source';
import { VintedListingOriginalPhotoService } from '../../services/vinted-listing-original-photo.service';
import { VintedSoldItemCopyService } from '../../services/vinted-sold-item-copy.service';
import type { MarketplaceEntry } from '../../models/marketplace-read.models';
import { MarketplaceApiService } from '../../services/marketplace-api.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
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
    try {
      let plan = this.session.plannedJob();
      const routeJobId = this.session.params().get('jobId');
      if (!plan && routeJobId) {
        const navigation = this.session.templateNavigation;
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
        this.session.routePlannedJob.set(plan);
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
      let source = this.session.source();
      const routeConnectionId = this.session.params().get('connectionId');
      const routeEntryId = this.session.params().get('entryId');
      if (!source && !id && routeConnectionId && routeEntryId) {
        const account = this.store
          .connections()
          .find(
            (candidate) =>
              candidate.workspaceId === workspaceId &&
              candidate.connectionId === routeConnectionId &&
              candidate.marketplace === 'vinted',
          );
        if (!account) throw new Error('Das Vinted-Konto dieses Inserats ist nicht mehr verfügbar.');
        const matches = (entry: MarketplaceEntry) =>
          entry.id === routeEntryId &&
          entry.workspaceId === workspaceId &&
          entry.connectionId === account.connectionId;
        const navigation = this.session.templateNavigation;
        const fromNavigation =
          navigation instanceof VintedListingRelistNavigation &&
          navigation.userId === this.session.auth.currentUser()?.id &&
          matches(navigation.entry);
        const entry = fromNavigation
          ? navigation.entry
          : await this.marketplaceApi.readPublication(
              { workspaceId, connectionId: account.connectionId },
              routeEntryId,
            );
        if (!this.session.current(generation, context)) return;
        if (!entry || !matches(entry) || !entry.externalId || entry.publicationState === 'draft')
          throw new Error('Das Inserat konnte nicht zum Relisten geladen werden.');
        source = { entry, mode: 'relist' };
        this.session.routeRelistSource.set(source);
      }
      if (!id && this.session.copyingSale()) {
        await this.loadSaleCopy(workspaceId, generation, context);
      } else if (!id && this.session.copyingListing()) {
        await this.loadTemplate(workspaceId, generation, context);
      } else if (source) {
        await this.loadRelistSource(source.entry, workspaceId, generation, context);
        return;
      } else if (id) {
        await this.loadDraft(id, !!plan, workspaceId, generation, context);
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
    await this.fields.reloadCategories();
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

  private async loadTemplate(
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
    const navigation = this.session.templateNavigation;
    const fromNavigation =
      navigation instanceof VintedListingTemplateNavigation &&
      navigation.userId === this.session.auth.currentUser()?.id &&
      matches(navigation.entry);
    const entry = fromNavigation
      ? navigation.entry
      : await this.marketplaceApi.readPublication(
          { workspaceId, connectionId: account.connectionId },
          entryId,
        );
    if (!this.session.current(generation, context)) return;
    if (!entry || !matches(entry) || entry.publicationState === 'draft')
      throw new Error('Das gespeicherte Inserat konnte nicht als Vorlage geladen werden.');
    if (
      this.session.replacingListing() &&
      (!entry.externalId ||
        entry.publicationState !== 'active' ||
        account.status !== 'connected' ||
        account.accountBanned)
    )
      throw new Error(
        'Dieses Inserat lässt sich nicht neu einstellen, weil es bei Vinted nicht mehr aktiv oder das Konto nicht verbunden ist.',
      );
    this.session.templateEntry.set(entry);
    const description =
      this.store.cachedListingDescription(account.connectionId, entry)?.description ?? null;
    const content = { ...vintedListingSourceContent(entry, description), aiPhoto: false };
    this.fields.referenceContent.set(content);
    this.fields.patch(content, account.connectionId);
    this.session.dirty.set(true);
    this.session.changed.update((value) => value + 1);
    // Navigationsdaten können unvollständig sein oder abgelaufene signierte URLs enthalten.
    if (entry.externalId && (fromNavigation || entry.listingPhotosEdited))
      void this.loadTemplateSource(entry, description, generation, context);
    else this.photos.setListingSourcePhotos(this.photos.entryPhotos(entry));
  }

  private async loadRelistSource(
    entry: MarketplaceEntry,
    workspaceId: string,
    generation: number,
    context: string,
  ): Promise<void> {
    if (entry.workspaceId !== workspaceId) throw new Error('Das Konto hat sich geändert.');
    const description =
      this.store.cachedListingDescription(entry.connectionId, entry)?.description ?? null;
    const content = {
      ...vintedListingSourceContent(entry, description),
      aiPhoto: false,
    };
    this.session.sourceDescriptionKnown =
      description !== null || entry.text !== null || !!entry.listingContent;
    this.session.sourceDescription = content.description;
    this.fields.referenceContent.set(content);
    this.fields.patch(content, entry.connectionId);
    const originals =
      (entry.localImageIds?.length || entry.listingPhotosEdited) && entry.externalId
        ? await this.originals.read(
            { workspaceId, connectionId: entry.connectionId },
            entry.externalId,
            true,
          )
        : null;
    if (!this.session.current(generation, context)) return;
    this.photos.setListingSourcePhotos(originals ?? this.photos.entryPhotos(entry));
    this.session.dirty.set(true);
    this.session.loading.set(false);
  }

  private async loadDraft(
    id: string,
    editingPlan: boolean,
    workspaceId: string,
    generation: number,
    context: string,
  ): Promise<void> {
    const draft = await this.api.load(workspaceId, id);
    if (!this.session.current(generation, context)) return;
    const images = await this.photos.imageApi.previews(draft);
    if (!this.session.current(generation, context)) return;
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

  private async loadTemplateSource(
    entry: MarketplaceEntry,
    description: string | null,
    generation: number,
    context: string,
  ): Promise<void> {
    if (!entry.externalId) return;
    const revision = this.session.changed();
    this.session.preparingTemplatePhotos.set(true);
    try {
      const source = await this.originals.readSource(
        { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
        entry.externalId,
        true,
      );
      if (!this.session.current(generation, context)) return;
      if (!source) {
        const photos = this.photos.entryPhotos(entry, entry.providerImageUrls);
        if (!photos.length && entry.listingPhotosEdited)
          throw new Error('Die Vorlage enthält keine Fotos. Du kannst Fotos hinzufügen.');
        this.photos.setListingSourcePhotos(photos);
        this.session.changed.update((value) => value + 1);
        return;
      }
      if (!entry.listingContent && this.session.changed() === revision) {
        const content = {
          ...vintedListingSourceContent({ ...entry, listingContent: source.content }, description),
          aiPhoto: false,
        };
        this.fields.referenceContent.set(content);
        this.fields.patch(content, this.fields.form.controls.connectionId.value);
      }
      const photos = await this.photos.imageApi.previews(source);
      if (!this.session.current(generation, context)) return;
      this.photos.setListingSourcePhotos(photos);
      this.session.changed.update((value) => value + 1);
    } catch (error) {
      if (this.session.current(generation, context))
        this.toast.error(
          error instanceof Error
            ? error.message
            : 'Die Originalfotos konnten nicht geladen werden.',
        );
    } finally {
      if (this.session.current(generation, context))
        this.session.preparingTemplatePhotos.set(false);
    }
  }
}
