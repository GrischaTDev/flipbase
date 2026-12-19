import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { formatElapsedTime } from '../../models/elapsed-time';
import type { VintedRequestAccount } from '../../models/vinted-request-accounts';
import {
  VINTED_REQUEST_METHOD_LABELS,
  formatMegabytes,
  formatPercent,
  formatSeconds,
  vintedRequestResult,
  vintedRequestRunColor,
} from '../../models/vinted-request-runs';
import { VintedRequestRunsService } from '../../services/vinted-request-runs.service';
import { VintedRequestLegendComponent } from './vinted-request-legend.component';
import { VintedRequestRunDetailsComponent } from './vinted-request-run-details.component';

const WINDOW_MS = 3_600_000;

/** Alle Läufe der letzten Stunde je Konto auf einer gemeinsamen Zeitachse. */
@Component({
  selector: 'app-vinted-request-timeline',
  imports: [
    BadgeComponent,
    CardComponent,
    DatePipe,
    VintedRequestLegendComponent,
    VintedRequestRunDetailsComponent,
  ],
  templateUrl: './vinted-request-timeline.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block space-y-4' },
})
export class VintedRequestTimelineComponent {
  private readonly service = inject(VintedRequestRunsService);
  readonly accounts = input.required<readonly VintedRequestAccount[]>();
  readonly now = input.required<number>();

  private readonly chosenId = signal<number | null>(null);
  private readonly runs = computed(() =>
    this.accounts()
      .flatMap((account) => account.runs)
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)),
  );
  /** Ohne eigene Auswahl folgt die Ansicht dem neuesten Lauf. */
  protected readonly selected = computed(
    () => this.runs().find((run) => run.id === this.chosenId()) ?? this.runs()[0] ?? null,
  );
  private readonly selectedId = computed(() => this.selected()?.id);
  private readonly details = resource({
    params: () => this.selectedId(),
    loader: ({ params }) => this.service.run(params),
  });
  protected readonly detailedRun = computed(() =>
    this.details.hasValue() ? this.details.value() : null,
  );

  protected readonly rows = computed(() =>
    this.accounts().map((account) => ({
      id: account.id,
      label: account.label,
      runs: account.runs.flatMap((run) => {
        const age = Math.max(0, this.now() - Date.parse(run.startedAt));
        if (age >= WINDOW_MS) return [];
        const outcome = vintedRequestResult(run.result).label;
        return [
          {
            id: run.id,
            startedAt: run.startedAt,
            left: (1 - age / WINDOW_MS) * 100,
            color: vintedRequestRunColor(run),
            round: run.method === 'direct',
            description: `${VINTED_REQUEST_METHOD_LABELS[run.method]}, ${outcome}`,
          },
        ];
      }),
    })),
  );
  protected readonly metrics = computed(() => {
    const run = this.selected();
    return run
      ? [
          { label: 'Dauer', value: formatSeconds(run.durationMs) },
          { label: 'CPU-Zeit', value: formatSeconds(run.cpuMs) },
          { label: 'Serverlast', value: formatPercent(run.serverLoadPercent) },
          { label: 'Speicher', value: formatMegabytes(run.memoryBytes) },
        ]
      : [];
  });

  protected readonly methodLabels = VINTED_REQUEST_METHOD_LABELS;
  protected readonly result = vintedRequestResult;
  protected readonly elapsed = formatElapsedTime;

  protected choose(id: number): void {
    this.chosenId.set(id);
  }
}
