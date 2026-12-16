import { SupabaseService } from './supabase.service';

export function fetchPurchaseList(supabase: SupabaseService, workspaceId: string) {
  return supabase.client
    .from('purchases')
    .select(
      `
          *,
          source:sources(*),
          supplier:suppliers(*),
          costs:purchase_costs!purchase_costs_workspace_purchase_fkey(*),
          items:inventory_items(id, purchase_id, purchase_line_id, source_package_line_id, title, status, allocated_purchase_cost, expected_value),
          purchase_lines!purchase_lines_purchase_id_fkey(*)
        `,
    )
    .eq('workspace_id', workspaceId)
    .order('purchase_date', { ascending: false })
    .order('created_at', { ascending: false });
}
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
