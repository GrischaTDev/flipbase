import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface MarketplaceBrowserServerConfig {
  supabaseUrl: string;
  publishableKey: string;
  serviceRoleKey: string;
  provider: 'local' | 'gologin' | 'chromium';
  cloudSetupProvider?: 'chromium' | 'gologin';
  goLoginToken?: string;
  publicTestUrl?: string;
  host: string;
  port: number;
  scheduledSyncEnabled: boolean;
  listingPublishingEnabled: boolean;
  serverProfileRoot?: string;
  chromiumHostProfileRoot?: string;
  chromiumHostId?: string;
  chromiumImage?: string;
  chromiumNetwork?: string;
  chromiumNetworkId?: string;
  chromiumNetworkFile?: string;
  ipRoyalApiToken?: string;
  ipRoyalAutoPurchaseEnabled?: boolean;
  ipRoyalRenewalManaged?: boolean;
  ipRoyalPaymentMethodId?: number;
  ipRoyalMaxPriceCents?: number;
  chromiumSeccompProfile?: string;
  chromiumWritesEnabled?: boolean;
}

// Ein Wechsel darf erst mit der korrigierten Verlängerungslogik wirksam werden.
// Alte Worker und ein möglicher Rollback verwenden weiterhin ihre eigene Konfiguration.
export function resolveIpRoyalPaymentMethod(root: string, configured: number): number {
  const invalid = () => new Error('Zahlungswechsel für die IP-Verwaltung ist ungültig');
  let fd: number;
  try {
    fd = openSync(
      join(root, 'iproyal-payment-change.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return configured;
    throw invalid();
  }
  try {
    const file = fstatSync(fd);
    if (
      !file.isFile() ||
      file.uid !== 0 ||
      file.nlink !== 1 ||
      (file.mode & 0o777) !== 0o440 ||
      file.gid !== process.getgid?.() ||
      file.size > 256
    )
      throw invalid();
    const change: unknown = JSON.parse(readFileSync(fd, 'utf8'));
    if (
      !change ||
      typeof change !== 'object' ||
      !('previous' in change) ||
      !('next' in change) ||
      (change.previous !== configured && change.next !== configured) ||
      typeof change.next !== 'number' ||
      !Number.isSafeInteger(change.next) ||
      change.next < 1
    )
      throw invalid();
    return change.next;
  } catch {
    throw invalid();
  } finally {
    closeSync(fd);
  }
}

function privateLinuxPath(path: string | undefined): path is string {
  return Boolean(
    path &&
    path.startsWith('/') &&
    path !== '/' &&
    !path.includes('\0') &&
    !path.split('/').some((part) => part === '..' || part === '.'),
  );
}

export function marketplaceBrowserServerConfig(
  environment: NodeJS.ProcessEnv,
): MarketplaceBrowserServerConfig {
  if (environment['MARKETPLACE_BROWSER_TEST_ENABLED'] !== '1')
    throw new Error('Browser-Testdienst ist nicht freigegeben');
  const supabaseUrl = environment['SUPABASE_URL'];
  const publishableKey = environment['SUPABASE_ANON_KEY'];
  const serviceRoleKey = environment['SUPABASE_SERVICE_ROLE_KEY'];
  const goLoginToken = environment['GOLOGIN_API_TOKEN'];
  const provider = environment['MARKETPLACE_BROWSER_PROVIDER'] ?? 'local';
  const scheduledFlag =
    environment['MARKETPLACE_SCHEDULED_SYNC_ENABLED'] ?? (provider === 'gologin' ? '1' : '0');
  if (scheduledFlag !== '0' && scheduledFlag !== '1')
    throw new Error('Automatische Aktualisierung ist ungültig konfiguriert');
  if (scheduledFlag === '1' && provider === 'local')
    throw new Error('Automatische Aktualisierung benötigt den Cloudbetrieb');
  const publicTestUrl = environment['MARKETPLACE_BROWSER_PUBLIC_TEST_URL'];
  const port = Number(environment['MARKETPLACE_BROWSER_PORT'] ?? '4179');
  if (
    !supabaseUrl ||
    !publishableKey ||
    !serviceRoleKey ||
    (provider !== 'local' && provider !== 'gologin' && provider !== 'chromium') ||
    (provider === 'gologin' && !goLoginToken) ||
    (provider === 'local' && !publicTestUrl) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new Error('Browser-Testdienst ist unvollständig konfiguriert');
  const serverProfileRoot = environment['MARKETPLACE_BROWSER_PROFILE_ROOT'];
  const chromiumHostProfileRoot = environment['MARKETPLACE_CHROMIUM_HOST_PROFILE_ROOT'];
  const chromiumHostId = environment['MARKETPLACE_CHROMIUM_HOST_ID'];
  const chromiumImage = environment['MARKETPLACE_CHROMIUM_IMAGE'];
  const chromiumNetwork = environment['MARKETPLACE_CHROMIUM_NETWORK'];
  const chromiumNetworkId = environment['MARKETPLACE_CHROMIUM_NETWORK_ID'] ?? 'direct';
  const chromiumNetworkFile = environment['MARKETPLACE_CHROMIUM_NETWORK_FILE'];
  const ipRoyalApiToken = environment['IPROYAL_API_TOKEN'];
  const ipRoyalAutoPurchaseFlag = environment['IPROYAL_AUTO_PURCHASE_ENABLED'] ?? '0';
  const ipRoyalRenewalFlag = environment['IPROYAL_RENEWAL_MANAGED'] ?? '0';
  const paymentMethodValue = environment['IPROYAL_PAYMENT_METHOD_ID'];
  const ipRoyalPaymentMethodId = paymentMethodValue ? Number(paymentMethodValue) : undefined;
  const maxPriceValue = environment['IPROYAL_MAX_PRICE_USD'] ?? '8';
  const ipRoyalMaxPriceCents = Math.round(Number(maxPriceValue) * 100);
  if (
    !['0', '1'].includes(ipRoyalAutoPurchaseFlag) ||
    (paymentMethodValue !== undefined &&
      paymentMethodValue !== '' &&
      (!/^[1-9][0-9]*$/.test(paymentMethodValue) ||
        !Number.isSafeInteger(ipRoyalPaymentMethodId))) ||
    !/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(maxPriceValue) ||
    !Number.isSafeInteger(ipRoyalMaxPriceCents) ||
    ipRoyalMaxPriceCents < 1 ||
    ipRoyalMaxPriceCents > 800 ||
    (ipRoyalAutoPurchaseFlag === '1' &&
      (provider !== 'chromium' ||
        !ipRoyalApiToken?.trim() ||
        !chromiumNetworkFile ||
        !ipRoyalPaymentMethodId))
  )
    throw new Error('Automatische IP-Nachbuchung ist unvollständig konfiguriert');
  if (
    !['0', '1'].includes(ipRoyalRenewalFlag) ||
    (ipRoyalRenewalFlag === '1' &&
      (provider !== 'chromium' || !ipRoyalApiToken?.trim() || !ipRoyalPaymentMethodId))
  )
    throw new Error('Steuerung der IP-Verlängerung ist unvollständig konfiguriert');
  const chromiumWritesFlag = environment['MARKETPLACE_CHROMIUM_WRITES_ENABLED'] ?? '0';
  const listingPublishingFlag = environment['MARKETPLACE_LISTING_PUBLISH_ENABLED'] ?? '0';
  if (
    !['0', '1'].includes(listingPublishingFlag) ||
    (listingPublishingFlag === '1' && (provider !== 'chromium' || chromiumWritesFlag !== '1'))
  )
    throw new Error('Inseratveröffentlichung ist nicht vollständig freigegeben.');
  const chromiumSeccompProfile =
    environment['MARKETPLACE_CHROMIUM_SECCOMP_PROFILE'] ??
    '/opt/flipbase-marketplace/chromium-seccomp.json';
  if (
    provider === 'chromium' &&
    (environment['MARKETPLACE_CHROMIUM_PILOT_ENABLED'] !== '1' ||
      !privateLinuxPath(serverProfileRoot) ||
      !privateLinuxPath(chromiumHostProfileRoot) ||
      !chromiumHostId ||
      !/^[a-z][a-z0-9-]{1,63}$/.test(chromiumHostId) ||
      !chromiumImage ||
      !/^ghcr\.io\/grischatdev\/flipbase-chromium-session(?::sha-[a-f0-9]{40}|@sha256:[a-f0-9]{64})$/.test(
        chromiumImage,
      ) ||
      chromiumNetwork !== 'flipbase-browser' ||
      (chromiumWritesFlag !== '0' && chromiumWritesFlag !== '1') ||
      !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(chromiumNetworkId) ||
      (chromiumNetworkId !== 'direct' && !chromiumNetworkFile) ||
      (ipRoyalApiToken !== undefined && (!ipRoyalApiToken.trim() || !chromiumNetworkFile)) ||
      (chromiumNetworkFile !== undefined && !privateLinuxPath(chromiumNetworkFile)) ||
      !privateLinuxPath(chromiumSeccompProfile))
  )
    throw new Error('Chromium-Pilot ist unvollständig oder unsicher konfiguriert');
  try {
    const url = new URL(supabaseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Ungültige URL');
  } catch {
    throw new Error('Browser-Testdienst hat eine ungültige Datenbankadresse');
  }
  if (provider === 'local') {
    try {
      if (!publicTestUrl) throw new Error('Testseite fehlt');
      const url = new URL(publicTestUrl);
      if (
        url.protocol !== 'https:' ||
        url.hostname !== 'www.vinted.de' ||
        !/^\/member\/[0-9]+-[a-zA-Z0-9_-]+$/.test(url.pathname) ||
        url.search ||
        url.hash ||
        url.username ||
        url.password
      )
        throw new Error('Ungültige Testseite');
    } catch {
      throw new Error('Browser-Testdienst hat eine ungültige öffentliche Testseite');
    }
  }
  const rawCloudSetupProvider = environment['MARKETPLACE_CLOUD_SETUP_PROVIDER'];
  const cloudSetupProvider: 'chromium' | 'gologin' =
    rawCloudSetupProvider === 'gologin' ? 'gologin' : 'chromium';
  if (
    rawCloudSetupProvider !== undefined &&
    rawCloudSetupProvider !== '' &&
    rawCloudSetupProvider !== 'chromium' &&
    rawCloudSetupProvider !== 'gologin'
  )
    throw new Error('Ungültiger Cloud-Setup-Anbieter');
  if (cloudSetupProvider === 'gologin' && !goLoginToken)
    throw new Error('GoLogin-Zugang für Cloud-Einrichtung fehlt');
  return {
    supabaseUrl,
    publishableKey,
    serviceRoleKey,
    provider,
    ...(cloudSetupProvider === 'gologin' ? { cloudSetupProvider } : {}),
    goLoginToken,
    publicTestUrl,
    host: environment['MARKETPLACE_BROWSER_HOST'] ?? '127.0.0.1',
    port,
    scheduledSyncEnabled: scheduledFlag === '1',
    listingPublishingEnabled: listingPublishingFlag === '1',
    ...(provider === 'chromium'
      ? {
          serverProfileRoot,
          chromiumHostProfileRoot,
          chromiumHostId,
          chromiumImage,
          chromiumNetwork,
          chromiumNetworkId,
          chromiumNetworkFile,
          ipRoyalApiToken,
          ipRoyalAutoPurchaseEnabled: ipRoyalAutoPurchaseFlag === '1',
          ipRoyalRenewalManaged: ipRoyalRenewalFlag === '1',
          ipRoyalPaymentMethodId:
            serverProfileRoot &&
            ipRoyalPaymentMethodId &&
            (ipRoyalAutoPurchaseFlag === '1' || ipRoyalRenewalFlag === '1')
              ? resolveIpRoyalPaymentMethod(serverProfileRoot, ipRoyalPaymentMethodId)
              : ipRoyalPaymentMethodId,
          ipRoyalMaxPriceCents,
          chromiumSeccompProfile,
          chromiumWritesEnabled: chromiumWritesFlag === '1',
        }
      : {}),
  };
}
