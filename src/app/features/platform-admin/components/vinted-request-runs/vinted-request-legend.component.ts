import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Farberklärung für direkte Abrufe, Chrome und Probleme. */
@Component({
  selector: 'app-vinted-request-legend',
  templateUrl: './vinted-request-legend.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap gap-x-3.5 gap-y-1 text-label text-fb-text-secondary' },
})
export class VintedRequestLegendComponent {
  readonly problems = input(false);
}
