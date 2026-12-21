import type { VintedRegistrationDetails } from './vinted-browser-registration.ts';
import {
  isVintedRegistrationStep,
  isVintedRegistrationStepValue,
} from './vinted-browser-registration-steps.ts';
import type {
  ShippingLabelSale,
  SupabaseShippingLabelStore,
} from './supabase-shipping-label-store.ts';
import { parseVintedListingDeleteResult } from './vinted-browser-listing-delete.ts';
import {
  isBrowserDialogTarget,
  type MarketplaceBrowserDialog,
} from './marketplace-browser-dialog.ts';
import {
  accountActionRoutes,
  restrictVintedImportToConversation,
} from './marketplace-account-action-runner.ts';
import { validateAccountActionPayload } from './marketplace-account-action-payload.ts';
import {
  AccountActionRequestError,
  actionRecord,
  type SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';
import type { VintedListingPhotoSource } from './vinted-listing-photo-source.ts';

import type { VintedPublicationVersion } from './vinted-publication-age.ts';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { BrowserDragPoint, BrowserInfo } from './gologin-cloud-browser.ts';
import {
  writeVintedLoginDiagnostic,
  type VintedLoginAbortKind,
  type VintedLoginDiagnosticOutcome,
  type VintedLoginDiagnosticPhase,
  type VintedLoginDiagnosticSink,
} from './vinted-browser-login.ts';
import { parseVintedLoginDiagnostic } from './vinted-login-diagnostics.ts';
import type { VintedLoginTrace } from './vinted-login-trace.ts';
import {
  VintedImportReadError,
  type VintedAccountImport,
  type VintedImportStage,
  type VintedConversationVersion,
  type VintedConversationReadTarget,
} from './vinted-account-import.ts';
import {
  MarketplaceBrowserSessionBusyError,
  MarketplaceBrowserSessionEndedError,
  type BrowserSessionScope,
} from './marketplace-browser-session-broker.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
  type VintedAccountIdentity,
} from './vinted-browser-reader.ts';
import { GoLoginApiLimitError, GoLoginProfileLimitError } from './gologin-api-limit.ts';
import { VintedRelistingEntryLockedError, type VintedEditAccess } from './vinted-edit-access.ts';
import type { VintedListingEditFields } from './vinted-browser-listing-edit.ts';
import type { MarketplaceSyncRunner } from './marketplace-sync-runner.ts';
import type { SupabaseVintedListingCache } from './supabase-vinted-listing-cache.ts';
import type { SupabaseVintedProfileCache } from './supabase-vinted-profile-cache.ts';
import {
  parseVintedProfileChanges,
  parseVintedProfileDetails,
} from './vinted-profile-contracts.ts';
import type {
  VintedProfileChanges,
  VintedProfileDetails,
} from '../../../supabase/functions/_shared/marketplace-profile-contracts.d.ts';
import {
  CloudSetupPresenceRequiredError,
  type MarketplaceCloudSetup,
} from './marketplace-cloud-setup.ts';
import type { CloudSetupRequest } from './marketplace-cloud-setup-contracts.d.ts';
import {
  CloudNetworkUnavailableError,
  CloudSetupBlockedError,
  CloudSetupSubscriptionChangeError,
} from './supabase-marketplace-cloud-setup-store.ts';
import type { VintedListingCategoryAccess } from './vinted-listing-category-access.ts';
import {
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  parseVintedListingEditContent,
} from './vinted-listing-contracts.ts';
import {
  BrowserActionFailedError,
  unexpectedFailureDetail,
  VintedListingNotSavedError,
  VintedListingReadError,
} from './vinted-listing-read-error.ts';
import { vintedListingUpdateStoppedBeforeSaving } from './vinted-browser-listing-update.ts';
import type {
  VintedListingCategoryFields,
  VintedListingContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import {
  parseVintedListingPhotoArrangement,
  type VintedListingPhotoArrangement,
} from './vinted-browser-listing-photo-order.ts';

interface BrowserBroker {
  open(scope: BrowserSessionScope): Promise<string>;
  run<T>(
    scope: BrowserSessionScope,
    sessionId: string,
    operation: (browser: BrowserInfo, trace?: VintedLoginTrace) => Promise<T>,
  ): Promise<T>;
  close(scope: BrowserSessionScope, sessionId: string): Promise<void>;
  reconcile?(): Promise<void>;
  openAction?(scope: BrowserSessionScope): Promise<string>;
  finishAction?(scope: BrowserSessionScope, sessionId: string): Promise<void>;
}

interface BrowserUserVerifier {
  userId(accessToken: string): Promise<string>;
  isOperator?(accessToken: string): Promise<boolean>;
}

interface BrowserApiOptions {
  accountActions?: SupabaseMarketplaceAccountActionStore;
  wakeAccountActions?: () => Promise<void>;
  browserDialogs?: Pick<MarketplaceBrowserDialog, 'connectPresence' | 'requestOpen'>;
  broker: BrowserBroker;
  users: BrowserUserVerifier;
  profiles?: {
    prepare(scope: BrowserSessionScope): Promise<void>;
    remove?(scope: BrowserSessionScope, stopSessions: () => Promise<void>): Promise<void>;
  };
  accounts?: {
    confirm(
      scope: BrowserSessionScope,
      sessionId: string,
      identity: VintedAccountIdentity,
    ): Promise<void>;
  };
  imports?: {
    freshSellingTreeAccountId?(
      scope: BrowserSessionScope,
      sessionId: string,
    ): Promise<string | null>;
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
  };
  edits?: VintedEditAccess;
  listingReadAccess?: Pick<VintedEditAccess, 'entry'>;
  listingPhotos?: Pick<VintedListingPhotoSource, 'read'>;
  listingCategories?: Pick<VintedListingCategoryAccess, 'read' | 'authorize'>;
  conversationAccess?: VintedEditAccess;
  /** Nur bei freigegebenen Cloud-Schreibaktionen: Versandscheine anfordern und ablegen. */
  shippingLabels?: Pick<SupabaseShippingLabelStore, 'sale' | 'save'>;
  operations?: Pick<MarketplaceSyncRunner, 'start' | 'read'>;
  listingCache?: Pick<SupabaseVintedListingCache, 'save'> &
    Partial<
      Pick<
        SupabaseVintedListingCache,
        'saveContent' | 'saveTransferSource' | 'remove' | 'saveCategoryFields'
      >
    >;

  profileCache?: Pick<SupabaseVintedProfileCache, 'save'> &
    Partial<Pick<SupabaseVintedProfileCache, 'saveDetails'>>;
  readOnly?: boolean;
  listingPublishingEnabled?: boolean;
  customerCloudAccounts?: (accountId?: string) => Promise<Record<string, unknown>>;
  browserPoolMetrics?: () => Promise<Record<string, unknown>>;
  proxyAdmin?: (actor: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  cloudSetups?: Pick<
    MarketplaceCloudSetup,
    | 'availability'
    | 'begin'
    | 'resume'
    | 'read'
    | 'requestOpen'
    | 'connectPresence'
    | 'authorize'
    | 'assertPresent'
    | 'verificationRequired'
    | 'verify'
    | 'complete'
    | 'cancel'
  >;
  scheduledSync?: () => {
    enabled: boolean;
    authorizationVersion: number;
    allowedIntervals: number[];
  };
  /** Datensparsame Phasenmeldungen für reguläre Anmeldevorgänge; standardmäßig stderr. */
  onLoginDiagnostic?: VintedLoginDiagnosticSink;
}

interface ActiveLoginAttempt {
  attemptId: string;
  startedAt: number;
  lastElapsedMs: number;
  submissionAttempts: number;
  submissionStarted: boolean;
  lastIdentifyOutcome?: VintedLoginDiagnosticOutcome;
}

const pathPrefix = '/marketplace-browser/sessions';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const frameLimit = 512 * 1024;
const bodyLimit = 16 * 1024;
const responseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

class CloudSetupActionUnconfirmedError extends Error {}

class RequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('Ungültige Browseranfrage');
    this.status = status;
  }
}

class ImportError extends RequestError {
  readonly stage: VintedImportStage | 'unknown';

  constructor(stage: VintedImportStage | 'unknown') {
    super(502);
    this.stage = stage;
  }
}

function json(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, {
    ...responseHeaders,
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(body));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readBody(
  request: IncomingMessage,
  limit = bodyLimit,
): Promise<Record<string, unknown>> {
  const declaredSize = Number(request.headers['content-length']);
  if (Number.isFinite(declaredSize) && declaredSize > limit) throw new RequestError(413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new RequestError(413);
    chunks.push(buffer);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (isRecord(value)) return value;
  } catch {
    // Öffentliche Antworten enthalten weder Nutzereingaben noch Parserdetails.
  }
  throw new RequestError(400);
}

function scopeOf(
  body: Record<string, unknown>,
  userId: string,
  token: string,
): BrowserSessionScope {
  if (
    typeof body['workspaceId'] !== 'string' ||
    !uuidPattern.test(body['workspaceId']) ||
    typeof body['connectionId'] !== 'string' ||
    !uuidPattern.test(body['connectionId'])
  )
    throw new RequestError(400);
  return {
    workspaceId: body['workspaceId'],
    connectionId: body['connectionId'],
    userId,
    userAccessToken: token,
  };
}

function inputOf(
  body: Record<string, unknown>,
):
  | { kind: 'click'; x: number; y: number }
  | { kind: 'drag'; points: BrowserDragPoint[] }
  | { kind: 'type'; value: string }
  | { kind: 'press'; key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' } {
  const input = body['input'];
  if (!isRecord(input)) throw new RequestError(400);
  if (input['kind'] === 'drag') {
    const suppliedPoints = input['points'];
    if (!Array.isArray(suppliedPoints) || suppliedPoints.length < 2 || suppliedPoints.length > 128)
      throw new RequestError(400);
    const points: BrowserDragPoint[] = [];
    let previousElapsedMs = -1;
    for (const point of suppliedPoints) {
      if (
        !isRecord(point) ||
        typeof point['x'] !== 'number' ||
        typeof point['y'] !== 'number' ||
        !Number.isFinite(point['x']) ||
        !Number.isFinite(point['y']) ||
        point['x'] < 0 ||
        point['x'] >= 1 ||
        point['y'] < 0 ||
        point['y'] >= 1 ||
        typeof point['elapsedMs'] !== 'number' ||
        !Number.isInteger(point['elapsedMs']) ||
        point['elapsedMs'] < 0 ||
        point['elapsedMs'] > 15_000 ||
        (points.length === 0 && point['elapsedMs'] !== 0) ||
        point['elapsedMs'] <= previousElapsedMs
      )
        throw new RequestError(400);
      points.push({ x: point['x'], y: point['y'], elapsedMs: point['elapsedMs'] });
      previousElapsedMs = point['elapsedMs'];
    }
    return { kind: 'drag', points };
  }
  if (
    input['kind'] === 'click' &&
    typeof input['x'] === 'number' &&
    typeof input['y'] === 'number' &&
    Number.isFinite(input['x']) &&
    Number.isFinite(input['y']) &&
    input['x'] >= 0 &&
    input['x'] < 1 &&
    input['y'] >= 0 &&
    input['y'] < 1
  )
    return { kind: 'click', x: input['x'], y: input['y'] };
  if (
    input['kind'] === 'type' &&
    typeof input['value'] === 'string' &&
    input['value'].length > 0 &&
    input['value'].length <= 256
  )
    return { kind: 'type', value: input['value'] };
  if (
    input['kind'] === 'press' &&
    (input['key'] === 'Enter' ||
      input['key'] === 'Tab' ||
      input['key'] === 'Escape' ||
      input['key'] === 'Backspace')
  )
    return { kind: 'press', key: input['key'] };
  throw new RequestError(400);
}

/**
 * Einordnung eines unerwartet gescheiterten Inseratabrufs für das Protokoll: fester Abschnitt der
 * Route, Name der Fehlerklasse und höchstens eine eigene Meldung aus gewöhnlichen Wörtern.
 */
export function listingFailureContext(
  error: unknown,
  phase: string | undefined,
): { phase?: string; kind?: string; sessionEnd?: string; detail?: string } {
  if (error instanceof VintedListingReadError || error instanceof RequestError)
    return phase ? { phase } : {};
  const kind = error instanceof Error ? error.constructor.name : '';
  return {
    ...(phase ? { phase } : {}),
    ...(/^[A-Za-z]{1,60}$/.test(kind) ? { kind } : {}),
    ...(error instanceof MarketplaceBrowserSessionEndedError ? { sessionEnd: error.reason } : {}),
    detail:
      error instanceof BrowserActionFailedError ? error.detail : unexpectedFailureDetail(error),
  };
}

export class MarketplaceBrowserHttpApi {
  private readonly broker: BrowserBroker;
  private readonly users: BrowserUserVerifier;
  private readonly profiles?: BrowserApiOptions['profiles'];
  private readonly accounts?: BrowserApiOptions['accounts'];
  private readonly imports?: BrowserApiOptions['imports'];
  private readonly edits?: VintedEditAccess;
  private readonly listingReadAccess?: Pick<VintedEditAccess, 'entry'>;
  private readonly listingCategories?: BrowserApiOptions['listingCategories'];
  private readonly conversationAccess?: VintedEditAccess;
  private readonly shippingLabels?: BrowserApiOptions['shippingLabels'];
  private readonly operations?: BrowserApiOptions['operations'];
  private readonly listingCache?: BrowserApiOptions['listingCache'];
  private readonly listingPhotos?: BrowserApiOptions['listingPhotos'];
  private readonly profileCache?: BrowserApiOptions['profileCache'];
  private readonly readOnly: boolean;
  private readonly listingPublishingEnabled?: boolean;
  private readonly cloudSetups?: BrowserApiOptions['cloudSetups'];
  private readonly customerCloudAccounts?: BrowserApiOptions['customerCloudAccounts'];
  private readonly browserPoolMetrics?: BrowserApiOptions['browserPoolMetrics'];
  private readonly proxyAdmin?: BrowserApiOptions['proxyAdmin'];
  private readonly scheduledSync?: BrowserApiOptions['scheduledSync'];
  private readonly onLoginDiagnostic?: VintedLoginDiagnosticSink;
  private readonly inFlight = new Set<string>();
  private readonly loginAttempts = new Map<string, ActiveLoginAttempt>();
  private readonly accountActions?: SupabaseMarketplaceAccountActionStore;
  private readonly wakeAccountActions?: BrowserApiOptions['wakeAccountActions'];
  private readonly browserDialogs?: BrowserApiOptions['browserDialogs'];
  /** Fester Abschnitt, in dem eine Inseratroute scheiterte; nur für das Protokoll. */
  private readonly listingFailurePhases = new WeakMap<object, string>();

  constructor(options: BrowserApiOptions) {
    this.accountActions = options.accountActions;
    this.wakeAccountActions = options.wakeAccountActions;
    this.browserDialogs = options.browserDialogs;
    this.broker = options.broker;
    this.users = options.users;
    this.profiles = options.profiles;
    this.accounts = options.accounts;
    this.imports = options.imports;
    this.edits = options.edits;
    this.listingReadAccess = options.listingReadAccess;
    this.listingCategories = options.listingCategories;
    this.conversationAccess = options.conversationAccess;
    this.shippingLabels = options.shippingLabels;
    this.operations = options.operations;
    this.listingCache = options.listingCache;
    this.listingPhotos = options.listingPhotos;
    this.profileCache = options.profileCache;
    this.scheduledSync = options.scheduledSync;
    this.onLoginDiagnostic = options.onLoginDiagnostic;
    this.readOnly = options.readOnly ?? false;
    this.listingPublishingEnabled = options.listingPublishingEnabled;
    this.cloudSetups = options.cloudSetups;
    this.customerCloudAccounts = options.customerCloudAccounts;
    this.browserPoolMetrics = options.browserPoolMetrics;
    this.proxyAdmin = options.proxyAdmin;
  }

  createServer(): Server {
    const server = createServer({ maxHeaderSize: 8192 }, (request, response) => {
      void this.handle(request, response);
    });
    server.requestTimeout = 15_000;
    server.headersTimeout = 10_000;
    return server;
  }

  private assertSetupPresence(scope: BrowserSessionScope, sessionId: string): void {
    if (!scope.cloudSetup) return;
    if (!this.cloudSetups) throw new CloudSetupPresenceRequiredError();
    this.cloudSetups.assertPresent(scope, scope.cloudSetup.setupId, sessionId);
  }

  private async runBrowserWithPresence<T>(
    scope: BrowserSessionScope,
    sessionId: string,
    operation: (browser: BrowserInfo, trace?: VintedLoginTrace) => Promise<T>,
  ): Promise<T> {
    this.assertSetupPresence(scope, sessionId);
    const disconnected = Symbol('setup_presence_disconnected');
    let operationStarted = false;
    const result = await this.broker.run(scope, sessionId, async (browser, trace) => {
      try {
        this.assertSetupPresence(scope, sessionId);
        operationStarted = true;
        const value = await operation(browser, trace);
        return { value };
      } catch (failure) {
        // Der Browser bleibt während der SMS-Pause bestehen; es läuft keine weitere Eingabe.
        if (failure instanceof CloudSetupPresenceRequiredError) return disconnected;
        throw failure;
      }
    });
    if (result === disconnected) {
      if (operationStarted) throw new CloudSetupActionUnconfirmedError();
      throw new CloudSetupPresenceRequiredError();
    }
    return result.value;
  }

  private async authorizeBrowserInput(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<void> {
    await this.runBrowserWithPresence(scope, sessionId, async () => undefined);
    this.assertSetupPresence(scope, sessionId);
  }

  private async markVerificationRequired(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<void> {
    if (!scope.cloudSetup) return;
    try {
      await this.cloudSetups!.verificationRequired(scope, scope.cloudSetup.setupId, sessionId);
    } catch (failure) {
      if (failure instanceof CloudSetupPresenceRequiredError)
        throw new CloudSetupActionUnconfirmedError(undefined, { cause: failure });
      throw failure;
    }
  }

  private emitLoginDiagnostic(
    attempt: ActiveLoginAttempt,
    phase: VintedLoginDiagnosticPhase,
    outcome: VintedLoginDiagnosticOutcome,
    options: {
      elapsedMs?: number;
      responseConfirmed: boolean;
      challengeDetected: boolean;
      abortKind: VintedLoginAbortKind;
    },
  ): void {
    attempt.lastElapsedMs = Math.max(
      attempt.lastElapsedMs,
      Math.round(performance.now() - attempt.startedAt),
      options.elapsedMs ?? 0,
    );
    writeVintedLoginDiagnostic(
      {
        event: 'marketplace_login_diagnostic',
        attemptId: attempt.attemptId,
        elapsedMs: attempt.lastElapsedMs,
        phase,
        submissionAttempts: attempt.submissionAttempts,
        submissionStarted: attempt.submissionStarted,
        responseConfirmed: options.responseConfirmed,
        challengeDetected: options.challengeDetected,
        outcome,
        abortKind: options.abortKind,
      },
      this.onLoginDiagnostic,
    );
  }

  /**
   * Der Sitzungsbroker ersetzt jeden Fehler einer Aktion. Die Einordnung des ursprünglichen
   * Fehlers wird deshalb sofort protokolliert: Herkunft, Fehlerart und höchstens eine feste
   * eigene Meldung ohne Ziffern oder Sonderzeichen.
   */
  /** Gelesene Auswahlwerte sind ein Nebenprodukt; ein Speicherfehler bricht den Abruf nicht ab. */
  private async rememberCategoryFields(
    scope: BrowserSessionScope,
    externalAccountId: string,
    fields: VintedListingCategoryFields,
  ): Promise<void> {
    if (!this.listingCache?.saveCategoryFields || !fields.fields.length) return;
    try {
      await this.listingCache.saveCategoryFields(scope, externalAccountId, fields);
    } catch {
      process.stderr.write('Vinted-Auswahlwerte konnten nicht gespeichert werden!\n');
    }
  }

  private logListingReadDetail(
    route: 'content/read' | 'edit/read' | 'content/save' | 'price/save',
    error: unknown,
  ): void {
    try {
      process.stderr.write(
        `${JSON.stringify({
          event: 'marketplace_listing_read_detail',
          route,
          origin: error instanceof BrowserActionFailedError ? 'browser' : 'worker',
          detail:
            error instanceof BrowserActionFailedError
              ? error.detail
              : unexpectedFailureDetail(error),
        })}\n`,
      );
    } catch {
      // Eine defekte Logausgabe verändert keine Antwort.
    }
  }

  /**
   * Aufräumen nach einem Abbruch. Scheitert eine Aktion, beendet der Sitzungsbroker die Sitzung
   * selbst; ein weiteres Schließen wird dann abgelehnt. Diese Ablehnung darf die eigentliche
   * Ursache nicht ersetzen, sonst gehen Schritt und Fehlerart der Aktion verloren.
   */
  private async closeAfterFailure(scope: BrowserSessionScope, sessionId: string): Promise<void> {
    try {
      await this.broker.close(scope, sessionId);
    } catch {
      // Der Broker hat die Sitzung bereits beendet oder bereinigt sie selbst weiter.
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      let path = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (request.method === 'GET' && path === '/marketplace-browser/healthz') {
        json(response, 200, {
          ok: true,
          readOnly: this.readOnly,
          apiVersion: 2,
          accountActionsEnabled: !!this.accountActions,
          dragSupported: !this.readOnly,
          ...(this.listingPublishingEnabled !== undefined
            ? { listingPublishingEnabled: !this.readOnly && this.listingPublishingEnabled === true }
            : {}),
          ...(this.scheduledSync ? { scheduledSync: this.scheduledSync() } : {}),
        });
        return;
      }
      if (request.method !== 'POST') throw new RequestError(404);
      const token = request.headers.authorization?.match(/^Bearer ([^\s]{1,4096})$/)?.[1];
      if (!token) throw new RequestError(401);
      let userId: string;
      try {
        userId = await this.users.userId(token);
      } catch {
        throw new RequestError(401);
      }
      if (!uuidPattern.test(userId)) throw new RequestError(401);
      const body = await readBody(
        request,
        path === '/marketplace-browser/listings/edit/intent'
          ? 1024 * 1024 + 4096
          : path === '/marketplace-browser/profile/details/save'
            ? 384 * 1024
            : bodyLimit,
      );
      if (path === '/marketplace-browser/admin/proxy-ips') {
        if (!(await this.users.isOperator?.(token))) throw new RequestError(403);
        if (!this.proxyAdmin || this.readOnly) throw new RequestError(503);
        try {
          json(response, 200, await this.proxyAdmin(userId, body));
        } catch {
          throw new RequestError(503);
        }
        return;
      }
      if (path === '/marketplace-browser/admin/browser-pool') {
        if (!(await this.users.isOperator?.(token))) throw new RequestError(403);
        if (Object.keys(body).length > 0) throw new RequestError(400);
        if (!this.browserPoolMetrics) throw new RequestError(503);
        try {
          json(response, 200, await this.browserPoolMetrics());
        } catch {
          throw new RequestError(503);
        }
        return;
      }
      if (path === '/marketplace-browser/admin/cloud-accounts') {
        if (!(await this.users.isOperator?.(token))) throw new RequestError(403);
        const accountId = body['accountId'];
        if (
          Object.keys(body).some((key) => key !== 'accountId') ||
          (accountId !== undefined &&
            (typeof accountId !== 'string' || !uuidPattern.test(accountId)))
        )
          throw new RequestError(400);
        if (!this.customerCloudAccounts) throw new RequestError(503);
        try {
          json(response, 200, await this.customerCloudAccounts(accountId));
        } catch {
          throw new RequestError(503);
        }
        return;
      }
      if (
        path === '/marketplace-browser/cloud-setups/availability' ||
        path === '/marketplace-browser/cloud-setups/begin' ||
        path === '/marketplace-browser/cloud-setups/resume'
      ) {
        if (!this.cloudSetups || this.readOnly) throw new RequestError(503);
        const workspaceId = body['workspaceId'];
        if (typeof workspaceId !== 'string' || !uuidPattern.test(workspaceId))
          throw new RequestError(400);
        if (path.endsWith('/availability')) {
          if (Object.keys(body).length !== 1) throw new RequestError(400);
          json(response, 200, {
            canSetup: await this.cloudSetups.availability(workspaceId, token),
          });
          return;
        }
        const requestId = body['requestId'];
        const connectionId = body['connectionId'];
        const displayName = body['displayName'];
        if (
          typeof requestId !== 'string' ||
          !uuidPattern.test(requestId) ||
          Object.keys(body).length !== 3 ||
          (connectionId !== undefined
            ? typeof connectionId !== 'string' ||
              !uuidPattern.test(connectionId) ||
              displayName !== undefined
            : typeof displayName !== 'string' || !displayName.trim() || displayName.length > 120)
        )
          throw new RequestError(400);
        const setupRequest: CloudSetupRequest =
          typeof connectionId === 'string'
            ? { workspaceId, connectionId, requestId }
            : { workspaceId, displayName: displayName as string, requestId };
        const resume = path.endsWith('/resume');
        if (resume && !('connectionId' in setupRequest)) throw new RequestError(400);
        try {
          const result =
            resume && 'connectionId' in setupRequest
              ? await this.cloudSetups.resume(setupRequest, token)
              : await this.cloudSetups.begin(setupRequest, userId, token);
          json(response, 200, { ...result });
        } catch (failure) {
          if (failure instanceof CloudSetupBlockedError)
            json(response, 409, {
              code: 'cloud_switch_blocked',
              error:
                'Für dieses Konto läuft noch eine Aktion. Warte kurz oder beende sie und versuche den Wechsel erneut.',
            });
          else if (failure instanceof CloudSetupSubscriptionChangeError)
            json(response, 409, {
              code: 'subscription_change_blocks_setup',
              error:
                'Der geplante Paketwechsel erlaubt keine weiteren Cloud-Konten. Hebe den Wechsel in den Aboeinstellungen auf.',
            });
          else
            json(response, 503, {
              code: 'cloud_ip_check_failed',
              error:
                'Die Cloud-IP-Verfügbarkeit konnte nicht geprüft werden. Bitte versuche es erneut.',
            });
        }
        return;
      }
      let scope = scopeOf(body, userId, token);
      if (this.accountActions && (path === pathPrefix || path === pathPrefix + '/presence')) {
        if (this.readOnly) throw new RequestError(403);
        if (!this.browserDialogs) throw new RequestError(503);
        if (typeof body.dialogId !== 'string' || !uuidPattern.test(body.dialogId))
          throw new RequestError(400);
        if (path.endsWith('/presence')) {
          await this.browserDialogs.connectPresence(scope, body.dialogId, response);
          return;
        }
        if (body.requestId !== body.dialogId) throw new RequestError(400);
        const target = isBrowserDialogTarget(body.target) ? body.target : undefined;
        if (body.target !== undefined && !target) throw new RequestError(400);
        json(
          response,
          202,
          actionRecord(
            await (target
              ? this.browserDialogs.requestOpen(scope, body.dialogId, target)
              : this.browserDialogs.requestOpen(scope, body.dialogId)),
          ),
        );
        return;
      }
      if (this.accountActions && path === '/marketplace-browser/connections/sync') {
        if (this.readOnly) throw new RequestError(403);
        if (!this.operations) throw new RequestError(503);
        json(response, 202, { id: await this.operations.start(scope) });
        return;
      }
      if (this.accountActions && path.startsWith('/marketplace-browser/actions/')) {
        const action = path.slice('/marketplace-browser/actions/'.length);
        const parameters: Record<string, unknown> = {
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
        };
        let rpc: string;
        if (action === 'find') {
          if (typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId))
            throw new RequestError(400);
          parameters.p_request_id = body.requestId;
          rpc = 'marketplace_account_action_find';
        } else if (action === 'status' || action === 'cancel' || action === 'reconcile') {
          if (typeof body.actionId !== 'string' || !uuidPattern.test(body.actionId))
            throw new RequestError(400);
          parameters.p_action_id = body.actionId;
          rpc =
            action === 'status'
              ? 'marketplace_account_action_read'
              : action === 'cancel'
                ? 'marketplace_account_action_cancel'
                : 'marketplace_account_action_reconcile';
          if (action === 'reconcile') {
            if (typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId))
              throw new RequestError(400);
            parameters.p_request_id = body.requestId;
          }
        } else throw new RequestError(404);
        json(response, 200, actionRecord(await this.accountActions.rpc(rpc, parameters, token)));
        return;
      }
      const actionKind = accountActionRoutes[path];
      if (this.accountActions && actionKind) {
        if (this.readOnly) throw new RequestError(403);
        if (typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId))
          throw new RequestError(400);
        const input = Object.fromEntries(
          Object.entries(body).filter(
            ([key]) => !['workspaceId', 'connectionId', 'requestId'].includes(key),
          ),
        );
        let payload: Record<string, unknown>;
        try {
          payload = validateAccountActionPayload(actionKind, input);
        } catch {
          throw new RequestError(400);
        }
        const accepted = actionRecord(
          await this.accountActions.enqueue(scope, body.requestId, actionKind, payload),
        );
        json(response, 202, accepted);
        void Promise.resolve()
          .then(this.wakeAccountActions)
          .catch(() => undefined);
        return;
      }
      let accounts = this.accounts;
      const setupMatch = path.match(
        /^\/marketplace-browser\/cloud-setups\/([0-9a-f-]{36})\/(presence|read|open|complete|cancel|frame|input|login|register|registration-step|verify|identify)$/i,
      );
      if (setupMatch) {
        const setupId = setupMatch[1];
        const action = setupMatch[2];
        if (!setupId || !uuidPattern.test(setupId) || !this.cloudSetups || this.readOnly)
          throw new RequestError(404);
        if (action === 'presence') {
          if (typeof body.dialogId !== 'string' || !uuidPattern.test(body.dialogId))
            throw new RequestError(400);
          await this.cloudSetups.connectPresence(scope, setupId, body.dialogId, response);
          return;
        }
        if (action === 'read' || action === 'complete' || action === 'cancel') {
          json(response, 200, { ...(await this.cloudSetups[action](scope, setupId)) });
          return;
        }
        if (action === 'open') {
          if (typeof body.dialogId !== 'string' || !uuidPattern.test(body.dialogId))
            throw new RequestError(400);
          json(response, 202, {
            ...(await this.cloudSetups.requestOpen(scope, setupId, body.dialogId)),
          });
          return;
        }
        scope = await this.cloudSetups.authorize(scope, setupId);
        const setup = await this.cloudSetups.read(scope, setupId);
        if (!setup.sessionId) throw new RequestError(410);
        if (action === 'input' && setup.state !== 'login') throw new RequestError(403);
        const cloudSetups = this.cloudSetups;
        accounts = {
          confirm: (accountScope, _sessionId, identity) =>
            cloudSetups.verify(accountScope, setupId, identity),
        };
        path = `${pathPrefix}/${setup.sessionId}/${action}`;
      }
      if (path === '/marketplace-browser/connections/sync/start') {
        if (this.readOnly) throw new RequestError(403);
        if (!this.operations) throw new RequestError(503);
        const id = await this.operations.start(scope);
        json(response, 202, { id });
        return;
      }
      if (path === '/marketplace-browser/connections/sync/status') {
        if (!this.operations) throw new RequestError(503);
        const id = body['operationId'];
        if (typeof id !== 'string' || !uuidPattern.test(id)) throw new RequestError(400);
        const operation = await this.operations.read(scope, id);
        if (!operation) throw new RequestError(404);
        json(response, 200, { ...operation });
        return;
      }
      if (
        [
          '/marketplace-browser/profile/details/read',
          '/marketplace-browser/profile/details/save',
          '/marketplace-browser/profile/cities/read',
        ].includes(path)
      ) {
        if (this.readOnly) throw new RequestError(403);
        if (!this.edits) throw new RequestError(503);
        const saving = path.endsWith('/save'),
          searching = path.includes('/cities/');
        const allowed = [
          'workspaceId',
          'connectionId',
          ...(saving ? ['changes', 'expected'] : searching ? ['query'] : []),
        ];
        if (Object.keys(body).some((key) => !allowed.includes(key))) throw new RequestError(400);
        let changes: VintedProfileChanges | undefined, expected: VintedProfileDetails | undefined;
        try {
          if (saving) {
            changes = parseVintedProfileChanges(body.changes);
            expected = parseVintedProfileDetails(body.expected);
          }
          if (
            searching &&
            (typeof body.query !== 'string' ||
              body.query.trim().length < 2 ||
              body.query.length > 80)
          )
            throw new Error('Stadtsuche');
        } catch {
          throw new RequestError(400);
        }
        const key = `${scope.workspaceId}:${scope.connectionId}:edit`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          const edits = this.edits;
          const entry = await edits.entry(scope, 'profile');
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          const authorize = async () => {
            const current = await edits.entry(scope, 'profile');
            if (current.accountId !== entry.accountId) throw new Error('Kontozuordnung geändert');
            await this.broker.run(scope, currentSessionId, async () => undefined);
          };
          const result = await this.broker.run(scope, currentSessionId, async (browser) => {
            if (changes && expected) {
              if (!browser.updateProfileDetails) throw new RequestError(503);
              return browser.updateProfileDetails(entry.accountId, changes, expected, authorize);
            }
            if (searching && typeof body.query === 'string') {
              if (!browser.searchProfileCities) throw new RequestError(503);
              return { cities: await browser.searchProfileCities(entry.accountId, body.query) };
            }
            if (!browser.readProfileDetails) throw new RequestError(503);
            return { profile: await browser.readProfileDetails(entry.accountId) };
          });
          let cachePending = false;
          if ('status' in result && result.status === 'confirmed') {
            cachePending = true;
            try {
              await authorize();
              if (this.profileCache?.saveDetails)
                cachePending = !(await this.profileCache.saveDetails(
                  scope,
                  entry.accountId,
                  result.profile,
                ));
            } catch {
              cachePending = true;
            }
          }
          let cleanupPending = false;
          try {
            await (this.broker.finishAction?.(scope, currentSessionId) ??
              this.broker.close(scope, currentSessionId));
          } catch {
            cleanupPending = true;
          }
          sessionId = undefined;
          json(response, 200, {
            ...result,
            ...(cachePending ? { cache: 'pending' } : {}),
            ...(cleanupPending ? { cleanup: 'pending' } : {}),
          });
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (
        path === '/marketplace-browser/profile/edit/read' ||
        path === '/marketplace-browser/profile/edit/save'
      ) {
        if (this.readOnly) throw new RequestError(403);
        if (!this.edits) throw new RequestError(503);
        const about = body['about'];
        const expectedAbout = body['expectedAbout'];
        const saving = path === '/marketplace-browser/profile/edit/save';
        if (!saving && about !== undefined) throw new RequestError(400);
        if (saving && (typeof about !== 'string' || about.length > 2000))
          throw new RequestError(400);
        if (
          expectedAbout !== undefined &&
          (!saving || typeof expectedAbout !== 'string' || expectedAbout.length > 2000)
        )
          throw new RequestError(400);
        const key = `${scope.workspaceId}:${scope.connectionId}:edit`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          const entry = await this.edits.entry(scope, 'profile');
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          const result = await this.broker.run(scope, currentSessionId, async (browser) => {
            if (saving && typeof about === 'string') {
              if (!browser.updateProfileAbout) throw new RequestError(503);
              return {
                status: await browser.updateProfileAbout(
                  entry.accountId,
                  about,
                  async () => {
                    const current = await this.edits!.entry(scope, 'profile');
                    if (current.accountId !== entry.accountId)
                      throw new Error('Kontozuordnung geändert');
                    await this.broker.run(scope, currentSessionId, async () => undefined);
                  },
                  typeof expectedAbout === 'string' ? expectedAbout : undefined,
                ),
              };
            }
            if (!browser.readProfileAbout) throw new RequestError(503);
            return { about: await browser.readProfileAbout(entry.accountId) };
          });
          if (saving) {
            let cachePending = false;
            if (
              'status' in result &&
              result.status === 'confirmed' &&
              typeof about === 'string' &&
              this.profileCache
            ) {
              try {
                const current = await this.edits.entry(scope, 'profile');
                if (current.accountId !== entry.accountId)
                  throw new Error('Kontozuordnung geändert');
                await this.broker.run(scope, currentSessionId, async () => undefined);
                cachePending = !(await this.profileCache.save(scope, entry.accountId, about));
              } catch {
                cachePending = true;
              }
            }
            let cleanup: 'complete' | 'pending' = 'complete';
            try {
              await (this.broker.finishAction?.(scope, currentSessionId) ??
                this.broker.close(scope, currentSessionId));
            } catch {
              cleanup = 'pending';
            }
            sessionId = undefined;
            json(response, 200, {
              ...result,
              ...(cleanup === 'pending' ? { cleanup } : {}),
              ...(cachePending ? { cache: 'pending' } : {}),
            });
          } else {
            await (this.broker.finishAction?.(scope, currentSessionId) ??
              this.broker.close(scope, currentSessionId));
            sessionId = undefined;
            json(response, 200, result);
          }
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (path === '/marketplace-browser/listings/category/read') {
        if (this.readOnly) throw new RequestError(403);
        const source = this.listingCategories;
        if (!source) throw new RequestError(503);
        const categoryId = body['categoryId'];
        const categoryLabel = body['categoryLabel'];
        if (
          (categoryLabel !== undefined &&
            (typeof categoryLabel !== 'string' ||
              !categoryLabel.trim() ||
              categoryLabel.length > 2000 ||
              [...categoryLabel].some(
                (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
              ))) ||
          Object.keys(body).some(
            (key) => !['workspaceId', 'connectionId', 'categoryId', 'categoryLabel'].includes(key),
          ) ||
          typeof categoryId !== 'number' ||
          !Number.isSafeInteger(categoryId) ||
          categoryId < 1 ||
          categoryId > 2147483647
        )
          throw new RequestError(400);
        const key = `${scope.workspaceId}:${scope.connectionId}:listing_category`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          const checkBrowser = () =>
            this.broker.run(scope, currentSessionId, async () => undefined);
          const target = await source.read(scope, categoryId, checkBrowser);
          const authorize = async () => {
            await source.authorize(scope, target.accountId);
            await checkBrowser();
          };
          let readFailure: VintedListingReadError | undefined;
          const fields = await this.broker
            .run(scope, currentSessionId, async (browser) => {
              if (!browser.readListingCategory) throw new RequestError(503);
              try {
                return parseVintedListingCategoryFields(
                  await browser.readListingCategory(
                    target.accountId,
                    categoryId,
                    target.categoryPath,
                    authorize,
                    typeof categoryLabel === 'string' ? categoryLabel : undefined,
                  ),
                  categoryId,
                );
              } catch (error) {
                if (error instanceof VintedListingReadError) readFailure = error;
                throw error;
              }
            })
            .catch((error: unknown) => {
              throw readFailure ?? error;
            });
          await authorize();
          await this.rememberCategoryFields(scope, target.accountId, fields);
          await (this.broker.finishAction?.(scope, currentSessionId) ??
            this.broker.close(scope, currentSessionId));
          sessionId = undefined;
          json(response, 200, { fields });
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (path === '/marketplace-browser/listings/photo/read') {
        if (!this.listingPhotos) throw new RequestError(503);
        const entryId = body['entryId'],
          photoUrl = body['photoUrl'],
          saleItemId = body['saleItemId'],
          sourceActionId = body['sourceActionId'];
        if (
          Object.keys(body).length !==
            (saleItemId === undefined ? 4 : sourceActionId === undefined ? 5 : 6) ||
          Object.keys(body).some(
            (key) =>
              ![
                'workspaceId',
                'connectionId',
                'entryId',
                'photoUrl',
                'saleItemId',
                'sourceActionId',
              ].includes(key),
          ) ||
          (sourceActionId !== undefined &&
            (typeof sourceActionId !== 'string' ||
              !uuidPattern.test(sourceActionId) ||
              saleItemId === undefined)) ||
          typeof entryId !== 'string' ||
          !uuidPattern.test(entryId) ||
          typeof photoUrl !== 'string' ||
          photoUrl.length > 4096 ||
          (saleItemId !== undefined &&
            (typeof saleItemId !== 'string' || !/^[1-9][0-9]{0,31}$/.test(saleItemId)))
        )
          throw new RequestError(400);
        const photo = await this.listingPhotos.read(
          scope,
          entryId,
          photoUrl,
          saleItemId,
          sourceActionId,
        );
        response.writeHead(200, {
          ...responseHeaders,
          'Content-Type': photo.mimeType,
          'Content-Length': String(photo.bytes.byteLength),
        });
        response.end(photo.bytes);
        return;
      }
      if (path === '/marketplace-browser/listings/content/read') {
        if (this.readOnly) throw new RequestError(403);
        const edits = this.listingReadAccess ?? this.edits;
        if (!edits) throw new RequestError(503);
        const entryId = body['entryId'];
        // Konto und Inserat bestimmt ausschließlich der eigene Kontoeintrag, nie die Anfrage.
        if (
          Object.keys(body).length !== 3 ||
          Object.keys(body).some(
            (key) => !['workspaceId', 'connectionId', 'entryId'].includes(key),
          ) ||
          typeof entryId !== 'string' ||
          !uuidPattern.test(entryId)
        )
          throw new RequestError(400);
        const key = `${scope.workspaceId}:${scope.connectionId}:listing_content`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        let phase: 'open' | 'entry' | 'read' | 'confirm' | 'close' = 'open';
        try {
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          phase = 'entry';
          const entry = await edits.entry(scope, 'publication', entryId);
          const authorize = async () => {
            const current = await edits.entry(scope, 'publication', entryId);
            if (current.accountId !== entry.accountId || current.externalId !== entry.externalId)
              throw new Error('Kontozuordnung geändert');
            await this.broker.run(scope, currentSessionId, async () => undefined);
          };
          // Der Sitzungsbroker ersetzt jeden Fehler durch „Sitzung unterbrochen“. Der feste
          // Schritt des Lesers wird deshalb vorher festgehalten und danach wieder gemeldet.
          let readFailure: VintedListingReadError | undefined;
          phase = 'read';
          const listing = await this.broker
            .run(scope, currentSessionId, async (browser) => {
              if (!browser.readListingContent) throw new RequestError(503);
              try {
                const read = await browser.readListingContent(
                  entry.accountId,
                  entry.externalId,
                  authorize,
                );
                try {
                  return parseVintedListingCurrentContent(read, entry.accountId, entry.externalId);
                } catch {
                  throw new VintedListingReadError('result');
                }
              } catch (error) {
                if (error instanceof VintedListingReadError) readFailure = error;
                else this.logListingReadDetail('content/read', error);
                throw error;
              }
            })
            .catch((error: unknown) => {
              throw readFailure ?? error;
            });
          phase = 'confirm';
          await authorize();
          await this.listingCache?.saveTransferSource?.(scope, entryId, listing);
          await this.rememberCategoryFields(scope, listing.externalAccountId, listing.schema);
          await authorize();
          phase = 'close';
          await (this.broker.finishAction?.(scope, currentSessionId) ??
            this.broker.close(scope, currentSessionId));
          sessionId = undefined;
          json(response, 200, { listing });
        } catch (error) {
          if (error && typeof error === 'object') this.listingFailurePhases.set(error, phase);
          throw error;
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }

        return;
      }

      if (path === '/marketplace-browser/listings/delete') {
        if (this.readOnly) throw new RequestError(403);
        const edits = this.edits;
        if (!edits || !this.listingCache?.remove) throw new RequestError(503);
        const entryId = body['entryId'];
        if (
          Object.keys(body).length !== 3 ||
          Object.keys(body).some(
            (key) => !['workspaceId', 'connectionId', 'entryId'].includes(key),
          ) ||
          typeof entryId !== 'string' ||
          !uuidPattern.test(entryId)
        )
          throw new RequestError(400);
        const key = `${scope.workspaceId}:${scope.connectionId}:edit`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          const entry = await edits.entry(scope, 'publication', entryId, 'write');
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          let relistingLockFailure: VintedRelistingEntryLockedError | undefined;
          const authorize = async () => {
            const current = await edits
              .entry(scope, 'publication', entryId, 'write')
              .catch((error: unknown) => {
                if (error instanceof VintedRelistingEntryLockedError) relistingLockFailure = error;
                throw error;
              });
            if (current.accountId !== entry.accountId || current.externalId !== entry.externalId)
              throw new Error('Kontozuordnung geändert');
            await this.broker.run(scope, currentSessionId, async () => undefined);
          };
          const result = await this.broker
            .run(scope, currentSessionId, async (browser) => {
              if (!browser.deleteListing) throw new RequestError(503);
              return parseVintedListingDeleteResult(
                await browser.deleteListing(entry.accountId, entry.externalId, authorize),
              );
            })
            .catch((error: unknown) => {
              throw relistingLockFailure ?? error;
            });
          let cachePending = false;
          if (result.status === 'confirmed') {
            try {
              await authorize();
              await this.listingCache.remove(scope, entryId, entry.externalId);
            } catch {
              cachePending = true;
            }
          }
          let cleanup: 'complete' | 'pending' = 'complete';
          try {
            await (this.broker.finishAction?.(scope, currentSessionId) ??
              this.broker.close(scope, currentSessionId));
          } catch {
            cleanup = 'pending';
          }
          sessionId = undefined;
          json(response, 200, {
            status: result.status,
            ...(cleanup === 'pending' ? { cleanup } : {}),
            ...(cachePending ? { cache: 'pending' } : {}),
          });
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }

      if (path === '/marketplace-browser/listings/content/save') {
        if (this.readOnly) throw new RequestError(403);
        const edits = this.edits;
        if (!edits) throw new RequestError(503);
        const entryId = body['entryId'];
        let base: VintedListingContent, desired: VintedListingContent;
        let photos: VintedListingPhotoArrangement | undefined;
        try {
          if (
            Object.keys(body).length !== (Object.hasOwn(body, 'photos') ? 6 : 5) ||
            Object.keys(body).some(
              (key) =>
                !['workspaceId', 'connectionId', 'entryId', 'base', 'content', 'photos'].includes(
                  key,
                ),
            ) ||
            typeof entryId !== 'string' ||
            !uuidPattern.test(entryId)
          )
            throw new Error();
          base = parseVintedListingEditContent(body['base']);
          desired = parseVintedListingEditContent(body['content']);
          if (Object.hasOwn(body, 'photos'))
            photos = parseVintedListingPhotoArrangement(body['photos']);
        } catch {
          throw new RequestError(400);
        }
        const key = `${scope.workspaceId}:${scope.connectionId}:edit`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          const entry = await edits.entry(scope, 'publication', entryId, 'write');
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          let relistingLockFailure: VintedRelistingEntryLockedError | undefined;
          const authorize = async () => {
            const current = await edits
              .entry(scope, 'publication', entryId, 'write')
              .catch((error: unknown) => {
                if (error instanceof VintedRelistingEntryLockedError) relistingLockFailure = error;
                throw error;
              });
            if (current.accountId !== entry.accountId || current.externalId !== entry.externalId)
              throw new Error('Kontozuordnung geändert');
            await this.broker.run(scope, currentSessionId, async () => undefined);
          };
          // Der Sitzungsbroker ersetzt jeden Fehler der Aktion; die Einordnung wird vorher festgehalten.
          let stoppedBeforeSaving = false;
          const status = await this.broker
            .run(scope, currentSessionId, async (browser) => {
              if (!browser.updateListingContent) throw new RequestError(503);
              try {
                return await browser.updateListingContent(
                  entry.accountId,
                  entry.externalId,
                  base,
                  desired,
                  authorize,
                  photos,
                );
              } catch (error) {
                this.logListingReadDetail('content/save', error);
                stoppedBeforeSaving = vintedListingUpdateStoppedBeforeSaving(
                  error instanceof BrowserActionFailedError
                    ? error.detail
                    : unexpectedFailureDetail(error),
                );
                throw error;
              }
            })
            .catch((error: unknown) => {
              throw (
                relistingLockFailure ??
                (stoppedBeforeSaving ? new VintedListingNotSavedError() : error)
              );
            });
          let cachePending = false;
          if (status === 'confirmed' && this.listingCache) {
            try {
              await authorize();
              cachePending = !(await (this.listingCache.saveContent
                ? this.listingCache.saveContent(
                    scope,
                    entryId,
                    entry.externalId,
                    desired,
                    photos?.desired,
                  )
                : this.listingCache.save(
                    scope,
                    entryId,
                    entry.externalId,
                    {
                      title: desired.title,
                      description: desired.description,
                      price:
                        Math.floor(desired.priceCents! / 100) +
                        ',' +
                        String(desired.priceCents! % 100).padStart(2, '0'),
                    },
                    true,
                  )));
            } catch {
              cachePending = true;
            }
          }
          let cleanup: 'complete' | 'pending' = 'complete';
          try {
            await (this.broker.finishAction?.(scope, currentSessionId) ??
              this.broker.close(scope, currentSessionId));
          } catch {
            cleanup = 'pending';
          }
          sessionId = undefined;
          json(response, 200, {
            status,
            ...(cleanup === 'pending' ? { cleanup } : {}),
            ...(cachePending ? { cache: 'pending' } : {}),
          });
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (
        path === '/marketplace-browser/listings/edit/read' ||
        path === '/marketplace-browser/listings/edit/save' ||
        path === '/marketplace-browser/listings/price/save'
      ) {
        if (this.readOnly) throw new RequestError(403);
        if (!this.edits) throw new RequestError(503);
        const entryId = body['entryId'];
        if (typeof entryId !== 'string' || !uuidPattern.test(entryId)) throw new RequestError(400);
        let fields: VintedListingEditFields | undefined;
        const priceOnly = path === '/marketplace-browser/listings/price/save';
        const entryMode = path.endsWith('/save') ? 'write' : 'read';
        let priceChange: { expectedPriceCents: number; priceCents: number } | undefined;
        if (priceOnly) {
          const expected = body['expectedPriceCents'],
            price = body['priceCents'];
          if (
            Object.keys(body).length !== 5 ||
            Object.keys(body).some(
              (key) =>
                ![
                  'workspaceId',
                  'connectionId',
                  'entryId',
                  'expectedPriceCents',
                  'priceCents',
                ].includes(key),
            ) ||
            typeof expected !== 'number' ||
            typeof price !== 'number' ||
            ![expected, price].every(
              (value) => Number.isSafeInteger(value) && value > 0 && value <= 99_999_999,
            )
          )
            throw new RequestError(400);
          priceChange = { expectedPriceCents: expected, priceCents: price };
        } else if (path.endsWith('/save')) {
          const value = body['fields'];
          if (
            !isRecord(value) ||
            Object.keys(value).some((key) => !['title', 'description', 'price'].includes(key)) ||
            typeof value['title'] !== 'string' ||
            !value['title'].trim() ||
            value['title'].length > 120 ||
            typeof value['description'] !== 'string' ||
            value['description'].length > 2000 ||
            typeof value['price'] !== 'string' ||
            !/^\d{1,6}(?:[,.]\d{1,2})?$/.test(value['price']) ||
            Number(value['price'].replace(',', '.')) <= 0
          )
            throw new RequestError(400);
          fields = {
            title: value['title'].trim(),
            description: value['description'],
            price: value['price'],
          };
        }
        const key = `${scope.workspaceId}:${scope.connectionId}:edit`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          const entry = await this.edits.entry(scope, 'publication', entryId, entryMode);
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          let editReadFailure: VintedListingReadError | undefined;
          let relistingLockFailure: VintedRelistingEntryLockedError | undefined;
          let stoppedBeforeSaving = false;
          const authorizeWrite = async () => {
            const current = await this.edits!.entry(scope, 'publication', entryId, 'write').catch(
              (error: unknown) => {
                if (error instanceof VintedRelistingEntryLockedError) relistingLockFailure = error;
                throw error;
              },
            );
            if (current.accountId !== entry.accountId || current.externalId !== entry.externalId)
              throw new Error('Kontozuordnung geändert');
            await this.broker.run(scope, currentSessionId, async () => undefined);
          };
          const result = await this.broker
            .run(scope, currentSessionId, async (browser) => {
              if (priceChange) {
                if (!browser.updateListingPrice) throw new RequestError(503);
                return browser
                  .updateListingPrice(
                    entry.externalId,
                    entry.accountId,
                    priceChange.expectedPriceCents,
                    priceChange.priceCents,
                    authorizeWrite,
                  )
                  .catch((error: unknown) => {
                    this.logListingReadDetail('price/save', error);
                    stoppedBeforeSaving = vintedListingUpdateStoppedBeforeSaving(
                      error instanceof BrowserActionFailedError
                        ? error.detail
                        : unexpectedFailureDetail(error),
                    );
                    throw error;
                  });
              }
              if (fields) {
                if (!browser.updateListing) throw new RequestError(503);
                return {
                  status: await browser.updateListing(
                    entry.externalId,
                    entry.accountId,
                    fields,
                    authorizeWrite,
                  ),
                };
              }
              if (!browser.readListingEdit) throw new RequestError(503);
              try {
                return { fields: await browser.readListingEdit(entry.externalId, entry.accountId) };
              } catch (error) {
                if (error instanceof VintedListingReadError) editReadFailure = error;
                else this.logListingReadDetail('edit/read', error);
                throw error;
              }
            })
            .catch((error: unknown) => {
              throw (
                relistingLockFailure ??
                editReadFailure ??
                (stoppedBeforeSaving ? new VintedListingNotSavedError() : error)
              );
            });
          let cachePending = false;
          const confirmedEdit = Boolean(
            (fields || priceOnly) && 'status' in result && result.status === 'confirmed',
          );
          const cachedFields =
            fields && confirmedEdit
              ? fields
              : 'fields' in result && (!priceOnly || confirmedEdit)
                ? result.fields
                : null;
          if (cachedFields && this.listingCache) {
            try {
              const current = await this.edits.entry(scope, 'publication', entryId, entryMode);
              if (current.externalId !== entry.externalId || current.accountId !== entry.accountId)
                throw new Error('Kontozuordnung geändert');
              await this.broker.run(scope, currentSessionId, async () => undefined);
              cachePending = !(await this.listingCache.save(
                scope,
                entryId,
                entry.externalId,
                cachedFields,
                Boolean(confirmedEdit),
              ));
            } catch {
              cachePending = true;
            }
          }
          if (fields || priceOnly) {
            let cleanup: 'complete' | 'pending' = 'complete';
            try {
              await (this.broker.finishAction?.(scope, currentSessionId) ??
                this.broker.close(scope, currentSessionId));
            } catch {
              cleanup = 'pending';
            }
            sessionId = undefined;
            json(response, 200, {
              ...result,
              ...(cleanup === 'pending' ? { cleanup } : {}),
              ...(cachePending ? { cache: 'pending' } : {}),
            });
          } else {
            await (this.broker.finishAction?.(scope, currentSessionId) ??
              this.broker.close(scope, currentSessionId));
            sessionId = undefined;
            json(response, 200, { ...result, ...(cachePending ? { cache: 'pending' } : {}) });
          }
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (
        path === '/marketplace-browser/connections/sync' ||
        path === '/marketplace-browser/conversations/read'
      ) {
        if (this.readOnly) throw new RequestError(403);
        if (!this.imports) throw new RequestError(503);
        let requestedConversation: VintedConversationReadTarget | undefined;
        let conversationId: string | undefined;
        if (path === '/marketplace-browser/conversations/read') {
          if (
            typeof body['conversationId'] !== 'string' ||
            !uuidPattern.test(body['conversationId'])
          )
            throw new RequestError(400);
          if (!this.conversationAccess) throw new RequestError(503);
          conversationId = body['conversationId'];
          try {
            requestedConversation = await this.conversationAccess.entry(
              scope,
              'conversation',
              conversationId,
            );
          } catch {
            throw new RequestError(403);
          }
        }
        const key = `${scope.workspaceId}:${scope.connectionId}:sync`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          const previousConversations =
            (await this.imports.conversationVersions?.(scope, currentSessionId)) ?? [];
          const previousPublications = requestedConversation
            ? []
            : ((await this.imports.publicationVersions?.(scope, currentSessionId)) ?? []);
          const cachedSellingTreeAccountId = requestedConversation
            ? undefined
            : ((await this.imports.freshSellingTreeAccountId?.(scope, currentSessionId)) ??
              undefined);
          let failedStage: VintedImportStage | 'unknown' = 'unknown';
          const result = await this.broker.run(scope, currentSessionId, async (browser) => {
            if (!browser.importAccount) return null;
            try {
              return await browser.importAccount(
                () => this.broker.run(scope, currentSessionId, async () => undefined),
                undefined,
                previousConversations,
                requestedConversation,
                previousPublications,
                ...(cachedSellingTreeAccountId ? [{ cachedSellingTreeAccountId }] : []),
              );
            } catch (error) {
              if (error instanceof VintedImportReadError) failedStage = error.stage;
              return null;
            }
          });
          if (!result) throw new ImportError(failedStage);
          if (
            requestedConversation &&
            (result.identity.id !== requestedConversation.accountId ||
              !result.entries.some(
                (entry) =>
                  entry.kind === 'conversation' &&
                  entry.externalId === requestedConversation.externalId &&
                  entry.body['detailCheckedAt'] === result.observedAt,
              ))
          )
            throw new ImportError('messages');
          await this.broker.run(scope, currentSessionId, async () => undefined);
          const counts = await this.imports.write(
            scope,
            currentSessionId,
            requestedConversation
              ? restrictVintedImportToConversation(result, requestedConversation.externalId)
              : result,
          );
          await (this.broker.finishAction?.(scope, currentSessionId) ??
            this.broker.close(scope, currentSessionId));
          sessionId = undefined;
          json(
            response,
            200,
            conversationId
              ? { conversationId, observedAt: result.observedAt }
              : {
                  observedAt: result.observedAt,
                  counts,
                  sourceResults: result.areas,
                },
          );
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (path === '/marketplace-browser/shipping-labels/request') {
        if (this.readOnly) throw new RequestError(403);
        if (!this.shippingLabels) throw new RequestError(503);
        if (typeof body['saleId'] !== 'string' || !uuidPattern.test(body['saleId']))
          throw new RequestError(400);
        let sale: ShippingLabelSale;
        try {
          sale = await this.shippingLabels.sale(scope, body['saleId']);
        } catch {
          throw new RequestError(403);
        }
        // Teilt die Sperre mit der Synchronisierung: ein Konto, ein Browservorgang.
        const key = `${scope.workspaceId}:${scope.connectionId}:sync`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        let sessionId: string | undefined;
        try {
          sessionId = await (this.broker.openAction?.(scope) ?? this.broker.open(scope));
          const currentSessionId = sessionId;
          const result = await this.broker.run(scope, currentSessionId, async (browser) => {
            if (!browser.requestShippingLabel) throw new RequestError(503);
            return browser.requestShippingLabel(
              sale.accountId,
              sale.externalConversationId,
              sale.transactionId,
              async () => {
                const current = await this.shippingLabels!.sale(scope, body['saleId'] as string);
                if (current.accountId !== sale.accountId)
                  throw new Error('Kontozuordnung geändert');
                await this.broker.run(scope, currentSessionId, async () => undefined);
              },
            );
          });
          await (this.broker.finishAction?.(scope, currentSessionId) ??
            this.broker.close(scope, currentSessionId));
          sessionId = undefined;
          if (result.outcome !== 'ready') {
            json(response, 200, {
              outcome: result.outcome,
              requested: result.requested,
              ...(result.errorCode ? { errorCode: result.errorCode } : {}),
            });
            return;
          }
          const label = await this.shippingLabels.save(scope, sale, result);
          json(response, 200, { outcome: 'ready', requested: result.requested, label });
        } finally {
          try {
            if (sessionId) await this.closeAfterFailure(scope, sessionId);
          } finally {
            this.inFlight.delete(key);
          }
        }
        return;
      }
      if (path === '/marketplace-browser/connections/delete') {
        if (this.readOnly) throw new RequestError(403);
        if (!this.profiles?.remove || !this.broker.reconcile) throw new RequestError(503);
        const key = `${scope.workspaceId}:${scope.connectionId}:delete`;
        if (this.inFlight.has(key)) throw new RequestError(429);
        this.inFlight.add(key);
        try {
          await this.profiles.remove(scope, () => this.broker.reconcile!());
          response.writeHead(204, responseHeaders);
          response.end();
        } finally {
          this.inFlight.delete(key);
        }
        return;
      }
      if (path === pathPrefix) {
        await this.profiles?.prepare(scope);
        const id = await this.broker.open(scope);
        json(response, 201, { id });
        return;
      }
      const match = path.match(
        /^\/marketplace-browser\/sessions\/([0-9a-f-]{36})\/(frame|input|login|register|registration-step|verify|identify|close)$/i,
      );
      if (!match || !uuidPattern.test(match[1] ?? '')) throw new RequestError(404);
      const sessionId = match[1]!;
      // Beenden muss auch eine laufende Anmeldung unterbrechen können. Der
      // Broker setzt stopPending vor dem Anbieteraufruf und sperrt Folgeeingaben.
      if (match[2] === 'close') {
        await this.broker.close(scope, sessionId);
        const pendingAttempt = this.loginAttempts.get(sessionId);
        if (pendingAttempt) {
          this.loginAttempts.delete(sessionId);
          this.emitLoginDiagnostic(pendingAttempt, 'session_close', 'unknown', {
            responseConfirmed: false,
            challengeDetected: false,
            abortKind: 'user_close',
          });
        }
        response.writeHead(204, responseHeaders);
        response.end();
        return;
      }
      const inFlightKey = `${userId}:${sessionId}`;
      if (this.inFlight.has(inFlightKey)) throw new RequestError(429);
      this.inFlight.add(inFlightKey);
      try {
        if (match[2] === 'login') {
          if (this.readOnly) throw new RequestError(403);
          const credentials = body['credentials'];
          if (
            !isRecord(credentials) ||
            Object.keys(credentials).some((key) => key !== 'username' && key !== 'password') ||
            typeof credentials['username'] !== 'string' ||
            !credentials['username'].trim() ||
            credentials['username'].length > 256 ||
            typeof credentials['password'] !== 'string' ||
            !credentials['password'] ||
            credentials['password'].length > 256
          )
            throw new RequestError(400);
          const login = {
            username: credentials['username'].trim(),
            password: credentials['password'],
          };
          delete body['credentials'];
          credentials['username'] = '';
          credentials['password'] = '';
          let activeAttempt: ActiveLoginAttempt | undefined;
          let loginTrace: VintedLoginTrace | undefined;
          let failedPhase: 'precheck' | 'form_login' = 'precheck';
          try {
            const result = await this.runBrowserWithPresence(
              scope,
              sessionId,
              async (browser, trace) => {
                const attempt: ActiveLoginAttempt = {
                  attemptId: randomUUID(),
                  startedAt: performance.now(),
                  lastElapsedMs: 0,
                  submissionAttempts: 0,
                  submissionStarted: false,
                };
                activeAttempt = attempt;
                loginTrace = trace;
                this.loginAttempts.set(sessionId, attempt);
                if (trace) response.setHeader('X-Flipbase-Login-Trace', trace.traceId);
                await trace?.observe(browser, 'precheck', undefined, attempt.attemptId);
                this.assertSetupPresence(scope, sessionId);
                if (accounts && browser.identify) {
                  try {
                    const identity = await browser.identify();
                    if (identity)
                      return {
                        phase: 'precheck' as const,
                        status: 'already_authenticated' as const,
                        identity,
                      };
                  } catch (error) {
                    if (error instanceof VintedInteractionRequiredError)
                      return {
                        phase: 'precheck' as const,
                        status: 'interaction_required' as const,
                      };
                    if (error instanceof VintedVerificationRequiredError)
                      return {
                        phase: 'precheck' as const,
                        status: 'verification_required' as const,
                      };
                    if (!(
                      error instanceof VintedLoginPendingError ||
                      error instanceof VintedLoginRejectedError
                    ))
                      throw error;
                  }
                }
                failedPhase = 'form_login';
                if (!browser.login) throw new Error('Anmeldung nicht verfügbar');
                const status = await browser.login(
                  login,
                  () => this.authorizeBrowserInput(scope, sessionId),
                  {
                    attemptId: attempt.attemptId,
                    elapsedMs: Math.max(0, Math.round(performance.now() - attempt.startedAt)),
                  },
                  (input) => {
                    const diagnostic = parseVintedLoginDiagnostic(input);
                    if (
                      !diagnostic ||
                      diagnostic.attemptId !== attempt.attemptId ||
                      this.loginAttempts.get(sessionId) !== attempt
                    )
                      return;
                    // Der Browser meldet den Übermittlungsbeginn unabhängig vom späteren Prüfstatus.
                    attempt.submissionStarted ||= diagnostic.submissionStarted;
                    attempt.submissionAttempts = Math.max(
                      attempt.submissionAttempts,
                      diagnostic.submissionAttempts,
                    );
                    this.emitLoginDiagnostic(
                      attempt,
                      diagnostic.phase,
                      diagnostic.outcome,
                      diagnostic,
                    );
                  },
                );
                await trace?.observe(browser, 'after_login');
                return { phase: 'form_login' as const, status };
              },
            );
            login.username = '';
            login.password = '';
            if (result.status === 'verification_required')
              await this.markVerificationRequired(scope, sessionId);
            if (result.status === 'already_authenticated' && accounts) {
              await accounts.confirm(scope, sessionId, result.identity);
              loginTrace?.confirm('already_authenticated');
            }
            if (activeAttempt && this.loginAttempts.get(sessionId) === activeAttempt) {
              const diagnosticOutcome: VintedLoginDiagnosticOutcome =
                result.status === 'submission_unconfirmed' ? 'unknown' : result.status;
              this.emitLoginDiagnostic(activeAttempt, result.phase, diagnosticOutcome, {
                responseConfirmed:
                  result.status === 'already_authenticated' ||
                  result.status === 'interaction_required' ||
                  result.status === 'verification_required',
                challengeDetected: result.status === 'interaction_required',
                abortKind:
                  result.status === 'interaction_required'
                    ? 'interaction_required'
                    : result.status === 'submission_unconfirmed'
                      ? 'error'
                      : 'none',
              });
              if (result.status === 'already_authenticated') this.loginAttempts.delete(sessionId);
            }
            json(response, 200, { status: result.status });
          } catch (error) {
            if (activeAttempt && this.loginAttempts.get(sessionId) === activeAttempt) {
              const sessionEnded = error instanceof MarketplaceBrowserSessionEndedError;
              this.emitLoginDiagnostic(activeAttempt, failedPhase, 'unknown', {
                responseConfirmed: false,
                challengeDetected: false,
                abortKind: sessionEnded ? 'session_ended' : 'error',
              });
              if (sessionEnded) this.loginAttempts.delete(sessionId);
            }
            throw error;
          } finally {
            login.username = '';
            login.password = '';
          }
          return;
        }
        if (
          (match[2] === 'register' || match[2] === 'registration-step') &&
          !(await this.users.isOperator?.(token))
        )
          throw new RequestError(403);
        if (match[2] === 'register') {
          if (this.readOnly) throw new RequestError(403);
          const registration = parseRegistration(body['registration']);
          if (!registration) throw new RequestError(400);
          const submitted = body['registration'];
          delete body['registration'];
          if (isRecord(submitted))
            for (const key of ['username', 'email', 'password']) submitted[key] = '';
          try {
            const result = await this.runBrowserWithPresence(scope, sessionId, async (browser) => {
              if (accounts && browser.identify) {
                try {
                  const identity = await browser.identify();
                  if (identity) return { status: 'already_authenticated' as const, identity };
                } catch (error) {
                  if (error instanceof VintedInteractionRequiredError)
                    return { status: 'interaction_required' as const };
                  if (!(
                    error instanceof VintedVerificationRequiredError ||
                    error instanceof VintedLoginPendingError ||
                    error instanceof VintedLoginRejectedError
                  ))
                    throw error;
                }
              }
              if (!browser.register) throw new Error('Registrierung nicht verfügbar');
              const status = await browser.register(registration, () =>
                this.authorizeBrowserInput(scope, sessionId),
              );
              return { status };
            });
            if (result.status === 'already_authenticated' && accounts)
              await accounts.confirm(scope, sessionId, result.identity);
            json(response, 200, { status: result.status });
          } finally {
            registration.username = '';
            registration.email = '';
            registration.password = '';
          }
          return;
        }
        if (match[2] === 'registration-step') {
          if (this.readOnly) throw new RequestError(403);
          const step = body['step'];
          const value = body['value'];
          if (!isVintedRegistrationStep(step) || !isVintedRegistrationStepValue(step, value))
            throw new RequestError(400);
          body['value'] = '';
          const status = await this.runBrowserWithPresence(scope, sessionId, async (browser) => {
            if (!browser.registrationStep) throw new Error('Registrierungsschritt nicht verfügbar');
            return browser.registrationStep(step, value, () =>
              this.authorizeBrowserInput(scope, sessionId),
            );
          });
          json(response, 200, { status });
          return;
        }
        if (match[2] === 'verify') {
          if (this.readOnly) throw new RequestError(403);
          const code = body['code'];
          if (typeof code !== 'string' || !/^[0-9]{4,8}$/.test(code)) throw new RequestError(400);
          body['code'] = '';
          const status = await this.runBrowserWithPresence(
            scope,
            sessionId,
            async (browser, trace) => {
              if (!browser.verify) throw new Error('Bestätigung nicht verfügbar');
              const verification = await browser.verify(code, () =>
                this.authorizeBrowserInput(scope, sessionId),
              );
              await trace?.observe(browser, 'verify');
              return verification;
            },
          );
          json(response, 200, { status });
          return;
        }
        if (match[2] === 'frame') {
          const bytes = await this.runBrowserWithPresence(
            scope,
            sessionId,
            async (browser, trace) => {
              if (!browser.capture) throw new Error('Bild nicht verfügbar');
              if (trace) response.setHeader('X-Flipbase-Login-Trace', trace.traceId);
              const frame = await browser.capture();
              await trace?.observe(browser, 'preview');
              return frame;
            },
          );
          if (
            !(bytes instanceof Uint8Array) ||
            bytes.byteLength > frameLimit ||
            bytes.byteLength < 4 ||
            bytes[0] !== 0xff ||
            bytes[1] !== 0xd8 ||
            bytes[bytes.byteLength - 2] !== 0xff ||
            bytes[bytes.byteLength - 1] !== 0xd9
          )
            throw new RequestError(502);
          response.writeHead(200, {
            ...responseHeaders,
            'Content-Type': 'image/jpeg',
            'Content-Length': bytes.byteLength,
          });
          response.end(Buffer.from(bytes));
          return;
        }
        if (match[2] === 'input') {
          if (this.readOnly) throw new RequestError(403);
          const input = inputOf(body);
          const accepted = await this.runBrowserWithPresence(
            scope,
            sessionId,
            async (browser, trace) => {
              if (scope.cloudSetup && (await browser.canEnterSetupInput?.()) !== true) {
                trace?.inputDenied();
                return false;
              }
              this.assertSetupPresence(scope, sessionId);
              if (input.kind === 'click' && browser.click) await browser.click(input.x, input.y);
              else if (input.kind === 'drag' && browser.drag) await browser.drag(input.points);
              else if (input.kind === 'type' && browser.type) await browser.type(input.value);
              else if (input.kind === 'press' && browser.press) await browser.press(input.key);
              else throw new Error('Eingabe nicht verfügbar');
              await trace?.observe(browser, 'input');
              return true;
            },
          );
          if (!accepted) throw new RequestError(403);
          json(response, 200, { accepted: true });
          return;
        }
        if (match[2] === 'identify') {
          if (this.readOnly) throw new RequestError(403);
          if (!accounts) throw new RequestError(503);
          const activeAttempt = this.loginAttempts.get(sessionId);
          let loginTrace: VintedLoginTrace | undefined;
          let identity:
            | VintedAccountIdentity
            | 'login_rejected'
            | 'login_pending'
            | 'verification_required'
            | 'interaction_required'
            | null;
          try {
            identity = await this.runBrowserWithPresence(
              scope,
              sessionId,
              async (browser, trace) => {
                if (!browser.identify) return null;
                loginTrace = trace;
                let result: typeof identity;
                try {
                  result = await browser.identify();
                } catch (error) {
                  // Eine fachliche Ablehnung ist kein Browserabbruch. Die Sitzung
                  // bleibt für einen ausdrücklichen Korrekturversuch bestehen.
                  if (error instanceof VintedLoginRejectedError) result = 'login_rejected';
                  else if (error instanceof VintedLoginPendingError) result = 'login_pending';
                  else if (error instanceof VintedVerificationRequiredError)
                    result = 'verification_required';
                  else if (error instanceof VintedInteractionRequiredError)
                    result = 'interaction_required';
                  else throw error;
                }
                await trace?.observe(
                  browser,
                  'identify',
                  typeof result === 'string' ? result : result ? 'authenticated' : 'unknown',
                );
                return result;
              },
            );
          } catch (error) {
            if (activeAttempt && error instanceof MarketplaceBrowserSessionEndedError) {
              this.loginAttempts.delete(sessionId);
              this.emitLoginDiagnostic(activeAttempt, 'post_submit_identify', 'unknown', {
                responseConfirmed: false,
                challengeDetected: false,
                abortKind: 'session_ended',
              });
            }
            throw error;
          }
          if (activeAttempt) {
            const outcome: VintedLoginDiagnosticOutcome =
              identity === null
                ? 'unknown'
                : typeof identity === 'string'
                  ? identity
                  : 'authenticated';
            const repeated =
              (outcome === 'login_pending' || outcome === 'interaction_required') &&
              activeAttempt.lastIdentifyOutcome === outcome;
            activeAttempt.lastIdentifyOutcome = outcome;
            if (!repeated) {
              this.emitLoginDiagnostic(activeAttempt, 'post_submit_identify', outcome, {
                responseConfirmed:
                  outcome === 'authenticated' ||
                  outcome === 'login_rejected' ||
                  outcome === 'verification_required' ||
                  outcome === 'interaction_required',
                challengeDetected: outcome === 'interaction_required',
                abortKind: outcome === 'interaction_required' ? 'interaction_required' : 'none',
              });
            }
          }
          if (identity === 'login_rejected') throw new VintedLoginRejectedError();
          if (identity === 'login_pending') throw new VintedLoginPendingError();
          if (identity === 'verification_required') {
            await this.markVerificationRequired(scope, sessionId);
            throw new VintedVerificationRequiredError();
          }
          if (identity === 'interaction_required') throw new VintedInteractionRequiredError();
          if (!identity) throw new RequestError(422);
          await accounts.confirm(scope, sessionId, identity);
          loginTrace?.confirm('confirmed');
          this.loginAttempts.delete(sessionId);
          json(response, 200, {
            workspaceId: scope.workspaceId,
            connectionId: scope.connectionId,
            externalAccountId: identity.id,
            username: identity.username,
          });
          return;
        }
      } finally {
        this.inFlight.delete(inFlightKey);
      }
    } catch (error) {
      if (error instanceof CloudSetupActionUnconfirmedError) {
        const action = new URL(request.url ?? '/', 'http://localhost').pathname.split('/').at(-1);
        if (['login', 'verify', 'register', 'registration-step'].includes(action ?? ''))
          json(response, 200, { status: 'submission_unconfirmed' });
        else json(response, 503, { code: 'cloud_setup_action_unconfirmed' });
        return;
      }
      if (error instanceof CloudSetupPresenceRequiredError) {
        json(response, 409, { code: 'cloud_setup_presence_required' });
        return;
      }
      if (error instanceof AccountActionRequestError) {
        json(response, error.status, { code: error.code, error: error.message });
        return;
      }
      const failedPath = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (failedPath.startsWith('/marketplace-browser/listings/')) {
        // Nur feste Kategorien protokollieren, keine Kennungen, Inhalte oder Anbieterantworten.
        const route = [
          'category/read',
          'photo/read',
          'delete',
          'content/read',
          'content/save',
          'edit/read',
          'edit/save',
          'price/save',
        ].find((name) => failedPath === '/marketplace-browser/listings/' + name);
        try {
          process.stderr.write(
            `${JSON.stringify({
              event: 'marketplace_listing_request_failed',
              route: route ?? 'unknown',
              reason:
                error instanceof VintedListingReadError
                  ? 'listing_read'
                  : error instanceof VintedListingNotSavedError
                    ? 'not_saved'
                    : error instanceof RequestError
                      ? 'request_' + error.status
                      : error instanceof MarketplaceBrowserSessionBusyError
                        ? 'session_busy'
                        : error instanceof VintedInteractionRequiredError
                          ? 'interaction_required'
                          : 'failed',
              ...(error instanceof VintedListingReadError ? { step: error.step } : {}),
              ...listingFailureContext(
                error,
                error && typeof error === 'object'
                  ? this.listingFailurePhases.get(error)
                  : undefined,
              ),
            })}\n`,
          );
        } catch {
          // Eine defekte Logausgabe verändert keine Antwort.
        }
      }
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof VintedRelistingEntryLockedError) {
        json(response, 409, { code: 'vinted_listing_relisting_locked' });
        return;
      }
      if (error instanceof VintedListingReadError) {
        json(response, 409, { code: 'vinted_listing_read_failed', step: error.step });
        return;
      }
      if (error instanceof VintedListingNotSavedError) {
        json(response, 409, { code: 'vinted_listing_not_saved' });
        return;
      }
      if (error instanceof ImportError) {
        json(response, 502, {
          code: 'vinted_import_failed',
          stage: error.stage,
          error: 'Vinted-Daten konnten nicht gelesen werden',
        });
        return;
      }
      if (error instanceof VintedLoginRejectedError) {
        json(response, 422, {
          code: 'vinted_login_rejected',
          error: 'Vinted hat die Zugangsdaten abgelehnt',
        });
        return;
      }
      if (error instanceof VintedLoginPendingError) {
        json(response, 422, { code: 'vinted_login_pending' });
        return;
      }
      if (error instanceof VintedVerificationRequiredError) {
        json(response, 422, { code: 'vinted_verification_required' });
        return;
      }
      if (error instanceof VintedInteractionRequiredError) {
        json(response, 422, { code: 'vinted_interaction_required' });
        return;
      }
      if (error instanceof GoLoginApiLimitError) {
        json(response, 503, {
          code: 'gologin_api_limit_reached',
          error: 'GoLogin-API-Limit erreicht',
        });
        return;
      }
      if (error instanceof GoLoginProfileLimitError) {
        json(response, 503, { code: 'gologin_profile_limit_reached' });
        return;
      }
      if (error instanceof MarketplaceBrowserSessionBusyError) {
        json(response, 409, { code: 'browser_session_busy' });
        return;
      }
      if (error instanceof CloudNetworkUnavailableError) {
        json(response, 409, { code: 'cloud_network_unavailable' });
        return;
      }
      const status =
        error instanceof RequestError
          ? error.status
          : error instanceof MarketplaceBrowserSessionEndedError
            ? 410
            : 409;
      json(response, status, {
        error:
          status === 401
            ? 'Anmeldung erforderlich'
            : status === 400
              ? 'Ungültige Anfrage'
              : status === 413
                ? 'Anfrage zu groß'
                : status === 429
                  ? 'Sitzung ist beschäftigt'
                  : status === 422
                    ? 'Vinted-Anmeldung konnte nicht bestätigt werden'
                    : status === 410
                      ? 'Browsersitzung wurde beendet'
                      : status === 403
                        ? 'Eingabe ist gesperrt'
                        : status === 502
                          ? 'Vinted-Daten konnten nicht gelesen werden'
                          : 'Browsersitzung nicht verfügbar',
      });
    }
  }
}

export class SupabaseBrowserUserVerifier implements BrowserUserVerifier {
  private readonly url: string;
  private readonly publishableKey: string;
  private readonly request: typeof fetch;

  constructor(url: string, publishableKey: string, request: typeof fetch = fetch) {
    this.url = url;
    this.publishableKey = publishableKey;
    this.request = request;
  }

  async isOperator(accessToken: string): Promise<boolean> {
    const response = await this.request(new URL('/rest/v1/rpc/is_platform_operator', this.url), {
      method: 'POST',
      headers: {
        apikey: this.publishableKey,
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok && (await response.json()) === true;
  }
  async userId(accessToken: string): Promise<string> {
    const response = await this.request(new URL('/auth/v1/user', this.url), {
      headers: { apikey: this.publishableKey, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error('Anmeldung ungültig');
    const value: unknown = await response.json();
    if (!isRecord(value) || typeof value['id'] !== 'string') throw new Error('Anmeldung ungültig');
    return value['id'];
  }
}

/** Prüft die Registrierungsangaben streng; nur ausdrücklich bestätigte AGB werden angenommen. */
function parseRegistration(value: unknown): VintedRegistrationDetails | null {
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      (key) => !['username', 'email', 'password', 'termsAccepted'].includes(key),
    ) ||
    value['termsAccepted'] !== true ||
    typeof value['username'] !== 'string' ||
    typeof value['email'] !== 'string' ||
    typeof value['password'] !== 'string'
  )
    return null;
  const username = value['username'].trim();
  const email = value['email'].trim();
  const password = value['password'];
  if (
    !/^[\p{L}\p{N}]{1,64}$/u.test(username) ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 7 ||
    password.length > 256
  )
    return null;
  return { username, email, password, termsAccepted: true };
}
