import type {
  DashboardComparison,
  DashboardReport,
  DashboardTrendPoint,
} from '../../../../core/models/flipbase.models';
import {
  ChangeDetectionStrategy,
  ElementRef,
  viewChild,
  afterRenderEffect,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import type { OverviewMetric } from '../../dashboard.component';
import { DashboardViewState } from '../../services/dashboard-view-state';

const number = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

@Component({
  selector: 'app-dashboard-trend',
  templateUrl: './dashboard-trend.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardTrendComponent {
  readonly metrics = input.required<readonly OverviewMetric[]>();
  readonly series = input.required<DashboardReport['trend']>();
  readonly previous = input.required<DashboardComparison>();
  /** Bleibt bei einer Aktualisierung derselben Auswahl gleich und erhält so die Ablesestelle. */
  private readonly axis = computed(() =>
    this.series()
      .current.map((point) => point.label)
      .join('|'),
  );
  readonly inspecting = linkedSignal(() => {
    this.axis();
    this.key();
    return false;
  });
  readonly hasPrevious = computed(() => this.series().previous.some((point) => point.sales > 0));
  readonly comparison = input.required<string>();
  readonly key = inject(DashboardViewState).metric;
  readonly metric = computed(() => this.metrics().find((item) => item.key === this.key())!);
  readonly index = linkedSignal(() => this.axis().split('|').length - 1);
  private readonly plot = viewChild.required<ElementRef<HTMLElement>>('plotArea');
  private readonly width = signal(0);
  constructor() {
    afterRenderEffect((cleanup) => {
      const observer = new ResizeObserver(([entry]) => this.width.set(entry.contentRect.width));
      observer.observe(this.plot().nativeElement);
      cleanup(() => observer.disconnect());
    });
  }
  readonly labels = computed(() => {
    const points = this.series().current;
    const last = points.length - 1;
    const capacity = Math.max(1, Math.floor(this.width() / 52));
    const stride = Math.max(1, Math.ceil(last / capacity));
    const intervals = Math.max(0, Math.floor(last / stride));
    return Array.from({ length: intervals + 1 }, (_, n) => {
      const i = intervals ? Math.round((n * last) / intervals) : 0;
      return { ...points[i], x: this.graph().x(i) / 6 };
    });
  });
  readonly position = computed(() => this.graph().x(this.index()) / 6);
  readonly graph = computed(() => {
    const { current, previous } = this.series(),
      key = this.key();
    const values = [...current, ...previous]
      .map((item) => item[key])
      .filter((value) => value !== null);
    const low = Math.min(0, ...values),
      high = Math.max(0, ...values);
    const step = key === 'sales' ? Math.max(1, Math.ceil(high / 3)) : (high - low || 3) / 3;
    const size = Math.max(current.length, previous.length, 1);
    const x = (i: number) => (size === 1 ? 300 : (i * 600) / (size - 1));
    const y = (v: number) => 150 - ((v - low) * 144) / (step * 3);
    const line = (data: readonly DashboardTrendPoint[]) => {
      let path = '',
        last: number | null = null;
      const dots = data.map((point, i) => {
        const v = point[key];
        if (v === null) {
          last = null;
          return null;
        }
        const mid = (x(i) + x(i - 1)) / 2;
        path +=
          last === null
            ? 'M' + x(i) + ' ' + y(v)
            : ' C' + mid + ' ' + y(last) + ' ' + mid + ' ' + y(v) + ' ' + x(i) + ' ' + y(v);
        last = v;
        return {
          x: x(i),
          y: y(v),
          single: data[i - 1]?.[key] == null && data[i + 1]?.[key] == null,
        };
      });
      const area =
        data.length > 1 && dots.every(Boolean)
          ? path + ' L' + x(data.length - 1) + ' 150 L0 150 Z'
          : null;
      return { path, dots, area };
    };
    return {
      current: line(current),
      previous: line(this.hasPrevious() ? previous : []),
      ticks: [3, 2, 1, 0].map((i) => this.format(low + i * step)),
      x,
    };
  });
  readonly totals = computed(() => {
    const previous = this.previous();
    const value = {
      revenue: previous.revenue,
      'gross-profit': previous.grossProfit,
      margin: previous.averageMarginPercent,
      sales: this.series().previous.reduce((sum, p) => sum + p.sales, 0),
    }[this.key()];
    return {
      current: this.metric().value,
      previous:
        previous.label + ' · ' + (this.hasPrevious() ? this.format(value) : 'Keine Verkäufe'),
    };
  });
  readonly summary = computed(() => {
    const { current, previous } = this.series(),
      i = this.index(),
      key = this.key();
    const describe = (point?: DashboardTrendPoint) =>
      point
        ? (point.weekday ? point.weekday + ' ' : '') + point.label + ' · ' + this.format(point[key])
        : '–';
    return {
      current: describe(current[i]),
      previous: this.hasPrevious() ? describe(previous[i]) : 'Keine Verkäufe',
    };
  });
  private format(value: number | null) {
    if (value === null) return '–';
    if (this.key() === 'sales') return number.format(value);
    return this.key() === 'margin' ? number.format(value) + ' %' : money.format(value);
  }
  move(event: PointerEvent) {
    this.inspecting.set(true);
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const max = this.series().current.length - 1;
    this.index.set(
      Math.max(0, Math.min(max, Math.round(((event.clientX - rect.left) / rect.width) * max))),
    );
  }
  step(event: KeyboardEvent) {
    const last = this.series().current.length - 1;
    switch (event.key) {
      case 'Escape':
        this.inspecting.set(false);
        return;
      case 'ArrowRight':
      case 'ArrowUp':
        this.index.update((i) => Math.min(last, i + 1));
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        this.index.update((i) => Math.max(0, i - 1));
        break;
      case 'Home':
        this.index.set(0);
        break;
      case 'End':
        this.index.set(last);
        break;
      default:
        return;
    }
    this.inspecting.set(true);
    event.preventDefault();
  }
}
