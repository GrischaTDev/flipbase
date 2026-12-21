import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import type { Expense } from '../../../core/models/expense.models';
import type { Review } from '../models/close-review';
import type { Payment } from '../models/financial-close';

@Injectable({ providedIn: 'root' })
export class CloseSourcesService {
  private readonly client = inject(SupabaseService).client;

  async save(workspace: string, review: Review) {
    const table = this.client.from('financial_close_reviews');
    const query =
      review.revision === 1
        ? table.insert({ workspace_id: workspace, ...review })
        : table
            .update(review)
            .eq('workspace_id', workspace)
            .eq('revision', review.revision - 1);
    const { data, error } = await query.select('revision').maybeSingle();
    if (error?.code === '23505' || error?.code === '40001' || (!error && !data)) {
      throw new Error(
        'Der gespeicherte Stand hat sich geändert. Lade die Seite neu und prüfe deine Änderungen.',
      );
    }
    if (error || data?.revision !== review.revision)
      throw new Error('Speichern fehlgeschlagen. Prüfe Verbindung und Finanzberechtigung.');
  }
  async load(workspace: string) {
    const read = async <T extends { id: string }>(
      page: (
        offset: number,
      ) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>,
    ) => {
      const rows: T[] = [];
      const seen = new Set<string>();
      let total: number | null = null;
      for (;;) {
        const { data, error, count } = await page(rows.length);
        if (error || !data || count == null || (total !== null && total !== count))
          throw new Error('Daten nicht vollständig geladen. Bitte neu laden.');
        total = count;
        rows.push(...data);
        for (const row of data) seen.add(row.id);
        if (
          seen.size !== rows.length ||
          rows.length > count ||
          (!data.length && rows.length < count)
        )
          throw new Error('Unvollständige Buchungsdaten.');
        if (rows.length === count) return rows;
      }
    };
    const [expenses, docs, credits, bank, sales, purchases, reviews] = await Promise.all([
      read((offset) =>
        this.client
          .from('expenses')
          .select('*', { count: 'exact' })
          .eq('workspace_id', workspace)
          .is('deleted_at', null)
          .order('id')
          .range(offset, offset + 499),
      ),
      read((offset) =>
        this.client
          .from('expense_documents')
          .select('id,expense_id,document_type', { count: 'exact' })
          .eq('workspace_id', workspace)
          .order('id')
          .range(offset, offset + 499),
      ),
      read((offset) =>
        this.client
          .from('returns')
          .select('id,sale_id,credit_note_number,return_date,refund_amount', { count: 'exact' })
          .eq('workspace_id', workspace)
          .order('id')
          .range(offset, offset + 499),
      ),
      read((offset) =>
        this.client
          .from('bank_transactions')
          .select('id,status,booking_date,match_json,currency,amount', { count: 'exact' })
          .eq('workspace_id', workspace)
          .order('id')
          .range(offset, offset + 499),
      ),
      read((offset) =>
        this.client
          .from('sales')
          .select('id', { count: 'exact' })
          .eq('workspace_id', workspace)
          .order('id')
          .range(offset, offset + 499),
      ),
      read((offset) =>
        this.client
          .from('purchases')
          .select('id', { count: 'exact' })
          .eq('workspace_id', workspace)
          .order('id')
          .range(offset, offset + 499),
      ),
      this.client
        .from('financial_close_reviews')
        .select('revision,decisions,accounts')
        .eq('workspace_id', workspace)
        .maybeSingle(),
    ]);
    if (reviews.error) throw reviews.error;
    const review: Review = (reviews.data as Review | null) ?? {
      revision: 0,
      decisions: {},
      accounts: {},
    };
    const invoices = new Map<string, string>();
    for (const doc of docs) {
      if (doc.document_type === 'invoice' || doc.document_type === 'receipt') {
        invoices.set(
          doc.expense_id,
          [invoices.get(doc.expense_id), doc.id].filter(Boolean).join(','),
        );
      }
    }
    return {
      review,
      workspace,
      expenses: expenses as Expense[],
      credits,
      invoices,
      bank: bank.map((tx) => ({
        id: tx.id,
        status: tx.status as Payment['status'],
        bookingDate: tx.booking_date,
        amount: tx.amount,
        currency: tx.currency,
        match: tx.match_json as unknown as Payment['match'],
      })),
      saleIds: new Set(sales.map((r) => r.id)),
      purchaseIds: new Set(purchases.map((r) => r.id)),
    };
  }
}
