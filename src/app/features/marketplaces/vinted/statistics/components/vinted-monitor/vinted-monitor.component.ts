import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import { PageHeaderComponent } from '../../../../../../shared/components/page-header/page-header.component';
import { VintedModerationComponent } from './vinted-moderation.component';
import { continuousDays, date } from './vinted-monitor';
import { snapshot } from './vinted-dsa-snapshot';

type ModerationArchive = Awaited<ReturnType<VintedMonitorService['archive']>>;

@Component({
  selector: 'app-vinted-monitor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vinted-monitor.component.html',
  imports: [PageHeaderComponent, VintedModerationComponent],
})
export class VintedMonitorComponent {
  private readonly monitor = inject(VintedMonitorService);
  private readonly preparedReads = inject(PreparedReadService);
  readonly date = date;
  readonly archive = resource({
    stream: ({ abortSignal }) => {
      const key = vintedPreparedReadKeys.moderationArchive();
      const prepared = this.preparedReads.take<ModerationArchive>(key);
      if (prepared) return signal({ value: prepared.value });
      return this.preparedReads
        .read(key, () => this.monitor.archive(abortSignal))
        .then((value) => signal({ value }));
    },
  });
  readonly days = computed(() =>
    continuousDays([...snapshot, ...(this.archive.hasValue() ? this.archive.value() : [])]),
  );
  readonly latest = computed(() => this.days()[this.days().length - 1]);
}
