import { SupabaseMarketplaceAccountActionStore } from './supabase-marketplace-account-action-store.ts';
import { MarketplaceAccountActionRunner } from './marketplace-account-action-runner.ts';
import { MarketplaceBrowserDialog } from './marketplace-browser-dialog.ts';
import {
  createMarketplaceBrowserWorkDispatch,
  type MarketplaceBrowserWorkClaim,
} from './marketplace-browser-work-dispatch.ts';
import { SupabaseShippingLabelStore } from './supabase-shipping-label-store.ts';
import { MarketplaceNegotiationRunner } from './marketplace-negotiation-runner.ts';
import { SupabaseMarketplaceNegotiationStore } from './supabase-marketplace-negotiation-store.ts';
import { GoLoginCloudBrowser } from './gologin-cloud-browser.ts';
import { GoLoginProfileProvisioner } from './gologin-profile-provisioner.ts';
import { join } from 'node:path';
import { installWorkerLogArchive } from './worker-log-archive.ts';
import { ChromiumAccountProfileRegistry } from './chromium-account-profile-registry.ts';
import { ChromiumBoundProfileStore } from './chromium-bound-profile-store.ts';
import { ChromiumBrokerClient } from './chromium-broker-client.ts';
import { ChromiumNetworkProfiles } from './chromium-network-profiles.ts';
import { IsolatedChromiumBrowser } from './isolated-chromium-browser.ts';
import { inspectLoginNetwork } from './vinted-login-network.ts';
import { SupabaseVintedRequestRuns } from './supabase-vinted-request-runs.ts';
import { ChromiumProfileProvisioner } from './chromium-profile-provisioner.ts';
import { ChromiumProfileStore } from './chromium-profile-store.ts';
import { MarketplaceProfileBrowser } from './marketplace-profile-browser.ts';
import { LocalPlaywrightBrowser } from './local-playwright-browser.ts';
import {
  MarketplaceBrowserRecovery,
  SupabaseBrowserRecoveryStore,
} from './marketplace-browser-recovery.ts';
import {
  MarketplaceBrowserHttpApi,
  SupabaseBrowserUserVerifier,
} from './marketplace-browser-http-api.ts';
import { marketplaceBrowserServerConfig } from './marketplace-browser-server-config.ts';
import { MarketplaceBrowserSessionBroker } from './marketplace-browser-session-broker.ts';
import { SupabaseBrowserSessionStore } from './supabase-browser-session-store.ts';
import { SupabaseVintedAccountWriter } from './supabase-vinted-account-writer.ts';
import { SupabaseVintedImportWriter } from './supabase-vinted-import-writer.ts';
import { VintedEditAccess } from './vinted-edit-access.ts';
import { VintedListingCategoryAccess } from './vinted-listing-category-access.ts';
import { MarketplaceSyncRunner } from './marketplace-sync-runner.ts';
import { SupabaseMarketplaceOperationStore } from './supabase-marketplace-operation-store.ts';
import { SupabaseVintedListingCache } from './supabase-vinted-listing-cache.ts';
import { VintedListingPhotoSource } from './vinted-listing-photo-source.ts';
import { SupabaseVintedProfileCache } from './supabase-vinted-profile-cache.ts';
import { MarketplaceSyncDispatcher } from './marketplace-sync-dispatcher.ts';
import { PlatformFeatureSwitch } from './platform-feature-switch.ts';
import { SupabaseMarketplaceSyncDispatchStore } from './supabase-marketplace-sync-dispatch-store.ts';
import { SupabaseMarketplaceCloudSetupStore } from './supabase-marketplace-cloud-setup-store.ts';
import { MarketplaceCloudSetup } from './marketplace-cloud-setup.ts';
import { IpRoyalCloudIpSync } from './iproyal-cloud-ip-sync.ts';
import { IpRoyalCloudIpPurchase } from './iproyal-cloud-ip-purchase.ts';
import { IpRoyalCloudIpRenewal } from './iproyal-cloud-ip-renewal.ts';
import { proxyAdmin } from './proxy-admin.ts';
import { customerCloudAccounts } from './customer-cloud-accounts.ts';
import {
  IpRoyalCloudIpMaintenance,
  startMarketplaceDispatchAfterCloudIpRefresh,
} from './iproyal-cloud-ip-maintenance.ts';
import { SupabaseCloudIpPurchaseStore } from './supabase-cloud-ip-purchase-store.ts';
import { SupabaseMarketplaceMessageStore } from './supabase-marketplace-message-store.ts';
import { MarketplaceMessageRunner } from './marketplace-message-runner.ts';
import { MarketplaceFavoriteMessageRunner } from './marketplace-favorite-message-runner.ts';
import { SupabaseMarketplaceFavoriteMessageStore } from './supabase-marketplace-favorite-message-store.ts';
import { MarketplaceListingRunner } from './marketplace-listing-runner.ts';
import { SupabaseMarketplaceListingStore } from './supabase-marketplace-listing-store.ts';

/** Höchstwert von max_direct_reads in der Datenbank; dort steht auch die geltende Grenze. */
const maxDirectReads = 8;

async function main(): Promise<void> {
  const config = marketplaceBrowserServerConfig(process.env);
  // Das Containerprotokoll endet mit jedem Update; die Tageskopie im Datenordner bleibt.
  if (config.serverProfileRoot)
    installWorkerLogArchive({ directory: join(config.serverProfileRoot, 'worker-logs') });
  const isolatedLauncher =
    config.provider !== 'local'
      ? await ChromiumBrokerClient.create(
          join(config.serverProfileRoot ?? '/var/lib/flipbase-marketplace', 'profiles'),
        )
      : undefined;
  const goLogin = config.goLoginToken
    ? new GoLoginCloudBrowser({
        token: config.goLoginToken,
        startUrl: 'https://www.vinted.de/',
        ...(isolatedLauncher
          ? {
              isolated: {
                open: (profileId, token) => isolatedLauncher.launchGoLogin(profileId, token),
                stop: (profileId) => isolatedLauncher.recover(profileId),
              },
            }
          : {}),
      })
    : undefined;
  const legacyProfiles = config.goLoginToken
    ? new GoLoginProfileProvisioner({
        supabaseUrl: config.supabaseUrl,
        publishableKey: config.publishableKey,
        serviceRoleKey: config.serviceRoleKey,
        goLoginToken: config.goLoginToken,
      })
    : undefined;
  let browser: LocalPlaywrightBrowser | GoLoginCloudBrowser | MarketplaceProfileBrowser;
  let profiles: GoLoginProfileProvisioner | ChromiumProfileProvisioner | undefined;
  let registry: ChromiumAccountProfileRegistry | undefined;
  let cloudSetups: MarketplaceCloudSetup | undefined;
  let networks: ChromiumNetworkProfiles | undefined;
  let chromiumProfileOptions:
    ConstructorParameters<typeof ChromiumProfileProvisioner>[0] | undefined;
  if (config.provider === 'local') {
    if (!config.publicTestUrl) throw new Error('Öffentliche Testseite fehlt');
    browser = new LocalPlaywrightBrowser(config.publicTestUrl);
  } else if (config.provider === 'gologin') {
    if (!goLogin || !legacyProfiles) throw new Error('GoLogin-Zugang fehlt');
    browser = goLogin;
    profiles = legacyProfiles;
  } else {
    if (
      !config.serverProfileRoot ||
      !config.chromiumHostProfileRoot ||
      !config.chromiumHostId ||
      !config.chromiumImage ||
      !config.chromiumNetwork ||
      !config.chromiumNetworkId
    )
      throw new Error('Chromium-Konfiguration fehlt');
    const profileRoot = join(config.serverProfileRoot, 'profiles');
    const launcher = isolatedLauncher;
    if (!launcher) throw new Error('Isolierter Browserdienst fehlt');
    const chromiumRegistry = new ChromiumAccountProfileRegistry({
      root: config.serverProfileRoot,
      hostId: config.chromiumHostId,
      networkId: config.chromiumNetworkId,
      archiveProfile: (profileId) => launcher.archive(profileId),
      purgeProfile: (profileId) => launcher.purge(profileId),
    });
    registry = chromiumRegistry;
    networks = await ChromiumNetworkProfiles.load(config.chromiumNetworkFile);
    networks.resolve(config.chromiumNetworkId);
    const configuredNetworks = networks;
    const requestRuns = new SupabaseVintedRequestRuns({
      url: config.supabaseUrl,
      serviceRoleKey: config.serviceRoleKey,
    });
    const chromium = new IsolatedChromiumBrowser({
      sessionImage: config.chromiumImage,
      inspectLoginNetwork: (network) => inspectLoginNetwork(network, config),
      onReadAttempts: (connectionId, attempts, purpose) => {
        void requestRuns.record(connectionId, attempts, purpose).catch(() => {
          process.stderr.write('Messwerte des Vinted-Abgleichs wurden nicht gespeichert!\n');
        });
      },
      profiles: new ChromiumProfileStore({
        root: profileRoot,
        inspectProfileProcesses: (directory) => launcher.inspectProfileProcesses(directory),
      }),
      network: {
        resolve: async (profileId) =>
          configuredNetworks.resolve((await chromiumRegistry.resolve(profileId)).networkId),
      },
      launcher,
    });
    browser = new MarketplaceProfileBrowser({
      chromium,
      goLogin,
      chromiumRegistry,
    });
    chromiumProfileOptions = {
      supabaseUrl: config.supabaseUrl,
      publishableKey: config.publishableKey,
      serviceRoleKey: config.serviceRoleKey,
      registry: chromiumRegistry,
      legacy: legacyProfiles,
      cloudSetupProvider: config.cloudSetupProvider,
      stopProfile: (profileId) => browser.stop(profileId),
      cleanupCloudConnection: (scope) => cloudSetups?.releaseConnection(scope) ?? Promise.resolve(),
    };
  }
  const isCloud = config.provider !== 'local';
  const dispatchStore = isCloud
    ? new SupabaseMarketplaceSyncDispatchStore({
        url: config.supabaseUrl,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  let syncRunner: MarketplaceSyncRunner | undefined;
  const messageStore =
    config.provider === 'chromium'
      ? new SupabaseMarketplaceMessageStore({
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined;
  let messageRunner: MarketplaceMessageRunner | undefined;
  const negotiationStore = messageStore
    ? new SupabaseMarketplaceNegotiationStore({
        url: config.supabaseUrl,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  let negotiationRunner: MarketplaceNegotiationRunner | undefined;
  const favoriteStore = messageStore
    ? new SupabaseMarketplaceFavoriteMessageStore({
        url: config.supabaseUrl,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  let favoriteRunner: MarketplaceFavoriteMessageRunner | undefined;
  const listingStore = messageStore
    ? new SupabaseMarketplaceListingStore({
        url: config.supabaseUrl,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  let listingRunner: MarketplaceListingRunner | undefined;
  const sessionLifecycle: { broker?: MarketplaceBrowserSessionBroker } = {};
  const workerLifecycle: { stop?: () => Promise<void> } = {};
  const vintedSwitch = isCloud
    ? new PlatformFeatureSwitch({
        url: config.supabaseUrl,
        serviceRoleKey: config.serviceRoleKey,
        feature: 'vinted',
      })
    : undefined;
  const accountActions = isCloud
    ? new SupabaseMarketplaceAccountActionStore({
        url: config.supabaseUrl,
        publishableKey: config.publishableKey,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  let actionRunner: MarketplaceAccountActionRunner | undefined;
  let browserCapacity = 0;
  let capacityReadAt = 0;
  const reportCapacity = async () => {
    if (!accountActions || !runtimeBinding) return;
    if (Date.now() - capacityReadAt < 20_000) return;
    let capacity: number;
    try {
      capacity = (await isolatedLauncher?.capacity()) ?? 0;
    } catch {
      capacity = 0;
    }
    if (
      (await accountActions.rpc('marketplace_browser_capacity_report', {
        p_worker_id: runtimeBinding.workerId,
        p_worker_epoch: runtimeBinding.workerEpoch,
        p_capacity: capacity,
      })) !== true
    )
      throw new Error('Browserkapazität nicht bestätigt');
    browserCapacity = capacity;
    capacityReadAt = Date.now();
  };
  const dispatcher = dispatchStore
    ? new MarketplaceSyncDispatcher<MarketplaceBrowserWorkClaim>({
        store: dispatchStore,
        isPaused: async () => !((await vintedSwitch?.isEnabled()) ?? true),
        // Direkte Leseaufträge laufen neben Chrome. Wie viele es sind, entscheidet die Datenbank.
        parallelism: () => (browserCapacity ? browserCapacity + maxDirectReads : 0),
        beforeHeartbeat: reportCapacity,
        work: accountActions
          ? createMarketplaceBrowserWorkDispatch({
              actions: accountActions,
              sync: dispatchStore,
              messages: messageStore,
              negotiations: negotiationStore,
              listings: config.listingPublishingEnabled ? listingStore : undefined,
              favorites: config.scheduledSyncEnabled ? favoriteStore : undefined,
              includeScheduled: config.scheduledSyncEnabled,
              run: (claim) => {
                switch (claim.kind) {
                  case 'account_action':
                    if (actionRunner) return actionRunner.run(claim);
                    break;
                  case 'sync':
                    if (syncRunner) return syncRunner.runDispatched(claim.scope);
                    break;
                  case 'message':
                    if (messageRunner) return messageRunner.run(claim);
                    break;
                  case 'negotiation':
                    if (negotiationRunner) return negotiationRunner.run(claim);
                    break;
                  case 'listing':
                    if (listingRunner) return listingRunner.run(claim);
                    break;
                  case 'favorite_message':
                  case 'favorite_offer':
                    if (favoriteRunner) return favoriteRunner.run(claim);
                    break;
                }
                return Promise.reject(new Error('Auftragsdienst ist noch nicht bereit'));
              },
            })
          : undefined,
        includeScheduled: config.scheduledSyncEnabled,
        maxJobsPerPoll: 32,
        prepareDispatch: () => sessionLifecycle.broker?.prepareDispatch() ?? Promise.resolve(),
        run: (scope) => {
          if (!syncRunner) return Promise.reject(new Error('Abrufdienst ist noch nicht bereit'));
          return syncRunner.runDispatched(scope);
        },
        onRuntimeLost: (reason) => {
          // Nur feste Fehlerkategorien protokollieren, keine privaten Antworten oder Zugangsdaten.
          process.stderr.write(
            `${JSON.stringify({ event: 'marketplace_runtime_lost', reason })}\n`,
          );
          void Promise.resolve()
            .then(async () => {
              await workerLifecycle.stop?.();
            })
            .finally(() => process.exit(1));
        },
      })
    : undefined;
  // Erst die alleinige Runtime beanspruchen; ein zweiter Prozess darf keine Recovery ausführen.
  const runtime = await dispatcher?.initialize();
  const runtimeBinding: { workerId: string; workerEpoch: number } | undefined = runtime;
  await reportCapacity();
  const cloudSetupStore =
    registry && runtime && networks
      ? new SupabaseMarketplaceCloudSetupStore({
          url: config.supabaseUrl,
          publishableKey: config.publishableKey,
          serviceRoleKey: config.serviceRoleKey,
          runtime,
        })
      : undefined;
  if (chromiumProfileOptions)
    profiles = new ChromiumProfileProvisioner({
      ...chromiumProfileOptions,
      cloudSetups: cloudSetupStore,
      networks,
    });
  dispatcher?.startMonitoring();
  const leases = new SupabaseBrowserSessionStore({
    url: config.supabaseUrl,
    publishableKey: config.publishableKey,
    serviceRoleKey: config.serviceRoleKey,
    runtime,
    onReservationUncertain: dispatcher ? () => dispatcher.invalidate() : undefined,
  });
  const recovery = new MarketplaceBrowserRecovery(
    new SupabaseBrowserRecoveryStore({
      url: config.supabaseUrl,
      serviceRoleKey: config.serviceRoleKey,
    }),
    browser,
  );
  const broker = new MarketplaceBrowserSessionBroker({
    onLoginTrace: isCloud
      ? (event) => process.stderr.write(`${JSON.stringify(event)}\n`)
      : undefined,
    onStartFailure: (stage, detail) => {
      process.stderr.write(
        `${JSON.stringify({ event: 'marketplace_browser_start_failed', stage, ...(detail ? { detail } : {}) })}\n`,
      );
    },
    onSessionEvent: (telemetry) => {
      process.stderr.write(`${JSON.stringify(telemetry)}\n`);
    },
    leases,
    profiles: registry
      ? new ChromiumBoundProfileStore({
          profiles: leases,
          registry,
          assertNetwork: cloudSetupStore
            ? (scope) => cloudSetupStore.assertNetwork(scope)
            : undefined,
        })
      : leases,
    browsers: browser,
    recovery,
    authorizeRuntime: dispatcher ? () => dispatcher.heartbeat() : undefined,
  });
  sessionLifecycle.broker = broker;
  await broker.ready();
  if (negotiationStore)
    negotiationRunner = new MarketplaceNegotiationRunner(broker, negotiationStore);
  if (messageStore) messageRunner = new MarketplaceMessageRunner(broker, messageStore);
  if (favoriteStore) favoriteRunner = new MarketplaceFavoriteMessageRunner(broker, favoriteStore);
  if (listingStore) listingRunner = new MarketplaceListingRunner(broker, listingStore);
  const inventory =
    cloudSetupStore &&
    profiles instanceof ChromiumProfileProvisioner &&
    config.ipRoyalApiToken &&
    config.chromiumNetworkFile &&
    networks
      ? new IpRoyalCloudIpSync({
          token: config.ipRoyalApiToken,
          file: config.chromiumNetworkFile,
          networks,
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined;
  const refreshInventory = inventory
    ? async () => {
        await dispatcher?.heartbeat();
        await inventory.refresh();
        await dispatcher?.heartbeat();
      }
    : undefined;
  let purchase: IpRoyalCloudIpPurchase | undefined;
  if (cloudSetupStore && profiles instanceof ChromiumProfileProvisioner) {
    const purchaseStore =
      config.ipRoyalAutoPurchaseEnabled && inventory
        ? new SupabaseCloudIpPurchaseStore({
            url: config.supabaseUrl,
            serviceRoleKey: config.serviceRoleKey,
          })
        : undefined;
    purchase =
      purchaseStore && config.ipRoyalApiToken
        ? new IpRoyalCloudIpPurchase({
            token: config.ipRoyalApiToken,
            store: purchaseStore,
            paymentMethodId: config.ipRoyalPaymentMethodId,
            maxPriceCents: config.ipRoyalMaxPriceCents,
          })
        : undefined;
    const setupPurchase = purchase;
    cloudSetups = new MarketplaceCloudSetup({
      actions: accountActions,
      wake: () => {
        void dispatcher?.poll();
      },
      store: cloudSetupStore,
      profiles,
      broker,
      purchaseIp: setupPurchase
        ? (request, userId) => setupPurchase.ensure(request, userId)
        : undefined,
      reconcilePurchases: purchaseStore
        ? async (request, userId) => {
            await purchaseStore.operation('reconcile', request, userId);
          }
        : undefined,
      purchaseCompleted: purchaseStore
        ? async (request, userId) => {
            await purchaseStore.operation('complete', request, userId);
          }
        : undefined,
      refreshInventory,
    });
    await cloudSetups.recover(true);
  }
  const importWriter = isCloud
    ? new SupabaseVintedImportWriter({
        url: config.supabaseUrl,
        publishableKey: config.publishableKey,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  const operationStore = isCloud
    ? new SupabaseMarketplaceOperationStore({
        url: config.supabaseUrl,
        publishableKey: config.publishableKey,
        serviceRoleKey: config.serviceRoleKey,
      })
    : undefined;
  if (dispatchStore && runtime) await dispatchStore.recover(runtime.workerId, runtime.workerEpoch);
  if (importWriter && operationStore)
    syncRunner = new MarketplaceSyncRunner(broker, importWriter, operationStore, undefined, () => {
      void dispatcher?.poll().catch(() => undefined);
    });
  const browserDialogs =
    accountActions && profiles
      ? new MarketplaceBrowserDialog({
          actions: accountActions,
          profiles,
          broker,
          wake: () => {
            void dispatcher?.poll();
          },
        })
      : undefined;
  if (accountActions)
    actionRunner = new MarketplaceAccountActionRunner({
      url: config.supabaseUrl,
      publishableKey: config.publishableKey,
      serviceRoleKey: config.serviceRoleKey,
      broker,
      store: accountActions,
      runSetup: (claim) => {
        if (!cloudSetups) return Promise.reject(new Error('Einrichtung nicht verfügbar'));
        return cloudSetups.runQueuedSetup(claim);
      },
      runSession: (claim) =>
        browserDialogs
          ? browserDialogs.run(claim)
          : Promise.reject(new Error('Anmeldedialog nicht verfügbar')),
    });
  const renewal =
    config.ipRoyalRenewalManaged && config.ipRoyalApiToken && config.ipRoyalPaymentMethodId
      ? new IpRoyalCloudIpRenewal({
          reportFailure: (failure) =>
            process.stderr.write(
              `${JSON.stringify({ event: 'cloud_ip_renewal_failed', ...failure })}\n`,
            ),
          token: config.ipRoyalApiToken,
          paymentMethodId: config.ipRoyalPaymentMethodId,
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined;
  const cloudNetworks = networks;
  const server = new MarketplaceBrowserHttpApi({
    proxyAdmin:
      cloudNetworks && inventory
        ? (actor, body) =>
            proxyAdmin(
              {
                url: config.supabaseUrl,
                serviceRoleKey: config.serviceRoleKey,
                networks: cloudNetworks,
                purchase,
                renewal,
                refresh: refreshInventory,
              },
              actor,
              body,
            )
        : undefined,
    customerCloudAccounts: cloudNetworks
      ? (accountId) =>
          customerCloudAccounts(
            {
              url: config.supabaseUrl,
              serviceRoleKey: config.serviceRoleKey,
              networks: cloudNetworks,
            },
            accountId,
          )
      : undefined,
    browserPoolMetrics: isolatedLauncher
      ? async () => ({ ...(await isolatedLauncher.metrics()) })
      : undefined,
    accountActions,
    wakeAccountActions: async () => {
      await dispatcher?.wake();
    },
    browserDialogs,
    broker,
    listingCategories: isCloud
      ? new VintedListingCategoryAccess({
          url: config.supabaseUrl,
          publishableKey: config.publishableKey,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined,
    users: new SupabaseBrowserUserVerifier(config.supabaseUrl, config.publishableKey),
    profiles,
    cloudSetups,
    accounts: isCloud
      ? new SupabaseVintedAccountWriter({
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined,
    imports: importWriter,
    operations: syncRunner,
    listingCache: isCloud
      ? new SupabaseVintedListingCache({
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined,
    listingPhotos: isCloud
      ? new VintedListingPhotoSource({
          url: config.supabaseUrl,
          publishableKey: config.publishableKey,
        })
      : undefined,
    profileCache: isCloud
      ? new SupabaseVintedProfileCache({
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
        })
      : undefined,
    listingReadAccess: isCloud
      ? new VintedEditAccess({ url: config.supabaseUrl, publishableKey: config.publishableKey })
      : undefined,
    edits:
      config.provider === 'gologin' || config.chromiumWritesEnabled
        ? new VintedEditAccess({
            url: config.supabaseUrl,
            publishableKey: config.publishableKey,
          })
        : undefined,
    conversationAccess: isCloud
      ? new VintedEditAccess({
          url: config.supabaseUrl,
          publishableKey: config.publishableKey,
        })
      : undefined,
    shippingLabels:
      isCloud && (config.provider === 'gologin' || config.chromiumWritesEnabled)
        ? new SupabaseShippingLabelStore({
            url: config.supabaseUrl,
            publishableKey: config.publishableKey,
            serviceRoleKey: config.serviceRoleKey,
          })
        : undefined,
    readOnly: config.provider === 'local',
    listingPublishingEnabled: config.listingPublishingEnabled,
    scheduledSync: dispatcher
      ? () => ({
          enabled: dispatcher.scheduledEnabled,
          authorizationVersion: 2,
          allowedIntervals: [3, 5, 10, 15, 30, 60],
        })
      : undefined,
  }).createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const cloudIpMaintenance = new IpRoyalCloudIpMaintenance({
    refreshInventory,
    reconcileRenewal: renewal ? () => renewal.reconcile() : undefined,
    report: (event) => process.stderr.write(`${JSON.stringify(event)}\n`),
  });
  let reconciling = false;
  const interval = setInterval(() => {
    if (reconciling) return;
    reconciling = true;
    void broker
      .reconcile()
      .then(async () => {
        const bindings = registry;
        const inventoryNetworks = networks;
        if (!bindings || !inventoryNetworks || !cloudSetupStore) return;
        await cloudSetupStore.reconcileCloudMove(async (move) => {
          if (!move.rollback && inventoryNetworks.resolve(move.toNetwork).kind !== 'proxy')
            throw new Error('Zielnetz fehlt');
          await browser.stop(move.profileId);
          return bindings.moveCloudProfile(move);
        });
      })
      .catch(() => process.stderr.write('Cloud-Zuordnung bleibt zur Prüfung vorgemerkt.\n'))
      .then(() => cloudSetups?.recover())
      .catch(() => process.stderr.write('Browserbereinigung bleibt ausstehend!\n'))
      .then(() => cloudIpMaintenance.reconcile())
      .finally(() => {
        reconciling = false;
      });
  }, 30_000);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    dispatcher?.stop();
    clearInterval(interval);
    browserDialogs?.shutdownPresence();
    cloudSetups?.shutdownPresence();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await dispatcher?.drain();
    const cleanup = await Promise.allSettled([broker.shutdown()]);
    await dispatcher?.release();
    if (cleanup.some((result) => result.status === 'rejected'))
      throw new Error('Browser-Stopp fehlgeschlagen');
  };
  workerLifecycle.stop = stop;
  process.once(
    'SIGINT',
    () =>
      void stop().catch(() => {
        process.exitCode = 1;
      }),
  );
  process.once(
    'SIGTERM',
    () =>
      void stop().catch(() => {
        process.exitCode = 1;
      }),
  );
  await startMarketplaceDispatchAfterCloudIpRefresh(cloudIpMaintenance, dispatcher);
}

void main().catch(() => {
  // Anbieterantworten und Umgebungswerte dürfen nie im Prozesslog erscheinen.
  // Auch ein während der Recovery bereits laufender Heartbeat darf den Fehlstart nicht offen halten.
  process.exit(1);
});
