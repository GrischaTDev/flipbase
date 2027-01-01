import { parseMarketplacePage } from '../../../shared/models/marketplace-response';
import {
  VintedListingOriginalPhotoService,
  withVintedCoverUrls,
} from './vinted-listing-original-photo.service';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoredImagePreviewService } from '../../../../../core/services/stored-image-preview.service';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedListingImageService } from './vinted-listing-image.service';
import { VintedPhotoBackgroundMaskService } from './vinted-photo-background-mask.service';
import * as photoRenderer from '../../../../../../../supabase/functions/_shared/vinted-listing-photo-renderer.mjs';
import { emptyVintedListingContent } from '../../listings/models/vinted-listing-content';
import { emptyVintedListingPhotoAdjustment } from '../models/vinted-listing-photo-options';
import type { VintedListingDraft } from '../../listings/models/vinted-listing-draft';
const draft: VintedListingDraft = {
  id: '5',
  workspaceId: 'workspace-a',
  connectionId: null,
  revision: 1,
  content: emptyVintedListingContent(),
  images: [],
  inventoryItemId: null,
  createdAt: '2026-10-09T12:00:00Z',
  updatedAt: '2026-10-09T12:00:00Z',
};
beforeEach(() =>
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ width: 20, height: 20, close: vi.fn() }),
  ),
);
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
describe('Private Vinted-Fotos', () => {
  const scope = { workspaceId: draft.workspaceId, connectionId: 'account-a', entryId: 'listing-1' };
  const file = new File(['image'], 'crop.jpg', { type: 'image/jpeg' });

  function editService() {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: { id: '8', storagePath: 'workspace-a/5/a.jpg' },
      error: null,
    });
    const upload = vi.fn().mockResolvedValue({ error: null });
    const remove = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn(() => ({ upload, remove }));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: { storedUserId: () => null, client: { rpc, storage: { from } } },
        },
      ],
    });
    return { service: TestBed.inject(VintedListingImageService), rpc, from, upload, remove };
  }

  it('ersetzt ein gespeichertes Entwurfsfoto mit genau einem Upload und der bisherigen Bild-ID', async () => {
    const f = editService();
    const image = {
      id: '7',
      storagePath: 'workspace-a/5/7.jpg',
      fileName: 'alt.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 8,
    };
    f.rpc.mockResolvedValueOnce({
      data: {
        ...draft,
        revision: 2,
        images: [
          {
            ...image,
            id: '8',
            storagePath: 'workspace-a/5/a.jpg',
            fileName: file.name,
            byteSize: file.size,
          },
        ],
      },
      error: null,
    });
    const saved = await f.service.upload({ ...draft, images: [image] }, file, '7', true);
    expect(saved.images.map(({ id }) => id)).toEqual(['8']);
    expect(f.upload).toHaveBeenCalledExactlyOnceWith('workspace-a/5/a.jpg', file, {
      contentType: file.type,
      upsert: false,
    });
    expect(f.rpc).toHaveBeenLastCalledWith('marketplace_commit_listing_image', {
      p_draft_id: '5',
      p_expected_revision: 1,
      p_image_id: '8',
      p_replace_image_id: '7',
      p_is_crop: true,
    });
    expect(f.remove).not.toHaveBeenCalled();
  });

  it('verarbeitet einen alten Zuschnitt und die dazugehörige Maske gemeinsam aus der Quelle', async () => {
    const f = editService();
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
    const mask = vi
      .spyOn(TestBed.inject(VintedPhotoBackgroundMaskService), 'loadStoredMask')
      .mockResolvedValue({ base64: 'bWFza2U=', mimeType: 'image/png' });
    const render = vi
      .spyOn(photoRenderer, 'renderVintedListingPhoto')
      .mockResolvedValue(btoa('Ausgabe'));
    try {
      const output = await f.service.renderDraftCrop(
        new File(['Quelle'], 'motiv.png', { type: 'image/png' }),
        crop,
        draft.workspaceId,
        { maskId: 'mask-id', strength: 60 },
      );
      expect(mask).toHaveBeenCalledWith(draft.workspaceId, 'mask-id');
      expect(render).toHaveBeenCalledExactlyOnceWith({
        base64: btoa('Quelle'),
        mimeType: 'image/png',
        resize: null,
        crop,
        maskBase64: 'bWFza2U=',
        maskMimeType: 'image/png',
        backgroundCalm: 60,
      });
      expect(output.name).toBe('motiv.jpg');
      expect(output.type).toBe('image/jpeg');
      expect(await output.text()).toBe('Ausgabe');
      expect(f.upload).not.toHaveBeenCalled();
    } finally {
      render.mockRestore();
    }
  });

  it('reserviert nur den vorbereiteten JPEG-Ausschnitt im Bereich dieses Inserats', async () => {
    const f = editService();
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 0 as const };
    const result = await f.service.stageEditImages(scope, { 'fb:7': { file, crop } });
    expect(result).toEqual({ 'fb:7': 'fb:8' });
    expect(f.rpc).toHaveBeenCalledTimes(1);
    expect(f.rpc).toHaveBeenCalledWith('marketplace_reserve_listing_edit_image', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_entry_id: scope.entryId,
      p_crop: crop,
      p_file_name: file.name,
      p_mime_type: file.type,
      p_byte_size: file.size,
    });
    expect(f.from).toHaveBeenCalledWith('marketplace-listing-media');
    expect(f.upload).toHaveBeenCalledWith('workspace-a/5/a.jpg', file, {
      contentType: file.type,
      upsert: false,
    });
    expect(f.remove).not.toHaveBeenCalled();
  });

  it('verknüpft die fertige Ausgabe mit dem zuvor hochgeladenen neuen Original', async () => {
    const f = editService();
    f.rpc.mockResolvedValueOnce({
      data: { id: '9', storagePath: 'workspace-a/5/b.jpg' },
      error: null,
    });
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 0 as const };
    const look = { resize: 1600 };
    const output = new File(['ausgabe'], 'foto.jpg', { type: 'image/jpeg' });
    expect(
      await f.service.stageEditImages(scope, {
        'fb:7': { file: output, look, original: { file, crop } },
      }),
    ).toEqual({ 'fb:7': 'fb:9' });
    expect(f.rpc.mock.calls[0]![1]).toMatchObject({ p_crop: crop, p_file_name: file.name });
    expect(f.rpc.mock.calls[0]![1]).not.toHaveProperty('p_look');
    expect(f.rpc.mock.calls[1]![1]).toMatchObject({ p_look: look, p_original_image_id: '8' });
    expect(f.rpc.mock.calls[1]![1]).not.toHaveProperty('p_crop');
  });

  it('merkt die eigene Farbe eines zusätzlichen Fotos unter seinem neuen Original', async () => {
    const f = editService();
    f.rpc.mockResolvedValueOnce({
      data: { id: '9', storagePath: 'workspace-a/5/b.jpg' },
      error: null,
    });
    const ownAdjustment = { ...emptyVintedListingPhotoAdjustment(), warmth: 8 };
    expect(
      await f.service.stageEditImages(scope, {
        'added:neu': {
          file,
          look: { resize: null },
          original: { file, crop: { x: 0, y: 0, width: 1, height: 1, rotation: 0 } },
          ownAdjustment,
        },
      }),
    ).toEqual({ 'added:neu': 'fb:9' });
    expect(f.rpc.mock.calls[1]![1]).toMatchObject({
      p_original_image_id: '8',
      p_look: { resize: null, photoAdjustments: { '8': ownAdjustment } },
    });
    await expect(
      f.service.stageEditImages(scope, { 'https://images1.vinted.net/a.webp': { file } }),
    ).rejects.toThrow();
  });

  it('lädt fertige Fotos importierter Inserate unter einer zufälligen Kennung hoch', async () => {
    const f = editService();
    const id = await f.service.uploadEditAsset(scope.workspaceId, file);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.from).toHaveBeenCalledWith('marketplace-listing-backgrounds');
    expect(f.upload).toHaveBeenCalledWith(`${scope.workspaceId}/${id}.jpg`, file, {
      contentType: 'image/jpeg',
      upsert: false,
    });
    await expect(
      f.service.uploadEditAsset(scope.workspaceId, new File(['x'], 'a.png', { type: 'image/png' })),
    ).rejects.toThrow('JPEG');
  });

  it('gibt bei Fehlern vor dem Absenden alle Reservierungen frei und löscht nur freigegebene Dateien', async () => {
    const f = editService();
    f.rpc
      .mockResolvedValueOnce({ data: { id: '9', storagePath: 'workspace-a/5/b.jpg' }, error: null })
      .mockResolvedValueOnce({ data: 'workspace-a/5/a.jpg', error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    f.upload
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: { message: 'failed' } });
    await expect(
      f.service.stageEditImages(scope, { 'fb:6': { file }, 'fb:7': { file } }),
    ).rejects.toThrow();
    for (const id of ['8', '9']) {
      expect(f.rpc).toHaveBeenCalledWith('marketplace_discard_listing_image', { p_image_id: id });
    }
    expect(f.remove).toHaveBeenCalledTimes(1);
    expect(f.remove).toHaveBeenCalledWith(['workspace-a/5/a.jpg']);
  });

  it('lehnt andere Formate und Ausschnitte über 15 MiB vor dem Reservieren ab', async () => {
    const f = editService();
    const largeFile = new File(['image'], 'large.jpg', { type: 'image/jpeg' });
    Object.defineProperty(largeFile, 'size', { value: 15 * 1024 * 1024 + 1 });
    for (const invalid of [largeFile, new File(['image'], 'a.png', { type: 'image/png' })]) {
      await expect(
        f.service.stageEditImages(scope, { 'fb:7': { file: invalid } }),
      ).rejects.toThrow();
    }
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.upload).not.toHaveBeenCalled();
  });

  it('zeigt je Entwurf nur das verkleinerte Hauptbild und lässt fehlende Bilder aus', () => {
    const f = editService();
    const image = {
      id: '7',
      storagePath: 'workspace-a/5/7.jpg',
      fileName: 'main.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 8,
    };
    const url = vi
      .spyOn(TestBed.inject(StoredImagePreviewService), 'url')
      .mockImplementation((_bucket, path) => (path === image.storagePath ? 'blob:klein' : null));
    const covers = f.service.coverPreviews([
      {
        ...draft,
        images: [image, { ...image, id: '8', storagePath: 'workspace-a/5/8.jpg' }],
      },
      { ...draft, id: '6', images: [{ ...image, id: '9', storagePath: 'workspace-a/6/9.jpg' }] },
      { ...draft, id: '10' },
    ]);
    expect([...covers]).toEqual([['5', 'blob:klein']]);
    expect(url.mock.calls).toEqual([
      ['marketplace-listing-media', 'workspace-a/5/7.jpg', 'card'],
      ['marketplace-listing-media', 'workspace-a/6/9.jpg', 'card'],
    ]);
  });
  it('liest beim Umbenennen nur das eigene gespeicherte Foto und erhält seine Bytes', async () => {
    const download = vi
      .fn()
      .mockResolvedValue({ data: new Blob(['original'], { type: 'image/jpeg' }), error: null });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            storedUserId: () => null,
            client: { storage: { from: () => ({ download }) } },
          },
        },
      ],
    });
    const current: VintedListingDraft = {
      ...draft,
      images: [
        {
          id: '7',
          storagePath: 'workspace-a/5/7.jpg',
          fileName: 'alt.jpg',
          mimeType: 'image/jpeg',
          byteSize: 8,
        },
      ],
    };
    const file = await TestBed.inject(VintedListingImageService).renamedFile(
      current,
      '7',
      'neu.jpg',
    );
    expect(file.name).toBe('neu.jpg');
    expect(file.size).toBe(8);
    expect(download).toHaveBeenCalledWith('workspace-a/5/7.jpg');
    await expect(
      TestBed.inject(VintedListingImageService).renamedFile(current, '8', 'fremd.jpg'),
    ).rejects.toThrow();
    expect(download).toHaveBeenCalledTimes(1);
  });
  it('rejects an unreadable image before reserving or uploading it', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('Invalid image')));
    const rpc = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { storedUserId: () => null, client: { rpc } } },
      ],
    });
    await expect(
      TestBed.inject(VintedListingImageService).upload(
        draft,
        new File(['broken'], 'a.jpg', { type: 'image/jpeg' }),
      ),
    ).rejects.toThrow('Das Foto kann nicht gelesen werden.');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('keeps a confirmed upload after losing the commit response', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { id: '7', storagePath: 'workspace-a/5/a.jpg' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: 'network' } })
      .mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    const upload = vi.fn().mockResolvedValue({ error: null });
    const remove = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            storedUserId: () => null,
            client: { rpc, storage: { from: () => ({ upload, remove }) } },
          },
        },
      ],
    });
    const api = TestBed.inject(VintedListingImageService);
    await expect(
      api.upload(draft, new File(['image'], 'a.jpg', { type: 'image/jpeg' })),
    ).rejects.toThrow();
    expect(rpc.mock.calls[2][0]).toBe('marketplace_discard_listing_image');
    expect(remove).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(1);
  });
  it('cleans a rejected upload only after server approval', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { id: '7', storagePath: 'workspace-a/5/a.jpg' }, error: null })
      .mockResolvedValueOnce({ data: 'workspace-a/5/a.jpg', error: null });
    const remove = vi.fn().mockResolvedValue({ error: null });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            storedUserId: () => null,
            client: {
              rpc,
              storage: {
                from: () => ({
                  upload: vi.fn().mockResolvedValue({ error: { message: 'failed' } }),
                  remove,
                }),
              },
            },
          },
        },
      ],
    });
    await expect(
      TestBed.inject(VintedListingImageService).upload(
        draft,
        new File(['image'], 'a.jpg', { type: 'image/jpeg' }),
      ),
    ).rejects.toThrow();
    expect(remove).toHaveBeenCalledWith(['workspace-a/5/a.jpg']);
  });
});

describe('Gesicherte Inseratoriginale', () => {
  function originalService(
    connectionId = 'account-a',
    options?: {
      onAuthStateChange?: (
        callback: (event: string, session: { user?: { id?: string } } | null) => void,
      ) => { data: { subscription: { unsubscribe: () => void } } };
    },
  ) {
    const image = {
      id: '7',
      storagePath: 'workspace-a/5/original.jpg',
      fileName: 'Original.jpg',
      mimeType: 'image/jpeg',
      byteSize: 123,
    };
    const saved = { ...draft, connectionId, images: [image] };
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { items: [{ externalId: '98765', draft: saved }] }, error: null });
    const createSignedUrls = vi.fn().mockResolvedValue({
      data: [
        {
          path: image.storagePath,
          signedUrl: 'https://private.example.test/original',
          error: null,
        },
      ],
      error: null,
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            storedUserId: () => null,
            client: {
              rpc,
              storage: { from: () => ({ createSignedUrls }) },
              ...(options?.onAuthStateChange
                ? { auth: { onAuthStateChange: options.onAuthStateChange } }
                : {}),
            },
          },
        },
      ],
    });
    return {
      service: TestBed.inject(VintedListingOriginalPhotoService),
      rpc,
      createSignedUrls,
      image,
    };
  }
  it('verwendet für einen späteren Relist die gesicherte Datei statt des Anbieterbildes', async () => {
    const f = originalService();
    const source = await f.service.readSource(
      { workspaceId: 'workspace-a', connectionId: 'account-a' },
      '98765',
    );
    expect(source?.images[0].storagePath).toBe(f.image.storagePath);
    expect(f.rpc).toHaveBeenCalledWith(
      'marketplace_read_listing_photo_sources',
      expect.objectContaining({ p_external_ids: ['98765'] }),
    );
  });
  it('lehnt Originale einer anderen Kontozuordnung ab', async () => {
    const f = originalService('account-b');
    await expect(
      f.service.readSource({ workspaceId: 'workspace-a', connectionId: 'account-a' }, '98765'),
    ).rejects.toThrow('gewählten Konto');
  });
  it('liefert ohne bisherige Sicherung ausdrücklich keine erfundenen Originale', async () => {
    const f = originalService();
    f.rpc.mockResolvedValueOnce({ data: { items: [] }, error: null });
    expect(
      await f.service.readSource(
        { workspaceId: 'workspace-a', connectionId: 'account-a' },
        '98765',
      ),
    ).toBeNull();
  });
  it('zeigt nach einem Anbieterabgleich weiter die private Originalgalerie', async () => {
    const f = originalService();
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    const page = parseMarketplacePage(
      {
        items: [
          {
            ...scope,
            id: 'listing-1',
            externalId: '98765',
            title: 'Jacke',
            imageUrl: 'https://vinted.example/bordered.jpg',
            imageUrls: ['https://vinted.example/bordered.jpg'],
          },
        ],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    const entries = await f.service.entries(scope, page.items);
    expect(entries[0].imageUrl).toBe('https://private.example.test/original');
    expect(entries[0].imageUrls).toEqual(['https://private.example.test/original']);
    expect(entries[0].localImageIds).toEqual(['7']);
    expect(entries[0].localImagePaths).toEqual({ '7': f.image.storagePath });
    expect(entries[0].providerImageUrls).toEqual(['https://vinted.example/bordered.jpg']);
    expect(page.items[0].imageUrl).toBe('https://vinted.example/bordered.jpg');
    const [refreshed] = await f.service.entries(scope, [
      { ...entries[0], providerImageUrls: undefined },
    ]);
    expect(refreshed.providerImageUrls).toEqual([]);
    expect(refreshed.localImageIds).toEqual(['7']);
  });
  it('lehnt aktuelle Fotos mit einem fremden Speicherpfad bereits vor der Signierung ab', async () => {
    const f = originalService();
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    f.rpc.mockResolvedValueOnce({
      data: {
        items: [
          {
            externalId: '98765',
            draft: { ...draft, connectionId: 'account-a', images: [f.image] },
            currentImages: [{ ...f.image, storagePath: 'workspace-b/5/other.jpg' }],
          },
        ],
      },
      error: null,
    });
    const page = parseMarketplacePage(
      {
        items: [{ ...scope, id: 'listing-1', externalId: '98765', listingPhotosEdited: true }],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    await expect(f.service.entries(scope, page.items)).rejects.toThrow();
    expect(f.createSignedUrls).not.toHaveBeenCalled();
  });
  it('verwendet nur die zugeschnittene Datei, selbst wenn noch das alte Original verknüpft ist', async () => {
    const f = originalService();
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    const crop = { x: 0.1, y: 0, width: 0.6, height: 0.9, rotation: 90 as const };
    const replacement = {
      ...f.image,
      id: '9',
      storagePath: 'workspace-a/5/replacement.jpg',
      originalImageId: '7',
      originalCrop: crop,
    };
    const saved = {
      ...draft,
      connectionId: 'account-a',
      images: [f.image],
      photoOptions: { resize: null, crops: { '7': { ...crop, rotation: 0 } } },
    };
    const response = {
      externalId: '98765',
      draft: saved,
      currentImages: [replacement],
      currentPhotoOptions: { resize: null, crops: {} },
    };
    f.rpc.mockResolvedValue({ data: { items: [response] }, error: null });
    f.createSignedUrls.mockResolvedValueOnce({
      data: [
        {
          path: replacement.storagePath,
          signedUrl: 'https://private.example.test/current',
          error: null,
        },
      ],
      error: null,
    });
    const page = parseMarketplacePage(
      {
        items: [{ ...scope, id: 'listing-1', externalId: '98765', listingPhotosEdited: true }],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    const [entry] = await f.service.entries(scope, page.items);
    expect(entry.imageUrl).toBe('https://private.example.test/current');
    expect(entry.coverCrop).toBeNull();
    expect(entry.imageCrops).toEqual([null]);
    expect(entry.localImageCrops).toEqual({});
    expect(entry.localImagePaths).toEqual({ '9': replacement.storagePath });
    expect(f.createSignedUrls.mock.calls[0][0]).toEqual([replacement.storagePath]);
    const current = (await f.service.readSource(scope, '98765', true))!;
    expect(current.images[0].storagePath).toBe(replacement.storagePath);
    expect(current.photoOptions?.crops).toEqual({});
    const original = (await f.service.readSource(scope, '98765'))!;
    expect(Object.values(original.photoOptions?.crops ?? {})[0]?.rotation).toBe(0);
    const first = { ...response, currentImages: null, currentPhotoOptions: null };
    f.rpc.mockResolvedValue({ data: { items: [first] }, error: null });
    const [newEntry] = await f.service.entries(scope, [
      { ...page.items[0], listingPhotosEdited: false },
    ]);
    expect(newEntry.coverCrop).toEqual({ ...crop, rotation: 0 });
    expect(newEntry.imageCrops).toEqual([{ ...crop, rotation: 0 }]);
  });

  it('zeigt die aktuelle lokale Reihe und erhält die ursprünglichen Dateien zum Relisten', async () => {
    const f = originalService();
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    const replacement = { ...f.image, id: '9', storagePath: 'workspace-a/5/replacement.jpg' };
    f.rpc.mockResolvedValueOnce({
      data: {
        items: [
          {
            externalId: '98765',
            draft: { ...draft, connectionId: 'account-a', images: [f.image] },
            currentImages: [replacement],
          },
        ],
      },
      error: null,
    });
    f.createSignedUrls.mockResolvedValueOnce({
      data: [
        {
          path: replacement.storagePath,
          signedUrl: 'https://private.example.test/current',
          error: null,
        },
      ],
      error: null,
    });
    const page = parseMarketplacePage(
      {
        items: [{ ...scope, id: 'listing-1', externalId: '98765', listingPhotosEdited: true }],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    const [entry] = await f.service.entries(scope, page.items);
    expect(entry.localImageIds).toEqual(['9']);
    expect(entry.imageUrls).toEqual(['https://private.example.test/current']);
    expect(entry.imageUrl).toBe('https://private.example.test/current');
    expect(entry.providerImageUrls).toEqual([]);
    expect((await f.service.readSource(scope, '98765'))?.images[0].storagePath).toBe(
      f.image.storagePath,
    );
  });
  it('zeigt eine bestätigte Fotoänderung an und verwendet für Relists weiterhin die Originale', async () => {
    const f = originalService();
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    const remaining = 'https://images1.vinted.net/remaining.jpg';
    const page = parseMarketplacePage(
      {
        items: [
          {
            ...scope,
            id: 'listing-1',
            externalId: '98765',
            imageUrl: remaining,
            imageUrls: [remaining],
            listingPhotosEdited: true,
          },
        ],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    const [entry] = await f.service.entries(scope, page.items);
    expect(entry.imageUrl).toBe(remaining);
    expect(entry.imageUrls).toEqual([remaining]);
    expect((await f.service.readSource(scope, '98765'))?.images[0].storagePath).toBe(
      f.image.storagePath,
    );
  });
  it('erhält aktuelle Datenbank-Artikeldetails unabhängig von älteren Originalfotos', async () => {
    const f = originalService();
    const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
    const listingContent = {
      ...draft.content,
      title: 'Aktuell',
      categoryId: 2738,
      sizeLabel: '40',
    };
    const page = parseMarketplacePage(
      {
        items: [
          { ...scope, id: 'listing-1', externalId: '98765', title: 'Aktuell', listingContent },
        ],
        total: 1,
        nextCursor: null,
      },
      scope,
    );
    const entries = await f.service.entries(scope, page.items);
    expect(entries[0].listingContent).toEqual(listingContent);
    expect(entries[0].imageUrl).toBe('https://private.example.test/original');
  });
  it('zeigt das Titelbild verkleinert und lässt Karten ohne gesichertes Foto unverändert', () => {
    originalService();
    const loaded = signal<string | null>(null);
    const previews = TestBed.inject(StoredImagePreviewService);
    vi.spyOn(previews, 'url').mockImplementation(() => loaded());
    const request = vi.spyOn(previews, 'request').mockReturnValue();
    const rows = [
      {
        imageUrl: 'https://private.example.test/original',
        originalCoverPath: 'workspace-a/5/a.jpg',
      },
      { imageUrl: 'https://vinted.example/anbieterbild.jpg' },
    ];
    const covers = TestBed.runInInjectionContext(() => withVintedCoverUrls(() => rows));
    TestBed.tick();
    expect(request).toHaveBeenCalledExactlyOnceWith(
      'marketplace-listing-media',
      ['workspace-a/5/a.jpg'],
      'card',
    );
    expect(covers()[0].imageUrl).toBeNull();
    loaded.set('blob:klein');
    expect(covers()[0].imageUrl).toBe('blob:klein');
    expect(covers()[1]).toBe(rows[1]);
  });
  it('behält signierte Originalfoto-URLs über wiederholte und parallele Abrufe stabil und erneuert sie nach Ablauf oder Nutzerwechsel', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
      let notifyAuth:
        ((event: string, session: { user?: { id?: string } } | null) => void) | undefined;
      const unsubscribe = vi.fn();
      const f = originalService('account-a', {
        onAuthStateChange: (callback) => {
          notifyAuth = callback;
          return { data: { subscription: { unsubscribe } } };
        },
      });
      let token = 0;
      let releaseFirst: ((value: unknown) => void) | undefined;
      f.createSignedUrls.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = resolve;
          }),
      );
      f.createSignedUrls.mockImplementation(async (paths: string[]) => ({
        data: paths.map((path) => ({
          path,
          signedUrl: `https://private.example.test/original?token=${++token}`,
          error: null,
        })),
        error: null,
      }));
      const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
      const page = parseMarketplacePage(
        {
          items: [
            {
              ...scope,
              id: 'listing-1',
              externalId: '98765',
              title: 'Jacke',
              imageUrl: 'https://vinted.example/relisted.jpg',
            },
          ],
          total: 1,
          nextCursor: null,
        },
        scope,
      );

      // Parallele Abrufe teilen sich denselben Signiervorgang und erhalten dieselbe URL.
      const firstCall = f.service.entries(scope, page.items);
      const secondCall = f.service.entries(scope, page.items);
      await Promise.resolve();
      await Promise.resolve();
      expect(f.createSignedUrls).toHaveBeenCalledTimes(1);
      releaseFirst!({
        data: [
          {
            path: f.image.storagePath,
            signedUrl: 'https://private.example.test/original?token=first',
            error: null,
          },
        ],
        error: null,
      });
      const [firstEntries, secondEntries] = await Promise.all([firstCall, secondCall]);
      expect(f.rpc).toHaveBeenCalledOnce();
      expect(firstEntries[0].imageUrl).toBe('https://private.example.test/original?token=first');
      expect(secondEntries[0].imageUrl).toBe('https://private.example.test/original?token=first');

      // Spätere Aktualisierungen innerhalb des Gültigkeitsfensters signieren nicht neu.
      vi.advanceTimersByTime(10 * 60_000);
      const cachedEntries = await f.service.entries(scope, page.items);
      expect(cachedEntries[0].imageUrl).toBe('https://private.example.test/original?token=first');
      expect(f.createSignedUrls).toHaveBeenCalledTimes(1);

      // Token-Aktualisierung desselben Nutzers leert den Cache nicht.
      notifyAuth?.('INITIAL_SESSION', { user: { id: 'user-a' } });
      notifyAuth?.('TOKEN_REFRESHED', { user: { id: 'user-a' } });
      const sameUserEntries = await f.service.entries(scope, page.items);
      expect(sameUserEntries[0].imageUrl).toBe('https://private.example.test/original?token=first');
      expect(f.createSignedUrls).toHaveBeenCalledTimes(1);

      // Nach Ablauf wird die Adresse einmal erneuert.
      vi.advanceTimersByTime(36 * 60_000);
      const refreshedEntries = await f.service.entries(scope, page.items);
      expect(refreshedEntries[0].imageUrl).toBe('https://private.example.test/original?token=1');
      expect(f.createSignedUrls).toHaveBeenCalledTimes(2);

      // Abmeldung oder Nutzerwechsel verwirft gecachte signierte URLs sofort.
      notifyAuth?.('SIGNED_OUT', null);
      const afterSignOut = await f.service.entries(scope, page.items);
      expect(afterSignOut[0].imageUrl).toBe('https://private.example.test/original?token=2');
      expect(f.createSignedUrls).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
