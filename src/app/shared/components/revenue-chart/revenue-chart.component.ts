import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import type { DashboardTimePoint } from '../../../core/models/flipbase.models';
import { LoggerService } from '../../../core/services/logger.service';
import { ThemeService } from '../../../core/services/theme.service';
import { ButtonComponent } from '../button/button.component';
import { readChartPalette } from './chart-palette';
import {
  REVENUE_CHART_SERIES,
  createRevenueChartConfiguration,
  formatChartAmount,
} from './revenue-chart.config';
import {
  RevenueChartRenderer,
  loadRevenueChart,
  type RevenueChartLoader,
  type RevenueChartStatus,
} from './revenue-chart.renderer';

export const REVENUE_CHART_LOADER = new InjectionToken<RevenueChartLoader>('REVENUE_CHART_LOADER', {
  providedIn: 'root',
  factory: () => loadRevenueChart,
});

interface VisibleRevenueTooltip {
  readonly title: string;
  readonly lines: readonly {
    readonly label: string;
    readonly value: string;
    readonly color: string;
  }[];
  readonly costs: readonly { label: string; value: string }[];
  readonly groupWidth: number;
  readonly guideLeft: number;
  readonly guideTop: number;
  readonly guideHeight: number;
}

/** Ergebnisdiagramm mit vollständiger tabellarischer Alternative. */
@Component({
  selector: 'app-revenue-chart',
  imports: [DecimalPipe, ButtonComponent],
  templateUrl: './revenue-chart.component.html',
  host: {
    class: 'block min-w-0',
    '(window:resize)': 'closeTooltip()',
    '(window:scroll)': 'closeTooltip()',
    '(document:pointerdown)': 'closeOutside($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RevenueChartComponent {
  readonly points = input.required<readonly DashboardTimePoint[]>();
  readonly chartElement = viewChild<ElementRef<HTMLDivElement>>('chart');
  private readonly tooltipElement = viewChild<ElementRef<HTMLElement>>('tooltipBox');
  readonly activeTooltip = signal<VisibleRevenueTooltip | null>(null);
  readonly chartStatus = signal<RevenueChartStatus>('loading');
  private readonly requestedKeyboardPointIndex = signal(0);
  private readonly hiddenSeries = signal<readonly string[]>([]);
  private readonly themeService = inject(ThemeService);
  private readonly palette = computed(() => readChartPalette(this.themeService.currentTheme()));
  private readonly logger = inject(LoggerService);
  private readonly load = inject(REVENUE_CHART_LOADER);
  private readonly destroyRef = inject(DestroyRef);
  private readonly prefersReducedMotion = signal(false);
  private renderer?: RevenueChartRenderer;
  private motionMediaQuery?: MediaQueryList;

  readonly configuration = computed(() => {
    const configuration = createRevenueChartConfiguration(
      this.points(),
      this.palette(),
      this.prefersReducedMotion(),
    );
    return {
      ...configuration,
      series: configuration.series.map((series) => ({
        ...series,
        hidden: this.hiddenSeries().includes(String(series.name ?? '')),
      })),
    };
  });
  readonly legendSeries = computed(() => {
    const palette = this.palette();
    return REVENUE_CHART_SERIES.map((series) => ({
      ...series,
      color: palette[series.tone],
      visible: !this.hiddenSeries().includes(series.label),
    }));
  });
  readonly keyboardPointIndex = computed(() =>
    Math.max(0, Math.min(this.requestedKeyboardPointIndex(), this.points().length - 1)),
  );
  readonly keyboardPointMaximum = computed(() => Math.max(1, this.points().length));
  readonly keyboardPointValue = computed(() =>
    this.points().length ? this.keyboardPointIndex() + 1 : null,
  );
  readonly keyboardPointDescription = computed(() => {
    const point = this.points()[this.keyboardPointIndex()];
    return point
      ? `${point.label}: ${REVENUE_CHART_SERIES.map((series) => `${series.label} ${formatChartAmount(point[series.key], series.key)}`).join(', ')}`
      : 'Keine Datenpunkte verfügbar';
  });

  constructor() {
    effect(() => {
      const configuration = this.configuration();
      this.closeTooltip();
      void this.renderer?.update(configuration);
    });
    afterNextRender(() => this.initializeChart());
    afterRenderEffect(() => {
      const tooltip = this.activeTooltip();
      const box = this.tooltipElement()?.nativeElement;
      const chart = this.chartElement()?.nativeElement;
      if (!tooltip || !box || !chart) return;
      if (typeof box.showPopover === 'function' && !box.matches(':popover-open')) box.showPopover();
      this.positionTooltip(box, tooltip, chart.getBoundingClientRect());
    });
    this.destroyRef.onDestroy(() => {
      this.motionMediaQuery?.removeEventListener('change', this.handleMotionPreferenceChange);
      this.renderer?.destroy();
      this.renderer = undefined;
    });
  }

  toggleSeries(name: string): void {
    this.hiddenSeries.update((hidden) =>
      hidden.includes(name) ? hidden.filter((value) => value !== name) : [...hidden, name],
    );
  }

  retryChart(): void {
    // Browser behalten fehlgeschlagene ES-Modul-Imports im Modulcache.
    if (this.renderer?.reloadRequired) {
      window.location.reload();
      return;
    }
    void this.renderer?.update(this.configuration());
  }
  closeTooltip(): void {
    this.activeTooltip.set(null);
  }
  protected closeOutside(event: PointerEvent): void {
    if (
      this.activeTooltip() &&
      event.target instanceof Node &&
      !this.chartElement()?.nativeElement.contains(event.target)
    )
      this.closeTooltip();
  }
  handleKeyboardBlur(): void {
    this.closeTooltip();
  }
  handleKeyboardFocus(): void {
    this.showPoint(this.keyboardPointIndex());
  }

  handlePointer(event: PointerEvent): void {
    const chart = this.chartElement()?.nativeElement;
    if (!chart || !this.points().length) return;
    const bounds = (chart.querySelector('.apexcharts-grid') ?? chart).getBoundingClientRect();
    const position = Math.min(
      1,
      Math.max(0, (event.clientX - bounds.left) / Math.max(1, bounds.width)),
    );
    const index = Math.min(this.points().length - 1, Math.floor(position * this.points().length));
    if (this.activeTooltip() && this.keyboardPointIndex() === index) return;
    this.requestedKeyboardPointIndex.set(index);
    this.showPoint(index);
  }

  handlePointerLeave(event: PointerEvent): void {
    if (event.pointerType !== 'touch') this.closeTooltip();
  }

  handleKeyboardNavigation(event: KeyboardEvent): void {
    const pointCount = this.points().length;
    if (!pointCount) return;
    let nextIndex = this.keyboardPointIndex();
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        nextIndex = Math.min(nextIndex + 1, pointCount - 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        nextIndex = Math.max(nextIndex - 1, 0);
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = pointCount - 1;
        break;
      case 'Escape':
        event.preventDefault();
        this.closeTooltip();
        return;
      default:
        return;
    }
    event.preventDefault();
    this.requestedKeyboardPointIndex.set(nextIndex);
    this.showPoint(nextIndex);
  }

  private showPoint(index: number): void {
    const point = this.points()[index];
    const chart = this.chartElement()?.nativeElement;
    if (!point || !chart) return this.closeTooltip();
    const bounds = chart.getBoundingClientRect();
    const grid = chart.querySelector('.apexcharts-grid')?.getBoundingClientRect() ?? bounds;
    const groupWidth = grid.width / this.points().length;
    const costs = [
      { label: 'Wareneinsatz', value: formatChartAmount(point.costOfGoodsSold, 'costOfGoodsSold') },
      { label: 'Verkaufskosten', value: formatChartAmount(point.sellingCosts) },
    ];
    if (point.totalExpenses !== null) {
      costs.push(
        { label: 'Einkäufe', value: formatChartAmount(point.expenses) },
        { label: 'Betriebsausgaben', value: formatChartAmount(point.operatingExpenseSpend) },
      );
    }
    this.activeTooltip.set({
      title: point.label,
      lines: REVENUE_CHART_SERIES.map((series) => ({
        label: series.label,
        value: formatChartAmount(point[series.key], series.key),
        color: this.palette()[series.tone],
      })),
      costs,
      groupWidth,
      guideLeft: grid.left - bounds.left + groupWidth * (index + 0.5),
      guideTop: grid.top - bounds.top,
      guideHeight: grid.height,
    });
  }

  private positionTooltip(box: HTMLElement, tooltip: VisibleRevenueTooltip, chart: DOMRect): void {
    const gap = 8;
    const header = document.querySelector('.fb-safe-header')?.getBoundingClientRect();
    const navigation = document.querySelector('.fb-safe-bottom-nav')?.getBoundingClientRect();
    const top = Math.max(0, header?.bottom ?? 0) + gap;
    const bottom = (navigation?.height ? navigation.top : window.innerHeight) - gap;
    const center = chart.left + tooltip.guideLeft;
    const plotTop = chart.top + tooltip.guideTop;
    const plotBottom = plotTop + tooltip.guideHeight;
    const left = center - tooltip.groupWidth / 2 - gap;
    const right = center + tooltip.groupWidth / 2 + gap;
    const width = box.offsetWidth;
    const roomLeft = left - Math.max(gap, chart.left);
    const roomRight = Math.min(window.innerWidth - gap, chart.right) - right;
    const beside = Math.max(roomLeft, roomRight) >= width;
    const above = plotTop - gap - top;
    const below = bottom - plotBottom - gap;
    const details = box.querySelector('dl');
    if (details) {
      details.hidden = false;
      if (box.offsetHeight > (beside ? bottom - top : Math.max(above, below)))
        details.hidden = true;
    }
    const height = box.offsetHeight;
    const x = beside
      ? roomRight >= roomLeft
        ? right
        : left - width
      : chart.left + (chart.width - width) / 2;
    const y = beside
      ? plotTop + (tooltip.guideHeight - height) / 2
      : above >= height || above >= below
        ? plotTop - height - gap
        : plotBottom + gap;
    box.style.left = `${Math.max(gap, Math.min(x, window.innerWidth - width - gap))}px`;
    box.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`;
  }

  private readonly handleMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.prefersReducedMotion.set(event.matches);
  };

  private initializeChart(): void {
    if (typeof window.matchMedia === 'function') {
      this.motionMediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.prefersReducedMotion.set(this.motionMediaQuery.matches);
      this.motionMediaQuery.addEventListener('change', this.handleMotionPreferenceChange);
    }
    const element = this.chartElement()?.nativeElement;
    if (!element) return;
    this.renderer = new RevenueChartRenderer(element, this.load, (status, error) => {
      this.chartStatus.set(status);
      if (error) this.logger.error('Diagramm konnte nicht geladen werden!', error);
    });
    void this.renderer.update(this.configuration());
  }
}
