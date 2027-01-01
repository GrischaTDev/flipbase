import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.112.3';

export const listingTextModel = 'gpt-6-luna';
type ListingAiOperation =
  | 'details'
  | 'rewrite'
  | 'extract-foreground'
  | 'generate-background'
  | 'replace-background'
  | 'generate-tryon'
  | 'studio-light';

export function betaMonthlyCredits(): number {
  const value = Deno.env.get('LISTING_AI_MONTHLY_CREDITS') ?? '1000';
  if (!/^\d{1,8}$/.test(value)) throw new Error('Ungültiges Beta-Kontingent.');
  return Number(value);
}

export interface ListingCreditBalance {
  credits: number;
  planUsed: number;
  personalUsed: number;
  personalCreditsAllowed?: boolean;
  purchasedAvailable?: number;
  purchasedUsed?: number;
}

export function personalMonthlyCredits(balance: ListingCreditBalance): number {
  return balance.personalCreditsAllowed === false ? 0 : betaMonthlyCredits();
}

export function monthlyListingCreditSummary(balance: ListingCreditBalance) {
  const personalLimit = personalMonthlyCredits(balance);
  return {
    used:
      (balance.purchasedUsed ?? 0) +
      balance.planUsed +
      (balance.personalCreditsAllowed === false ? 0 : balance.personalUsed),
    limit:
      balance.credits +
      personalLimit +
      (balance.purchasedAvailable ?? 0) +
      (balance.purchasedUsed ?? 0),
  };
}

export const listingAiPrices: Record<ListingAiOperation, number> = {
  details: 2,
  rewrite: 1,
  'extract-foreground': 10,
  'generate-background': 10,
  'replace-background': 20,
  'generate-tryon': 10,
  'studio-light': 10,
};

export class ListingCreditError extends Error {
  constructor(readonly code: 'credit_limit' | 'already_requested' | 'accounting_unavailable') {
    super(code);
  }
}

export async function reserveListingCredits(
  admin: SupabaseClient,
  id: string,
  userId: string,
  workspaceId: string,
  operation: ListingAiOperation,
  model: string,
  runId: string = id,
) {
  const { data, error } = await admin.rpc('reserve_team_listing_credits', {
    p_id: id,
    p_run_id: runId,
    p_user_id: userId,
    p_workspace_id: workspaceId,
    p_operation: operation,
    p_model: model,
    p_credits: listingAiPrices[operation],
    p_monthly_limit: betaMonthlyCredits(),
  });
  if (error || data !== 'reserved')
    throw new ListingCreditError(
      data === 'credit_limit' || data === 'already_requested' ? data : 'accounting_unavailable',
    );
}

function tokens(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function estimateListingCost(
  image: boolean,
  usage: Record<string, unknown> | undefined,
): number | null {
  const input = tokens(usage?.input_tokens);
  const output = tokens(usage?.output_tokens);
  if (input === null || output === null) return null;
  const details = usage?.input_tokens_details as Record<string, unknown> | undefined;
  if (image) {
    // Direkte Images API, Standardpreise vom 04.12.2026 je Million Tokens.
    const picture = tokens(details?.image_tokens),
      text = tokens(details?.text_tokens);
    if (picture === null || text === null || picture + text !== input) return null;
    return (5 * text + 8 * picture + 30 * output) / 1_000_000;
  }
  const cached = tokens(details?.cached_tokens ?? 0);
  if (cached === null || cached > input) return null;
  return (0.1 * (input - cached) + 0.01 * cached + 0.5 * output) / 1_000_000;
}

export async function recordListingUsage(
  admin: SupabaseClient,
  id: string,
  image: boolean,
  response: Response,
  usage?: Record<string, unknown>,
) {
  const rejected = [400, 401, 403, 404, 413, 422, 429].includes(response.status);
  const cost = rejected ? 0 : estimateListingCost(image, usage);
  const { error } = await admin
    .from('listing_ai_usage')
    .update({
      provider_request_id: response.headers.get('x-request-id'),
      usage_tokens: usage ?? null,
      estimated_cost_usd: cost,
      ...(rejected ? { credits: 0 } : {}),
    })
    .eq('id', id)
    .select('id')
    .single();
  if (error) throw new ListingCreditError('accounting_unavailable');
  return cost;
}
