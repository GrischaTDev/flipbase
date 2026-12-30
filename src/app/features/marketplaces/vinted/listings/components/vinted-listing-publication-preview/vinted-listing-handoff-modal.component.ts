import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import {
  LucideCheck,
  LucideDynamicIcon,
  LucideLoader2,
  LucideTriangleAlert,
  LucideUpload,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import {
  ModalShellComponent,
  type ModalTone,
} from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { vintedListingJobLabel, type VintedListingJob } from '../../models/vinted-listing-job';

export type VintedPublicationHandoffPhase = 'checking' | 'submitting' | 'handing_off' | 'done';

type HandoffStepState = 'pending' | 'active' | 'done' | 'error';

interface HandoffStepItem {
  readonly label: string;
  readonly state: HandoffStepState;
}

/**
 * Zeigt beim direkten Veröffentlichen oder Relisten die echten Prüfschritte in einem ruhigen
 * Modal an, bevor Flipbase automatisch in den Kleiderschrank wechselt.
 */
@Component({
  selector: 'app-vinted-listing-handoff-modal',
  templateUrl: './vinted-listing-handoff-modal.component.html',
  imports: [ModalShellComponent, LucideDynamicIcon, ButtonComponent, NoticeBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingHandoffModalComponent {
  readonly title = input('');
  readonly accountName = input('');
  readonly isRelisting = input(false);
  readonly isScheduled = input(false);
  readonly relistDelaySeconds = input(0);
  readonly phase = input<VintedPublicationHandoffPhase>('checking');
  readonly loading = input(false);
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly blockedJob = input<VintedListingJob | null>(null);
  readonly reviewMessages = input<readonly string[]>([]);
  readonly runtimeUnavailable = input(false);
  readonly intentLocked = input(false);
  readonly canCopy = input(false);
  readonly canRetry = input(false);

  readonly closed = output<void>();
  readonly copyRequested = output<void>();
  readonly retryRequested = output<void>();

  protected readonly checkIcon = LucideCheck;
  protected readonly spinnerIcon = LucideLoader2;
  protected readonly uploadIcon = LucideUpload;
  protected readonly alertIcon = LucideTriangleAlert;
  protected readonly listingJobLabel = vintedListingJobLabel;

  readonly hasIssue = computed(
    () =>
      !!this.error() ||
      !!this.blockedJob() ||
      this.reviewMessages().length > 0 ||
      this.runtimeUnavailable(),
  );

  readonly showFooter = computed(() => !this.loading() && !this.busy() && this.hasIssue());

  readonly heading = computed(() => {
    if (this.hasIssue()) {
      return this.isRelisting()
        ? 'Relisting nicht gestartet'
        : this.isScheduled()
          ? 'Planung nicht gespeichert'
          : 'Veröffentlichung nicht gestartet';
    }
    if (this.phase() === 'done') {
      return this.isScheduled()
        ? 'Veröffentlichung geplant'
        : this.isRelisting()
          ? 'Relisting gestartet'
          : 'An Vinted übergeben';
    }
    return this.isScheduled()
      ? 'Veröffentlichung wird geplant'
      : this.isRelisting()
        ? 'Relisting wird vorbereitet'
        : 'Inserat wird vorbereitet';
  });

  readonly subtitle = computed(() => {
    const parts = [this.title().trim(), this.accountName().trim()].filter(Boolean);
    return parts.join(' · ');
  });

  readonly modalIcon = computed(() => {
    if (this.hasIssue()) return this.alertIcon;
    if (this.phase() === 'done') return this.checkIcon;
    return this.uploadIcon;
  });

  readonly modalIconTone = computed<ModalTone>(() => {
    if (this.hasIssue()) return 'critical';
    if (this.phase() === 'done') return 'success';
    return 'brand';
  });

  readonly finalStepLabel = computed(() => {
    if (this.isScheduled()) return 'Termin in der Warteschlange speichern';
    if (this.isRelisting() && this.relistDelaySeconds() > 0) {
      return `Relisting mit ${Math.round(this.relistDelaySeconds() / 60)} Min. Wartezeit einreihen`;
    }
    if (this.isRelisting()) return 'Relisting an Vinted übergeben';
    return 'Inserat an Vinted übergeben';
  });

  readonly steps = computed<readonly HandoffStepItem[]>(() => {
    const phase = this.phase();
    const issue = this.hasIssue();
    const stepState = (index: 0 | 1 | 2): HandoffStepState => {
      const activeIndex =
        phase === 'checking' ? 0 : phase === 'submitting' ? 1 : phase === 'handing_off' ? 2 : 3;
      if (index < activeIndex) return 'done';
      if (index === activeIndex) return issue ? 'error' : 'active';
      return 'pending';
    };
    return [
      { label: 'Angaben und Fotos prüfen', state: stepState(0) },
      { label: 'Kontofreigabe und Auftrag vorbereiten', state: stepState(1) },
      { label: this.finalStepLabel(), state: stepState(2) },
    ];
  });

  readonly statusMessage = computed(() => {
    if (this.hasIssue()) return '';
    if (this.phase() === 'done') return 'Weiterleitung zum Kleiderschrank …';
    if (this.phase() === 'checking') return 'Angaben und Fotos werden geprüft …';
    return 'Die Veröffentlichung wird geprüft und an Vinted übergeben …';
  });

  handleClose(): void {
    if (!this.loading() && !this.busy() && !this.intentLocked()) {
      this.closed.emit();
    }
  }
}
