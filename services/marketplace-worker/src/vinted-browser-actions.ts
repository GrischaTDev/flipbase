import {
  readVintedSellingTree,
  readVintedSellingTreeFromCurrentPage,
} from './vinted-browser-selling-tree.ts';
import { readVintedListingCatalog } from './vinted-browser-listing-catalog.ts';
import {
  readVintedListingItemWithExtras,
  isVintedListingContentUnchanged,
  matchesVintedListingContent,
  mapVintedListingPhotoIds,
} from './vinted-browser-listing-item.ts';
import { vintedListingPhotoAssetKey } from './vinted-listing-contracts.ts';
import { readVintedSoldListingSource } from './vinted-sold-listing-source.ts';
import type { Page } from 'playwright';
import { setTimeout } from 'node:timers/promises';
import type {
  BrowserInfo,
  BrowserConnection,
  BrowserDragPoint,
  BrowserDesktop,
} from './cloud-browser-contracts.ts';
import { readVintedAccountImport } from './vinted-account-import.ts';
import { syncVintedListingDetails } from './vinted-listing-detail-sync.ts';
import {
  finishVintedSessionRefresh,
  observeVintedSessionRefresh,
  waitForOpenVintedSessionRenewals,
} from './vinted-session-renewal.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { submitVintedLogin } from './vinted-browser-login.ts';
import { createLoginFailureMonitor, observeLoginPage } from './vinted-login-observation.ts';
import { createSetupInputGuard } from './vinted-setup-input.ts';
import { withBrowserStepLimit } from './browser-step-limit.ts';
import { submitVintedRegistration } from './vinted-browser-registration.ts';
import { submitVintedVerificationCode } from './vinted-browser-verification.ts';
import { submitVintedRegistrationStep } from './vinted-browser-registration-steps.ts';
import { readVintedListingEdit, updateVintedListing } from './vinted-browser-listing-edit.ts';
import { submitVintedListing } from './vinted-browser-listing-submit.ts';
import { readVintedListingNewCategory } from './vinted-browser-listing-category.ts';
import { deleteVintedListing, readVintedListingPresence } from './vinted-browser-listing-delete.ts';
import { readVintedListingPublicationState } from './vinted-browser-listing-state.ts';
import { readVintedListingCurrentContent } from './vinted-browser-listing-content.ts';
import {
  updateVintedListingContent,
  updateVintedListingPhotos,
} from './vinted-browser-listing-update.ts';
import { updateVintedListingPrice } from './vinted-browser-listing-price.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';
import {
  openVintedUsernameChange,
  readVintedProfileAbout,
  updateVintedProfileAbout,
} from './vinted-browser-profile-edit.ts';
import {
  readVintedProfileDetails,
  readVintedProfileCities,
  updateVintedProfileDetails,
} from './vinted-browser-profile-details.ts';
import { sendVintedNegotiation } from './vinted-browser-negotiation.ts';
import { sendVintedMessage } from './vinted-browser-messages.ts';
import {
  sendVintedFavoriteMessage,
  sendVintedFavoriteOffer,
  readVintedFavoriteEvents,
} from './vinted-browser-favorites.ts';

export function currentVintedPage(connection: BrowserConnection): Page {
  const page = connection
    .contexts?.()
    .flatMap((context) => context.pages())
    .at(-1);
  if (!page) throw new Error('Browserseite fehlt');
  return page;
}

export async function replayBrowserDrag(page: Page, points: BrowserDragPoint[]): Promise<void> {
  const firstPoint = points.at(0);
  if (!firstPoint) throw new Error('Ziehbewegung fehlt');
  const size =
    page.viewportSize() ??
    (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })));
  if (size.width <= 0 || size.height <= 0) throw new Error('Browserfenster fehlt');
  await page.mouse.move(
    Math.floor(firstPoint.x * size.width),
    Math.floor(firstPoint.y * size.height),
  );
  try {
    await page.mouse.down();
    const startedAt = performance.now();
    for (const point of points.slice(1)) {
      const remainingMs = point.elapsedMs - (performance.now() - startedAt);
      if (remainingMs > 0) await setTimeout(Math.ceil(remainingMs));
      await page.mouse.move(Math.floor(point.x * size.width), Math.floor(point.y * size.height));
    }
  } finally {
    await page.mouse.up();
  }
}

/** Feste Kurzbeschreibung für ein gescheitertes Laden der Startseite, nur aus Wörtern. */
/** Feste Vinted-Seite zum Auszahlen; die Auszahlung selbst bestätigt der Nutzer dort. */
export const vintedWalletPayoutUrl = 'https://www.vinted.de/wallet/payouts/new';

export function startPageFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const network = /net::ERR_([A-Z]{2,24}(?:_[A-Z]{2,24}){0,5})\b/.exec(message)?.[1];
  if (network) return 'Startseite nicht geladen ' + network.toLowerCase().replaceAll('_', ' ');
  if (error instanceof Error && error.name === 'TimeoutError')
    return 'Startseite nicht geladen zeitlimit';
  return 'Startseite nicht geladen';
}

export function vintedBrowserActions(
  connection: BrowserConnection,
  desktop?: BrowserDesktop,
): BrowserInfo {
  const currentPage = () => currentVintedPage(connection);
  const setupInput = createSetupInputGuard(connection);
  const loginFailures = createLoginFailureMonitor();
  // Jede Aktion beginnt erst, wenn Vinteds eigene Erneuerung der Anmeldung beendet ist.
  const afterSessionRenewal =
    <Arguments extends unknown[], Result>(
      action: (...argumentsList: Arguments) => Result | Promise<Result>,
    ) =>
    async (...argumentsList: Arguments): Promise<Result> => {
      await waitForOpenVintedSessionRenewals(
        () => connection.contexts?.().flatMap((context) => context.pages()) ?? [],
      );
      return action(...argumentsList);
    };
  return {
    readListingCategory: afterSessionRenewal(
      async (accountId, categoryId, categoryPath, authorize, categoryLabel) => {
        try {
          await authorize();
        } catch {
          throw new VintedListingReadError('authorize');
        }
        const contexts = connection.contexts?.();
        if (!contexts || contexts.length !== 1) throw new VintedListingReadError('reserve');
        let page: Page;
        try {
          page = await contexts[0]!.newPage();
        } catch {
          throw new VintedListingReadError('reserve');
        }
        return readVintedListingNewCategory(
          page,
          accountId,
          categoryId,
          categoryPath,
          authorize,
          categoryLabel,
        );
      },
    ),
    readListingPhotoUrls: afterSessionRenewal(
      async (accountId, externalId, authorize, expected) => {
        await authorize();
        const page = currentPage();
        if ((await readVintedAccountIdentity(page))?.id !== accountId)
          throw new VintedListingReadError('identity');
        const record = await readVintedListingItemWithExtras(page, externalId);
        if (!record || !matchesVintedListingContent(record, expected, accountId)) return null;
        const photos = record.item.photos;
        if (!photos.length || photos.length > 20) return null;
        const urls = photos.map(({ urls }) => {
          const variants = urls.filter(vintedListingPhotoAssetKey);
          return variants.find((url) => url.includes('/f800/')) ?? variants[0] ?? '';
        });
        await authorize();
        return mapVintedListingPhotoIds(urls, photos) ? urls : null;
      },
    ),
    readListingContent: afterSessionRenewal(async (accountId, externalId, authorize) => {
      try {
        await authorize();
      } catch {
        throw new VintedListingReadError('authorize');
      }
      const contexts = connection.contexts?.();
      if (!contexts || contexts.length !== 1) throw new VintedListingReadError('reserve');
      let page: Page;
      try {
        page = await contexts[0]!.newPage();
      } catch {
        throw new VintedListingReadError('reserve');
      }
      return readVintedListingCurrentContent(page, accountId, externalId, authorize);
    }),
    readSoldListingSource: afterSessionRenewal(
      async (accountId, externalId, authorize, transactionId) => {
        await authorize();
        const contexts = connection.contexts?.();
        if (!contexts || contexts.length !== 1) throw new VintedListingReadError('reserve');
        const page = await contexts[0]!.newPage();
        return readVintedSoldListingSource(page, accountId, externalId, authorize, transactionId);
      },
    ),
    readListingPresence: afterSessionRenewal((accountId, externalId, authorize) =>
      readVintedListingPresence(currentPage(), accountId, externalId, authorize),
    ),
    readListingPublicationState: afterSessionRenewal((accountId, externalId, title, authorize) =>
      readVintedListingPublicationState(currentPage(), accountId, externalId, title, authorize),
    ),
    deleteListing: afterSessionRenewal(async (accountId, externalId, authorize) => {
      await authorize();
      const contexts = connection.contexts?.();
      if (!contexts || contexts.length !== 1) throw new Error('Exklusiver Inseratbrowser fehlt');
      return deleteVintedListing(() => contexts[0]!.newPage(), externalId, accountId, authorize);
    }),
    updateListingContent: afterSessionRenewal(
      async (
        accountId,
        externalId,
        base,
        desired,
        authorize,
        photos,
        replacements,
        onSavedPhotos,
        onPreparedPhotos,
      ) => {
        await authorize();
        const contexts = connection.contexts?.();
        if (!contexts || contexts.length !== 1) throw new Error('Exklusiver Inseratbrowser fehlt');
        const page = await contexts[0]!.newPage();
        return updateVintedListingContent(
          page,
          accountId,
          externalId,
          base,
          desired,
          authorize,
          undefined,
          photos,
          undefined,
          undefined,
          replacements,
          onSavedPhotos,
          onPreparedPhotos,
        );
      },
    ),
    updateListingPhotos: afterSessionRenewal(
      async (accountId, externalId, base, photos, authorize) => {
        await authorize();
        const contexts = connection.contexts?.();
        if (!contexts || contexts.length !== 1) throw new Error('Exklusiver Inseratbrowser fehlt');
        const page = await contexts[0]!.newPage();
        return updateVintedListingPhotos(page, accountId, externalId, base, photos, authorize);
      },
    ),
    submitListing: afterSessionRenewal(
      async (
        accountId,
        action,
        snapshot,
        beforeWrite,
        authorize,
        loadPhoto,
        categoryPath,
        onSaveUnconfirmed,
      ) => {
        if (action !== 'publish') return { outcome: 'failed', errorCode: 'unsupported' };
        await authorize();
        const contexts = connection.contexts?.();
        if (!contexts || contexts.length !== 1) throw new Error('Exklusiver Inseratbrowser fehlt');
        const page = await contexts[0]!.newPage();
        return submitVintedListing(
          page,
          accountId,
          action,
          snapshot,
          beforeWrite,
          authorize,
          loadPhoto,
          categoryPath,
          { onSaveUnconfirmed },
        );
      },
    ),
    sendNegotiation: afterSessionRenewal(
      (accountId, command, sourceOffer, confirmedOffer, authorize) =>
        sendVintedNegotiation(
          currentPage(),
          accountId,
          command,
          sourceOffer,
          confirmedOffer,
          authorize,
        ),
    ),
    readFavoriteEvents: afterSessionRenewal((accountId, authorize, options) =>
      readVintedFavoriteEvents(currentPage(), accountId, authorize, options),
    ),
    readListingCatalog: afterSessionRenewal(async (accountId, request, authorize) => {
      await authorize();
      const context = connection.contexts?.()[0];
      if (!context) throw new Error('Browserkontext für den Katalog fehlt');
      return readVintedListingCatalog(await context.newPage(), accountId, request, authorize);
    }),
    sendFavoriteMessage: afterSessionRenewal((accountId, command, authorize) =>
      sendVintedFavoriteMessage(currentPage(), accountId, command, authorize),
    ),
    sendFavoriteOffer: afterSessionRenewal((accountId, command, authorize, confirmPrice) =>
      sendVintedFavoriteOffer(currentPage(), accountId, command, authorize, confirmPrice),
    ),
    sendMessage: afterSessionRenewal((accountId, command, authorize) =>
      sendVintedMessage(currentPage(), accountId, command, authorize),
    ),
    version: () => connection.version(),
    canEnterSetupInput: setupInput.allow,
    loginObservation: async () => {
      const page = currentPage();
      const failures = loginFailures(page);
      const observation = await withBrowserStepLimit(
        observeLoginPage(page, connection.version()),
        800,
      );
      return { ...observation, failures };
    },
    initialize: async () => {
      try {
        const page = currentPage();
        observeVintedSessionRefresh(page);
        await page.goto('https://www.vinted.de/', {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
      } catch (error) {
        // Nur die feste Fehlerart des Browsers weitergeben, nie Adresse oder Meldungstext.
        // eslint-disable-next-line preserve-caught-error
        throw new Error(startPageFailure(error));
      }
    },
    openUsernameChange: afterSessionRenewal((accountId: string) =>
      openVintedUsernameChange(currentPage(), accountId),
    ),
    openWalletPayout: async () => {
      try {
        await currentPage().goto(vintedWalletPayoutUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
      } catch (error) {
        // eslint-disable-next-line preserve-caught-error
        throw new Error(startPageFailure(error));
      }
    },
    capture: () =>
      desktop?.capture() ??
      currentPage().screenshot({
        type: 'jpeg',
        quality: 65,
        scale: 'css',
        animations: 'disabled',
        timeout: 5_000,
      }),
    click: async (xRatio, yRatio) => {
      // Ein Klick kann die Anmeldung abschließen, auch wenn das alte Formular sichtbar bleibt.
      setupInput.revoke();
      if (desktop) return desktop.click(xRatio, yRatio);
      const page = currentPage();
      const size =
        page.viewportSize() ??
        (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })));
      if (size.width <= 0 || size.height <= 0) throw new Error('Browserfenster fehlt');
      await page.mouse.click(Math.floor(xRatio * size.width), Math.floor(yRatio * size.height));
    },
    drag: (points) => {
      setupInput.revoke();
      return desktop?.drag(points) ?? replayBrowserDrag(currentPage(), points);
    },
    type: (value) => desktop?.type(value) ?? currentPage().keyboard.insertText(value),
    press: (key) => {
      if (key === 'Enter') setupInput.revoke();
      return desktop?.press(key) ?? currentPage().keyboard.press(key);
    },
    identify: () => {
      setupInput.revoke();
      return readVintedAccountIdentity(currentPage());
    },
    importAccount: async (
      authorize,
      onStage,
      previousConversations,
      requestedConversation,
      previousPublications,
      options,
      onSessionRefresh,
    ) => {
      const page = currentPage();
      observeVintedSessionRefresh(page);
      const snapshot = await readVintedAccountImport(
        page,
        authorize,
        onStage,
        previousConversations,
        requestedConversation,
        { previousPublications },
      ).finally(() => finishVintedSessionRefresh(page, onSessionRefresh));
      if (!requestedConversation && !snapshot.accountBan?.banned) {
        const context = connection.contexts?.()[0];
        if (context) {
          await syncVintedListingDetails(
            snapshot,
            previousPublications ?? [],
            async (externalId) =>
              readVintedListingCurrentContent(
                await context.newPage(),
                snapshot.identity.id,
                externalId,
                authorize,
              ),
            authorize,
            undefined,
            (externalId, content) =>
              isVintedListingContentUnchanged(
                currentPage(),
                externalId,
                content,
                snapshot.identity.id,
              ),
          );
          if (options?.cachedSellingTreeAccountId !== snapshot.identity.id) {
            try {
              snapshot.sellingCategories = await readVintedSellingTreeFromCurrentPage(
                currentPage(),
                snapshot.identity.id,
                authorize,
              ).catch(async () => {
                await authorize();
                return readVintedSellingTree(
                  await context.newPage(),
                  snapshot.identity.id,
                  authorize,
                );
              });
            } catch {
              // Der bisherige atomare Snapshot bleibt erhalten; der Kontoimport bleibt unabhängig.
              await authorize();
              process.stderr.write('Vinted-Verkaufsbaum konnte nicht aktualisiert werden!\n');
            }
          }
        }
        const profile = snapshot.entries.find(
          (entry) => entry.kind === 'profile' && entry.externalId === snapshot.identity.id,
        );
        if (profile) {
          await authorize();
          try {
            const details = await readVintedProfileDetails(currentPage(), snapshot.identity.id);
            profile.body = {
              ...profile.body,
              profileDetails: details,
              bio: details.about,
              bioState: 'loaded',
              imageUrl: details.imageUrl,
              location: details.showCity ? details.city : null,
            };
          } catch {
            // Der öffentliche Kontoabgleich kann ohne die bearbeitbaren Einstellungen abschließen.
          }
          await authorize();
        }
      }
      return snapshot;
    },
    login: (credentials, authorize, diagnosticContext, onDiagnostic) =>
      submitVintedLogin(
        currentPage(),
        credentials,
        authorize,
        onDiagnostic,
        diagnosticContext,
        desktop,
      ),
    register: (details, authorize) => submitVintedRegistration(currentPage(), details, authorize),
    verify: (code, authorize) => submitVintedVerificationCode(currentPage(), code, authorize),
    registrationStep: (step, value, authorize) =>
      submitVintedRegistrationStep(currentPage(), step, value, authorize),
    readListingEdit: afterSessionRenewal((itemId, accountId) =>
      readVintedListingEdit(currentPage(), itemId, accountId),
    ),
    updateListingPrice: afterSessionRenewal(
      async (itemId, accountId, expectedPriceCents, priceCents, authorize) => {
        await authorize();
        const contexts = connection.contexts?.();
        if (!contexts || contexts.length !== 1) throw new Error('Exklusiver Inseratbrowser fehlt');
        return updateVintedListingPrice(
          await contexts[0]!.newPage(),
          itemId,
          accountId,
          expectedPriceCents,
          priceCents,
          authorize,
        );
      },
    ),
    updateListing: afterSessionRenewal((itemId, accountId, fields, authorize) =>
      updateVintedListing(currentPage(), itemId, accountId, fields, authorize),
    ),
    readProfileAbout: afterSessionRenewal((accountId) =>
      readVintedProfileAbout(currentPage(), accountId),
    ),
    readProfileDetails: afterSessionRenewal((accountId) =>
      readVintedProfileDetails(currentPage(), accountId),
    ),
    searchProfileCities: afterSessionRenewal((accountId, query) =>
      readVintedProfileCities(currentPage(), accountId, query),
    ),
    updateProfileDetails: afterSessionRenewal((accountId, changes, expected, authorize) =>
      updateVintedProfileDetails(currentPage(), accountId, changes, expected, authorize),
    ),
    updateProfileAbout: afterSessionRenewal((accountId, about, authorize, expectedAbout) =>
      updateVintedProfileAbout(currentPage(), accountId, about, authorize, expectedAbout),
    ),
  };
}
