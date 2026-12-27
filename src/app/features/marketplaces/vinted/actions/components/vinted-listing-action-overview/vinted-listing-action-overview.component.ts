import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  input,
  output,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { DatePipe } from '@angular/common';
import { LucideX } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ActionStatusThumbnailComponent } from '../../../../shared/components/action-status-thumbnail/action-status-thumbnail.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import type { VintedListingDraft } from '../../../listings/models/vinted-listing-draft';
import { vintedListingJobIndicator } from '../../models/vinted-action-drawer';
import {
  canDiscardFailedRelisting,
  canReleaseUnclearRelisting,
  canResumeRelisting,
  canReconcileListingPublication,
  isRelistingAwaitingDecision,
  isVintedListingConfirmationPending,
  vintedListingFailureLabel,
  vintedRelistingJobLabel,
  type VintedListingJob,
} from '../../../listings/models/vinted-listing-job';
import {
  VintedActionOverviewHeaderStore,
  vintedListingDismissKey,
  type VintedListingActionEntry,
} from '../../services/vinted-action-overview-header.store';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedListingOperationStore } from '../../../listings/services/vinted-listing-operation.store';
import { VintedListingDraftService } from '../../../listings/services/vinted-listing-draft.service';
import { VintedListingJobService } from '../../../listings/services/vinted-listing-job.service';
import { VintedUncertainPublicationService } from '../../../listings/services/vinted-uncertain-publication.service';
import {
  VintedListingScheduleDialogComponent,
  type VintedListingScheduleSelection,
} from '../../../listings/components/vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component';

@Component({
  selector: 'app-vinted-listing-action-overview',
  templateUrl: './vinted-listing-action-overview.component.html',
  imports: [
    DatePipe,
    ButtonComponent,
    NoticeBannerComponent,
    VintedListingScheduleDialogComponent,
    ActionStatusThumbnailComponent,
  ],
  // Die Übersicht steht auch außerhalb der Vinted-Arbeitsfläche und braucht dort einen eigenen Kontenstand.
  providers: [MarketplaceAccountStore, VintedUncertainPublicationService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingActionOverviewComponent {
  readonly entry = input.required<VintedListingActionEntry>();
  readonly resumed = output<void>();
  private readonly router = inject(Router);
  /** Signiertes erstes Entwurfsfoto, falls kein Vinted-Bild gespeichert ist. */
  readonly coverUrl = input<string | null>(null);
  private readonly jobsApi = inject(VintedListingJobService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly draftsApi = inject(VintedListingDraftService);
  private readonly injector = inject(Injector);
  private readonly overview = inject(VintedActionOverviewHeaderStore);
  private readonly operations = inject(VintedListingOperationStore);
  readonly busy = signal<string | null>(null);
  readonly loadingPlan = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly planningError = signal<string | null>(null);
  readonly planning = signal<{ job: VintedListingJob; draft: VintedListingDraft } | null>(null);
  private lastRequest: { key: string; id: string } | null = null;
  readonly dismissIcon = LucideX;

  readonly row = computed(() => {
    const { job, accountName } = this.entry();
    return {
      job,
      accountName,
      label: compactListingLabel(job),
      indicator: vintedListingJobIndicator(job),
      discardable: canDiscardFailedRelisting(job),
      resumable: canResumeRelisting(job),
      reconcilable: canReconcileListingPublication(job),
      releasable: canReleaseUnclearRelisting(job),
      dismissible:
        !isRelistingAwaitingDecision(job) &&
        (job.state === 'failed' ||
          (job.state === 'outcome_unknown' && !isVintedListingConfirmationPending(job))),
      time: new Intl.DateTimeFormat('de-DE', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short',
        timeZone: job.timeZone ?? 'Europe/Berlin',
      }).format(new Date(job.scheduledAt ?? job.updatedAt)),
      planned:
        !!job.scheduledAt &&
        (!job.relistExternalId || !!job.relistDeletedAt) &&
        ['queued', 'paused'].includes(job.state),
      cancellable: ['queued', 'paused'].includes(job.state),
      imageUrl: this.coverUrl() ?? job.imageUrl,
      crop: this.coverUrl() ? job.coverCrop : null,
    };
  });
  async resume(job: VintedListingJob): Promise<void> {
    if (!this.current(job) || !canResumeRelisting(job) || this.busy()) return;
    this.busy.set(job.id);
    try {
      await this.openRelistPlan(job);
    } finally {
      this.busy.set(null);
    }
  }
  private async openRelistPlan(job: VintedListingJob): Promise<void> {
    if (await this.router.navigate(['/marketplaces/vinted/listings/relist-plan', job.id]))
      this.resumed.emit();
  }
  async release(job: VintedListingJob): Promise<void> {
    if (!this.row().releasable || !this.current(job) || this.busy()) return;
    const context = this.overview.context();
    const stillCurrent = () => context === this.overview.context() && this.current(job);
    // Erst hier entsteht der Kontenstand; vorher lädt die Übersicht keine Konten.
    const uncertainPublications = this.injector.get(VintedUncertainPublicationService);
    this.busy.set(job.id);
    this.error.set(null);
    try {
      // Steht das Inserat schon im Kleiderschrank, wird es zugeordnet und nie neu eingestellt.
      const match = this.row().reconcilable
        ? await this.jobsApi.existingPublicationCandidate(job)
        : null;
      if (!stillCurrent()) return;
      if (match) return await this.assignPublication(job, match, stillCurrent);
      const accepted = await this.confirm.frage({
        titel: 'Relist fortsetzen?',
        text: `Bestätige, dass „${job.itemTitle ?? 'Dieses Inserat'}“ auf dem Vinted-Konto „${this.entry().accountName}“ weder aktiv noch verborgen oder in Prüfung ist. Flipbase gleicht den Kleiderschrank bei Bedarf vorher ab.`,
        bestaetigenText: 'Geprüft und fortsetzen',
      });
      if (!accepted || !stillCurrent()) return;
      const draft = await this.draftsApi.load(job.workspaceId, job.draftId);
      if (!stillCurrent()) return;
      if (!(await uncertainPublications.release(draft, job, stillCurrent))) return;
      await this.overview.refresh();
      if (context === this.overview.context()) await this.openRelistPlan(job);
    } catch (error) {
      if (context === this.overview.context())
        this.error.set(uncertainPublications.errorMessage(error));
    } finally {
      this.busy.set(null);
    }
  }
  async reconcile(job: VintedListingJob): Promise<void> {
    if (!this.row().reconcilable || !this.current(job) || this.busy()) return;
    const context = this.overview.context();
    const stillCurrent = () => context === this.overview.context() && this.current(job);
    this.busy.set(job.id);
    this.error.set(null);
    try {
      const match = await this.jobsApi.existingPublicationCandidate(job);
      if (!stillCurrent()) return;
      if (!match) {
        this.error.set(
          'Kein eindeutiges aktives Inserat im Kleiderschrank gefunden. Es wurde nichts geändert.',
        );
        return;
      }
      await this.assignPublication(job, match, stillCurrent);
    } catch {
      if (context === this.overview.context()) this.error.set(assignmentFailedMessage);
    } finally {
      this.busy.set(null);
    }
  }
  /** Verbindet das bereits aktive Inserat nach Bestätigung mit dem Auftrag; auf Vinted ändert sich nichts. */
  private async assignPublication(
    job: VintedListingJob,
    match: { externalId: string; title: string },
    stillCurrent: () => boolean,
  ): Promise<void> {
    const context = this.overview.context();
    const accepted = await this.confirm.frage({
      titel: 'Veröffentlichtes Inserat zuordnen?',
      text: `„${match.title}“ (Vinted-ID ${match.externalId}) ist bereits aktiv. Nur bestätigen, wenn es zu diesem Auftrag gehört. Es wird nichts neu inseriert.`,
      bestaetigenText: 'Inserat zuordnen',
    });
    if (!accepted || !stillCurrent()) return;
    try {
      await this.jobsApi.confirmExistingPublication(job, match.externalId);
    } catch {
      if (context === this.overview.context()) this.error.set(assignmentFailedMessage);
      return;
    }
    if (context === this.overview.context()) await this.overview.refresh();
  }
  async dismiss(job: VintedListingJob): Promise<void> {
    if (isRelistingAwaitingDecision(job)) return;
    if (!canDiscardFailedRelisting(job)) {
      this.overview.dismiss(vintedListingDismissKey(job));
      return;
    }
    if (!this.current(job) || this.busy() || this.planning()) return;
    const confirmed = await this.confirm.frage({
      titel: 'Fehlgeschlagenes Relisting verwerfen?',
      text: 'Der fehlgeschlagene Auftrag wird beendet. Die ursprüngliche Vinted-Anzeige wird wieder zur Bearbeitung freigegeben.',
      bestaetigenText: 'Relisting verwerfen',
    });
    if (!confirmed || !this.current(job) || this.busy() || this.planning()) return;
    const context = this.overview.context();
    this.busy.set(job.id);
    this.error.set(null);
    try {
      const cancelled = await this.jobsApi.cancel(job);
      this.operations.releaseRelisting(cancelled);
      if (context === this.overview.context()) await this.overview.refresh();
    } catch {
      if (context === this.overview.context())
        this.error.set(
          'Das fehlgeschlagene Relisting konnte nicht verworfen werden. Aktualisiere den Status.',
        );
    } finally {
      this.busy.set(null);
    }
  }
  readonly planInitial = computed<VintedListingScheduleSelection | null>(() => {
    const job = this.planning()?.job;
    return job?.scheduledAt && job.timeZone
      ? { scheduledAt: job.scheduledAt, timeZone: job.timeZone, latePolicy: job.latePolicy }
      : null;
  });
  private current(job: VintedListingJob): boolean {
    return (
      !!this.overview.context() &&
      this.entry().job.id === job.id &&
      this.entry().job.version === job.version
    );
  }
  async cancel(job: VintedListingJob): Promise<void> {
    if (
      !this.current(job) ||
      !['queued', 'paused'].includes(job.state) ||
      this.busy() ||
      this.planning()
    )
      return;
    const context = this.overview.context();
    const pendingUserId = this.operations
      .acceptedRelistings()
      .find((item) => item.record.job.id === job.id)?.userId;
    this.busy.set(job.id);
    this.error.set(null);
    try {
      const cancelled = await this.jobsApi.cancel(job);
      if (cancelled.state === 'cancelled' && !cancelled.relistDeletedAt)
        this.operations.releaseRelisting(cancelled, pendingUserId);
      if (context === this.overview.context()) await this.overview.refresh();
    } catch {
      if (context === this.overview.context())
        this.error.set(
          'Der Auftrag konnte nicht abgebrochen werden. Bitte aktualisiere den Status.',
        );
    } finally {
      this.busy.set(null);
    }
  }
  async openPlan(job: VintedListingJob): Promise<void> {
    if (
      !this.current(job) ||
      !job.scheduledAt ||
      !job.timeZone ||
      (!!job.relistExternalId && !job.relistDeletedAt) ||
      !['queued', 'paused'].includes(job.state) ||
      this.busy() ||
      this.loadingPlan() ||
      this.planning()
    )
      return;
    const context = this.overview.context();
    this.error.set(null);
    this.loadingPlan.set(job.id);
    try {
      const draft = await this.draftsApi.load(job.workspaceId, job.draftId);
      if (context !== this.overview.context() || !this.current(job)) return;
      if (draft.workspaceId !== job.workspaceId || draft.connectionId !== job.connectionId)
        throw new Error('Der Entwurf gehört nicht zum geplanten Auftrag.');
      this.lastRequest = null;
      this.planning.set({ job, draft });
    } catch {
      if (context === this.overview.context())
        this.error.set(
          'Die Planung kann nicht geladen werden. Öffne den Entwurf und prüfe den Status.',
        );
    } finally {
      this.loadingPlan.set(null);
    }
  }
  closePlan(): void {
    if (!this.busy()) this.planning.set(null);
  }
  async reschedule(schedule: VintedListingScheduleSelection): Promise<void> {
    const plan = this.planning();
    if (!plan || !this.current(plan.job) || this.busy()) return;
    const context = this.overview.context();
    const key = JSON.stringify([
      context,
      plan.job.id,
      plan.job.version,
      plan.draft.revision,
      schedule.scheduledAt,
      schedule.timeZone,
      schedule.latePolicy,
    ]);
    if (this.lastRequest?.key !== key) this.lastRequest = { key, id: crypto.randomUUID() };
    this.busy.set(plan.job.id);
    this.planningError.set(null);
    try {
      await this.jobsApi.reschedule(plan.job, plan.draft, this.lastRequest.id, schedule);
      if (context !== this.overview.context()) return;
      this.planning.set(null);
      await this.overview.refresh();
    } catch {
      if (context === this.overview.context())
        this.planningError.set(
          'Der neue Termin konnte nicht bestätigt werden. Versuche denselben Termin erneut oder aktualisiere den Auftragsstatus.',
        );
    } finally {
      this.busy.set(null);
    }
  }
}

const assignmentFailedMessage =
  'Das Inserat konnte nicht zugeordnet werden. Aktualisiere den Auftragsstatus.';

/** Eine kurze Statuszeile; Fehlerdetails bleiben im Auftrag (error_code) für die Kontrolle erhalten. */
function compactListingLabel(job: VintedListingJob): string {
  if (isVintedListingConfirmationPending(job)) return 'Veröffentlichung wird geprüft …';
  const failureLabel = vintedListingFailureLabel(job);
  if (failureLabel) return failureLabel;
  if (job.relistExternalId) return vintedRelistingJobLabel(job, Date.now());
  const draft = job.action === 'vinted_draft';
  switch (job.state) {
    case 'queued':
      return job.scheduledAt
        ? 'Veröffentlichung geplant'
        : draft
          ? 'Vinted-Entwurf wird angelegt'
          : 'Anzeige wird veröffentlicht';
    case 'paused':
      return 'Veröffentlichung angehalten';
    case 'claimed':
    case 'writing':
      return draft ? 'Vinted-Entwurf wird angelegt' : 'Anzeige wird veröffentlicht';
    case 'confirmed':
      return job.providerState === 'draft'
        ? 'Vinted-Entwurf angelegt'
        : job.providerState === 'processing'
          ? 'Vinted prüft die Anzeige'
          : 'Anzeige veröffentlicht';
    case 'failed':
      return draft ? 'Vinted-Entwurf fehlgeschlagen' : 'Veröffentlichung fehlgeschlagen';
    case 'outcome_unknown':
      return draft ? 'Vinted-Entwurf nicht bestätigt' : 'Veröffentlichung nicht bestätigt';
    case 'cancelled':
      return 'Abgebrochen';
  }
}
