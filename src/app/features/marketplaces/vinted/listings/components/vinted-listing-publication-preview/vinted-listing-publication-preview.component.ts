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
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { TwoColumnLayoutComponent } from '../../../../../../shared/components/two-column-layout/two-column-layout.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { VintedBrandSearchService } from '../../../../../../core/services/vinted-brand-search.service';
import type { VintedBrand } from '../../../../../../core/models/vinted-brand.model';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { VintedListingCategoryFields } from '../../models/vinted-listing-category-fields';
import {
  VintedListingCatalogError,
  type VintedListingDraft,
} from '../../models/vinted-listing-draft';
import {
  vintedListingJobLabel,
  type VintedListingJob,
  type VintedListingPermission,
} from '../../models/vinted-listing-job';
import { reviewVintedListingPublication } from '../../models/vinted-listing-publication-review';
import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedCloudBrowserApiService } from '../../../accounts/services/vinted-cloud-browser-api.service';
import {
  flipbaseVintedListingFields,
  flipbaseVintedListingReviewContent,
} from '../../models/flipbase-vinted-listing-form';
import {
  VintedListingJobService,
  type VintedListingJobIntent,
} from '../../services/vinted-listing-job.service';
import {
  VintedListingScheduleDialogComponent,
  type VintedListingScheduleSelection,
} from '../vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component';
import {
  VintedListingHandoffModalComponent,
  type VintedPublicationHandoffPhase,
} from './vinted-listing-handoff-modal.component';

export interface VintedListingPublicationCorrection {
  readonly field: string | null;
  readonly message: string;
}

@Component({
  selector: 'app-vinted-listing-publication-preview',
  templateUrl: './vinted-listing-publication-preview.component.html',
  imports: [
    ButtonComponent,
    CardComponent,
    TwoColumnLayoutComponent,
    NoticeBannerComponent,
    VintedListingScheduleDialogComponent,
    VintedListingHandoffModalComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingPublicationPreviewComponent {
  readonly scopeKey = input.required<string>();
  readonly userId = input.required<string>();
  readonly draft = input.required<VintedListingDraft>();
  readonly account = input.required<MarketplaceConnection>();
  readonly images = input<readonly ListingImageDraft[]>([]);
  readonly disabled = input(false);
  /** Beauftragt die Veröffentlichung nach den bisherigen Sicherheitsprüfungen ohne zweite Prüfseite. */
  readonly direct = input(false);
  /** Mindestdauer je sichtbarem Prüfschritt im direkten Übergabe-Modal (0 = sofort, z. B. in Tests). */
  readonly handoffStepDelayMs = input(0);
  readonly replacesJob = input<VintedListingJob | null>(null);
  readonly relistDelaySeconds = input(0);
  /** Erlaubt, einen bereits veröffentlichten Entwurf als neuen Entwurf weiterzuverwenden. */
  readonly canCopy = input(false);
  private readonly directAttempted = signal(false);
  readonly directPhase = signal<VintedPublicationHandoffPhase>('checking');
  readonly accepted = output<VintedListingJob>();
  readonly correctionRequired = output<readonly VintedListingPublicationCorrection[]>();
  readonly closed = output<void>();
  readonly copyRequested = output<void>();
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly busyChange = output<boolean>();
  readonly intentLockedChange = output<boolean>();
  readonly error = signal<string | null>(null);
  readonly schema = signal<VintedListingCategoryFields | null>(null);
  readonly brands = signal<readonly VintedBrand[]>([]);
  readonly permission = signal<VintedListingPermission | null>(null);
  readonly runtimeEnabled = signal(false);
  readonly jobs = signal<readonly VintedListingJob[]>([]);
  readonly aiPhoto = computed(() => this.draft().content.aiPhoto ?? false);
  readonly initialSchedule = input<VintedListingScheduleSelection | null>(null);
  readonly scheduleChange = output<VintedListingScheduleSelection | null>();
  readonly schedule = signal<VintedListingScheduleSelection | null>(null);
  readonly planning = signal(false);
  private readonly intent = signal<VintedListingJobIntent | null>(null);
  readonly intentLocked = computed(() => this.intent() !== null);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly store = inject(MarketplaceAccountStore);
  private readonly brandApi = inject(VintedBrandSearchService);
  private readonly browserApi = inject(VintedCloudBrowserApiService);
  private readonly api = inject(VintedListingJobService);
  private readonly categoryFields = inject(VintedCategoryFieldStore);
  private readonly destroyRef = inject(DestroyRef);
  private loadedBinding: string | null = null;
  private generation = 0;
  private closing = false;
  private acceptedOnce = false;
  private readonly activeTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly available = computed(() => {
    const user = this.auth.currentUser(),
      workspace = this.workspace.currentWorkspace(),
      account = this.account(),
      draft = this.draft();
    const current = this.store
      .connections()
      .find((value) => value.connectionId === account.connectionId);
    return (
      !!user &&
      user.id === this.userId() &&
      !!workspace &&
      !workspace.archived_at &&
      workspace.id === draft.workspaceId &&
      this.store.canManage() &&
      draft.connectionId === account.connectionId &&
      account.workspaceId === draft.workspaceId &&
      account.marketplace === 'vinted' &&
      account.executionMode === 'cloud' &&
      account.status === 'connected' &&
      /^[1-9][0-9]{0,31}$/.test(account.externalAccountId ?? '') &&
      !!current &&
      current.workspaceId === account.workspaceId &&
      current.marketplace === account.marketplace &&
      current.externalAccountId === account.externalAccountId &&
      current.status === account.status &&
      current.executionMode === account.executionMode
    );
  });
  private readonly binding = computed(() =>
    JSON.stringify([
      this.scopeKey(),
      this.userId(),
      this.auth.currentUser()?.id,
      this.workspace.currentWorkspace()?.id,
      this.available(),
      this.draft().id,
      this.draft().revision,
      this.draft().connectionId,
      this.account().connectionId,
      this.account().externalAccountId,
    ]),
  );
  readonly review = computed(() => {
    const schema = this.schema();
    return schema
      ? reviewVintedListingPublication(
          {
            ...this.draft(),
            content: flipbaseVintedListingReviewContent(
              this.draft().content,
              this.categoryFields.fields(
                this.account().connectionId,
                this.draft().content.categoryId,
              ),
            ),
          },
          schema,
          this.brands(),
          this.intent()?.aiPhoto ?? this.aiPhoto(),
        )
      : null;
  });
  readonly blockedJob = computed(() => {
    const previous = this.replacesJob();
    return (
      this.jobs().find((job) => {
        const editing =
          previous &&
          job.id === previous.id &&
          job.version === previous.version &&
          job.state === 'paused' &&
          job.errorCode === 'editing';
        return (
          !editing &&
          ['queued', 'paused', 'claimed', 'writing', 'outcome_unknown', 'confirmed'].includes(
            job.state,
          )
        );
      }) ?? null
    );
  });
  readonly listingJobLabel = vintedListingJobLabel;
  readonly blockedLabel = computed(() =>
    this.blockedJob() ? vintedListingJobLabel(this.blockedJob()!) : '',
  );
  readonly canSubmit = computed(
    () =>
      this.available() &&
      !this.disabled() &&
      !this.loading() &&
      !this.busy() &&
      this.runtimeEnabled() &&
      this.review()?.ready === true &&
      !this.blockedJob() &&
      this.permission()?.executionMode === 'cloud',
  );
  readonly price = computed(() =>
    this.draft().content.priceCents === null
      ? 'Noch nicht festgelegt'
      : new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
          this.draft().content.priceCents! / 100,
        ),
  );
  readonly packageLabel = computed(
    () =>
      this.schema()
        ?.fields.find((field) => field.field === 'package')
        ?.choices.find((choice) => choice.id === this.draft().content.packageSizeId)?.label ??
      'Noch nicht festgelegt',
  );
  readonly scheduleLabel = computed(() => {
    const value = this.schedule();
    return value
      ? new Intl.DateTimeFormat('de-DE', {
          timeZone: value.timeZone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(value.scheduledAt)) + ` (${value.timeZone})`
      : 'Sofort';
  });
  readonly submitLabel = computed(() =>
    this.intentLocked()
      ? 'Diesen Auftrag erneut prüfen'
      : this.schedule()
        ? 'Veröffentlichung planen'
        : 'Jetzt veröffentlichen',
  );

  constructor() {
    effect(() => this.busyChange.emit(this.busy()));
    effect(() => this.intentLockedChange.emit(this.intentLocked()));
    effect(() => {
      const binding = this.binding();
      untracked(() => {
        if (binding === this.loadedBinding) return;
        this.loadedBinding = binding;
        this.generation++;
        this.closing = false;
        this.acceptedOnce = false;
        this.directAttempted.set(false);
        this.directPhase.set('checking');
        this.loading.set(false);
        this.busy.set(false);
        this.intent.set(null);
        this.schedule.set(this.initialSchedule());
        this.planning.set(false);
        void this.load();
      });
    });
    effect(() => {
      if (this.direct() && this.canSubmit() && !this.directAttempted() && !this.acceptedOnce) {
        untracked(() => {
          this.directAttempted.set(true);
          void this.submit();
        });
      }
    });
    this.destroyRef.onDestroy(() => {
      this.generation++;
      for (const timer of this.activeTimers) clearTimeout(timer);
      this.activeTimers.clear();
    });
  }
  async load(): Promise<void> {
    const binding = this.binding();
    if (
      !this.available() ||
      this.closing ||
      this.loading() ||
      this.busy() ||
      binding !== this.loadedBinding ||
      this.destroyRef.destroyed
    )
      return;
    const generation = ++this.generation,
      draft = this.draft(),
      account = this.account(),
      startedAt = Date.now();
    this.directPhase.set('checking');
    this.loading.set(true);
    this.error.set(null);
    this.schema.set(null);
    this.permission.set(null);
    this.runtimeEnabled.set(false);
    this.jobs.set([]);
    try {
      if (draft.content.categoryId === null) throw new Error('Wähle zuerst eine Vinted-Kategorie.');
      const [schema, brands, permission, availability, jobs] = await Promise.all([
        this.categoryFields
          .load(account.connectionId, draft.content.categoryId)
          .then((stored) =>
            flipbaseVintedListingFields(
              draft.content.categoryId!,
              draft.content.categoryLabel,
              draft.content,
              stored,
            ),
          ),
        draft.content.brandId !== null
          ? this.brandApi.search(draft.content.brandLabel.slice(0, 100), draft.workspaceId)
          : Promise.resolve([] as VintedBrand[]),
        this.api.readPermission(draft.workspaceId, account.connectionId),
        this.browserApi.available(),
        this.api.list(draft.workspaceId, draft.id),
      ]);
      if (!this.current(generation, binding)) return;
      // Fehlerhafte Kategorien werden abgefangen, bevor der abgeleitete Zustand entsteht.
      const validation = reviewVintedListingPublication(
        {
          ...draft,
          content: flipbaseVintedListingReviewContent(
            draft.content,
            this.categoryFields.fields(account.connectionId, draft.content.categoryId),
          ),
        },
        schema,
        brands,
        this.aiPhoto(),
      );
      this.brands.set(brands);
      this.schema.set(schema);
      this.permission.set(permission);
      this.runtimeEnabled.set(
        availability.available &&
          !availability.readOnly &&
          availability.listingPublishingEnabled === true,
      );
      this.jobs.set(jobs);
      if (this.direct() && !this.replacesJob() && !this.blockedJob() && !validation.ready) {
        this.correctionRequired.emit(
          validation.issues.map((issue, index) => ({
            field: issue.field,
            message: validation.messages[index],
          })),
        );
        return;
      }
      const readyForDirectSubmit =
        this.direct() &&
        validation.ready &&
        !this.blockedJob() &&
        availability.available &&
        !availability.readOnly &&
        availability.listingPublishingEnabled === true &&
        permission.executionMode === 'cloud';
      if (readyForDirectSubmit) {
        await this.waitRemainingHandoff(startedAt, this.effectiveHandoffStepDelayMs());
      }
    } catch (error) {
      if (this.current(generation, binding))
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Die Veröffentlichungsvorschau konnte nicht geprüft werden. Versuche es erneut.',
        );
    } finally {
      if (this.current(generation, binding)) this.loading.set(false);
    }
  }
  openSchedule(): void {
    if (
      !this.closing &&
      !this.destroyRef.destroyed &&
      !this.busy() &&
      !this.disabled() &&
      !this.intentLocked() &&
      this.available()
    )
      this.planning.set(true);
  }
  closeSchedule(): void {
    this.planning.set(false);
  }
  selectSchedule(selection: VintedListingScheduleSelection): void {
    if (
      this.closing ||
      this.destroyRef.destroyed ||
      this.busy() ||
      this.disabled() ||
      this.intentLocked() ||
      !this.available()
    )
      return;
    if (
      !Number.isFinite(Date.parse(selection.scheduledAt)) ||
      Date.parse(selection.scheduledAt) <= Date.now() ||
      !['pause_after_30_minutes', 'publish_when_available'].includes(selection.latePolicy)
    )
      return;
    try {
      new Intl.DateTimeFormat('de-DE', { timeZone: selection.timeZone }).format(
        new Date(selection.scheduledAt),
      );
    } catch {
      return;
    }
    this.schedule.set(selection);
    this.scheduleChange.emit(selection);
    this.closeSchedule();
  }
  chooseNow(): void {
    if (
      !this.closing &&
      !this.destroyRef.destroyed &&
      this.available() &&
      !this.busy() &&
      !this.disabled() &&
      !this.intentLocked()
    ) {
      this.schedule.set(null);
      this.scheduleChange.emit(null);
    }
  }
  async submit(): Promise<void> {
    const binding = this.binding();
    if (
      !this.canSubmit() ||
      this.closing ||
      this.acceptedOnce ||
      binding !== this.loadedBinding ||
      this.destroyRef.destroyed
    )
      return;
    const draft = this.draft(),
      account = this.account(),
      generation = this.generation;
    const intent = this.intent() ?? {
      requestId: crypto.randomUUID(),
      action: 'publish' as const,
      aiPhoto: this.aiPhoto(),
      schedule: this.schedule(),
      relistDelaySeconds: this.relistDelaySeconds(),
    };
    if (
      !this.intent() &&
      intent.schedule &&
      Date.parse(intent.schedule.scheduledAt) <= Date.now()
    ) {
      this.error.set('Der Termin liegt inzwischen in der Vergangenheit. Wähle einen neuen Termin.');
      return;
    }
    this.intent.set(intent);
    this.directPhase.set('submitting');
    this.busy.set(true);
    this.error.set(null);
    const submitStartedAt = Date.now();
    let submitted = false;
    try {
      if (!this.permission()?.allowed) {
        const permission = await this.api.approve(
          draft.workspaceId,
          account.connectionId,
          account.externalAccountId!,
        );
        if (!this.current(generation, binding) || this.disabled()) return;
        if (!permission.allowed || permission.executionMode !== 'cloud')
          throw new Error('Die Inseratfreigabe konnte nicht bestätigt werden.');
        this.permission.set(permission);
      }
      if (!this.current(generation, binding) || this.disabled()) return;
      submitted = true;
      const accepted = this.replacesJob()
        ? await this.api.relist(draft, intent, this.replacesJob())
        : await this.api.enqueue(draft, intent);
      if (!this.current(generation, binding)) return;
      if (
        accepted.externalAccountId !== account.externalAccountId ||
        accepted.executionMode !== account.executionMode ||
        accepted.connectionId !== account.connectionId
      )
        throw new Error(
          'Die Auftragsantwort passt nicht zu Deinem Zielkonto. Prüfe den Auftragsverlauf.',
        );
      this.acceptedOnce = true;
      const paceMs = this.direct() ? this.effectiveHandoffStepDelayMs() : 0;
      if (paceMs > 0) {
        await this.waitRemainingHandoff(submitStartedAt, paceMs);
        if (!this.current(generation, binding)) return;
        this.directPhase.set('handing_off');
        await this.waitHandoff(paceMs);
        if (!this.current(generation, binding)) return;
        this.directPhase.set('done');
        await this.waitHandoff(Math.round(paceMs * 1.3));
        if (!this.current(generation, binding)) return;
      } else {
        this.directPhase.set('done');
      }
      this.accepted.emit(accepted);
    } catch (error) {
      if (!this.current(generation, binding)) return;
      if (!submitted) this.intent.set(null);
      if (error instanceof VintedListingCatalogError) {
        this.intent.set(null);
        if (this.direct() && !this.replacesJob()) {
          this.correctionRequired.emit([{ field: error.field, message: error.message }]);
          return;
        }
      }
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Die Auftragsantwort fehlt. Prüfe den Verlauf oder prüfe denselben Auftrag erneut.',
      );
    } finally {
      if (this.current(generation, binding) && !this.acceptedOnce) this.busy.set(false);
    }
  }
  private effectiveHandoffStepDelayMs(): number {
    const configured = this.handoffStepDelayMs();
    if (configured <= 0) return 0;
    try {
      if (globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
    } catch {
      // Ohne Browser-Medienabfrage bleibt die konfigurierte Dauer erhalten.
    }
    return configured;
  }
  private waitRemainingHandoff(startedAt: number, minDurationMs: number): Promise<void> {
    const remaining = minDurationMs - (Date.now() - startedAt);
    return remaining > 0 ? this.waitHandoff(remaining) : Promise.resolve();
  }
  private waitHandoff(durationMs: number): Promise<void> {
    if (durationMs <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.activeTimers.delete(timer);
        resolve();
      }, durationMs);
      this.activeTimers.add(timer);
    });
  }
  close(): void {
    if (this.busy() || this.intentLocked() || this.closing) return;
    this.closing = true;
    this.generation++;
    this.closed.emit();
  }
  private current(generation: number, binding: string): boolean {
    return (
      !this.closing &&
      !this.destroyRef.destroyed &&
      this.available() &&
      generation === this.generation &&
      binding === this.binding()
    );
  }
}
