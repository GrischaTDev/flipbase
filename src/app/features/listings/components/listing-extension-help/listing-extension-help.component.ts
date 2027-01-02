import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BROWSER_EXTENSION_STORE_URL } from '../../../../core/config/browser-extension-store';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';

@Component({
  selector: 'app-listing-extension-help',
  imports: [ButtonComponent, ModalShellComponent],
  templateUrl: './listing-extension-help.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class ListingExtensionHelpComponent {
  protected readonly storeUrl = BROWSER_EXTENSION_STORE_URL;
  readonly open = input(false);
  readonly checking = input(false);
  readonly available = input(false);
  readonly attempted = input(false);
  readonly closeRequested = output<void>();
  readonly checkRequested = output<void>();

  onEscape(): void {
    if (this.open()) this.closeRequested.emit();
  }
}
