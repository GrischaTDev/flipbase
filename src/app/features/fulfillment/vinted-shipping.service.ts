import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../core/services/supabase.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import {
  parseVintedShippingLabelRow,
  type VintedShippingLabel,
} from '../marketplaces/models/vinted-shipping-label';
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

  async accounts(workspaceId: string): Promise<ShippingAccount[]> {
    const [accounts, options] = await Promise.all([
      this.db
        .from('marketplace_connections')
        .select(
          'id,workspace_id,display_name,external_account_id,execution_mode,status,account_banned',
        )
        .eq('workspace_id', workspaceId)
        .eq('marketplace', 'vinted')
        .order('sort_order'),
      this.db.from('vinted_shipping_settings').select('*').eq('workspace_id', workspaceId),
    ]);
    if (accounts.error || options.error)
      throw new Error('Vinted-Konten konnten nicht geladen werden.');
    return accounts.data.map((account) => {
      const row = options.data.find(
        (s) => s.connection_id === account.id && s.seller_id === account.external_account_id,
      );
      const settings = { ...defaultOptions };
      if (row)
        for (const key of Object.keys(settings) as (keyof ShippingOptions)[])
          settings[key] = row[key];
      return { ...account, options: settings };
    });
  }
  async save(account: ShippingAccount, options: ShippingOptions) {
    if (
      !account.external_account_id ||
      account.workspace_id !== this.workspace.currentWorkspace()?.id
    )
      throw new Error('Vinted-Konto gewechselt.');
    const { error } = await this.db.from('vinted_shipping_settings').upsert(
      {
        workspace_id: account.workspace_id,
        connection_id: account.id,
        seller_id: account.external_account_id,
        ...options,
      },
      { onConflict: 'workspace_id,connection_id,seller_id' },
    );
    if (error) throw error;
  }
  async refresh(account: ShippingAccount) {
    const { error } = await this.db.rpc('vinted_refresh_shipments', {
      p_workspace_id: account.workspace_id,
      p_connection_id: account.id,
    });
    if (error) throw error;
  }
  async list(workspaceId: string, openOnly = false) {
    const accounts = await this.accounts(workspaceId);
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
    if (this.workspace.currentWorkspace()?.id === workspaceId) {
      const alerts = items.filter(
        (o) =>
          o.issue &&
          o.source &&
          byId.get(o.source.connectionId)?.options.notify_issues &&
          !this.notified.has(o.id + o.issue),
      );
      if (alerts.length) {
        for (const item of alerts) this.notified.add(item.id + item.issue);
        this.toast.warning(
          'Vinted · Versand prüfen',
          alerts.length === 1
            ? alerts[0].account + ' · ' + alerts[0].title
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
      if (
        file.workspaceId !== this.workspace.currentWorkspace()?.id ||
        file.mimeType !== 'application/pdf' ||
        file.labelType === 'digital'
      )
        throw new Error('Keine Druckdatei');
      const { data, error } = await this.db.storage
        .from('marketplace-shipping-labels')
        .download(file.storagePath);
      if (error) throw error;
      const source = await PDFDocument.load(await data.arrayBuffer());
      const pages = await merged.copyPages(source, source.getPageIndices());
      for (const page of pages) merged.addPage(page);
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
