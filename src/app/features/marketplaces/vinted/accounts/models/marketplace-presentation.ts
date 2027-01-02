import type { BadgeTone } from '../../../../../shared/components/badge/badge.component';
import type { ConnectionStatus } from '../../../shared/models/marketplace.models';
import type { MarketplaceSyncSchedule } from './marketplace-sync-schedule';

export const MARKETPLACE_CONNECTION_LABELS: Readonly<Record<ConnectionStatus, string>> = {
  needs_login: 'Anmeldung ausstehend',
  connected: 'Verbunden',
  paused: 'Pausiert',
  blocked: 'Prüfung erforderlich',
  disconnected: 'Getrennt',
};
export const MARKETPLACE_CONNECTION_TONES: Readonly<Record<ConnectionStatus, BadgeTone>> = {
  needs_login: 'info',
  connected: 'success',
  paused: 'caution',
  blocked: 'critical',
  disconnected: 'neutral',
};

const dayMs = 24 * 60 * 60 * 1000;

/**
 * Ganze Resttage einer befristeten Vinted-Sperre, aufgerundet. `null` steht für eine dauerhafte
 * Sperre (ohne Ende), 0 für ein abgelaufenes Ende, das ein Abruf noch nicht bestätigt hat.
 */
export function vintedAccountBanDaysLeft(
  banUntil: string | null | undefined,
  now = Date.now(),
): number | null {
  const end = banUntil ? Date.parse(banUntil) : Number.NaN;
  if (!Number.isFinite(end)) return null;
  return Math.max(0, Math.ceil((end - now) / dayMs));
}

/** Kurzer Sperrstatus eines Kontos: befristet mit Resttagen, sonst dauerhaft. */
export function vintedAccountBanLabel(
  banUntil: string | null | undefined,
  now = Date.now(),
): string {
  const days = vintedAccountBanDaysLeft(banUntil, now);
  if (days === null) return 'Bei Vinted gesperrt';
  if (days === 0) return 'Vorübergehend gesperrt';
  return `Gesperrt · noch ${days} ${days === 1 ? 'Tag' : 'Tage'}`;
}

export function vintedAccountFilterBadge(status: string, accountBanned = false) {
  return accountBanned && status !== 'disconnected'
    ? { text: 'Gesperrt', tone: 'critical' as const }
    : undefined;
}

/** Schild an Inseraten und Chats eines gesperrten Kontos. */
export function vintedAccountBanBadge(
  banUntil: string | null | undefined,
  now = Date.now(),
): string {
  const days = vintedAccountBanDaysLeft(banUntil, now);
  return days ? `Konto gesperrt · noch ${days} ${days === 1 ? 'Tag' : 'Tage'}` : 'Konto gesperrt';
}

/** Hinweis zu einer Kontosperre: befristet laufen Abrufe weiter, dauerhaft ruht die Automatik. */
export function vintedAccountBanNotice(
  banUntil: string | null | undefined,
  now = Date.now(),
): string {
  const days = vintedAccountBanDaysLeft(banUntil, now);
  if (days === null)
    return 'Dieses Vinted-Konto ist bei Vinted dauerhaft gesperrt. Automatische Abrufe, Favoritennachrichten und andere Automatisierungen sind angehalten. Einen Abruf kannst du auf eigene Gefahr selbst starten; hebt Vinted die Sperre auf, wird das Konto dabei wieder freigegeben.';
  if (days === 0)
    return 'Die befristete Sperre dieses Vinted-Kontos ist abgelaufen. Inserate, Chats und Automatisierungen bleiben deaktiviert, bis der nächste Abruf die Aufhebung bestätigt.';
  const end = new Date(Date.parse(banUntil ?? '')).toLocaleDateString('de-DE', { timeZone: 'UTC' });
  return `Dieses Vinted-Konto ist bei Vinted noch ${days} ${days === 1 ? 'Tag' : 'Tage'} gesperrt (bis ${end}). Abrufe laufen weiter; Inserate, Chats und Automatisierungen bleiben bis zur Aufhebung deaktiviert.`;
}

/** Zusatz für gesperrte Cloud-Konten: Der Cloud-Platz bleibt belegt, bis die Sperre endet oder das Konto entfernt wird. */
export function vintedBannedCloudPlaceNotice(banUntil: string | null | undefined): string {
  return vintedAccountBanDaysLeft(banUntil) === null
    ? 'Das Konto behält seinen Cloud-Platz. Er wird erst frei, wenn du das Konto entfernst.'
    : 'Das Konto behält seinen Cloud-Platz, bis die Sperre aufgehoben ist.';
}

/**
 * Schild eines Cloud-Kontos. „Verbunden“ beschreibt nur die einmal bestätigte Anmeldung; ein
 * gestörter Abruf steht am Zeitplan. Gezeigt wird der schlechtere der beiden Zustände, damit
 * Kontenübersicht und Postfach dasselbe sagen. Eine bewusst pausierte Automatik ist keine Störung.
 */
export function presentVintedCloudStatus(
  status: ConnectionStatus,
  schedule: Pick<MarketplaceSyncSchedule, 'enabled' | 'pausedReason'> | null,
  accountBanned = false,
  accountBanUntil: string | null = null,
): { label: string; tone: BadgeTone } {
  if (accountBanned && status !== 'disconnected') {
    return { label: vintedAccountBanLabel(accountBanUntil), tone: 'critical' };
  }
  const reason = status === 'connected' ? schedule?.pausedReason : null;
  if (!reason)
    return {
      label: MARKETPLACE_CONNECTION_LABELS[status],
      tone: MARKETPLACE_CONNECTION_TONES[status],
    };
  switch (reason) {
    case 'needs_login':
      return schedule?.enabled
        ? { label: 'Abruf wartet', tone: 'caution' }
        : { label: 'Anmeldung erforderlich', tone: 'critical' };
    case 'challenge':
      return { label: 'Prüfung erforderlich', tone: 'critical' };
    case 'forbidden':
      return { label: 'Abruf abgelehnt', tone: 'critical' };
    case 'retry_limit':
    case 'access_revoked':
      return { label: 'Abruf angehalten', tone: 'caution' };
    default:
      return { label: 'Abruf wartet', tone: 'caution' };
  }
}
