import type { Page } from 'playwright';
import type {
  MarketplaceListingAction,
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { closeReservedListingPage } from './browser-step-limit.ts';
import type { VintedListingSubmitReports } from './cloud-browser-contracts.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import { NewVintedListingForm } from './new-vinted-listing-form.ts';
import { publishAndConfirmVintedListing } from './vinted-browser-listing-confirmation.ts';
import { fillNewVintedListingForm } from './vinted-browser-listing-preparation.ts';
import {
  VintedInteractionRequiredError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import { deleteRelistedVintedListing } from './vinted-browser-relist-source.ts';
import { parseVintedListingSnapshot } from './vinted-listing-contracts.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';

interface VintedListingSubmitOptions extends Partial<VintedListingSubmitReports> {
  saveTimeoutMs?: number;
  /** Längste Zeit ohne jeden Fortschritt, bevor der Versuch mit seinem Schritt endet. */
  stallLimitMs?: number;
  /** Sicherheitspause nach bestätigter Relist-Löschung vor sofortigem Veröffentlichen. */
  relistPostDeleteDelayMs?: number;
}

/**
 * Beendet einen Versuch, der keinen Fortschritt mehr macht, mit dem tatsächlich hängenden Schritt.
 * Sonst liefe er bis zum Sitzungsende und belegte so lange den gemeinsamen Browserplatz.
 */
export async function submitVintedListing(
  page: Page,
  accountId: string,
  action: MarketplaceListingAction,
  input: MarketplaceListingSnapshot,
  beginWrite: () => Promise<void>,
  authorize: () => Promise<void>,
  loadPhoto: (imageId: string) => Promise<MarketplaceListingPhoto>,
  storedCategoryPath: readonly number[],
  options: VintedListingSubmitOptions = {},
): Promise<MarketplaceListingResult> {
  const stallLimitMs = options.stallLimitMs ?? 90_000;
  let step: VintedListingReadStep = 'parse';
  let lastProgress = performance.now();
  let isStalled = false;
  const tracked =
    <Arguments extends unknown[], Result>(action: (...input: Arguments) => Promise<Result>) =>
    async (...input: Arguments): Promise<Result> => {
      // Ein aufgegebener Versuch darf nach einer verspäteten Antwort nichts mehr bei Vinted ändern.
      if (isStalled) throw new VintedListingReadError(step);
      lastProgress = performance.now();
      const result = await action(...input);
      lastProgress = performance.now();
      return result;
    };
  let watchdog: ReturnType<typeof setInterval> | undefined;
  try {
    return await Promise.race([
      submitReservedVintedListing(
        page,
        accountId,
        action,
        input,
        tracked(beginWrite),
        tracked(authorize),
        tracked(loadPhoto),
        storedCategoryPath,
        {
          ...options,
          ...(options.recordSourceDeletion && {
            recordSourceDeletion: tracked(options.recordSourceDeletion),
          }),
        },
        (currentStep) => {
          step = currentStep;
          lastProgress = performance.now();
        },
      ),
      new Promise<never>((_, reject) => {
        watchdog = setInterval(
          () => {
            if (performance.now() - lastProgress < stallLimitMs) return;
            isStalled = true;
            reject(new VintedListingReadError(step));
          },
          Math.min(1_000, stallLimitMs),
        );
      }),
    ]);
  } finally {
    clearInterval(watchdog);
  }
}

/** Verwendet ausschließlich eine neue, reservierte about:blank-Seite und schließt sie danach. */
async function submitReservedVintedListing(
  page: Page,
  accountId: string,
  action: MarketplaceListingAction,
  input: MarketplaceListingSnapshot,
  beginWrite: () => Promise<void>,
  authorize: () => Promise<void>,
  loadPhoto: (imageId: string) => Promise<MarketplaceListingPhoto>,
  storedCategoryPath: readonly number[],
  options: VintedListingSubmitOptions,
  onStep: (step: VintedListingReadStep) => void,
): Promise<MarketplaceListingResult> {
  // Eine bestehende Benutzerseite darf weder überschrieben noch geschlossen werden.
  if (page.url() !== 'about:blank') throw new Error('Die Inseratseite ist nicht neu reserviert.');
  const form = new NewVintedListingForm(page, accountId, authorize, onStep);
  try {
    // Ergebnisroute/Kennung nativer Entwürfe sind noch nicht anhand eines echten Falls geprüft.
    if (action !== 'publish') return { outcome: 'failed', errorCode: 'unsupported' };
    const timeoutMs = options.saveTimeoutMs ?? 15_000;
    if (
      typeof accountId !== 'string' ||
      !/^[1-9][0-9]{0,31}$/.test(accountId) ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 200 ||
      timeoutMs > 15_000
    )
      throw new Error('Inseratversuch ungültig.');
    const workspaceId = input.images[0]?.storagePath.split('/')[0] ?? '';
    const snapshot = parseVintedListingSnapshot(input, workspaceId, input.connectionId);
    await form.open();
    const filled = await fillNewVintedListingForm(form, snapshot, storedCategoryPath, loadPhoto);
    if (snapshot.relistExternalId && snapshot.relistStage !== 'publish') {
      const ended = await deleteRelistedVintedListing(
        form,
        snapshot.relistExternalId,
        beginWrite,
        options.recordSourceDeletion,
        options.relistPostDeleteDelayMs,
      );
      if (ended) return ended;
    }
    onStep('result');
    return await publishAndConfirmVintedListing({
      ...filled,
      page,
      accountId,
      timeoutMs,
      beginWrite,
      authorize,
      onSaveDiagnostic: options.onSaveDiagnostic,
    });
  } catch (error) {
    if (
      error instanceof VintedInteractionRequiredError ||
      error instanceof VintedVerificationRequiredError ||
      error instanceof VintedListingReadError
    )
      throw error;
    // Nur feste Schrittnamen verlassen die Browsergrenze, keine Anbieterantworten.
    throw new VintedListingReadError(form.step);
  } finally {
    await closeReservedListingPage(page);
  }
}
