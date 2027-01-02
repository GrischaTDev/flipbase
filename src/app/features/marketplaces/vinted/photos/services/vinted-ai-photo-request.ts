import type { SupabaseService } from '../../../../../core/services/supabase.service';

export class MissingPhotoBackgroundError extends Error {}

interface AiPhotoResponse {
  readonly skipped?: 'no_background';
  readonly imageBase64: string;
  readonly imageMimeType: 'image/png';
}

/** Vom Bilddienst gemeldeter Grund, etwa `credit_limit`. Leer, wenn der Dienst nicht antwortet. */
export class AiPhotoRequestError extends Error {
  constructor(readonly code: string) {
    super('Die Bild-KI konnte das Foto nicht bearbeiten.');
  }
}

/** Ruft den Bilddienst auf und liefert das erzeugte PNG. */
export async function requestAiPhoto(
  client: SupabaseService['client'],
  body: {
    readonly action: string;
    readonly workspaceId: string;
    readonly [field: string]: unknown;
  },
  signal?: AbortSignal,
): Promise<Blob> {
  signal?.throwIfAborted();
  const { data, error } = await client.functions.invoke<AiPhotoResponse>(
    'vinted-photo-background-mask',
    { body, timeout: 135_000, signal },
  );
  signal?.throwIfAborted();
  if (error) {
    const details: unknown =
      error.context instanceof Response
        ? await error.context
            .clone()
            .json()
            .catch(() => null)
        : null;
    const code =
      details && typeof details === 'object' && 'error' in details ? details.error : null;
    throw new AiPhotoRequestError(typeof code === 'string' ? code : '');
  }
  if (body.action === 'extract-foreground' && data?.skipped === 'no_background')
    throw new MissingPhotoBackgroundError();
  if (data?.imageMimeType !== 'image/png' || !data.imageBase64)
    throw new Error('OpenAI hat keine gültige Bildvorschau geliefert.');
  return new Blob([Uint8Array.from(atob(data.imageBase64), (char) => char.charCodeAt(0))], {
    type: data.imageMimeType,
  });
}
