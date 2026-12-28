import type { VintedImportEntry } from './vinted-account-import-contracts.ts';
import {
  atImportStage,
  VintedImportReadError,
  VintedImportRequestError,
} from './vinted-account-import-errors.ts';
import { VintedDirectReader, VintedDirectReadRejectedError } from './vinted-direct-reader.ts';
import {
  parseVintedItemPagePublicationAgeLabel,
  parseVintedPublicationAge,
  vintedPublicationAgeLabel,
  type VintedPublicationAge,
  type VintedPublicationVersion,
} from './vinted-publication-age.ts';
import {
  itemCreationTime,
  publicationDescription,
  publicationSortTime,
  publicationState,
} from './vinted-publication-import.ts';
import { identifierOrNull, pastTimestampOrNull, recordOrNull } from './vinted-response-values.ts';
import {
  readVintedJson,
  type SourceReadContext,
  type VintedReadSource,
} from './vinted-source-read.ts';

function directItemPagePath(item: Record<string, unknown>, id: string): string {
  const validPath = new RegExp(`^/items/${id}(?:-[A-Za-z0-9._~%-]{1,200})?$`, 'i');
  const rawPath = item['path'];
  if (typeof rawPath === 'string' && validPath.test(rawPath)) return rawPath;
  const rawUrl = item['url'];
  if (typeof rawUrl === 'string') {
    try {
      const address = new URL(rawUrl);
      if (address.origin === 'https://www.vinted.de' && validPath.test(address.pathname))
        return address.pathname;
    } catch {
      // Ungültige Adressen fallen auf die numerische Artikelkennung zurück.
    }
  }
  return `/items/${id}`;
}

async function readDirectPublicationAge(
  source: VintedDirectReader,
  path: string,
  expectedId: string,
  context?: SourceReadContext,
): Promise<{ publicationAgeLabel: string | null; stop: boolean }> {
  if (context) context.count++;
  const response = await source.read(path, { optional: true });
  if (response.status === 429 || response.status === 403 || response.failure)
    return { publicationAgeLabel: null, stop: response.status === 429 || response.status === 403 };
  if (response.status !== 200 || response.isHtml !== true)
    return { publicationAgeLabel: null, stop: false };
  return {
    publicationAgeLabel: parseVintedItemPagePublicationAgeLabel(response.body, expectedId),
    stop: false,
  };
}

const maxPublicationAgeReadsPerSync = 30;
const maxDescriptionReadsPerSync = 30;
const descriptionRetryInterval = 60 * 60 * 1000;

interface PublicationAgeState {
  publicationAge: VintedPublicationAge | null;
  publicationAgeCheckedAt: string | null;
  createdAt: string | null;
  occurredAt: string | null;
}

interface PublicationDescriptionState {
  text: string;
  textState: 'loaded';
  descriptionReadAt: string | null;
  descriptionSourceUpdatedAt: string | null;
}

/** Nachgeladene Zusatzangaben je Inseratkennung. */
export interface VintedPublicationDetails {
  readonly ages: ReadonlyMap<string, PublicationAgeState>;
  readonly descriptions: ReadonlyMap<string, PublicationDescriptionState>;
  readonly descriptionAttempts: ReadonlyMap<string, string>;
}

/** Ergänzt Alter und Beschreibung, die Vinteds Kleiderschrankliste nicht mitliefert. */
export async function readVintedPublicationDetails(
  source: VintedReadSource,
  accountId: string,
  itemValues: unknown[],
  previousVersions: VintedPublicationVersion[],
  observedAt: string,
  reads: SourceReadContext,
): Promise<VintedPublicationDetails> {
  const previousPublications = new Map(previousVersions.map((entry) => [entry.externalId, entry]));
  const ages = await readPublicationAges(
    source,
    accountId,
    itemValues,
    previousPublications,
    observedAt,
    reads,
  );
  const descriptions = await readPublicationDescriptions(
    source,
    accountId,
    itemValues,
    previousPublications,
    observedAt,
    reads,
  );
  return { ages, ...descriptions };
}

async function readPublicationAges(
  source: VintedReadSource,
  accountId: string,
  itemValues: unknown[],
  previousPublications: ReadonlyMap<string, VintedPublicationVersion>,
  observedAt: string,
  reads: SourceReadContext,
): Promise<Map<string, PublicationAgeState>> {
  const publicationAges = new Map<string, PublicationAgeState>();
  const candidatesForAge = itemValues
    .flatMap((raw) => {
      const item = recordOrNull(raw);
      const id = identifierOrNull(item?.['id']);
      if (!item || !id || identifierOrNull(item['user_id']) !== accountId) return [];
      const state = publicationState(item);
      if (state === 'ended') return [];
      const previous = previousPublications.get(id);
      const wasDraft = previous?.publicationState === 'draft';
      const unpublished = state === 'draft' || state === 'hidden' || state === 'processing';
      const publicationAge =
        unpublished || wasDraft ? null : parseVintedPublicationAge(previous?.publicationAge);
      const createdAt =
        itemCreationTime(item, observedAt) ?? pastTimestampOrNull(previous?.createdAt, observedAt);
      const occurredAt =
        (state === 'active' || state === 'reserved') && !wasDraft
          ? pastTimestampOrNull(previous?.occurredAt, observedAt)
          : null;
      const checkedAt =
        unpublished || wasDraft ? null : pastTimestampOrNull(previous?.checkedAt, observedAt);
      publicationAges.set(id, {
        publicationAge,
        publicationAgeCheckedAt: checkedAt,
        createdAt,
        occurredAt,
      });
      // Die Erstellung eines Entwurfs belegt keine Veröffentlichung; das Anbieter-Alter ergänzen.
      return unpublished || occurredAt || publicationAge
        ? []
        : [
            {
              id,
              itemPath: directItemPagePath(item, id),
              checkedAt: Date.parse(checkedAt ?? '') || 0,
            },
          ];
    })
    .sort((left, right) => left.checkedAt - right.checkedAt);
  // Fehlende Altersangaben je Lauf begrenzen, damit große Konten (>400 Artikel) nicht in Vinteds
  // 429-Limit laufen; folgende Hintergrund-Abgleiche vervollständigen den Rest automatisch.
  const publicationAgeRetryInterval = 60 * 60 * 1000;
  for (const candidate of candidatesForAge
    .filter((entry) => Date.parse(observedAt) - entry.checkedAt >= publicationAgeRetryInterval)
    .slice(0, maxPublicationAgeReadsPerSync)) {
    if (
      reads.blocked ||
      (source instanceof VintedDirectReader && (source.rejection || source.isRateLimited))
    )
      break;
    await atImportStage('publications', reads.authorize);
    const cached = publicationAges.get(candidate.id)!;
    cached.publicationAgeCheckedAt = observedAt;
    try {
      if (source instanceof VintedDirectReader) {
        const directAge = await readDirectPublicationAge(
          source,
          candidate.itemPath,
          candidate.id,
          reads,
        );
        cached.publicationAge =
          vintedPublicationAgeLabel(directAge.publicationAgeLabel, observedAt) ??
          cached.publicationAge;
        if (directAge.stop) break;
      } else {
        const detail = recordOrNull(await readVintedJson(source, `/items/${candidate.id}`, reads));
        cached.publicationAge =
          vintedPublicationAgeLabel(detail?.['publicationAgeLabel'], observedAt) ??
          cached.publicationAge;
      }
    } catch (error) {
      if (error instanceof VintedDirectReadRejectedError) throw error;
      if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
        throw new VintedImportReadError('publications', error);
      // Ein fehlendes Zusatzfeld macht die vollständige Kleiderschrankliste nicht unvollständig.
      if (reads.blocked) break;
    }
  }
  return publicationAges;
}

async function readPublicationDescriptions(
  source: VintedReadSource,
  accountId: string,
  itemValues: unknown[],
  previousPublications: ReadonlyMap<string, VintedPublicationVersion>,
  observedAt: string,
  reads: SourceReadContext,
): Promise<Pick<VintedPublicationDetails, 'descriptions' | 'descriptionAttempts'>> {
  const descriptions = new Map<string, PublicationDescriptionState>();
  const descriptionAttempts = new Map<string, string>();
  const descriptionCandidates: { id: string; updatedAt: string | null; attemptedAt: number }[] = [];
  for (const raw of itemValues) {
    const item = recordOrNull(raw);
    const id = identifierOrNull(item?.['id']);
    if (
      !item ||
      !id ||
      identifierOrNull(item['user_id']) !== accountId ||
      publicationState(item) === 'ended'
    )
      continue;
    const updatedAt =
      pastTimestampOrNull(item['updated_at_ts'], observedAt) ??
      pastTimestampOrNull(item['updated_at'], observedAt);
    const listedText = publicationDescription(item['description']);
    if (listedText !== null) {
      descriptions.set(id, {
        text: listedText,
        textState: 'loaded',
        descriptionReadAt: observedAt,
        descriptionSourceUpdatedAt: updatedAt,
      });
      continue;
    }
    const previous = previousPublications.get(id);
    const lastAttempt = pastTimestampOrNull(previous?.descriptionAttemptedAt, observedAt);
    if (lastAttempt) descriptionAttempts.set(id, lastAttempt);
    const cachedText = publicationDescription(previous?.description);
    const readAt = pastTimestampOrNull(previous?.descriptionReadAt, observedAt);
    const cachedVersion = pastTimestampOrNull(previous?.descriptionSourceUpdatedAt, observedAt);
    if (cachedText !== null)
      descriptions.set(id, {
        text: cachedText,
        textState: 'loaded',
        descriptionReadAt: readAt,
        descriptionSourceUpdatedAt: cachedVersion,
      });
    // Unveränderte Texte nicht mit jedem Intervall erneut laden. Ohne belastbare
    // Änderungsversion einmal täglich abgleichen, damit externe Änderungen sichtbar bleiben.
    const stale = !readAt || Date.parse(observedAt) - Date.parse(readAt) >= 24 * 60 * 60 * 1000;
    const attemptedAt = lastAttempt ? Date.parse(lastAttempt) : 0;
    if (
      (!lastAttempt || Date.parse(observedAt) - attemptedAt >= descriptionRetryInterval) &&
      (cachedText === null || (updatedAt !== null ? cachedVersion !== updatedAt : stale))
    )
      descriptionCandidates.push({ id, updatedAt, attemptedAt });
  }
  // Pro Durchlauf höchstens 30 fehlende Beschreibungen nachladen; der Rest folgt in den nächsten
  // regulären Abgleichen, ohne das Konto in Vinteds Rate-Limit zu treiben.
  for (const candidate of descriptionCandidates
    .sort((left, right) => left.attemptedAt - right.attemptedAt)
    .slice(0, maxDescriptionReadsPerSync)) {
    if (reads.blocked) break;
    await atImportStage('publications', reads.authorize);
    descriptionAttempts.set(candidate.id, observedAt);
    try {
      // Derselbe GET wie in Vinteds eigener Bearbeitungsmaske, ohne Seitennavigation.
      const detail = recordOrNull(
        recordOrNull(
          await readVintedJson(source, `/api/v2/item_upload/items/${candidate.id}`, reads),
        )?.['item'],
      );
      const text = publicationDescription(detail?.['description']);
      if (
        !detail ||
        identifierOrNull(detail['id']) !== candidate.id ||
        (detail['user_id'] != null && identifierOrNull(detail['user_id']) !== accountId) ||
        text === null
      )
        continue;
      descriptions.set(candidate.id, {
        text,
        textState: 'loaded',
        descriptionReadAt: observedAt,
        descriptionSourceUpdatedAt:
          candidate.updatedAt ??
          pastTimestampOrNull(detail['updated_at_ts'], observedAt) ??
          pastTimestampOrNull(detail['updated_at'], observedAt),
      });
    } catch (error) {
      if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
        throw new VintedImportReadError('publications', error);
      // Ein fehlgeschlagener Zusatzabruf darf den letzten bestätigten Text nicht löschen.
      if (
        reads.blocked ||
        ['timeout', 'network', 'provider_unavailable', 'browser_context'].includes(error.reason)
      )
        break;
    }
  }
  return { descriptions, descriptionAttempts };
}

/** Übernimmt die nachgeladenen Angaben und ordnet das Inserat nach seinem belegten Alter ein. */
export function applyPublicationDetails(
  entry: VintedImportEntry,
  details: VintedPublicationDetails,
  observedAt: string,
): void {
  const description = details.descriptions.get(entry.externalId);
  if (description) {
    Object.assign(entry.body, description);
    if (entry.body['listingSourceUpdatedAt'] === null && description.descriptionSourceUpdatedAt)
      entry.body['listingSourceUpdatedAt'] = description.descriptionSourceUpdatedAt;
  }
  const descriptionAttemptedAt = details.descriptionAttempts.get(entry.externalId);
  if (descriptionAttemptedAt !== undefined)
    entry.body['descriptionAttemptedAt'] = descriptionAttemptedAt;
  const age = details.ages.get(entry.externalId);
  if (age) {
    Object.assign(entry.body, age);
    entry.sortAt = publicationSortTime(entry.body, observedAt);
  }
}
