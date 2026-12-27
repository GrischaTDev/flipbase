import { parseVintedTransferSource } from '../../../../../../../supabase/functions/_shared/kleinanzeigen-listing-validation.mjs';
import { VintedAccountActionRejectedError } from '../../actions/services/vinted-account-action-transport';
import type { VintedListingEditIntent } from '../../../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import type { VintedAccountAction } from '../../actions/models/vinted-account-action';
import {
  parseVintedProfileDetails,
  parseVintedProfileOptions,
  type VintedProfileChanges,
  type VintedProfileDetails,
  type VintedProfileOption,
} from '../models/vinted-profile-edit.models';
import type { VintedListingPhotoArrangement } from '../../listings/models/vinted-listing-edit-form';
import {
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  type VintedListingCategoryFields,
  type VintedListingCurrentContent,
} from '../../listings/models/vinted-listing-category-fields';
import type { VintedListingContent } from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import type { AccountScope } from '../../../shared/models/marketplace.models';
import type { VintedListingReadResult } from '../../listings/models/vinted-listing-description';
import type {
  CloudBrowserScope,
  VintedListingEditFields,
} from '../models/marketplace-browser-contracts';
import {
  VintedEditUnconfirmedError,
  VintedListingChangedError,
  VintedListingNotSavedError,
  VintedAccountBusyError,
  VintedListingRelistingLockedError,
  VintedListingPriceChangedError,
  VintedProfileConflictError,
  MarketplaceWorkerOutdatedError,
} from '../models/marketplace-browser-errors';

function listingEditSnapshotForRequest(snapshot: VintedListingEditIntent['base']) {
  if (!snapshot) return null;
  const { aiPhoto: _contentAiPhoto, ...content } = snapshot.content;
  const { aiPhoto: _schemaAiPhoto, ...schema } = snapshot.schema;
  return { content, schema, photoUrls: snapshot.photoUrls };
}

async function assertListingNotRelisting(response: Response): Promise<void> {
  if (response.status !== 409) return;
  const failure: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  if (
    failure &&
    typeof failure === 'object' &&
    'code' in failure &&
    failure.code === 'vinted_listing_relisting_locked'
  )
    throw new VintedListingRelistingLockedError();
}

export class MarketplaceBrowserEditsApi {
  constructor(
    private readonly post: (
      path: string,
      body: unknown,
      accessToken: string,
      timeoutMs?: number,
      changed?: (action: VintedAccountAction) => void,
    ) => Promise<Response>,
  ) {}

  async saveListingIntent(
    scope: AccountScope,
    entryId: string,
    intent: VintedListingEditIntent,
    accessToken: string,
  ): Promise<void> {
    const response = await this.post(
      '/marketplace-browser/listings/edit/intent',
      {
        ...scope,
        entryId,
        intent: {
          base: listingEditSnapshotForRequest(intent.base),
          fields: intent.fields,
          initialFields: intent.initialFields,
          categoryEdit: listingEditSnapshotForRequest(intent.categoryEdit),
          extras: intent.extras,
          photos: intent.photos,
        },
      },
      accessToken,
    );
    await assertListingNotRelisting(response);
    if (response.status === 400)
      throw new Error(
        'Flipbase hat die Änderung abgelehnt. Es wurde kein Auftrag gestartet. Lade das Inserat neu und versuche es erneut.',
      );
    if (!response.ok) throw new VintedEditUnconfirmedError();
    const result: unknown = await response.json();
    if (result && typeof result === 'object' && 'status' in result && result.status === 'conflict')
      throw new VintedListingChangedError();
    if (
      !result ||
      typeof result !== 'object' ||
      !('status' in result) ||
      result.status !== 'confirmed'
    )
      throw new VintedEditUnconfirmedError();
  }

  async readListingEdit(
    scope: CloudBrowserScope,
    entryId: string,
    accessToken: string,
  ): Promise<VintedListingEditFields> {
    return (await this.readListingData(scope, entryId, accessToken)).fields;
  }

  async readListingCategory(
    scope: AccountScope,
    categoryId: number,
    accessToken: string,
    categoryLabel?: string,
  ): Promise<VintedListingCategoryFields> {
    if (!Number.isSafeInteger(categoryId) || categoryId < 1 || categoryId > 2147483647)
      throw new Error('Wähle eine gültige Vinted-Kategorie aus.');
    const response = await this.post(
      '/marketplace-browser/listings/category/read',
      {
        workspaceId: scope.workspaceId,
        connectionId: scope.connectionId,
        categoryId,
        ...(categoryLabel ? { categoryLabel } : {}),
      },
      accessToken,
    );
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok)
      throw new Error(
        'Die Vinted-Auswahl konnte nicht geladen werden. Prüfe die Kontoverbindung und versuche es erneut.',
      );
    const body: unknown = await response.json();
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !('fields' in body)
    )
      throw new Error('Die Vinted-Auswahl lieferte ungültige Daten.');
    return parseVintedListingCategoryFields(body.fields, categoryId);
  }

  async deleteListing(scope: AccountScope, entryId: string, accessToken: string): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/delete',
        {
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          entryId,
        },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.', {
        cause: error,
      });
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (response.status === 502)
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.');
    if (!response.ok) throw new Error('Das Inserat konnte nicht gelöscht werden.');
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.', {
        cause: error,
      });
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (key) => !['status', 'cleanup', 'cache', 'noWriteNeeded'].includes(key),
      ) ||
      !('status' in body) ||
      body.status !== 'confirmed' ||
      ('noWriteNeeded' in body && body.noWriteNeeded !== true) ||
      ('cleanup' in body && body.cleanup !== 'pending') ||
      ('cache' in body && body.cache !== 'pending')
    )
      throw new Error('Die Löschung wurde nicht bestätigt. Prüfe das Inserat bei Vinted.');
  }

  /**
   * Vollständiger Iststand eines bestehenden Inserats. Welches Vinted-Inserat zum Eintrag gehört,
   * bestimmt allein der Server; die App kennt dessen Vinted-Kennung nicht und prüft das Konto.
   */
  async readListingContent(
    scope: AccountScope,
    entryId: string,
    expectedAccountId: string,
    accessToken: string,
  ): Promise<VintedListingCurrentContent> {
    const response = await this.post(
      '/marketplace-browser/listings/content/read',
      { workspaceId: scope.workspaceId, connectionId: scope.connectionId, entryId },
      accessToken,
    );
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok)
      throw new Error(
        'Das Vinted-Inserat konnte nicht gelesen werden. Prüfe die Kontoverbindung und versuche es erneut.',
      );
    const body: unknown = await response.json();
    try {
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !('listing' in body) ||
        !body.listing ||
        typeof body.listing !== 'object' ||
        !('externalId' in body.listing) ||
        typeof body.listing.externalId !== 'string'
      )
        throw new Error();
      return parseVintedListingCurrentContent(
        body.listing,
        expectedAccountId,
        body.listing.externalId,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new Error('Das Vinted-Inserat lieferte ungültige Daten.', { cause: error });
    }
  }

  async readSoldListingSource(
    scope: AccountScope,
    saleId: string,
    itemId: string,
    accountId: string,
    accessToken: string,
  ) {
    let actionId = '';
    const response = await this.post(
      '/marketplace-browser/listings/content/read',
      { ...scope, entryId: saleId, saleItemId: itemId },
      accessToken,
      90_000,
      (action) => {
        actionId = action.id;
      },
    );
    if (!response.ok)
      throw new Error(
        'Der verkaufte Artikel konnte bei Vinted nicht gelesen werden. Versuche es erneut.',
      );
    const body: unknown = await response.json();
    const source =
      body && typeof body === 'object' && 'source' in body
        ? parseVintedTransferSource(body.source, accountId, itemId)
        : null;
    if (!source || !actionId)
      throw new Error('Vinted lieferte keinen gültigen Lesebeleg für diesen Artikel.');
    return { source, actionId };
  }

  async readListingData(
    scope: CloudBrowserScope,
    entryId: string,
    accessToken: string,
  ): Promise<VintedListingReadResult> {
    const response = await this.post(
      '/marketplace-browser/listings/edit/read',
      { ...scope, entryId },
      accessToken,
    );
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new Error('Das Vinted-Formular konnte nicht geladen werden.');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('fields' in body) ||
      typeof body.fields !== 'object' ||
      body.fields === null ||
      !('title' in body.fields) ||
      typeof body.fields.title !== 'string' ||
      !('description' in body.fields) ||
      typeof body.fields.description !== 'string' ||
      !('price' in body.fields) ||
      typeof body.fields.price !== 'string'
    )
      throw new Error('Das Vinted-Formular lieferte ungültige Daten.');
    return {
      fields: {
        title: body.fields.title,
        description: body.fields.description,
        price: body.fields.price,
      },
      cacheState: 'cache' in body && body.cache === 'pending' ? 'pending' : 'unconfirmed',
    };
  }

  async saveListingPrice(
    scope: AccountScope,
    entryId: string,
    expectedPriceCents: number,
    priceCents: number,
    accessToken: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/price/save',
        {
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          entryId,
          expectedPriceCents,
          priceCents,
        },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (response.status === 429) throw new VintedAccountBusyError();
    const body: unknown = await response.json().catch(() => null);
    const status = body && typeof body === 'object' && 'status' in body ? body.status : null;
    // Die automatische Nachprüfung fand weiter den Ausgangspreis; ein neuer Versuch ist sicher.
    if (response.status === 409 && status === 'failed') throw new VintedListingNotSavedError();
    if (!response.ok) throw new VintedEditUnconfirmedError();
    if (
      status === 'conflict' &&
      body &&
      typeof body === 'object' &&
      'priceCents' in body &&
      typeof body.priceCents === 'number' &&
      Number.isSafeInteger(body.priceCents) &&
      body.priceCents > 0 &&
      body.priceCents <= 99_999_999
    )
      throw new VintedListingPriceChangedError(body.priceCents);
    if (status !== 'confirmed') throw new VintedEditUnconfirmedError();
  }

  async saveListingEdit(
    scope: CloudBrowserScope,
    entryId: string,
    fields: VintedListingEditFields,
    accessToken: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/edit/save',
        { ...scope, entryId, fields },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (!response.ok) throw new VintedEditUnconfirmedError();
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      body.status !== 'confirmed'
    )
      throw new VintedEditUnconfirmedError();
  }

  /**
   * Speichert geänderte Angaben eines bestehenden Inserats bei Vinted. Die Kategorie bleibt
   * unverändert. Mit `photos` werden vorhandene Fotos entfernt oder umsortiert; neue Fotos sind
   * nicht möglich. Erfolg gilt nur nach erneutem Abruf beim Anbieter.
   */
  async saveListingContent(
    scope: AccountScope,
    entryId: string,
    base: VintedListingContent,
    content: VintedListingContent,
    accessToken: string,
    photos?: VintedListingPhotoArrangement,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/listings/content/save',
        {
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          entryId,
          base,
          content,
          ...(photos
            ? {
                photos: {
                  base: photos.base,
                  desired: photos.desired,
                  ...(photos.crops ? { crops: photos.crops } : {}),
                },
              }
            : {}),
        },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError();
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    await assertListingNotRelisting(response);
    if (response.status === 400)
      throw new Error('Die Angaben sind unvollständig. Prüfe Titel, Beschreibung und Preis.');
    if (!response.ok) {
      // Nur diese Antworten belegen, dass bei Vinted nichts geändert wurde; alles andere bleibt offen.
      const code = await response
        .json()
        .then((failure: unknown) =>
          typeof failure === 'object' && failure !== null && 'code' in failure
            ? failure.code
            : null,
        )
        .catch(() => null);
      if (code === 'vinted_listing_not_saved') throw new VintedListingNotSavedError();
      if (code === 'browser_session_busy' || response.status === 429)
        throw new VintedAccountBusyError();
      throw new VintedEditUnconfirmedError();
    }
    const body: unknown = await response.json();
    const status =
      typeof body === 'object' && body !== null && 'status' in body ? body.status : null;
    if (status === 'conflict') throw new VintedListingChangedError();
    if (status !== 'confirmed') throw new VintedEditUnconfirmedError();
  }

  async readProfileAbout(scope: CloudBrowserScope, accessToken: string): Promise<string> {
    const response = await this.post('/marketplace-browser/profile/edit/read', scope, accessToken);
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new Error('Das Vinted-Profilformular konnte nicht geladen werden.');
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('about' in body) ||
      typeof body.about !== 'string'
    )
      throw new Error('Das Vinted-Profilformular lieferte ungültige Daten.');
    return body.about;
  }

  async readProfileDetails(
    scope: CloudBrowserScope,
    accessToken: string,
  ): Promise<VintedProfileDetails> {
    const response = await this.post(
      '/marketplace-browser/profile/details/read',
      scope,
      accessToken,
    );
    if (response.status === 404 || response.status === 503)
      throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new Error('Die Profildaten konnten nicht geladen werden.');
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('profile' in body))
      throw new Error('Ungültige Profildaten.');
    return parseVintedProfileDetails(body.profile);
  }

  async searchProfileCities(
    scope: CloudBrowserScope,
    query: string,
    accessToken: string,
  ): Promise<VintedProfileOption[]> {
    const response = await this.post(
      '/marketplace-browser/profile/cities/read',
      { ...scope, query },
      accessToken,
    );
    if (!response.ok) throw new Error('Die Städte konnten nicht geladen werden.');
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('cities' in body))
      throw new Error('Ungültige Stadtauswahl.');
    return parseVintedProfileOptions(body.cities, true);
  }

  async saveProfileDetails(
    scope: CloudBrowserScope,
    changes: VintedProfileChanges,
    expected: VintedProfileDetails,
    accessToken: string,
  ): Promise<{ profile: VintedProfileDetails; cachePending: boolean }> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/profile/details/save',
        { ...scope, changes, expected },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError('Profil');
    }
    if (response.status === 404 || response.status === 503)
      throw new MarketplaceWorkerOutdatedError();
    if (response.status === 429) throw new VintedAccountBusyError();
    if (!response.ok) throw new VintedEditUnconfirmedError('Profil');
    try {
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('status' in body))
        throw new VintedEditUnconfirmedError('Profil');
      if (body.status === 'conflict')
        throw new VintedProfileConflictError(
          'Dein Profil hat sich bei Vinted geändert. Lade die Profildaten neu, bevor Du speicherst.',
        );
      if (body.status !== 'confirmed' || !('profile' in body))
        throw new VintedEditUnconfirmedError('Profil');
      const profile = parseVintedProfileDetails(body.profile);
      if (
        profile.about !== changes.about ||
        profile.city !== changes.city ||
        profile.showCity !== changes.showCity ||
        profile.language !== changes.language ||
        (changes.photo && (!profile.imageUrl || profile.imageUrl === expected.imageUrl))
      )
        throw new VintedEditUnconfirmedError('Profil');
      return { profile, cachePending: 'cache' in body && body.cache === 'pending' };
    } catch (error) {
      if (error instanceof VintedProfileConflictError) throw error;
      throw new VintedEditUnconfirmedError('Profil');
    }
  }

  async saveProfileAbout(
    scope: CloudBrowserScope,
    about: string,
    accessToken: string,
    expectedAbout?: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.post(
        '/marketplace-browser/profile/edit/save',
        { ...scope, about, ...(expectedAbout !== undefined ? { expectedAbout } : {}) },
        accessToken,
      );
    } catch (error) {
      if (error instanceof VintedAccountActionRejectedError) throw error;
      throw new VintedEditUnconfirmedError('Profil');
    }
    if (response.status === 404) throw new MarketplaceWorkerOutdatedError();
    if (!response.ok) throw new VintedEditUnconfirmedError('Profil');
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && 'status' in body && body.status === 'conflict')
      throw new VintedProfileConflictError();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('status' in body) ||
      body.status !== 'confirmed'
    )
      throw new VintedEditUnconfirmedError('Profil');
  }
}
