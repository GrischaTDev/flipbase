import type { Page } from 'playwright';
import type { VintedListingContent } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedListingPhotoDownload } from './vinted-browser-listing-photo-crop.ts';
import {
  croppedVintedListingPhotoIndexes,
  sameVintedListingPhotos,
  type VintedListingPhotoArrangement,
  type VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import { vintedListingExtrasMatch } from './vinted-browser-listing-extras.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { sameVintedListingContent } from './vinted-listing-content-comparison.ts';
import { vintedListingFormSelector } from './vinted-listing-contracts.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';
import {
  vintedListingUpdateFailure,
  type VintedListingUpdateDetail,
  type VintedListingUpdateStep,
} from './vinted-listing-update-steps.ts';

export interface VintedListingUpdateRequest {
  readonly page: Page;
  readonly accountId: string;
  readonly externalId: string;
  /** Stand, auf dem die Änderung beruht. Weicht Vinted davon ab, wird nichts geschrieben. */
  readonly base: VintedListingContent;
  readonly desired: VintedListingContent;
  readonly authorizeChange: () => Promise<void>;
  readonly confirmationTimeoutMs: number;
  /** Fehlt die Angabe, bleiben die Fotos unverändert. */
  readonly photos?: VintedListingPhotoArrangement | undefined;
  /** Lädt gespeicherte Vinted-Fotos für einen Zuschnitt. */
  readonly downloadPhoto?: VintedListingPhotoDownload | undefined;
  readonly preparedReplacements: readonly VintedListingPhotoReplacement[];
  readonly onSavedPhotos?: ((urls: readonly string[]) => void) | undefined;
  readonly onPreparedPhotos?: ((urls: readonly string[]) => Promise<void>) | undefined;
  readonly categoryPath?: readonly number[] | undefined;
}

export function invalidVintedListingUpdate(): Error {
  return new Error('Die Änderungen konnten nicht sicher in das Vinted-Inserat übernommen werden.');
}

/** Eine einzelne Bearbeitung: was geändert wird, wie weit sie ist und ob sie noch erlaubt ist. */
export class VintedListingUpdateRun {
  readonly request: VintedListingUpdateRequest;
  readonly page: Page;
  readonly photos: VintedListingPhotoArrangement | undefined;
  base: VintedListingContent;
  desired: VintedListingContent;
  step: VintedListingUpdateStep = 'open';
  detail: VintedListingUpdateDetail | undefined;
  /** Vorschau eines frisch hochgeladenen Fotos und die von Vinted bestätigte Adresse. */
  readonly uploadReceipts = new Map<string, string>();
  readonly croppedIndexes: readonly number[];
  /** Zusatzmerkmale wie Rocklänge oder Maße; nur geänderte werden in der Maske gesetzt. */
  readonly extrasChanged: boolean;
  readonly verifiesExtras: boolean;
  readonly photosChanged: boolean;
  readonly photoOnly: boolean;
  private readonly editUrl: string;
  private authorizationFailed = false;

  constructor(request: VintedListingUpdateRequest) {
    const { page, photos, base, desired } = request;
    this.request = request;
    this.page = page;
    this.photos = photos;
    this.base = base;
    this.desired = desired;
    this.editUrl = 'https://www.vinted.de/items/' + request.externalId + '/edit';
    this.croppedIndexes = croppedVintedListingPhotoIndexes(photos);
    this.extrasChanged = !vintedListingExtrasMatch(
      desired.attributes,
      base.attributes,
      base.attributes,
    );
    this.verifiesExtras = this.extrasChanged || desired.categoryId !== base.categoryId;
    this.photosChanged =
      !!photos &&
      (!sameVintedListingPhotos(photos.base, photos.desired) || this.croppedIndexes.length > 0);
    this.photoOnly =
      this.photosChanged && !this.verifiesExtras && sameVintedListingContent(base, desired);
  }

  readonly authorize = async (): Promise<void> => {
    try {
      await this.request.authorizeChange();
    } catch (error) {
      this.authorizationFailed = true;
      throw error;
    }
  };

  /** Freigabe, Adresse und Konto der eigenen Seite; vor jeder Änderung an der Maske. */
  readonly check = async (): Promise<void> => {
    await this.authorize();
    await this.identify();
    await this.authorize();
  };

  async openForm(tab = this.page): Promise<void> {
    await tab.goto(this.editUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await tab
      .locator(vintedListingFormSelector + ' input[name="title"]')
      .waitFor({ state: 'visible', timeout: 15_000 });
  }

  async identify(tab = this.page): Promise<void> {
    if (
      tab.url() !== this.editUrl ||
      (await readVintedAccountIdentity(tab))?.id !== this.request.accountId
    )
      throw invalidVintedListingUpdate();
  }

  /** Übersetzt jeden Abbruch in den festen Schritt, an dem er entstand. */
  failure(error: unknown): Error {
    if (this.authorizationFailed) return vintedListingUpdateFailure('authorize');
    return vintedListingUpdateFailure(
      this.step,
      error instanceof VintedListingReadError &&
        (error.step.startsWith('photo_') || this.step === 'fields')
        ? error.step
        : this.step === 'verify' || this.step === 'fields'
          ? this.detail
          : undefined,
    );
  }
}
