import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { LucideDynamicIcon, LucidePause } from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { formatElapsedTime } from '../../models/elapsed-time';
import {
  formatCountdown,
  vintedRequestAccountStatus,
  type VintedRequestAccount,
} from '../../models/vinted-request-accounts';
import {
  VINTED_REQUEST_METHOD_LABELS,
  formatSeconds,
  vintedRequestRunColor,
} from '../../models/vinted-request-runs';

const RING_LENGTH = 2 * Math.PI * 22;
const BAR_COUNT = 13;
const BAR_HEIGHT_PX = 34;
/** Ab dieser Dauer ist ein Balken voll ausgeschlagen. */
const FULL_BAR_MS = 16_000;

/** Eine Karte je Konto mit Restzeit bis zum nächsten Abgleich und den letzten Läufen. */
@Component({
  selector: 'app-vinted-request-account-cards',
  imports: [BadgeComponent, LucideDynamicIcon],
  templateUrl: './vinted-request-account-cards.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class VintedRequestAccountCardsComponent {
  readonly accounts = input.required<readonly VintedRequestAccount[]>();
  readonly now = input.required<number>();
  /** Kontoname, auf den die Liste gefiltert ist; leer zeigt alle. */
  readonly selected = model('');

  protected readonly pausedIcon = LucidePause;
  protected readonly ringLength = RING_LENGTH;
  protected readonly cards = computed(() => {
    const now = this.now();
    return this.accounts()
      .map((account) => {
        const status = vintedRequestAccountStatus(account, now);
        const latest = account.runs[0];
        const due = account.enabled ? account.nextDueAt : null;
        const remaining =
          due === null
            ? 0
            : Math.min(1, Math.max(0, (due - now) / (account.intervalMinutes * 60_000)));
        return {
          id: account.id,
          label: account.label,
          status,
          running: account.activity === 'running',
          countdown: due === null ? null : formatCountdown(due, now),
          ringOffset: RING_LENGTH * (1 - remaining),
          elapsed: latest ? formatElapsedTime(latest.startedAt, now) : 'Noch kein Abruf',
          method: latest ? VINTED_REQUEST_METHOD_LABELS[latest.method] : null,
          direct: latest?.method === 'direct',
          duration: formatSeconds(latest?.durationMs ?? null),
          bars: account.runs
            .slice(0, BAR_COUNT)
            .reverse()
            .map((run) => ({
              id: run.id,
              color: vintedRequestRunColor(run),
              height: Math.max(4, Math.min(1, (run.durationMs ?? 0) / FULL_BAR_MS) * BAR_HEIGHT_PX),
            })),
        };
      })
      .sort((a, b) => Number(!!b.status?.attention) - Number(!!a.status?.attention));
  });

  protected toggle(label: string): void {
    this.selected.update((current) => (current === label ? '' : label));
  }
}
