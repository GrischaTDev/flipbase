import { setTimeout as wait } from 'node:timers/promises';
import type { Page } from 'playwright';
import { parseConversationItem } from './vinted-conversation-import.ts';
import type { VintedImportEntry } from './vinted-account-import-contracts.ts';
import {
  atImportStage,
  classifyBrowserReadFailure,
  VintedImportRequestError,
} from './vinted-account-import-errors.ts';
import type { VintedAccountIdentity } from './vinted-browser-reader.ts';
import { VintedDirectReadRejectedError } from './vinted-direct-reader.ts';
import { negotiationProviderTime } from './vinted-negotiation-contracts.ts';
import {
  countOrNull,
  decimalOrNull,
  identifierOrNull,
  imageUrlOrNull,
  recordOrNull,
  textOrNull,
} from './vinted-response-values.ts';
import {
  isVintedSessionRenewal,
  recordVintedGuestDenial,
  waitForVintedSessionRenewal,
} from './vinted-session-renewal.ts';
import {
  readListPages,
  readVintedJson,
  type SourceReadContext,
  type VintedListRead,
  type VintedReadSource,
} from './vinted-source-read.ts';
import {
  parseVintedWalletBalance,
  type VintedWalletBalance,
  vintedWalletBalancePath,
} from './vinted-wallet-balance.ts';

function parseFeedbacks(rawFeedbacks: unknown[], fallbackDate: string): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];
  const ids = new Set<string>();
  for (const raw of rawFeedbacks) {
    const item = recordOrNull(raw);
    const id =
      identifierOrNull(item?.['id']) ?? (item?.['id'] !== undefined ? String(item['id']) : null);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const author =
      recordOrNull(item?.['author']) ??
      recordOrNull(item?.['user']) ??
      recordOrNull(item?.['opposite_user']);
    const authorName =
      textOrNull(author?.['login']) ??
      textOrNull(author?.['username']) ??
      textOrNull(author?.['name']);
    const isAutoFlag =
      item?.['system_feedback'] === true ||
      item?.['is_automatic'] === true ||
      textOrNull(item?.['feedback_type']) === 'automatic';
    const textStr =
      textOrNull(item?.['feedback']) ??
      textOrNull(item?.['body']) ??
      textOrNull(item?.['comment']) ??
      '';
    const isAutomatic = isAutoFlag
      ? true
      : item?.['system_feedback'] === false || item?.['is_automatic'] === false
        ? false
        : null;
    const rawRating = countOrNull(item?.['rating']);
    const ratingNum = rawRating !== null && rawRating <= 5 ? rawRating : null;
    const transaction = recordOrNull(item?.['transaction']);
    const { itemId, itemImageUrl, itemTitle } = parseConversationItem(item);
    const conversationId = identifierOrNull(
      item?.['conversation_id'] ?? transaction?.['conversation_id'],
    );
    const occurredAt =
      negotiationProviderTime(item?.['created_at_ts'], fallbackDate) ??
      negotiationProviderTime(item?.['created_at'], fallbackDate) ??
      negotiationProviderTime(item?.['updated_at'], fallbackDate);
    list.push({
      id,
      authorName: authorName ?? (isAutomatic ? 'Vinted System' : null),
      authorImageUrl: imageUrlOrNull(recordOrNull(author?.['photo'])?.['url']),
      rating: ratingNum,
      text: textStr,
      occurredAt: occurredAt ?? fallbackDate,
      occurredAtVerified: occurredAt !== null,
      isAutomatic,
      itemTitle: itemTitle ?? textOrNull(transaction?.['title']),
      ...(itemId && { itemId }),
      ...(itemImageUrl && { itemImageUrl }),
      ...(conversationId && { conversationId }),
    });
  }
  return list;
}

/**
 * Liest den Geldbeutel als letzten Abruf und getrennt vom Abrufkontext: Ein Fehler hier
 * sperrt keine weiteren Abrufe, pausiert keinen Zeitplan und bricht den Abgleich nicht ab.
 */
export async function readVintedWallet(
  page: VintedReadSource,
  reads: SourceReadContext,
  observedAt: string,
): Promise<VintedWalletBalance | null> {
  if (reads.blocked) return null;
  // Eine abgelaufene Sitzungsfreigabe beendet den Abgleich wie bei jedem anderen Abruf.
  await atImportStage('profile', reads.authorize);
  reads.count++;
  try {
    return parseVintedWalletBalance(
      await readVintedJson(page, vintedWalletBalancePath),
      observedAt,
    );
  } catch (error) {
    if (error instanceof VintedDirectReadRejectedError) throw error;
    return null;
  }
}

/**
 * Prüft, ob im Browser nach einem HTTP-403-Fehler auf `/api/v2/users/current` gar keine
 * angemeldete Nutzer-Sitzung mehr vorliegt (fehlendes `access_token_web` oder Gast-Token
 * `scope: "public"` nach `/web/api/auth/expire-cookies`).
 */
export async function hasLoggedOutVintedAccessCookie(page: Page): Promise<boolean> {
  try {
    if (typeof page.context !== 'function') return false;
    const context = page.context();
    if (!context || typeof context.cookies !== 'function') return false;
    const cookies = await context.cookies('https://www.vinted.de/api/v2/users/current');
    const token = cookies.find((cookie) => cookie.name === 'access_token_web')?.value;
    if (!token) return true;
    const payload = recordOrNull(
      JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')),
    );
    return typeof payload?.['scope'] === 'string' && payload['scope'] !== 'user';
  } catch {
    return false;
  }
}

/** Liest das angemeldete Konto im Browser und wartet eine laufende Sitzungserneuerung ab. */
export async function readBrowserProfile(
  page: Page,
  authorize: () => Promise<void>,
  reads: SourceReadContext,
  sessionRenewalWaitMs: number,
): Promise<unknown> {
  // Solange Vinted erneuert, wird nichts abgefragt: Die Abfrage würde abgelehnt, und die
  // Erneuerung soll ungestört zu Ende laufen.
  if (isVintedSessionRenewal(page)) {
    let isRenewed: boolean;
    try {
      isRenewed = await waitForVintedSessionRenewal(page, authorize, sessionRenewalWaitMs);
    } catch (loadError) {
      throw new VintedImportRequestError(
        'browser_context',
        undefined,
        classifyBrowserReadFailure(loadError),
      );
    }
    if (!isRenewed) throw new VintedImportRequestError('unauthorized');
  }
  try {
    return await readVintedJson(page, '/api/v2/users/current', reads);
  } catch (error) {
    if (error instanceof VintedImportRequestError && error.reason === 'forbidden') {
      // Vinted antwortet bei einer abgemeldeten Gast-Sitzung (`scope: "public"`) mit HTTP 403
      // (`code: 106`) statt 401. Das ist eine abgelaufene Anmeldung, keine Kontosperre.
      if (await hasLoggedOutVintedAccessCookie(page)) {
        recordVintedGuestDenial(page, error.restrictionProbe?.fields['code']);
        throw new VintedImportRequestError('unauthorized');
      }
    }
    if (!(error instanceof VintedImportRequestError) || error.reason !== 'unauthorized')
      throw error;
    // Die gespeicherte Anmeldung kann erst durch die Seiteninitialisierung
    // erneuert werden. Läuft Vinteds Erneuerung bereits, wird sie abgewartet;
    // sonst einmal neu laden. Danach höchstens drei Prüfungen.
    const currentUrl = new URL(page.url());
    if (
      currentUrl.origin !== 'https://www.vinted.de' ||
      currentUrl.pathname.startsWith('/member/login')
    )
      throw error;
    await authorize();
    if (!isVintedSessionRenewal(page)) {
      try {
        await page.goto('https://www.vinted.de/', { waitUntil: 'load', timeout: 20_000 });
      } catch (reloadError) {
        throw new VintedImportRequestError(
          'browser_context',
          undefined,
          classifyBrowserReadFailure(reloadError),
        );
      }
    }
    // Auch das Neuladen kann auf der Erneuerungsseite landen.
    let isRenewed: boolean;
    try {
      isRenewed = await waitForVintedSessionRenewal(page, authorize, sessionRenewalWaitMs);
    } catch (loadError) {
      throw new VintedImportRequestError(
        'browser_context',
        undefined,
        classifyBrowserReadFailure(loadError),
      );
    }
    if (!isRenewed) throw error;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await wait(750 * attempt);
      await authorize();
      if (
        new URL(page.url()).origin !== 'https://www.vinted.de' ||
        new URL(page.url()).pathname.startsWith('/member/login')
      )
        throw error;
      try {
        return await readVintedJson(page, '/api/v2/users/current', reads);
      } catch (retryError) {
        if (
          retryError instanceof VintedImportRequestError &&
          retryError.reason === 'forbidden' &&
          (await hasLoggedOutVintedAccessCookie(page))
        ) {
          recordVintedGuestDenial(page, retryError.restrictionProbe?.fields['code']);
          throw new VintedImportRequestError('unauthorized');
        }
        if (
          !(retryError instanceof VintedImportRequestError) ||
          retryError.reason !== 'unauthorized' ||
          attempt === 2
        )
          throw retryError;
      }
    }
    throw error;
  }
}

/** Profilangaben des angemeldeten Kontos samt Bewertungen. */
export function vintedProfileEntry(
  identity: VintedAccountIdentity,
  user: Record<string, unknown> | null,
  feedbackValues: unknown[],
  observedAt: string,
): VintedImportEntry {
  return {
    kind: 'profile',
    externalId: identity.id,
    sortAt: observedAt,
    body: {
      username: identity.username,
      displayName: textOrNull(user?.['name']) ?? identity.username,
      location: textOrNull(user?.['city']),
      bio:
        typeof (user?.['about'] ?? user?.['bio']) === 'string'
          ? (user?.['about'] ?? user?.['bio'])
          : null,
      bioState: typeof (user?.['about'] ?? user?.['bio']) === 'string' ? 'loaded' : 'not_loaded',
      imageUrl: imageUrlOrNull(recordOrNull(user?.['photo'])?.['url']),
      feedbackCount: countOrNull(user?.['feedback_count']),
      feedbackReputation: decimalOrNull(user?.['feedback_reputation']),
      positiveFeedbackCount: countOrNull(user?.['positive_feedback_count']),
      neutralFeedbackCount: countOrNull(user?.['neutral_feedback_count']),
      negativeFeedbackCount: countOrNull(user?.['negative_feedback_count']),
      itemCount: countOrNull(user?.['item_count']),
      feedbacks: parseFeedbacks(feedbackValues, observedAt),
      observedAt,
    },
  };
}

/** Liest die Bewertungen des Kontos seitenweise. */
export function readVintedFeedback(
  source: VintedReadSource,
  accountId: string,
  reads: SourceReadContext,
): Promise<VintedListRead> {
  return readListPages(
    source,
    (number) => `/api/v2/feedbacks?user_id=${accountId}&page=${number}&per_page=20`,
    'user_feedbacks',
    reads.authorize,
    'profile',
    reads,
  );
}
