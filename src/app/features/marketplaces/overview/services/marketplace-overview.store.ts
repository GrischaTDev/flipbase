import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../../core/services/auth.service';
import { LastKnownValuesService } from '../../../../core/services/last-known-values.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { PendingRead, readContext } from '../../../../core/services/pending-read';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import type { MarketplaceId } from '../../../../core/services/marketplace-settings.service';
import {
  DEFAULT_LISTING_QUERY,
  type MarketplaceListingReference,
  type MarketplaceOverviewAccount,
  type MarketplaceOverviewPage,
  type MarketplaceListingQuery,
} from '../models/marketplace-overview.models';
import {
  overviewAccountKey,
  overviewListingKey,
} from '../models/marketplace-overview-normalization';
import {
  lastReadKey,
  overviewAccountsReadKey,
  overviewListingsReadKey,
} from '../models/marketplace-overview-read-key';
import {
  selectVisibleListings,
  toggleListingSelection,
} from '../models/marketplace-listing-selection';
import { readOverviewListings } from './marketplace-overview-listing-pages';
import { MarketplaceOverviewService } from './marketplace-overview.service';

function accessDenied(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    [
      'forbidden',
      'unauthorized',
      'needs_login',
      'connection_changed',
      '42501',
      'PGRST301',
    ].includes(String(error.code))
  );
}

/** eBay liefert Aufrufe in einer eigenen Abfrage; fällt sie einmal aus, bleibt die letzte Zahl. */
function keepKnownViews(
  page: MarketplaceOverviewPage,
  previous: MarketplaceOverviewPage | null | undefined,
): MarketplaceOverviewPage {
  const known = new Map(
    previous?.items.map(({ reference, views }) => [overviewListingKey(reference), views ?? null]),
  );
  const missing = (item: MarketplaceOverviewPage['items'][number]) =>
    (item.views ?? null) === null &&
    (known.get(overviewListingKey(item.reference)) ?? null) !== null;
  if (!page.items.some(missing)) return page;
  return {
    ...page,
    items: page.items.map((item) =>
      missing(item) ? { ...item, views: known.get(overviewListingKey(item.reference)) } : item,
    ),
  };
}

export interface MarketplaceOverviewPlatformState {
  readonly platform: MarketplaceId;
  readonly accounts: readonly MarketplaceOverviewAccount[];
  readonly loading: boolean;
  readonly error: string | null;
}
export interface MarketplaceOverviewSection {
  readonly account: MarketplaceOverviewAccount;
  readonly query: MarketplaceListingQuery;
  readonly page: MarketplaceOverviewPage | null;
  readonly expanded: boolean;
  readonly allPages?: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly selection: readonly MarketplaceListingReference[];
  readonly history: readonly (string | undefined)[];
}
@Injectable()
export class MarketplaceOverviewStore {
  private readonly destroyRef = inject(DestroyRef);
  private readonly api = inject(MarketplaceOverviewService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly prepared = inject(PreparedReadService);
  private generation = 0;
  private readonly owner = signal<{
    userId: string;
    workspaceId: string;
    access: ReturnType<typeof readContext>;
    enabled: string;
  } | null>(null);
  private readonly pending = new PendingRead<void>();
  private readonly requests = new Map<string, number>();
  private readonly platformRequests = new Map<MarketplaceId, number>();
  private readonly platformState = signal<readonly MarketplaceOverviewPlatformState[]>([]);
  private readonly sectionState = signal<Readonly<Record<string, MarketplaceOverviewSection>>>({});
  private readonly current = computed(() => {
    const workspace = this.workspace.currentWorkspace();
    const owner = this.owner();
    return (
      !!owner &&
      !!owner.access &&
      owner.access === readContext(this.workspace) &&
      this.auth.currentUser()?.id === owner.userId &&
      workspace?.id === owner.workspaceId &&
      !workspace.archived_at
    );
  });
  readonly platforms = computed(() => (this.current() ? this.platformState() : []));
  readonly sections = computed(() => (this.current() ? this.sectionState() : {}));

  async load(
    workspaceId: string,
    enabled: readonly MarketplaceId[] = ['vinted', 'ebay', 'kleinanzeigen'],
  ): Promise<void> {
    const userId = this.auth.currentUser()?.id;
    const owner = this.owner();
    if (owner?.workspaceId === workspaceId && this.current() && owner.enabled === enabled.join()) {
      return this.pending.run(owner, async () => {
        await Promise.all(enabled.map((platform) => this.refreshPlatform(platform)));
      });
    }
    const generation = ++this.generation;
    this.owner.set(
      userId
        ? { userId, workspaceId, access: readContext(this.workspace), enabled: enabled.join() }
        : null,
    );
    this.sectionState.set({});
    this.requests.clear();
    this.platformState.set(
      enabled.map((platform) => ({ platform, accounts: [], loading: true, error: null })),
    );
    if (!userId || !this.current()) return;
    return this.pending.run(this.owner(), async () => {
      await Promise.all(
        enabled.map((platform) => this.fetchPlatform(workspaceId, platform, generation)),
      );
    });
  }

  async retryPlatform(platform: MarketplaceId): Promise<void> {
    const owner = this.owner();
    const group = this.platforms().find((item) => item.platform === platform);
    if (!owner || !this.current() || !group?.error || group.loading) return;
    this.platformState.update((items) =>
      items.map((item) =>
        item.platform === platform ? { ...item, loading: true, error: null } : item,
      ),
    );
    await this.fetchPlatform(owner.workspaceId, platform, this.generation);
  }

  async refreshPlatform(platform: MarketplaceId): Promise<void> {
    const owner = this.owner();
    const group = this.platforms().find((item) => item.platform === platform);
    if (!owner || !this.current() || !group || group.loading) return;
    await this.fetchPlatform(owner.workspaceId, platform, this.generation, true);
  }

  private async fetchPlatform(
    workspaceId: string,
    platform: MarketplaceId,
    generation: number,
    preserveSections = false,
  ): Promise<void> {
    const version = (this.platformRequests.get(platform) ?? 0) + 1;
    this.platformRequests.set(platform, version);
    const context = this.lastKnown.currentContext();
    const readKey = overviewAccountsReadKey(workspaceId, platform);
    const knownKey = lastReadKey(readKey);
    const ready = this.prepared.take<readonly MarketplaceOverviewAccount[]>(readKey)?.value;
    const known =
      preserveSections || ready
        ? null
        : this.lastKnown.read<readonly MarketplaceOverviewAccount[]>(knownKey);
    if (known) this.applyAccounts(platform, known, false);
    try {
      const accounts =
        ready ??
        (await this.prepared.read(readKey, () => this.api.loadAccounts(workspaceId, platform)));
      if (!this.isCurrent(generation) || this.platformRequests.get(platform) !== version) return;
      this.lastKnown.store(knownKey, accounts, context);
      this.applyAccounts(platform, accounts, preserveSections || !!known);
      // Aus einem bekannten Stand geöffnete Bereiche lesen ihre Inserate bereits selbst neu.
      if (preserveSections)
        await Promise.all(
          accounts.map(async (account) => {
            const section = this.section(account);
            if (section?.expanded)
              await this.fetch(overviewAccountKey(account), section.query, section.history, true);
          }),
        );
    } catch (error) {
      if (!this.isCurrent(generation) || this.platformRequests.get(platform) !== version) return;
      const denied = accessDenied(error);
      if (denied) {
        this.lastKnown.forget(knownKey);
        for (const section of Object.values(this.sectionState()))
          if (section.account.platform === platform) this.forgetListings(section.account);
        this.sectionState.update((sections) => {
          const next = { ...sections };
          for (const [key, section] of Object.entries(sections)) {
            if (section.account.platform !== platform) continue;
            this.requests.set(key, (this.requests.get(key) ?? 0) + 1);
            delete next[key];
          }
          return next;
        });
      }
      this.platformState.update((items) =>
        items.map((item) =>
          item.platform === platform
            ? {
                ...item,
                accounts: denied ? [] : item.accounts,
                loading: false,
                error: 'Die Konten konnten nicht geladen werden. Versuche es erneut.',
              }
            : item,
        ),
      );
    }
  }

  private applyAccounts(
    platform: MarketplaceId,
    accounts: readonly MarketplaceOverviewAccount[],
    preserveSections: boolean,
  ): void {
    this.platformState.update((items) =>
      items.map((item) =>
        item.platform === platform ? { ...item, accounts, loading: false, error: null } : item,
      ),
    );
    this.sectionState.update((sections) => {
      const next = { ...sections };
      const accountKeys = new Set(accounts.map(overviewAccountKey));
      for (const [key, section] of Object.entries(sections)) {
        if (section.account.platform === platform && !accountKeys.has(key)) {
          delete next[key];
          this.requests.set(key, (this.requests.get(key) ?? 0) + 1);
        }
      }
      for (const account of accounts) {
        const key = overviewAccountKey(account);
        let previous = preserveSections ? sections[key] : undefined;
        if (
          previous &&
          (previous.account.externalAccountId !== account.externalAccountId ||
            previous.account.authorizationVersion !== account.authorizationVersion ||
            previous.account.status !== account.status ||
            !!previous.account.accountBanned !== !!account.accountBanned)
        ) {
          this.requests.set(key, (this.requests.get(key) ?? 0) + 1);
          previous = undefined;
        }
        next[key] = previous
          ? {
              ...previous,
              account,
              page: previous.expanded ? previous.page : null,
            }
          : {
              account,
              query: DEFAULT_LISTING_QUERY,
              page: null,
              expanded: false,
              loading: false,
              error: null,
              selection: [],
              history: [],
            };
      }
      return next;
    });
  }

  private forgetListings(account: MarketplaceOverviewAccount): void {
    for (const allPages of [false, true])
      this.lastKnown.forget(lastReadKey(overviewListingsReadKey(account, allPages)));
  }

  section(account: MarketplaceOverviewAccount): MarketplaceOverviewSection | undefined {
    return this.sections()[overviewAccountKey(account)];
  }
  async expand(account: MarketplaceOverviewAccount, allPages = false): Promise<void> {
    const key = overviewAccountKey(account);
    const section = this.section(account);
    if (!section) return;
    this.update(key, { expanded: !section.expanded, allPages, selection: [] });
    if (!section.expanded && !section.page && !section.loading)
      await this.fetch(key, section.query, section.history);
  }
  async setQuery(key: string, query: MarketplaceListingQuery): Promise<void> {
    await this.fetch(key, query, []);
  }
  async retry(account: MarketplaceOverviewAccount): Promise<void> {
    const section = this.section(account);
    if (section) await this.fetch(overviewAccountKey(account), section.query, section.history);
  }
  async next(account: MarketplaceOverviewAccount): Promise<void> {
    const section = this.section(account);
    if (!section?.page?.nextCursor || section.loading) return;
    await this.fetch(
      overviewAccountKey(account),
      { ...section.query, cursor: section.page.nextCursor },
      [...section.history, section.query.cursor],
    );
  }
  async previous(account: MarketplaceOverviewAccount): Promise<void> {
    const section = this.section(account);
    if (!section?.history.length || section.loading) return;
    await this.fetch(
      overviewAccountKey(account),
      { ...section.query, cursor: section.history.at(-1) },
      section.history.slice(0, -1),
    );
  }
  toggleSelection(reference: MarketplaceListingReference, checked: boolean): void {
    const key = overviewAccountKey(reference),
      section = this.sections()[key];
    if (!section?.expanded || section.loading || section.error) return;
    this.update(key, {
      selection: toggleListingSelection(
        section.selection,
        reference,
        checked,
        section.page?.items.map((item) => item.reference) ?? [],
      ),
    });
  }
  selectAll(account: MarketplaceOverviewAccount, checked: boolean): void {
    const section = this.section(account);
    if (!section?.expanded || section.loading || section.error) return;
    this.update(overviewAccountKey(account), {
      selection: selectVisibleListings(
        section.page?.items.map((item) => item.reference) ?? [],
        checked,
      ),
    });
  }
  private update(key: string, change: Partial<MarketplaceOverviewSection>): void {
    if (!this.current() || !this.sectionState()[key]) return;
    this.sectionState.update((state) => ({ ...state, [key]: { ...state[key], ...change } }));
  }
  private isCurrent(generation: number): boolean {
    return generation === this.generation && this.current();
  }
  private async fetch(
    key: string,
    query: MarketplaceListingQuery,
    history: readonly (string | undefined)[],
    preserveSelection = false,
  ): Promise<void> {
    const section = this.sections()[key];
    if (!section) return;
    const generation = this.generation,
      version = (this.requests.get(key) ?? 0) + 1;
    this.requests.set(key, version);
    const selection = preserveSelection ? section.selection : [];
    const { account, allPages = false } = section;
    const context = this.lastKnown.currentContext();
    const isEntry = query === DEFAULT_LISTING_QUERY && !history.length;
    const readKey = overviewListingsReadKey(account, allPages);
    const ready = isEntry ? this.prepared.take<MarketplaceOverviewPage>(readKey)?.value : null;
    const known = isEntry
      ? this.lastKnown.read<MarketplaceOverviewPage>(lastReadKey(readKey))
      : null;
    this.update(key, {
      query,
      history,
      loading: true,
      error: null,
      selection,
      page: (section.query === query ? section.page : null) ?? known,
    });
    const isCurrent = () => this.isCurrent(generation) && this.requests.get(key) === version;
    const read = () =>
      readOverviewListings(this.api, {
        account,
        query,
        allPages,
        isCurrent: () => !this.destroyRef.destroyed && isCurrent(),
      });
    try {
      const answer = ready ?? (await (isEntry ? this.prepared.read(readKey, read) : read()));
      if (answer && isCurrent()) {
        const page = keepKnownViews(answer, this.sections()[key]?.page);
        if (isEntry) this.lastKnown.store(lastReadKey(readKey), page, context);
        const visible = new Set(page.items.map((item) => overviewListingKey(item.reference)));
        this.update(key, {
          page,
          loading: false,
          selection: selection.filter((reference) => visible.has(overviewListingKey(reference))),
        });
        if (account.platform === 'ebay')
          this.platformState.update((groups) =>
            groups.map((group) => ({
              ...group,
              accounts: group.accounts.map((entry) =>
                overviewAccountKey(entry) === key
                  ? {
                      ...entry,
                      activeCount: page.total,
                      listingCount: page.total,
                      completeness: page.completeness,
                    }
                  : entry,
              ),
            })),
          );
      }
    } catch (error) {
      if (!isCurrent()) return;
      const denied = accessDenied(error);
      if (denied) this.forgetListings(account);
      this.update(key, {
        ...(denied ? { page: null } : {}),
        loading: false,
        error: 'Die Inserate konnten nicht geladen werden. Versuche es erneut.',
        selection: [],
      });
    }
  }
}
