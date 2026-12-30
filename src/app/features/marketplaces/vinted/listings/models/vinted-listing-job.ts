import {
  listingCheckUnclearLabel,
  listingSubmissionLabel,
  listingVerificationLabel,
} from '../../../../../core/config/listing-field-labels';
import {
  actionPreviewImageUrl,
  actionPreviewStoragePath,
} from '../../actions/models/action-preview-image';
import { parseVintedImageCrop } from '../../photos/models/vinted-listing-photo-options';
import type { ImageCrop } from '../../../../../core/models/image-crop';
import { listingIdentifier } from './vinted-listing-draft';
import type { VintedListingLatePolicy } from './vinted-listing-schedule';

export type VintedListingExecutionMode = 'local' | 'cloud';
export type VintedListingJobAction = 'publish' | 'vinted_draft';
export type VintedListingJobState =
  | 'queued'
  | 'paused'
  | 'claimed'
  | 'writing'
  | 'confirmed'
  | 'failed'
  | 'outcome_unknown'
  | 'cancelled';

export interface VintedListingPermission {
  readonly allowed: boolean;
  readonly authorizationVersion: number;
  readonly executionMode: VintedListingExecutionMode;
}
export interface VintedListingJob {
  readonly relistEntryId?: string | null;
  readonly relistDeletedAt?: string | null;
  readonly relistDelaySeconds?: number;
  readonly confirmationPending?: boolean;
  readonly relistExternalId?: string | null;
  readonly itemTitle?: string;
  readonly imageUrl?: string | null;
  readonly coverStoragePath?: string | null;
  readonly coverCrop?: ImageCrop | null;
  readonly id: string;
  readonly workspaceId: string;
  readonly connectionId: string | null;
  readonly draftId: string;
  readonly draftRevision: number;
  readonly executionMode: VintedListingExecutionMode;
  readonly externalAccountId: string;
  readonly action: VintedListingJobAction;
  readonly state: VintedListingJobState;
  readonly version: number;
  readonly scheduledAt: string | null;
  readonly timeZone: string | null;
  readonly latePolicy: VintedListingLatePolicy;
  readonly errorCode: string | null;
  readonly stage?: string | null;
  readonly externalId: string | null;
  readonly providerState: 'active' | 'draft' | 'processing' | null;
  readonly verifiedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly replacesJobId: string | null;
  /** Eine frühere ungeklärte Änderung am selben Vinted-Inserat hält den Auftrag zurück. */
  readonly waitReason?: 'dependency_unresolved' | null;
  readonly blockedByActionId?: string | null;
}
function invalid(): never {
  throw new Error(
    'Der Inseratauftrag konnte nicht sicher zugeordnet werden. Lade den Verlauf erneut.',
  );
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function integer(value: unknown, minimum = 1): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum)
    return invalid();
  return value;
}
function timestamp(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    return invalid();
  const date = value.slice(0, 10);
  if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return invalid();
  return value;
}
function accountIdentifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,31}$/.test(value)) return invalid();
  return value;
}
function executionMode(value: unknown): VintedListingExecutionMode {
  if (value !== 'local' && value !== 'cloud') return invalid();
  return value;
}
export function parseVintedListingPermission(value: unknown): VintedListingPermission {
  const data = record(value);
  if (typeof data['allowed'] !== 'boolean') return invalid();
  return {
    allowed: data['allowed'],
    authorizationVersion: integer(data['authorizationVersion'], data['allowed'] ? 1 : 0),
    executionMode: executionMode(data['executionMode']),
  };
}
export function parseVintedListingJob(
  value: unknown,
  workspaceId: string,
  expectedDraftId?: string,
  expectedJobId?: string,
): VintedListingJob {
  const data = record(value);
  const id = listingIdentifier(data['id']);
  const relistExternalId = data['relistExternalId'];
  const relistEntryId = data['relistEntryId'];
  if (
    relistEntryId != null &&
    (typeof relistEntryId !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(relistEntryId))
  )
    return invalid();
  if (
    relistExternalId != null &&
    (typeof relistExternalId !== 'string' || !/^[1-9][0-9]{0,31}$/.test(relistExternalId))
  )
    return invalid();
  const itemTitle = data['itemTitle'];
  if (itemTitle != null && typeof itemTitle !== 'string') return invalid();
  const draftId = listingIdentifier(data['draftId']);
  if (
    data['workspaceId'] !== workspaceId ||
    (expectedDraftId && draftId !== expectedDraftId) ||
    (expectedJobId && id !== expectedJobId)
  )
    return invalid();
  const connectionId = data['connectionId'];
  if (
    connectionId !== null &&
    (typeof connectionId !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(connectionId))
  )
    return invalid();
  const action = data['action'],
    state = data['state'];
  if (action !== 'publish' && action !== 'vinted_draft') return invalid();
  if (
    typeof state !== 'string' ||
    ![
      'queued',
      'paused',
      'claimed',
      'writing',
      'confirmed',
      'failed',
      'outcome_unknown',
      'cancelled',
    ].includes(state)
  )
    return invalid();
  const scheduledAt = data['scheduledAt'] === null ? null : timestamp(data['scheduledAt']);
  const timeZone = data['timeZone'];
  if ((scheduledAt === null) !== (timeZone === null)) return invalid();
  if (timeZone !== null) {
    if (typeof timeZone !== 'string' || !timeZone || /^[+-]/.test(timeZone)) return invalid();
    try {
      new Intl.DateTimeFormat('de-DE', { timeZone }).format();
    } catch {
      return invalid();
    }
  }
  const latePolicy = data['latePolicy'];
  if (latePolicy !== 'pause_after_30_minutes' && latePolicy !== 'publish_when_available')
    return invalid();
  const errorCode = data['errorCode'];
  if (errorCode !== null && (typeof errorCode !== 'string' || !/^[a-z_]{1,80}$/.test(errorCode)))
    return invalid();
  const externalId = data['externalId'] === null ? null : accountIdentifier(data['externalId']);
  const providerState = data['providerState'];
  if (
    providerState !== null &&
    providerState !== 'active' &&
    providerState !== 'draft' &&
    providerState !== 'processing'
  )
    return invalid();
  const verifiedAt = data['verifiedAt'] === null ? null : timestamp(data['verifiedAt']);
  if (
    state === 'confirmed' &&
    (externalId === null ||
      verifiedAt === null ||
      errorCode !== null ||
      (action === 'vinted_draft'
        ? providerState !== 'draft'
        : providerState !== 'active' && providerState !== 'processing'))
  )
    return invalid();
  return {
    id,
    workspaceId,
    relistEntryId: typeof relistEntryId === 'string' ? relistEntryId : null,
    relistDeletedAt: data['relistDeletedAt'] == null ? null : timestamp(data['relistDeletedAt']),
    relistDelaySeconds:
      data['relistDelaySeconds'] == null ? 0 : integer(data['relistDelaySeconds'], 0),
    confirmationPending:
      typeof data['confirmationPending'] === 'boolean' ? data['confirmationPending'] : undefined,
    relistExternalId: relistExternalId as string | null | undefined,
    itemTitle: typeof itemTitle === 'string' ? itemTitle : undefined,
    imageUrl: actionPreviewImageUrl(data['imageUrl']),
    coverStoragePath: actionPreviewStoragePath(data['coverStoragePath']),
    coverCrop: parseVintedImageCrop(data['coverCrop']),
    connectionId,
    draftId,
    draftRevision: integer(data['draftRevision']),
    executionMode: executionMode(data['executionMode']),
    externalAccountId: accountIdentifier(data['externalAccountId']),
    action,
    state: state as VintedListingJobState,
    version: integer(data['version']),
    scheduledAt,
    timeZone: timeZone as string | null,
    latePolicy,
    errorCode,
    ...(typeof data['stage'] === 'string' && /^[a-z_]{1,40}$/.test(data['stage'])
      ? { stage: data['stage'] }
      : {}),
    externalId,
    providerState,
    verifiedAt,
    createdAt: timestamp(data['createdAt']),
    updatedAt: timestamp(data['updatedAt']),
    replacesJobId: data['replacesJobId'] === null ? null : listingIdentifier(data['replacesJobId']),
    waitReason:
      state === 'queued' && data['waitReason'] === 'dependency_unresolved'
        ? 'dependency_unresolved'
        : null,
    blockedByActionId:
      typeof data['blockedByActionId'] === 'string' &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data['blockedByActionId'])
        ? data['blockedByActionId']
        : null,
  };
}
/** Der eigene Kontoabruf kann diesen Schreibversuch noch bestätigen. */
export function isVintedListingConfirmationPending(
  job: VintedListingJob,
  now = Date.now(),
): boolean {
  if (job.state !== 'outcome_unknown' || job.action !== 'publish' || job.executionMode !== 'cloud')
    return false;
  if (job.confirmationPending !== undefined) return job.confirmationPending;
  // Ältere Server liefern den Zustand des Kontoabrufs noch nicht mit.
  const updatedAt = Date.parse(job.updatedAt);
  return (
    job.externalId !== null &&
    job.externalId !== job.relistExternalId &&
    [
      'provider_unconfirmed_save_navigation',
      'provider_unconfirmed_saved_navigation',
      'provider_unconfirmed_saved_form',
      'provider_unconfirmed_saved_item_check',
      'provider_unconfirmed_active_navigation',
      'provider_unconfirmed_active_filter',
      'provider_unconfirmed_active_loading',
      'provider_unconfirmed_active_evidence',
    ].includes(job.errorCode ?? '') &&
    Number.isFinite(now) &&
    Number.isFinite(updatedAt) &&
    updatedAt <= now + 60_000 &&
    now - updatedAt < 120_000
  );
}

/** Nach bestätigter Löschung darf nur der vorhandene Entwurf fortgesetzt werden. */
export function canResumeRelisting(job: VintedListingJob): boolean {
  return (
    job.state === 'failed' &&
    job.action === 'publish' &&
    job.executionMode === 'cloud' &&
    !!job.relistExternalId &&
    !!job.relistDeletedAt &&
    (job.externalId === null || job.errorCode === 'publish_released_after_review')
  );
}

/** Ohne Zutun des Nutzers bliebe das bereits gelöschte Inserat verschwunden; die Meldung bleibt deshalb stehen. */
export function isRelistingAwaitingDecision(job: VintedListingJob): boolean {
  return canResumeRelisting(job) || canReleaseUnclearRelisting(job);
}

export function canReconcileListingPublication(job: VintedListingJob): boolean {
  return (
    job.state === 'outcome_unknown' &&
    job.action === 'publish' &&
    job.executionMode === 'cloud' &&
    ['provider_unconfirmed_save_response', 'provider_unconfirmed_saved_item_check'].includes(
      job.errorCode ?? '',
    ) &&
    (!job.externalId ||
      (job.errorCode === 'provider_unconfirmed_saved_item_check' &&
        job.externalId !== job.relistExternalId)) &&
    (!job.relistExternalId || !!job.relistDeletedAt) &&
    !isVintedListingConfirmationPending(job)
  );
}

/** Das alte Inserat ist gelöscht, die Veröffentlichung aber ungeklärt: Nach eigener Prüfung geht es weiter. */
export function canReleaseUnclearRelisting(job: VintedListingJob): boolean {
  return (
    job.state === 'outcome_unknown' &&
    job.action === 'publish' &&
    job.executionMode === 'cloud' &&
    !!job.relistExternalId &&
    !!job.relistDeletedAt &&
    (job.externalId === null || job.errorCode === 'provider_unconfirmed_saved_item_check') &&
    !isVintedListingConfirmationPending(job)
  );
}

export function canDiscardFailedRelisting(job: VintedListingJob): boolean {
  return (
    job.state === 'failed' &&
    job.action === 'publish' &&
    job.executionMode === 'cloud' &&
    !!job.relistExternalId &&
    job.relistDeletedAt == null &&
    job.externalId === null
  );
}

const listingFailureLabels: Record<string, string> = {
  category_open_covered: 'Das Kategoriefeld im Vinted-Formular war verdeckt',
  brand_match: 'Die Markenauswahl bei Vinted stimmt nicht mit dem Auftrag überein',
  browser: 'Vinted-Browser konnte nicht gestartet werden',
  begin: 'Der Vinted-Auftrag konnte nicht gestartet werden',
  session_timeout: 'Zeitlimit für den Vinted-Auftrag erreicht',
  navigate: 'Vinted-Verkaufsformular konnte nicht geöffnet werden',
  form: 'Vinted-Verkaufsformular nicht verfügbar',
  values: 'Artikeldaten konnten nicht eingetragen werden',
  identity_login: 'Vinted hat die Anmeldung bei der Kontoprüfung nicht bestätigt',
  identity_denied: 'Vinted hat die Kontoabfrage abgelehnt',
  identity_mismatch: 'Im Vinted-Browser ist ein anderes Konto angemeldet',
  photos: 'Fotoauswahl bei Vinted fehlgeschlagen',
  metadata: 'Vinted-Zusatzoptionen konnten nicht geprüft werden',
  form_verify: 'Vinted-Formularprüfung fehlgeschlagen',
  publish_button: 'Vinted-Schaltfläche zum Veröffentlichen nicht verfügbar',
  relisting_delete_authorize: 'Löschung des alten Inserats konnte nicht freigegeben werden',
  relisting_delete_source: 'Altes Inserat für den Relist konnte nicht geprüft werden',
  relisting_delete_open: 'Löschdialog für das alte Inserat konnte nicht geöffnet werden',
  relisting_delete_confirm: 'Löschung des alten Inserats konnte nicht ausgelöst werden',
  relisting_delete: 'Löschung des alten Inserats nicht bestätigt',
  relisting_delete_verify: 'Löschung des alten Inserats nicht bestätigt',
  relisting_delete_record: 'Löschung des alten Inserats konnte nicht gespeichert werden',
  save_response: 'Vinted-Antwort auf das Absenden unbestätigt',
  save_confirmation: 'Vinted-Veröffentlichung konnte nicht bestätigt werden',
  result: 'Vinted-Auftragsergebnis konnte nicht geprüft werden',
};

export function vintedListingFailureLabel(job: VintedListingJob): string | undefined {
  if (job.state !== 'failed' && job.state !== 'outcome_unknown') return undefined;
  if (job.errorCode === 'publish_released_after_review') return 'Veröffentlichung nicht erfolgt';
  const stage = job.stage ?? '';
  const diagnosis = listingVerificationLabel(stage) ?? listingSubmissionLabel(stage);
  if (diagnosis) return diagnosis;
  if (
    job.errorCode === 'provider_unconfirmed_saved_item_mismatch' ||
    job.errorCode === 'provider_unconfirmed_saved_item_check'
  )
    return listingCheckUnclearLabel;
  if (Object.hasOwn(listingFailureLabels, stage)) return listingFailureLabels[stage];
  if (/^category(?:_|$)/.test(stage)) return 'Vinted-Kategorieprüfung fehlgeschlagen';
  if (/^brand(?:_|$)/.test(stage)) return 'Vinted-Markenprüfung fehlgeschlagen';
  if (/^accessory_department(?:_|$)/.test(stage))
    return 'Vinted-Zielgruppe konnte nicht geprüft werden';
  if (/^package(?:_|$)/.test(stage)) return 'Vinted-Paketgröße konnte nicht geprüft werden';
  if (/^(size|condition|color|material|fields)(?:_|$)/.test(stage))
    return 'Vinted-Artikeleigenschaften konnten nicht geprüft werden';
  if (/^(identity|authorize|authorization)$/.test(stage))
    return 'Vinted-Konto konnte nicht geprüft werden';
  if (/^(save|saved)_/.test(stage))
    return 'Gespeichertes Vinted-Inserat konnte nicht geprüft werden';
  if (/^active_/.test(stage)) return 'Aktiver Status des Vinted-Inserats unbestätigt';
  return undefined;
}

export function vintedListingJobLabel(job: VintedListingJob, now = Date.now()): string {
  if (isVintedListingConfirmationPending(job, now)) return 'Veröffentlichung wird geprüft …';
  const failureLabel = vintedListingFailureLabel(job);
  if (failureLabel) return failureLabel;
  switch (job.state) {
    case 'queued':
      return job.action === 'publish' ? 'Veröffentlichung beauftragt' : 'Vinted-Entwurf beauftragt';
    case 'paused':
      return 'Planung angehalten';
    case 'claimed':
      return 'Wird vorbereitet';
    case 'writing':
      return 'Inserat wird verarbeitet';
    case 'confirmed':
      return job.providerState === 'draft'
        ? 'Vinted-Entwurf angelegt'
        : job.providerState === 'processing'
          ? 'Vinted prüft Dein Inserat'
          : 'Veröffentlicht';
    case 'failed':
      if (job.errorCode === 'category_unavailable')
        return 'Vinted-Kategorie konnte nicht geladen werden';
      if (job.errorCode === 'provider_rejected') return 'Vinted hat das Inserat abgelehnt';
      if (job.errorCode === 'provider_unavailable') return 'Vorbereitung bei Vinted fehlgeschlagen';
      return 'Fehlgeschlagen';
    case 'outcome_unknown':
      return 'Ergebnis unklar';
    case 'cancelled':
      return 'Abgebrochen';
  }
}

/** Tatsächlicher Relist-Zustand; die Wartezeit beginnt erst mit belegter Löschung. */
const dependencyWaitLabel = 'Wartet auf Prüfung der vorherigen Änderung';

export function vintedRelistingWaitMs(job: VintedListingJob, now: number): number {
  if (
    job.state !== 'queued' ||
    job.errorCode === 'editing' ||
    job.waitReason === 'dependency_unresolved' ||
    !job.relistDeletedAt ||
    !job.scheduledAt
  )
    return 0;
  const remaining = Date.parse(job.scheduledAt) - now;
  return remaining > 0 ? remaining : 0;
}

export function vintedRelistingJobLabel(job: VintedListingJob, now: number): string {
  if (!job.relistExternalId) return vintedListingJobLabel(job, now);
  if (job.errorCode === 'editing') return 'Wird bearbeitet';
  if (job.state === 'claimed') return 'Wird vorbereitet';
  if (job.state === 'writing') return job.relistDeletedAt ? 'Wird inseriert' : 'Wird vorbereitet';
  if (job.state !== 'queued') return vintedListingJobLabel(job, now);
  if (job.waitReason === 'dependency_unresolved') return dependencyWaitLabel;
  if (!job.relistDeletedAt) return 'Wird vorbereitet';
  const remaining = vintedRelistingWaitMs(job, now);
  if (!remaining) return 'Wartet auf den Start';
  if (remaining < 60_000) return 'Wird in weniger als einer Minute relistet';
  const minutes = Math.ceil(remaining / 60_000);
  return `Wird in ${minutes} ${minutes === 1 ? 'Minute' : 'Minuten'} relistet`;
}
