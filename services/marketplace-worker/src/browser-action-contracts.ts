import type { BrowserInfo, VintedListingDeletionReceipt } from './cloud-browser-contracts.ts';
import type { MarketplaceSyncStageProgress } from './supabase-marketplace-operation-store.ts';
import type { VintedListingSaveDiagnostic } from './vinted-browser-listing-save.ts';
import type {
  VintedLoginDiagnosticContext,
  VintedLoginDiagnosticSink,
} from './vinted-browser-login.ts';
import type { ListingPhotoAsset } from './vinted-listing-photo-transfer.ts';
import type { VintedSessionRefresh } from './vinted-session-renewal.ts';

export type BrowserImportStage = 'profile' | 'publications' | 'conversations' | 'sales';
export type BrowserImportStageCallback = (
  stage: BrowserImportStage,
  progress?: MarketplaceSyncStageProgress,
) => Promise<void>;
export const browserCommandLimit = 8 * 1024 * 1024;
export type BrowserActionName = Exclude<keyof BrowserInfo, 'version'>;
export type BrowserActionEvent =
  | { kind: 'wait' }
  | { kind: 'authorize'; sequence: number }
  | { kind: 'before_write'; sequence: number; preparedPhotos?: readonly string[] }
  | { kind: 'offer_price'; sequence: number; original: number; offered: number }
  | { kind: 'listing_begin'; sequence: number }
  | {
      kind: 'listing_source_deleted';
      sequence: number;
      externalId: string;
      verifiedAt: string;
    }
  | {
      kind: 'listing_photo';
      sequence: number;
      imageId: string;
      offset: number;
      asset?: ListingPhotoAsset;
    }
  | {
      kind: 'stage';
      sequence: number;
      stage: BrowserImportStage;
      progress?: MarketplaceSyncStageProgress;
    }
  | {
      kind: 'result';
      value: unknown;
      saveDiagnostic?: VintedListingSaveDiagnostic;
      savedPhotos?: readonly string[];
    }
  | {
      kind: 'error';
      code: string;
      stage?: string;
      httpStatus?: number;
      reason?: string;
      retryAfter?: string;
      browserReadFailure?: string;
    };

/** Rückfragen einer laufenden Aktion an die Steuerseite. */
export interface BrowserActionContext {
  readonly authorize: () => Promise<void>;
  readonly onStage: BrowserImportStageCallback;
  readonly confirmPrice: (original: number, offered: number) => Promise<boolean>;
  readonly listing?: {
    beginWrite: () => Promise<void>;
    recordSourceDeletion: (receipt: VintedListingDeletionReceipt) => Promise<unknown>;
    onSavedPhotos?: (urls: readonly string[]) => void;
    onPreparedPhotos?: (urls: readonly string[]) => Promise<void>;
    readPhotoChunk: (
      imageId: string,
      offset: number,
      asset?: ListingPhotoAsset,
    ) => Promise<unknown>;
    onSaveDiagnostic?: (diagnostic: VintedListingSaveDiagnostic) => void;
  };
  readonly onLoginDiagnostic?: VintedLoginDiagnosticSink;
  readonly onSessionRefresh?: (outcome: VintedSessionRefresh) => void;
}

/** Eine feste Aktion: zulässige Argumente, Ausführung in der Sitzung und Prüfung der Antwort. */
export interface BrowserActionDefinition {
  readonly argumentCounts: readonly number[];
  execute(
    browser: BrowserInfo,
    argumentsList: readonly unknown[],
    context: BrowserActionContext,
  ): Promise<unknown>;
  checkResult(input: unknown): unknown;
}
export type BrowserActionDefinitions = Partial<Record<BrowserActionName, BrowserActionDefinition>>;

/** Antworten der Steuerseite auf Rückfragen aus der Sitzung. */
export interface BrowserActionCallbacks {
  readonly accountImport?: {
    onStage?: BrowserImportStageCallback;
    onSessionRefresh?: (outcome: VintedSessionRefresh) => void;
  };
  readonly confirmPrice?: (original: number, offered: number) => Promise<boolean>;
  readonly listing?: {
    beginWrite?: () => Promise<void>;
    recordSourceDeletion?: (receipt: VintedListingDeletionReceipt) => Promise<boolean>;
    onSavedPhotos?: (urls: readonly string[]) => void;
    onPreparedPhotos?: (urls: readonly string[]) => Promise<void>;
    photoChunk: (imageId: string, offset: number, asset?: ListingPhotoAsset) => Promise<unknown>;
    onSaveDiagnostic?: (diagnostic: VintedListingSaveDiagnostic) => void;
  };
  readonly login?: {
    context: VintedLoginDiagnosticContext;
    onDiagnostic?: VintedLoginDiagnosticSink;
  };
}

export type RunBrowserAction = (
  name: BrowserActionName,
  argumentsList: unknown[],
  authorize?: () => Promise<void>,
  callbacks?: BrowserActionCallbacks,
) => Promise<unknown>;

export interface BrowserCommandTransport {
  request(input: Record<string, unknown>): Promise<unknown>;
}
