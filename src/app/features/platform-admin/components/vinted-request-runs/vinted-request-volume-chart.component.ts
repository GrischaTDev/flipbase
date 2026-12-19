import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { VintedRequestBucket } from '../../models/vinted-request-runs';
import { VintedRequestLegendComponent } from './vinted-request-legend.component';

const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const AXIS_LABELS = 6;

/** Gestapelte Säulen: Abrufe je Zeitabschnitt, getrennt nach Weg und Problemen. */
@Component({
  selector: 'app-vinted-request-volume-chart',
  imports: [VintedRequestLegendComponent],
  templateUrl: './vinted-request-volume-chart.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
})
export class VintedRequestVolumeChartComponent {
  readonly buckets = input.required<readonly VintedRequestBucket[]>();
  readonly bucketMinutes = input.required<number>();

  protected readonly hasProblems = computed(() => this.buckets().some((entry) => entry.problems));
  protected readonly peak = computed(() =>
    Math.max(1, ...this.buckets().map((entry) => entry.direct + entry.browser + entry.problems)),
  );
  protected readonly columns = computed(() => {
    const buckets = this.buckets();
    const step = Math.max(1, Math.ceil(buckets.length / AXIS_LABELS));
    return buckets.map((entry, index) => ({
      ...entry,
      label: this.label(entry.startedAt),
      // Am rechten Rand wäre für eine Beschriftung kein Platz mehr.
      axis: index % step === 0 && index < buckets.length - 2 ? this.axisLabel(entry.startedAt) : '',
      alignEnd: index > buckets.length / 2,
      parts: [
        { count: entry.problems, color: 'bg-fb-chart-failed-request' },
        { count: entry.browser, color: 'bg-fb-chart-browser-request' },
        { count: entry.direct, color: 'bg-fb-chart-direct-request' },
      ].filter((part) => part.count > 0),
    }));
  });

  private axisLabel(startedAt: string): string {
    return (this.bucketMinutes() < 360 ? TIME : DAY).format(new Date(startedAt));
  }

  private label(startedAt: string): string {
    const date = new Date(startedAt);
    if (this.bucketMinutes() >= 1440) return DAY.format(date);
    const until = TIME.format(new Date(date.getTime() + this.bucketMinutes() * 60_000));
    const time = `${TIME.format(date)} – ${until}`;
    return this.bucketMinutes() < 360 ? time : `${DAY.format(date)}, ${time}`;
  }
}
