import {
  required,
  unresolvedOutcome,
  updateCache,
  type AccountActionHandlers,
  type AccountActionOutcomeChecks,
  type AccountActionRun,
} from './marketplace-account-action-context.ts';
import { text } from './marketplace-account-action-payload.ts';
import {
  parseVintedProfileChanges,
  parseVintedProfileDetails,
} from './vinted-profile-contracts.ts';

async function readProfileDetails({
  account,
  scope,
  browser,
  authorize,
  profiles,
}: AccountActionRun) {
  const profile = await required(browser.readProfileDetails)(account);
  await authorize();
  await profiles.saveDetails(scope, account, profile).catch(() => false);
  return { profile };
}

async function searchProfileCities({ account, payload: p, browser }: AccountActionRun) {
  return { cities: await required(browser.searchProfileCities)(account, text(p.query, 80)) };
}

async function readProfileAbout({ account, browser }: AccountActionRun) {
  return { about: await required(browser.readProfileAbout)(account) };
}

async function saveProfileAbout({
  account,
  payload: p,
  scope,
  browser,
  authorize,
  profiles,
}: AccountActionRun) {
  const about = text(p.about, 2000),
    status = await required(browser.updateProfileAbout)(
      account,
      about,
      authorize,
      p.expectedAbout as string | undefined,
    );
  return updateCache(authorize, { status }, () => profiles.save(scope, account, about));
}

async function saveProfileDetails({
  account,
  payload: p,
  scope,
  browser,
  authorize,
  profiles,
}: AccountActionRun) {
  const result = await required(browser.updateProfileDetails)(
    account,
    parseVintedProfileChanges(p.changes),
    parseVintedProfileDetails(p.expected),
    authorize,
  );
  return updateCache(
    authorize,
    { ...result },
    async () =>
      result.status === 'confirmed' && profiles.saveDetails(scope, account, result.profile),
  );
}

export const profileAccountActions: AccountActionHandlers = {
  profile_details_read: readProfileDetails,
  profile_cities_read: searchProfileCities,
  profile_edit_read: readProfileAbout,
  profile_edit_save: saveProfileAbout,
  profile_details_save: saveProfileDetails,
};

export const profileOutcomeChecks: AccountActionOutcomeChecks = {
  async profile_edit_save({ account, payload, scope, browser, profiles }) {
    const about = await required(browser.readProfileAbout)(account);
    if (about !== payload.about) return unresolvedOutcome;
    return {
      resolution: 'succeeded',
      providerResult: { status: 'confirmed' },
      cacheCommit: () => profiles.save(scope, account, about),
    };
  },
  async profile_details_save({ account, payload, scope, browser, profiles }) {
    const current = await required(browser.readProfileDetails)(account),
      desired = parseVintedProfileChanges(payload.changes);
    if (
      desired.photo ||
      current.about !== desired.about ||
      current.city !== desired.city ||
      current.language !== desired.language ||
      current.showCity !== desired.showCity
    )
      return unresolvedOutcome;
    return {
      resolution: 'succeeded',
      providerResult: { status: 'confirmed', profile: current },
      cacheCommit: () => profiles.saveDetails(scope, account, current),
    };
  },
};
