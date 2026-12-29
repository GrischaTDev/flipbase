import type { Page, Request, Response } from 'playwright';
import { vintedMainApiPath } from './vinted-page-services.ts';

/**
 * Vinteds eigene Antwort auf das Speichern eines bestehenden Inserats. `saved` enthält das
 * gespeicherte Inserat. `acknowledged` meldet eine erfolgreiche HTTP-Antwort ohne Artikeldaten.
 * Erst der gespeicherte Stand belegt die Änderung. `rejected` meldet einen Fehlerstatus.
 */
export type VintedListingSaveResponse =
  | { outcome: 'saved'; item: unknown }
  | { outcome: 'acknowledged' }
  | { outcome: 'rejected'; httpStatus: number };

export interface VintedListingSaveObserver {
  /** Löst mit der ersten passenden Antwort auf, sonst nach Ablauf der Frist mit `null`. */
  result: Promise<VintedListingSaveResponse | null>;
  close: () => Promise<void>;
}

const writeMethods = new Set(['PUT', 'PATCH', 'POST']);

async function readSavedItem(
  response: Response,
  itemId: string,
): Promise<VintedListingSaveResponse> {
  const type = response.headers()['content-type'] ?? '';
  if (response.status() !== 204 && /^application\/json(?:\s*;|$)/i.test(type)) {
    try {
      const text = await response.text();
      if (text.length <= 1_048_576) {
        const body: unknown = JSON.parse(text);
        const item = body && typeof body === 'object' && 'item' in body ? body.item : null;
        const id = item && typeof item === 'object' && 'id' in item ? item.id : null;
        if (id === itemId || (Number.isSafeInteger(id) && String(id) === itemId))
          return { outcome: 'saved', item };
      }
    } catch {
      // Bei einem Dokumentwechsel kann der Antworttext fehlen. Dann entscheidet das Nachlesen.
    }
  }
  return { outcome: 'acknowledged' };
}

/**
 * Liest die Antwort des echten Speicheraufrufs der Bearbeitungsmaske mit, ohne sie zu verändern
 * oder selbst etwas zu senden. Nur neu gestartete Schreibanfragen des Hauptframes zählen.
 * Bleibt die Antwort aus, entscheidet weiterhin das Nachlesen; ein fehlender Beleg ist keine Ablehnung.
 */
export async function observeVintedListingSave(
  page: Page,
  itemId: string,
  timeoutMs: number,
): Promise<VintedListingSaveObserver> {
  if (!/^[1-9][0-9]{0,31}$/.test(itemId)) throw new Error('Ungültige Inseratkennung.');
  const target = '/api/v2/item_upload/items/' + itemId;
  let finish: (value: VintedListingSaveResponse | null) => void = () => undefined;
  const result = new Promise<VintedListingSaveResponse | null>((resolve) => {
    finish = resolve;
  });
  let accepting = true;
  const onRequest = async (request: Request): Promise<void> => {
    try {
      if (
        !writeMethods.has(request.method().toUpperCase()) ||
        vintedMainApiPath(request.url()) !== target ||
        request.redirectedFrom() ||
        request.serviceWorker() ||
        request.frame() !== page.mainFrame()
      )
        return;
      const response = await request.response();
      if (!accepting || !response || response.fromServiceWorker()) return;
      const status = response.status();
      // Vinteds Seite erneuert nach 401 die Anmeldung und sendet danach selbst noch einmal.
      if (status === 401) return;
      if (status >= 400 && status < 500) {
        accepting = false;
        finish({ outcome: 'rejected', httpStatus: status });
      } else if (status >= 200 && status < 300) {
        // Vor dem Lesen reservieren, damit keine spätere Antwort die erste überholt.
        accepting = false;
        finish(await readSavedItem(response, itemId));
      }
    } catch {
      // Bei abgebrochenen Anfragen und fehlender Frame-Zuordnung bleibt der Beleg offen.
    }
  };
  page.on('request', onRequest);
  const timer = setTimeout(() => finish(null), timeoutMs);
  const observed = result.finally(() => {
    accepting = false;
    clearTimeout(timer);
    page.off('request', onRequest);
  });
  return {
    result: observed,
    close: async () => {
      finish(null);
      await observed;
    },
  };
}
