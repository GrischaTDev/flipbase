import {
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import type { VintedListingEditorSource } from '../../models/vinted-listing-source';
import type { MarketplaceEntry } from '../../models/marketplace-read.models';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import type { VintedListingDraft } from '../../models/vinted-listing-draft';
import type { VintedListingJob } from '../../models/vinted-listing-job';

export class VintedListingEditorSession {
  private readonly router = inject(Router);
  private readonly store = inject(MarketplaceAccountStore);
  readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  readonly route = inject(ActivatedRoute);
  readonly destroyRef = inject(DestroyRef);

  constructor(
    readonly source: Signal<VintedListingEditorSource | null>,
    readonly plannedJob: Signal<VintedListingJob | null>,
  ) {}

  readonly waitingPlan = signal<VintedListingJob | null>(null);
  readonly routeRelistSource = signal<VintedListingEditorSource | null>(null);
  readonly routePlannedJob = signal<VintedListingJob | null>(null);
  readonly activeSource = computed(() => this.source() ?? this.routeRelistSource());
  readonly activePlannedJob = computed(() => this.plannedJob() ?? this.routePlannedJob());
  readonly routeRelisting = computed(
    () => !!this.params().get('connectionId') && !!this.params().get('entryId'),
  );
  readonly routeEditingPlan = computed(() => !!this.params().get('jobId'));
  /**
   * Die kompakte Relisten-Maske (nur Texte und Fotostudio). „Neu einstellen“ aus dem
   * Kleiderschrank nutzt dagegen immer die volle Maske, auch wenn sein Entwurf das
   * bisherige Inserat ersetzt.
   */
  readonly relisting = computed(
    () =>
      !this.copyingListing() &&
      (this.activeSource()?.mode === 'relist' ||
        !!this.activePlannedJob() ||
        !!this.draft()?.relistExternalId ||
        this.routeRelisting() ||
        this.routeEditingPlan()),
  );
  readonly pageTitle = computed(() =>
    this.activePlannedJob() || this.routeEditingPlan()
      ? 'Geplantes Relisting'
      : this.relisting()
        ? 'Artikel relisten'
        : this.copyingListing()
          ? this.replacingListing()
            ? 'Inserat neu einstellen'
            : 'Entwurf aus Inserat erstellen'
          : this.openedSavedDraft()
            ? 'Entwurf bearbeiten'
            : 'Inserat erstellen',
  );
  readonly pageBackLabel = computed(() =>
    this.relisting() || this.copyingListing()
      ? 'Zum Kleiderschrank'
      : this.copyingSale()
        ? 'Zu Verkäufen'
        : 'Zur Entwurfsübersicht',
  );
  readonly preparingPhotos = signal(false);
  readonly preparingSource = signal(false);
  readonly preparingTemplatePhotos = signal(false);
  readonly templateEntry = signal<MarketplaceEntry | null>(null);
  sourceDescriptionKnown = false;
  sourceDescription = '';
  readonly templateNavigation = this.router.currentNavigation()?.extras.info;
  readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly copyingSale = computed(() => this.query().has('copySaleId'));
  readonly copyingListing = computed(() => this.query().has('templateListingId'));
  /**
   * „Neu einstellen“ löscht das bisherige Inserat. Ohne diese ausdrückliche Angabe entsteht
   * immer ein unabhängiger Entwurf, damit ein unvollständiger Link nie etwas löscht.
   */
  readonly replacingListing = computed(
    () => this.copyingListing() && this.query().get('mode') === 'relist',
  );
  readonly context = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at && this.store.canManage()
      ? JSON.stringify([
          user.id,
          workspace.id,
          this.params().get('draftId'),
          this.params().get('connectionId'),
          this.params().get('entryId'),
          this.params().get('jobId'),
          this.plannedJob()?.id,
          this.source()?.entry.connectionId,
          this.source()?.entry.id,
          this.source()?.mode,
          this.query().get('copySaleId'),
          this.query().get('copyItemId'),
          this.query().get('templateListingId'),
          this.replacingListing(),
          this.copyingSale() || this.copyingListing() ? this.query().get('connectionId') : null,
          this.copyingSale() || this.copyingListing() ? this.query().get('workspaceId') : null,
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
    this.preparingTemplatePhotos.set(false);
    this.templateEntry.set(null);
    this.sourceDescriptionKnown = false;
    this.sourceDescription = '';
    this.draft.set(null);
    this.error.set(null);
    this.loadError.set(null);
    this.copyPhotoError.set(null);
    this.conflict.set(false);
    this.dirty.set(false);
    this.saving.set(false);
  }

  trackSourceDescription(descriptionControl: FormControl<string>): void {
    effect(() => {
      const source = this.activeSource();
      const snapshot = this.store.snapshot();
      if (source?.mode !== 'relist' || !snapshot) return;
      const entry = snapshot.publications.items.find(
        (entry) =>
          entry.id === source.entry.id &&
          entry.connectionId === source.entry.connectionId &&
          entry.workspaceId === source.entry.workspaceId,
      );
      untracked(() => {
        const control = descriptionControl;
        if (
          !entry ||
          this.loading() ||
          this.preparingSource() ||
          this.loadedContext !== this.context() ||
          this.sourceDescriptionKnown ||
          control.dirty ||
          control.value !== this.sourceDescription
        )
          return;
        const description =
          this.store.cachedListingDescription(entry.connectionId, entry)?.description ??
          entry.text ??
          entry.listingContent?.description ??
          null;
        if (description === null) return;
        control.setValue(description, { emitEvent: false });
        this.sourceDescriptionKnown = true;
        this.sourceDescription = description;
        this.changed.update((value) => value + 1);
      });
    });
  }
}
