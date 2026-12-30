import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';

export interface VintedRelistDelayNoticeDecision {
  readonly useRecommendedDelay: boolean;
  readonly dontShowAgain: boolean;
}

/**
 * Sicherheitshinweis vor dem unveränderten Relisten mit weniger als 5 Minuten Wartezeit.
 */
@Component({
  selector: 'app-vinted-relist-delay-notice-dialog',
  templateUrl: './vinted-relist-delay-notice-dialog.component.html',
  imports: [ModalShellComponent, CustomCheckboxComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedRelistDelayNoticeDialogComponent {
  readonly currentDelayMinutes = input(0);
  readonly confirmed = output<VintedRelistDelayNoticeDecision>();
  readonly closed = output<void>();

  readonly dontShowAgain = signal(false);

  continueWithRecommendedDelay(): void {
    this.confirmed.emit({
      useRecommendedDelay: true,
      dontShowAgain: this.dontShowAgain(),
    });
  }

  continueAsSelected(): void {
    this.confirmed.emit({
      useRecommendedDelay: false,
      dontShowAgain: this.dontShowAgain(),
    });
  }

  close(): void {
    this.closed.emit();
  }
}
