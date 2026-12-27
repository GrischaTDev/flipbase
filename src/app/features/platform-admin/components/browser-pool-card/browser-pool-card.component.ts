import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { requestedLoading } from '../../../../core/utils/requested-loading';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import {
  BROWSER_POOL_LIMITS,
  type BrowserPoolMetrics,
  formatMemorySize,
  hostMemoryUsedPercent,
} from '../../models/browser-pool';
import { BrowserPoolService } from '../../services/browser-pool.service';
import {
  BROWSER_POOL_LIMIT_KEY,
  BROWSER_POOL_METRICS_KEY,
} from '../../services/platform-page-reads';

export const BROWSER_POOL_REFRESH_MS = 30_000;

function wholeNumber(control: AbstractControl): ValidationErrors | null {
  const value = control.value as number | null;
  return value === null || Number.isInteger(value) ? null : { wholeNumber: true };
}

@Component({
  selector: 'app-browser-pool-card',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    NoticeBannerComponent,
    NumberInputComponent,
  ],
  templateUrl: './browser-pool-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrowserPoolCardComponent {
  private readonly api = inject(BrowserPoolService);
  private readonly prepared = inject(PreparedReadService);
  private readonly destroyRef = inject(DestroyRef);
  private loadRequest: Promise<void> | null = null;

  readonly limits = BROWSER_POOL_LIMITS;
  readonly configuredLimit = signal<number | null>(null);
  readonly metrics = signal<BrowserPoolMetrics | null>(null);
  readonly loading = signal(false);
  readonly measuring = requestedLoading(this.loading);
  readonly saving = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly metricsError = signal<string | null>(null);
  readonly saveError = signal<string | null>(null);
  readonly saveSuccess = signal<string | null>(null);

  readonly maxSelectableLimit = computed(() => {
    const hostCapacity = this.metrics()?.hostCapacity;
    if (hostCapacity !== undefined)
      return Math.max(BROWSER_POOL_LIMITS.min, Math.min(BROWSER_POOL_LIMITS.max, hostCapacity));
    return BROWSER_POOL_LIMITS.max;
  });

  readonly effectiveLimit = computed(() => {
    const configured = this.configuredLimit();
    const host = this.metrics()?.hostCapacity;
    if (configured === null) return null;
    return host !== undefined ? Math.min(configured, host) : configured;
  });

  readonly poolUsagePercent = computed(() => {
    const active = this.metrics()?.activeBrowsers ?? 0;
    const effective = this.effectiveLimit();
    if (!effective || effective <= 0) return 0;
    return Math.min(100, Math.round((active / effective) * 100));
  });

  readonly hostRamPercent = computed(() => {
    const current = this.metrics();
    return current ? hostMemoryUsedPercent(current) : 0;
  });

  readonly hostRamUsedBytes = computed(() => {
    const current = this.metrics();
    if (!current) return 0;
    return Math.max(0, current.hostMemoryTotalBytes - current.hostMemoryAvailableBytes);
  });

  readonly settingsForm = new FormGroup({
    maxBrowsers: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(BROWSER_POOL_LIMITS.min),
      Validators.max(BROWSER_POOL_LIMITS.max),
      wholeNumber,
    ]),
  });

  constructor() {
    const limit = this.prepared.take<number>(BROWSER_POOL_LIMIT_KEY);
    if (limit) this.showLimit(limit.value);
    const metrics = this.prepared.take<BrowserPoolMetrics>(BROWSER_POOL_METRICS_KEY);
    if (metrics) this.metrics.set(metrics.value);
    if (!limit || !metrics) void this.load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) void this.load();
    }, BROWSER_POOL_REFRESH_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  load(): Promise<void> {
    if (this.loadRequest) return this.loadRequest;
    if (this.destroyRef.destroyed) return Promise.resolve();
    this.loadRequest = this.readAll().finally(() => {
      this.loadRequest = null;
    });
    return this.loadRequest;
  }

  measure(): void {
    void this.load();
    this.measuring.start();
  }

  private showLimit(limit: number): void {
    this.configuredLimit.set(limit);
    this.loadError.set(null);
    if (this.settingsForm.pristine && !this.saving()) {
      this.settingsForm.reset({ maxBrowsers: limit }, { emitEvent: false });
    }
  }

  private async readAll(): Promise<void> {
    this.loading.set(true);
    try {
      const [limitResult, metricsResult] = await Promise.allSettled([
        this.prepared.read(BROWSER_POOL_LIMIT_KEY, () => this.api.readPoolLimit()),
        this.prepared.read(BROWSER_POOL_METRICS_KEY, () => this.api.readMetrics()),
      ]);
      if (this.destroyRef.destroyed) return;
      if (limitResult.status === 'fulfilled') {
        this.showLimit(limitResult.value);
      } else {
        this.loadError.set('Das Browserlimit konnte nicht geladen werden.');
      }
      if (metricsResult.status === 'fulfilled') {
        this.metrics.set(metricsResult.value);
        this.metricsError.set(null);
      } else {
        this.metricsError.set('Die Live-Leistungsdaten des Browserdienstes sind nicht erreichbar.');
      }
    } finally {
      if (!this.destroyRef.destroyed) this.loading.set(false);
    }
  }

  async saveLimit(): Promise<void> {
    if (this.saving()) return;
    this.saveError.set(null);
    this.saveSuccess.set(null);
    const control = this.settingsForm.controls.maxBrowsers;
    const requested = control.value;
    const maxAllowed = this.maxSelectableLimit();
    if (
      control.invalid ||
      typeof requested !== 'number' ||
      !Number.isInteger(requested) ||
      requested < BROWSER_POOL_LIMITS.min ||
      requested > maxAllowed
    ) {
      this.saveError.set(
        `Wähle eine ganze Zahl zwischen ${BROWSER_POOL_LIMITS.min} und ${maxAllowed}.`,
      );
      return;
    }
    this.saving.set(true);
    try {
      const saved = await this.api.setPoolLimit(requested);
      if (this.destroyRef.destroyed) return;
      this.configuredLimit.set(saved);
      this.settingsForm.reset({ maxBrowsers: saved }, { emitEvent: false });
      this.saveSuccess.set(
        saved === 1
          ? 'Ab sofort ist 1 aktiver Browserplatz freigegeben.'
          : `Ab sofort sind bis zu ${saved} parallele Browserplätze freigegeben.`,
      );
    } catch (error) {
      if (this.destroyRef.destroyed) return;
      this.saveError.set(
        error instanceof Error && error.message
          ? error.message
          : 'Die Browserplätze konnten nicht gespeichert werden.',
      );
    } finally {
      if (!this.destroyRef.destroyed) this.saving.set(false);
    }
  }

  formatMemory(bytes: number): string {
    return formatMemorySize(bytes);
  }

  formatDecimal(value: number, digits = 1): string {
    return value.toLocaleString('de-DE', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }
}
