import {
  resolveVintedListingEditIntent,
  type VintedListingEditIntent,
} from '../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import {
  required,
  unresolvedOutcome,
  type AccountActionOutcome,
  type AccountActionOutcomeCheck,
  type AccountActionOutcomeChecks,
} from './marketplace-account-action-context.ts';
import {
  editFields,
  isLocalPhotoList,
  validateAccountActionPayload,
} from './marketplace-account-action-payload.ts';
import { actionUuid } from './supabase-marketplace-account-action-store.ts';
import {
  parseVintedListingPhotoArrangement,
  sameVintedListingPhotoAssets,
} from './vinted-browser-listing-photo-order.ts';
import { parseVintedListingEditContent } from './vinted-listing-contracts.ts';
import { sameJson, savedPhotosMatch, readEditSource } from './vinted-listing-edit-source.ts';
import { prepareLocalListingPhotos } from './vinted-local-listing-photos.ts';

type CurrentListing = Awaited<ReturnType<typeof readEditSource>>;

function confirmedListing(
  { payload, scope, external, listings }: AccountActionOutcomeCheck,
  current: CurrentListing,
  photoUrls?: readonly string[],
): AccountActionOutcome {
  return {
    resolution: 'succeeded',
    providerResult: { status: 'confirmed' },
    cacheCommit: () =>
      listings.saveContent(
        scope,
        actionUuid(payload.entryId),
        external,
        current.content,
        photoUrls,
      ),
  };
}

function hasSavedFields(current: CurrentListing, input: unknown): boolean {
  const fields = editFields(input);
  return (
    current.content.title === fields.title &&
    current.content.description === fields.description &&
    current.content.priceCents === Math.round(Number(fields.price.replace(',', '.')) * 100)
  );
}

async function checkSavedPrice(check: AccountActionOutcomeCheck): Promise<AccountActionOutcome> {
  const { account, external, payload, browser, authorize } = check;
  const current = await readEditSource(browser, account, external, authorize);
  if (current.content.priceCents === payload.priceCents)
    return {
      ...confirmedListing(check, current),
      providerResult: {
        status: 'confirmed',
        fields: {
          title: current.content.title,
          description: current.content.description,
          price: String(current.content.priceCents! / 100),
        },
      },
    };
  // Das frische Bearbeitungsformular zeigt noch den Ausgangspreis: Der Klick wurde nicht
  // gespeichert. Ein neuer Preisauftrag ist sicher, weil er Ausgangs- und Zielpreis erneut prüft.
  if (current.content.priceCents === payload.expectedPriceCents)
    return { resolution: 'failed', providerResult: { status: 'failed' } };
  return unresolvedOutcome;
}

async function checkDeletedListing({
  account,
  external,
  payload,
  scope,
  browser,
  authorize,
  listings,
}: AccountActionOutcomeCheck): Promise<AccountActionOutcome> {
  const presence = await required(browser.readListingPresence)(account, external, authorize);
  if (presence === 'absent')
    return {
      resolution: 'succeeded',
      providerResult: { status: 'confirmed' },
      cacheCommit: () => listings.remove(scope, actionUuid(payload.entryId), external),
    };
  if (presence === 'present') return { resolution: 'failed', providerResult: { status: 'failed' } };
  return unresolvedOutcome;
}

async function checkSavedFields(check: AccountActionOutcomeCheck): Promise<AccountActionOutcome> {
  const { account, external, payload, browser, authorize } = check;
  const current = await readEditSource(browser, account, external, authorize);
  return hasSavedFields(current, payload.fields)
    ? confirmedListing(check, current)
    : unresolvedOutcome;
}

async function checkSavedContent(check: AccountActionOutcomeCheck): Promise<AccountActionOutcome> {
  const { account, external, payload, browser, authorize } = check;
  const current = await readEditSource(browser, account, external, authorize);
  const photos =
    payload.photos === undefined ? undefined : parseVintedListingPhotoArrangement(payload.photos);
  return sameJson(current.content, parseVintedListingEditContent(payload.content)) &&
    (!photos || savedPhotosMatch(current.photoUrls, photos))
    ? confirmedListing(check, current, photos ? current.photoUrls : undefined)
    : unresolvedOutcome;
}

async function checkSavedEdit(check: AccountActionOutcomeCheck): Promise<AccountActionOutcome> {
  const { account, external, payload, parent, scope, browser, authorize, options } = check;
  const intent = validateAccountActionPayload('listing_edit_intent', payload)
    .intent as VintedListingEditIntent;
  const current = await readEditSource(browser, account, external, authorize, intent);
  if (!intent.base)
    return hasSavedFields(current, intent.fields)
      ? confirmedListing(check, current)
      : unresolvedOutcome;
  const desired = resolveVintedListingEditIntent(intent, {
    ...intent.base,
    externalAccountId: account,
    externalId: external,
    aiPhoto: false,
    bump: false,
  });
  const local =
    desired.photos && isLocalPhotoList(desired.photos.base)
      ? await prepareLocalListingPhotos(
          options,
          parent.userId == null ? scope : { ...scope, userId: actionUuid(parent.userId) },
          actionUuid(payload.entryId),
          account,
          external,
          desired.photos,
          authorize,
        )
      : undefined;
  const photos = local?.photos ?? desired.photos;
  // Bei älteren Aufträgen ohne Beleg ist höchstens eine Ersetzung eindeutig.
  const verifiable =
    local !== null &&
    (parent.photoUrls == null
      ? (local?.photos.replacementIndexes?.length ?? 0) <= 1
      : !!local &&
        Array.isArray(parent.photoUrls) &&
        parent.photoUrls.every((url) => typeof url === 'string') &&
        sameVintedListingPhotoAssets(current.photoUrls, parent.photoUrls));
  if (
    !verifiable ||
    !sameJson(current.content, desired.content) ||
    (photos && !savedPhotosMatch(current.photoUrls, photos))
  )
    return unresolvedOutcome;
  if (!local) return confirmedListing(check, current, photos ? current.photoUrls : undefined);
  if (!(await local.confirm(current.content, current.photoUrls)))
    throw new Error('Fotoänderung unbestätigt');
  return { resolution: 'succeeded', providerResult: { status: 'confirmed' } };
}

export const listingOutcomeChecks: AccountActionOutcomeChecks = {
  price_save: checkSavedPrice,
  listing_delete: checkDeletedListing,
  listing_edit_save: checkSavedFields,
  listing_content_save: checkSavedContent,
  listing_edit_intent: checkSavedEdit,
};
