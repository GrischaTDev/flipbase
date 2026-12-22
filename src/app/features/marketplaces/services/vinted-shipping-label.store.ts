import { Injectable, inject, signal } from '@angular/core';
import { PendingRead, workspaceValue } from '../../../core/services/pending-read';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { AuthService } from '../../../core/services/auth.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import type { MarketplaceEntry } from '../models/marketplace-read.models';
import {
  parseVintedShippingLabelRow,
  vintedShippingLabelErrorMessage,
  vintedShippingLabelFileName,
  type VintedShippingLabel,
} from '../models/vinted-shipping-label';
import { MarketplaceBrowserTestApiService } from './marketplace-browser-test-api.service';

const signedUrlSeconds = 120;
const workspacePageSize = 100;
interface ShippingLabelScope {
  workspaceId: string;
  connectionId?: string;
}

/** Gespeicherte Vinted-Versandscheine im Workspace oder in einem einzelnen Konto. */
@Injectable({ providedIn: 'root' })
export class VintedShippingLabelStore {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private readonly api = inject(MarketplaceBrowserTestApiService);
  private readonly toast = inject(ToastService);
  private readonly workspace = inject(WorkspaceService);
  private readonly pending = new PendingRead<void>();
  private readonly scope = workspaceValue<ShippingLabelScope | null>(this.workspace, null);
  private revision = 0;
  private readonly pdfChecks = new Map<string, Promise<boolean>>();

  hasQrCode(label: VintedShippingLabel): Promise<boolean> {
    const key = JSON.stringify([label.workspaceId, label.storagePath, label.fetchedAt]);
    const cached = this.pdfChecks.get(key);
    if (cached) return cached;
    const check = this.checkPdf(label).catch(() => {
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
      this.labels.set([]);
      this.confirmed.set(false);
    }
    const current = this.scope()!;
    return this.pending.run(current, () => this.fetchLabels(current));
  }

  private async fetchLabels(scope: ShippingLabelScope): Promise<void> {
    const revision = ++this.revision;
    const current = () => revision === this.revision && this.scope() === scope;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const labels: VintedShippingLabel[] = [];
      let beforeId: number | null = null;
      do {
        const { data, error, status } = await this.readPage(scope, beforeId);
        if (!current()) return;
        if (error) {
          if (
            status === 401 ||
            status === 403 ||
            error.code === '42501' ||
            error.code?.startsWith('PGRST3')
          ) {
            this.labels.set([]);
            this.confirmed.set(false);
          }
          throw error;
        }
        const page = (data ?? []).flatMap((row) => {
          const label = parseVintedShippingLabelRow(row);
          return label ? [label] : [];
        });
        labels.push(
          ...(scope.connectionId ? page : await this.withSalePhotos(scope.workspaceId, page)),
        );
        if (!current()) return;
        beforeId =
          !scope.connectionId && data?.length === workspacePageSize
            ? (data.at(-1)?.id ?? null)
            : null;
      } while (beforeId !== null);
      this.labels.set(labels.sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt)));
      this.confirmed.set(true);
    } catch {
      if (current()) {
        this.loadError.set('Die Versandscheine konnten nicht geladen werden.');
      }
    } finally {
      if (current()) this.loading.set(false);
    }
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
