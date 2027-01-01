import {
  CloudBrowserStopUncertainError,
  CloudBrowserStoppedUncleanlyError,
  type BrowserInfo,
  type CloudBrowserHandle,
} from './cloud-browser-contracts.ts';
import type { VintedDirectReadSession } from './chromium-broker-client.ts';
import type { VintedDirectBlockPause } from './vinted-direct-block-pause.ts';
import { readVintedAccountImport } from './vinted-account-import.ts';
import { readVintedBuyer, VintedBuyerIdentityError } from './vinted-buyer-read.ts';
import { readVintedWardrobeListingState } from './vinted-wardrobe-listing-state.ts';
import { readVintedFavoriteEvents } from './vinted-browser-favorites.ts';
import { syncVintedListingDetails } from './vinted-listing-detail-sync.ts';
import {
  VintedDirectReadRejectedError,
  VintedDirectReader,
  type VintedDirectReadStep,
} from './vinted-direct-reader.ts';

/** Bei kürzerer Restlaufzeit erneuert der Browser die Anmeldung im selben Abgleich. */
const minimumAccessMs = 6 * 60_000;

export type VintedReadPurpose = 'sync' | 'conversation' | 'listing';

export interface VintedReadAttempt {
  readonly method: 'direct' | 'browser';
  result: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly steps: readonly VintedDirectReadStep[];
}

interface DirectFirstOptions {
  profileId: string;
  policy: VintedDirectBlockPause;
  openDirect(): Promise<VintedDirectReadSession>;
  /** Wartet, bis dieser Auftrag den gemeinsamen Browserplatz nutzen darf. */
  waitForBrowser(): Promise<void>;
  startBrowser(): Promise<CloudBrowserHandle>;
  /** Beendet den Browser, wenn sein Start ohne bestätigten Stopp abbrach. */
  stopBrowser(): Promise<void>;
  /** Gibt das Profil frei, wenn der Browser nie gestartet wurde. */
  release(): Promise<void>;
  onAttempts?(attempts: readonly VintedReadAttempt[]): void;
  now?: () => number;
}

/**
 * Abgleichsitzung, die zuerst ohne Browser liest. Erst wenn Vinted ablehnt oder die Anmeldung
 * abläuft, startet der Browser und führt denselben Auftrag zu Ende.
 */
export function openVintedSyncDirectOrBrowser(options: DirectFirstOptions): CloudBrowserHandle {
  const now = options.now ?? Date.now;
  const attempts: VintedReadAttempt[] = [];
  let session: VintedDirectReadSession | undefined;
  let source: VintedDirectReader | undefined;
  let browserHandle: CloudBrowserHandle | undefined;
  let browserSlot: Promise<void> | undefined;
  let browserStart: Promise<CloudBrowserHandle> | undefined;
  let closing = false;
  let closed = false;
  let reported = false;

  const closeDirect = async () => {
    const open = session;
    session = undefined;
    source = undefined;
    await open?.close().catch(() => undefined);
  };
  const reserveBrowser = async () => {
    await closeDirect();
    if (closing) throw new Error('Browsersitzung beendet');
    browserSlot ??= options.waitForBrowser();
    await browserSlot;
  };
  const withBrowser = async <T>(operation: (browser: BrowserInfo) => Promise<T>): Promise<T> => {
    await reserveBrowser();
    // Während des Beendens darf kein neuer Browser mehr starten.
    if (closing) throw new Error('Browsersitzung beendet');
    browserStart ??= options.startBrowser();
    browserHandle = await browserStart;
    return browserHandle.run(operation);
  };
  const measured = async <T>(read: () => Promise<T>): Promise<T> => {
    const startedAt = now();
    const finish = (result: string) =>
      attempts.push({
        method: 'browser',
        result,
        startedAt,
        durationMs: now() - startedAt,
        steps: [],
      });
    try {
      const result = await read();
      finish('ok');
      return result;
    } catch (error) {
      finish('failed');
      throw error;
    }
  };

  const importDirectly = async (
    source: VintedDirectReader,
    ...parameters: Parameters<NonNullable<BrowserInfo['importAccount']>>
  ) => {
    const [authorize, onStage, previousConversations, requestedConversation, previousPublications] =
      parameters;
    let snapshot;
    try {
      snapshot = await readVintedAccountImport(
        source,
        authorize,
        onStage,
        previousConversations,
        requestedConversation,
        { previousPublications },
      );
    } catch (error) {
      // Auch eine unterwegs abgefangene Ablehnung zählt; nie einen halben Stand speichern.
      throw source.rejection ?? error;
    }
    if (source.rejection) throw source.rejection as Error;
    // Inseratdetails liest weiter nur der Browser; hier bleiben die zuletzt gespeicherten erhalten.
    if (!requestedConversation && !snapshot.accountBan?.banned)
      await syncVintedListingDetails(
        snapshot,
        previousPublications ?? [],
        () => Promise.reject(new Error('Details liest nur der Browser')),
        authorize,
        now,
        undefined,
        0,
      );
    return snapshot;
  };

  const readWithFallback = async <T>(
    authorize: () => Promise<void>,
    direct: (reader: VintedDirectReader) => Promise<T>,
    fallback: (browser: BrowserInfo) => Promise<T>,
  ): Promise<T> => {
    if (options.policy.mayReadDirectly(options.profileId)) {
      const startedAt = now();
      let current: VintedDirectReader | undefined;
      const finish = (result: string) =>
        attempts.push({
          method: 'direct',
          result,
          startedAt,
          durationMs: now() - startedAt,
          steps: current?.steps ?? [],
        });
      try {
        session = await options.openDirect().catch(() => {
          throw new VintedDirectReadRejectedError('profile_unavailable');
        });
        if (session.accessExpiresAt === null || session.accessExpiresAt - now() < minimumAccessMs)
          throw new VintedDirectReadRejectedError('token_short');
        source = new VintedDirectReader(session);
        const result = await direct(source);
        current = source;
        finish(current?.isRateLimited ? 'rate_limited' : 'ok');
        if (!current?.isRateLimited) options.policy.succeeded(options.profileId);
        return result;
      } catch (error) {
        current = source;
        if (current?.isRateLimited) {
          finish('rate_limited');
          throw error;
        }
        const rejection =
          error instanceof VintedDirectReadRejectedError ? error.rejection : 'failed';
        finish(rejection);
        if (error instanceof VintedBuyerIdentityError) throw error;
        if (rejection === 'blocked') options.policy.blocked(options.profileId);
      }

      await authorize();
    }
    // Die Wartezeit auf den Platz gehört nicht zur gemessenen Abrufdauer.
    await reserveBrowser();
    return measured(() => withBrowser(fallback));
  };

  const browser: BrowserInfo = {
    version: () => 'direct',
    readBuyer: (accountId, query) => {
      if (query.kind !== 'item' && query.kind !== 'pricing')
        throw new Error('Nur einzelne Inserate sind freigegeben');
      return readWithFallback(
        // Für die Vorschau bestätigt die Platzprüfung erneut die aktive Kontositzung.
        reserveBrowser,
        (reader) => readVintedBuyer(reader, accountId, query),
        async (started) => {
          if (!started.readBuyer) throw new Error('Artikelabruf fehlt');
          return started.readBuyer(accountId, query);
        },
      );
    },
    importAccount: (...parameters) =>
      readWithFallback(
        parameters[0],
        (reader) => importDirectly(reader, ...parameters),
        async (started) => {
          if (!started.importAccount) throw new Error('Vinted-Import fehlt');
          return started.importAccount(...parameters);
        },
      ),
    readListingPublicationState: (accountId, externalId, title, authorize) =>
      readWithFallback(
        authorize,
        (reader) => readVintedWardrobeListingState(reader, accountId, externalId, title, authorize),
        async (started) => {
          if (!started.readListingPublicationState) throw new Error('Vinted-Inseratprüfung fehlt');
          return started.readListingPublicationState(accountId, externalId, title, authorize);
        },
      ),
    readFavoriteEvents: async (accountId, authorize, readOptions) => {
      const direct = source;
      if (direct) {
        try {
          const events = await readVintedFavoriteEvents(direct, accountId, authorize, readOptions);
          if (!direct.rejection) return events;
        } catch (error) {
          if (!direct.rejection) throw error;
        }
        if (direct.rejection?.rejection === 'blocked') {
          options.policy.blocked(options.profileId);
          const last = attempts.at(-1);
          if (last?.method === 'direct') last.result = 'blocked';
        }
        await authorize();
      }
      return withBrowser(async (started) => {
        if (!started.readFavoriteEvents) throw new Error('Favoritenabruf fehlt');
        return started.readFavoriteEvents(accountId, authorize, readOptions);
      });
    },
    // Der Katalog braucht eine echte Verkaufsseite; dafür allein startet kein Browser.
    get readListingCatalog(): BrowserInfo['readListingCatalog'] {
      if (!browserHandle) return undefined;
      return (accountId, request, authorize) =>
        withBrowser(async (started) => {
          if (!started.readListingCatalog) throw new Error('Katalogabruf fehlt');
          return started.readListingCatalog(accountId, request, authorize);
        });
    },
  };

  return {
    run: async (operation) => {
      if (closed) throw new Error('Browsersitzung beendet');
      return operation(browser);
    },
    close: async () => {
      if (closed) return;
      closing = true;
      await closeDirect();
      if (!reported) {
        reported = true;
        if (attempts.length) options.onAttempts?.(attempts);
      }
      if (browserHandle) await browserHandle.close();
      else if (!browserStart) await options.release();
      else
        try {
          await browserStart;
        } catch (error) {
          if (error instanceof CloudBrowserStopUncertainError) await options.stopBrowser();
          // Alle übrigen Startfehler bestätigen bereits das Ende und die Freigabe des Profils.
          if (error instanceof CloudBrowserStoppedUncleanlyError) {
            closed = true;
            throw error;
          }
        }
      closed = true;
    },
  };
}
