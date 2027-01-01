import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { emptyVintedListingPhotoAdjustment } from '../../../photos/models/vinted-listing-photo-options';
import { FULL_PHOTO_CROP } from '../../../photos/models/vinted-photo-series-look';
import { VintedListingImageService } from '../../../photos/services/vinted-listing-image.service';
import { VintedListingPhotoSourceService } from '../../../photos/services/vinted-listing-photo-source.service';
import { VintedListingEditPhotos } from './vinted-listing-edit-photos';

const original = new Blob(['original'], { type: 'image/jpeg' });
const downloadOriginal = vi.fn();
const entry = {
  id: 'entry',
  workspaceId: 'workspace-a',
  connectionId: 'connection',
  localImageIds: ['1', '2'],
  localImagePaths: { '1': 'workspace-a/5/a.jpg', '2': 'workspace-a/5/b.jpg' },
  imageUrls: ['https://private.example.test/1', 'https://private.example.test/2'],
} as unknown as MarketplaceEntry;
const ai = (name: string) => new File([name], name + '.png', { type: 'image/png' });

beforeEach(() => {
  downloadOriginal.mockReset().mockResolvedValue(original);
  TestBed.configureTestingModule({
    providers: [
      { provide: VintedListingImageService, useValue: { downloadOriginal } },
      { provide: VintedListingPhotoSourceService, useValue: { read: vi.fn() } },
    ],
  });
});
afterEach(() => TestBed.resetTestingModule());

function create(base: readonly string[] | null = ['fb:1', 'fb:2'], canArrange = true) {
  return TestBed.runInInjectionContext(
    () =>
      new VintedListingEditPhotos({
        entry: signal(entry),
        scope: signal({ workspaceId: 'workspace-a', connectionId: 'connection', entryId: 'entry' }),
        base: signal(base),
        canArrange: signal(canArrange),
      }),
  );
}

describe('KI-Bilder in der Bearbeitung eines Inserats', () => {
  it('nimmt ein Tragebild als zusätzliches Foto auf und lässt es verschieben und entfernen', () => {
    const photos = create();
    const file = ai('tragebild');
    expect(photos.addAiPhoto(file)).toBe(true);
    const added = photos.keys()[2]!;
    expect(added).toMatch(/^added:/);
    expect(photos.changes()).toMatchObject({
      base: ['fb:1', 'fb:2'],
      desired: ['fb:1', 'fb:2', added],
      aiKeys: [added],
      cropped: { [added]: { file, crop: FULL_PHOTO_CROP } },
    });
    const [first, second, third] = photos.drafts();
    photos.arrange([third!, first!, second!]);
    expect(photos.keys()).toEqual([added, 'fb:1', 'fb:2']);
    expect(photos.replacedKeys()).toEqual([]);
    photos.arrange([first!, second!]);
    expect(photos.changed()).toBe(false);
  });

  it('nimmt höchstens zwanzig Fotos auf und ändert außerhalb der Bearbeitung nichts', () => {
    const photos = create(Array.from({ length: 19 }, (_, index) => 'fb:' + (index + 1)));
    expect(photos.addAiPhoto(ai('a'))).toBe(true);
    expect(photos.addAiPhoto(ai('b'))).toBe(false);
    expect(create(null).addAiPhoto(ai('a'))).toBe(false);
    expect(create(['fb:1'], false).addAiPhoto(ai('a'))).toBe(false);
  });

  it('ersetzt ein Foto durch Studiolicht und stellt es samt früherem Ausschnitt wieder her', async () => {
    const photos = create();
    const crop = { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 as const };
    const [first, second] = photos.drafts();
    photos.arrange([{ ...first!, crop }, second!]);
    photos.changeLook({
      resize: null,
      photoAdjustments: { 'fb:1': { ...emptyVintedListingPhotoAdjustment(), warmth: 9 } },
    });
    const light = ai('licht');
    photos.replaceWithAiPhotos([{ key: 'fb:1', file: light }], 'light');
    expect(photos.replacedKeys()).toEqual(['fb:1']);
    expect(photos.changes()?.cropped['fb:1']).toMatchObject({ file: light, crop: FULL_PHOTO_CROP });
    // Das neue Licht ersetzt die frühere Farbkorrektur dieses Fotos.
    expect(photos.look.current().photoAdjustments?.['fb:1']).toBeUndefined();
    expect(await photos.readCurrent({ key: 'fb:1' })).toBe(light);
    photos.restoreReplaced('fb:1');
    expect(photos.replacedKeys()).toEqual([]);
    expect(photos.changes()?.cropped['fb:1']?.crop).toEqual(crop);
  });

  it('beginnt einen weiteren Hintergrund wieder beim Foto vor dem ersten', async () => {
    const photos = create();
    photos.replaceWithAiPhotos([{ key: 'fb:1', file: ai('strand') }], 'background');
    photos.replaceWithAiPhotos([{ key: 'fb:1', file: ai('licht') }], 'light');
    const before = await photos.readBeforeBackground({ key: 'fb:1' });
    expect(await before.text()).toBe('original');
    expect(downloadOriginal).toHaveBeenCalledExactlyOnceWith('workspace-a/5/a.jpg');
  });

  it('merkt für einen Fehlerfall nur wiederherstellbare Änderungen', () => {
    const photos = create();
    photos.addAiPhoto(ai('tragebild'));
    const [first, second, added] = photos.drafts();
    photos.arrange([second!, added!, first!]);
    photos.replaceWithAiPhotos([{ key: 'fb:1', file: ai('licht') }], 'light');
    expect(photos.restorableEdit()).toEqual({
      base: ['fb:1', 'fb:2'],
      arranged: ['fb:2', 'fb:1'],
      crops: {},
    });
    photos.reset();
    expect(photos.changed()).toBe(false);
    expect(photos.keys()).toEqual(['fb:1', 'fb:2']);
  });
});
