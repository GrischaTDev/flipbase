import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  formatMediaStorageSize,
  mediaUsagePercent,
  VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
} from '../models/vinted-media-library';
import { isVintedTryonFileName } from '../models/vinted-photo-tryon';
import { VintedMediaLibraryService } from './vinted-media-library.service';

function createSupabaseMock() {
  const upload = vi.fn().mockResolvedValue({ error: null });
  const remove = vi.fn().mockResolvedValue({ error: null });
  const createSignedUrls = vi.fn().mockResolvedValue({
    data: [{ path: 'ws-1/asset-1.webp', signedUrl: 'https://cdn.test/asset-1.webp', error: null }],
    error: null,
  });
  const createSignedUrl = vi.fn().mockResolvedValue({
    data: { signedUrl: 'https://cdn.test/new.webp' },
    error: null,
  });
  const download = vi.fn().mockResolvedValue({
    data: new Blob(['webp-bytes'], { type: 'image/webp' }),
    error: null,
  });

  const selectLimit = vi.fn().mockResolvedValue({
    data: [
      {
        id: 'asset-1',
        workspace_id: 'ws-1',
        folder_id: 'folder-1',
        source: 'ai_background',
        label: 'KI-Hintergrund · Pullover',
        storage_path: 'ws-1/asset-1.webp',
        mime_type: 'image/webp',
        byte_size: 204800,
        width: 1024,
        height: 1536,
        created_at: '2026-12-07T12:00:00Z',
      },
    ],
    error: null,
  });

  const foldersOrder = vi.fn().mockResolvedValue({
    data: [
      {
        id: 'folder-1',
        workspace_id: 'ws-1',
        kind: 'ai_listing',
        name: 'Carhartt Jacket M',
        created_at: '2026-12-07T11:55:00Z',
        updated_at: '2026-12-07T11:55:00Z',
      },
    ],
    error: null,
  });

  const insertSingle = vi.fn().mockResolvedValue({
    data: {
      id: 'new-id',
      workspace_id: 'ws-1',
      folder_id: null,
      source: 'ai_tryon',
      label: 'KI-Tragebild',
      storage_path: 'ws-1/new-id.webp',
      mime_type: 'image/webp',
      byte_size: 12345,
      width: null,
      height: null,
      created_at: '2026-12-07T12:05:00Z',
    },
    error: null,
  });

  const folderInsertSingle = vi.fn().mockResolvedValue({
    data: {
      id: 'folder-new',
      workspace_id: 'ws-1',
      kind: 'custom',
      name: 'Flohmarkt Samstag',
      created_at: '2026-12-15T10:00:00Z',
      updated_at: '2026-12-15T10:00:00Z',
    },
    error: null,
  });

  const folderUpdateSingle = vi.fn().mockResolvedValue({
    data: {
      id: 'folder-1',
      workspace_id: 'ws-1',
      kind: 'custom',
      name: 'Winterjacken',
      created_at: '2026-12-07T11:55:00Z',
      updated_at: '2026-12-15T10:05:00Z',
    },
    error: null,
  });

  const folderDeleteEq = vi.fn().mockResolvedValue({ error: null });
  const moveIn = vi.fn().mockResolvedValue({ error: null });
  const mediaInsert = vi.fn(() => ({
    select: () => ({
      single: insertSingle,
    }),
  }));
  const mediaUpdate = vi.fn(() => ({
    eq: () => ({
      in: moveIn,
    }),
  }));
  const deleteIn = vi.fn().mockResolvedValue({ error: null });
  const rpc = vi.fn().mockResolvedValue({
    data: {
      usedBytes: 204800,
      limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
      totalCount: 1,
      aiCount: 1,
      uploadCount: 0,
    },
    error: null,
  });

  const client = {
    from: vi.fn((table: string) => {
      if (table === 'vinted_media_folders') {
        return {
          select: () => ({
            eq: () => ({
              order: foldersOrder,
            }),
          }),
          insert: () => ({
            select: () => ({
              single: folderInsertSingle,
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: folderUpdateSingle,
                }),
              }),
            }),
          }),
          delete: () => ({
            eq: () => ({
              eq: folderDeleteEq,
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: selectLimit,
            }),
          }),
        }),
        insert: mediaInsert,
        update: mediaUpdate,
        delete: () => ({
          eq: () => ({
            in: deleteIn,
          }),
        }),
      };
    }),
    rpc,
    storage: {
      from: vi.fn(() => ({
        upload,
        remove,
        createSignedUrls,
        createSignedUrl,
        download,
      })),
    },
  };

  return {
    client,
    createSignedUrls,
    upload,
    remove,
    insertSingle,
    mediaInsert,
    mediaUpdate,
    moveIn,
    folderInsertSingle,
    folderUpdateSingle,
    folderDeleteEq,
    deleteIn,
    rpc,
    download,
  };
}

describe('VintedMediaLibraryService', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('bündelt Metadatenabrufe, liefert sie vor der Signatur und verwendet gültige Vorschauen erneut', async () => {
    const mock = createSupabaseMock();
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);

    const [snapshot, second] = await Promise.all([service.load('ws-1'), service.load('ws-1')]);
    expect(second).toBe(snapshot);
    expect(mock.rpc).toHaveBeenCalledOnce();
    expect(mock.createSignedUrls).not.toHaveBeenCalled();
    expect(snapshot.items[0].previewUrl).toBe('');
    await service.previewUrls([snapshot.items[0].storagePath]);
    expect(snapshot.folders).toHaveLength(1);
    expect(snapshot.folders[0]).toMatchObject({
      id: 'folder-1',
      kind: 'ai_listing',
      name: 'Carhartt Jacket M',
    });
    expect(snapshot.items).toHaveLength(1);
    expect(service.cachedItems(snapshot.items)[0]).toMatchObject({
      id: 'asset-1',
      folderId: 'folder-1',
      source: 'ai_background',
      previewUrl: 'https://cdn.test/asset-1.webp',
    });
    expect(snapshot.usage.usedBytes).toBe(204800);
    expect(snapshot.usage.aiCount).toBe(1);
    expect((await service.load('ws-1')).items[0].previewUrl).toBe('https://cdn.test/asset-1.webp');
    expect(mock.createSignedUrls).toHaveBeenCalledOnce();
  });

  it('legt Ordner an, benennt sie um, verschiebt Bilder hinein und entfernt Ordner', async () => {
    const mock = createSupabaseMock();
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);

    const created = await service.createFolder('ws-1', '  Flohmarkt   Samstag  ', 'custom');
    expect(created.name).toBe('Flohmarkt Samstag');

    const renamed = await service.renameFolder('ws-1', 'folder-1', 'Winterjacken');
    expect(renamed.name).toBe('Winterjacken');

    await service.moveManyToFolder('ws-1', ['asset-1', 'asset-2'], 'folder-new');
    expect(mock.mediaUpdate).toHaveBeenCalledWith({ folder_id: 'folder-new' });
    expect(mock.moveIn).toHaveBeenCalledWith('id', ['asset-1', 'asset-2']);

    await service.deleteFolder('ws-1', 'folder-new');
    expect(mock.folderDeleteEq).toHaveBeenCalledWith('id', 'folder-new');

    mock.folderInsertSingle.mockResolvedValueOnce({ data: null, error: { message: 'fail' } });
    await expect(service.createFolderBestEffort('ws-1', 'Inserat')).resolves.toBeNull();
  });

  it('übergibt eine gewählte folderId beim Speichern eines Bildes', async () => {
    const mock = createSupabaseMock();
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);
    const photo = new Blob(['fake-image'], { type: 'image/webp' });

    await service.save('ws-1', photo, {
      source: 'ai_tryon',
      label: 'KI-Tragebild',
      folderId: 'folder-1',
    });

    expect(mock.mediaInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        folder_id: 'folder-1',
        source: 'ai_tryon',
      }),
    );
  });

  it('bereinigt das hochgeladene Objekt wieder, wenn das 500-MB-Speicherlimit erreicht ist', async () => {
    const mock = createSupabaseMock();
    mock.insertSingle.mockResolvedValueOnce({
      data: null,
      error: {
        code: '53100',
        message: 'Das Speicherlimit deiner Vinted-Mediathek (500 MB) ist erreicht.',
      },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);
    const photo = new Blob(['fake-image'], { type: 'image/webp' });

    await expect(
      service.save('ws-1', photo, { source: 'upload', label: 'pullover.webp' }),
    ).rejects.toThrow('500 MB');
    expect(mock.remove).toHaveBeenCalledOnce();
  });

  it('erhält die Tragebild-Herkunft beim Import unabhängig von der Beschriftung', async () => {
    const mock = createSupabaseMock();
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);
    const { items } = await service.load('ws-1');
    const original = items[0]!;
    const label = 'Wollschal am Fenster';
    const product = await service.downloadAsFile({ ...original, label });
    const tryon = await service.downloadAsFile({
      ...original,
      source: 'ai_tryon',
      id: 'a18479ed-37bb-4aeb-ae50-8b2a01f7f8e4',
      label,
    });
    expect(product.name).toBe('Wollschal-am-Fenster.webp');
    expect(isVintedTryonFileName(product.name)).toBe(false);
    expect(isVintedTryonFileName(tryon.name)).toBe(true);
    expect(isVintedTryonFileName('KI-Tragebild-Vorlage.webp')).toBe(true);
  });

  it('blockiert bei saveBestEffort keine laufende Bearbeitung, wenn das Limit voll ist', async () => {
    const mock = createSupabaseMock();
    mock.insertSingle.mockResolvedValueOnce({
      data: null,
      error: { code: '53100', message: 'Speicherlimit (500 MB)' },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);

    const outcome = await service.saveBestEffort('ws-1', new Blob(['img'], { type: 'image/png' }), {
      source: 'ai_tryon',
    });
    expect(outcome).toEqual({ saved: false, quotaExceeded: true });
  });

  it('merkt ausgewählte Bilder genau einmal für ein neues Inserat vor', () => {
    const mock = createSupabaseMock();
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: mock.client } }],
    });
    const service = TestBed.inject(VintedMediaLibraryService);
    const asset = {
      id: 'asset-1',
      workspaceId: 'ws-1',
      folderId: null,
      source: 'ai_background' as const,
      label: 'Pullover',
      storagePath: 'ws-1/asset-1.webp',
      mimeType: 'image/webp' as const,
      byteSize: 1000,
      width: 100,
      height: 100,
      createdAt: '2026-12-07T12:00:00Z',
      previewUrl: 'https://cdn.test/1.webp',
    };

    service.stageForNewListing([asset]);
    expect(service.consumeStagedForNewListing()).toEqual([asset]);
    expect(service.consumeStagedForNewListing()).toEqual([]);
  });

  it('formatiert Speichergrößen und Prozentwerte lesbar', () => {
    expect(formatMediaStorageSize(0)).toBe('0 MB');
    expect(formatMediaStorageSize(256 * 1024)).toBe('256 KB');
    expect(formatMediaStorageSize(2.5 * 1024 * 1024)).toBe('2,5 MB');
    expect(formatMediaStorageSize(500 * 1024 * 1024)).toBe('500 MB');
    expect(
      mediaUsagePercent({
        usedBytes: 250 * 1024 * 1024,
        limitBytes: 500 * 1024 * 1024,
        totalCount: 10,
        aiCount: 6,
        uploadCount: 4,
      }),
    ).toBe(50);
  });
});
