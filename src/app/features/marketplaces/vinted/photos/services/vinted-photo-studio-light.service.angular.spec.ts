import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import * as photoSource from './vinted-ai-photo-source';
import {
  StudioLightUnavailableError,
  VintedPhotoStudioLightService,
} from './vinted-photo-studio-light.service';

vi.mock('./vinted-ai-photo-source', async (load) => ({
  ...(await load<typeof photoSource>()),
  prepareAiPhoto: vi.fn(async () => ({
    request: { imageDataUrl: 'data:image/jpeg;base64,Zm90bw==', size: '1024x1536' },
  })),
  prepareReferencePhoto: vi.fn(async () => 'data:image/jpeg;base64,cmVm'),
}));

const invoke = vi.fn();
const photo = new Blob(['foto'], { type: 'image/jpeg' });
const failure = (error: string) => ({
  data: null,
  error: { context: new Response(JSON.stringify({ error }), { status: 400 }) },
});

beforeEach(() => {
  invoke.mockReset();
  TestBed.configureTestingModule({
    providers: [{ provide: SupabaseService, useValue: { client: { functions: { invoke } } } }],
  });
});
afterEach(() => TestBed.resetTestingModule());

const relight = (options = {}) =>
  TestBed.inject(VintedPhotoStudioLightService).relight(
    'workspace-a',
    photo,
    new AbortController().signal,
    options,
  );

describe('VintedPhotoStudioLightService', () => {
  it('sendet das Referenzfoto nur, wenn eines gewählt ist', async () => {
    invoke.mockResolvedValue(failure('provider_rejected'));
    await expect(relight()).rejects.toThrow();
    await expect(relight({ reference: photo, runId: 'lauf' })).rejects.toThrow();
    const bodies = invoke.mock.calls.map(([, { body }]) => body);
    expect(bodies[0]).toMatchObject({ action: 'studio-light', workspaceId: 'workspace-a' });
    expect(bodies[0]).not.toHaveProperty('lightReferenceDataUrl');
    expect(bodies[0]).not.toHaveProperty('runId');
    expect(bodies[1]).toMatchObject({
      lightReferenceDataUrl: 'data:image/jpeg;base64,cmVm',
      runId: 'lauf',
    });
    expect(bodies[0].requestId).not.toBe(bodies[1].requestId);
  });

  it('trennt Fehler eines Fotos von Gründen, die den ganzen Lauf beenden', async () => {
    for (const [code, stops] of [
      ['invalid_image', false],
      ['provider_timeout', false],
      ['credit_limit', true],
      ['forbidden', true],
      ['unbekannt', true],
    ] as const) {
      invoke.mockResolvedValueOnce(failure(code));
      const error = await relight().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(Error);
      expect(error instanceof StudioLightUnavailableError, code).toBe(stops);
    }
  });
});
