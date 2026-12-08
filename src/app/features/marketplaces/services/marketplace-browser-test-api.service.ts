import { parseVintedTransferSource } from '../../../../../supabase/functions/_shared/kleinanzeigen-listing-validation.mjs';
import type { VintedShippingLabelRequestResult } from '../models/vinted-shipping-label';
import {
  runVintedAccountAction,
  vintedAccountActionKind,
  VintedAccountActionRejectedError,
} from './vinted-account-action-transport';
import type { VintedListingEditIntent } from '../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import type { VintedAccountAction } from '../models/vinted-account-action';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  parseVintedProfileDetails,
  parseVintedProfileOptions,
  type VintedProfileChanges,
  type VintedProfileDetails,
  type VintedProfileOption,
} from '../models/vinted-profile-edit.models';
import type { VintedListingPhotoArrangement } from '../models/vinted-listing-edit-form';
import {
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  type VintedListingCategoryFields,
  type VintedListingCurrentContent,
} from '../models/vinted-listing-category-fields';
import type { VintedListingContent } from '../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import type { AccountScope } from '../models/marketplace.models';
import { parseCloudSetupView, type CloudSetupView } from '../models/marketplace-cloud-setup';

export interface BrowserTestScope extends AccountScope {
  cloudSetupId?: string;
}
import type { VintedListingReadResult } from '../models/vinted-listing-description';
import {
  parseMarketplaceSyncSourceResults,
  type MarketplaceSyncSourceResults,
} from '../models/marketplace-sync-results';

function listingEditSnapshotForRequest(snapshot: VintedListingEditIntent['base']) {
  if (!snapshot) return null;
  const { aiPhoto: _contentAiPhoto, ...content } = snapshot.content;
  const { aiPhoto: _schemaAiPhoto, ...schema } = snapshot.schema;
  return { content, schema, photoUrls: snapshot.photoUrls };
}

export type BrowserTestInput =
  | { kind: 'click'; x: number; y: number }
  | { kind: 'drag'; points: BrowserDragPoint[] }
  | { kind: 'type'; value: string }
  | { kind: 'press'; key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' };

export interface BrowserDragPoint {
  x: number;
  y: number;
  elapsedMs: number;
}

export interface BrowserTestAvailability {
  available: boolean;
  readOnly: boolean;
  outdated?: boolean;
  dragSupported?: boolean;
  listingPublishingEnabled?: boolean;
}

export interface ConfirmedVintedAccount {
  readonly externalAccountId: string;
  readonly username: string;
}

export interface VintedLoginCredentials {
  username: string;
  password: string;
}

/** Angaben für ein neues, eigenes Vinted-Konto; Flipbase speichert sie nicht. */
export interface VintedRegistrationDetails {
  username: string;
  email: string;
  password: string;
  termsAccepted: true;
}

export type VintedRegistrationResult =
  | 'submitted'
  | 'form_unavailable'
  | 'submission_unconfirmed'
  | 'interaction_required'
  | 'already_authenticated';

export interface VintedListingEditFields {
  title: string;
  description: string;
  price: string;
}

export interface MarketplaceSyncProgress {
  id: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed';
  stage:
    | 'browser'
    | 'profile'
    | 'publications'
    | 'conversations'
    | 'sales'
    | 'persist'
    | 'cleanup'
    | null;
  errorCode: string | null;
  sourceResults?: MarketplaceSyncSourceResults;
}

export class VintedEditUnconfirmedError extends Error {
  constructor(subject: 'Artikel' | 'Profil' = 'Artikel') {
    super(
      `Vinted hat die Änderung nicht eindeutig bestätigt. Prüfe ${subject === 'Profil' ? 'Dein Profil' : 'den Artikel'} bei Vinted, bevor Du erneut speicherst.`,
    );
  }
}

/** Das Inserat wurde bei Vinted geändert, nachdem Flipbase es gelesen hat; nichts wurde gespeichert. */
export class VintedListingChangedError extends Error {
  constructor() {
    super(
      'Das Inserat wurde inzwischen bei Vinted geändert. Es wurde nichts gespeichert. Lade den aktuellen Stand und trage Deine Änderungen erneut ein.',
    );
  }
}

/** Die Aktion brach ab, bevor bei Vinted gespeichert wurde; dort ist nichts geändert. */
export class VintedListingNotSavedError extends Error {
  constructor() {
    super(
      'Die Änderung wurde nicht gespeichert – bei Vinted ist alles unverändert. Versuch es bitte noch einmal.',
    );
  }
}

/** Der Cloud-Browser des Kontos ist gerade belegt, etwa durch die Synchronisierung. */
export class MarketplaceCloudAccountBusyError extends Error {
  constructor() {
    super('Das Cloud-Konto wird gerade verwendet. Versuche die Aktualisierung gleich erneut.');
    this.name = 'MarketplaceCloudAccountBusyError';
  }
}

/** Für das Konto läuft bereits eine Browseraktion; die Änderung wurde gar nicht begonnen. */
export class VintedAccountBusyError extends Error {
  constructor() {
    super(
      'Für dieses Konto läuft gerade eine andere Aktion, zum Beispiel die Synchronisierung. Es wurde nichts gespeichert. Versuch es gleich noch einmal.',
    );
  }
}

export class VintedListingRelistingLockedError extends Error {
  constructor() {
    super('Dieses Inserat wird gerade relistet. Warte, bis der Auftrag abgeschlossen ist.');
  }
}

async function assertListingNotRelisting(response: Response): Promise<void> {
  if (response.status !== 409) return;
  const failure: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  if (
    failure &&
    typeof failure === 'object' &&
    'code' in failure &&
    failure.code === 'vinted_listing_relisting_locked'
  )
    throw new VintedListingRelistingLockedError();
}

export class VintedListingPriceChangedError extends VintedListingChangedError {
  constructor(readonly priceCents: number) {
    super();
    this.message =
      'Bei Vinted beträgt der Preis inzwischen ' +
      (priceCents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }) +
      '. Prüfe Deinen neuen Preis und speichere erneut.';
  }
}

export class VintedProfileConflictError extends Error {
  constructor(
    message = 'Dein Profiltext hat sich bei Vinted geändert. Lade die Kontodaten neu, bevor Du speicherst.',
  ) {
    super(message);
  }
}

export type VintedLoginResult =
  | 'submitted'
  | 'form_unavailable'
  | 'submission_unconfirmed'
  | 'interaction_required'
  | 'already_authenticated'
  | 'verification_required';

export class BrowserTestSessionEndedError extends Error {
  constructor() {
    super('Browsersitzung wurde beendet');
  }
}

export class BrowserTestSessionBusyError extends Error {
  constructor() {
    super(
      'Der Browser ist gerade durch eine andere Aktion belegt oder wird beendet. Versuche es gleich erneut.',
    );
  }
}

export class CloudNetworkUnavailableError extends Error {
  constructor() {
    super(
      'Die Cloud-Verbindung dieses Kontos ist nicht verfügbar. Prüfe die Cloud-IP und ihre Laufzeit.',
    );
  }
}

export class GoLoginApiLimitError extends Error {
  constructor() {
    super(
      'GoLogin meldet: Das kostenlose API-Anfragelimit dieses Schlüssels ist erreicht. Prüfe im GoLogin-Bereich „API & MCP“, welche API-Nutzung Dein Testzugang erlaubt. Die Vinted-Anmeldung wurde nicht gestartet.',
    );
  }
}

export class GoLoginProfileLimitError extends Error {
  constructor() {
    super(
      'Die maximale Zahl Deiner GoLogin-Profile ist erreicht. Lösche zuerst ein nicht mehr benötigtes Konto oder prüfe Dein Profilkontingent bei GoLogin. Die Vinted-Anmeldung wurde nicht gestartet.',
    );
  }
}

export class VintedLoginRejectedError extends Error {
  constructor() {
    super(
      'Vinted hat die Zugangsdaten abgelehnt. Prüfe Mitgliedsname oder E-Mail und Passwort und melde Dich erneut an.',
    );
  }
}

export class VintedLoginPendingError extends Error {
  constructor() {
    super('Vinted zeigt weiterhin das Anmeldeformular.');
  }
}

export class VintedVerificationRequiredError extends Error {
  constructor() {
    super('Vinted verlangt einen Bestätigungscode.');
  }
}

export class VintedInteractionRequiredError extends Error {
  constructor() {
    super('Vinted verlangt eine manuelle Mensch-Prüfung.');
  }
}

export class MarketplaceConnectionRemovalError extends Error {
  constructor() {
    super(
      'Das Konto konnte noch nicht vollständig gelöscht werden. Eine laufende Sitzung wird beendet oder das Browserprofil muss geprüft werden. Versuche es erneut.',
    );
  }
}

export class MarketplaceWorkerOutdatedError extends Error {
  constructor() {
    super('Der Browserdienst muss aktualisiert werden. Bitte versuche es danach erneut.');
  }
}

export class MarketplaceImportError extends Error {
  constructor(stage?: string) {
    if (stage === 'identity') {
      super(
        'Vinted bestätigt Deine Anmeldung nicht mehr. Öffne die Vinted-Anmeldung und melde Dich für dieses Konto erneut an.',
      );
      return;
    }
    const stageNames = new Map([
      ['navigation', 'beim Öffnen von Vinted'],
      ['profile', 'beim Lesen des Profils'],
      ['publications', 'beim Lesen der Inserate'],
      ['conversations', 'beim Lesen der Gesprächsliste'],
      ['messages', 'beim Lesen eines Gesprächsverlaufs'],
      ['transaction', 'beim Lesen einer Bestellung'],
      ['parse', 'beim Verarbeiten der Vinted-Daten'],
      ['browser', 'beim Start des Browsers'],
      ['sales', 'beim Abgleich der Verkäufe'],
      ['persist', 'beim Speichern der Kontodaten'],
      ['cleanup', 'beim Beenden des Browsers'],
      ['access', 'bei der erneuten Rechteprüfung'],
      ['interrupted', 'durch eine Unterbrechung des Browserdienstes'],
    ]);
    const detail = stage ? stageNames.get(stage) : undefined;
    super(
      detail
        ? `Die Aktualisierung ist ${detail} fehlgeschlagen. Bitte versuche es später erneut.`
        : 'Die Vinted-Daten konnten nicht vollständig aktualisiert werden. Prüfe die Verbindung und versuche es später erneut.',
    );
  }
}

/** Was Vinted nach dem Absenden einer Registrierung verlangt. */
export type VintedRegistrationStep = 'code' | 'phone_number';
export type VintedRegistrationStepResult =
  'submitted' | 'filled' | 'interaction_required' | 'form_unavailable' | 'submission_unconfirmed';

export type VintedVerificationResult =
  'submitted' | 'form_unavailable' | 'submission_unconfirmed' | 'interaction_required';

const basePath = '/marketplace-browser/sessions';
/** Feste Vinted-Seite, die eine Kontositzung nach dem Öffnen anzeigt; nie eine freie Adresse. */
export type BrowserSessionTarget = 'wallet_payout' | 'username_change';
const frameLimit = 512 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable({ providedIn: 'root' })
export class MarketplaceBrowserTestApiService {
  private readonly supabase = inject(SupabaseService);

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
  async saveListingIntent(
    scope: AccountScope,
    entryId: string,
    intent: VintedListingEditIntent,
    accessToken: string,
  ): Promise<void> {
    const response = await this.post(
      '/marketplace-browser/listings/edit/intent',
      {
        ...scope,
        entryId,
        intent: {
          base: listingEditSnapshotForRequest(intent.base),
          fields: intent.fields,
          initialFields: intent.initialFields,
          categoryEdit: listingEditSnapshotForRequest(intent.categoryEdit),
          extras: intent.extras,
          photos: intent.photos,
        },
      },
      accessToken,
    );
    await assertListingNotRelisting(response);
    if (response.status === 400)
      throw new Error(
        'Flipbase hat die Änderung abgelehnt. Es wurde kein Auftrag gestartet. Lade das Inserat neu und versuche es erneut.',
      );
    if (!response.ok) throw new VintedEditUnconfirmedError();
    const result: unknown = await response.json();
    if (result && typeof result === 'object' && 'status' in result && result.status === 'conflict')
      throw new VintedListingChangedError();
    if (
      !result ||
      typeof result !== 'object' ||
      !('status' in result) ||
      result.status !== 'confirmed'
    )
      throw new VintedEditUnconfirmedError();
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
        const progress: MarketplaceSyncProgress = {
          id: started.id,
          state: value.state as MarketplaceSyncProgress['state'],
          stage:
            'stage' in value && typeof value.stage === 'string'
              ? (value.stage as MarketplaceSyncProgress['stage'])
              : null,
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
  ): Promise<string> {
    if (!uuidPattern.test(conversationId)) throw new MarketplaceImportError('messages');
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/conversations/read',
        { ...scope, conversationId },
        accessToken,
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

  async readListingEdit(
    scope: BrowserTestScope,
    entryId: string,
    accessToken: string,
  ): Promise<VintedListingEditFields> {
    return (await this.readListingData(scope, entryId, accessToken)).fields;
  }

  async readListingCategory(
    scope: AccountScope,
    categoryId: number,
    accessToken: string,
    categoryLabel?: string,
  ): Promise<VintedListingCategoryFields> {
    if (!Number.isSafeInteger(categoryId) || categoryId < 1 || categoryId > 2147483647)
      throw new Error('Wähle eine gültige Vinted-Kategorie aus.');
    const response = await this.post(
      '/marketplace-browser/listings/category/read',
      {
        workspaceId: scope.workspaceId,
        connectionId: scope.connectionId,
        categoryId,
        ...(categoryLabel ? { categoryLabel } : {}),
      },
      accessToken,
    );
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok)
      throw new Error(
        'Die Vinted-Auswahl konnte nicht geladen werden. Prüfe die Kontoverbindung und versuche es erneut.',
      );
    const body: unknown = await response.json();
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !('fields' in body)
    )
      throw new Error('Die Vinted-Auswahl lieferte ungültige Daten.');
    return parseVintedListingCategoryFields(body.fields, categoryId);
  }

  async deleteListing(scope: AccountScope, entryId: string, accessToken: string): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/delete',
        {
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          entryId,
        },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.', {
        cause: error,
      });
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (response.status === 502)
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.');
    if (!response.ok) throw new Error('Das Inserat konnte nicht gelöscht werden.');
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.', {
        cause: error,
      });
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (key) => !['status', 'cleanup', 'cache', 'noWriteNeeded'].includes(key),
      ) ||
      !('status' in body) ||
      body.status !== 'confirmed' ||
      ('noWriteNeeded' in body && body.noWriteNeeded !== true) ||
      ('cleanup' in body && body.cleanup !== 'pending') ||
      ('cache' in body && body.cache !== 'pending')
    )
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.');
  }

  /**
   * Vollständiger Iststand eines bestehenden Inserats. Welches Vinted-Inserat zum Eintrag gehört,
   * bestimmt allein der Server; die App kennt dessen Vinted-Kennung nicht und prüft das Konto.
   */
  async readListingContent(
    scope: AccountScope,
    entryId: string,
    expectedAccountId: string,
    accessToken: string,
  ): Promise<VintedListingCurrentContent> {
    const response = await this.post(
      '/marketplace-browser/listings/content/read',
      { workspaceId: scope.workspaceId, connectionId: scope.connectionId, entryId },
      accessToken,
    );
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok)
      throw new Error(
        'Das Vinted-Inserat konnte nicht gelesen werden. Prüfe die Kontoverbindung und versuche es erneut.',
      );
    const body: unknown = await response.json();
    try {
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !('listing' in body) ||
        !body.listing ||
        typeof body.listing !== 'object' ||
        !('externalId' in body.listing) ||
        typeof body.listing.externalId !== 'string'
      )
        throw new Error();
      return parseVintedListingCurrentContent(
        body.listing,
        expectedAccountId,
        body.listing.externalId,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Das Vinted-Inserat lieferte ungültige Daten.', { cause: error });
    }
  }

  async readSoldListingSource(
    scope: AccountScope,
    saleId: string,
    itemId: string,
    accountId: string,
    accessToken: string,
  ) {
    let actionId = '';
    const response = await this.post(
      '/marketplace-browser/listings/content/read',
      { ...scope, entryId: saleId, saleItemId: itemId },
      accessToken,
      90_000,
      (action) => {
        actionId = action.id;
      },
    );
    if (!response.ok)
      throw new Error(
        'Der verkaufte Artikel konnte bei Vinted nicht gelesen werden. Versuche es erneut.',
      );
    const body: unknown = await response.json();
    const source =
      body && typeof body === 'object' && 'source' in body
        ? parseVintedTransferSource(body.source, accountId, itemId)
        : null;
    if (!source || !actionId)
      throw new Error('Vinted lieferte keinen gültigen Lesebeleg für diesen Artikel.');
    return { source, actionId };
  }

  async readListingData(
    scope: BrowserTestScope,
    entryId: string,
    accessToken: string,
  ): Promise<VintedListingReadResult> {
    const response = await this.post(
      '/marketplace-browser/listings/edit/read',
      { ...scope, entryId },
      accessToken,
    );
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new Error('Das Vinted-Formular konnte nicht geladen werden.');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('fields' in body) ||
      typeof body.fields !== 'object' ||
      body.fields === null ||
      !('title' in body.fields) ||
      typeof body.fields.title !== 'string' ||
      !('description' in body.fields) ||
      typeof body.fields.description !== 'string' ||
      !('price' in body.fields) ||
      typeof body.fields.price !== 'string'
    )
      throw new Error('Das Vinted-Formular lieferte ungültige Daten.');
    return {
      fields: {
        title: body.fields.title,
        description: body.fields.description,
        price: body.fields.price,
      },
      cacheState: 'cache' in body && body.cache === 'pending' ? 'pending' : 'unconfirmed',
    };
  }

  async saveListingPrice(
    scope: AccountScope,
    entryId: string,
    expectedPriceCents: number,
    priceCents: number,
    accessToken: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/price/save',
        {
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          entryId,
          expectedPriceCents,
          priceCents,
        },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (response.status === 429) throw new VintedAccountBusyError();
    const body: unknown = await response.json().catch(() => null);
    const status = body && typeof body === 'object' && 'status' in body ? body.status : null;
    // Die automatische Nachprüfung fand weiter den Ausgangspreis; ein neuer Versuch ist sicher.
    if (response.status === 409 && status === 'failed') throw new VintedListingNotSavedError();
    if (!response.ok) throw new VintedEditUnconfirmedError();
    if (
      status === 'conflict' &&
      body &&
      typeof body === 'object' &&
      'priceCents' in body &&
      typeof body.priceCents === 'number' &&
      Number.isSafeInteger(body.priceCents) &&
      body.priceCents > 0 &&
      body.priceCents <= 99_999_999
    )
      throw new VintedListingPriceChangedError(body.priceCents);
    if (status !== 'confirmed') throw new VintedEditUnconfirmedError();
  }

  async saveListingEdit(
    scope: BrowserTestScope,
    entryId: string,
    fields: VintedListingEditFields,
    accessToken: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/edit/save',
        { ...scope, entryId, fields },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (!response.ok) throw new VintedEditUnconfirmedError();
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      body.status !== 'confirmed'
    )
      throw new VintedEditUnconfirmedError();
  }

  /**
   * Speichert geänderte Angaben eines bestehenden Inserats bei Vinted. Die Kategorie bleibt
   * unverändert. Mit `photos` werden vorhandene Fotos entfernt oder umsortiert; neue Fotos sind
   * nicht möglich. Erfolg gilt nur nach erneutem Abruf beim Anbieter.
   */
  async saveListingContent(
    scope: AccountScope,
    entryId: string,
    base: VintedListingContent,
    content: VintedListingContent,
    accessToken: string,
    photos?: VintedListingPhotoArrangement,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/content/save',
        {
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          entryId,
          base,
          content,
          ...(photos
            ? {
                photos: {
                  base: photos.base,
                  desired: photos.desired,
                  ...(photos.crops ? { crops: photos.crops } : {}),
                },
              }
            : {}),
        },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (response.status === 400)
      throw new Error('Die Angaben sind unvollständig. Prüfe Titel, Beschreibung und Preis.');
    if (!response.ok) {
      // Nur diese Antworten belegen, dass bei Vinted nichts geändert wurde; alles andere bleibt offen.
      const code = await response
        .json()
        .then((failure: unknown) =>
          typeof failure === 'object' && failure !== null && 'code' in failure
            ? failure.code
            : null,
        )
        .catch(() => null);
      if (code === 'vinted_listing_not_saved') throw new VintedListingNotSavedError();
      if (code === 'browser_session_busy' || response.status === 429)
        throw new VintedAccountBusyError();
      throw new VintedEditUnconfirmedError();
    }
    const body: unknown = await response.json();
    const status =
      typeof body === 'object' && body !== null && 'status' in body ? body.status : null;
    if (status === 'conflict') throw new VintedListingChangedError();
    if (status !== 'confirmed') throw new VintedEditUnconfirmedError();
  }

  async readProfileAbout(scope: BrowserTestScope, accessToken: string): Promise<string> {
    const response = await this.post('/marketplace-browser/profile/edit/read', scope, accessToken);
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new Error('Das Vinted-Profilformular konnte nicht geladen werden.');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('about' in body) ||
      typeof body.about !== 'string'
    )
      throw new Error('Das Vinted-Profilformular lieferte ungültige Daten.');
    return body.about;
  }

  async readProfileDetails(
    scope: BrowserTestScope,
    accessToken: string,
  ): Promise<VintedProfileDetails> {
    const response = await this.post(
      '/marketplace-browser/profile/details/read',
      scope,
      accessToken,
    );
    if (response.status === 404 || response.status === 503)
      throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new Error('Die Profildaten konnten nicht geladen werden.');
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('profile' in body))
      throw new Error('Ungültige Profildaten.');
    return parseVintedProfileDetails(body.profile);
  }

  async searchProfileCities(
    scope: BrowserTestScope,
    query: string,
    accessToken: string,
  ): Promise<VintedProfileOption[]> {
    const response = await this.post(
      '/marketplace-browser/profile/cities/read',
      { ...scope, query },
      accessToken,
    );
    if (!response.ok) throw new Error('Die Städte konnten nicht geladen werden.');
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('cities' in body))
      throw new Error('Ungültige Stadtauswahl.');
    return parseVintedProfileOptions(body.cities, true);
  }

  async saveProfileDetails(
    scope: BrowserTestScope,
    changes: VintedProfileChanges,
    expected: VintedProfileDetails,
    accessToken: string,
  ): Promise<{ profile: VintedProfileDetails; cachePending: boolean }> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/profile/details/save',
        { ...scope, changes, expected },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError('Profil');
    }
    if (response.status === 404 || response.status === 503)
      throw new MarketplaceWorkerOutdatedError();
    if (response.status === 429) throw new VintedAccountBusyError();
    if (!response.ok) throw new VintedEditUnconfirmedError('Profil');
    try {
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('status' in body))
        throw new VintedEditUnconfirmedError('Profil');
      if (body.status === 'conflict')
        throw new VintedProfileConflictError(
          'Dein Profil hat sich bei Vinted geändert. Lade die Profildaten neu, bevor Du speicherst.',
        );
      if (body.status !== 'confirmed' || !('profile' in body))
        throw new VintedEditUnconfirmedError('Profil');
      const profile = parseVintedProfileDetails(body.profile);
      if (
        profile.about !== changes.about ||
        profile.city !== changes.city ||
        profile.showCity !== changes.showCity ||
        profile.language !== changes.language ||
        (changes.photo && (!profile.imageUrl || profile.imageUrl === expected.imageUrl))
      )
        throw new VintedEditUnconfirmedError('Profil');
      return { profile, cachePending: 'cache' in body && body.cache === 'pending' };
    } catch (error) {
      if (error instanceof VintedProfileConflictError) throw error;
      throw new VintedEditUnconfirmedError('Profil');
    }
  }

  async saveProfileAbout(
    scope: BrowserTestScope,
    about: string,
    accessToken: string,
    expectedAbout?: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/profile/edit/save',
        { ...scope, about, ...(expectedAbout !== undefined ? { expectedAbout } : {}) },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError('Profil');
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new VintedEditUnconfirmedError('Profil');
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && 'status' in body && body.status === 'conflict')
      throw new VintedProfileConflictError();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      body.status !== 'confirmed'
    )
      throw new VintedEditUnconfirmedError('Profil');
  }

  private post(
    path: string,
    body: unknown,
    accessToken: string,
    timeoutMs = 90_000,
    changed?: (action: VintedAccountAction) => void,
  ): Promise<Response> {
    if (
      vintedAccountActionKind(path) &&
      (path !== basePath || (body && typeof body === 'object' && 'dialogId' in body))
    )
      return runVintedAccountAction(path, body, accessToken, changed, async () => {
        const { data, error } = await this.supabase.client.auth.getSession();
        if (error) throw error;
        return data.session?.access_token ?? null;
      });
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
