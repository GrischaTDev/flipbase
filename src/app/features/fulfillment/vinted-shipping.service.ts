import { PendingRead, readContext, workspaceValue } from '../../core/services/pending-read';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../core/services/supabase.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import {
  parseVintedShippingLabelRow,
  type VintedShippingLabel,
} from '../marketplaces/vinted/sales/models/vinted-shipping-label';
import {
  defaultOptions,
  vintedShipment,
  type Shipment,
  type ShippingAccount,
  type ShippingOptions,
} from './shipment';

@Injectable({ providedIn: 'root' })
export class VintedShippingService {
  private readonly db = inject(SupabaseService).client;
  private readonly workspace = inject(WorkspaceService);
  private readonly toast = inject(ToastService);
  private readonly notified = new Set<string>();

  readonly confirmed = workspaceValue<{ items: Shipment[]; accounts: ShippingAccount[] } | null>(
    this.workspace,
    null,
  );
  private readonly pendingAccounts = new PendingRead<ShippingAccount[]>();

  private async accounts(workspaceId: string): Promise<ShippingAccount[]> {
    const { data, error } = await this.db
      .from('marketplace_connections')
      .select(
        'id,workspace_id,display_name,external_account_id,execution_mode,status,account_banned',
      )
      .eq('workspace_id', workspaceId)
      .eq('marketplace', 'vinted')
      .order('sort_order');
    if (error) throw error;
    return data;
  }

  async settings(workspaceId: string): Promise<ShippingOptions> {
    const { data, error } = await this.db
      .from('vinted_workspace_shipping_settings')
      .select('auto_fetch,auto_request,prefer_print')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error) throw error;
    return data ?? { ...defaultOptions };
  }

  async save(workspaceId: string, options: ShippingOptions) {
    if (workspaceId !== this.workspace.currentWorkspace()?.id)
      throw new Error('Arbeitsbereich gewechselt.');
    const { error } = await this.db
      .from('vinted_workspace_shipping_settings')
      .upsert({ ...options, workspace_id: workspaceId });
    if (error) throw error;
  }

  private readonly allShipments = new PendingRead<{
    items: Shipment[];
    accounts: ShippingAccount[];
  }>();
  private readonly openShipments = new PendingRead<{
    items: Shipment[];
    accounts: ShippingAccount[];
  }>();
  list(workspaceId: string, openOnly = false) {
    const context = readContext(this.workspace);
    const pending = openOnly ? this.openShipments : this.allShipments;
    if (this.workspace.currentWorkspace()?.id !== workspaceId)
      return Promise.reject(new Error('Konto gewechselt.'));
    return pending.run(context, async () => {
      const result = await this.fetchShipments(workspaceId, openOnly, context);
      if (readContext(this.workspace) !== context) throw new Error('Konto gewechselt.');
      if (!openOnly) this.confirmed.set(result);
      return result;
    });
  }
  private async fetchShipments(
    workspaceId: string,
    openOnly: boolean,
    context: ReturnType<typeof readContext>,
  ) {
    const accounts = await this.pendingAccounts.run(context, () => this.accounts(workspaceId));
    if (readContext(this.workspace) !== context) throw new Error('Konto gewechselt.');
    const items: Shipment[] = [];
    if (!accounts.length) return { accounts, items };
    const byId = new Map(accounts.map((a) => [a.id, a]));
    let before: number | undefined;
    do {
      let query = this.db
        .from('vinted_shipments')
        .select('*, sale:marketplace_account_entries!inner(external_id,body,sort_at)')
        .eq('workspace_id', workspaceId)
        .order('id', { ascending: false })
        .limit(150);
      if (openOnly) query = query.eq('sale_state', 'sold');
      if (before) query = query.lt('id', before);
      const { data, error } = await query;
      if (error) throw error;
      if (!data.length) break;
      const labels = await this.db
        .from('marketplace_shipping_labels')
        .select('*')
        .eq('workspace_id', workspaceId)
        .in(
          'external_transaction_id',
          data.map((r) => r.sale.external_id),
        );
      if (labels.error) throw labels.error;
      const files = new Map<string, VintedShippingLabel>();
      for (const raw of labels.data) {
        const file = parseVintedShippingLabelRow(raw);
        if (file) files.set(file.connectionId + '/' + file.transactionId, file);
      }
      for (const row of data) {
        const account = byId.get(row.connection_id);
        if (!account || account.external_account_id !== row.seller_id) continue;
        const item = vintedShipment(
          row,
          row.sale,
          account,
          files.get(row.connection_id + '/' + row.sale.external_id),
        );
        if (!openOnly || item.stage === 'open') items.push(item);
      }
      before = data.length === 150 ? data.at(-1)?.id : undefined;
    } while (before);
    if (
      readContext(this.workspace) === context &&
      this.workspace.currentWorkspace()?.id === workspaceId
    ) {
      const alerts = items.filter((o) => o.issue && o.source && !this.notified.has(o.id + o.issue));
      if (alerts.length) {
        for (const item of alerts) this.notified.add(item.id + item.issue);
        this.toast.warning(
          'Vinted · Versand prüfen',
          alerts.length === 1
            ? alerts[0].account + ' · ' + alerts[0].title + ' – ' + alerts[0].issue
            : alerts.length + ' Sendungen brauchen Deine Aufmerksamkeit.',
        );
      }
    }
    return { items, accounts };
  }
  async chatId(item: Shipment) {
    if (
      !item.source ||
      !item.conversation ||
      item.source.workspaceId !== this.workspace.currentWorkspace()?.id
    )
      return null;
    const { data, error } = await this.db
      .from('marketplace_account_entries')
      .select('id')
      .eq('workspace_id', item.source.workspaceId)
      .eq('connection_id', item.source.connectionId)
      .eq('kind', 'conversation')
      .eq('external_id', item.conversation)
      .maybeSingle();
    if (error) throw error;
    return data?.id ?? null;
  }
  async downloadPdf(files: VintedShippingLabel[], target: Window | null) {
    const { PDFDocument } = await import('pdf-lib');
    const merged = await PDFDocument.create();
    for (const file of files) {
      if (file.workspaceId !== this.workspace.currentWorkspace()?.id)
        throw new Error('Keine Druckdatei');
      const { data, error } = await this.db.storage
        .from('marketplace-shipping-labels')
        .download(file.storagePath);
      if (error || !data) throw error ?? new Error('Keine Druckdatei');
      const bytes = await data.arrayBuffer();
      if (file.mimeType === 'application/pdf') {
        const source = await PDFDocument.load(bytes);
        const pages = await merged.copyPages(source, source.getPageIndices());
        for (const page of pages) merged.addPage(page);
      } else {
        const embedded =
          file.mimeType === 'image/png'
            ? await merged.embedPng(bytes)
            : await merged.embedJpg(bytes);
        const page = merged.addPage([embedded.width, embedded.height]);
        page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
      }
    }
    if (!merged.getPageCount() || files[0].workspaceId !== this.workspace.currentWorkspace()?.id)
      throw new Error('Keine Druckdatei');
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(await merged.save())], { type: 'application/pdf' }),
    );
    if (target && !target.closed) target.location.href = url;
    else {
      const link = document.createElement('a');
      link.download = 'Flipbase-Versandscheine.pdf';
      link.href = url;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
