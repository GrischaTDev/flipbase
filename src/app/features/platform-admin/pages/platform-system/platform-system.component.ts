import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { LucideActivity as Activity, LucideDynamicIcon } from '@lucide/angular';
import {
  PLATFORM_FEATURE_AREAS,
  PlatformFeatureArea,
  PlatformFeatureKey,
} from '../../../../core/models/platform-feature.model';
import { PlatformFeatureSwitchService } from '../../../../core/services/platform-feature-switch.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { PlatformDashboardService } from '../../services/platform-dashboard.service';
import { PlatformDashboardHeaderComponent } from '../../components/platform-dashboard/platform-dashboard-header.component';
import { PlatformHealthMonitor } from '../../services/platform-health-monitor.service';
import { PlatformErrorAreasComponent } from '../../components/platform-dashboard/platform-error-areas.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { SniperBrowserConnectComponent } from '../../components/sniper-browser-connect/sniper-browser-connect.component';
import { BrowserPoolCardComponent } from '../../components/browser-pool-card/browser-pool-card.component';
import { VintedFeedSourcesCardComponent } from '../../components/vinted-feed-sources-card/vinted-feed-sources-card.component';
import type { SniperBrowserStatus } from '../../models/sniper-browser.model';

import {
  SNIPER_BROWSER_STATUS_KEY,
  loadSniperBrowserStatus,
} from '../../services/platform-page-reads';
import { SniperBrowserService } from '../../services/sniper-browser.service';

const REFRESH_INTERVAL_MS = 30_000;
/** Beim Öffnen genügt der Schalterstand, den die Vorbereitung der Seite gerade gelesen hat. */
const OPENING_SWITCH_AGE_MS = 10_000;

@Component({
  selector: 'app-platform-system',
  providers: [PlatformDashboardService, PlatformHealthMonitor],
  imports: [
    DatePipe,
    LucideDynamicIcon,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    PlatformDashboardHeaderComponent,
    PlatformErrorAreasComponent,
    SniperBrowserConnectComponent,
    BrowserPoolCardComponent,
    TextFieldComponent,
    VintedFeedSourcesCardComponent,
  ],
  templateUrl: './platform-system.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformSystemComponent implements OnInit {
  readonly dashboard = inject(PlatformDashboardService);
  readonly monitor = inject(PlatformHealthMonitor);
  private readonly featureSwitches = inject(PlatformFeatureSwitchService);
  private readonly prepared = inject(PreparedReadService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly browser = inject(SniperBrowserService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly sourcesCard = viewChild(VintedFeedSourcesCardComponent);
  private readonly browserPoolCard = viewChild(BrowserPoolCardComponent);
  private browserStatusRequest: Promise<SniperBrowserStatus | null> | null = null;

  readonly systemIcon = Activity;

  readonly areas = PLATFORM_FEATURE_AREAS;

  private readonly editedAt = new Map<PlatformFeatureKey, string | undefined>();
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly switchError = signal<string | null>(null);
  readonly savingKey = signal<PlatformFeatureKey | null>(null);
  readonly messageDrafts = signal<Partial<Record<PlatformFeatureKey, string>>>({});
  readonly browserOpen = signal(false);
  private readonly browserStatus = signal<SniperBrowserStatus | null>(null);
  readonly browserNeedsAttention = computed(() => {
    const status = this.browserStatus();
    return status?.state === 'interaction_required' || status?.state === 'manual';
  });
  readonly browserCanOpen = computed(() => {
    const status = this.browserStatus();
    return (
      status?.state === 'interaction_required' || (status?.state === 'manual' && !!status.sessionId)
    );
  });

  ngOnInit(): void {
    const browser = this.dashboard.revoked()
      ? null
      : this.prepared.take<SniperBrowserStatus | null>(SNIPER_BROWSER_STATUS_KEY);
    if (browser) this.browserStatus.set(browser.value);
    void this.load(OPENING_SWITCH_AGE_MS, !browser);
    const timer = setInterval(() => {
      if (!document.hidden) void this.load();
    }, REFRESH_INTERVAL_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  refresh(): void {
    void this.monitor.load();
    void this.load();
    void this.browserPoolCard()?.load();
    void this.sourcesCard()?.load();
  }

  async load(switchAge = 0, withBrowser = true): Promise<void> {
    if (this.loading() || this.dashboard.revoked()) return;
    this.loading.set(true);

    if (withBrowser) this.loadBrowserStatus();
    try {
      await this.featureSwitches.refresh(switchAge);
      this.error.set(null);
    } catch {
      this.error.set('Der Systemzustand konnte nicht geladen werden.');
    } finally {
      this.loading.set(false);
    }
  }

  private loadBrowserStatus(): void {
    const browserStatus = this.prepared.read(SNIPER_BROWSER_STATUS_KEY, () =>
      loadSniperBrowserStatus(this.browser),
    );
    this.browserStatusRequest = browserStatus;
    void browserStatus.then((status) => {
      if (!this.destroyRef.destroyed && this.browserStatusRequest === browserStatus) {
        this.browserStatus.set(status);
      }
    });
  }

  closeBrowser(): void {
    this.browserOpen.set(false);
    void this.load();
  }

  available(area: PlatformFeatureArea) {
    return !this.error() && !this.dashboard.revoked() && !!this.featureSwitches.switchFor(area.key);
  }
  isEnabled(area: PlatformFeatureArea): boolean {
    return this.featureSwitches.switchFor(area.key)?.enabled !== false;
  }

  messageFor(area: PlatformFeatureArea): string {
    return (
      this.messageDrafts()[area.key] ??
      this.featureSwitches.switchFor(area.key)?.maintenanceMessage ??
      ''
    );
  }

  setMessage(area: PlatformFeatureArea, value: string): void {
    if (!this.editedAt.has(area.key))
      this.editedAt.set(area.key, this.featureSwitches.switchFor(area.key)?.updatedAt);
    this.messageDrafts.update((drafts) => ({ ...drafts, [area.key]: value }));
  }

  async toggle(area: PlatformFeatureArea): Promise<void> {
    if (this.savingKey()) return;
    const previous = this.featureSwitches.switchFor(area.key);
    if (!previous || this.dashboard.revoked()) return;
    const enable = !previous.enabled;
    if (
      !enable &&
      !(await this.confirmDialog.frage({
        titel: `${area.label} für alle abschalten?`,
        text: `Alle Nutzer sehen statt ${area.label} eine Wartungsseite. Die Server-Dienste nehmen für diesen Bereich keine neuen Aufträge an, bis du ihn wieder einschaltest.`,
        bestaetigenText: 'Abschalten',
        abbrechenText: 'Abbrechen',
        gefahr: true,
      }))
    )
      return;
    this.savingKey.set(area.key);
    this.switchError.set(null);
    try {
      await this.featureSwitches.refresh(0);
      const current = this.featureSwitches.switchFor(area.key);
      if (
        !current ||
        current.updatedAt !== previous.updatedAt ||
        (this.editedAt.has(area.key) && this.editedAt.get(area.key) !== current.updatedAt)
      ) {
        this.editedAt.set(area.key, current?.updatedAt);
        this.switchError.set(
          area.label +
            ' wurde zwischenzeitlich geändert. Bitte prüfe den aktuellen Zustand vor dem Umschalten.',
        );
        return;
      }
      // Beim Wiedereinschalten wird der Wartungstext verworfen.
      await this.featureSwitches.set(
        area.key,
        enable,
        enable ? null : this.messageFor(area) || null,
      );
      this.editedAt.delete(area.key);
      this.messageDrafts.update((drafts) => {
        const next = { ...drafts };
        delete next[area.key];
        return next;
      });
    } catch {
      this.switchError.set(`${area.label} konnte nicht umgeschaltet werden.`);
    } finally {
      this.savingKey.set(null);
    }
  }
}
