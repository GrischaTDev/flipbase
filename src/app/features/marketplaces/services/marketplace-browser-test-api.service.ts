import type { VintedShippingLabelRequestResult } from '../models/vinted-shipping-label';
import {
  runVintedAccountAction,
  vintedAccountActionKind,
  VintedAccountActionRejectedError,
} from './vinted-account-action-transport';
import type { VintedAccountAction } from '../models/vinted-account-action';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import type { AccountScope } from '../models/marketplace.models';
import { parseCloudSetupView, type CloudSetupView } from '../models/marketplace-cloud-setup';
import { parseMarketplaceSyncSourceResults } from '../models/marketplace-sync-results';
import type {
  BrowserTestScope,
  BrowserTestInput,
  BrowserTestAvailability,
  ConfirmedVintedAccount,
  VintedLoginCredentials,
  VintedRegistrationDetails,
  VintedRegistrationResult,
  MarketplaceSyncProgress,
  VintedLoginResult,
  VintedRegistrationStep,
  VintedRegistrationStepResult,
  VintedVerificationResult,
  BrowserSessionTarget,
} from '../models/marketplace-browser-contracts';
import {
  MarketplaceCloudAccountBusyError,
  BrowserTestSessionEndedError,
  BrowserTestInputDeniedError,
  BrowserPresenceUnavailableError,
  CloudSetupPresenceRequiredError,
  BrowserTestSessionBusyError,
  CloudNetworkUnavailableError,
  GoLoginApiLimitError,
  GoLoginProfileLimitError,
  VintedLoginRejectedError,
  VintedLoginPendingError,
  VintedVerificationRequiredError,
  VintedInteractionRequiredError,
  MarketplaceConnectionRemovalError,
  MarketplaceWorkerOutdatedError,
  MarketplaceImportError,
} from '../models/marketplace-browser-errors';
import { MarketplaceBrowserEditsApi } from './marketplace-browser-edits-api';

export type * from '../models/marketplace-browser-contracts';
export * from '../models/marketplace-browser-errors';

const basePath = '/marketplace-browser/sessions';
const frameLimit = 512 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
@Injectable({ providedIn: 'root' })
export class MarketplaceBrowserTestApiService {
  private readonly supabase = inject(SupabaseService);
  private readonly edits = new MarketplaceBrowserEditsApi(this.post.bind(this));
  readonly saveListingIntent = this.edits.saveListingIntent.bind(this.edits);
  readonly readListingEdit = this.edits.readListingEdit.bind(this.edits);
  readonly readListingCategory = this.edits.readListingCategory.bind(this.edits);
  readonly deleteListing = this.edits.deleteListing.bind(this.edits);
  readonly readListingContent = this.edits.readListingContent.bind(this.edits);
  readonly readSoldListingSource = this.edits.readSoldListingSource.bind(this.edits);
  readonly readListingData = this.edits.readListingData.bind(this.edits);
  readonly saveListingPrice = this.edits.saveListingPrice.bind(this.edits);
  readonly saveListingEdit = this.edits.saveListingEdit.bind(this.edits);
  readonly saveListingContent = this.edits.saveListingContent.bind(this.edits);
  readonly readProfileAbout = this.edits.readProfileAbout.bind(this.edits);
  readonly readProfileDetails = this.edits.readProfileDetails.bind(this.edits);
  readonly searchProfileCities = this.edits.searchProfileCities.bind(this.edits);
  readonly saveProfileDetails = this.edits.saveProfileDetails.bind(this.edits);
  readonly saveProfileAbout = this.edits.saveProfileAbout.bind(this.edits);

  async openCloud(
    scope: BrowserTestScope,
    dialogId: string,
    accessToken: string,
  ): Promise<CloudSetupView> {
    if (!scope.cloudSetupId) throw new Error('Die Cloud-Einrichtung fehlt.');
    const response = await this.post(
      this.sessionPath(scope, '', 'open'),
      { ...scope, dialogId },
      accessToken,
      15_000,
    );
    if (response.status !== 202)
      throw new Error('Die Cloud-Einrichtung konnte nicht gestartet werden.');
    return parseCloudSetupView(await response.json(), { ...scope, setupId: scope.cloudSetupId });
  }

  async listenCloudSetup(
    scope: BrowserTestScope,
    dialogId: string,
    accessToken: string,
    changed: (setup: CloudSetupView) => void,
    signal: AbortSignal,
  ): Promise<void> {
    if (!scope.cloudSetupId) throw new Error('Die Cloud-Einrichtung fehlt.');
    return this.listenPresence(
      `/marketplace-browser/cloud-setups/${scope.cloudSetupId}/presence`,
      scope,
      dialogId,
      accessToken,
      'setup_changed',
      (value) => changed(parseCloudSetupView(value, { ...scope, setupId: scope.cloudSetupId })),
      signal,
    );
  }

  async listenBrowserSessionPresence(
    scope: AccountScope,
    dialogId: string,
    accessToken: string,
    ready: () => void,
    signal: AbortSignal,
  ): Promise<void> {
    return this.listenPresence(
      '/marketplace-browser/sessions/presence',
      scope,
      dialogId,
      accessToken,
      'dialog_ready',
      (value) => {
        if (
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          Object.keys(value).length !== 1 ||
          !('dialogId' in value) ||
          value.dialogId !== dialogId
        )
          throw new Error('Der Anmeldedialog konnte nicht bestätigt werden.');
        ready();
      },
      signal,
    );
  }

  private async listenPresence(
    path: string,
    scope: AccountScope,
    dialogId: string,
    accessToken: string,
    eventName: 'setup_changed' | 'dialog_ready',
    changed: (value: unknown) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await fetch(path, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        workspaceId: scope.workspaceId,
        connectionId: scope.connectionId,
        dialogId,
      }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status))
      throw new BrowserPresenceUnavailableError();
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get('content-type')?.includes('text/event-stream')
    )
      throw new Error('Die Verbindung zur Cloud-Einrichtung konnte nicht hergestellt werden.');
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let pending = '';
    try {
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done) break;
        pending += decoder.decode(part.value, { stream: true });
        if (pending.length > 64 * 1024) throw new Error('Ungültiger Einrichtungsstatus.');
        let boundary = /\r?\n\r?\n/.exec(pending);
        while (boundary) {
          const message = pending.slice(0, boundary.index);
          pending = pending.slice(boundary.index + boundary[0].length);
          const lines = message.split(/\r?\n/);
          if (lines.some((line) => line.trim() === `event: ${eventName}`)) {
            const data = lines
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart())
              .join('\n');
            const value: unknown = JSON.parse(data);
            changed(value);
          }
          boundary = /\r?\n\r?\n/.exec(pending);
        }
      }
      if (!signal.aborted)
        throw new Error('Die Verbindung zur Cloud-Einrichtung wurde unterbrochen.');
    } finally {
      reader.releaseLock();
    }
  }

  async available(): Promise<BrowserTestAvailability> {
    try {
      const response = await fetch('/marketplace-browser/healthz', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        return { available: false, readOnly: true };
      const body: unknown = await response.json();
      if (
        typeof body === 'object' &&
        body !== null &&
        'ok' in body &&
        body.ok === true &&
        'readOnly' in body &&
        typeof body.readOnly === 'boolean'
      )
        return 'apiVersion' in body && body.apiVersion === 2
          ? {
              available: true,
              readOnly: body.readOnly,
              ...('listingPublishingEnabled' in body
                ? {
                    listingPublishingEnabled:
                      body.listingPublishingEnabled === true && !body.readOnly,
                  }
                : {}),
              ...('dragSupported' in body && body.dragSupported === true && !body.readOnly
                ? { dragSupported: true }
                : {}),
            }
          : { available: false, readOnly: true, outdated: true };
      return { available: false, readOnly: true };
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      return { available: false, readOnly: true };
    }
  }

  async open(
    scope: BrowserTestScope,
    accessToken: string,
    dialogId?: string,
    changed?: (action: VintedAccountAction) => void,
    target?: BrowserSessionTarget,
  ): Promise<string> {
    const response = await this.post(
      basePath,
      { ...scope, ...(dialogId ? { dialogId } : {}), ...(dialogId && target ? { target } : {}) },
      accessToken,
      90_000,
      changed,
    );
    if (response.status !== 201 && response.status !== 200) {
      if (response.status === 409) {
        const body: unknown = await response.json().catch(() => null);
        if (
          typeof body === 'object' &&
          body !== null &&
          'code' in body &&
          body.code === 'browser_session_busy'
        )
          throw new BrowserTestSessionBusyError();
        if (
          typeof body === 'object' &&
          body !== null &&
          'code' in body &&
          body.code === 'cloud_network_unavailable'
        )
          throw new CloudNetworkUnavailableError();
      }
      if (response.status === 503) {
        const body: unknown = await response.json().catch(() => null);
        if (
          typeof body === 'object' &&
          body !== null &&
          'code' in body &&
          body.code === 'gologin_api_limit_reached'
        )
          throw new GoLoginApiLimitError();
        if (
          typeof body === 'object' &&
          body !== null &&
          'code' in body &&
          body.code === 'gologin_profile_limit_reached'
        )
          throw new GoLoginProfileLimitError();
      }
      throw new Error('Browsersitzung nicht verfügbar');
    }
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('id' in body) ||
      typeof body.id !== 'string' ||
      !uuidPattern.test(body.id)
    )
      throw new Error('Ungültige Browsersitzung');
    return body.id;
  }

  async identify(
    scope: BrowserTestScope,
    sessionId: string,
    accessToken: string,
    allowPending = false,
  ): Promise<ConfirmedVintedAccount | null> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'identify'),
      scope,
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    await this.assertCloudPresence(scope, response);
    if (response.status === 422) {
      const body: unknown = await response.json().catch(() => null);
      if (
        typeof body === 'object' &&
        body !== null &&
        'code' in body &&
        body.code === 'vinted_interaction_required'
      )
        throw new VintedInteractionRequiredError();
      if (
        typeof body === 'object' &&
        body !== null &&
        'code' in body &&
        body.code === 'vinted_login_pending'
      )
        throw new VintedLoginPendingError();
      if (
        typeof body === 'object' &&
        body !== null &&
        'code' in body &&
        body.code === 'vinted_login_rejected'
      )
        throw new VintedLoginRejectedError();
      if (
        typeof body === 'object' &&
        body !== null &&
        'code' in body &&
        body.code === 'vinted_verification_required'
      )
        throw new VintedVerificationRequiredError();
      if (allowPending) return null;
    }
    if (!response.ok) throw new Error('Vinted-Anmeldung konnte nicht bestätigt werden');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('workspaceId' in body) ||
      body.workspaceId !== scope.workspaceId ||
      !('connectionId' in body) ||
      body.connectionId !== scope.connectionId ||
      !('externalAccountId' in body) ||
      typeof body.externalAccountId !== 'string' ||
      !/^[1-9][0-9]{0,31}$/.test(body.externalAccountId) ||
      !('username' in body) ||
      typeof body.username !== 'string' ||
      !body.username.trim() ||
      body.username.length > 120
    )
      throw new Error('Ungültige Vinted-Kontobestätigung');
    return { externalAccountId: body.externalAccountId, username: body.username };
  }

  async login(
    scope: BrowserTestScope,
    sessionId: string,
    credentials: VintedLoginCredentials,
    accessToken: string,
  ): Promise<VintedLoginResult> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'login'),
      { ...scope, credentials },
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    if (!response.ok) throw new Error('Anmeldung konnte nicht bestätigt werden');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      (body.status !== 'submitted' &&
        body.status !== 'interaction_required' &&
        body.status !== 'form_unavailable' &&
        body.status !== 'submission_unconfirmed' &&
        body.status !== 'already_authenticated' &&
        body.status !== 'verification_required')
    )
      throw new Error('Ungültige Anmeldeantwort');
    return body.status;
  }

  async register(
    scope: BrowserTestScope,
    sessionId: string,
    registration: VintedRegistrationDetails,
    accessToken: string,
  ): Promise<VintedRegistrationResult> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'register'),
      { ...scope, registration },
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    if (!response.ok) throw new Error('Registrierung konnte nicht bestätigt werden');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      (body.status !== 'submitted' &&
        body.status !== 'interaction_required' &&
        body.status !== 'form_unavailable' &&
        body.status !== 'submission_unconfirmed' &&
        body.status !== 'already_authenticated')
    )
      throw new Error('Ungültige Registrierungsantwort');
    return body.status;
  }

  async frame(scope: BrowserTestScope, sessionId: string, accessToken: string): Promise<Blob> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'frame'),
      scope,
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    if (!response.ok || response.headers.get('content-type') !== 'image/jpeg')
      throw new Error('Browserbild nicht verfügbar');
    const blob = await response.blob();
    if (blob.size < 4 || blob.size > frameLimit) throw new Error('Browserbild ist ungültig');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (
      bytes[0] !== 0xff ||
      bytes[1] !== 0xd8 ||
      bytes[bytes.length - 2] !== 0xff ||
      bytes[bytes.length - 1] !== 0xd9
    )
      throw new Error('Browserbild ist ungültig');
    return blob;
  }

  async verify(
    scope: BrowserTestScope,
    sessionId: string,
    code: string,
    accessToken: string,
  ): Promise<VintedVerificationResult> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'verify'),
      { ...scope, code },
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    await this.assertCloudPresence(scope, response);
    if (!response.ok) throw new Error('Bestätigungscode konnte nicht gesendet werden');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      (body.status !== 'submitted' &&
        body.status !== 'form_unavailable' &&
        body.status !== 'interaction_required' &&
        body.status !== 'submission_unconfirmed')
    )
      throw new Error('Ungültige Bestätigungsantwort');
    return body.status;
  }

  async registrationStep(
    scope: BrowserTestScope,
    sessionId: string,
    step: VintedRegistrationStep,
    value: string,
    accessToken: string,
  ): Promise<VintedRegistrationStepResult> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'registration-step'),
      { ...scope, step, value },
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    if (!response.ok) throw new Error('Registrierungsschritt konnte nicht gesendet werden');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      (body.status !== 'submitted' &&
        body.status !== 'filled' &&
        body.status !== 'form_unavailable' &&
        body.status !== 'interaction_required' &&
        body.status !== 'submission_unconfirmed')
    )
      throw new Error('Ungültige Antwort zum Registrierungsschritt');
    return body.status;
  }

  async input(
    scope: BrowserTestScope,
    sessionId: string,
    input: BrowserTestInput,
    accessToken: string,
  ): Promise<void> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'input'),
      { ...scope, input },
      accessToken,
    );
    if (response.status === 410) throw new BrowserTestSessionEndedError();
    if (response.status === 403) throw new BrowserTestInputDeniedError();
    if (!response.ok) throw new Error('Eingabe konnte nicht bestätigt werden');
  }

  async close(scope: BrowserTestScope, sessionId: string, accessToken: string): Promise<void> {
    const response = await this.post(
      this.sessionPath(scope, sessionId, 'close'),
      scope,
      accessToken,
    );
    if (scope.cloudSetupId && response.ok) {
      parseCloudSetupView(await response.json(), { ...scope, setupId: scope.cloudSetupId });
      return;
    }
    if (response.status !== 204) throw new Error('Browser-Stopp konnte nicht bestätigt werden');
  }

  async completeCloud(scope: BrowserTestScope, accessToken: string): Promise<CloudSetupView> {
    if (!scope.cloudSetupId) throw new Error('Cloud-Einrichtung fehlt');
    try {
      const response = await this.post(this.sessionPath(scope, '', 'complete'), scope, accessToken);
      if (!response.ok) throw new Error('Cloud-Abschluss ausstehend');
      const setup = parseCloudSetupView(await response.json(), {
        ...scope,
        setupId: scope.cloudSetupId,
      });
      if (setup.state !== 'completed') throw new Error('Cloud-Abschluss ausstehend');
      return setup;
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      const response = await this.post(this.sessionPath(scope, '', 'read'), scope, accessToken);
      if (response.ok) {
        const setup = parseCloudSetupView(await response.json(), {
          ...scope,
          setupId: scope.cloudSetupId,
        });
        if (setup.state === 'completed') return setup;
      }
      throw new Error(
        'Cloud konnte noch nicht aktiviert werden. Beende laufende lokale Aktionen und versuche den Abschluss erneut.',
        { cause: error },
      );
    }
  }

  private sessionPath(scope: BrowserTestScope, sessionId: string, action: string): string {
    if (scope.cloudSetupId) {
      if (!uuidPattern.test(scope.cloudSetupId)) throw new Error('Ungültige Cloud-Einrichtung');
      return `/marketplace-browser/cloud-setups/${scope.cloudSetupId}/${action === 'close' ? 'cancel' : action}`;
    }
    return `${basePath}/${sessionId}/${action}`;
  }

  async deleteConnection(scope: BrowserTestScope, accessToken: string): Promise<void> {
    if ((await this.available()).outdated) throw new MarketplaceWorkerOutdatedError();
    const response = await this.post('/marketplace-browser/connections/delete', scope, accessToken);
    if (response.status !== 204) throw new MarketplaceConnectionRemovalError();
  }

  async syncConnection(
    scope: BrowserTestScope,
    accessToken: string,
    onProgress?: (progress: MarketplaceSyncProgress) => void,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/connections/sync/start',
        scope,
        accessToken,
        15_000,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new MarketplaceImportError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (response.status !== 202) throw new MarketplaceImportError();
    const started: unknown = await response.json();
    if (
      typeof started !== 'object' ||
      started === null ||
      !('id' in started) ||
      typeof started.id !== 'string' ||
      !uuidPattern.test(started.id)
    )
      throw new MarketplaceImportError();
    onProgress?.({ id: started.id, state: 'queued', stage: null, errorCode: null });
    let failedPolls = 0;
    for (let attempt = 0; attempt < 660; attempt++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
      try {
        response = await this.post(
          '/marketplace-browser/connections/sync/status',
          { ...scope, operationId: started.id },
          accessToken,
          15_000,
        );
        if (!response.ok) throw new Error('Status nicht verfügbar');
        const value: unknown = await response.json();
        if (
          typeof value !== 'object' ||
          value === null ||
          !('id' in value) ||
          value.id !== started.id ||
          !('state' in value) ||
          !['queued', 'running', 'succeeded', 'failed'].includes(String(value.state))
        )
          throw new Error('Auftragsstatus ungültig');
        const rawStageProgress =
          'stageProgress' in value &&
          value.stageProgress &&
          typeof value.stageProgress === 'object' &&
          !Array.isArray(value.stageProgress)
            ? (value.stageProgress as Record<string, unknown>)
            : null;
        const stageProgress =
          rawStageProgress &&
          typeof rawStageProgress['current'] === 'number' &&
          Number.isSafeInteger(rawStageProgress['current']) &&
          rawStageProgress['current'] >= 0
            ? {
                current: rawStageProgress['current'],
                total:
                  typeof rawStageProgress['total'] === 'number' &&
                  Number.isSafeInteger(rawStageProgress['total']) &&
                  rawStageProgress['total'] >= 0
                    ? rawStageProgress['total']
                    : null,
              }
            : null;
        const progress: MarketplaceSyncProgress = {
          id: started.id,
          state: value.state as MarketplaceSyncProgress['state'],
          stage:
            'stage' in value && typeof value.stage === 'string'
              ? (value.stage as MarketplaceSyncProgress['stage'])
              : null,
          ...(stageProgress ? { stageProgress } : {}),
          errorCode:
            'errorCode' in value && typeof value.errorCode === 'string' ? value.errorCode : null,
          ...('sourceResults' in value
            ? { sourceResults: parseMarketplaceSyncSourceResults(value.sourceResults) }
            : {}),
        };
        onProgress?.(progress);
        if (progress.state === 'succeeded') return;
        if (progress.state === 'failed')
          throw new MarketplaceImportError(progress.errorCode ?? undefined);
        failedPolls = 0;
      } catch (error) {
        if (error instanceof MarketplaceImportError) throw error;
        if (++failedPolls >= 3) throw new MarketplaceImportError();
      }
    }
    throw new MarketplaceImportError('interrupted');
  }

  async readConversation(
    scope: AccountScope,
    conversationId: string,
    accessToken: string,
    isAbandoned?: () => boolean,
  ): Promise<string> {
    if (!uuidPattern.test(conversationId)) throw new MarketplaceImportError('messages');
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/conversations/read',
        { ...scope, conversationId },
        accessToken,
        undefined,
        undefined,
        isAbandoned,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new MarketplaceImportError('messages');
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    let result: unknown;
    try {
      result = await response.json();
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new MarketplaceImportError('messages');
    }
    if (
      response.status === 429 ||
      (response.status === 409 &&
        result &&
        typeof result === 'object' &&
        'code' in result &&
        result.code === 'browser_session_busy')
    )
      throw new MarketplaceCloudAccountBusyError();
    if (!response.ok) throw new MarketplaceImportError('messages');
    if (
      !result ||
      typeof result !== 'object' ||
      !('conversationId' in result) ||
      result.conversationId !== conversationId ||
      !('observedAt' in result) ||
      typeof result.observedAt !== 'string' ||
      !Number.isFinite(Date.parse(result.observedAt))
    )
      throw new MarketplaceImportError('messages');
    return result.observedAt;
  }

  /** Fordert im Cloud-Browser den Versandschein eines Verkaufs an oder holt den vorhandenen ab. */
  async requestShippingLabel(
    scope: AccountScope,
    saleId: string,
    accessToken: string,
  ): Promise<VintedShippingLabelRequestResult> {
    if (!uuidPattern.test(saleId)) throw new Error('Dieser Verkauf ist nicht bekannt.');
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/shipping-labels/request',
        { ...scope, saleId },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Der Cloud-Browser ist nicht erreichbar. Versuche es erneut.', {
        cause: error,
      });
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    let result: unknown;
    try {
      result = await response.json();
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      result = null;
    }
    const value =
      result && typeof result === 'object' && !Array.isArray(result)
        ? (result as Record<string, unknown>)
        : {};
    if (
      response.status === 429 ||
      (response.status === 409 && value['code'] === 'browser_session_busy')
    )
      throw new MarketplaceCloudAccountBusyError();
    if (response.status === 403)
      throw new Error('Dieser Verkauf gehört nicht zum gewählten Cloud-Konto.');
    if (response.status === 503)
      throw new Error('Versandscheine sind für dieses Konto noch nicht freigeschaltet.');
    if (!response.ok || typeof value['requested'] !== 'boolean')
      throw new Error('Der Versandschein konnte nicht abgerufen werden. Versuche es erneut.');
    const requested = value['requested'];
    if (value['outcome'] === 'ready') return { outcome: 'ready', requested };
    if (value['outcome'] === 'pending') return { outcome: 'pending', requested };
    if (value['outcome'] === 'failed' && typeof value['errorCode'] === 'string')
      return { outcome: 'failed', requested, errorCode: value['errorCode'] };
    throw new Error('Der Versandschein konnte nicht abgerufen werden. Versuche es erneut.');
  }

  private async assertCloudPresence(scope: BrowserTestScope, response: Response): Promise<void> {
    if (response.status !== 409 || !scope.cloudSetupId) return;
    const failure: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (
      failure &&
      typeof failure === 'object' &&
      'code' in failure &&
      failure.code === 'cloud_setup_presence_required'
    )
      throw new CloudSetupPresenceRequiredError();
  }

  private post(
    path: string,
    body: unknown,
    accessToken: string,
    timeoutMs = 90_000,
    changed?: (action: VintedAccountAction) => void,
    isAbandoned?: () => boolean,
  ): Promise<Response> {
    if (
      vintedAccountActionKind(path) &&
      (path !== basePath || (body && typeof body === 'object' && 'dialogId' in body))
    )
      return runVintedAccountAction(
        path,
        body,
        accessToken,
        changed,
        async () => {
          const { data, error } = await this.supabase.client.auth.getSession();
          if (error) throw error;
          return data.session?.access_token ?? null;
        },
        isAbandoned,
      );
    if (body && typeof body === 'object' && 'cloudSetupId' in body) {
      const { cloudSetupId: _setupId, ...request } = body;
      body = request;
    }
    return fetch(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
}
