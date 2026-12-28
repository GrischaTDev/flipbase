import type { BrowserActionDefinitions, RunBrowserAction } from './browser-action-contracts.ts';
import { identifier, required, savedStatus, text } from './browser-action-input.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import {
  parseVintedProfileChanges,
  parseVintedProfileDetails,
  parseVintedProfileOptions,
  parseVintedProfileSaveResult,
} from './vinted-profile-contracts.ts';

/** Profilangaben lesen und speichern. */
export const profileBrowserActions = {
  readProfileAbout: {
    argumentCounts: [1],
    async execute(browser, argumentsList) {
      return required(browser.readProfileAbout)(identifier(argumentsList[0]));
    },
    checkResult(input) {
      return text(input, 10000);
    },
  },
  readProfileDetails: {
    argumentCounts: [1],
    async execute(browser, argumentsList) {
      return required(browser.readProfileDetails)(identifier(argumentsList[0]));
    },
    checkResult: parseVintedProfileDetails,
  },
  searchProfileCities: {
    argumentCounts: [2],
    async execute(browser, argumentsList) {
      return required(browser.searchProfileCities)(
        identifier(argumentsList[0]),
        text(argumentsList[1], 80),
      );
    },
    checkResult(input) {
      return parseVintedProfileOptions(input, true);
    },
  },
  updateProfileAbout: {
    argumentCounts: [3],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.updateProfileAbout)(
        identifier(argumentsList[0]),
        text(argumentsList[1], 10000),
        authorize,
        argumentsList[2] === null ? undefined : text(argumentsList[2], 10000),
      );
    },
    checkResult: savedStatus,
  },
  updateProfileDetails: {
    argumentCounts: [3],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.updateProfileDetails)(
        identifier(argumentsList[0]),
        parseVintedProfileChanges(argumentsList[1]),
        parseVintedProfileDetails(argumentsList[2]),
        authorize,
      );
    },
    checkResult: parseVintedProfileSaveResult,
  },
} satisfies BrowserActionDefinitions;

export const profileBrowserRequests = (run: RunBrowserAction) =>
  ({
    readProfileAbout: async (accountId) => (await run('readProfileAbout', [accountId])) as string,
    readProfileDetails: async (accountId) =>
      parseVintedProfileDetails(await run('readProfileDetails', [accountId])),
    searchProfileCities: async (accountId, query) =>
      parseVintedProfileOptions(await run('searchProfileCities', [accountId, query]), true),
    updateProfileAbout: async (accountId, about, authorize, expected) =>
      (await run('updateProfileAbout', [accountId, about, expected ?? null], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['updateProfileAbout']>>
      >,
    updateProfileDetails: async (accountId, changes, expected, authorize) =>
      parseVintedProfileSaveResult(
        await run('updateProfileDetails', [accountId, changes, expected], authorize),
      ),
  }) satisfies Partial<BrowserInfo>;
