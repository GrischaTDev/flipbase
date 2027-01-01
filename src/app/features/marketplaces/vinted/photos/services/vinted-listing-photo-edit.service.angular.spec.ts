import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import type { ProductImageDraft } from '../../../../../core/models/product-media.models';
import { emptyVintedListingPhotoAdjustment } from '../models/vinted-listing-photo-options';
import { FULL_PHOTO_CROP, NEUTRAL_PHOTO_LOOK } from '../models/vinted-photo-series-look';
import { VintedListingImageService } from './vinted-listing-image.service';
import {
  VintedListingPhotoEditService,
  type VintedListingPhotoChanges,
} from './vinted-listing-photo-edit.service';

const warm = { ...emptyVintedListingPhotoAdjustment(), warmth: 12 };
const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
const original = new Blob(['original'], { type: 'image/jpeg' });
const rendered = new File(['fertig'], 'foto.jpg', { type: 'image/jpeg' });
const cropped = new File(['ausschnitt'], 'crop.jpg', { type: 'image/jpeg' });
const images = {
  downloadOriginal: vi.fn(),
  renderLook: vi.fn(),
  renderSavedCrop: vi.fn(),
  stageEditImages: vi.fn(),
  uploadEditAsset: vi.fn(),
};
const entry = {
  id: 'entry',
  workspaceId: 'workspace-a',
  connectionId: 'connection',
  localImagePaths: { '1': 'workspace-a/5/a.jpg', '2': 'workspace-a/5/b.jpg' },
  localImageCrops: { '2': crop },
  localPhotoOptions: {
    resize: null,
    crops: {},
    backgroundCalm: { '2': { maskId: 'mask', strength: 40 } },
  },
} as unknown as MarketplaceEntry;
const changes = (extra: Partial<VintedListingPhotoChanges> = {}): VintedListingPhotoChanges => ({
  entry,
  base: ['fb:1', 'fb:2'],
  desired: ['fb:1', 'fb:2'],
  cropped: {},
  aiKeys: [],
  savedLook: NEUTRAL_PHOTO_LOOK,
  look: NEUTRAL_PHOTO_LOOK,
  ...extra,
});
const draft = (key: string, file: File | null = cropped) =>
  ({ key, crop, file, previewUrl: 'blob:crop' }) as unknown as ProductImageDraft;

describe('Fotoänderungen eines bestehenden Inserats', () => {
  let service: VintedListingPhotoEditService;
  beforeEach(() => {
    vi.resetAllMocks();
    images.downloadOriginal.mockResolvedValue(original);
    images.renderLook.mockResolvedValue(rendered);
    images.stageEditImages.mockResolvedValue({ 'fb:2': 'fb:22' });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: VintedListingImageService, useValue: images }],
    });
    service = TestBed.inject(VintedListingPhotoEditService);
  });

  it('lädt ohne sichtbare Änderung nichts hoch', async () => {
    expect(await service.prepare(changes())).toBeNull();
    expect(await service.prepare(changes({ desired: ['fb:2', 'fb:1'] }))).toEqual({
      base: ['fb:1', 'fb:2'],
      desired: ['fb:2', 'fb:1'],
    });
    expect(images.stageEditImages).not.toHaveBeenCalled();
  });

  it('rendert bei reiner Optik nur betroffene Fotos aus dem Original', async () => {
    const look = { resize: null, photoAdjustments: { 'fb:2': warm } };
    expect(await service.prepare(changes({ look }))).toEqual({
      base: ['fb:1', 'fb:2'],
      desired: ['fb:1', 'fb:2'],
      replacements: { 'fb:2': 'fb:22' },
    });
    expect(images.downloadOriginal).toHaveBeenCalledExactlyOnceWith('workspace-a/5/b.jpg');
    expect(images.renderLook).toHaveBeenCalledExactlyOnceWith(
      original,
      { resize: null, adjustments: warm },
      crop,
      'workspace-a',
      { maskId: 'mask', strength: 40 },
    );
    expect(images.stageEditImages).toHaveBeenCalledExactlyOnceWith(
      { workspaceId: 'workspace-a', connectionId: 'connection', entryId: 'entry' },
      { 'fb:2': { file: rendered, look: { resize: null, photoAdjustments: { '2': warm } } } },
    );
  });

  it('bewahrt einen neuen Ausschnitt ohne Farben als Original neben der fertigen Ausgabe', async () => {
    const look = { resize: null, adjustments: warm };
    await service.prepare(
      changes({ desired: ['fb:2'], cropped: { 'fb:2': draft('fb:2') }, look, savedLook: look }),
    );
    expect(images.stageEditImages.mock.calls[0]![1]).toEqual({
      'fb:2': { file: rendered, look, original: { file: cropped, crop } },
    });
    expect(images.renderLook).toHaveBeenCalledExactlyOnceWith(cropped, look, null, 'workspace-a');
    expect(images.downloadOriginal).not.toHaveBeenCalled();
  });

  it('übergibt einen Ausschnitt ohne jede Optik unverändert', async () => {
    await service.prepare(changes({ cropped: { 'fb:2': draft('fb:2') } }));
    expect(images.stageEditImages.mock.calls[0]![1]).toEqual({ 'fb:2': { file: cropped, crop } });
    expect(images.renderLook).not.toHaveBeenCalled();
  });

  it('lädt ein zusätzliches KI-Bild als JPEG hoch und ordnet es mit seiner neuen Kennung ein', async () => {
    const png = new File(['ki'], 'tragebild.png', { type: 'image/png' });
    images.stageEditImages.mockResolvedValue({ 'added:neu': 'fb:22' });
    const photo = { ...draft('added:neu', png), crop: FULL_PHOTO_CROP };
    const added = {
      desired: ['fb:2', 'added:neu', 'fb:1'],
      cropped: { 'added:neu': photo },
      aiKeys: ['added:neu'],
    };
    expect(await service.prepare(changes(added))).toEqual({
      base: ['fb:1', 'fb:2'],
      desired: ['fb:2', 'fb:22', 'fb:1'],
    });
    expect(images.renderLook).toHaveBeenCalledExactlyOnceWith(
      png,
      NEUTRAL_PHOTO_LOOK,
      null,
      'workspace-a',
    );
    expect(images.stageEditImages.mock.calls[0]![1]).toEqual({
      'added:neu': { file: rendered, crop: FULL_PHOTO_CROP },
    });
    // Eigene Farbwerte reisen mit, obwohl das Foto noch keine Bildkennung hat.
    await service.prepare(
      changes({ ...added, look: { resize: null, photoAdjustments: { 'added:neu': warm } } }),
    );
    expect(images.stageEditImages.mock.calls[1]![1]).toEqual({
      'added:neu': {
        file: rendered,
        look: NEUTRAL_PHOTO_LOOK,
        original: { file: rendered, crop: FULL_PHOTO_CROP },
        ownAdjustment: warm,
      },
    });
  });

  it('lädt KI-Bilder eines importierten Inserats samt Optik als fertige Dateien hoch', async () => {
    const url = 'https://images1.vinted.net/a.webp';
    const other = 'https://images1.vinted.net/b.webp';
    images.uploadEditAsset.mockResolvedValueOnce('asset-1').mockResolvedValueOnce('asset-2');
    const look = { resize: null, adjustments: warm };
    const result = await service.prepare(
      changes({
        base: [url, other],
        desired: [url, 'added:neu', other],
        cropped: { [url]: draft(url), 'added:neu': draft('added:neu') },
        aiKeys: [url, 'added:neu'],
        look,
      }),
    );
    expect(result).toEqual({
      base: [url, other],
      desired: [url, 'added:neu', other],
      crops: { [other]: { ...FULL_PHOTO_CROP, look } },
      assets: { [url]: 'asset-1', 'added:neu': 'asset-2' },
    });
    expect(images.renderLook).toHaveBeenCalledWith(cropped, look, null, 'workspace-a');
    expect(images.uploadEditAsset).toHaveBeenCalledWith('workspace-a', rendered);
    expect(images.stageEditImages).not.toHaveBeenCalled();
  });

  it('lässt fertige KI-Hintergründe bei einer Farbänderung aus', async () => {
    const replaced = {
      ...entry,
      localPhotoOptions: { resize: null, crops: {}, backgroundReplacements: { '2': 'asset' } },
    } as unknown as MarketplaceEntry;
    await service.prepare(changes({ entry: replaced, look: { resize: null, adjustments: warm } }));
    expect(Object.keys(images.stageEditImages.mock.calls[0]![1])).toEqual(['fb:1']);
  });

  it('beschreibt importierte Vinted-Fotos nur mit Ausschnitt und Optik', async () => {
    const [a, b] = ['https://images1.vinted.net/a.webp', 'https://images1.vinted.net/b.webp'];
    const result = await service.prepare(
      changes({
        base: [a!, b!],
        desired: [b!, a!],
        cropped: { [a!]: draft(a!, null) },
        look: { resize: null, photoAdjustments: { [b!]: warm } },
      }),
    );
    expect(result).toEqual({
      base: [a, b],
      desired: [b, a],
      crops: {
        [a!]: crop,
        [b!]: {
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          rotation: 0,
          look: { resize: null, adjustments: warm },
        },
      },
    });
    expect(images.stageEditImages).not.toHaveBeenCalled();
  });
});
