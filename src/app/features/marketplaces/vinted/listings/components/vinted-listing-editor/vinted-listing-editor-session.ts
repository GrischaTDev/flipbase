import { DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import type { VintedListingDraft } from '../../models/vinted-listing-draft';
import type { VintedListingJob } from '../../models/vinted-listing-job';

export class VintedListingEditorSession {
  private readonly router = inject(Router);
  private readonly store = inject(MarketplaceAccountStore);
  readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  readonly route = inject(ActivatedRoute);
  readonly destroyRef = inject(DestroyRef);

  readonly waitingPlan = signal<VintedListingJob | null>(null);
  /** Der über seine Planungsseite geöffnete Relist. */
  readonly plannedJob = signal<VintedListingJob | null>(null);
  readonly routeEditingPlan = computed(() => !!this.params().get('jobId'));
  /**
   * Die kompakte Maske eines geplanten Relists (nur Texte und Fotostudio). „Neu einstellen“
   * aus dem Kleiderschrank nutzt dagegen immer die volle Maske.
   */
  readonly editingRelistPlan = computed(
    () =>
      !this.startedFromListing() &&
      (!!this.plannedJob() || !!this.draft()?.relistExternalId || this.routeEditingPlan()),
  );
  readonly pageTitle = computed(() =>
    this.plannedJob() || this.routeEditingPlan()
      ? 'Geplantes Relisting'
      : this.editingRelistPlan()
        ? 'Artikel relisten'
        : this.startedFromListing()
          ? this.relistingListing()
            ? 'Inserat neu einstellen'
            : 'Entwurf aus Inserat erstellen'
          : this.openedSavedDraft()
            ? 'Entwurf bearbeiten'
            : 'Inserat erstellen',
  );
  readonly pageBackLabel = computed(() =>
    this.editingRelistPlan() || this.startedFromListing()
      ? 'Zum Kleiderschrank'
      : this.copyingSale()
        ? 'Zu Verkäufen'
        : 'Zur Entwurfsübersicht',
  );
  readonly preparingPhotos = signal(false);
  readonly preparingSource = signal(false);
  readonly preparingSourcePhotos = signal(false);
  readonly sourceListing = signal<MarketplaceEntry | null>(null);
  readonly navigationInfo = this.router.currentNavigation()?.extras.info;
  readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly copyingSale = computed(() => this.query().has('copySaleId'));
  readonly startedFromListing = computed(() => this.query().has('templateListingId'));
  /**
   * „Neu einstellen“ löscht das bisherige Inserat. Ohne diese ausdrückliche Angabe entsteht
   * immer ein unabhängiger Entwurf, damit ein unvollständiger Link nie etwas löscht.
   */
  readonly relistingListing = computed(
    () => this.startedFromListing() && this.query().get('mode') === 'relist',
  );
  readonly context = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at && this.store.canManage()
      ? JSON.stringify([
          user.id,
          workspace.id,
          this.params().get('draftId'),
          this.params().get('jobId'),
          this.query().get('copySaleId'),
          this.query().get('copyItemId'),
          this.query().get('templateListingId'),
          this.relistingListing(),
          this.copyingSale() || this.startedFromListing() ? this.query().get('connectionId') : null,
          this.copyingSale() || this.startedFromListing() ? this.query().get('workspaceId') : null,
        ])
      : null;
  });
  readonly teamSeller = computed(() => this.workspace.currentRole?.() === 'member');
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);
  readonly draft = signal<VintedListingDraft | null>(null);
  /** Über die Entwurfsliste geöffnet; „Inserat erstellen“ behält seinen Titel auch nach dem Speichern. */
  readonly openedSavedDraft = computed(() => this.params().get('draftId') !== null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly imageEditing = signal(false);
  readonly dirty = signal(false);
  readonly error = signal<string | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly copyPhotoError = signal<string | null>(null);
  readonly conflict = signal(false);
  readonly progress = signal('');
  readonly publicationAttempted = signal(false);
  readonly saveAttempted = signal(false);
  readonly changed = signal(0);
  loadedContext: string | null = null;
  generation = 0;
  activeSave: Promise<void> | null = null;
  requestId = crypto.randomUUID();

  current(generation: number, context = this.loadedContext): boolean {
    return (
      !this.destroyRef.destroyed &&
      generation === this.generation &&
      context !== null &&
      context === this.context()
    );
  }

  resetForLoad(): void {
    this.activeSave = null;
    this.loading.set(true);
    this.publicationAttempted.set(false);
    this.saveAttempted.set(false);
    this.imageEditing.set(false);
    this.preparingPhotos.set(false);
    this.preparingSource.set(false);
    this.preparingSourcePhotos.set(false);
    this.sourceListing.set(null);
    this.draft.set(null);
    this.error.set(null);
    this.loadError.set(null);
    this.copyPhotoError.set(null);
    this.conflict.set(false);
    this.dirty.set(false);
    this.saving.set(false);
  }
}
