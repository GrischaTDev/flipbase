import { parseVintedTransferSource } from '../../../supabase/functions/_shared/kleinanzeigen-listing-validation.mts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import type { MarketplaceBrowserSessionBroker } from './marketplace-browser-session-broker.ts';
import { MarketplaceBrowserSessionEndedError } from './marketplace-browser-session-broker.ts';
import {
  actionBinding,
  accountActionTarget,
  actionRecord,
  actionUuid,
  type AccountActionClaim,
  type AccountActionStoreOptions,
  SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';
import {
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  parseVintedListingEditContent,
} from './vinted-listing-contracts.ts';
import {
  croppedVintedListingPhotoIndexes,
  matchesCroppedVintedListingPhotos,
  parseVintedListingPhotoArrangement,
  sameVintedListingPhotoAssets,
  sameVintedListingPhotos,
  type VintedListingPhotoArrangement,
} from './vinted-browser-listing-photo-order.ts';
import {
  parseVintedProfileChanges,
  parseVintedProfileDetails,
} from './vinted-profile-contracts.ts';
import {
  editFields,
  isLocalPhotoList,
  price,
  text,
  validateAccountActionPayload,
} from './marketplace-account-action-payload.ts';
import { prepareLocalListingPhotos } from './vinted-local-listing-photos.ts';
import { SupabaseVintedListingCache } from './supabase-vinted-listing-cache.ts';
import { SupabaseVintedProfileCache } from './supabase-vinted-profile-cache.ts';
import { SupabaseVintedImportWriter } from './supabase-vinted-import-writer.ts';
import { SupabaseShippingLabelStore } from './supabase-shipping-label-store.ts';
import { shippingCarrierFromSale, parseShippingPlan } from './vinted-shipping-label-contracts.ts';
import { loadMarketplaceListingCategoryPath } from './marketplace-listing-category.ts';
import {
  resolveVintedListingEditIntent,
  resolveVintedListingBasicEditIntent,
  type VintedListingEditIntent,
} from '../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import { BrowserActionFailedError, VintedListingReadError } from './vinted-listing-read-error.ts';
import { VintedImportReadError, VintedImportRequestError } from './vinted-account-import-errors.ts';
import type {
  VintedAccountImport,
  VintedImportAreaResult,
} from './vinted-account-import-contracts.ts';

/**
 * Ein Gesprächsabruf liest zwangsläufig das ganze Postfach. Gespeichert werden darf aber nur das
 * angefragte Gespräch: Die Datenbank lehnt auftragsgebundene Importe mit fremden Einträgen ab.
 * Listen gelten deshalb höchstens als Teilstand, sonst würden fehlende Einträge gelöscht.
 */
export function restrictVintedImportToConversation(
  read: VintedAccountImport,
  conversationExternalId: string,
): VintedAccountImport {
  const partial = (area: VintedImportAreaResult): VintedImportAreaResult =>
    area.status === 'complete' ? { ...area, status: 'partial' } : area;
  const conversation = read.entries.find(
    (entry) => entry.kind === 'conversation' && entry.externalId === conversationExternalId,
  );
  const confirmedSaleId =
    conversation?.body['saleTrackingVersion'] === 3 &&
    conversation.body['detailCheckedAt'] === read.observedAt &&
    conversation.body['saleSellerId'] === read.identity.id
      ? conversation.body['saleTransactionId']
      : null;
  const {
    rejectedSaleIds: _rejectedSaleIds,
    favoriteEvents: _favoriteEvents,
    nativeFavoriteEvents: _nativeFavoriteEvents,
    sellingCategories: _sellingCategories,
    categoryFields: _categoryFields,
    inboxEvents,
    ...rest
  } = read;
  return {
    ...rest,
    entries: read.entries.filter(
      (entry) =>
        entry.kind === 'profile' ||
        (entry.kind === 'conversation' && entry.externalId === conversationExternalId) ||
        (entry.kind === 'message' && entry.parentExternalId === conversationExternalId) ||
        (entry.kind === 'sale' &&
          entry.externalId === confirmedSaleId &&
          entry.body['externalConversationId'] === conversationExternalId &&
          entry.body['sellerId'] === read.identity.id),
    ),
    areas: {
      ...read.areas,
      publications: partial(read.areas.publications),
      conversations: partial(read.areas.conversations),
      messages: partial(read.areas.messages),
      sales: partial(read.areas.sales),
    },
    ...(inboxEvents
      ? {
          inboxEvents: {
            ...inboxEvents,
            events: inboxEvents.events.filter(
              (event) => event.externalConversationId === conversationExternalId,
            ),
            complete: false,
            coveredConversationIds: inboxEvents.coveredConversationIds.filter(
              (id) => id === conversationExternalId,
            ),
          },
        }
      : {}),
  };
}

function accountActionFailureCode(error: unknown): string {
  if (error instanceof MarketplaceBrowserSessionEndedError) return 'browser_unavailable';
  const request = error instanceof VintedImportReadError ? error.cause : error;
  if (
    request instanceof VintedImportRequestError &&
    (request.reason === 'network' || request.reason === 'timeout')
  )
    return request.reason;
  return 'provider_failed';
}

function logAccountActionFailure(kind: string, errorCode: string | null, error: unknown): void {
  // Nur Fehlerart, feste Schrittnamen und geprüfte Kurzbeschreibungen, keine Inhalte oder Kontodaten.
  const stage = error instanceof VintedImportReadError ? error.stage : undefined;
  const step = error instanceof VintedListingReadError ? error.step : undefined;
  const detail = error instanceof BrowserActionFailedError ? error.detail : undefined;
  const reason =
    error instanceof VintedImportRequestError
      ? error.reason
      : error instanceof VintedImportReadError && error.cause instanceof VintedImportRequestError
        ? error.cause.reason
        : undefined;
  process.stdout.write(
    `${JSON.stringify({
      event: 'marketplace_account_action_failed',
      kind,
      errorCode,
      errorName: error instanceof Error ? error.name : typeof error,
      ...(error instanceof Error && !(error instanceof VintedImportReadError)
        ? { message: error.message.slice(0, 200) }
        : {}),
      ...(stage ? { stage } : {}),
      ...(step ? { step } : {}),
      ...(detail ? { detail } : {}),
      ...(reason ? { reason } : {}),
    })}
`,
  );
}

/** Schreibt den gemessenen Anfrageaufbau ins Worker-Protokoll und entfernt ihn aus dem Ergebnis. */
function logWriteRequestShapes(kind: string, result: Record<string, unknown>): void {
  const shapes = result['requestShapes'];
  delete result['requestShapes'];
  const via = result['via'];
  delete result['via'];
  if (via === 'direct' || via === 'form')
    process.stdout.write(
      `${JSON.stringify({ event: 'marketplace_vinted_write_path', kind, via, status: result['status'] })}
`,
    );
  if (!Array.isArray(shapes)) return;
  for (const shape of shapes)
    process.stdout.write(
      `${JSON.stringify({ event: 'marketplace_vinted_write_request_shape', kind, ...shape })}
`,
    );
}

function logAccountActionUnconfirmed(kind: string, reason: unknown): void {
  // Nur feste Gründe; ohne Inhalte, Preise oder Kontodaten.
  const known = ['save_click', 'save_rejected', 'item_unreadable', 'price_pending'];
  process.stdout.write(
    `${JSON.stringify({
      event: 'marketplace_account_action_unconfirmed',
      kind,
      reason: typeof reason === 'string' && known.includes(reason) ? reason : 'unknown',
    })}
`,
  );
}

export const accountActionRoutes: Readonly<Record<string, string>> = {
  '/marketplace-browser/listings/price/save': 'price_save',
  '/marketplace-browser/listings/delete': 'listing_delete',
  '/marketplace-browser/listings/edit/read': 'listing_edit_read',
  '/marketplace-browser/listings/edit/save': 'listing_edit_save',
  '/marketplace-browser/listings/content/read': 'listing_content_read',
  '/marketplace-browser/listings/content/save': 'listing_content_save',
  '/marketplace-browser/listings/edit/intent': 'listing_edit_intent',
  '/marketplace-browser/listings/category/read': 'listing_category_read',
  '/marketplace-browser/conversations/read': 'conversations_read',
  '/marketplace-browser/profile/details/read': 'profile_details_read',
  '/marketplace-browser/profile/details/save': 'profile_details_save',
  '/marketplace-browser/profile/cities/read': 'profile_cities_read',
  '/marketplace-browser/profile/edit/read': 'profile_edit_read',
  '/marketplace-browser/profile/edit/save': 'profile_edit_save',
  '/marketplace-browser/shipping-labels/request': 'shipping_label_request',
};
function required<T>(method: T | undefined): T {
  if (!method) throw new Error('Browserfunktion nicht verfügbar');
  return method;
}
class AccountActionAuthorizationError extends Error {}
function sameJson(left: unknown, right: unknown): boolean {
  const normalized = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(normalized)
      : input && typeof input === 'object'
        ? Object.fromEntries(
            Object.entries(input)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, value]) => [key, normalized(value)]),
          )
        : input;
  return JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));
}

/** Gespeicherte Fotos gegen die gewünschte Anordnung; Zuschnitte verlangen neue Fotos. */
function savedPhotosMatch(
  saved: readonly string[],
  photos: VintedListingPhotoArrangement,
): boolean {
  return croppedVintedListingPhotoIndexes(photos).length > 0
    ? matchesCroppedVintedListingPhotos(saved, photos)
    : sameVintedListingPhotoAssets(saved, photos.desired, photos.base);
}

function isPhotoOnlyListingEdit(
  intent: VintedListingEditIntent,
  accountId: string,
  externalId: string,
): boolean {
  const { base, fields, initialFields, categoryEdit, extras, photos } = intent;
  if (
    !base ||
    !photos ||
    photos.crops ||
    (sameVintedListingPhotos(photos.base, photos.desired) && !photos.replacements) ||
    categoryEdit ||
    extras ||
    !sameJson(fields, initialFields)
  )
    return false;
  try {
    const resolved = resolveVintedListingEditIntent(intent, {
      ...base,
      externalAccountId: accountId,
      externalId,
      aiPhoto: false,
      bump: false,
    });
    return sameJson(base.content, resolved.content);
  } catch {
    return false;
  }
}
/** Für reine lokale Fotoänderungen reicht das geordnete Raster. Vor dem Klick
 * prüft die Bearbeitungsmaske die Ausgangsdaten erneut. */
async function readEditSource(
  browser: BrowserInfo,
  account: string,
  external: string,
  authorize: () => Promise<void>,
  intent?: VintedListingEditIntent,
) {
  if (
    intent?.base &&
    intent.photos &&
    isLocalPhotoList(intent.photos.base) &&
    browser.readListingPhotoUrls &&
    isPhotoOnlyListingEdit(intent, account, external)
  ) {
    const photoUrls = await browser.readListingPhotoUrls(
      account,
      external,
      authorize,
      intent.base.content,
    );
    if (photoUrls)
      return {
        ...intent.base,
        externalAccountId: account,
        externalId: external,
        aiPhoto: false,
        bump: false,
        photoUrls,
      };
  }
  return required(browser.readListingContent)(account, external, authorize);
}

interface RunnerOptions extends AccountActionStoreOptions {
  publishableKey: string;
  broker: Pick<
    MarketplaceBrowserSessionBroker,
    'open' | 'run' | 'close' | 'discardUnstartedAction'
  >;
  store: SupabaseMarketplaceAccountActionStore;
  wake?: () => void;
  runSetup?: (claim: AccountActionClaim) => Promise<void>;
  runSession?: (claim: AccountActionClaim) => Promise<void>;
}
export class MarketplaceAccountActionRunner {
  private readonly listings: SupabaseVintedListingCache;
  private readonly profiles: SupabaseVintedProfileCache;
  private readonly imports: SupabaseVintedImportWriter;
  private readonly labels: SupabaseShippingLabelStore;
  private readonly options: RunnerOptions;
  constructor(options: RunnerOptions) {
    this.options = options;
    this.listings = new SupabaseVintedListingCache(options);
    this.profiles = new SupabaseVintedProfileCache(options);
    this.imports = new SupabaseVintedImportWriter(options);
    this.labels = new SupabaseShippingLabelStore(options);
  }
  async run(claim: AccountActionClaim): Promise<void> {
    if (claim.actionKind === 'cloud_setup_open') return required(this.options.runSetup)(claim);
    if (claim.actionKind === 'cloud_session_open') return required(this.options.runSession)(claim);
    const { broker, store } = this.options,
      scope = claim.scope;
    let sessionId: string | undefined,
      beginAttempted = false,
      beginConfirmed = false,
      stopped = false;
    let state: 'succeeded' | 'failed' | 'outcome_unknown';
    let result: Record<string, unknown> | null = null,
      errorCode: string | null = 'invalid_payload';
    const authorize = Object.assign(
      async () => {
        const check = await store.check(scope);
        if (
          !check ||
          check.target.accountId !== claim.target.accountId ||
          check.target.externalId !== claim.target.externalId
        )
          throw new AccountActionAuthorizationError('Auftragsfreigabe wurde geändert');
      },
      {
        beforeWrite: async () => {
          beginAttempted = true;
          await store.begin(scope);
          beginConfirmed = true;
        },
      },
    );
    let executionError: unknown = undefined;
    try {
      const validatedClaim =
        claim.actionKind === 'outcome_reconcile'
          ? claim
          : { ...claim, payload: validateAccountActionPayload(claim.actionKind, claim.payload) };
      errorCode = 'authorization_revoked';
      await authorize();
      errorCode = 'browser_unavailable';
      const shipping =
        claim.actionKind === 'shipping_label_request' ||
        (claim.actionKind === 'outcome_reconcile' &&
          claim.reconciliationContext?.kind === 'shipping_label_request');
      sessionId = await broker.open(scope, shipping ? 'shipping' : undefined);
      if (sessionId !== scope.accountAction?.sessionId)
        throw new Error('Falsche Auftragsreservierung');
      result = await broker.run(scope, sessionId, async (browser) => {
        try {
          return await this.execute(validatedClaim, browser, authorize, sessionId!);
        } catch (error) {
          executionError = error;
          if (
            error instanceof VintedInteractionRequiredError ||
            error instanceof VintedVerificationRequiredError
          )
            errorCode = 'challenge_required';
          else if (
            error instanceof VintedLoginPendingError ||
            error instanceof VintedLoginRejectedError
          )
            errorCode = 'login_required';
          else if (
            error instanceof VintedListingReadError &&
            ['authorize', 'identity'].includes(error.step)
          )
            errorCode = 'authorization_revoked';
          else if (error instanceof AccountActionAuthorizationError)
            errorCode = 'authorization_revoked';
          else if (
            claim.actionKind === 'listing_state_read' &&
            error instanceof VintedImportRequestError &&
            error.reason === 'rate_limited'
          )
            errorCode = 'rate_limited';
          throw error;
        }
      });
      logWriteRequestShapes(claim.actionKind, result);
      state =
        result.status === 'unconfirmed' || result.status === 'outcome_unknown'
          ? 'outcome_unknown'
          : result.status === 'failed' ||
              result.status === 'conflict' ||
              result.outcome === 'failed'
            ? 'failed'
            : 'succeeded';
      if (
        beginAttempted &&
        result.outcome === 'failed' &&
        result.errorCode === 'provider_unavailable'
      )
        state = 'outcome_unknown';
      errorCode = typeof result.errorCode === 'string' ? result.errorCode : null;
      if (beginAttempted && !beginConfirmed) {
        state = 'failed';
        errorCode = 'begin_unconfirmed';
      }
      if (state === 'outcome_unknown') logAccountActionUnconfirmed(claim.actionKind, result.reason);
      if (
        state === 'succeeded' &&
        !beginAttempted &&
        (result.status === 'confirmed' ||
          (result.outcome === 'ready' && result.requested === false))
      )
        result.noWriteNeeded = true;
    } catch (error) {
      if (error instanceof MarketplaceBrowserSessionEndedError && error.isSessionClosed)
        stopped = true;
      // Der Broker kapselt Ausführungsfehler nach dem Stopp als Sitzungsabbruch. Für
      // Fehlercode und Protokoll zählt die tatsächliche Ursache nach dem Browserstart.
      const loggedError = executionError ?? error;
      if (sessionId && errorCode === 'browser_unavailable')
        errorCode = accountActionFailureCode(loggedError);
      logAccountActionFailure(claim.actionKind, errorCode, loggedError);
      state = beginConfirmed ? 'outcome_unknown' : 'failed';
      if (beginAttempted && !['login_required', 'challenge_required'].includes(errorCode ?? ''))
        errorCode = beginConfirmed ? 'provider_unconfirmed' : 'begin_unconfirmed';
    } finally {
      if (sessionId && !stopped) {
        try {
          await broker.close(scope, sessionId);
          stopped = true;
        } catch {
          stopped = false;
        }
      } else if (!sessionId)
        try {
          await broker.discardUnstartedAction(scope);
          stopped = true;
        } catch {
          stopped = false;
        }
    }
    if (!stopped) throw new Error('Kontoaktion verlangt Browserbereinigung');
    if (
      state === 'failed' &&
      [
        'browser_unavailable',
        'begin_unconfirmed',
        'network',
        'timeout',
        'provider_failed',
      ].includes(errorCode ?? '') &&
      !beginConfirmed
    ) {
      if (
        (await store.rpc('marketplace_account_action_retry', {
          ...actionBinding(scope),
          p_error_code: errorCode,
        })) === true
      )
        return;
    }
    await store.finish(scope, state, result, errorCode);
    const wake = this.options.wake;
    if (
      wake &&
      state === 'succeeded' &&
      claim.actionKind === 'listing_state_read' &&
      result?.publicationState === 'processing' &&
      claim.target.entryId
    ) {
      // Nach dem Abschluss nur die reguläre Warteschlange wecken. Bei Ausfall greift der 15-Sekunden-Takt.
      const due = await store.nextListingStateReadAt(scope, claim.target.entryId).catch(() => null);
      if (due !== null) {
        const delay = Math.max(0, due - Date.now());
        // PostgreSQL plant auf Mikrosekunden genau. Erst knapp nach der Fälligkeit anfragen.
        if (delay <= 15_000) setTimeout(wake, delay + 25).unref();
      }
    }
  }
  private async execute(
    claim: AccountActionClaim,
    browser: BrowserInfo,
    authorize: (() => Promise<void>) & { beforeWrite: () => Promise<void> },
    sessionId: string,
  ): Promise<Record<string, unknown>> {
    const { scope, target, payload: p } = claim,
      account = target.accountId,
      external = target.externalId ?? '';
    if (!account) throw new Error('Kontozuordnung fehlt');
    const updateCache = async (result: Record<string, unknown>, action: () => Promise<unknown>) => {
      if (result.status === 'confirmed') {
        try {
          await authorize();
          if ((await action()) === false) result.cache = 'pending';
        } catch {
          result.cache = 'pending';
        }
      }
      return result;
    };
    switch (claim.actionKind) {
      case 'listing_edit_read':
        return { fields: await required(browser.readListingEdit)(external, account) };
      case 'listing_state_read': {
        // Automatische Nachprüfung eines frisch veröffentlichten Inserats, das Vinted noch prüft.
        // Die Datenbank übernimmt nur einen belegten Aktivstatus und plant sonst den nächsten Versuch.
        const title = typeof target.body?.title === 'string' ? target.body.title : '';
        const publicationState =
          title && target.body?.publicationState === 'processing'
            ? await required(browser.readListingPublicationState)(
                account,
                external,
                title,
                authorize,
              )
            : 'unknown';
        await authorize();
        return { externalId: external, publicationState, verifiedAt: new Date().toISOString() };
      }
      case 'listing_content_read': {
        if (typeof p.saleItemId === 'string') {
          const source = parseVintedTransferSource(
            await required(browser.readSoldListingSource)(
              account,
              p.saleItemId,
              authorize,
              external,
            ),
            account,
            p.saleItemId,
          );
          if (!source) throw new Error('Der gelesene Artikel passt nicht zum Verkauf.');
          await authorize();
          return { source };
        }
        const listing = parseVintedListingCurrentContent(
          await required(browser.readListingContent)(account, external, authorize),
          account,
          external,
        );
        await authorize();
        await this.listings.saveTransferSource(scope, actionUuid(p.entryId), listing);
        await this.listings.saveCategoryFields(scope, account, listing.schema);
        return { listing };
      }
      case 'listing_category_read': {
        const categoryId = Number(p.categoryId);
        const path = await loadMarketplaceListingCategoryPath(
          {
            url: this.options.url,
            serviceRoleKey: this.options.serviceRoleKey,
            request: this.options.fetch ?? fetch,
          },
          categoryId,
          async () => {
            await authorize();
            return true;
          },
        );
        const fields = parseVintedListingCategoryFields(
          await required(browser.readListingCategory)(
            account,
            categoryId,
            path,
            authorize,
            p.categoryLabel as string | undefined,
          ),
          categoryId,
        );
        await authorize();
        await this.listings.saveCategoryFields(scope, account, fields);
        return { fields };
      }
      case 'price_save': {
        const result = {
          ...(await required(browser.updateListingPrice)(
            external,
            account,
            price(p.expectedPriceCents),
            price(p.priceCents),
            authorize,
          )),
        };
        return updateCache(result, () =>
          this.listings.save(
            scope,
            actionUuid(p.entryId),
            external,
            result.fields ?? {
              title: '',
              description: '',
              price: String(Number(p.priceCents) / 100),
            },
            true,
          ),
        );
      }
      case 'listing_delete': {
        const result = await required(browser.deleteListing)(account, external, authorize);
        return updateCache({ ...result }, () =>
          this.listings.remove(scope, actionUuid(p.entryId), external),
        );
      }
      case 'listing_edit_save': {
        const fields = editFields(p.fields),
          status = await required(browser.updateListing)(external, account, fields, authorize);
        return updateCache({ status }, () =>
          this.listings.save(scope, actionUuid(p.entryId), external, fields, true),
        );
      }
      case 'listing_content_save': {
        const base = parseVintedListingEditContent(p.base),
          content = parseVintedListingEditContent(p.content);
        const photos =
          p.photos === undefined ? undefined : parseVintedListingPhotoArrangement(p.photos);
        const status = await required(browser.updateListingContent)(
          account,
          external,
          base,
          content,
          authorize,
          photos,
        );
        return updateCache({ status }, async () =>
          this.listings.saveContent(
            scope,
            actionUuid(p.entryId),
            external,
            content,
            croppedVintedListingPhotoIndexes(photos).length > 0
              ? (await required(browser.readListingContent)(account, external, authorize)).photoUrls
              : photos?.desired,
          ),
        );
      }
      case 'listing_edit_intent': {
        const intent = p.intent as VintedListingEditIntent;
        if (!intent.base) {
          const fresh = await required(browser.readListingEdit)(external, account),
            fields = editFields(resolveVintedListingBasicEditIntent(intent, fresh));
          const status = await required(browser.updateListing)(
            external,
            account,
            fields,
            authorize,
          );
          return updateCache({ status }, () =>
            this.listings.save(scope, actionUuid(p.entryId), external, fields, true),
          );
        }
        const photos = intent.photos;
        if (
          photos &&
          !isLocalPhotoList(photos.base) &&
          browser.updateListingPhotos &&
          isPhotoOnlyListingEdit(intent, account, external)
        ) {
          const result = await browser.updateListingPhotos(
            account,
            external,
            intent.base.content,
            photos,
            authorize,
          );
          if (result.status !== 'confirmed') return { status: result.status };
          return updateCache({ status: result.status }, () =>
            this.listings.saveContent(
              scope,
              actionUuid(p.entryId),
              external,
              result.content,
              photos.desired,
            ),
          );
        }
        const live = await readEditSource(browser, account, external, authorize, intent);
        const resolved = resolveVintedListingEditIntent(intent, live);
        const local =
          photos && isLocalPhotoList(photos.base)
            ? await prepareLocalListingPhotos(
                this.options,
                scope,
                actionUuid(p.entryId),
                account,
                external,
                photos,
                authorize,
                live.photoUrls,
              )
            : undefined;
        if (local === null) return { status: 'conflict' };
        let prepared: readonly string[] | undefined;
        let confirmed: readonly string[] | undefined;
        const status = await required(browser.updateListingContent)(
          account,
          external,
          resolved.base,
          resolved.content,
          authorize,
          local?.photos ?? resolved.photos ?? undefined,
          local?.files,
          (urls) => {
            confirmed = urls;
          },
          local?.files.length
            ? async (urls) => {
                if (prepared || !savedPhotosMatch(urls, local.photos))
                  throw new Error('Ungültiger Fotobeleg');
                await authorize();
                if (
                  (await this.options.store.rpc('marketplace_account_action_prepare_photos', {
                    ...actionBinding(scope),
                    p_photo_urls: urls,
                  })) !== true
                )
                  throw new Error('Fotobeleg konnte nicht gesichert werden');
                prepared = urls;
              }
            : undefined,
        );
        if (local) {
          if (status !== 'confirmed') return { status };
          const saved =
            confirmed ??
            (local.files.length
              ? (await readEditSource(browser, account, external, authorize, intent)).photoUrls
              : local.photos.desired);
          if (
            (prepared ? !sameVintedListingPhotoAssets(saved, prepared) : local.files.length > 1) ||
            !savedPhotosMatch(saved, local.photos) ||
            !(await local.confirm(resolved.content, saved))
          )
            return { status: 'unconfirmed' };
          return { status };
        }
        return updateCache({ status }, async () =>
          this.listings.saveContent(
            scope,
            actionUuid(p.entryId),
            external,
            resolved.content,
            // Zugeschnittene Fotos erhalten bei Vinted neue Adressen; nur der frische Stand ist richtig.
            croppedVintedListingPhotoIndexes(resolved.photos ?? undefined).length > 0
              ? (await required(browser.readListingContent)(account, external, authorize)).photoUrls
              : resolved.photos?.desired,
          ),
        );
      }
      case 'profile_details_read': {
        const profile = await required(browser.readProfileDetails)(account);
        await authorize();
        await this.profiles.saveDetails(scope, account, profile).catch(() => false);
        return { profile };
      }
      case 'profile_cities_read':
        return { cities: await required(browser.searchProfileCities)(account, text(p.query, 80)) };
      case 'profile_edit_read':
        return { about: await required(browser.readProfileAbout)(account) };
      case 'profile_edit_save': {
        const about = text(p.about, 2000),
          status = await required(browser.updateProfileAbout)(
            account,
            about,
            authorize,
            p.expectedAbout as string | undefined,
          );
        return updateCache({ status }, () => this.profiles.save(scope, account, about));
      }
      case 'profile_details_save': {
        const result = await required(browser.updateProfileDetails)(
          account,
          parseVintedProfileChanges(p.changes),
          parseVintedProfileDetails(p.expected),
          authorize,
        );
        return updateCache(
          { ...result },
          async () =>
            result.status === 'confirmed' &&
            this.profiles.saveDetails(scope, account, result.profile),
        );
      }
      case 'conversations_read': {
        const previous = await this.imports.conversationVersions(scope, sessionId);
        const read = await required(browser.importAccount)(
          authorize,
          undefined,
          previous,
          { accountId: account, externalId: external },
          [],
        );
        if (
          read.identity.id !== account ||
          !read.entries.some(
            (entry) =>
              entry.kind === 'conversation' &&
              entry.externalId === external &&
              entry.body['detailCheckedAt'] === read.observedAt,
          )
        )
          throw new Error('Gespräch nicht bestätigt');
        await authorize();
        await this.imports.write(
          scope,
          sessionId,
          restrictVintedImportToConversation(read, external),
        );
        return { conversationId: p.conversationId, observedAt: read.observedAt };
      }
      case 'shipping_label_request': {
        const conversation = text(target.body?.externalConversationId, 32);
        if (!/^[1-9][0-9]{0,31}$/.test(conversation)) throw new Error('Verkauf nicht bestätigt');
        const readPlan = async () => {
          const plan = await this.options.store.rpc('vinted_shipping_plan', {
            p_action_id: claim.actionId,
          });
          if (!plan) throw new AccountActionAuthorizationError('Versandfreigabe widerrufen');
          return parseShippingPlan(plan);
        };
        const plan = await readPlan();
        if (
          p.saleId !== target.entryId ||
          (p.automation && p.shipmentId !== plan.shipmentId) ||
          ((p.automation === 'fetch' || p.automation === 'retry') && plan.mode !== 'read')
        )
          throw new AccountActionAuthorizationError('Versandfreigabe geändert');
        const guard = Object.assign(async () => authorize(), {
          beforeWrite: async () => {
            const latest = await readPlan();
            if (
              latest.mode === 'read' ||
              latest.mode !== plan.mode ||
              latest.shipmentId !== plan.shipmentId
            )
              throw new AccountActionAuthorizationError('Versandfreigabe geändert');
            await authorize.beforeWrite();
          },
        });
        const result = await required(browser.requestShippingLabel)(
          account,
          conversation,
          external,
          guard,
          plan,
        );
        if (
          result.outcome === 'pending' &&
          !result.requested &&
          (!p.automation || p.automation === 'order')
        )
          return { outcome: 'failed', errorCode: 'not_available', requested: false };
        if (result.outcome !== 'ready')
          return {
            outcome: result.outcome,
            requested: result.requested,
            ...(result.errorCode ? { errorCode: result.errorCode } : {}),
          };
        await authorize();
        const label = await this.labels.save(
          scope,
          {
            accountId: account,
            transactionId: external,
            externalConversationId: conversation,
            title: typeof target.body?.title === 'string' ? target.body.title : 'Verkauf',
            shippingCarrier: shippingCarrierFromSale(target.body),
          },
          result,
        );
        return { outcome: 'ready', requested: result.requested, label };
      }
      case 'outcome_reconcile':
        return this.reconcile(claim, browser, authorize);
      default:
        throw new Error('Unbekannte Kontoaktion');
    }
  }
  private async reconcile(
    claim: AccountActionClaim,
    browser: BrowserInfo,
    authorize: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    const parent = actionRecord(claim.reconciliationContext),
      payload = actionRecord(parent.payload),
      target = accountActionTarget(parent.target);
    if (target.accountId !== claim.target.accountId)
      throw new AccountActionAuthorizationError(
        'Die Nachprüfung gehört nicht zum freigegebenen Konto',
      );
    const account = target.accountId,
      external = target.externalId ?? '';
    if (!account) throw new Error('Kontozuordnung fehlt');
    let resolution: 'succeeded' | 'failed' | null = null;
    let providerResult: Record<string, unknown> | null = null;
    let cacheCommit: (() => Promise<unknown>) | undefined;
    if (parent.kind === 'profile_edit_save') {
      const about = await required(browser.readProfileAbout)(account);
      if (about === payload.about) {
        resolution = 'succeeded';
        providerResult = { status: 'confirmed' };
        cacheCommit = () => this.profiles.save(claim.scope, account, about);
      }
    } else if (parent.kind === 'profile_details_save') {
      const current = await required(browser.readProfileDetails)(account),
        desired = parseVintedProfileChanges(payload.changes);
      if (
        !desired.photo &&
        current.about === desired.about &&
        current.city === desired.city &&
        current.language === desired.language &&
        current.showCity === desired.showCity
      ) {
        resolution = 'succeeded';
        providerResult = { status: 'confirmed', profile: current };
        cacheCommit = () => this.profiles.saveDetails(claim.scope, account, current);
      }
    } else if (parent.kind === 'listing_delete') {
      const presence = await required(browser.readListingPresence)(account, external, authorize);
      if (presence === 'absent') {
        resolution = 'succeeded';
        providerResult = { status: 'confirmed' };
        cacheCommit = () =>
          this.listings.remove(claim.scope, actionUuid(payload.entryId), external);
      }
      if (presence === 'present') {
        resolution = 'failed';
        providerResult = { status: 'failed' };
      }
    } else if (parent.kind === 'shipping_label_request') {
      const conversation = text(target.body?.externalConversationId, 32);
      const label = await required(browser.requestShippingLabel)(
        account,
        conversation,
        external,
        authorize,
        true,
      );
      if (label.outcome === 'ready') {
        resolution = 'succeeded';
        await authorize();
        const stored = await this.labels.save(
          claim.scope,
          {
            accountId: account,
            transactionId: external,
            externalConversationId: conversation,
            title: typeof target.body?.title === 'string' ? target.body.title : 'Verkauf',
            shippingCarrier: shippingCarrierFromSale(target.body),
          },
          label,
        );
        providerResult = { outcome: 'ready', requested: false, label: stored };
      }
    } else if (
      ['price_save', 'listing_edit_save', 'listing_content_save', 'listing_edit_intent'].includes(
        String(parent.kind),
      )
    ) {
      const intent =
        parent.kind === 'listing_edit_intent'
          ? (validateAccountActionPayload('listing_edit_intent', payload)
              .intent as VintedListingEditIntent)
          : undefined;
      const current = await readEditSource(browser, account, external, authorize, intent);
      let confirmedPhotoUrls: readonly string[] | undefined;
      let localPhotosCommitted = false;
      if (parent.kind === 'price_save' && current.content.priceCents === payload.priceCents)
        resolution = 'succeeded';
      // Das frische Bearbeitungsformular zeigt noch den Ausgangspreis: Der Klick wurde nicht
      // gespeichert. Ein neuer Preisauftrag ist sicher, weil er Ausgangs- und Zielpreis erneut prüft.
      else if (
        parent.kind === 'price_save' &&
        current.content.priceCents === payload.expectedPriceCents
      ) {
        resolution = 'failed';
        providerResult = { status: 'failed' };
      }
      if (parent.kind === 'listing_edit_save') {
        const fields = editFields(payload.fields);
        if (
          current.content.title === fields.title &&
          current.content.description === fields.description &&
          current.content.priceCents === Math.round(Number(fields.price.replace(',', '.')) * 100)
        )
          resolution = 'succeeded';
      }
      if (parent.kind === 'listing_content_save') {
        const photos =
          payload.photos === undefined
            ? undefined
            : parseVintedListingPhotoArrangement(payload.photos);
        if (
          sameJson(current.content, parseVintedListingEditContent(payload.content)) &&
          (!photos || savedPhotosMatch(current.photoUrls, photos))
        ) {
          resolution = 'succeeded';
          if (photos) confirmedPhotoUrls = current.photoUrls;
        }
      }
      if (intent) {
        if (intent.base) {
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
                  this.options,
                  parent.userId == null
                    ? claim.scope
                    : { ...claim.scope, userId: actionUuid(parent.userId) },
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
            verifiable &&
            sameJson(current.content, desired.content) &&
            (!photos || savedPhotosMatch(current.photoUrls, photos))
          ) {
            if (local) {
              localPhotosCommitted = await local.confirm(current.content, current.photoUrls);
              if (!localPhotosCommitted) throw new Error('Fotoänderung unbestätigt');
            }
            resolution = 'succeeded';
            if (photos && !local) confirmedPhotoUrls = current.photoUrls;
          }
        } else {
          const fields = editFields(intent.fields);
          if (
            current.content.title === fields.title &&
            current.content.description === fields.description &&
            current.content.priceCents === Math.round(Number(fields.price.replace(',', '.')) * 100)
          )
            resolution = 'succeeded';
        }
      }
      if (resolution === 'succeeded') {
        providerResult =
          parent.kind === 'price_save'
            ? {
                status: 'confirmed',
                fields: {
                  title: current.content.title,
                  description: current.content.description,
                  price: String(current.content.priceCents! / 100),
                },
              }
            : { status: 'confirmed' };
        if (!localPhotosCommitted)
          cacheCommit = () =>
            this.listings.saveContent(
              claim.scope,
              actionUuid(payload.entryId),
              external,
              current.content,
              confirmedPhotoUrls,
            );
      }
    }
    let cachePending = false;
    if (resolution === 'succeeded' && cacheCommit) {
      try {
        await authorize();
        cachePending = (await cacheCommit()) === false;
      } catch {
        cachePending = true;
      }
    }
    if (cachePending && providerResult) providerResult.cache = 'pending';
    return {
      reconciledActionId: parent.actionId,
      verifiedAt: new Date().toISOString(),
      resolution,
      ...(cachePending ? { cache: 'pending' } : {}),
      ...(providerResult ? { providerResult } : {}),
    };
  }
}
