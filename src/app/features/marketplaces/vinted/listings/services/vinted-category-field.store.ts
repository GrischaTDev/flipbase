import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { PreparedReadService } from '../../../../../core/services/prepared-read.service';
import {
  parseVintedListingCategoryFields,
  type VintedListingCategoryFields,
} from '../models/vinted-listing-category-fields';
import type { VintedListingExtraField } from '../models/vinted-listing-catalog-fields';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { readVintedCategoryCatalog, type VintedCategoryCatalog } from './vinted-category-catalog';
import { vintedPreparedReadKeys } from '../../services/vinted-prepared-read-keys';
import { PRODUCT_COLOR_SWATCHES } from '../../../../catalog/models/product-attribute-options';

/**
 * Echte Vinted-Auswahlwerte je Kategorie aus der Datenbank, vorrangig aus dem zentralen
 * Katalog (alle Größengruppen mit Vinted-IDs). Solange eine Kategorie dort noch fehlt,
 * gelten die zuletzt beim Inseratabruf des Kontos gelesenen Werte. Hier wird nur gelesen.
 * Wird im Vinted-Arbeitsbereich bereitgestellt, weil die Kontoliste nur dort existiert.
 */
@Injectable()
export class VintedCategoryFieldStore {
  /** Farbwerte für ältere Inserate ohne Katalogdaten; aktuelle Vinted-Farben haben Vorrang. */
  readonly colorSwatches = signal<Readonly<Record<string, string>>>({
    ...PRODUCT_COLOR_SWATCHES,
    Aprikose: '#ffcc98',
    Apricot: '#ffcc98',
    Korallenrot: '#fe7f5d',
    Burgunderrot: '#ae2e3d',
    Rose: '#ffccca',
    Mintgrün: '#a2ffbc',
    Dunkelgrün: '#356639',
    Senffarben: '#e5b539',
    Bunt: PRODUCT_COLOR_SWATCHES['Mehrfarbig']!,
    Klar: PRODUCT_COLOR_SWATCHES['Transparent']!,
  });
  private readonly database = inject(SupabaseService);
  private readonly workspace = inject(WorkspaceService);
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly entries = signal<
    ReadonlyMap<string, { fields: VintedListingCategoryFields | null; at: number }>
  >(new Map());
  private readonly requests = new Map<string, Promise<VintedListingCategoryFields | null>>();
  private readonly extras = signal<ReadonlyMap<number, readonly VintedListingExtraField[]>>(
    new Map(),
  );

  /** Zusatzfelder einer Kategorie aus dem Katalog (z. B. Rocklänge, Maße); leer, solange unbekannt. */
  extraFields(categoryId: number | null | undefined): readonly VintedListingExtraField[] {
    return categoryId ? (this.extras().get(categoryId) ?? []) : [];
  }

  /** Gespeicherte Werte oder `null`, solange für diese Kategorie nichts bekannt ist. */
  fields(connectionId: string | null | undefined, categoryId: number | null | undefined) {
    const key = categoryId ? this.key(connectionId, categoryId) : null;
    return key ? (this.entries().get(key)?.fields ?? null) : null;
  }

  async load(
    connectionId: string | null | undefined,
    categoryId: number | null | undefined,
  ): Promise<VintedListingCategoryFields | null> {
    const key = categoryId ? this.key(connectionId, categoryId) : null;
    if (!key || !categoryId) return null;
    const known = this.entries().get(key);
    // Fehlende Werte nach kurzer Zeit erneut prüfen: der Worker kann sie inzwischen gespeichert haben.
    if (known && (known.fields || Date.now() - known.at < 60_000)) return known.fields;
    let request = this.requests.get(key);
    if (!request) {
      const preparedKey = vintedPreparedReadKeys.categoryCatalog(categoryId);
      const prepared = this.preparedReads.take<VintedCategoryCatalog | null>(preparedKey)?.value;
      if (prepared?.fields) {
        // Ohne Warten übernehmen, damit die Maske schon beim ersten Zeichnen vollständig ist.
        const fields = this.applyCatalog(categoryId, prepared);
        this.set(key, fields);
        return fields;
      }
      const catalog = prepared
        ? Promise.resolve(prepared)
        : this.preparedReads.read(preparedKey, () =>
            readVintedCategoryCatalog(this.database.client, categoryId),
          );
      request = this.read(key, connectionId ?? null, categoryId, catalog).finally(() =>
        this.requests.delete(key),
      );
      this.requests.set(key, request);
    }
    return request;
  }

  /** Übernimmt live gelesene Werte sofort, ohne auf den nächsten Datenbankabruf zu warten. */
  remember(connectionId: string, fields: VintedListingCategoryFields): void {
    const key = this.key(connectionId, fields.categoryId);
    if (key) this.set(key, fields);
  }

  private async read(
    key: string,
    connectionId: string | null,
    categoryId: number,
    catalog: Promise<VintedCategoryCatalog | null>,
  ): Promise<VintedListingCategoryFields | null> {
    const [workspaceId, , externalAccountId] = JSON.parse(key) as [
      string,
      string | null,
      string | null,
    ];
    // Ein nicht lesbarer Katalog wird wie ein fehlender behandelt.
    const stored = await catalog.catch(() => null);
    let fields = stored && this.applyCatalog(categoryId, stored);
    if (fields) {
      if (this.key(connectionId, categoryId) === key) this.set(key, fields);
      return fields;
    }
    if (!connectionId || !externalAccountId) {
      if (this.key(connectionId, categoryId) === key) this.set(key, null);
      return null;
    }
    try {
      const { data, error } = await this.database.client
        .from('vinted_category_field_snapshots')
        .select('fields')
        .eq('workspace_id', workspaceId)
        .eq('connection_id', connectionId)
        .eq('external_account_id', externalAccountId)
        .eq('category_id', categoryId)
        .maybeSingle();
      if (!error && data) fields = parseVintedListingCategoryFields(data.fields, categoryId);
    } catch {
      // Unlesbare Werte werden wie fehlende behandelt; die Maske nutzt dann die eigene Auswahl.
      fields = null;
    }
    if (this.key(connectionId, categoryId) === key) this.set(key, fields);
    return fields;
  }

  private applyCatalog(
    categoryId: number,
    catalog: VintedCategoryCatalog,
  ): VintedListingCategoryFields | null {
    this.colorSwatches.update((current) => ({ ...current, ...catalog.colorSwatches }));
    this.extras.update((entries) => new Map(entries).set(categoryId, catalog.extras));
    return catalog.fields;
  }

  private set(key: string, fields: VintedListingCategoryFields | null): void {
    this.entries.update((entries) => {
      const next = new Map(entries);
      next.set(key, { fields, at: Date.now() });
      return next;
    });
  }

  /** Bindet die Werte an Arbeitsbereich und optionales Vinted-Konto; ohne Konto gilt der zentrale Katalog. */
  private key(connectionId: string | null | undefined, categoryId: number): string | null {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!workspaceId) return null;
    if (connectionId == null || connectionId === '') {
      return JSON.stringify([workspaceId, null, null, categoryId]);
    }
    const connection = this.accounts
      .connections()
      .find((entry) => entry.connectionId === connectionId);
    if (!connection?.externalAccountId || connection.workspaceId !== workspaceId) return null;
    return JSON.stringify([workspaceId, connectionId, connection.externalAccountId, categoryId]);
  }
}
