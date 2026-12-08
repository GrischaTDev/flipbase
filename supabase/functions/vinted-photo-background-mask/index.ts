import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import {
  ListingCreditError,
  recordListingUsage,
  reserveListingCredits,
} from '../_shared/listing-ai-credits.ts';
import { loadAiSystemPrompts, type AiSystemPromptTexts } from '../_shared/ai-system-prompts.ts';
import { readLimitedJsonBody } from '../_shared/limited-request-body.ts';
import {
  backgroundEditParameters,
  type BackgroundEditInput,
  generateEditedBackground,
  isBackgroundEditResult,
  OPENAI_BACKGROUND_MODEL,
  OpenAiBackgroundError,
  parseAutomaticEditInput,
  parseBackgroundEditInput,
  UncertainForegroundError,
} from './background-edit.ts';
import {
  generateTryonImage,
  isTryonEditResult,
  parseTryonEditInput,
  type TryonEditInput,
} from './tryon-edit.ts';
import {
  encodeBase64,
  generateForegroundMask,
  hasPngSignature,
  parseImageDataUri,
  resolvePhotoMaskProvider,
  type PhotoMaskProviderConfig,
  type PhotoMaskProviderName,
} from './provider.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const origins = new Set(
  (
    Deno.env.get('VINTED_AI_ALLOWED_ORIGINS') ??
    'https://app.flipbase.de,https://flipbase.de,http://localhost:4200,http://127.0.0.1:4200,http://localhost'
  )
    .split(',')
    .map((origin) => origin.trim()),
);

type MaskReservation = {
  id: string;
  storagePath: string;
  cached: boolean;
  error?: string;
};

export interface MaskDependencies {
  authenticate(token: string): Promise<string | null>;
  authorize(token: string, workspaceId: string): Promise<boolean>;
  provider(): PhotoMaskProviderConfig | null;
  openAiKey(): string;
  /** Betreiberfassungen der Bild-Prompts; fehlt die Abfrage, gelten die Standardtexte. */
  loadPrompts?(): Promise<AiSystemPromptTexts>;
  reserve(
    userId: string,
    workspaceId: string,
    hash: string,
    provider: PhotoMaskProviderName | 'openai',
    model: string,
  ): Promise<MaskReservation>;
  save(id: string, values: Record<string, unknown>): Promise<void>;
  uploadMask(storagePath: string, bytes: Uint8Array): Promise<void>;
  downloadStoredMask(storagePath: string): Promise<Uint8Array>;
  generateMask(config: PhotoMaskProviderConfig, imageDataUrl: string): Promise<Uint8Array>;
  editBackground(
    apiKey: string,
    input: BackgroundEditInput,
    charge: { id: string; userId: string; workspaceId: string; runId?: string },
  ): Promise<Uint8Array>;
  generateTryon?(
    apiKey: string,
    input: TryonEditInput,
    charge: { id: string; userId: string; workspaceId: string; runId?: string },
  ): Promise<Uint8Array>;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashBackgroundEdit(input: BackgroundEditInput): Promise<string> {
  const [imageHash, maskHash, referenceHash] = await Promise.all([
    sha256Hex(input.image),
    input.mask ? sha256Hex(input.mask) : null,
    input.backgroundReference ? sha256Hex(input.backgroundReference) : null,
  ]);
  // Bestehende Freisteller und Einzelbilder bleiben unter ihrem bisherigen Schlüssel erreichbar.
  const cacheKey = [imageHash, maskHash, backgroundEditParameters(input)];
  if (referenceHash) cacheKey.push(referenceHash);
  return await sha256Hex(new TextEncoder().encode(JSON.stringify(cacheKey)));
}

export function createMaskHandler(deps: MaskDependencies) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    const respond = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          Vary: 'Origin',
          ...(origin && origins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
          'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        },
      });
    if (origin && !origins.has(origin)) return respond({ error: 'forbidden_origin' }, 403);
    if (request.method === 'OPTIONS') return respond({});
    if (request.method !== 'POST') return respond({ error: 'method_not_allowed' }, 405);

    const token = /^Bearer (.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return respond({ error: 'unauthorized' }, 401);

    let userId: string | null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return respond({ error: 'authorization_unavailable' }, 503);
    }
    if (!userId) return respond({ error: 'unauthorized' }, 401);

    let body: Record<string, unknown> | null = null;
    try {
      const parsed = await readLimitedJsonBody(request, 8 * 1024 * 1024);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return respond({ error: 'invalid_input' }, 400);
    }

    const workspaceId = body?.['workspaceId'];
    const imageDataUrl = body?.['imageDataUrl'];
    const requestAction = body?.['action'];
    const isSeries = requestAction === 'generate-series-background';
    const action = isSeries ? 'generate-background' : requestAction;
    const backgroundReferenceDataUrl = body?.['backgroundReferenceDataUrl'];
    if (
      typeof workspaceId !== 'string' ||
      !UUID.test(workspaceId) ||
      typeof imageDataUrl !== 'string' ||
      isSeries !== (backgroundReferenceDataUrl !== undefined) ||
      (action !== undefined &&
        action !== 'replace-background' &&
        action !== 'extract-foreground' &&
        action !== 'generate-background' &&
        action !== 'generate-tryon')
    ) {
      return respond({ error: 'invalid_input' }, 400);
    }

    try {
      if (!(await deps.authorize(token, workspaceId))) return respond({ error: 'forbidden' }, 403);
    } catch {
      return respond({ error: 'authorization_unavailable' }, 503);
    }

    const runId = body?.['runId'];
    if (runId !== undefined && (typeof runId !== 'string' || !UUID.test(runId)))
      return respond({ error: 'invalid_input' }, 400);
    const retryId = body?.['retryId'];
    if (
      retryId !== undefined &&
      (typeof retryId !== 'string' ||
        !UUID.test(retryId) ||
        (action !== 'extract-foreground' && action !== 'generate-background'))
    )
      return respond({ error: 'invalid_input' }, 400);
    if (action === 'generate-tryon') {
      const requestId = body?.['requestId'];
      if (requestId !== undefined && (typeof requestId !== 'string' || !UUID.test(requestId)))
        return respond({ error: 'invalid_input' }, 400);
      let tryonInput: TryonEditInput;
      try {
        tryonInput = parseTryonEditInput(body!);
      } catch {
        return respond({ error: 'invalid_image' }, 400);
      }
      const openAiKey = deps.openAiKey();
      if (!openAiKey || !deps.generateTryon) return respond({ error: 'not_configured' }, 503);
      if (deps.loadPrompts) tryonInput = { ...tryonInput, prompts: await deps.loadPrompts() };
      try {
        const bytes = await deps.generateTryon(openAiKey, tryonInput, {
          id: requestId ?? crypto.randomUUID(),
          runId,
          userId,
          workspaceId,
        });
        if (!isTryonEditResult(bytes, tryonInput)) throw new Error('Ungueltiges Ergebnis-PNG.');
        return respond({
          imageBase64: encodeBase64(bytes),
          imageMimeType: 'image/png',
          cached: false,
        });
      } catch (error) {
        const timedOut =
          error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
        let errorCode = timedOut ? 'provider_timeout' : 'provider_failed';
        let status = timedOut ? 504 : 502;
        if (error instanceof ListingCreditError) {
          errorCode = error.code;
          status = error.code === 'credit_limit' ? 429 : 503;
        } else if (error instanceof OpenAiBackgroundError) {
          if ([401, 403, 404].includes(error.status)) {
            errorCode = 'provider_access_denied';
            status = 503;
          } else if (error.status === 429) {
            errorCode = 'provider_rate_limited';
            status = 429;
          } else if ([400, 422].includes(error.status)) {
            errorCode = 'provider_rejected';
          }
        }
        return respond({ error: errorCode }, status);
      }
    }
    let inputHash: string;
    let backgroundEdit: BackgroundEditInput | null = null;
    try {
      if (action === 'replace-background') {
        backgroundEdit = parseBackgroundEditInput(
          imageDataUrl,
          body?.['editMaskDataUrl'],
          body?.['backgroundPrompt'],
        );
      } else if (action === 'extract-foreground' || action === 'generate-background') {
        backgroundEdit = parseAutomaticEditInput(
          action,
          imageDataUrl,
          body?.['size'],
          body?.['backgroundPrompt'],
          backgroundReferenceDataUrl,
        );
      }
      if (backgroundEdit && deps.loadPrompts)
        backgroundEdit = { ...backgroundEdit, prompts: await deps.loadPrompts() };
      inputHash = backgroundEdit
        ? await hashBackgroundEdit(backgroundEdit)
        : await sha256Hex(parseImageDataUri(imageDataUrl).bytes);
      if (retryId) inputHash = await sha256Hex(new TextEncoder().encode(inputHash + retryId));
    } catch {
      return respond({ error: 'invalid_image' }, 400);
    }

    const provider = backgroundEdit ? null : deps.provider();
    const openAiKey = backgroundEdit ? deps.openAiKey() : '';
    if (!provider && !openAiKey) return respond({ error: 'not_configured' }, 503);

    const validOutput = (bytes: Uint8Array) =>
      backgroundEdit ? isBackgroundEditResult(bytes, backgroundEdit) : hasPngSignature(bytes);
    const result = (id: string, bytes: Uint8Array, cached: boolean) =>
      backgroundEdit
        ? { imageBase64: encodeBase64(bytes), imageMimeType: 'image/png', cached }
        : { maskId: id, maskBase64: encodeBase64(bytes), maskMimeType: 'image/png', cached };

    let reservation: MaskReservation;
    try {
      reservation = await deps.reserve(
        userId,
        workspaceId,
        inputHash,
        provider?.provider ?? 'openai',
        provider?.model ?? OPENAI_BACKGROUND_MODEL,
      );
    } catch {
      return respond({ error: 'reservation_unavailable' }, 503);
    }

    if (reservation.error) {
      return respond(
        { error: reservation.error },
        reservation.error === 'mask_busy' ? 409 : reservation.error === 'mask_limit' ? 429 : 400,
      );
    }

    if (reservation.cached) {
      try {
        const storedBytes = await deps.downloadStoredMask(reservation.storagePath);
        if (validOutput(storedBytes)) return respond(result(reservation.id, storedBytes, true));
      } catch {
        return respond({ error: 'mask_storage_unavailable' }, 503);
      }
      return respond({ error: 'mask_storage_unavailable' }, 503);
    }

    let resultBytes: Uint8Array;
    try {
      resultBytes = backgroundEdit
        ? await deps.editBackground(openAiKey, backgroundEdit, {
            id: reservation.id,
            runId,
            userId,
            workspaceId,
          })
        : await deps.generateMask(provider!, imageDataUrl);
      if (!validOutput(resultBytes)) throw new Error('Ungueltiges Ergebnis-PNG.');
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      let errorCode = timedOut ? 'provider_timeout' : 'provider_failed';
      let status = timedOut ? 504 : 502;
      if (error instanceof ListingCreditError) {
        errorCode = error.code;
        status = error.code === 'credit_limit' ? 429 : 503;
      } else if (error instanceof UncertainForegroundError) {
        errorCode = 'foreground_uncertain';
        status = 422;
      } else if (error instanceof OpenAiBackgroundError) {
        if ([401, 403, 404].includes(error.status)) {
          errorCode = 'provider_access_denied';
          status = 503;
        } else if (error.status === 429) {
          errorCode = 'provider_rate_limited';
          status = 429;
        } else if ([400, 422].includes(error.status)) {
          errorCode = 'provider_rejected';
        }
      }
      await deps
        .save(reservation.id, {
          status: timedOut ? 'unknown' : 'failed',
          error_code: errorCode,
          finished_at: new Date().toISOString(),
        })
        .catch(() => undefined);
      return respond({ error: errorCode }, status);
    }

    try {
      await deps.uploadMask(reservation.storagePath, resultBytes);
      await deps.save(reservation.id, {
        status: 'completed',
        byte_size: resultBytes.byteLength,
        estimated_cost_usd: provider?.estimatedCostUsd ?? null,
        finished_at: new Date().toISOString(),
      });
    } catch {
      await deps
        .save(reservation.id, {
          status: 'unknown',
          error_code: 'storage_failed',
          finished_at: new Date().toISOString(),
        })
        .catch(() => undefined);
      return respond({ error: 'mask_storage_unavailable' }, 503);
    }

    return respond(result(reservation.id, resultBytes, false));
  };
}

export function createProductionDependencies(): MaskDependencies {
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const user = (token: string) =>
    createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
  return {
    provider: () => resolvePhotoMaskProvider(),
    openAiKey: () => Deno.env.get('OPENAI_API_KEY')?.trim() ?? '',
    loadPrompts: () => loadAiSystemPrompts(admin),
    async authenticate(token) {
      const { data, error } = await user(token).auth.getUser();
      return error ? null : (data.user?.id ?? null);
    },
    async authorize(token, workspaceId) {
      const { data, error } = await user(token).rpc('marketplace_can_manage', {
        p_workspace_id: workspaceId,
      });
      if (error) throw new Error('Authorization unavailable');
      return data === true;
    },
    async reserve(userId, workspaceId, hash, providerName, model) {
      const { data, error } = await admin.rpc('reserve_vinted_photo_background_mask', {
        p_user_id: userId,
        p_workspace_id: workspaceId,
        p_input_hash: hash,
        p_provider: providerName,
        p_model: model,
      });
      if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Reservation failed');
      }
      return data as MaskReservation;
    },
    async save(id, values) {
      const { data, error } = await admin
        .from('vinted_photo_background_masks')
        .update(values)
        .eq('id', id)
        .eq('status', 'pending')
        .select('id')
        .single();
      if (error || !data) throw new Error('Mask tracking unavailable');
    },
    async uploadMask(storagePath, bytes) {
      const { error } = await admin.storage
        .from('marketplace-listing-masks')
        .upload(storagePath, bytes, { contentType: 'image/png', upsert: true });
      if (error) throw error;
    },
    async downloadStoredMask(storagePath) {
      const { data, error } = await admin.storage
        .from('marketplace-listing-masks')
        .download(storagePath);
      if (error || !data) throw new Error('Mask download failed');
      return new Uint8Array(await data.arrayBuffer());
    },
    generateMask: (config, imageDataUrl) => generateForegroundMask(config, imageDataUrl),
    async editBackground(key, input, charge) {
      await reserveListingCredits(
        admin,
        charge.id,
        charge.userId,
        charge.workspaceId,
        input.action,
        OPENAI_BACKGROUND_MODEL,
        charge.runId,
      );
      return generateEditedBackground(key, input, fetch, async (response, usage) => {
        await recordListingUsage(admin, charge.id, true, response, usage);
      });
    },
    async generateTryon(key, input, charge) {
      await reserveListingCredits(
        admin,
        charge.id,
        charge.userId,
        charge.workspaceId,
        'generate-tryon',
        OPENAI_BACKGROUND_MODEL,
        charge.runId,
      );
      return generateTryonImage(key, input, fetch, async (response, usage) => {
        await recordListingUsage(admin, charge.id, true, response, usage);
      });
    },
  };
}

if (import.meta.main) Deno.serve(createMaskHandler(createProductionDependencies()));
