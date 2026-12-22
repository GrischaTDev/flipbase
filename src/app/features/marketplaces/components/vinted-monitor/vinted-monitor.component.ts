import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { VintedModerationComponent } from './vinted-moderation.component';
import { continuousDays, date } from './vinted-monitor';
import { snapshot } from './vinted-dsa-snapshot';

@Component({
  selector: 'app-vinted-monitor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vinted-monitor.component.html',
  imports: [PageHeaderComponent, VintedModerationComponent],
})
export class VintedMonitorComponent {
  private readonly monitor = inject(VintedMonitorService);
  readonly date = date;
  readonly archive = resource({
    loader: ({ abortSignal }) => this.monitor.archive(abortSignal),
  });
  readonly days = computed(() =>
    continuousDays([...snapshot, ...(this.archive.hasValue() ? this.archive.value() : [])]),
  );
  readonly latest = computed(() => this.days()[this.days().length - 1]);
}
