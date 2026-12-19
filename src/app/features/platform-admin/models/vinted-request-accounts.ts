import type { BadgeTone } from '../../../shared/components/badge/badge.component';
import {
  isVintedRequestProblem,
  parseVintedRequestRuns,
  vintedRequestResult,
  type VintedRequestRun,
} from './vinted-request-runs';

/** Stand eines Cloud-Kontos: nächster Abgleich, laufender Auftrag und letzte Läufe. */
export interface VintedRequestAccount {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly intervalMinutes: number;
  readonly nextDueAt: number | null;
  readonly pausedReason: string | null;
  readonly activity: 'queued' | 'running' | null;
  /** Neueste zuerst. */
  readonly runs: readonly VintedRequestRun[];
}

export interface VintedRequestAccountStatus {
  readonly label: string;
  readonly tone: BadgeTone;
  /** Auffällige Konten stehen vorn und sind markiert. */
  readonly attention: boolean;
}

/** So lange darf ein fälliger Abgleich auf einen freien Platz warten, ohne aufzufallen. */
export const VINTED_REQUEST_OVERDUE_AFTER_MS = 120_000;

const PAUSED_LABELS: Readonly<Record<string, string>> = {
  needs_login: 'Anmeldung nötig',
  forbidden: 'Abgelehnt',
  challenge: 'Blockiert',
  rate_limited: 'Zu viele Anfragen',
  network: 'Netzwerkfehler',
  access_revoked: 'Zugriff entzogen',
};

export function parseVintedRequestAccounts(value: unknown): VintedRequestAccount[] {
  if (!Array.isArray(value)) throw new Error('Der Kontostand der Vinted-Abrufe ist ungültig.');
  return value.flatMap((entry: unknown): VintedRequestAccount[] => {
    const row = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if (typeof row['id'] !== 'string' || typeof row['label'] !== 'string') return [];
    const nextDueAt = typeof row['nextDueAt'] === 'string' ? Date.parse(row['nextDueAt']) : NaN;
    const activity = row['activity'];
    return [
      {
        id: row['id'],
        label: row['label'],
        enabled: row['enabled'] === true,
        intervalMinutes: typeof row['intervalMinutes'] === 'number' ? row['intervalMinutes'] : 15,
        nextDueAt: Number.isFinite(nextDueAt) ? nextDueAt : null,
        pausedReason: typeof row['pausedReason'] === 'string' ? row['pausedReason'] : null,
        activity: activity === 'queued' || activity === 'running' ? activity : null,
        runs: parseVintedRequestRuns(Array.isArray(row['runs']) ? row['runs'] : []),
      },
    ];
  });
}

/** Besonderer Zustand eines Kontos; `null`, wenn alles planmäßig läuft. */
export function vintedRequestAccountStatus(
  account: VintedRequestAccount,
  now: number,
): VintedRequestAccountStatus | null {
  if (account.activity === 'running')
    return { label: 'Läuft gerade', tone: 'info', attention: false };
  if (!account.enabled || account.nextDueAt === null)
    return {
      label: PAUSED_LABELS[account.pausedReason ?? ''] ?? 'Pausiert',
      tone: 'critical',
      attention: true,
    };
  const latest = account.runs[0];
  if (latest && isVintedRequestProblem(latest.result))
    return { ...vintedRequestResult(latest.result), attention: true };
  if (now - account.nextDueAt > VINTED_REQUEST_OVERDUE_AFTER_MS)
    return { label: 'Überfällig', tone: 'caution', attention: true };
  return account.activity === 'queued'
    ? { label: 'Wartet', tone: 'neutral', attention: false }
    : null;
}

/** Ein Abgleich läuft oder müsste jeden Moment starten. */
export function isVintedRequestAccountActive(account: VintedRequestAccount, now: number): boolean {
  if (account.activity) return true;
  if (!account.enabled || account.nextDueAt === null) return false;
  const delay = now - account.nextDueAt;
  return delay >= 0 && delay <= VINTED_REQUEST_OVERDUE_AFTER_MS;
}

/** Restzeit bis zum nächsten Abgleich, etwa „4:07“. */
export function formatCountdown(nextDueAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((nextDueAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
