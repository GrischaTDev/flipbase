import type { VintedListingReadStep } from './vinted-listing-read-error.ts';

/**
 * Abschnitte des Speicherns. Bei einem Abbruch steht nur diese feste Bezeichnung im Protokoll,
 * nie Inhalte, Kennungen oder Anbieterantworten. Bis einschließlich „gegenlesen“ wurde bei
 * Vinted nichts gespeichert.
 */
export const vintedListingUpdateSteps = {
  authorize: 'berechtigung',
  open: 'öffnen',
  read: 'lesen',
  check: 'prüfen',
  photoCrop: 'fotos zuschneiden',
  photoRemove: 'fotos entfernen',
  photoUpload: 'fotos hochladen',
  photoMove: 'fotos verschieben',
  text: 'texte eintragen',
  fields: 'merkmale wählen',
  verify: 'gegenlesen',
  save: 'speichern',
  confirm: 'bestätigen',
} as const;
export type VintedListingUpdateStep = keyof typeof vintedListingUpdateSteps;

/** Feste Zusatzangabe, etwa der Schritt des Lesens oder was beim Gegenlesen abwich. */
export type VintedListingUpdateDetail = VintedListingReadStep | 'inhalt' | 'fotos' | 'knopf';

/** Feste Meldung eines Abbruchs; besteht nur aus gewöhnlichen Wörtern und übersteht so den Transport. */
export function vintedListingUpdateFailure(
  step: VintedListingUpdateStep,
  detail?: VintedListingUpdateDetail,
): Error {
  return new Error(
    'Speichern abgebrochen bei ' +
      vintedListingUpdateSteps[step] +
      (detail ? ' ' + detail.replaceAll('_', ' ') : ''),
  );
}
