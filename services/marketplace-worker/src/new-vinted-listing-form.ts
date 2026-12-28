import type { Page } from 'playwright';
import type { VintedListingReadStep } from './vinted-listing-read-error.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';
import { assertVintedListingAccount } from './vinted-browser-listing-fields.ts';
import { vintedListingFormSelector } from './vinted-listing-contracts.ts';

const newListingUrl = 'https://www.vinted.de/items/new';

/** Die reservierte Neuanlagemaske: wie weit ein Versuch ist und ob er noch erlaubt ist. */
export class NewVintedListingForm {
  readonly page: Page;
  readonly accountId: string;
  readonly authorize: () => Promise<void>;
  /** Fester Schritt für das Protokoll, falls der Versuch hier endet. */
  step: VintedListingReadStep = 'parse';
  private readonly reportProgress: (step: VintedListingReadStep) => void;

  constructor(
    page: Page,
    accountId: string,
    authorize: () => Promise<void>,
    reportProgress: (step: VintedListingReadStep) => void,
  ) {
    this.page = page;
    this.accountId = accountId;
    this.authorize = authorize;
    this.reportProgress = reportProgress;
  }

  /** Neuer Schritt, der zugleich als Fortschritt des Versuchs zählt. */
  readonly enter = (step: VintedListingReadStep): void => {
    this.step = step;
    this.reportProgress(step);
  };

  async open(): Promise<void> {
    this.step = 'authorize';
    await this.authorize();
    this.enter('navigate');
    await this.page.goto(newListingUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    this.step = 'form';
    await this.page
      .locator(vintedListingFormSelector + ' input[name="title"]')
      .waitFor({ state: 'visible', timeout: 15_000 });
    await this.checkAccount();
  }

  /** Vorbereitung und Fotoupload prüfen das Konto selbst; dazwischen genügen Freigabe und URL. */
  readonly check = async (): Promise<void> => {
    const previousStep = this.step;
    this.reportProgress(previousStep);
    this.step = 'authorize';
    await this.authorize();
    if (this.page.url() !== newListingUrl) throw new VintedListingReadError('form');
    this.step = previousStep;
  };

  async checkAccount(): Promise<void> {
    await this.check();
    this.step = 'identity';
    await assertVintedListingAccount(this.page, this.accountId);
  }
}
