import type { VintedListingChoiceField } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';

const ordinaryChoiceFields = [
  'size',
  'condition',
  'color',
  'material',
  'accessory_department',
] as const;
const ordinaryChoicePhases = ['open', 'options', 'parse', 'match', 'choice', 'close'] as const;
export const vintedListingOpenFailures = [
  'missing',
  'multiple',
  'hidden',
  'disabled',
  'covered',
  'unstable',
  'closed',
  'timeout',
  'failed',
] as const;

const photoSelectionFailures = [
  'photo_input_not_ready',
  'photo_form_error',
  'photo_receipt_without_tile',
  'photo_preview_grid',
  'photo_preview_timeout_empty',
  'photo_preview_timeout_url',
  'photo_preview_timeout_render',
  'photo_preview_confirm',
  'photo_upload_rejected',
  'photo_upload_network',
  'photo_upload_unverified',
  'photo_upload_unseen',
  'photo_upload_pending',
  'photo_upload_other_form',
] as const;

/** Feste Schritte beim Lesen der Vinted-Bearbeitungsmaske; keine Seiteninhalte oder Kennungen. */
export const vintedListingReadSteps = [
  'reserve',
  'authorize',
  'navigate',
  'form',
  'identity',
  'identity_login',
  'identity_denied',
  'identity_mismatch',
  'values',
  'photos',
  'photo_download',
  'photo_prepare',
  'photo_upload',
  'photo_preview',
  ...photoSelectionFailures,
  'category',
  'category_close',
  'fields',
  'metadata',
  'form_verify',
  'required_color',
  'required_material',
  ...(
    [
      'title',
      'description',
      'price',
      'currency',
      'category',
      'brand',
      'package',
      'photos',
      'attributes',
      'ai_photo',
      'bump',
      'controls',
      ...ordinaryChoiceFields,
    ] as const
  ).map((field) => `verify_${field}` as const),
  'publish_button',
  'save_button_blocked',
  'relisting_delete',
  'brand',
  'brand_open',
  'brand_options',
  'brand_parse',
  'brand_search',
  'brand_match',
  'brand_choice',
  'brand_selected',
  'brand_close',
  ...(['category', 'brand', ...ordinaryChoiceFields] as const).flatMap((field) =>
    vintedListingOpenFailures.map((reason) => `${field}_open_${reason}` as const),
  ),
  ...ordinaryChoiceFields.flatMap((field) =>
    ordinaryChoicePhases.map((phase) => `${field}_${phase}` as const),
  ),
  'accessory_department',
  'size',
  'condition',
  'color',
  'material',
  'package',
  'package_options',
  'package_label',
  'package_parse',
  'package_match',
  'package_choice',
  'package_close',
  'changed',
  'parse',
  'result',
] as const;
export type VintedListingReadStep = (typeof vintedListingReadSteps)[number];

/**
 * Technische Aussetzer vor dem Veröffentlichen, die ein zweiter Versuch beheben kann.
 * Ablehnungen, Kontofehler und unpassende Artikelangaben gehören ausdrücklich nicht dazu.
 */
const retryableListingSteps: ReadonlySet<string> = new Set([
  'browser',
  'session_timeout',
  'begin',
  'category_path',
  'navigate',
  'form',
  'metadata',
  'package',
  'package_options',
  'photo_download',
  'photo_upload',
  'photo_preview',
  'photo_input_not_ready',
  'photo_receipt_without_tile',
  'photo_preview_grid',
  'photo_preview_timeout_empty',
  'photo_preview_timeout_url',
  'photo_preview_timeout_render',
  'photo_preview_confirm',
  'photo_upload_network',
  'photo_upload_unverified',
  'photo_upload_unseen',
  'photo_upload_pending',
  'photo_upload_other_form',
  'publish_button',
  'save_button_blocked',
  'relisting_delete_open',
  'relisting_delete_confirm',
  'relisting_delete_verify',
  'relisting_delete_record',
  ...(['category', 'brand', ...ordinaryChoiceFields] as const).flatMap((field) =>
    vintedListingOpenFailures.map((reason) => `${field}_open_${reason}`),
  ),
]);

export function isRetryableVintedListingStep(step: string | undefined): boolean {
  return step !== undefined && retryableListingSteps.has(step);
}

/**
 * Kurze Einordnung eines unerwarteten Fehlers für das Protokoll: Fehlerart und, nur wenn sie
 * ausschließlich aus gewöhnlichen Wörtern besteht, die feste eigene Meldung. Meldungen mit
 * Ziffern, Adressen, Sonderzeichen oder zeichenkettenartigen Wörtern (Anbieterantworten,
 * Selektoren, Kennungen, Schlüssel) entfallen.
 */
export const plainFailureMessage = /^\p{Lu}?\p{Ll}{1,24}(?:[ -]\p{Lu}?\p{Ll}{1,24}){0,11}$/u;
export function unexpectedFailureDetail(error: unknown): string {
  const name =
    error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Unknown';
  const message = error instanceof Error ? error.message : '';
  return plainFailureMessage.test(message) ? name + ': ' + message : name;
}

/** Unerwarteter Abbruch im getrennten Browser; trägt nur die geprüfte Kurzbeschreibung. */
export class BrowserActionFailedError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super('Browseraktion fehlgeschlagen');
    this.detail = detail;
  }
}

/** Das Ändern eines Inserats brach ab, bevor bei Vinted gespeichert wurde; dort ist nichts geändert. */
export class VintedListingNotSavedError extends Error {
  constructor() {
    super('Das Vinted-Inserat wurde nicht geändert.');
  }
}

/** Nur feste Schritte und ein optionaler HTTP-Status, keine Inhalte aus dem Browser. */
export class VintedListingReadError extends Error {
  readonly step: VintedListingReadStep;
  readonly httpStatus?: number;
  constructor(step: VintedListingReadStep, httpStatus?: unknown) {
    super(
      step.startsWith('verify_') || step.startsWith('required_') || step === 'form_verify'
        ? 'Die Vinted-Inseratangaben konnten nicht übernommen werden.'
        : 'Das Vinted-Inserat konnte nicht gelesen werden.',
    );
    this.step = step;
    if (
      typeof httpStatus === 'number' &&
      Number.isInteger(httpStatus) &&
      httpStatus >= 100 &&
      httpStatus <= 599
    )
      this.httpStatus = httpStatus;
  }
}

export function listingFieldError(field: string, code?: string): VintedListingReadError {
  const phase =
    code === 'missing' && (field === 'color' || field === 'material') ? 'required' : 'verify';
  return new VintedListingReadError(
    vintedListingReadSteps.find((step) => step === `${phase}_${field}`) ?? 'form_verify',
  );
}

/** Überträgt ausschließlich eine vorhandene Feld-/Phasenkombination. */
export function vintedListingChoiceReadError(
  field: VintedListingChoiceField,
  phase: (typeof ordinaryChoicePhases)[number],
): VintedListingReadError {
  const step = vintedListingReadSteps.find((candidate) => candidate === `${field}_${phase}`);
  return new VintedListingReadError(step ?? field);
}
