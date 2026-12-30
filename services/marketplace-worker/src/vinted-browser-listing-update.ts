import type { Page } from 'playwright';
import type { VintedListingContent } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { closeReservedListingPage } from './browser-step-limit.ts';
import { readOpenVintedListingContent } from './vinted-browser-listing-content.ts';
import type { VintedEditResult } from './vinted-browser-listing-edit.ts';
import { updateVintedListingThroughForm } from './vinted-browser-listing-full-update.ts';
import type { VintedListingPhotoDownload } from './vinted-browser-listing-photo-crop.ts';
import {
  withVintedListingPhotoReplacements,
  type VintedListingPhotoArrangement,
  type VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import { updateVintedTextsAndPhotos } from './vinted-browser-listing-quick-update.ts';
import { vintedSaveConfirmationMs } from './vinted-edit-confirmation.ts';
import { invalidVintedListingUpdate, VintedListingUpdateRun } from './vinted-listing-update-run.ts';

export type VintedListingPhotoUpdateResult =
  { status: 'confirmed'; content: VintedListingContent } | { status: 'unconfirmed' | 'conflict' };

/** Liest und bearbeitet das Foto in derselben reservierten Maske. */
export async function updateVintedListingPhotos(
  page: Page,
  accountId: string,
  externalId: string,
  base: VintedListingContent,
  photos: VintedListingPhotoArrangement,
  authorizeChange: () => Promise<void>,
): Promise<VintedListingPhotoUpdateResult> {
  let current = base;
  const status = await updateVintedListingContent(
    page,
    accountId,
    externalId,
    base,
    base,
    authorizeChange,
    undefined,
    photos,
    (content) => {
      current = content;
    },
  );
  return status === 'confirmed' ? { status, content: current } : { status };
}

/**
 * Ändert ein bestehendes Inserat ausschließlich auf einer neu reservierten Seite. Kategorie
 * und unbekannte Zusatzfelder bleiben unberührt. Fotos können entfernt, umsortiert und durch
 * zugeschnittene Kopien ersetzt, aber nicht frei hinzugefügt werden. Gespeichert wird genau einmal; als bestätigt gilt nur, was Vinted
 * danach als gespeicherten Stand zeigt.
 *
 * Ändern sich nur Titel, Beschreibung, Preis oder Fotos, kommt die Aktion ohne das Aufklappen der
 * Auswahllisten aus: Ausgangsstand und Bestätigung stammen dann aus Vinteds eigener Abfrage des
 * Inserats. Passt dort etwas nicht eindeutig, entscheidet wie bisher das Lesen der Maske.
 */
export async function updateVintedListingContent(
  page: Page,
  accountId: string,
  externalId: string,
  /** Stand, auf dem die Änderung beruht. Weicht Vinted davon ab, wird nichts geschrieben. */
  expected: VintedListingContent,
  desired: VintedListingContent,
  authorizeChange: () => Promise<void>,
  confirmationTimeoutMs = vintedSaveConfirmationMs,
  /** Fehlt die Angabe, bleiben die Fotos unverändert. */
  photos?: VintedListingPhotoArrangement,
  /** Nur bei einem Fotoauftrag wird der frische Inhalt für den Cache übernommen. */
  onPhotoContentRead?: (content: VintedListingContent) => void,
  /** Lädt gespeicherte Vinted-Fotos für einen Zuschnitt. */
  downloadPhoto?: VintedListingPhotoDownload,
  preparedReplacements: readonly VintedListingPhotoReplacement[] = [],
  onSavedPhotos?: (urls: readonly string[]) => void,
  onPreparedPhotos?: (urls: readonly string[]) => Promise<void>,
  categoryPath: readonly number[] = [],
): Promise<VintedEditResult> {
  if (
    typeof accountId !== 'string' ||
    typeof externalId !== 'string' ||
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !/^[1-9][0-9]{0,31}$/.test(externalId)
  )
    throw invalidVintedListingUpdate();
  // Eine Seite mit Benutzerarbeit wird weder verwendet noch geschlossen.
  if (page.url() !== 'about:blank') throw new Error('Die Inseratseite ist nicht neu reserviert.');
  try {
    photos = withVintedListingPhotoReplacements(photos, preparedReplacements);
  } catch {
    await closeReservedListingPage(page);
    throw invalidVintedListingUpdate();
  }
  const run = new VintedListingUpdateRun({
    page,
    accountId,
    externalId,
    base: expected,
    desired,
    authorizeChange,
    confirmationTimeoutMs,
    photos,
    downloadPhoto,
    preparedReplacements,
    onSavedPhotos,
    onPreparedPhotos,
    categoryPath,
  });
  try {
    await run.authorize();
    await run.openForm();
    await run.check();
    run.step = 'read';
    if (!onPhotoContentRead)
      return (await updateVintedTextsAndPhotos(run)) ?? (await updateVintedListingThroughForm(run));
    const fresh = await readOpenVintedListingContent(page, accountId, externalId, run.check);
    if (fresh.content.categoryId !== expected.categoryId) return 'conflict';
    run.base = fresh.content;
    run.desired = fresh.content;
    onPhotoContentRead(fresh.content);
    return (
      (await updateVintedTextsAndPhotos(run, fresh)) ?? (await updateVintedListingThroughForm(run))
    );
  } catch (error) {
    throw run.failure(error);
  } finally {
    // Eine fehlende Antwort auf das Schließen des eigenen Tabs darf das Ergebnis nicht verlieren.
    await closeReservedListingPage(page);
  }
}
