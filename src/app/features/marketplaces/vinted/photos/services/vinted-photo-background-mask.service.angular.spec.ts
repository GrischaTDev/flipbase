import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedPhotoBackgroundMaskService } from './vinted-photo-background-mask.service';

describe('VintedPhotoBackgroundMaskService', () => {
  const workspaceId = '11111111-1111-4111-8111-111111111111';
  const maskId = '22222222-2222-4222-8222-222222222222';
  let download: ReturnType<typeof vi.fn>;
  let service: VintedPhotoBackgroundMaskService;

  beforeEach(() => {
    download = vi.fn().mockResolvedValue({
      data: new Blob(['stored-png'], { type: 'image/png' }),
      error: null,
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: {
              storage: { from: () => ({ download }) },
            },
          },
        },
      ],
    });
    service = TestBed.inject(VintedPhotoBackgroundMaskService);
  });

  afterEach(() => TestBed.resetTestingModule());

  it('lädt eine bestehende Glättungsmaske parallel nur einmal und verwendet sie wieder', async () => {
    const stored = { base64: btoa('stored-png'), mimeType: 'image/png' };
    await expect(
      Promise.all([
        service.loadStoredMask(workspaceId, maskId),
        service.loadStoredMask(workspaceId, maskId),
      ]),
    ).resolves.toEqual([stored, stored]);
    expect(service.cachedMask(maskId)).toEqual(stored);
    expect(download).toHaveBeenCalledExactlyOnceWith(`${workspaceId}/${maskId}.png`);
  });
});
