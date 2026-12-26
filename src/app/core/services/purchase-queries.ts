import { SupabaseService } from './supabase.service';

/** Spalten der vollständigen Einkaufsliste; Artikel enthalten nur, was Auswertungen brauchen. */
export const PURCHASE_LIST_COLUMNS = `
  *,
  source:sources(*),
  supplier:suppliers(*),
  costs:purchase_costs!purchase_costs_workspace_purchase_fkey(*),
  items:inventory_items(id, purchase_id, purchase_line_id, source_package_line_id, title, status, allocated_purchase_cost, expected_value),
  purchase_lines!purchase_lines_purchase_id_fkey(*)
`;

export function fetchPurchaseDetail(supabase: SupabaseService, workspaceId: string, id: string) {
  return supabase.client
    .from('purchases')
    .select(
      `
          *,
          source:sources(*),
          supplier:suppliers(*),
          costs:purchase_costs!purchase_costs_workspace_purchase_fkey(*),
          items:inventory_items(*),
          purchase_lines!purchase_lines_purchase_id_fkey(*)
        `,
    )
    .eq('workspace_id', workspaceId)
    .eq('id', id)
    .single();
}
