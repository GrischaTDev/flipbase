import type { VintedPublicationVersion } from './vinted-publication-age.ts';
import { randomUUID } from 'node:crypto';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import {
  ChromiumStartError,
  CloudBrowserStoppedUncleanlyError,
} from './cloud-browser-contracts.ts';
import {
  isReleasedBrowserStartFailure,
  MarketplaceBrowserSessionEndedError,
  type BrowserSessionScope,
} from './marketplace-browser-session-broker.ts';
import {
  VintedImportReadError,
  VintedImportRequestError,
  type VintedImportStage,
} from './vinted-account-import-errors.ts';
import type {
  VintedAccountImport,
  VintedConversationVersion,
} from './vinted-account-import-contracts.ts';
import type {
  MarketplaceSyncError,
  MarketplaceSyncOperation,
  MarketplaceSyncStage,
  SupabaseMarketplaceOperationStore,
} from './supabase-marketplace-operation-store.ts';
import { MarketplaceOperationEvents } from './marketplace-operation-events.ts';
import { logVintedSessionRefresh } from './vinted-session-renewal.ts';
import {
  readVintedForbiddenAccountBan,
  VintedRestrictionProbeLog,
  type VintedAccountRestrictionProbe,
} from './vinted-account-restriction-probe.ts';
import type { VintedListingCatalogWork } from './supabase-vinted-listing-catalog.ts';
import type { VintedListingCatalogRead } from './vinted-listing-catalog.ts';

interface SyncBroker {
  open(scope: BrowserSessionScope): Promise<string>;
  run<T>(
    scope: BrowserSessionScope,
    id: string,
    operation: (browser: BrowserInfo) => Promise<T>,
  ): Promise<T>;
  close(scope: BrowserSessionScope, id: string): Promise<void>;
}

interface ImportWriter {
  favoriteSettingsActive?(scope: BrowserSessionScope, sessionId: string): Promise<boolean>;
  favoriteNotificationReadEnabled?(scope: BrowserSessionScope, sessionId: string): Promise<boolean>;
  knownFavoriteActorIds?(scope: BrowserSessionScope, sessionId: string): Promise<string[]>;
  freshSellingTreeAccountId?(scope: BrowserSessionScope, sessionId: string): Promise<string | null>;
  publicationVersions?(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<VintedPublicationVersion[]>;
  conversationVersions?(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<VintedConversationVersion[]>;
  write(
    scope: BrowserSessionScope,
    sessionId: string,
    snapshot: VintedAccountImport,
  ): Promise<Record<'profile' | 'publication' | 'conversation' | 'message' | 'sale', number>>;
  listingCatalogWork?(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<VintedListingCatalogWork | null>;
  saveListingCatalog?(
    scope: BrowserSessionScope,
    sessionId: string,
    read: VintedListingCatalogRead,
  ): Promise<{ categories: number; failed: number }>;
}

export class MarketplaceSyncRunner {
  private readonly broker: SyncBroker;
  private readonly imports: ImportWriter;
  private readonly operations: SupabaseMarketplaceOperationStore;
  private readonly events: MarketplaceOperationEvents;
  private readonly dispatch?: () => void;
  private readonly restrictionProbes = new VintedRestrictionProbeLog();

  constructor(
    broker: SyncBroker,
    imports: ImportWriter,
    operations: SupabaseMarketplaceOperationStore,
    events: MarketplaceOperationEvents = new MarketplaceOperationEvents(),
    dispatch?: () => void,
  ) {
    this.broker = broker;
    this.imports = imports;
    this.operations = operations;
    this.events = events;
    this.dispatch = dispatch;
  }

  async start(scope: BrowserSessionScope): Promise<string> {
    if (scope.messageWrite || scope.favoriteWrite || scope.negotiationWrite || scope.listingWrite)
      throw new Error('Leseauftrag ungültig');
    const operation = await this.operations.enqueue(scope);
    if (this.dispatch) {
      this.dispatch();
      return operation.id;
    }
    if (operation.requestedBy === scope.userId) {
      void this.execute({ ...scope }, operation.id).catch(() => undefined);
    }
    return operation.id;
  }

  read(scope: BrowserSessionScope, id: string): Promise<MarketplaceSyncOperation | null> {
    return this.operations.read(scope, id);
  }

  runDispatched(scope: BrowserSessionScope): Promise<void> {
    if (
      scope.messageWrite ||
      scope.favoriteWrite ||
      scope.negotiationWrite ||
      scope.listingWrite ||
      !scope.syncRead
    )
      return Promise.reject(new Error('Leseauftrag fehlt'));
    return this.execute(scope, scope.syncRead.operationId);
  }

  private async execute(scope: BrowserSessionScope, id: string): Promise<void> {
    const runnerId = scope.syncRead?.runnerId ?? randomUUID();
    if (!(await this.operations.claim(scope, id, runnerId))) {
      if (scope.syncRead) throw new Error('Reservierter Leseauftrag kann nicht bestätigt werden');
      return;
    }
    let sessionId: string | undefined;
    let failedStage: MarketplaceSyncError = 'browser';
    let requestFailure: VintedImportRequestError['reason'] | undefined;
    let retryAfter: string | undefined;
    let browserReadFailures: VintedAccountImport['browserReadFailures'];
    let favoriteReadFailure: VintedImportRequestError | undefined;
    let forbiddenProfile: VintedAccountRestrictionProbe | undefined;
    let accountBanned = false;
    let sessionClosed = false;
    let currentStage: MarketplaceSyncStage = 'browser';
    let stageStartedAt = Date.now();
    let lastProgressWriteAt = 0;
    const moveTo = async (
      nextStage: MarketplaceSyncStage,
      progress?: { current: number; total: number | null },
    ): Promise<void> => {
      if (nextStage === currentStage && progress) {
        const now = Date.now();
        if (now - lastProgressWriteAt < 1500 && progress.current !== progress.total) return;
        lastProgressWriteAt = now;
        await this.operations.stage(scope, id, runnerId, nextStage, progress);
        return;
      }
      lastProgressWriteAt = Date.now();
      await this.operations.stage(scope, id, runnerId, nextStage, progress ?? null);
      this.events.record({
        operationId: id,
        stage: currentStage,
        outcome: 'completed',
        elapsedMs: Date.now() - stageStartedAt,
      });
      currentStage = nextStage;
      stageStartedAt = Date.now();
    };
    try {
      sessionId = await this.broker.open(scope);
      const currentSessionId = sessionId;
      // Cache- und Übergabefehler belegen keinen Widerruf der geprüften Zugriffsfreigabe.
      failedStage = 'parse';
      const previousConversations =
        (await this.imports.conversationVersions?.(scope, currentSessionId)) ?? [];
      const previousPublications =
        (await this.imports.publicationVersions?.(scope, currentSessionId)) ?? [];
      // Ein ausdrücklich angestoßener Abgleich soll auch einen veralteten Verkaufsbaum erneuern.
      const cachedSellingTreeAccountId =
        scope.syncRead?.authorizationKind === 'manual_read'
          ? undefined
          : ((await this.imports.freshSellingTreeAccountId?.(scope, currentSessionId)) ??
            undefined);
      const snapshot = await this.broker.run(scope, currentSessionId, async (browser) => {
        if (!browser.importAccount) throw new Error('Vinted-Import fehlt');
        try {
          return await browser.importAccount(
            () => this.broker.run(scope, currentSessionId, async () => undefined),
            async (stage, progress) => {
              failedStage = stage;
              await moveTo(stage, progress);
            },
            previousConversations,
            undefined,
            previousPublications,
            cachedSellingTreeAccountId ? { cachedSellingTreeAccountId } : undefined,
            (outcome) => logVintedSessionRefresh(outcome, id),
          );
        } catch (error) {
          if (error instanceof MarketplaceBrowserSessionEndedError) throw error;
          // Bei einem direkten Abgleich startet der Browser erst hier.
          if (error instanceof ChromiumStartError) failedStage = 'browser';
          if (error instanceof VintedImportReadError) {
            failedStage =
              error.cause instanceof MarketplaceBrowserSessionEndedError
                ? 'access'
                : this.importErrorCode(error.stage);
          }
          // Die Nachprüfung ungelesener Gespräche kann den Abruffehler direkt liefern.
          const request = error instanceof VintedImportReadError ? error.cause : error;
          if (request instanceof VintedImportRequestError) {
            if (request.restrictionProbe) {
              this.logRestrictionProbe(id, undefined, request.restrictionProbe);
              forbiddenProfile = request.restrictionProbe;
            }
            requestFailure = request.reason;
            retryAfter = request.retryAfter;
            browserReadFailures = request.browserReadFailure
              ? [request.browserReadFailure]
              : undefined;
            if (requestFailure === 'unauthorized') failedStage = 'identity';
          }
          return null;
        }
      });
      // Die Sitzung ist noch offen: Eine abgelehnte Profilabfrage wird jetzt gemeldet.
      if (!snapshot && forbiddenProfile)
        accountBanned = await this.reportForbiddenProfile(scope, id, runnerId, forbiddenProfile);
      if (!snapshot) throw new Error('Vinted-Datenabruf fehlgeschlagen');
      if (snapshot.accountRestrictionProbe)
        this.logRestrictionProbe(id, snapshot.identity.id, snapshot.accountRestrictionProbe);
      const favoriteAutomationActive =
        !snapshot.accountBan?.banned &&
        (await this.imports.favoriteSettingsActive?.(scope, currentSessionId));
      const favoriteNotificationReadEnabled =
        !snapshot.accountBan?.banned &&
        !favoriteAutomationActive &&
        (await this.imports.favoriteNotificationReadEnabled?.(scope, currentSessionId));
      if (favoriteAutomationActive || favoriteNotificationReadEnabled) {
        const knownActorIds =
          (await this.imports.knownFavoriteActorIds?.(scope, currentSessionId)) ?? [];
        const favoriteRead = await this.broker.run(scope, currentSessionId, async (browser) => {
          try {
            if (!browser.readFavoriteEvents) throw new VintedImportRequestError('invalid_response');
            return {
              events: await browser.readFavoriteEvents(
                snapshot.identity.id,
                () => this.broker.run(scope, currentSessionId, async () => undefined),
                knownActorIds.length ? { knownActorIds } : undefined,
              ),
            };
          } catch (error) {
            if (error instanceof MarketplaceBrowserSessionEndedError) throw error;
            return {
              failure:
                error instanceof VintedImportRequestError
                  ? error
                  : new VintedImportRequestError('provider_unavailable'),
            };
          }
        });
        if (favoriteRead.failure) {
          if (favoriteAutomationActive) favoriteReadFailure = favoriteRead.failure;
        } else if (favoriteAutomationActive) snapshot.favoriteEvents = favoriteRead.events;
        else snapshot.nativeFavoriteEvents = favoriteRead.events;
      }
      if (!snapshot.accountBan?.banned)
        await this.refreshListingCatalog(scope, currentSessionId, snapshot.identity.id);
      failedStage = 'access';
      await this.broker.run(scope, currentSessionId, async () => undefined);
      failedStage = 'persist';
      await moveTo('persist');
      const counts = await this.imports.write(scope, currentSessionId, snapshot);
      failedStage = 'cleanup';
      await moveTo('cleanup');
      let cleanupPending = false;
      try {
        await this.broker.close(scope, currentSessionId);
        sessionClosed = true;
      } catch {
        cleanupPending = true;
      }
      sessionId = undefined;
      if (favoriteReadFailure) {
        failedStage = cleanupPending
          ? 'cleanup'
          : favoriteReadFailure.reason === 'unauthorized'
            ? 'identity'
            : 'access';
        requestFailure = favoriteReadFailure.reason;
        retryAfter = favoriteReadFailure.retryAfter;
        throw favoriteReadFailure;
      }
      await this.operations.succeed(
        scope,
        id,
        runnerId,
        snapshot.observedAt,
        counts,
        cleanupPending,
        snapshot.areas,
      );
      if (snapshot.publicationFieldNames?.length) {
        try {
          // Nur Feldnamen, keine Inhalte: zeigt, welche Inseratangaben Vinted in der Liste mitliefert.
          process.stderr.write(
            `${JSON.stringify({
              event: 'marketplace_publication_fields',
              fields: snapshot.publicationFieldNames,
            })}\n`,
          );
        } catch {
          // Eine defekte Logausgabe verändert keinen Abruf.
        }
      }
      this.events.record({
        operationId: id,
        stage: currentStage,
        outcome: 'completed',
        elapsedMs: Date.now() - stageStartedAt,
        sourceRequestCount: snapshot.sourceRequestCount,
        browserReadFailures: snapshot.browserReadFailures,
        sourceReadFailures: snapshot.sourceReadFailures,
        listingReadFailures: snapshot.listingReadFailures,
      });
    } catch (error) {
      if (error instanceof CloudBrowserStoppedUncleanlyError) {
        failedStage = 'cleanup';
        sessionClosed = true;
      }
      if (error instanceof MarketplaceBrowserSessionEndedError)
        failedStage = error.reason === 'expired' ? 'access' : 'interrupted';
      // Der Broker hat den Browser nachweislich beendet und die Reservierung freigegeben.
      // Nur dieser Abgleich scheitert; der Worker braucht dafür keine Wiederherstellung.
      if (!sessionId && isReleasedBrowserStartFailure(error)) sessionClosed = true;
      if (sessionId) {
        try {
          await this.broker.close(scope, sessionId);
          sessionClosed = true;
        } catch {
          failedStage = 'cleanup';
        }
      }
      this.events.record({
        operationId: id,
        stage: currentStage,
        outcome: 'failed',
        elapsedMs: Date.now() - stageStartedAt,
        errorCode: failedStage,
        requestFailure,
        browserReadFailures,
      });
      try {
        await this.operations.fail(
          scope,
          id,
          runnerId,
          failedStage,
          requestFailure,
          retryAfter,
          accountBanned,
        );
      } catch {
        // Beim nächsten Start wird der ungeklärte Auftrag als unterbrochen markiert.
        if (scope.syncRead) {
          // Anbieterantworten dürfen nicht in die öffentliche Fehlerkette gelangen.
          throw new Error('Reservierter Leseauftrag verlangt Wiederherstellung');
        }
      }
      if (scope.syncRead && !sessionId && !sessionClosed) {
        // eslint-disable-next-line preserve-caught-error
        throw new Error('Reservierte Browsersitzung verlangt Wiederherstellung');
      }
    }
  }

  /**
   * Liest fällige Teile des zentralen Vinted-Katalogs in derselben Sitzung nach. Best effort:
   * Ein Fehler hier ändert weder Ergebnis noch Status des Kontoabgleichs.
   */
  private async refreshListingCatalog(
    scope: BrowserSessionScope,
    sessionId: string,
    accountId: string,
  ): Promise<void> {
    if (!this.imports.listingCatalogWork || !this.imports.saveListingCatalog) return;
    try {
      const work = await this.imports.listingCatalogWork(scope, sessionId);
      if (!work) return;
      const read = await this.broker.run(scope, sessionId, async (browser) =>
        browser.readListingCatalog
          ? browser.readListingCatalog(accountId, work, () =>
              this.broker.run(scope, sessionId, async () => undefined),
            )
          : null,
      );
      if (read) await this.imports.saveListingCatalog(scope, sessionId, read);
    } catch (error) {
      if (error instanceof MarketplaceBrowserSessionEndedError) throw error;
      process.stderr.write('Vinted-Katalog konnte nicht aktualisiert werden!\n');
    }
  }

  /**
   * Meldet eine von Vinted abgelehnte Profilabfrage. Ein bekannter Sperrcode setzt die dauerhafte
   * Kontosperre, jeder andere JSON-Code landet nur in der Codeliste. Ein Meldefehler ändert den
   * Abruf nicht; dann gilt die Ablehnung wie bisher als Abrufstörung.
   */
  private async reportForbiddenProfile(
    scope: BrowserSessionScope,
    id: string,
    runnerId: string,
    probe: VintedAccountRestrictionProbe,
  ): Promise<boolean> {
    const reading = readVintedForbiddenAccountBan(probe);
    if (!reading) return false;
    try {
      const reported = await this.operations.reportAccountBan(
        scope,
        id,
        runnerId,
        reading.banned ? { banned: true, signal: reading.signal } : { signal: reading.signal },
      );
      return reported && reading.banned;
    } catch {
      return false;
    }
  }

  /** Messpunkt für Vinted-Kontosperren; nur Protokoll, ohne Wirkung auf den Abgleich. */
  private logRestrictionProbe(
    operationId: string,
    accountId: string | undefined,
    probe: VintedAccountRestrictionProbe,
  ): void {
    try {
      const line = this.restrictionProbes.line(operationId, accountId, probe);
      if (line) process.stderr.write(line);
    } catch {
      // Eine defekte Logausgabe verändert keinen Abruf.
    }
  }

  private importErrorCode(stage: VintedImportStage): MarketplaceSyncError {
    return stage === 'navigation' ? 'browser' : stage;
  }
}
