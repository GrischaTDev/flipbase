import type {
  BrowserActionCallbacks,
  BrowserActionName,
  BrowserCommandTransport,
} from './browser-action-contracts.ts';
import { throwBrowserError } from './browser-action-errors.ts';
import { commandRecord, identifier, photoReceipt, text } from './browser-action-input.ts';
import { parseVintedListingSaveDiagnostic } from './vinted-browser-listing-save.ts';
import { writeVintedLoginDiagnostic } from './vinted-browser-login.ts';
import {
  parseVintedLoginDiagnostic,
  vintedLoginDiagnosticLimit,
} from './vinted-login-diagnostics.ts';
import { reportVintedSessionRefresh } from './vinted-session-renewal.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';

async function cancelBrowserAction(
  transport: BrowserCommandTransport,
  id: string,
  requireConfirmation: boolean,
): Promise<void> {
  try {
    const result = commandRecord(await transport.request({ action: 'cancel', id }));
    if (requireConfirmation && (Object.keys(result).length !== 1 || result.cancelled !== true))
      throw new Error('Browserabbruch nicht bestätigt');
  } catch {
    // Ein offener Befehl darf nach Transportverlust oder mit einem alten Controllervertrag
    // nicht als beendet gelten. Ein schon erhaltenes Endergebnis bleibt dagegen erhalten.
    if (requireConfirmation) throw new Error('Browserabbruch nicht bestätigt');
  }
}

/** Beantwortet eine freigegebene Rückfrage aus der Sitzung; nur Fotos und Löschbelege liefern Daten zurück. */
async function answerBrowserRequest(
  event: Record<string, unknown>,
  name: BrowserActionName,
  authorize: () => Promise<void>,
  { accountImport, confirmPrice, listing }: BrowserActionCallbacks,
): Promise<unknown> {
  let payload: unknown;
  if (event.kind === 'before_write') {
    if (name === 'updateListingContent' && listing?.onPreparedPhotos)
      await listing.onPreparedPhotos(photoReceipt(event.preparedPhotos, true));
    await beforeVintedWrite(authorize);
  }
  if (event.kind === 'listing_begin') {
    if (name !== 'submitListing' || !listing?.beginWrite || Object.keys(event).length !== 2)
      throw new Error('Inseratbeginn ungültig');
    await listing.beginWrite();
  }
  if (event.kind === 'listing_source_deleted') {
    if (
      name !== 'submitListing' ||
      !listing?.recordSourceDeletion ||
      Object.keys(event).length !== 4
    )
      throw new Error('Löschbeleg ungültig');
    payload = {
      isPublishDue: await listing.recordSourceDeletion({
        externalId: identifier(event.externalId),
        verifiedAt: text(event.verifiedAt, 24),
      }),
    };
  }
  if (event.kind === 'listing_photo') {
    const asset = event.asset;
    if (
      (name !== 'submitListing' && (name !== 'updateListingContent' || asset !== undefined)) ||
      !listing ||
      Object.keys(event).length !== (asset === undefined ? 4 : 5) ||
      (asset !== undefined && asset !== 'mask' && asset !== 'replacement') ||
      typeof event.imageId !== 'string' ||
      !Number.isSafeInteger(event.offset) ||
      Number(event.offset) < 0
    )
      throw new Error('Originalfotoanfrage ungültig');
    payload = await listing.photoChunk(event.imageId, Number(event.offset), asset);
  }
  if (event.kind === 'offer_price') {
    if (
      name !== 'sendFavoriteOffer' ||
      typeof event.original !== 'number' ||
      typeof event.offered !== 'number' ||
      !Number.isSafeInteger(event.original) ||
      !Number.isSafeInteger(event.offered) ||
      event.original <= 0 ||
      event.offered <= 0 ||
      event.offered >= event.original ||
      !(await confirmPrice?.(event.original, event.offered))
    )
      throw new Error('Preisangebot nicht bestätigt');
  }
  if (event.kind === 'stage') {
    const stages = ['profile', 'publications', 'conversations', 'sales'] as const;
    const stage = stages.find((stage) => stage === event.stage);
    if (!stage) throw new Error('Ungültiger Abrufschritt');
    const value = event.progress;
    const progress =
      value &&
      typeof value === 'object' &&
      'current' in value &&
      typeof value.current === 'number' &&
      Number.isSafeInteger(value.current) &&
      value.current >= 0
        ? {
            current: value.current,
            total:
              'total' in value &&
              typeof value.total === 'number' &&
              Number.isSafeInteger(value.total) &&
              value.total >= value.current
                ? value.total
                : null,
          }
        : undefined;
    await accountImport?.onStage?.(stage, progress);
  }
  return payload;
}

/** Startet eine Aktion in der Sitzung und begleitet sie bis zu ihrem geprüften Ergebnis. */
export async function runBrowserCommand(
  transport: BrowserCommandTransport,
  checkResult: (name: BrowserActionName, input: unknown) => unknown,
  name: BrowserActionName,
  argumentsList: unknown[],
  authorize: () => Promise<void> = async () => undefined,
  callbacks: BrowserActionCallbacks = {},
): Promise<unknown> {
  await authorize();
  const started = commandRecord(
    await transport.request({ action: 'start', operation: { name, arguments: argumentsList } }),
  );
  const id = text(started.id, 36);
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Ungültiger Browserauftrag');
  let sequence = 0;
  let payload: unknown;
  let terminalReceived = false;
  const deadline = Date.now() + 12 * 60_000;
  try {
    while (Date.now() < deadline) {
      const event = commandRecord(
        await transport.request({
          action: 'poll',
          id,
          sequence,
          ...(payload === undefined ? {} : { payload }),
        }),
      );
      terminalReceived = event.kind === 'result' || event.kind === 'error';
      if (name === 'importAccount' && event.sessionRefresh !== undefined)
        reportVintedSessionRefresh(event.sessionRefresh, callbacks.accountImport?.onSessionRefresh);
      // Auch vor einer entzogenen Freigabe den bereits begonnenen Versuch übernehmen.
      if (
        name === 'login' &&
        callbacks.login &&
        Array.isArray(event.loginDiagnostics) &&
        event.loginDiagnostics.length <= vintedLoginDiagnosticLimit
      ) {
        for (const input of event.loginDiagnostics) {
          const diagnostic = parseVintedLoginDiagnostic(input);
          if (diagnostic?.attemptId === callbacks.login.context.attemptId)
            writeVintedLoginDiagnostic(diagnostic, callbacks.login.onDiagnostic);
        }
      }
      payload = undefined;
      if (event.kind === 'wait') {
        await authorize();
        continue;
      }
      if (
        event.kind === 'authorize' ||
        event.kind === 'before_write' ||
        event.kind === 'stage' ||
        event.kind === 'offer_price' ||
        event.kind === 'listing_begin' ||
        event.kind === 'listing_source_deleted' ||
        event.kind === 'listing_photo'
      ) {
        if (event.sequence !== sequence + 1 || sequence >= 10000)
          throw new Error('Ungültige Browserfreigabe');
        // Eine bereits bestätigte Löschung wird auch nach einer entzogenen Freigabe festgehalten.
        if (event.kind !== 'listing_source_deleted') await authorize();
        payload = await answerBrowserRequest(event, name, authorize, callbacks);
        sequence += 1;
        continue;
      }
      if (
        event.kind === 'result' &&
        name === 'submitListing' &&
        event.saveDiagnostic !== undefined
      ) {
        // Nur die festen Diagnosefelder übernehmen; ein ungültiger Wert ändert das Ergebnis nicht.
        const diagnostic = parseVintedListingSaveDiagnostic(event.saveDiagnostic);
        if (diagnostic) {
          try {
            callbacks.listing?.onSaveDiagnostic?.(diagnostic);
          } catch {
            // Das Protokoll darf das Inseratergebnis nicht verändern.
          }
        }
      }
      // Ein bereits belegtes Ergebnis erteilt keine neue Browserfreigabe.
      if (
        event.kind === 'result' &&
        [
          'sendMessage',
          'sendFavoriteMessage',
          'sendFavoriteOffer',
          'sendNegotiation',
          'sendBuyer',
          'submitListing',
        ].includes(name)
      )
        return checkResult(name, event.value);
      await authorize();
      if (event.kind === 'error') throwBrowserError(event);
      if (event.kind !== 'result') throw new Error('Ungültige Browserantwort');
      if (
        name === 'updateListingContent' &&
        event.value === 'confirmed' &&
        event.savedPhotos !== undefined
      )
        callbacks.listing?.onSavedPhotos?.(photoReceipt(event.savedPhotos));
      return checkResult(name, event.value);
    }
    throw new Error('Browseraktion abgelaufen');
  } finally {
    await cancelBrowserAction(transport, id, !terminalReceived);
  }
}
