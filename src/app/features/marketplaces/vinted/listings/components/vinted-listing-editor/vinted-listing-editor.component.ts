import { NgTemplateOutlet } from '@angular/common';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { DatePickerComponent } from '../../../../../../shared/components/date-picker/date-picker.component';
import { deviceTimeZone, selectVintedListingSchedule } from '../../models/vinted-listing-schedule';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { emptyVintedListingPhotoOptions } from '../../../photos/models/vinted-listing-photo-options';
import { ImageCropperModalComponent } from '../../../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { MobileSaveBarComponent } from '../../../../../../shared/components/mobile-save-bar/mobile-save-bar.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { VintedListingPhotoPreviewComponent } from './vinted-listing-photo-preview.component';
import { RelistPhotoBackgroundEditorComponent } from '../../../photos/components/relist-photo-background-editor/relist-photo-background-editor.component';
import {
  VintedListingScheduleDialogComponent,
  type VintedListingScheduleSelection,
} from '../vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../../../shared/components/entry-page-layout/entry-page-layout.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { TwoColumnLayoutComponent } from '../../../../../../shared/components/two-column-layout/two-column-layout.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CategoryPickerComponent } from '../../../../../../shared/components/category-picker/category-picker.component';
import { VintedListingMediaComponent } from './vinted-listing-media.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedListingBrandProtection } from '../../services/vinted-listing-brand-protection';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import { vintedDraftImageError } from '../../../photos/services/vinted-listing-image.service';
import type { VintedListingDraft } from '../../models/vinted-listing-draft';
import { VintedFavoriteDiscountFieldComponent } from '../../../messages/components/vinted-favorite-discount-field/vinted-favorite-discount-field.component';
import { VintedListingTemplatePanelComponent } from '../vinted-listing-template-panel/vinted-listing-template-panel.component';
import { VintedListingBrandDialogComponent } from '../vinted-listing-brand-dialog/vinted-listing-brand-dialog.component';
import { VintedListingFieldsDialogComponent } from '../vinted-listing-fields-dialog/vinted-listing-fields-dialog.component';
import {
  VintedListingPublicationPreviewComponent,
  type VintedListingPublicationCorrection,
} from '../vinted-listing-publication-preview/vinted-listing-publication-preview.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import { VintedPhotoStudioLauncherComponent } from '../../../photos/components/vinted-photo-studio/vinted-photo-studio-launcher.component';
import { VintedListingAiComponent } from '../vinted-listing-ai/vinted-listing-ai.component';
import { VintedListingHealthCardComponent } from '../vinted-listing-health-card/vinted-listing-health-card.component';
import { VintedPhotoStudioComponent } from '../../../photos/components/vinted-photo-studio/vinted-photo-studio.component';
import type {
  ListingAiInput,
  ListingAiMode,
  ListingAiPatch,
} from '../../services/vinted-listing-ai.service';
import { VintedListingExtraFieldsComponent } from '../vinted-listing-extra-fields/vinted-listing-extra-fields.component';
import { VintedMediaPickerModalComponent } from '../../../photos/components/vinted-media-library/vinted-media-picker-modal.component';
import { VintedListingEditorSession } from './vinted-listing-editor-session';
import { VintedListingDraftFields, sameListingValue } from './vinted-listing-draft-fields';
import { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';
import { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import { VintedListingPhotoStudio } from './vinted-listing-photo-studio';
import { VintedListingRelistSchedule } from './vinted-listing-relist-schedule';
import { VintedListingPublicationChecks } from './vinted-listing-publication-checks';
import { VintedListingDraftLoader } from './vinted-listing-draft-loader';
import { VintedListingDraftWriter } from './vinted-listing-draft-writer';
import {
  VintedRelistDelayNoticeDialogComponent,
  type VintedRelistDelayNoticeDecision,
} from './vinted-relist-delay-notice-dialog.component';

@Component({
  selector: 'app-vinted-listing-editor',
  templateUrl: './vinted-listing-editor.component.html',
  imports: [
    NgTemplateOutlet,
    DatePickerComponent,
    FormFieldComponent,
    ReactiveFormsModule,
    ButtonComponent,
    MobileSaveBarComponent,
    CardComponent,
    CustomSelectComponent,
    VintedListingPhotoPreviewComponent,
    RelistPhotoBackgroundEditorComponent,
    ImageCropperModalComponent,
    CustomCheckboxComponent,
    EntryPageLayoutComponent,
    TextFieldComponent,
    TwoColumnLayoutComponent,
    NoticeBannerComponent,
    CategoryPickerComponent,
    VintedListingMediaComponent,
    VintedFavoriteDiscountFieldComponent,
    VintedListingTemplatePanelComponent,
    VintedListingBrandDialogComponent,
    VintedListingFieldsDialogComponent,
    VintedListingExtraFieldsComponent,
    VintedPhotoStudioLauncherComponent,
    VintedListingAiComponent,
    VintedListingHealthCardComponent,
    VintedPhotoStudioComponent,
    VintedMediaPickerModalComponent,
    VintedListingPublicationPreviewComponent,
    VintedListingScheduleDialogComponent,
    VintedRelistDelayNoticeDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [VintedListingCategoryService, VintedListingBrandProtection],
  host: { class: 'block min-w-0', '(window:beforeunload)': 'beforeUnload($event)' },
})
export class VintedListingEditorComponent {
  protected readonly protection = inject(VintedListingBrandProtection);
  private readonly jobsApi = inject(VintedListingJobService);
  readonly store = inject(MarketplaceAccountStore);
  private readonly operations = inject(VintedListingOperationStore);
  private readonly router = inject(Router);
  private readonly dialog = inject(ConfirmDialogService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  readonly publication = signal<{
    readonly scopeKey: string;
    readonly userId: string;
    readonly draft: VintedListingDraft;
    readonly account: MarketplaceConnection;
    readonly images: readonly ListingImageDraft[];
  } | null>(null);
  readonly publicationBusy = signal(false);
  readonly publicationIntentLocked = signal(false);
  readonly publicationSchedule = signal<VintedListingScheduleSelection | null>(null);
  readonly planningPublication = signal(false);
  readonly unchangedRelistDelayNoticeOpen = signal(false);
  readonly publicationAnnouncement = signal('');
  readonly jobRefresh = signal(0);
  readonly validateImage = vintedDraftImageError;

  // Alle Bausteine teilen den Injektionskontext und die Lebensdauer dieses Editors.
  readonly session = new VintedListingEditorSession();
  readonly fields = new VintedListingDraftFields(this.session);
  readonly discount = new VintedListingFavoriteDiscount(this.session, this.fields);
  readonly photos = new VintedListingDraftPhotos(this.session);
  readonly studio = new VintedListingPhotoStudio(
    this.session,
    this.fields,
    this.photos,
    () => !!this.publication(),
  );
  readonly relist = new VintedListingRelistSchedule(
    this.session,
    this.fields,
    this.photos,
    this.discount,
  );
  readonly checks = new VintedListingPublicationChecks(
    this.session,
    this.fields,
    this.photos,
    this.studio,
    this.discount,
    this.relist,
    () => !!this.publication(),
  );
  private readonly loader = new VintedListingDraftLoader(
    this.session,
    this.fields,
    this.photos,
    this.studio,
    this.discount,
    this.relist,
  );
  readonly drafts = new VintedListingDraftWriter(
    this.session,
    this.fields,
    this.photos,
    this.discount,
    () => this.closePublication(),
  );
  constructor() {
    this.fields.watchCatalog();
    this.fields.trackDisabledControls();
    effect(() => {
      const context = this.session.context();
      untracked(() => void this.load(context));
    });
    this.fields.watchCategoryAccount();
    this.discount.trackDiscount();
    this.fields.watchFieldSelection();
    effect(() => {
      const opened = this.publication();
      if (
        opened &&
        (!this.checks.canPreparePublication() || opened.scopeKey !== this.checks.publicationScope())
      )
        untracked(() => this.closePublication());
    });
    this.photos.trackReplacementPreviews();
    this.session.destroyRef.onDestroy(() => {
      this.session.generation++;
      this.photos.releaseUrls();
    });
  }
  readonly listingAiScope = computed(() =>
    JSON.stringify([
      this.session.context(),
      this.fields.selectedAccount()?.connectionId,
      this.session.changed(),
    ]),
  );
  private readonly aiCategories = computed(() => {
    const categories = this.fields.categories();
    const parents = new Set(categories.map((category) => category.parentId));
    const publishable = this.fields.publicationCategoryIds();
    return categories.filter(
      (category) => publishable.has(category.id) && !parents.has(category.id),
    );
  });
  readonly listingAiMode = computed<ListingAiMode>(() => {
    if (
      this.session.editingRelistPlan() ||
      this.session.startedFromListing() ||
      this.session.copyingSale()
    )
      return 'optimize';
    const content = this.fields.content();
    return content.title.trim() && content.description.trim() ? 'optimize' : 'complete';
  });
  readonly listingAiInput = computed<ListingAiInput | null>(() => {
    const workspaceId = this.session.workspaceId();
    if (!workspaceId) return null;
    return {
      workspaceId,
      mode: this.listingAiMode(),
      textOnly: this.session.editingRelistPlan(),
      content: this.fields.content(),
      photos: this.photos.images(),
      photoScope: this.photos.photoScope(),
      connectionId: this.fields.selectedAccount()?.connectionId ?? null,
      categories: this.aiCategories(),
      extraFields: this.fields.extraFields(),
    };
  });
  applyListingAi(patch: ListingAiPatch): void {
    if (!this.fields.canSelectBrand() || this.publication()) return;
    const controls = this.fields.form.controls;
    for (const field of ['title', 'description'] as const) {
      const value = patch[field];
      if (value) {
        controls[field].markAsDirty();
        controls[field].setValue(value);
      }
    }
    if (this.session.editingRelistPlan()) return;
    if (patch.category) {
      controls.categoryId.setValue(String(patch.category.id));
      // Der Vorschlag hat den Zielkatalog schon geladen. Erst alte Werte übertragen, dann korrigieren.
      this.fields.syncCategoryControls();
    }
    if (patch.department) this.fields.selectDepartment(patch.department);
    if (patch.brand && this.fields.brandAvailable())
      this.fields.selectInlineBrand({ brandId: patch.brand.id, brandLabel: patch.brand.name });
    if (patch.size) controls.size.setValue(patch.size);
    if (patch.condition) controls.condition.setValue(patch.condition);
    if (patch.color) controls.colors.setValue(patch.color);
    if (patch.material) controls.materials.setValue(patch.material);
    if (patch.extras?.length) {
      const values = { ...this.fields.extraValues()?.values };
      for (const { key, stored } of patch.extras) values[key] = stored;
      this.fields.changeExtras(values);
    }
  }
  publishNow(): void {
    this.publicationSchedule.set(null);
    void this.openPublication();
  }
  async saveRelistPlan(): Promise<void> {
    if (
      this.session.preparingSource() ||
      this.session.preparingPhotos() ||
      this.session.saving() ||
      this.publication() ||
      (this.session.plannedJob() && !this.relist.hasPlannedRelistingChanges())
    )
      return;
    this.session.error.set(null);
    try {
      const scheduled = this.relist.relistTiming() === 'scheduled';
      this.publicationSchedule.set(
        scheduled
          ? {
              ...selectVintedListingSchedule(
                {
                  ...this.relist.relistScheduleForm.getRawValue(),
                  timeZone: deviceTimeZone(),
                },
                Date.now(),
              ),
              latePolicy: 'pause_after_30_minutes',
            }
          : null,
      );
      if (this.session.plannedJob() && !this.relist.plannedRelistingDraftChanged())
        this.session.dirty.set(false);
      await this.openPublication();
    } catch (error) {
      this.session.error.set(
        error instanceof Error ? error.message : 'Die Planung konnte nicht gespeichert werden.',
      );
    }
  }
  openSchedule(): void {
    if (this.checks.canStartPublication()) this.planningPublication.set(true);
  }
  schedulePublication(schedule: VintedListingScheduleSelection): void {
    this.planningPublication.set(false);
    this.publicationSchedule.set(schedule);
    void this.openPublication();
  }
  /** Ungespeicherte Eingaben sichern; der Auftrag startet ohne zusätzlichen Bestätigungsschritt. */
  async openPublication(skipUnchangedRelistDelayNotice = false): Promise<void> {
    if (
      this.fields.catalogLoading() &&
      !(await this.fields.loadCurrentCatalog(this.fields.catalogScope()!))
    )
      return;
    if (!this.checks.canStartPublication()) return;
    this.planningPublication.set(false);
    this.unchangedRelistDelayNoticeOpen.set(false);
    this.session.publicationAttempted.set(true);
    this.checks.publicationCorrections.set(null);
    if (!this.session.conflict()) this.session.error.set(null);
    const accountIssue = this.fields.accountIssue();
    const contentError = this.fields.contentError();
    const fieldErrors = this.checks.fieldErrors();
    if (
      !this.fields.canSelectFields() ||
      accountIssue ||
      contentError ||
      Object.keys(fieldErrors).length
    ) {
      const categoryError = fieldErrors['category'];
      if (
        !this.session.editingRelistPlan() &&
        this.fields.currentCategoryId() !== null &&
        categoryError &&
        !accountIssue &&
        !contentError &&
        !fieldErrors['photos']
      ) {
        this.correctPublication([{ field: 'category', message: categoryError }]);
      } else if (this.session.editingRelistPlan()) {
        const hiddenIssue = Object.entries(fieldErrors).find(
          ([field]) => !['title', 'description'].includes(field),
        )?.[1];
        this.session.error.set(accountIssue ?? contentError ?? hiddenIssue ?? null);
        this.checks.focusFirstIssue();
      } else {
        this.checks.focusFirstIssue(
          accountIssue ??
            contentError ??
            Object.values(fieldErrors)[0] ??
            (this.fields.currentCategoryId() === null ? 'Wähle eine Vinted-Kategorie aus.' : null),
        );
      }
      return;
    }
    if (
      !skipUnchangedRelistDelayNotice &&
      this.relist.shouldWarnAboutUnchangedRelistDelay(
        this.publicationSchedule(),
        this.session.auth.currentUser()?.id,
      )
    ) {
      this.unchangedRelistDelayNoticeOpen.set(true);
      return;
    }
    // Auch unveränderte ältere Entwürfe müssen vor dem Auftrag die eigene Formularversion sichern.
    if (
      this.session.draft() &&
      (!sameListingValue(this.fields.content(), this.session.draft()!.content) ||
        !sameListingValue(
          this.photos.photoOptions(),
          this.session.draft()!.photoOptions ?? emptyVintedListingPhotoOptions(),
        ))
    )
      this.session.dirty.set(true);
    if (this.session.dirty()) {
      if (!this.checks.canStartPublication()) return;
      await this.drafts.save();
    }
    // Bei übernommenen Fotos kann die Dateigröße erst nach dem Auflösen des Originals vorliegen.
    if (this.checks.photoSizeError()) return;
    if (!this.checks.canPreparePublication()) {
      if (!this.session.error())
        this.session.error.set(
          this.session.dirty()
            ? 'Deine Änderungen konnten nicht gespeichert werden. Speichere den Entwurf und versuche es erneut.'
            : 'Der Entwurf konnte nicht für die Veröffentlichung vorbereitet werden. Lade die Seite neu und versuche es erneut.',
        );
      return;
    }
    const draft = this.session.draft()!;
    const account = this.store
      .connections()
      .find((value) => value.connectionId === draft.connectionId)!;
    this.studio.photoStudioOpen.set(false);
    this.session.plannedJob.set(null);
    this.publicationAnnouncement.set('');
    this.publication.set({
      scopeKey: this.checks.publicationScope(),
      userId: this.session.auth.currentUser()!.id,
      draft: structuredClone(draft),
      account: structuredClone(account),
      images: [...this.photos.images()],
    });
    setTimeout(() => {
      const feedback = this.host?.nativeElement.querySelector<HTMLElement>(
        '[data-publication-review]',
      );
      feedback?.focus({ preventScroll: true });
      feedback?.scrollIntoView({ block: 'nearest' });
    });
  }
  closePublication(): void {
    this.publicationBusy.set(false);
    this.publicationIntentLocked.set(false);
    this.publication.set(null);
  }
  closeUnchangedRelistDelayNotice(): void {
    this.unchangedRelistDelayNoticeOpen.set(false);
  }
  confirmUnchangedRelistDelayNotice(decision: VintedRelistDelayNoticeDecision): void {
    this.unchangedRelistDelayNoticeOpen.set(false);
    if (decision.dontShowAgain) {
      this.relist.dismissUnchangedDelayNotice(this.session.auth.currentUser()?.id);
    }
    if (decision.useRecommendedDelay) {
      this.relist.applyRecommendedMinimumDelay();
    }
    void this.openPublication(true);
  }
  correctPublication(
    fields: readonly VintedListingPublicationCorrection[],
    refreshCategories = false,
  ): void {
    this.closePublication();
    this.checks.publicationCorrections.set({
      fields,
      content: this.fields.content(),
      connectionId: this.fields.selectedAccount()?.connectionId,
    });
    if (refreshCategories && fields.some(({ field }) => field === 'category'))
      void this.fields.reloadCategories();
    setTimeout(() =>
      this.host?.nativeElement.querySelector<HTMLElement>('[data-publication-correction]')?.focus(),
    );
  }
  focusPublicationField(field: string | null): void {
    const target = Array.from(
      this.host?.nativeElement.querySelectorAll<HTMLElement>('[data-publication-field]') ?? [],
    ).find((element) => element.dataset['publicationField'] === field);
    const control = target?.querySelector<HTMLElement>(
      'button:not(:disabled), input:not([hidden]):not([type="hidden"]):not(:disabled), textarea:not(:disabled)',
    );
    if (!control) {
      this.checks.focusFirstIssue();
      return;
    }
    control.focus();
    // Der Klick im Hinweis darf die gerade geöffnete Auswahl nicht als Außenklick schließen.
    if (field === 'category') setTimeout(() => control.isConnected && control.click());
  }
  returnToEditor(): void {
    if (this.publicationBusy() || this.publicationIntentLocked()) return;
    this.closePublication();
    setTimeout(() => {
      this.host?.nativeElement.querySelector<HTMLElement>('[data-review-opener] button')?.focus();
    });
  }
  publicationAccepted(job: VintedListingJob): void {
    const opened = this.publication();
    if (
      !opened ||
      !this.checks.canPreparePublication() ||
      opened.scopeKey !== this.checks.publicationScope() ||
      job.workspaceId !== opened.draft.workspaceId ||
      job.draftId !== opened.draft.id ||
      job.connectionId !== opened.draft.connectionId ||
      job.draftRevision !== opened.draft.revision ||
      job.action !== 'publish'
    )
      return;
    this.closePublication();
    this.publicationAnnouncement.set(
      'Die Veröffentlichung wurde beauftragt. Den aktuellen Stand findest Du unter „Laufende Aktionen“.',
    );
    this.publicationSchedule.set(null);
    this.jobRefresh.update((value) => value + 1);
    if (this.session.routeEditingPlan() || this.session.startedFromListing() || !job.scheduledAt) {
      const entry = this.session.sourceListing();
      const userId = this.session.auth.currentUser()?.id;
      if (this.session.startedFromListing() && entry && userId && job.relistExternalId) {
        try {
          // Der Kleiderschrank zeigt den Artikel bis zur Bestätigung als „wird neu eingestellt“.
          this.operations.acceptRelisting(entry, job, opened.draft, userId);
        } catch {
          // Die Auftragsübersicht zeigt den Stand auch ohne Kleiderschrank-Markierung.
        }
      }
      if (this.session.startedFromListing() && entry && entry.connectionId !== job.connectionId) {
        const source = this.store
          .connections()
          .find((account) => account.connectionId === entry.connectionId);
        // Aus gesperrten Konten neu eingestellte Inserate verschwinden aus dem Kleiderschrank.
        if (source?.accountBanned === true)
          void this.store.markBannedListingReposted(entry).catch(() => undefined);
      }
      this.session.waitingPlan.set(null);
      this.relist.plannedRelistingBaseline.set(null);
      this.session.dirty.set(false);
      this.publicationBusy.set(false);
      if (job.connectionId && this.store.selectedConnection()?.connectionId !== job.connectionId) {
        void this.router.navigate(['/marketplaces/vinted/listings'], {
          queryParams: { connectionId: job.connectionId },
        });
      } else {
        void this.router.navigate(['/marketplaces/vinted/listings']);
      }
      return;
    }
    this.publicationBusy.set(false);
    void this.router.navigate(['/marketplaces/vinted/listing-drafts']);
  }
  async reload(): Promise<void> {
    if (this.session.saving()) return;
    if (
      this.checks.hasUnsavedChanges() &&
      !(await this.dialog.ask({
        title: 'Aktuellen Entwurf laden?',
        text: 'Deine noch nicht gespeicherten Eingaben werden durch den gespeicherten Stand ersetzt.',
        confirmLabel: 'Stand laden',
      }))
    )
      return;
    const context = this.session.context();
    const id = this.session.draft()?.id ?? this.session.params().get('draftId');
    await this.load(context, true, id);
  }
  async canLeave(): Promise<boolean> {
    if (this.session.preparingPhotos() || this.publicationBusy() || this.publicationIntentLocked())
      return false;
    if (this.session.activeSave) await this.session.activeSave;
    const confirmed =
      (!this.checks.hasUnsavedChanges() && !this.session.imageEditing()) ||
      (await this.dialog.ask({
        title: 'Entwurf verwerfen?',
        text: 'Deine letzten Änderungen sind noch nicht gespeichert. Wenn Du die Seite verlässt, gehen diese Eingaben verloren.',
        confirmLabel: 'Entwurf verwerfen',
        cancelLabel: 'Weiter bearbeiten',
        keepEditingPrimary: true,
      }));
    if (!confirmed) return false;
    const waiting = this.session.waitingPlan();
    if (waiting) {
      try {
        await this.jobsApi.editPlan(waiting, false);
        this.session.waitingPlan.set(null);
      } catch (error) {
        this.session.error.set(
          error instanceof Error ? error.message : 'Die Planung konnte nicht fortgesetzt werden.',
        );
        return false;
      }
    }
    return true;
  }
  async cancel(): Promise<void> {
    if (this.session.routeEditingPlan()) {
      await this.router.navigate(['/marketplaces/vinted/listings']);
      return;
    }
    await this.router.navigate([
      this.session.startedFromListing()
        ? '/marketplaces/vinted/listings'
        : this.session.copyingSale()
          ? '/marketplaces/vinted/sales'
          : '/marketplaces/vinted/listing-drafts',
    ]);
  }
  beforeUnload(event: BeforeUnloadEvent): void {
    if (
      this.checks.hasUnsavedChanges() ||
      this.session.preparingPhotos() ||
      this.session.saving() ||
      this.session.imageEditing() ||
      this.publicationBusy() ||
      this.publicationIntentLocked()
    ) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  private async load(
    context: string | null,
    force = false,
    idOverride: string | null = null,
  ): Promise<void> {
    if (!force && context === this.session.loadedContext) return;
    this.session.loadedContext = context;
    this.fields.closeBrandSelection();
    this.fields.closeFieldSelection();
    this.closePublication();
    this.studio.photoStudioOpen.set(false);
    this.session.plannedJob.set(null);
    this.publicationAnnouncement.set('');
    this.publicationSchedule.set(null);
    this.planningPublication.set(false);
    this.relist.plannedRelistingBaseline.set(null);
    const generation = ++this.session.generation;
    this.discount.resetForLoad(generation);
    this.session.resetForLoad();
    this.checks.publicationCorrections.set(null);
    this.photos.resetForLoad();
    this.studio.resetForLoad();
    this.fields.resetForLoad();
    this.session.requestId = crypto.randomUUID();
    if (!context) {
      this.session.loading.set(false);
      return;
    }
    return this.loader.load(context, generation, idOverride);
  }
}
