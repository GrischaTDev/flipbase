import { Injector } from '@angular/core';
import type { PagePreparation, PreparePage } from '../../layout/page-preload.service';
import {
  PreparedReadService,
  whileOperatorConfirmed,
} from '../../core/services/prepared-read.service';
import { CommunityApiService } from '../community/community-api.service';
import { communityReadKey } from '../community/community-page-reads';
import { SUPPORT_FAQ_KEY, SupportFaqService } from '../community/faq/support-faq.service';
import { AiSystemPromptService } from './services/ai-system-prompt.service';
import { BetaApplicationService } from './services/beta-application.service';
import { CustomerCloudAccountsService } from './services/customer-cloud-accounts.service';
import { PartnerManagementService } from './services/partner-management.service';
import {
  BETA_APPLICATIONS_KEY,
  LISTING_CATALOG_KEY,
  PARTNER_REPORT_KEY,
  PLATFORM_USERS_KEY,
  PROXY_INVENTORY_KEY,
  REQUEST_RUNS_START_QUERY,
  SERVER_STORAGE_KEY,
  SYSTEM_PROMPTS_KEY,
  cloudAccountsKey,
  loadRequestRuns,
  loadUserUsage,
  requestRunsKey,
  userUsageKey,
} from './services/platform-page-reads';
import { PlatformUserService } from './services/platform-user.service';
import { ServerStorageService } from './services/server-storage.service';
import { VintedListingCatalogAdminService } from './services/vinted-listing-catalog-admin.service';
import { VintedRequestRunsService } from './services/vinted-request-runs.service';

type Reads = Readonly<Record<string, () => Promise<unknown>>>;

/** Bereitet die genannten Abrufe vor; sie verfallen mit dem Konto und mit den Betreiberrechten. */
function preparing(
  reads: (injector: Injector, preparation: PagePreparation) => Reads,
): PreparePage {
  return async (injector, preparation) => {
    const prepared = injector.get(PreparedReadService);
    const isCurrent = whileOperatorConfirmed(injector, preparation.isCurrent);
    await Promise.allSettled(
      Object.entries(reads(injector, preparation)).map(([key, read]) =>
        prepared.prepare(key, read, isCurrent),
      ),
    );
  };
}

export const preloadRequestRuns = preparing((injector) => ({
  [requestRunsKey(REQUEST_RUNS_START_QUERY)]: () =>
    loadRequestRuns(injector.get(VintedRequestRunsService), REQUEST_RUNS_START_QUERY),
}));

export const preloadListingCatalog = preparing((injector) => ({
  [LISTING_CATALOG_KEY]: () => injector.get(VintedListingCatalogAdminService).status(),
}));

export const preloadServerStorage = preparing((injector) => ({
  [SERVER_STORAGE_KEY]: () => injector.get(ServerStorageService).load(),
}));

export const preloadSystemPrompts = preparing((injector) => ({
  [SYSTEM_PROMPTS_KEY]: () => injector.get(AiSystemPromptService).list(),
}));

export const preloadSupportFaq = preparing((injector) => ({
  [SUPPORT_FAQ_KEY]: () => injector.get(SupportFaqService).list(),
}));

export const preloadPlatformTeam = preparing((injector) => ({
  [communityReadKey('team_directory')]: () =>
    injector.get(CommunityApiService).request('team_directory'),
}));

export const preloadUserUsage = preparing((injector, { params }) => {
  const userId = params['userId'];
  return {
    [userUsageKey(userId)]: () => loadUserUsage(injector.get(PlatformUserService), userId),
  };
});

export const preloadPartners = preparing((injector) => ({
  [PARTNER_REPORT_KEY]: () => pageServices(injector).partners.loadReport(),
}));

export const preloadApplications = preparing((injector) => ({
  [BETA_APPLICATIONS_KEY]: () => injector.get(BetaApplicationService).list(),
}));

export const preloadCustomers = preparing((injector, { params }) => {
  const { partners, cloud } = pageServices(injector);
  const account = params['account'];
  return {
    [PLATFORM_USERS_KEY]: () => injector.get(PlatformUserService).list(),
    [PARTNER_REPORT_KEY]: () => partners.loadReport(),
    ...(account && {
      [cloudAccountsKey(account)]: () => cloud.details(account, new AbortController().signal),
    }),
  };
});

export const preloadProxyIps = preparing((injector) => ({
  [PLATFORM_USERS_KEY]: () => injector.get(PlatformUserService).list(),
  [PROXY_INVENTORY_KEY]: () =>
    pageServices(injector).cloud.proxy({ action: 'list' }, new AbortController().signal),
}));

/** Diese Dienste stellt sonst erst die geöffnete Seite bereit. */
function pageServices(parent: Injector) {
  const injector = Injector.create({
    parent,
    providers: [{ provide: PartnerManagementService }, { provide: CustomerCloudAccountsService }],
  });
  return {
    partners: injector.get(PartnerManagementService),
    cloud: injector.get(CustomerCloudAccountsService),
  };
}
