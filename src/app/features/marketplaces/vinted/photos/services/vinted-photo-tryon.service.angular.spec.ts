import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedPhotoTryonService } from './vinted-photo-tryon.service';

const invokeMock = vi.fn();
const uploadMock = vi.fn();
const removeMock = vi.fn();
const createSignedUrlMock = vi.fn();
const createSignedUrlsMock = vi.fn();
const fromMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  TestBed.configureTestingModule({
    providers: [
      VintedPhotoTryonService,
      {
        provide: SupabaseService,
        useValue: {
          client: {
            functions: { invoke: invokeMock },
            from: fromMock,
            storage: {
              from: () => ({
                upload: uploadMock,
                remove: removeMock,
                createSignedUrl: createSignedUrlMock,
                createSignedUrls: createSignedUrlsMock,
              }),
            },
          },
        },
      },
    ],
  });
});

afterEach(() => TestBed.resetTestingModule());

describe('VintedPhotoTryonService', () => {
  it('ruft generate-tryon mit Produktfoto und optionaler Vorlage auf und liefert das PNG zurück', async () => {
    const service = TestBed.inject(VintedPhotoTryonService);
    const expectedBase64 = btoa('png-bytes');
    invokeMock.mockResolvedValue({
      data: { imageBase64: expectedBase64, imageMimeType: 'image/png' },
      error: null,
    });

    const result = await service.generateTryon({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      productBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      templateBlob: new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' }),
      garmentSlot: 'scarf',
      framing: 'upper_body',
      style: 'female',
      setting: 'minimal_outdoor',
      customPrompt: 'Schal locker über dem Regenmantel',
    });

    expect(result.type).toBe('image/png');
    expect(await result.text()).toBe('png-bytes');
    expect(invokeMock).toHaveBeenCalledWith(
      'vinted-photo-background-mask',
      expect.objectContaining({
        body: expect.objectContaining({
          action: 'generate-tryon',
          garmentSlot: 'scarf',
          customPrompt: 'Schal locker über dem Regenmantel',
          templateImageDataUrl: expect.stringMatching(/^data:image\/png;base64,/),
        }),
      }),
    );
  });

  it('übersetzt credit_limit in eine klare deutsche Fehlermeldung', async () => {
    const service = TestBed.inject(VintedPhotoTryonService);
    invokeMock.mockResolvedValue({
      data: { error: 'credit_limit' },
      error: new Error('HTTP 429'),
    });

    await expect(
      service.generateTryon({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        productBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        garmentSlot: 'jacket',
        framing: 'upper_body',
        style: 'headless',
        setting: 'daylight_studio',
      }),
    ).rejects.toThrow('Dein monatliches KI-Kontingent ist ausgeschöpft.');
  });

  it('speichert eine neue Tragebild-Vorlage und räumt bei DB-Fehler den Storage-Upload auf', async () => {
    const service = TestBed.inject(VintedPhotoTryonService);
    uploadMock.mockResolvedValue({ error: null });
    removeMock.mockResolvedValue({ error: null });
    fromMock.mockReturnValue({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: null, error: new Error('db fail') }),
        }),
      }),
    });

    await expect(
      service.saveTemplate(
        '11111111-1111-4111-8111-111111111111',
        new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        {
          name: 'Regenmantel draußen',
          garmentSlot: 'scarf',
          framing: 'upper_body',
          style: 'female',
          setting: 'minimal_outdoor',
        },
      ),
    ).rejects.toThrow('Die Tragebild-Vorlage konnte nicht gespeichert werden.');

    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(removeMock).toHaveBeenCalledTimes(1);
  });
});
