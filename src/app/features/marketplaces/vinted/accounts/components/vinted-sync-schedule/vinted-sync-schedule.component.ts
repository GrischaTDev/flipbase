import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { LucideSettings, LucideLogIn, LucidePlay, LucidePause } from '@lucide/angular';
import { VintedMessageSettingsComponent } from '../../../messages/components/vinted-message-settings/vinted-message-settings.component';
import { VintedFavoriteSettingsComponent } from '../../../messages/components/vinted-favorite-settings/vinted-favorite-settings.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import type { BadgeTone } from '../../../../../../shared/components/badge/badge.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import type {
  AccountScope,
  MarketplaceConnection,
} from '../../../../shared/models/marketplace.models';
import { vintedAccountBanLabel } from '../../models/marketplace-presentation';
import {
  MARKETPLACE_SYNC_LOGIN_RETRY_LABEL,
  MARKETPLACE_SYNC_PAUSE_LABELS,
} from '../../models/marketplace-sync-schedule';
import type { MarketplaceSyncSchedule } from '../../models/marketplace-sync-schedule';
import { MarketplaceSyncScheduleStore } from '../../services/marketplace-sync-schedule.store';

export interface VintedSyncHeaderState extends AccountScope {
  readonly status: { label: string; tone: BadgeTone } | null;
  readonly notice: { text: string; alert: boolean; retry: boolean } | null;
  readonly loading: boolean;
  /** Abrufabstand der eingeschalteten Automatik; `null`, solange sie aus oder unbekannt ist. */
  readonly intervalMinutes: number | null;
  readonly reload: () => void;
}

@Component({
  selector: 'app-vinted-sync-schedule',
  imports: [
    VintedFavoriteSettingsComponent,
    VintedMessageSettingsComponent,
    ButtonComponent,
    NoticeBannerComponent,
    CustomSelectComponent,
    ModalShellComponent,
  ],
  templateUrl: './vinted-sync-schedule.component.html',
  providers: [MarketplaceSyncScheduleStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedSyncScheduleComponent {
  readonly settingsIcon = LucideSettings;
  readonly loginIcon = LucideLogIn;
  readonly playIcon = LucidePlay;
  readonly pauseIcon = LucidePause;
  readonly account = input.required<MarketplaceConnection>();
  readonly canManage = input(false);
  readonly compact = input(false);
  readonly settingsPresentation = input<'center' | 'adaptive'>('center');
  readonly synchronized = output<MarketplaceSyncSchedule>();
  readonly headerStateChanged = output<VintedSyncHeaderState>();
  readonly store = inject(MarketplaceSyncScheduleStore);
  readonly settingsOpen = signal(false);
  private settingsAccountKey: string | null = null;
  readonly intervalOptions = computed(() =>
    this.store.availability().allowedIntervals.map((value) => ({
      value,
      label: `Alle ${value} Minuten`,
    })),
  );
  readonly pausedText = computed(() => {
    const schedule = this.store.schedule();
    const reason = schedule?.pausedReason;
    if (reason === 'needs_login' && schedule?.enabled) return MARKETPLACE_SYNC_LOGIN_RETRY_LABEL;
    return reason ? MARKETPLACE_SYNC_PAUSE_LABELS[reason] : null;
  });
  readonly headerStatus = computed<{ label: string; tone: BadgeTone } | null>(() => {
    const account = this.account();
    const status = account.status;
    const schedule = this.store.schedule();
    if (account.accountBanned && status !== 'disconnected')
      return { label: vintedAccountBanLabel(account.accountBanUntil), tone: 'critical' };
    if (status === 'blocked') return { label: 'Kontoprüfung erforderlich', tone: 'critical' };
    if (status === 'paused' || (schedule && !schedule.enabled))
      return { label: 'Automatik pausiert', tone: 'caution' };
    if (status !== 'connected') return { label: 'Anmeldung erforderlich', tone: 'caution' };
    if (schedule?.pausedReason) return { label: 'Abruf wartet', tone: 'caution' };
    if (schedule?.enabled && this.store.serviceUnreachable())
      return { label: 'Automatik nicht erreichbar', tone: 'caution' };
    return null;
  });
  readonly headerNotice = computed(() => {
    if (this.settingsOpen()) return null;
    const error = this.store.error();
    if (error) return { text: error, alert: true, retry: true };
    const paused = this.pausedText();
    if (paused) return { text: paused, alert: false, retry: false };
    if (this.store.schedule()?.enabled && this.store.serviceUnreachable())
      return {
        text: 'Der Automatikdienst ist momentan nicht erreichbar. Gespeicherte Daten bleiben lesbar.',
        alert: false,
        retry: true,
      };
    return null;
  });
  constructor() {
    effect(() => {
      const account = this.account();
      const headerState: VintedSyncHeaderState = {
        workspaceId: account.workspaceId,
        connectionId: account.connectionId,
        status: this.headerStatus(),
        notice: this.headerNotice(),
        loading: this.store.loading(),
        intervalMinutes: this.store.schedule()?.enabled
          ? (this.store.schedule()?.intervalMinutes ?? null)
          : null,
        reload: () => void this.store.reload(),
      };
      untracked(() => this.headerStateChanged.emit(headerState));
    });
    effect(() => {
      const schedule = this.store.schedule();
      const account = this.account();
      if (
        this.canManage() &&
        schedule?.lastSuccessAt &&
        schedule.workspaceId === account.workspaceId &&
        schedule.connectionId === account.connectionId &&
        (!account.lastSyncedAt ||
          Date.parse(schedule.lastSuccessAt) > Date.parse(account.lastSyncedAt))
      )
        this.synchronized.emit(schedule);
    });
    effect(() => {
      const account = this.account();
      const canManage = this.canManage();
      const key = JSON.stringify([account.workspaceId, account.connectionId]);
      if (key !== this.settingsAccountKey || !canManage) {
        this.settingsOpen.set(false);
      }
      this.settingsAccountKey = key;
      this.store.account.set(account);
      this.store.manageAllowed.set(canManage);
    });
  }
}
