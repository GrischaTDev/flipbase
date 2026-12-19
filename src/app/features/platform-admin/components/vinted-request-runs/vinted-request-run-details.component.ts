import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { formatSeconds, type VintedRequestRun } from '../../models/vinted-request-runs';

/** Einzelabrufe und Zusatzangaben eines Laufs. */
@Component({
  selector: 'app-vinted-request-run-details',
  templateUrl: './vinted-request-run-details.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class VintedRequestRunDetailsComponent {
  readonly run = input.required<VintedRequestRun>();
  protected readonly seconds = formatSeconds;
}
