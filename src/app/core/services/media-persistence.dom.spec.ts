import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { MediaService } from './media.service';
import { StoredImagePreviewService } from './stored-image-preview.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';

const savedMedia = {
  id: '33333333-3333-4333-8333-333333333333',
  inventory_item_id: 'artikel-1',
  storage_path: 'artikel-1/bild.jpg',
  is_primary: true,
  file_name: 'bild.jpg',
  file_size: 4,
  mime_type: 'image/jpeg',
  created_at: '2026-08-24T10:01:00.000Z',
};

function injectService(client: unknown) {
  const syncStatus = new SyncStatusService();
  const injector = Injector.create({
    providers: [
      { provide: SupabaseService, useValue: { client, storedUserId: () => null } },
      { provide: StoredImagePreviewService, useClass: StoredImagePreviewService },
      { provide: SyncStatusService, useValue: syncStatus },
    ],
  });

  return {
    service: runInInjectionContext(injector, () => new MediaService()),
    syncStatus,
  };
}

function createFilterQuery<T>(response: T, filter: [string, string][] = []) {
  const query = {
    eq(column: string, value: string) {
      filter.push([column, value]);
      return query;
    },
    maybeSingle: async () => response,
    then<TResult1 = T, TResult2 = never>(
      onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve(response).then(onfulfilled, onrejected);
    },
  };
  return query;
}

describe('MediaService – bestätigte lokale Zustandsänderungen', () => {
  it('verwendet beim Cloud-Löschen nur den kanonischen Pfad und begrenzt Lesen und Löschen auf den Artikel', async () => {
    const readFilter: [string, string][] = [];
    const deleteFilter: [string, string][] = [];
    const remove = vi.fn(async () => ({ data: null, error: null }));
    const readQuery = createFilterQuery(
      { data: { storage_path: 'artikel-1/kanonisch.jpg' }, error: null },
      readFilter,
    );
    const deleteQuery = createFilterQuery({ error: null, count: 1 }, deleteFilter);
    const client = {
      storage: { from: () => ({ remove }) },
      from: () => ({
        select: () => readQuery,
        delete: () => deleteQuery,
      }),
    };
    const { service } = injectService(client);

    const result = await service.deleteMedia('artikel-1', 'medium-1');

    expect(result.error).toBeNull();
    expect(readFilter).toEqual([
      ['id', 'medium-1'],
      ['inventory_item_id', 'artikel-1'],
    ]);
    expect(remove).toHaveBeenCalledWith(['artikel-1/kanonisch.jpg']);
    expect(deleteFilter).toEqual([
      ['id', 'medium-1'],
      ['inventory_item_id', 'artikel-1'],
    ]);
  });

  it('entfernt lokale Medien erst nach erfolgreichem Löschen im Backend', async () => {
    const readQuery = createFilterQuery({
      data: { storage_path: 'artikel-1/bild.jpg' },
      error: null,
    });
    const deleteQuery = createFilterQuery({
      error: { code: '42501', message: 'denied' },
      count: null,
    });
    const client = {
      storage: {
        from: () => ({ remove: vi.fn(async () => ({ data: null, error: null })) }),
      },
      from: () => ({ select: () => readQuery, delete: () => deleteQuery }),
    };
    const { service, syncStatus } = injectService(client);

    const result = await service.deleteMedia('artikel-1', 'medium-1');

    expect(result.error).toBeInstanceOf(Error);
    expect(syncStatus.failures()).toHaveLength(1);
  });

  it('ändert das lokale Hauptbild nicht, wenn schon das Zurücksetzen fehlschlägt', async () => {
    const secondUpdate = vi.fn();
    const readQuery = createFilterQuery({ data: { id: 'medium-1' }, error: null });
    const client = {
      from: () => ({
        select: () => readQuery,
        update(payload: { is_primary: boolean }) {
          if (payload.is_primary) {
            secondUpdate();
            return createFilterQuery({ error: null, count: 1 });
          }
          return createFilterQuery({ error: { code: '42501', message: 'denied' } });
        },
      }),
    };
    const { service, syncStatus } = injectService(client);

    const result = await service.setPrimary('artikel-1', 'medium-1');

    expect(result.error).toBeInstanceOf(Error);
    expect(secondUpdate).not.toHaveBeenCalled();
    expect(syncStatus.failures()).toHaveLength(1);
  });

  it('behandelt ein nicht gefundenes Zielmedium beim Hauptbildwechsel als Fehler', async () => {
    const update = vi.fn();
    const client = {
      from: () => ({
        select: () => createFilterQuery({ data: null, error: null }),
        update,
      }),
    };
    const { service, syncStatus } = injectService(client);

    const result = await service.setPrimary('artikel-1', 'medium-fehlt');

    expect(result.error).toBeInstanceOf(Error);
    expect(update).not.toHaveBeenCalled();
    expect(syncStatus.failures()).toHaveLength(1);
  });

  it('behandelt ein nicht gefundenes Medium beim Löschen als Fehler', async () => {
    const remove = vi.fn(async () => ({ data: null, error: null }));
    const deleteRow = vi.fn();
    const client = {
      storage: {
        from: () => ({ remove }),
      },
      from: () => ({
        select: () => createFilterQuery({ data: null, error: null }),
        delete: deleteRow,
      }),
    };
    const { service, syncStatus } = injectService(client);

    const result = await service.deleteMedia('artikel-1', 'medium-fehlt');

    expect(result.error).toBeInstanceOf(Error);
    expect(remove).not.toHaveBeenCalled();
    expect(deleteRow).not.toHaveBeenCalled();
    expect(syncStatus.failures()).toHaveLength(1);
  });

  it('begrenzt den Hauptbildwechsel beim Lesen und Schreiben auf den Artikel', async () => {
    const readFilter: [string, string][] = [];
    const resetFilter: [string, string][] = [];
    const targetFilter: [string, string][] = [];
    const client = {
      from: () => ({
        select: () => createFilterQuery({ data: { id: 'medium-1' }, error: null }, readFilter),
        update(payload: { is_primary: boolean }) {
          return payload.is_primary
            ? createFilterQuery({ error: null, count: 1 }, targetFilter)
            : createFilterQuery({ error: null }, resetFilter);
        },
      }),
    };
    const { service } = injectService(client);

    const result = await service.setPrimary('artikel-1', 'medium-1');

    expect(result.error).toBeNull();
    expect(readFilter).toEqual([
      ['id', 'medium-1'],
      ['inventory_item_id', 'artikel-1'],
    ]);
    expect(resetFilter).toEqual([['inventory_item_id', 'artikel-1']]);
    expect(targetFilter).toEqual([
      ['id', 'medium-1'],
      ['inventory_item_id', 'artikel-1'],
    ]);
  });

  it('bricht einen primären Upload ab, wenn das bisherige Hauptbild nicht zurückgesetzt wird', async () => {
    const insert = vi.fn(() => ({
      select: () => ({ single: async () => ({ data: savedMedia, error: null }) }),
    }));
    const remove = vi.fn(async () => ({ error: null }));
    const client = {
      storage: {
        from: () => ({ upload: async () => ({ data: null, error: null }), remove }),
      },
      from: () => ({
        update: () => ({
          eq: async () => ({ error: { code: '42501', message: 'denied' } }),
        }),
        insert,
      }),
    };
    const { service, syncStatus } = injectService(client);

    const result = await service.uploadItemMedia(
      'artikel-1',
      new File(['bild'], 'bild.jpg', { type: 'image/jpeg' }),
      true,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect(insert).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith([expect.stringMatching(/^artikel-1\/.*bild\.jpg$/)]);
    expect(syncStatus.failures()).toHaveLength(1);
  });

  it('entfernt einen Upload, wenn der Bildeintrag wegen einer gleichzeitigen Löschung scheitert', async () => {
    const remove = vi.fn(async () => ({ error: null }));
    const client = {
      storage: { from: () => ({ upload: async () => ({ error: null }), remove }) },
      from: () => ({
        insert: () => ({
          select: () => ({
            single: async () => ({
              data: null,
              error: { code: '23503', message: 'Artikel gelöscht' },
            }),
          }),
        }),
      }),
    };
    const { service } = injectService(client);
    const result = await service.uploadItemMedia(
      'artikel-1',
      new File(['bild'], 'bild.jpg', { type: 'image/jpeg' }),
    );
    expect(result.error?.message).toContain('verknüpfter Datensatz');
    expect(remove).toHaveBeenCalledWith([expect.stringMatching(/^artikel-1\/.*bild\.jpg$/)]);
  });
});

describe('MediaService – abrufbare Bildadressen für die Browser-Erweiterung', () => {
  it('signiert Speicherpfade und reicht vollständige Adressen unverändert durch', async () => {
    const createSignedUrls = vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }));
    const { service } = injectService({ storage: { from: () => ({ createSignedUrls }) } });

    const urls = await service.resolveMediaUrls([
      'artikel-1/a.jpg',
      'https://cdn.test/b.jpg',
      'data:image/png;base64,AA==',
    ]);

    expect(urls).toEqual({
      'artikel-1/a.jpg': 'https://signed.test/artikel-1/a.jpg',
      'https://cdn.test/b.jpg': 'https://cdn.test/b.jpg',
      'data:image/png;base64,AA==': 'data:image/png;base64,AA==',
    });
    expect(createSignedUrls).toHaveBeenCalledWith(['artikel-1/a.jpg'], expect.any(Number));
  });

  it('lässt nicht signierbare Pfade weg, statt den rohen Speicherpfad zu liefern', async () => {
    const createSignedUrls = vi.fn(async () => ({
      data: [{ path: 'artikel-1/fehlt.jpg', signedUrl: '', error: 'Object not found' }],
      error: null,
    }));
    const { service } = injectService({ storage: { from: () => ({ createSignedUrls }) } });

    const urls = await service.resolveMediaUrls(['artikel-1/fehlt.jpg']);

    expect(urls).toEqual({});
  });

  it('liefert bei einem Speicherfehler eine leere Zuordnung', async () => {
    const createSignedUrls = vi.fn(async () => ({
      data: null,
      error: new Error('offline'),
    }));
    const { service } = injectService({ storage: { from: () => ({ createSignedUrls }) } });

    await expect(service.resolveMediaUrls(['artikel-1/a.jpg'])).resolves.toEqual({});
  });
});
