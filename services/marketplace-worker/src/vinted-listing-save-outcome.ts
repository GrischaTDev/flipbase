import type { Page } from 'playwright';
import type {
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedUploadedListingPhoto } from './vinted-browser-listing-photos.ts';
import type { VintedListingMismatch } from './vinted-browser-listing-result.ts';
import {
  invalidListingFields,
  vintedListingSaveDestination,
  type observeVintedListingCreation,
  type VintedListingSaveDiagnostic,
} from './vinted-browser-listing-save.ts';
import {
  isVintedListingResult,
  vintedListingFormSelector,
  vintedListingPhotoAssetKey,
} from './vinted-listing-contracts.ts';

export const newVintedListingUrl = 'https://www.vinted.de/items/new';

export type VintedListingSaveObserver = Awaited<ReturnType<typeof observeVintedListingCreation>>;

interface PublishedVintedListing {
  readonly page: Page;
  readonly accountId: string;
  readonly snapshot: MarketplaceListingSnapshot;
  readonly uploaded: readonly VintedUploadedListingPhoto[];
  readonly onSaveDiagnostic?: ((diagnostic: VintedListingSaveDiagnostic) => void) | undefined;
}

/**
 * Hängt das bestätigte erste Vinted-Foto an, damit Flipbase die Karte sofort zeigen kann.
 * Nur eine Vorschau aus Vinteds eigenem Bildserver; jede andere Adresse entfällt ohne Folgen.
 */
function withConfirmedListingImage(
  result: Extract<MarketplaceListingResult, { outcome: 'confirmed' }>,
  uploaded: readonly { readonly previewUrl: string }[],
  accountId: string,
): MarketplaceListingResult {
  const imageUrl = uploaded[0]?.previewUrl;
  if (!imageUrl || !vintedListingPhotoAssetKey(imageUrl)) return result;
  const withImage = { ...result, imageUrl };
  return isVintedListingResult(withImage, 'publish', accountId) ? withImage : result;
}

/**
 * Die Uploadordner sind von Vinted vergebene Kennungen der gerade angenommenen Fotos.
 * Ohne vollständige, eindeutige Folge bleibt ein Auftrag ohne Erstellungsnummer offen.
 */
function uploadedPhotoFolders(
  uploaded: readonly VintedUploadedListingPhoto[],
): readonly string[] | null {
  const folders = uploaded.map(
    (photo) => photo.directImageId ?? vintedListingPhotoAssetKey(photo.previewUrl)?.split('/')[0],
  );
  return folders.length > 0 &&
    folders.every((folder): folder is string => !!folder && /^[A-Za-z0-9_-]{33}$/.test(folder)) &&
    new Set(folders).size === folders.length
    ? folders
    : null;
}

/**
 * Sammelt während der Bestätigung die Belege und bildet daraus das Ergebnis.
 * Nur feste Prüfschritte speichern; Anbieterantworten und Artikeldaten bleiben im Browser.
 */
export class VintedListingSaveOutcome {
  confirmationStep = 'save_response';
  createdExternalId: string | null = null;
  isSaveClicked = false;
  diagnosticStep: string | undefined;
  lookup: VintedListingSaveDiagnostic['lookup'];
  observer: VintedListingSaveObserver | undefined;
  readonly photoFolders: readonly string[] | null;
  private readonly listing: PublishedVintedListing;

  constructor(listing: PublishedVintedListing) {
    this.listing = listing;
    this.photoFolders = uploadedPhotoFolders(listing.uploaded);
  }

  readonly reportMismatch = (field: VintedListingMismatch | 'multiple' | 'previous'): void => {
    this.diagnosticStep = 'save_mismatch_' + field;
  };

  confirmed(externalId: string, providerState: 'active' | 'processing'): MarketplaceListingResult {
    const { accountId, uploaded } = this.listing;
    // Ohne erkannte Antwort belegt erst die Messung, wohin Vinteds Seite tatsächlich speichert.
    if (this.observer?.response !== 'item_id')
      this.reportSave({
        confirmed: true,
        step: 'save_response_unrecognized',
        destination: this.landingKind(),
        invalidFields: null,
      });
    return withConfirmedListingImage(
      {
        outcome: 'confirmed',
        action: 'publish',
        externalId,
        externalAccountId: accountId,
        providerState,
        verifiedAt: new Date().toISOString(),
      },
      uploaded,
      accountId,
    );
  }

  /**
   * Nach einem Widerspruch darf ein schwächerer Statusbeleg den Auftrag nicht bestätigen.
   * Ohne Inseratnummer bleibt der Fotobeleg erhalten: Der Kontoabgleich vergleicht damit
   * später Fotos und Inhalt vollständig, statt das vorhandene Inserat zu übersehen.
   */
  unverified(): Promise<MarketplaceListingResult> {
    if (this.createdExternalId || !this.photoFolders) this.confirmationStep = 'saved_item_check';
    return this.unconfirmed('unavailable');
  }

  /** Gelesen, aber nicht belegt; `lookup` hält fest, was die letzte Suche ergeben hat. */
  async unconfirmed(
    lookup: VintedListingSaveDiagnostic['lookup'] = this.lookup,
  ): Promise<MarketplaceListingResult> {
    this.lookup = lookup;
    // Eine eindeutige Ablehnung hat nichts angelegt; der Entwurf darf danach erneut gesendet werden.
    // Leitet Vinted trotzdem weiter, widersprechen sich die Belege und das Ergebnis bleibt offen.
    const isRejected = this.isClearlyRejected();
    this.nameDiagnosticStep();
    const result: MarketplaceListingResult = isRejected
      ? { outcome: 'failed', errorCode: 'provider_rejected' }
      : {
          outcome: 'outcome_unknown',
          errorCode: 'provider_unconfirmed_' + this.confirmationStep,
          ...this.knownReceipt(),
        };
    if (this.listing.onSaveDiagnostic) await this.reportUnconfirmedSave();
    return result;
  }

  private isClearlyRejected(): boolean {
    const { page } = this.listing;
    return (
      !!this.observer?.rejected &&
      this.lookup !== 'mismatch' &&
      !this.createdExternalId &&
      !this.observer.formItemId &&
      !page.isClosed() &&
      page.url() === newVintedListingUrl
    );
  }

  private nameDiagnosticStep(): void {
    if (this.lookup === 'mismatch') {
      if (!this.diagnosticStep?.startsWith('save_mismatch_'))
        this.diagnosticStep = 'save_item_mismatch';
      if (this.confirmationStep === 'save_navigation' || this.confirmationStep === 'save_response')
        this.confirmationStep = 'saved_item_mismatch';
    } else if (this.observer?.rejected) this.diagnosticStep = 'save_rejected';
    else if (this.lookup === 'missing') this.diagnosticStep = 'save_check_missing';
    else if (this.lookup === 'unavailable') this.diagnosticStep = 'save_check_unavailable';
    else if (this.confirmationStep === 'save_response')
      this.diagnosticStep = !this.observer?.requested
        ? 'save_click_unconfirmed'
        : this.observer.response === 'no_item_id'
          ? 'save_missing_id'
          : 'save_response_lost';
  }

  /** Womit der Kontoabgleich das Inserat später noch finden kann. */
  private knownReceipt() {
    const { accountId } = this.listing;
    if (this.createdExternalId)
      return { externalId: this.createdExternalId, externalAccountId: accountId };
    return this.confirmationStep === 'save_response' &&
      this.observer &&
      !this.observer.rejected &&
      this.photoFolders
      ? { uploadedPhotoFolders: this.photoFolders, externalAccountId: accountId }
      : {};
  }

  private async reportUnconfirmedSave(): Promise<void> {
    const { page } = this.listing;
    let step = this.diagnosticStep ?? this.confirmationStep;
    const destination = this.landingKind();
    let invalidFields: number | null = null;
    try {
      if (!page.isClosed()) {
        const invalid = await page
          .locator(vintedListingFormSelector + ' [aria-invalid="true"]')
          .evaluateAll(invalidListingFields);
        invalidFields = invalid.count;
        if (invalid.field && this.confirmationStep === 'save_response' && destination === 'other')
          step = 'invalid_' + invalid.field;
      }
    } catch {
      // Ein bereits gewechseltes Dokument liefert keine Formularfehler.
    }
    this.reportSave({ step, destination, invalidFields });
  }

  private landingKind(): VintedListingSaveDiagnostic['destination'] {
    const { page, accountId } = this.listing;
    try {
      const landing = vintedListingSaveDestination(new URL(page.url()), accountId);
      return landing === 'profile' ? 'profile' : landing ? 'item' : 'other';
    } catch {
      return 'other';
    }
  }

  /** Nur feste Kategorien, Zahlen und Anfragemuster protokollieren, keine Texte oder Kennungen. */
  private reportSave(
    finding: Pick<
      VintedListingSaveDiagnostic,
      'confirmed' | 'step' | 'destination' | 'invalidFields'
    >,
  ): void {
    try {
      this.listing.onSaveDiagnostic?.({
        ...finding,
        relist: !!this.listing.snapshot.relistExternalId,
        clicked: this.isSaveClicked,
        requested: this.observer?.requested ?? false,
        ...(this.lookup && { lookup: this.lookup }),
        response: this.observer?.response ?? 'none',
        status: this.observer?.responseStatus ?? null,
        ...(this.observer?.writes.length && { writes: this.observer.writes }),
      });
    } catch {
      // Die Diagnose darf das Ergebnis nie verändern.
    }
  }
}
