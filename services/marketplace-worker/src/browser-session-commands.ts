import { randomUUID } from 'node:crypto';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import type { VintedSessionRefresh } from './vinted-session-renewal.ts';
import type { MarketplaceSyncStageProgress } from './supabase-marketplace-operation-store.ts';
import type { VintedListingSaveDiagnostic } from './vinted-browser-listing-save.ts';
import type { VintedLoginDiagnosticEvent } from './vinted-browser-login.ts';
import {
  parseVintedLoginDiagnostic,
  vintedLoginDiagnosticLimit,
} from './vinted-login-diagnostics.ts';
import { browserActionError } from './browser-action-errors.ts';
import { browserCommandLimit, type BrowserActionEvent } from './browser-action-contracts.ts';
import { commandRecord } from './browser-action-input.ts';
import { executeBrowserAction } from './isolated-browser-actions.ts';

interface PendingAction {
  id: string;
  sequence: number;
  event?: BrowserActionEvent;
  preparedPhotos?: readonly string[];
  savedPhotos?: readonly string[];
  saveDiagnostic?: VintedListingSaveDiagnostic;
  loginDiagnostics?: VintedLoginDiagnosticEvent[];
  sessionRefresh?: VintedSessionRefresh;
  acknowledge?: (payload?: unknown) => void;
  reject?: (error: Error) => void;
  changed?: () => void;
  cancelled: boolean;
  finished: Promise<void>;
}

type WithoutSequence<Event> = Event extends { sequence: number } ? Omit<Event, 'sequence'> : never;
type PayloadEvent = WithoutSequence<
  Extract<BrowserActionEvent, { kind: 'listing_photo' | 'listing_source_deleted' }>
>;

/** Eine Sitzung bearbeitet feste Aktionen nacheinander; Freigaben kommen vom Controller. */
export class BrowserSessionCommands {
  private pending?: PendingAction;
  private readonly browser: BrowserInfo;
  constructor(browser: BrowserInfo) {
    this.browser = browser;
  }

  async request(input: unknown): Promise<unknown> {
    const request = commandRecord(input);
    if (request.action === 'ready' && Object.keys(request).length === 1) return { ready: true };
    if (request.action === 'start') {
      if (
        Object.keys(request).some((key) => !['action', 'operation'].includes(key)) ||
        this.pending
      )
        throw new Error('Browseraktion läuft bereits');
      let finish!: () => void;
      const pending: PendingAction = {
        id: randomUUID(),
        sequence: 0,
        cancelled: false,
        finished: new Promise<void>((resolve) => {
          finish = resolve;
        }),
      };
      this.pending = pending;
      void executeBrowserAction(
        this.browser,
        request.operation,
        () => this.pause(pending, 'authorize'),
        (stage, progress) => this.pause(pending, 'stage', stage, undefined, progress),
        async (original, offered) => {
          await this.pause(pending, 'offer_price', undefined, { original, offered });
          return true;
        },
        {
          beginWrite: () => this.pause(pending, 'listing_begin'),
          recordSourceDeletion: ({ externalId, verifiedAt }) =>
            this.pauseForPayload(
              pending,
              { kind: 'listing_source_deleted', externalId, verifiedAt },
              40_000,
            ),
          onPreparedPhotos: async (urls) => {
            pending.preparedPhotos = urls;
          },
          onSavedPhotos: (urls) => {
            pending.savedPhotos = urls;
          },
          // Beim ersten Teil können Original und Zusatzdatei je bis zu 20 Sekunden laden.
          readPhotoChunk: (imageId, offset, asset) =>
            this.pauseForPayload(
              pending,
              { kind: 'listing_photo', imageId, offset, ...(asset ? { asset } : {}) },
              50_000,
            ),
          onSaveDiagnostic: (diagnostic) => {
            pending.saveDiagnostic = diagnostic;
          },
        },
        () => this.pause(pending, 'before_write'),
        (event) => {
          const diagnostic = parseVintedLoginDiagnostic(event);
          if (!diagnostic || pending.cancelled || this.pending !== pending) return;
          const diagnostics = (pending.loginDiagnostics ??= []);
          if (diagnostics.length === vintedLoginDiagnosticLimit) diagnostics.shift();
          diagnostics.push(diagnostic);
          pending.changed?.();
        },
        (outcome) => {
          pending.sessionRefresh = outcome;
        },
      )
        .then((value) => {
          if (Buffer.byteLength(JSON.stringify(value) ?? '') > browserCommandLimit)
            throw new Error('Browserantwort zu groß');
          // Ältere Controller ignorieren die zusätzliche, datenfreie Diagnose neben dem Ergebnis.
          this.publish(pending, {
            kind: 'result',
            value,
            ...(pending.savedPhotos ? { savedPhotos: pending.savedPhotos } : {}),
            ...(pending.saveDiagnostic ? { saveDiagnostic: pending.saveDiagnostic } : {}),
          });
        })
        .catch((error) => this.publish(pending, browserActionError(error)))
        .finally(finish);
      return { id: pending.id };
    }
    const pending = this.pending;
    if (
      !pending ||
      request.id !== pending.id ||
      Object.keys(request).some((key) => !['action', 'id', 'sequence', 'payload'].includes(key))
    )
      throw new Error('Browseraktion nicht verfügbar');
    if (request.action === 'cancel') {
      if (Object.hasOwn(request, 'payload')) throw new Error('Ungültiger Browserabbruch');
      pending.cancelled = true;
      pending.reject?.(new Error('Browseraktion abgebrochen'));
      // Laufende Aktionen ohne Freigabepause erst nach ihrem tatsächlichen Ende freigeben.
      if (pending.event?.kind === 'result' || pending.event?.kind === 'error')
        this.pending = undefined;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        // Auch die Fehlerbehandlung einer abgewiesenen Freigabe kann noch auf Chromium warten.
        // Die Quittierung muss vor dem Kanal-Timeout kommen und das tatsächliche Ende belegen.
        await Promise.race([
          pending.finished,
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => reject(new Error('Browserabbruch nicht bestätigt')), 5_000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      return { cancelled: true };
    }
    if (request.action !== 'poll' || !Number.isSafeInteger(request.sequence))
      throw new Error('Ungültige Browserfreigabe');
    const isPayloadExpected =
      !!pending.acknowledge &&
      request.sequence === pending.sequence &&
      (pending.event?.kind === 'listing_photo' || pending.event?.kind === 'listing_source_deleted');
    if (Object.hasOwn(request, 'payload') !== isPayloadExpected)
      throw new Error('Ungültige Browserantwortdaten');
    if (pending.acknowledge && request.sequence === pending.sequence) {
      const acknowledge = pending.acknowledge;
      pending.acknowledge = undefined;
      pending.reject = undefined;
      pending.event = undefined;
      acknowledge(request.payload);
    } else if (request.sequence !== pending.sequence - (pending.acknowledge ? 1 : 0))
      throw new Error('Ungültige Browserfreigabe');
    if (!pending.event && !pending.loginDiagnostics?.length)
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          pending.changed = undefined;
          resolve();
        }, 5000);
        pending.changed = () => {
          clearTimeout(timeout);
          pending.changed = undefined;
          resolve();
        };
      });
    const event = pending.event ?? { kind: 'wait' };
    if (pending.sessionRefresh) {
      const sessionRefresh = pending.sessionRefresh;
      pending.sessionRefresh = undefined;
      return { ...event, sessionRefresh };
    }
    return pending.loginDiagnostics?.length
      ? { ...event, loginDiagnostics: pending.loginDiagnostics.splice(0) }
      : event;
  }

  private publish(pending: PendingAction, event: BrowserActionEvent): void {
    if (this.pending !== pending) return;
    pending.event = event;
    pending.changed?.();
    if (pending.cancelled) this.pending = undefined;
  }
  private pause(
    pending: PendingAction,
    kind: 'authorize' | 'before_write' | 'stage' | 'offer_price' | 'listing_begin',
    stage?: 'profile' | 'publications' | 'conversations' | 'sales',
    price?: { original: number; offered: number },
    progress?: MarketplaceSyncStageProgress,
  ): Promise<void> {
    if (pending.cancelled || this.pending !== pending)
      return Promise.reject(new Error('Browseraktion abgebrochen'));
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.cancelled = true;
        reject(new Error('Browserfreigabe abgelaufen'));
      }, 15000);
      pending.acknowledge = () => {
        clearTimeout(timeout);
        resolve();
      };
      pending.reject = (error) => {
        clearTimeout(timeout);
        reject(error);
      };
      pending.sequence += 1;
      this.publish(
        pending,
        kind === 'offer_price' && price
          ? { kind, sequence: pending.sequence, ...price }
          : kind === 'stage' && stage
            ? { kind, sequence: pending.sequence, stage, ...(progress ? { progress } : {}) }
            : {
                kind:
                  kind === 'listing_begin'
                    ? 'listing_begin'
                    : kind === 'before_write'
                      ? 'before_write'
                      : 'authorize',
                sequence: pending.sequence,
                ...(kind === 'before_write' && pending.preparedPhotos
                  ? { preparedPhotos: pending.preparedPhotos }
                  : {}),
              },
      );
    });
  }
  private pauseForPayload(
    pending: PendingAction,
    event: PayloadEvent,
    timeoutMs: number,
  ): Promise<unknown> {
    if (pending.cancelled || this.pending !== pending || pending.acknowledge)
      return Promise.reject(new Error('Browseraktion abgebrochen'));
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.cancelled = true;
        reject(new Error('Browserantwort abgelaufen'));
      }, timeoutMs);
      pending.acknowledge = (payload) => {
        clearTimeout(timeout);
        resolve(payload);
      };
      pending.reject = (error) => {
        clearTimeout(timeout);
        reject(error);
      };
      pending.sequence++;
      this.publish(pending, { ...event, sequence: pending.sequence });
    });
  }
}
