import {
  vintedPublicationCacheLimit,
  vintedPublicationCachePageSize,
} from './vinted-publication-import-limits.ts';
import { isMessagingId } from './vinted-inbox-events.ts';
import { parseVintedSellingTree } from '../../../supabase/functions/_shared/vinted-selling-tree.mjs';
import {
  parseVintedListingCategoryFields,
  parseVintedListingEditContent,
} from './vinted-listing-contracts.ts';
import {
  hasCompleteVintedCategoryFields,
  vintedCategoryFieldsForStorage,
} from './vinted-category-field-storage.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import { SupabaseMarketplaceAccountActionStore } from './supabase-marketplace-account-action-store.ts';
import {
  SupabaseVintedListingCatalogStore,
  type VintedListingCatalogWork,
} from './supabase-vinted-listing-catalog.ts';
import type { VintedListingCatalogRead } from './vinted-listing-catalog.ts';
import type {
  VintedAccountImport,
  VintedConversationVersion,
} from './vinted-account-import-contracts.ts';
import {
  parseVintedShippingCarrier,
  shippingCarrierFromSale,
} from './vinted-shipping-label-contracts.ts';

import {
  parseVintedPublicationAge,
  parseVintedPublicationState,
  type VintedPublicationVersion,
} from './vinted-publication-age.ts';

interface ImportWriterOptions {
  url: string;
  publishableKey: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export class SupabaseVintedImportWriter {
  private readonly baseUrl: string;
  private readonly publishableKey: string;
  private readonly serviceRoleKey: string;
  private readonly request: typeof fetch;
  private readonly catalog: SupabaseVintedListingCatalogStore;

  constructor(options: ImportWriterOptions) {
    if (!options.publishableKey || !options.serviceRoleKey) throw new Error('Serverzugang fehlt');
    this.baseUrl = options.url.replace(/\/$/, '');
    this.publishableKey = options.publishableKey;
    this.serviceRoleKey = options.serviceRoleKey;
    this.request = options.fetch ?? fetch;
    this.catalog = new SupabaseVintedListingCatalogStore({
      url: this.baseUrl,
      serviceRoleKey: this.serviceRoleKey,
      fetch: this.request,
    });
  }

  /** Fällige Teile des zentralen Vinted-Katalogs für diesen Abgleich. */
  async listingCatalogWork(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<VintedListingCatalogWork | null> {
    await this.assertActive(scope, sessionId);
    return this.catalog.work();
  }

  async saveListingCatalog(
    scope: BrowserSessionScope,
    sessionId: string,
    read: VintedListingCatalogRead,
  ): Promise<{ categories: number; failed: number }> {
    await this.assertActive(scope, sessionId);
    return this.catalog.save(read);
  }

  /**
   * Liefert die bestätigte Vinted-Kontokennung, wenn der persönliche Verkaufsbaum
   * für diese Verbindung innerhalb der letzten 24 Stunden bereits gespeichert wurde.
   */
  async freshSellingTreeAccountId(
    scope: BrowserSessionScope,
    sessionId: string,
    now = Date.now(),
  ): Promise<string | null> {
    await this.assertActive(scope, sessionId);
    try {
      const url = new URL('/rest/v1/vinted_selling_category_snapshots', this.baseUrl);
      url.searchParams.set('select', 'workspace_id,connection_id,external_account_id,observed_at');
      url.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
      url.searchParams.set('connection_id', `eq.${scope.connectionId}`);
      url.searchParams.set('limit', '1');
      const value: unknown = await this.json(
        await this.request(url, {
          headers: this.serverHeaders(),
          signal: AbortSignal.timeout(10_000),
        }),
      );
      if (!Array.isArray(value) || value.length === 0) return null;
      const row = record(value[0]);
      const accountId = row?.['external_account_id'];
      const observedAt = row?.['observed_at'];
      if (
        row?.['workspace_id'] !== scope.workspaceId ||
        row?.['connection_id'] !== scope.connectionId ||
        typeof accountId !== 'string' ||
        !/^[1-9][0-9]{0,31}$/.test(accountId) ||
        typeof observedAt !== 'string'
      )
        return null;
      const observedAtMs = Date.parse(observedAt);
      if (
        !Number.isFinite(observedAtMs) ||
        now - observedAtMs < 0 ||
        now - observedAtMs >= 24 * 60 * 60 * 1000
      )
        return null;
      return accountId;
    } catch {
      return null;
    }
  }

  async favoriteSettingsActive(scope: BrowserSessionScope, sessionId: string): Promise<boolean> {
    return this.readFavoriteSetting(scope, sessionId, 'marketplace_cloud_favorite_settings_valid');
  }
  async favoriteNotificationReadEnabled(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<boolean> {
    return this.readFavoriteSetting(scope, sessionId, 'marketplace_native_favorites_read_enabled');
  }
  async knownFavoriteActorIds(scope: BrowserSessionScope, sessionId: string): Promise<string[]> {
    await this.assertActive(scope, sessionId);
    try {
      const url = new URL('/rest/v1/marketplace_native_favorite_notifications', this.baseUrl);
      url.searchParams.set('select', 'actor_id');
      url.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
      url.searchParams.set('connection_id', `eq.${scope.connectionId}`);
      url.searchParams.set('cleared', 'eq.false');
      url.searchParams.set('actor_name', 'not.is.null');
      url.searchParams.set('order', 'event_at.desc');
      url.searchParams.set('limit', '200');
      const value: unknown = await this.json(
        await this.request(url, {
          headers: this.serverHeaders(),
          signal: AbortSignal.timeout(5_000),
        }),
      );
      if (!Array.isArray(value)) return [];
      const seen = new Set<string>();
      for (const raw of value) {
        const actorId = record(raw)?.['actor_id'];
        if (typeof actorId === 'string' && /^[1-9][0-9]{0,31}$/.test(actorId)) seen.add(actorId);
      }
      return [...seen];
    } catch {
      return [];
    }
  }
  private async readFavoriteSetting(
    scope: BrowserSessionScope,
    sessionId: string,
    functionName:
      'marketplace_cloud_favorite_settings_valid' | 'marketplace_native_favorites_read_enabled',
  ): Promise<boolean> {
    await this.assertActive(scope, sessionId);
    try {
      const result: unknown = await this.json(
        await this.request(new URL(`/rest/v1/rpc/${functionName}`, this.baseUrl), {
          method: 'POST',
          headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            p_workspace_id: scope.workspaceId,
            p_connection_id: scope.connectionId,
          }),
          signal: AbortSignal.timeout(10000),
        }),
      );
      if (typeof result !== 'boolean')
        throw new Error('Favoritenfreigabe konnte nicht geprüft werden');
      return result;
    } catch (error) {
      if (functionName === 'marketplace_native_favorites_read_enabled') return false;
      throw error;
    }
  }
  async publicationVersions(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<VintedPublicationVersion[]> {
    await this.assertActive(scope, sessionId);
    const value: unknown[] = [];
    const url = new URL('/rest/v1/rpc/marketplace_publication_versions', this.baseUrl);
    for (
      let offset = 0;
      offset < vintedPublicationCacheLimit;
      offset += vintedPublicationCachePageSize
    ) {
      const page: unknown = await this.json(
        await this.request(url, {
          method: 'POST',
          headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            p_workspace_id: scope.workspaceId,
            p_connection_id: scope.connectionId,
            p_session_id: sessionId,
            ...(offset ? { p_offset: offset } : {}),
          }),
          signal: AbortSignal.timeout(10000),
        }),
      );
      if (!Array.isArray(page) || page.length > vintedPublicationCachePageSize)
        throw new Error('Inseratcache nicht verfügbar');
      value.push(...page);
      if (page.length < vintedPublicationCachePageSize) break;
    }
    return value.flatMap((raw): VintedPublicationVersion[] => {
      const row = record(raw);
      const body = record(row?.['body']);
      if (
        typeof row?.['external_id'] !== 'string' ||
        !/^[1-9][0-9]{0,31}$/.test(row['external_id']) ||
        !body
      )
        return [];
      const timestamp = (input: unknown) =>
        typeof input === 'string' && Number.isFinite(Date.parse(input)) ? input : null;
      let listingContent;
      try {
        if (body['listingContent'] != null)
          listingContent = parseVintedListingEditContent(body['listingContent']);
      } catch {
        // Eine beschädigte alte Aufnahme wird im automatischen Abgleich neu gelesen.
      }
      return [
        {
          externalId: row['external_id'],
          publicationState: parseVintedPublicationState(body['publicationState']),
          createdAt: timestamp(body['createdAt']),
          occurredAt: timestamp(row['flipbase_published_at']),
          publicationAge: parseVintedPublicationAge(body['publicationAge']),
          checkedAt: timestamp(body['publicationAgeCheckedAt']),
          ...(listingContent ? { listingContent } : {}),
          ...(body['listingDetailsReadAt'] !== undefined
            ? { listingDetailsReadAt: timestamp(body['listingDetailsReadAt']) }
            : {}),
          ...(body['listingDetailsSourceUpdatedAt'] !== undefined
            ? { listingDetailsSourceUpdatedAt: timestamp(body['listingDetailsSourceUpdatedAt']) }
            : {}),
          ...(body['listingDetailsAttemptedAt'] !== undefined
            ? { listingDetailsAttemptedAt: timestamp(body['listingDetailsAttemptedAt']) }
            : {}),
          ...(body['descriptionAttemptedAt'] !== undefined
            ? { descriptionAttemptedAt: timestamp(body['descriptionAttemptedAt']) }
            : {}),
          ...(body['textState'] === 'loaded' &&
          typeof body['text'] === 'string' &&
          body['text'].length <= 2000
            ? {
                description: body['text'],
                descriptionReadAt: timestamp(body['descriptionReadAt']),
                descriptionSourceUpdatedAt: timestamp(body['descriptionSourceUpdatedAt']),
              }
            : {}),
        },
      ];
    });
  }

  async conversationVersions(
    scope: BrowserSessionScope,
    sessionId: string,
  ): Promise<VintedConversationVersion[]> {
    await this.assertActive(scope, sessionId);
    const url = new URL('/rest/v1/marketplace_account_entries', this.baseUrl);
    url.searchParams.set('select', 'external_id,body');
    url.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
    url.searchParams.set('connection_id', `eq.${scope.connectionId}`);
    url.searchParams.set('kind', 'eq.conversation');
    url.searchParams.set('limit', '500');
    const value: unknown = await this.json(
      await this.request(url, {
        headers: this.serverHeaders(),
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (!Array.isArray(value)) throw new Error('Gesprächscache nicht verfügbar');
    return value.flatMap((raw): VintedConversationVersion[] => {
      const row = record(raw);
      const body = record(row?.['body']);
      if (
        typeof row?.['external_id'] !== 'string' ||
        !/^[1-9][0-9]{0,31}$/.test(row['external_id']) ||
        typeof body?.['sourceUpdatedAt'] !== 'string' ||
        (body['detailCheckedAt'] !== null && typeof body['detailCheckedAt'] !== 'string')
      )
        return [];
      const shippingCarrier = parseVintedShippingCarrier(body['shippingCarrier']);
      return [
        {
          externalId: row['external_id'],
          sourceUpdatedAt: body['sourceUpdatedAt'],
          ...(isMessagingId(body['messagingId']) ? { messagingId: body['messagingId'] } : {}),
          ...(body['buyerConversationId'] === row['external_id'] &&
          typeof body['partnerId'] === 'string' &&
          /^[1-9][0-9]{0,31}$/u.test(body['partnerId']) &&
          typeof body['itemId'] === 'string' &&
          /^[1-9][0-9]{0,31}$/u.test(body['itemId'])
            ? { buyerConversationId: row['external_id'], partnerId: body['partnerId'] }
            : {}),
          detailCheckedAt: body['detailCheckedAt'],
          ...(body['detailAttemptedAt'] === null ||
          (typeof body['detailAttemptedAt'] === 'string' &&
            body['detailAttemptedAt'].length <= 64 &&
            Number.isFinite(Date.parse(body['detailAttemptedAt'])))
            ? { detailAttemptedAt: body['detailAttemptedAt'] }
            : {}),
          text: typeof body['text'] === 'string' ? body['text'] : null,
          occurredAt: typeof body['occurredAt'] === 'string' ? body['occurredAt'] : null,
          itemId: typeof body['itemId'] === 'string' ? body['itemId'] : null,
          itemTitle: typeof body['itemTitle'] === 'string' ? body['itemTitle'] : null,
          itemImageUrl: typeof body['itemImageUrl'] === 'string' ? body['itemImageUrl'] : null,
          itemPrice: typeof body['itemPrice'] === 'number' ? body['itemPrice'] : null,
          itemCurrency: typeof body['itemCurrency'] === 'string' ? body['itemCurrency'] : null,
          transactionStatus:
            typeof body['transactionStatus'] === 'string' ? body['transactionStatus'] : null,
          ...(shippingCarrier ? { shippingCarrier } : {}),
          ...(body['saleTrackingVersion'] === 1 ||
          body['saleTrackingVersion'] === 2 ||
          body['saleTrackingVersion'] === 3
            ? { saleTrackingVersion: body['saleTrackingVersion'] as 1 | 2 | 3 }
            : {}),
          ...(typeof body['saleTransactionId'] === 'string' &&
          /^[1-9][0-9]{0,31}$/u.test(body['saleTransactionId']) &&
          typeof body['saleSellerId'] === 'string' &&
          /^[1-9][0-9]{0,31}$/u.test(body['saleSellerId'])
            ? { saleTransactionId: body['saleTransactionId'], saleSellerId: body['saleSellerId'] }
            : {}),
        },
      ];
    });
  }

  private async preserveProfileDetails(scope: BrowserSessionScope, snapshot: VintedAccountImport) {
    const profile = snapshot.entries.find(
      (entry) => entry.kind === 'profile' && entry.externalId === snapshot.identity.id,
    );
    if (!profile || profile.body.profileDetails) return snapshot.entries;
    // Ein Teilabruf darf die zuletzt gelesenen Einstellungen desselben Vinted-Mitglieds nicht löschen.
    const url = new URL('/rest/v1/marketplace_account_entries', this.baseUrl);
    url.search = new URLSearchParams({
      select: 'details:body->profileDetails',
      workspace_id: 'eq.' + scope.workspaceId,
      connection_id: 'eq.' + scope.connectionId,
      external_id: 'eq.' + snapshot.identity.id,
      kind: 'eq.profile',
      limit: '1',
    }).toString();
    const rows: unknown = await this.json(
      await this.request(url, {
        headers: this.serverHeaders(),
        signal: AbortSignal.timeout(10_000),
      }),
    );
    const details = Array.isArray(rows) ? record(rows[0])?.['details'] : null;
    return details
      ? snapshot.entries.map((entry) =>
          entry === profile
            ? { ...profile, body: { ...profile.body, profileDetails: details } }
            : entry,
        )
      : snapshot.entries;
  }

  async write(
    scope: BrowserSessionScope,
    sessionId: string,
    snapshot: VintedAccountImport,
  ): Promise<Record<'profile' | 'publication' | 'conversation' | 'message' | 'sale', number>> {
    await this.assertActive(scope, sessionId);
    // Sperr-Messwert und Leseschritte sind nur fürs Worker-Protokoll, nicht für die Datenbank.
    const {
      sellingCategories,
      categoryFields,
      wallet,
      accountRestrictionProbe: _restrictionProbe,
      listingReadFailures: _listingReadFailures,
      ...accountSnapshot
    } = snapshot;
    accountSnapshot.entries = await this.preserveProfileDetails(scope, snapshot);
    const categories =
      sellingCategories === undefined ? undefined : parseVintedSellingTree(sellingCategories);
    // Zugriff, Identität, Einträge und Abrufstände werden in derselben Transaktion geprüft.
    const result = record(
      await this.json(
        await this.request(
          new URL(
            `/rest/v1/rpc/${scope.syncRead ? 'marketplace_apply_vinted_sync_import' : 'marketplace_apply_vinted_import'}`,
            this.baseUrl,
          ),
          {
            method: 'POST',
            headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify(
              scope.syncRead
                ? {
                    p_operation_id: scope.syncRead.operationId,
                    p_runner_id: scope.syncRead.runnerId,
                    p_worker_epoch: scope.syncRead.workerEpoch,
                    p_session_id: sessionId,
                    p_snapshot: accountSnapshot,
                  }
                : {
                    p_workspace_id: scope.workspaceId,
                    p_connection_id: scope.connectionId,
                    p_session_id: sessionId,
                    p_user_id: scope.userId,
                    p_snapshot: accountSnapshot,
                  },
            ),
            signal: AbortSignal.timeout(30_000),
          },
        ),
      ),
    );
    const counts = { profile: 0, publication: 0, conversation: 0, message: 0, sale: 0 };
    for (const kind of Object.keys(counts) as (keyof typeof counts)[]) {
      const value = result?.[kind];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
        throw new Error('Vinted-Daten konnten nicht bestätigt werden');
      counts[kind] = value;
    }
    if (counts.sale > 0) {
      for (const sale of snapshot.entries) {
        if (
          sale.kind !== 'sale' ||
          sale.body['sellerId'] !== snapshot.identity.id ||
          !/^[1-9][0-9]{0,31}$/.test(sale.externalId)
        )
          continue;
        const carrier = shippingCarrierFromSale(sale.body);
        if (!carrier) continue;
        try {
          await this.assertActive(scope, sessionId);
          const url = new URL('/rest/v1/marketplace_shipping_labels', this.baseUrl);
          url.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
          url.searchParams.set('connection_id', `eq.${scope.connectionId}`);
          url.searchParams.set('external_transaction_id', `eq.${sale.externalId}`);
          url.searchParams.set('external_shipment_id', `eq.${carrier.shipmentId}`);
          url.searchParams.set('carrier_name', 'is.null');
          const response = await this.request(url, {
            method: 'PATCH',
            headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ carrier_name: carrier.name }),
            signal: AbortSignal.timeout(2500),
          });
          if (!response.ok) throw new Error('Versanddienst konnte nicht gespeichert werden');
        } catch {
          process.stderr.write('Vinted-Versanddienst konnte nicht ergänzt werden!\n');
        }
      }
    }
    if (categories) {
      await this.assertActive(scope, sessionId);
      const response = await this.request(
        new URL('/rest/v1/rpc/marketplace_save_vinted_selling_tree', this.baseUrl),
        {
          method: 'POST',
          headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            p_workspace_id: scope.workspaceId,
            p_connection_id: scope.connectionId,
            p_external_account_id: snapshot.identity.id,
            p_observed_at: snapshot.observedAt,
            p_categories: categories,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok) throw new Error('Vinted-Verkaufsbaum konnte nicht gespeichert werden');
    }
    for (const fields of categoryFields ?? []) {
      if (!hasCompleteVintedCategoryFields(fields)) continue;
      // Auswahlwerte sind ergänzend: ein Fehler darf den bestätigten Kontoabgleich nicht zurücknehmen.
      try {
        await this.assertActive(scope, sessionId);
        const parsed = parseVintedListingCategoryFields(fields, fields.categoryId);
        const response = await this.request(
          new URL('/rest/v1/rpc/marketplace_save_vinted_category_fields', this.baseUrl),
          {
            method: 'POST',
            headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              p_workspace_id: scope.workspaceId,
              p_connection_id: scope.connectionId,
              p_external_account_id: snapshot.identity.id,
              p_observed_at: snapshot.observedAt,
              p_fields: vintedCategoryFieldsForStorage(parsed),
            }),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok) throw new Error('Vinted-Auswahlwerte konnten nicht gespeichert werden');
      } catch {
        process.stderr.write('Vinted-Auswahlwerte konnten nicht gespeichert werden!\n');
      }
    }
    if (wallet) {
      // Der Geldbeutel ist ergänzend: ein Fehler darf den bestätigten Kontoabgleich nicht zurücknehmen.
      try {
        await this.assertActive(scope, sessionId);
        const response = await this.request(
          new URL('/rest/v1/rpc/marketplace_save_vinted_wallet_balance', this.baseUrl),
          {
            method: 'POST',
            headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              p_workspace_id: scope.workspaceId,
              p_connection_id: scope.connectionId,
              p_external_account_id: snapshot.identity.id,
              p_observed_at: wallet.observedAt,
              p_available_cents: wallet.availableCents,
              p_pending_cents: wallet.pendingCents,
              p_currency: wallet.currency,
              p_has_bank_account: wallet.hasBankAccount,
            }),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok) throw new Error('Vinted-Geldbeutel konnte nicht gespeichert werden');
      } catch {
        process.stderr.write('Vinted-Geldbeutel konnte nicht gespeichert werden!\n');
      }
    }
    return counts;
  }
  private async assertActive(scope: BrowserSessionScope, sessionId: string): Promise<void> {
    if (scope.messageWrite || scope.favoriteWrite || scope.negotiationWrite || scope.listingWrite)
      throw new Error('Kontozugriff abgelaufen');
    if (scope.accountAction) {
      if (
        sessionId !== scope.accountAction.sessionId ||
        !(await new SupabaseMarketplaceAccountActionStore({
          url: this.baseUrl,
          serviceRoleKey: this.serviceRoleKey,
          fetch: this.request,
        }).check(scope))
      )
        throw new Error('Kontozugriff abgelaufen');
      return;
    }
    if (scope.syncRead) {
      if (sessionId !== scope.syncRead.sessionId) throw new Error('Kontozugriff abgelaufen');
      const value = record(
        await this.json(
          await this.request(new URL('/rest/v1/rpc/marketplace_sync_check', this.baseUrl), {
            method: 'POST',
            headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              p_operation_id: scope.syncRead.operationId,
              p_runner_id: scope.syncRead.runnerId,
              p_worker_epoch: scope.syncRead.workerEpoch,
            }),
            signal: AbortSignal.timeout(10_000),
          }),
        ),
      );
      if (value?.['active'] !== true || value['sessionId'] !== sessionId)
        throw new Error('Kontozugriff abgelaufen');
      return;
    }
    const value = await this.json(
      await this.request(new URL('/rest/v1/rpc/marketplace_browser_session_check', this.baseUrl), {
        method: 'POST',
        headers: {
          apikey: this.publishableKey,
          Authorization: `Bearer ${scope.userAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_session_id: sessionId,
        }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
    const result = record(value);
    if (
      result?.['active'] !== true ||
      result['id'] !== sessionId ||
      result['workspaceId'] !== scope.workspaceId ||
      result['connectionId'] !== scope.connectionId
    )
      throw new Error('Kontozugriff abgelaufen');
  }

  private serverHeaders(): Record<string, string> {
    return {
      apikey: this.serviceRoleKey,
      Authorization: `Bearer ${this.serviceRoleKey}`,
    };
  }

  private async json(response: Response): Promise<unknown> {
    if (!response.ok) throw new Error('Vinted-Datenbank nicht verfügbar');
    try {
      return await response.json();
    } catch {
      throw new Error('Ungültige Vinted-Datenbankantwort');
    }
  }
}
