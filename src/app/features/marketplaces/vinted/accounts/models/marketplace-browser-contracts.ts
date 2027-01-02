import type {
  AccountScope,
  MarketplaceConnection,
} from '../../../shared/models/marketplace.models';
import type { MarketplaceSyncSourceResults } from './marketplace-sync-results';

export interface CloudBrowserScope extends AccountScope {
  cloudSetupId?: string;
}
export type CloudBrowserInput =
  | { kind: 'click'; x: number; y: number }
  | { kind: 'drag'; points: BrowserDragPoint[] }
  | { kind: 'type'; value: string }
  | { kind: 'press'; key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' };

export interface BrowserDragPoint {
  x: number;
  y: number;
  elapsedMs: number;
}

export interface CloudBrowserAvailability {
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

export interface MarketplaceSyncStageProgress {
  readonly current: number;
  readonly total: number | null;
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
  stageProgress?: MarketplaceSyncStageProgress | null;
  errorCode: string | null;
  sourceResults?: MarketplaceSyncSourceResults;
}

export type VintedLoginResult =
  | 'submitted'
  | 'form_unavailable'
  | 'submission_unconfirmed'
  | 'interaction_required'
  | 'already_authenticated'
  | 'verification_required';

/** Was Vinted nach dem Absenden einer Registrierung verlangt. */
export type VintedRegistrationStep = 'code' | 'phone_number';
export type VintedRegistrationStepResult =
  'submitted' | 'filled' | 'interaction_required' | 'form_unavailable' | 'submission_unconfirmed';

export type VintedVerificationResult =
  'submitted' | 'form_unavailable' | 'submission_unconfirmed' | 'interaction_required';

/** Feste Vinted-Seite, die eine Kontositzung nach dem Öffnen anzeigt; nie eine freie Adresse. */
export type BrowserSessionTarget =
  | 'wallet_payout'
  | 'username_change'
  | `vinted_preview:${string}`
  | `vinted_checkout:${string}`
  | `vinted_buy:${string}`
  | `vinted_offer:${string}`;

export function accountMatchesBrowserTarget(
  target: BrowserSessionTarget,
  connection: MarketplaceConnection | null,
): boolean {
  if (target === 'wallet_payout') return true;
  if (!connection?.externalAccountId || connection.accountBanned) return false;
  return target === 'username_change' || target.split(':')[1] === connection.externalAccountId;
}

export function accountPageError(target?: BrowserSessionTarget): string | undefined {
  if (target === 'username_change') return 'Der Vinted-Namensdialog konnte nicht geöffnet werden.';
  if (target?.startsWith('vinted_'))
    return 'Das Inserat konnte mit diesem Vinted-Konto nicht geöffnet werden.';
  return undefined;
}
