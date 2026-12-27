import type { KleinanzeigenAccount } from '../../../../../../supabase/functions/_shared/kleinanzeigen-contracts';
import type { MarketplaceOverviewAccount } from '../../overview/models/marketplace-overview.models';

/** Kontoverknüpfung und bestätigter Inseratabgleich sind getrennte Zustände. */
export function kleinanzeigenAccountStatus(
  account: Pick<KleinanzeigenAccount, 'status' | 'localGrant'>,
): NonNullable<MarketplaceOverviewAccount['connectionStatus']> {
  if (account.status === 'disconnected') return { label: 'Nicht verbunden', tone: 'caution' };
  if (!account.localGrant?.active) return { label: 'Freigabe erneuern', tone: 'caution' };
  return { label: 'Verbunden', tone: 'success' };
}

export function kleinanzeigenSyncIssue(account: Pick<KleinanzeigenAccount, 'sync'>): string | null {
  if (account.sync?.state !== 'failed') return null;
  if (account.sync.errorCode === 'needs_login')
    return 'Melde Dich bei Kleinanzeigen erneut an und gleiche die Inserate ab. Der gespeicherte Bestand bleibt erhalten.';
  if (account.sync.errorCode === 'page_timeout')
    return 'Die Anzeigenliste war nicht rechtzeitig lesbar. Starte den Abgleich erneut.';
  if (account.sync.errorCode === 'extension_unreachable')
    return 'Die Erweiterung konnte den Kleinanzeigen-Tab nicht erreichen. Lade die Erweiterung neu.';
  if (account.sync.errorCode === 'schema_changed')
    return 'Die Anzeigenliste hat ein unerwartetes Format. Der gespeicherte Bestand bleibt erhalten.';
  if (account.sync.errorCode === 'account_changed')
    return 'Im Browser ist ein anderes Kleinanzeigen-Konto angemeldet. Wähle das passende Konto und gleiche die Inserate ab.';
  return 'Der letzte Abruf wurde abgebrochen. Du siehst den zuletzt vollständig bestätigten Bestand.';
}
