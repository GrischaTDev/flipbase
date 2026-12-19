import {
  CloudBrowserStopUncertainError,
  CloudBrowserStoppedUncleanlyError,
  type BrowserInfo,
  type CloudBrowserHandle,
} from './gologin-cloud-browser.ts';
import type { VintedDirectReadSession } from './chromium-broker-client.ts';
import type { VintedDirectBlockPause } from './vinted-direct-block-pause.ts';
import { readVintedAccountImport } from './vinted-account-import.ts';
import { readVintedFavoriteEvents } from './vinted-browser-favorites.ts';
import { syncVintedListingDetails } from './vinted-listing-detail-sync.ts';
import {
  VintedDirectReadRejectedError,
  VintedDirectReader,
  type VintedDirectReadStep,
} from './vinted-direct-reader.ts';

/** So lange muss die Anmeldung noch gelten; sonst erneuert Chrome sie mit demselben Abgleich. */
const minimumAccessMs = 6 * 60_000;

/** Anlass eines reinen Leseauftrags: planmäßiger Abgleich oder ein geöffneter Chat. */
export type VintedReadPurpose = 'sync' | 'conversation';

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
  /** Wartet, bis dieser Auftrag den gemeinsamen Chrome-Platz nutzen darf. */
  waitForChrome(): Promise<void>;
  startChrome(): Promise<CloudBrowserHandle>;
  /** Beendet Chrome, wenn sein Start ohne bestätigten Stopp abbrach. */
  stopChrome(): Promise<void>;
  /** Gibt das Profil frei, wenn Chrome nie gestartet wurde. */
  release(): Promise<void>;
  onAttempts?(attempts: readonly VintedReadAttempt[]): void;
  now?: () => number;
}

/**
 * Abgleichsitzung, die zuerst ohne Browser liest. Erst wenn Vinted ablehnt oder die Anmeldung
 * abläuft, startet Chrome und führt denselben Auftrag zu Ende.
 */
export function openVintedSyncDirectOrChrome(options: DirectFirstOptions): CloudBrowserHandle {
  const now = options.now ?? Date.now;
  const attempts: VintedReadAttempt[] = [];
  let session: VintedDirectReadSession | undefined;
  let source: VintedDirectReader | undefined;
  let chrome: CloudBrowserHandle | undefined;
  let chromeSlot: Promise<void> | undefined;
  let chromeStart: Promise<CloudBrowserHandle> | undefined;
  let closing = false;
  let closed = false;
  let reported = false;

  const closeDirect = async () => {
    const open = session;
    session = undefined;
    source = undefined;
    await open?.close().catch(() => undefined);
  };
  const reserveChrome = async () => {
    await closeDirect();
    if (closing) throw new Error('Browsersitzung beendet');
    chromeSlot ??= options.waitForChrome();
    await chromeSlot;
  };
  const withChrome = async <T>(operation: (browser: BrowserInfo) => Promise<T>): Promise<T> => {
    await reserveChrome();
    // Während des Beendens darf kein neuer Browser mehr starten.
    if (closing) throw new Error('Browsersitzung beendet');
    chromeStart ??= options.startChrome();
    chrome = await chromeStart;
    return chrome.run(operation);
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

  const importDirectly: NonNullable<BrowserInfo['importAccount']> = async (
    authorize,
    onStage,
    previousConversations,
    requestedConversation,
    previousPublications,
  ) => {
    session = await options.openDirect().catch(() => {
      throw new VintedDirectReadRejectedError('profile_unavailable');
    });
    if (session.accessExpiresAt === null || session.accessExpiresAt - now() < minimumAccessMs)
      throw new VintedDirectReadRejectedError('token_short');
    source = new VintedDirectReader(session);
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
    // Inseratdetails liest weiter nur Chrome; hier bleiben die zuletzt gespeicherten erhalten.
    if (!requestedConversation && !snapshot.accountBan?.banned)
      await syncVintedListingDetails(
        snapshot,
        previousPublications ?? [],
        () => Promise.reject(new Error('Details liest nur Chrome')),
        authorize,
        now,
        undefined,
        0,
      );
    return snapshot;
  };

  const browser: BrowserInfo = {
    version: () => 'direct',
    importAccount: async (...parameters) => {
      if (!options.policy.mayReadDirectly(options.profileId)) {
        // Die Wartezeit auf den Platz gehört nicht zur gemessenen Abrufdauer.
        await reserveChrome();
        return measured(() =>
          withChrome(async (started) => {
            if (!started.importAccount) throw new Error('Vinted-Import fehlt');
            return started.importAccount(...parameters);
          }),
        );
      }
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
        const snapshot = await importDirectly(...parameters);
        current = source;
        finish(current?.isRateLimited ? 'rate_limited' : 'ok');
        if (!current?.isRateLimited) options.policy.succeeded(options.profileId);
        return snapshot;
      } catch (error) {
        current = source;
        if (current?.isRateLimited) {
          finish('rate_limited');
          throw error;
        }
        const rejection =
          error instanceof VintedDirectReadRejectedError ? error.rejection : 'failed';
        finish(rejection);
        if (rejection === 'blocked') options.policy.blocked(options.profileId);
      }
      // Auch ein unerwarteter Fehler wird mit Chrome geprüft, bevor er das Konto betrifft.
      await parameters[0]();
      await reserveChrome();
      return measured(() =>
        withChrome(async (started) => {
          if (!started.importAccount) throw new Error('Vinted-Import fehlt');
          return started.importAccount(...parameters);
        }),
      );
    },
    readFavoriteEvents: async (accountId, authorize) => {
      const direct = source;
      if (direct) {
        try {
          const events = await readVintedFavoriteEvents(direct, accountId, authorize);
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
      return withChrome(async (started) => {
        if (!started.readFavoriteEvents) throw new Error('Favoritenabruf fehlt');
        return started.readFavoriteEvents(accountId, authorize);
      });
    },
    // Der Katalog braucht eine echte Verkaufsseite; dafür allein startet kein Chrome.
    get readListingCatalog(): BrowserInfo['readListingCatalog'] {
      if (!chrome) return undefined;
      return (accountId, request, authorize) =>
        withChrome(async (started) => {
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
      if (chrome) await chrome.close();
      else if (!chromeStart) await options.release();
      else
        try {
          await chromeStart;
        } catch (error) {
          if (error instanceof CloudBrowserStopUncertainError) await options.stopChrome();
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
