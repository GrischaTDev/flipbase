import { Injectable, inject, signal } from '@angular/core';
import { PendingRead, workspaceValue } from '../../../../../core/services/pending-read';
import { LastKnownValuesService } from '../../../../../core/services/last-known-values.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import {
  mayBeShippingQrCode,
  parseVintedShippingLabelRow,
  vintedShippingLabelErrorMessage,
  vintedShippingLabelFileName,
  type VintedShippingLabel,
} from '../models/vinted-shipping-label';
import { VintedCloudBrowserApiService } from '../../accounts/services/vinted-cloud-browser-api.service';

const signedUrlSeconds = 120;
const workspacePageSize = 100;
const QR_CODES = 'vinted-shipping-qr-codes';
const MAX_QR_CODES = 200;
/** So viele Scheine sind ohne Scrollen höchstens sichtbar. */
const VISIBLE_LABELS = 12;
interface ShippingLabelScope {
  workspaceId: string;
  connectionId?: string;
}

/** Der Server erlaubt das Lesen nicht mehr; bereits gezeigte Scheine müssen verschwinden. */
class ShippingLabelAccessError extends Error {}

function fileKey({ workspaceId, storagePath, fetchedAt }: VintedShippingLabel): string {
  return JSON.stringify([workspaceId, storagePath, fetchedAt]);
}

function labelsKey({ workspaceId, connectionId }: ShippingLabelScope): string {
  return `vinted-shipping-labels:${workspaceId}:${connectionId ?? ''}`;
}

/** Gespeicherte Vinted-Versandscheine im Workspace oder in einem einzelnen Konto. */
@Injectable({ providedIn: 'root' })
export class VintedShippingLabelStore {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private readonly api = inject(VintedCloudBrowserApiService);
  private readonly toast = inject(ToastService);
  private readonly workspace = inject(WorkspaceService);
  private readonly pending = new PendingRead<void>();
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly scope = workspaceValue<ShippingLabelScope | null>(this.workspace, null);
  private revision = 0;
  private readonly pdfChecks = new Map<string, Promise<boolean>>();

  /** Schon früher geprüft; eine gespeicherte Datei ändert ihren Inhalt nicht. */
  isKnownQrCode(label: VintedShippingLabel): boolean {
    return !!this.lastKnown.readFromDevice<readonly string[]>(QR_CODES)?.includes(fileKey(label));
  }

  private rememberQrCode(key: string): void {
    const known = this.lastKnown.readFromDevice<readonly string[]>(QR_CODES) ?? [];
    if (!known.includes(key))
      this.lastKnown.storeOnDevice(QR_CODES, [key, ...known].slice(0, MAX_QR_CODES));
  }

  hasQrCode(label: VintedShippingLabel): Promise<boolean> {
    const key = fileKey(label);
    const cached = this.pdfChecks.get(key);
    if (cached) return cached;
    const check = this.checkPdf(label)
      .then((qrCode) => {
        if (qrCode) this.rememberQrCode(key);
        return qrCode;
      })
      .catch(() => {
        this.pdfChecks.delete(key);
        return false;
      });
    if (this.pdfChecks.size >= 100) this.pdfChecks.clear();
    this.pdfChecks.set(key, check);
    return check;
  }

  private async checkPdf(label: VintedShippingLabel) {
    const { data, error } = await this.client.storage
      .from('marketplace-shipping-labels')
      .download(label.storagePath);
    if (error) throw error;
    const { hasShippingQrCode } = await import('../models/vinted-label-pdf');
    return hasShippingQrCode(await data.arrayBuffer());
  }

  readonly labels = workspaceValue<readonly VintedShippingLabel[]>(this.workspace, []);
  readonly confirmed = workspaceValue(this.workspace, false);
  readonly loading = workspaceValue(this.workspace, false);
  readonly loadError = workspaceValue<string | null>(this.workspace, null);
  /** Verkäufe (Eintrags-ID), deren Versandschein gerade angefordert wird. */
  readonly requesting = signal<ReadonlySet<string>>(new Set());
  findForSale(sale: MarketplaceEntry): VintedShippingLabel | null {
    // Die Verkaufsliste liefert die Versandnummer. Einzelabrufe kennen auch die Transaktion.
    const { shipmentId, externalId: transactionId } = sale;
    if (!shipmentId && !transactionId) return null;
    const matches = this.labels().filter(
      (label) =>
        label.workspaceId === sale.workspaceId &&
        label.connectionId === sale.connectionId &&
        (!transactionId || label.transactionId === transactionId) &&
        (!shipmentId || label.shipmentId === shipmentId),
    );
    return matches.length === 1 ? (matches[0] ?? null) : null;
  }

  load(scope: ShippingLabelScope): Promise<void> {
    if (this.workspace.currentWorkspace()?.id !== scope.workspaceId) return Promise.resolve();
    const previous = this.scope();
    if (
      previous?.workspaceId !== scope.workspaceId ||
      previous.connectionId !== scope.connectionId
    ) {
      this.scope.set({ ...scope });
      const known = this.lastKnown.read<readonly VintedShippingLabel[]>(labelsKey(scope));
      this.labels.set(known ?? []);
      this.confirmed.set(!!known);
    }
    const current = this.scope()!;
    return this.pending.run(current, () => this.fetchLabels(current));
  }

  /** Liest für das nächste Öffnen; die gerade gezeigte Auswahl bleibt unberührt. */
  async preload(scope: ShippingLabelScope): Promise<void> {
    const key = labelsKey(scope);
    if (this.lastKnown.read(key)) return;
    const context = this.lastKnown.currentContext();
    const labels = await this.readLabels(scope, () => context === this.lastKnown.currentContext());
    if (!labels) return;
    this.lastKnown.store(key, labels, context);
    await Promise.all(
      labels
        .slice(0, VISIBLE_LABELS)
        .filter((label) => mayBeShippingQrCode(label) && !this.isKnownQrCode(label))
        .map((label) => this.hasQrCode(label)),
    );
  }

  private async fetchLabels(scope: ShippingLabelScope): Promise<void> {
    const revision = ++this.revision;
    const context = this.lastKnown.currentContext();
    const current = () => revision === this.revision && this.scope() === scope;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const labels = await this.readLabels(scope, current);
      if (!labels) return;
      this.lastKnown.store(labelsKey(scope), labels, context);
      this.labels.set(labels);
      this.confirmed.set(true);
    } catch (error: unknown) {
      if (current()) {
        if (error instanceof ShippingLabelAccessError) {
          this.labels.set([]);
          this.confirmed.set(false);
          this.lastKnown.forget(labelsKey(scope));
        }
        this.loadError.set('Die Versandscheine konnten nicht geladen werden.');
      }
    } finally {
      if (current()) this.loading.set(false);
    }
  }

  /** `null`, wenn sich Konto oder Auswahl während des Lesens geändert haben. */
  private async readLabels(
    scope: ShippingLabelScope,
    current: () => boolean,
  ): Promise<readonly VintedShippingLabel[] | null> {
    const labels: VintedShippingLabel[] = [];
    let beforeId: number | null = null;
    do {
      const { data, error, status } = await this.readPage(scope, beforeId);
      if (!current()) return null;
      if (error) {
        const denied =
          status === 401 ||
          status === 403 ||
          error.code === '42501' ||
          error.code?.startsWith('PGRST3');
        throw denied ? new ShippingLabelAccessError() : error;
      }
      const page = (data ?? []).flatMap((row) => {
        const label = parseVintedShippingLabelRow(row);
        return label ? [label] : [];
      });
      labels.push(
        ...(scope.connectionId ? page : await this.withSalePhotos(scope.workspaceId, page)),
      );
      if (!current()) return null;
      beforeId =
        !scope.connectionId && data?.length === workspacePageSize
          ? (data.at(-1)?.id ?? null)
          : null;
    } while (beforeId !== null);
    return labels.sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt));
  }

  private async readPage(scope: ShippingLabelScope, beforeId: number | null) {
    const query = this.client
      .from('marketplace_shipping_labels')
      .select(
        'id,workspace_id,connection_id,external_transaction_id,external_shipment_id,external_conversation_id,title,carrier_name,label_type,storage_path,mime_type,requested_by_flipbase,fetched_at',
      )
      .eq('workspace_id', scope.workspaceId);
    if (scope.connectionId)
      return query
        .eq('connection_id', scope.connectionId)
        .order('fetched_at', { ascending: false })
        .limit(200);
    return (beforeId === null ? query : query.lt('id', beforeId))
      .order('id', { ascending: false })
      .limit(workspacePageSize);
  }

  private async withSalePhotos(
    workspaceId: string,
    labels: readonly VintedShippingLabel[],
  ): Promise<readonly VintedShippingLabel[]> {
    if (!labels.length) return labels;
    const { data, error } = await this.client
      .from('marketplace_account_entries')
      .select('connection_id,external_id,image_url:body->>imageUrl')
      .eq('workspace_id', workspaceId)
      .eq('kind', 'sale')
      .in('external_id', [...new Set(labels.map((label) => label.transactionId))]);
    if (error || !data) return labels;
    const photos = new Map(
      data.map((sale) => [`${sale.connection_id}/${sale.external_id}`, sale.image_url]),
    );
    return labels.map((label) => {
      const imageUrl = photos.get(`${label.connectionId}/${label.transactionId}`);
      return typeof imageUrl === 'string' && imageUrl ? { ...label, imageUrl } : label;
    });
  }

  /** Fordert den Versandschein an (oder holt den vorhandenen) und lädt danach die Liste neu. */
  async request(
    sale: Pick<MarketplaceEntry, 'id' | 'workspaceId' | 'connectionId'>,
    accountName?: string,
  ): Promise<void> {
    if (this.requesting().has(sale.id)) return;
    const scope = { workspaceId: sale.workspaceId, connectionId: sale.connectionId };
    this.requesting.update((ids) => new Set(ids).add(sale.id));
    try {
      const token = this.auth.session()?.access_token;
      if (!token) throw new Error('Bitte melde Dich erneut an.');
      const result = await this.api.requestShippingLabel(scope, sale.id, token);
      if (result.outcome === 'failed') {
        const message = vintedShippingLabelErrorMessage(result.errorCode);
        if (result.errorCode === 'address_missing')
          this.toast.warning(
            accountName ? `Vinted-Konto „${accountName}“` : 'Versandschein nicht angefordert',
            message,
          );
        else this.toast.error(message);
      } else if (result.outcome === 'pending')
        this.toast.info('Vinted erstellt den Versandschein noch. Hol ihn gleich noch einmal ab.');
      const current = this.scope();
      if (
        current?.workspaceId === scope.workspaceId &&
        (!current.connectionId || current.connectionId === scope.connectionId)
      ) {
        this.pending.invalidate();
        await this.load(current);
      }
    } catch (error) {
      this.toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'Der Versandschein konnte nicht abgerufen werden.',
      );
    } finally {
      this.requesting.update((ids) => {
        const next = new Set(ids);
        next.delete(sale.id);
        return next;
      });
    }
  }

  /** Öffnet die private Kopie im Browser; das Fenster entsteht vor dem Abruf gegen Pop-up-Sperren. */
  async open(label: VintedShippingLabel): Promise<void> {
    const target = window.open('', '_blank');
    try {
      const url = await this.signedUrl(label, false);
      if (target) {
        target.opener = null;
        target.location.href = url;
      } else window.location.assign(url);
    } catch (error) {
      target?.close();
      throw error;
    }
  }

  async download(label: VintedShippingLabel): Promise<void> {
    const link = document.createElement('a');
    link.href = await this.signedUrl(label, true);
    link.download = vintedShippingLabelFileName(label);
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
  }

  /** Lädt die Rohdaten eines gespeicherten Versandscheins für Vorschau, Zuschnitt und Druck. */
  async downloadBytes(label: VintedShippingLabel): Promise<Uint8Array> {
    if (label.workspaceId !== this.workspace.currentWorkspace()?.id) {
      throw new Error('Der Versandschein gehört nicht zum aktuellen Workspace.');
    }
    const { data, error } = await this.client.storage
      .from('marketplace-shipping-labels')
      .download(label.storagePath);
    if (error || !data) {
      throw new Error('Der Versandschein konnte nicht geladen werden.');
    }
    return new Uint8Array(await data.arrayBuffer());
  }

  private async signedUrl(label: VintedShippingLabel, download: boolean): Promise<string> {
    const { data, error } = await this.client.storage
      .from('marketplace-shipping-labels')
      .createSignedUrl(
        label.storagePath,
        signedUrlSeconds,
        download ? { download: vintedShippingLabelFileName(label) } : undefined,
      );
    if (error || !data?.signedUrl)
      throw new Error('Der Versandschein konnte nicht geöffnet werden.');
    return data.signedUrl;
  }
}
