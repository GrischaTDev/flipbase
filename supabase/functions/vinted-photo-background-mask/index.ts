import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import {
  ListingCreditError,
  listingAiPrices,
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
  MissingBackgroundError,
  OPENAI_BACKGROUND_MODEL,
  OpenAiBackgroundError,
  parseAutomaticEditInput,
  parseBackgroundEditInput,
  UncertainForegroundError,
} from './background-edit.ts';
import { generateTryonImage, parseTryonEditInput, type TryonEditInput } from './tryon-edit.ts';
import { pngSize } from './image-edit-request.ts';
import { encodeBase64 } from './provider.ts';
import {
  generateStudioLight,
  parseStudioLightInput,
  type StudioLightInput,
} from './studio-light-edit.ts';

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
  openAiKey(): string;
  /** Betreiberfassungen der Bild-Prompts; fehlt die Abfrage, gelten die Standardtexte. */
  loadPrompts?(): Promise<AiSystemPromptTexts>;
  reserve(
    userId: string,
    workspaceId: string,
    hash: string,
    provider: 'openai',
    model: string,
  ): Promise<MaskReservation>;
  save(id: string, values: Record<string, unknown>): Promise<void>;
  uploadMask(storagePath: string, bytes: Uint8Array): Promise<void>;
  downloadStoredMask(storagePath: string): Promise<Uint8Array>;
  reservePhoto(charge: PhotoCharge, scene: boolean, cached: boolean): Promise<string>;
  editBackground(
    apiKey: string,
    input: BackgroundEditInput,
    charge: { id: string; userId: string; workspaceId: string; runId?: string; prepaid: boolean },
  ): Promise<Uint8Array>;
  generateTryon?(
    apiKey: string,
    input: TryonEditInput,
    charge: { id: string; userId: string; workspaceId: string; runId?: string },
  ): Promise<Uint8Array>;
  generateStudioLight?(
    apiKey: string,
    input: StudioLightInput,
    charge: { id: string; userId: string; workspaceId: string; runId?: string },
  ): Promise<Uint8Array>;
}

/** Fehlercode und Status eines gescheiterten Bildaufrufs für die App. */
function imageProviderFailure(error: unknown): { errorCode: string; status: number } {
  if (error instanceof ListingCreditError)
    return { errorCode: error.code, status: error.code === 'credit_limit' ? 429 : 503 };
  if (error instanceof UncertainForegroundError)
    return { errorCode: 'foreground_uncertain', status: 422 };
  if (error instanceof OpenAiBackgroundError) {
    if ([401, 403, 404].includes(error.status))
      return { errorCode: 'provider_access_denied', status: 503 };
    if (error.status === 429) return { errorCode: 'provider_rate_limited', status: 429 };
    if ([400, 422].includes(error.status)) return { errorCode: 'provider_rejected', status: 502 };
  }
  return isProviderTimeout(error)
    ? { errorCode: 'provider_timeout', status: 504 }
    : { errorCode: 'provider_failed', status: 502 };
}

function isProviderTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashBackgroundEdit(input: BackgroundEditInput) {
  const [imageHash, maskHash, referenceHash] = await Promise.all([
    sha256Hex(input.image),
    input.mask ? sha256Hex(input.mask) : null,
    input.backgroundReference ? sha256Hex(input.backgroundReference) : null,
  ]);
  // Bestehende Freisteller und Einzelbilder bleiben unter ihrem bisherigen Schlüssel erreichbar.
  const cacheKey = [imageHash, maskHash, backgroundEditParameters(input)];
  if (referenceHash) cacheKey.push(referenceHash);
  return {
    imageHash,
    inputHash: await sha256Hex(new TextEncoder().encode(JSON.stringify(cacheKey))),
  };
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
        action !== 'generate-tryon' &&
        action !== 'studio-light')
    ) {
      return respond({ error: 'invalid_input' }, 400);
    }

    try {
      if (!(await deps.authorize(token, workspaceId))) return respond({ error: 'forbidden' }, 403);
    } catch {
      return respond({ error: 'authorization_unavailable' }, 503);
    }

    // Alte App-Versionen senden für „Untergrund glätten“ keinen action-Wert.
    if (action === undefined) return respond({ error: 'background_calm_retired' }, 410);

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
    if (action === 'generate-tryon' || action === 'studio-light') {
      const requestId = body?.['requestId'];
      if (requestId !== undefined && (typeof requestId !== 'string' || !UUID.test(requestId)))
        return respond({ error: 'invalid_input' }, 400);
      const charge = { id: requestId ?? crypto.randomUUID(), runId, userId, workspaceId };
      const openAiKey = deps.openAiKey();
      let size: string;
      let generate: (prompts?: AiSystemPromptTexts) => Promise<Uint8Array> | undefined;
      try {
        if (action === 'studio-light') {
          const input = parseStudioLightInput(body!);
          size = input.size;
          generate = (prompts) =>
            deps.generateStudioLight?.(openAiKey, { ...input, prompts }, charge);
        } else {
          const input = parseTryonEditInput(body!);
          size = input.size;
          generate = (prompts) => deps.generateTryon?.(openAiKey, { ...input, prompts }, charge);
        }
      } catch {
        return respond({ error: 'invalid_image' }, 400);
      }
      if (!openAiKey) return respond({ error: 'not_configured' }, 503);
      const prompts = await deps.loadPrompts?.();
      try {
        const generation = generate(prompts);
        if (!generation) return respond({ error: 'not_configured' }, 503);
        const bytes = await generation;
        if (pngSize(bytes) !== size) throw new Error('Ungueltiges Ergebnis-PNG.');
        return respond({
          imageBase64: encodeBase64(bytes),
          imageMimeType: 'image/png',
          cached: false,
        });
      } catch (error) {
        const { errorCode, status } = imageProviderFailure(error);
        return respond({ error: errorCode }, status);
      }
    }
    const photoRequestId = body?.['photoRequestId'];
    if (
      photoRequestId !== undefined &&
      (!runId ||
        typeof photoRequestId !== 'string' ||
        !UUID.test(photoRequestId) ||
        (action !== 'extract-foreground' && action !== 'generate-background'))
    )
      return respond({ error: 'invalid_input' }, 400);
    let photo: PhotoCharge | undefined;
    let inputHash: string;
    let backgroundEdit: BackgroundEditInput;
    try {
      backgroundEdit =
        action === 'replace-background'
          ? parseBackgroundEditInput(
              imageDataUrl,
              body?.['editMaskDataUrl'],
              body?.['backgroundPrompt'],
            )
          : parseAutomaticEditInput(
              action,
              imageDataUrl,
              body?.['size'],
              body?.['backgroundPrompt'],
              backgroundReferenceDataUrl,
            );
      if (deps.loadPrompts)
        backgroundEdit = { ...backgroundEdit, prompts: await deps.loadPrompts() };
      const hash = await hashBackgroundEdit(backgroundEdit);
      inputHash = hash.inputHash;
      if (photoRequestId && runId) {
        // Beide Schritte gehören zu genau einem Foto desselben Auftrags.
        const digest = await sha256Hex(
          new TextEncoder().encode(
            JSON.stringify([
              photoRequestId,
              userId,
              workspaceId,
              runId,
              hash.imageHash,
              backgroundEdit.size,
            ]),
          ),
        );
        photo = { id: digest.slice(0, 32), sceneId: photoRequestId, userId, workspaceId, runId };
      }
      if (retryId) inputHash = await sha256Hex(new TextEncoder().encode(inputHash + retryId));
    } catch {
      return respond({ error: 'invalid_image' }, 400);
    }

    const openAiKey = deps.openAiKey();
    if (!openAiKey) return respond({ error: 'not_configured' }, 503);

    const validOutput = (bytes: Uint8Array) => isBackgroundEditResult(bytes, backgroundEdit);
    const result = (bytes: Uint8Array, cached: boolean) => ({
      imageBase64: encodeBase64(bytes),
      imageMimeType: 'image/png',
      cached,
    });

    let reservation: MaskReservation;
    try {
      reservation = await deps.reserve(
        userId,
        workspaceId,
        inputHash,
        'openai',
        OPENAI_BACKGROUND_MODEL,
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
        if (validOutput(storedBytes)) {
          if (photo) await deps.reservePhoto(photo, action === 'generate-background', true);
          return respond(result(storedBytes, true));
        }
      } catch (error) {
        if (error instanceof ListingCreditError) {
          const { errorCode, status } = imageProviderFailure(error);
          return respond({ error: errorCode }, status);
        }
        return respond({ error: 'mask_storage_unavailable' }, 503);
      }
      return respond({ error: 'mask_storage_unavailable' }, 503);
    }

    let resultBytes: Uint8Array;
    try {
      resultBytes = await deps.editBackground(openAiKey, backgroundEdit, {
        id: photo
          ? await deps.reservePhoto(photo, action === 'generate-background', false)
          : reservation.id,
        prepaid: !!photo,
        runId,
        userId,
        workspaceId,
      });
      if (!validOutput(resultBytes)) throw new Error('Ungueltiges Ergebnis-PNG.');
    } catch (error) {
      const missingBackground = error instanceof MissingBackgroundError;
      const { errorCode, status } = imageProviderFailure(error);
      await deps
        .save(reservation.id, {
          status: isProviderTimeout(error) ? 'unknown' : 'failed',
          error_code: missingBackground ? 'no_background' : errorCode,
          finished_at: new Date().toISOString(),
        })
        .catch(() => undefined);
      // Ohne nutzbare Maske bleibt der Cache leer, die Serie darf fortfahren.
      if (missingBackground) return respond({ skipped: 'no_background' });
      return respond({ error: errorCode }, status);
    }

    try {
      await deps.uploadMask(reservation.storagePath, resultBytes);
      await deps.save(reservation.id, {
        status: 'completed',
        byte_size: resultBytes.byteLength,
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

    return respond(result(resultBytes, false));
  };
}

interface PhotoCharge {
  id: string;
  sceneId: string;
  userId: string;
  workspaceId: string;
  runId: string;
}

export async function reserveBackgroundPhoto(
  admin: Parameters<typeof reserveListingCredits>[0],
  photo: PhotoCharge,
  scene: boolean,
  cached: boolean,
): Promise<string> {
  const { id, sceneId, userId, workspaceId, runId } = photo;
  if (!scene) {
    // Der Fotopreis wird auch bei Nahaufnahmen vollständig mit der Erkennung gebucht.
    await reserveListingCredits(
      admin,
      id,
      userId,
      workspaceId,
      'replace-background',
      OPENAI_BACKGROUND_MODEL,
      runId,
    );
    if (cached) {
      const { error } = await admin
        .from('listing_ai_usage')
        .update({ estimated_cost_usd: 0 })
        .eq('id', id);
      if (error) throw new ListingCreditError('accounting_unavailable');
    }
    return id;
  }

  const { data: paid, error } = await admin
    .from('listing_ai_usage')
    .select('user_id')
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .eq('actor_id', userId)
    .eq('run_id', runId)
    .eq('operation', 'replace-background')
    .eq('credits', listingAiPrices['replace-background'])
    .single();
  if (error || !paid) throw new ListingCreditError('accounting_unavailable');

  // Der Primärschlüssel lässt pro bezahltem Foto genau eine Szene zu, auch bei parallelen Anfragen.
  const { error: insertError } = await admin.from('listing_ai_usage').insert({
    id: sceneId,
    run_id: runId,
    user_id: paid.user_id,
    actor_id: userId,
    workspace_id: workspaceId,
    operation: 'generate-background',
    model: OPENAI_BACKGROUND_MODEL,
    credits: 0,
    estimated_cost_usd: cached ? 0 : null,
  });
  if (insertError)
    throw new ListingCreditError(
      insertError.code === '23505' ? 'already_requested' : 'accounting_unavailable',
    );
  return sceneId;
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
    openAiKey: () => Deno.env.get('OPENAI_API_KEY')?.trim() ?? '',
    loadPrompts: () => loadAiSystemPrompts(admin),
    async authenticate(token) {
      const { data, error } = await user(token).auth.getUser();
      return error ? null : (data.user?.id ?? null);
    },
    async authorize(token, workspaceId) {
      const { data, error } = await user(token).rpc('team_can_sell', {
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
    reservePhoto: (photo, scene, cached) => reserveBackgroundPhoto(admin, photo, scene, cached),
    async editBackground(key, input, charge) {
      // Ältere Clients und manuell markierte Fotos senden keinen gekoppelten Fotoauftrag.
      if (!charge.prepaid)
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
    async generateStudioLight(key, input, charge) {
      await reserveListingCredits(
        admin,
        charge.id,
        charge.userId,
        charge.workspaceId,
        'studio-light',
        OPENAI_BACKGROUND_MODEL,
        charge.runId,
      );
      return generateStudioLight(key, input, fetch, async (response, usage) => {
        await recordListingUsage(admin, charge.id, true, response, usage);
      });
    },
  };
}

if (import.meta.main) Deno.serve(createMaskHandler(createProductionDependencies()));
