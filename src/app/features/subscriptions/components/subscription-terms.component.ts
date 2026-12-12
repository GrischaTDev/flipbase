import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-subscription-terms',
  templateUrl: './subscription-terms.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block space-y-2 text-[13px] leading-5 text-fb-text-secondary' },
})
export class SubscriptionTermsComponent {
  readonly additionalAccounts = input(false);
}
