import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { LucideArrowLeft, LucidePrinter } from '@lucide/angular';
import { ButtonComponent } from '../button/button.component';

@Component({
  selector: 'app-print-actions',
  imports: [ButtonComponent],
  templateUrl: './print-actions.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between print:hidden',
  },
})
export class PrintActionsComponent {
  readonly printDisabled = input(false);
  readonly backRequested = output<void>();
  readonly printRequested = output<void>();
  protected readonly backIcon = LucideArrowLeft;
  protected readonly printIcon = LucidePrinter;
}
