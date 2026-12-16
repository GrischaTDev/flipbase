import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import { listAiSystemPrompts, loadAiSystemPrompts } from '../_shared/ai-system-prompts.ts';
import { readLimitedJsonBody } from '../_shared/limited-request-body.ts';
import {
  monthlyListingCreditSummary,
  listingAiPrices,
  listingTextModel,
  ListingCreditError,
  recordListingUsage,
  reserveListingCredits,
} from '../_shared/listing-ai-credits.ts';
import {
  listingSuggestionRequest,
  readSuggestionInput,
  parseSuggestionResult,
} from './listing-suggestion.ts';

const origins = new Set(
  (
    Deno.env.get('VINTED_AI_ALLOWED_ORIGINS') ??
    'https://app.flipbase.de,https://flipbase.de,http://localhost:4200,http://127.0.0.1:4200,http://localhost'
  )
    .split(',')
    .map((s) => s.trim()),
);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: {
        'Cache-Control': 'no-store',
        Vary: 'Origin',
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        ...(origin && origins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
      },
    });
  if (origin && !origins.has(origin)) return reply({ error: 'forbidden' }, 403);
  if (request.method === 'OPTIONS') return reply({});
  if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return reply({ error: 'unauthorized' }, 401);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: 'Bearer ' + token } },
      auth: { persistSession: false },
    });
    const {
      data: { user: actor },
      error: authError,
    } = await user.auth.getUser(token);
    if (authError || !actor) return reply({ error: 'unauthorized' }, 401);
    let body;
    try {
      body = (await readLimitedJsonBody(request, 5_100_000)) as Record<string, unknown>;
    } catch {
      return reply({ error: 'invalid_input' }, 400);
    }
    if (body?.action === 'system_prompts') {
      // Standardtexte und Betreiberfassungen für den Admin-Reiter „Systemprompts“.
      const operator = await user.rpc('is_platform_operator');
      if (operator.error) throw operator.error;
      if (operator.data !== true) return reply({ error: 'forbidden' }, 403);
      const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { persistSession: false },
      });
      return reply({ prompts: await listAiSystemPrompts(admin) });
    }
    if (body?.action === 'credit_summary' && body.workspaceId === undefined) {
      const operator = await user.rpc('is_platform_operator');
      if (operator.error) throw operator.error;
      if (operator.data === true) {
        const { data: usage, error } = await user.rpc('listing_ai_month_usage');
        if (error || !usage) throw new Error('KI-Verbrauch fehlt');
        return reply({ used: usage.used, limit: null });
      }

      const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { persistSession: false },
      });
      // Das Guthaben gehört zum Abo des angemeldeten Nutzers. Die Konto-ID stammt nur aus seiner Inhaberrolle.
      const owner = await admin
        .from('workspace_members')
        .select('workspace_id')
        .eq('user_id', actor.id)
        .eq('role', 'owner')
        .limit(1)
        .maybeSingle();
      if (owner.error) throw owner.error;
      const { data: balance, error } = await admin.rpc('account_beta_credit_balance', {
        p_actor: actor.id,
        p_workspace: owner.data?.workspace_id ?? null,
      });
      if (error || !balance) throw new Error('KI-Guthaben fehlt');
      return reply(monthlyListingCreditSummary(balance));
    }
    if (!body || typeof body.workspaceId !== 'string' || !uuid.test(body.workspaceId))
      return reply({ error: 'invalid_input' }, 400);
    const permission = await user.rpc('team_can_sell', {
      p_workspace_id: body.workspaceId,
    });
    if (permission.error) return reply({ error: 'authorization_unavailable' }, 503);
    if (permission.data !== true) return reply({ error: 'forbidden' }, 403);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false },
    });
    if (body.action === 'usage' || body.action === 'credit_summary') {
      const { data: balance, error } = await admin.rpc('team_credit_balance', {
        p_actor: actor.id,
        p_workspace_id: body.workspaceId,
      });
      if (error || !balance) throw new Error('KI-Guthaben fehlt');
      const summary = monthlyListingCreditSummary(balance);
      const usage = balance.isOwner ? await user.rpc('listing_ai_month_usage') : null;
      if (usage?.error) throw usage.error;
      if (body.action === 'credit_summary')
        return reply(
          balance.unlimited ? { used: usage?.data?.used ?? summary.used, limit: null } : summary,
        );
      return reply({
        estimatedUsd: 0,
        unknown: 0,
        recent: [],
        ...usage?.data,
        ...summary,
        unlimited: balance.unlimited,
        prices: listingAiPrices,
      });
    }
    const id = body.requestId;
    if (typeof id !== 'string' || !uuid.test(id)) return reply({ error: 'invalid_input' }, 400);
    let input;
    try {
      input = readSuggestionInput(body);
    } catch {
      return reply({ error: 'invalid_input' }, 400);
    }
    const key = Deno.env.get('OPENAI_API_KEY')?.trim();
    if (!key) return reply({ error: 'not_configured' }, 503);
    await reserveListingCredits(
      admin,
      id,
      actor.id,
      body.workspaceId,
      input.creditOperation,
      listingTextModel,
    );
    const prompts = await loadAiSystemPrompts(admin);
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(listingSuggestionRequest(input, prompts)),
      signal: AbortSignal.timeout(60000),
      redirect: 'error',
    });
    if (!response.ok) {
      await recordListingUsage(admin, id, false, response);
      await response.body?.cancel();
      return reply({ error: 'provider_failed' }, 502);
    }
    const payload = await response.json();
    await recordListingUsage(admin, id, false, response, payload.usage);
    return reply({ suggestion: parseSuggestionResult(payload, input) });
  } catch (error) {
    if (error instanceof ListingCreditError)
      return reply(
        { error: error.code },
        error.code === 'credit_limit' ? 429 : error.code === 'already_requested' ? 409 : 503,
      );
    return reply({ error: 'suggestion_unavailable' }, 503);
  }
});
