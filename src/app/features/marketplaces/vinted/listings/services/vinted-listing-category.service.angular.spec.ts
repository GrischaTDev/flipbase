import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { VintedCategoryService } from '../../../../../core/services/vinted-category.service';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { VintedCloudBrowserApiService } from '../../accounts/services/vinted-cloud-browser-api.service';
import { VintedListingCategoryService } from './vinted-listing-category.service';
import { VintedCategoryFieldStore } from './vinted-category-field.store';

const connection = {
  workspaceId: 'workspace-a',
  connectionId: 'account-a',
  marketplace: 'vinted',
  executionMode: 'cloud',
  status: 'connected',
  externalAccountId: '123',
};
const fields = {
  categoryId: 1223,
  fields: [],
  unknownFields: [],
  acceptedPhotoMimeTypes: ['image/jpeg'],
  titleMaxLength: 100,
  descriptionMaxLength: 2000,
  aiPhoto: false,
  bump: false,
};
function setup() {
  const workspace = signal<{ id: string; archived_at: string | null }>({
    id: 'workspace-a',
    archived_at: null,
  });
  const user = signal({ id: 'user-a' }),
    connections = signal([connection]),
    canManage = signal(true);
  const read = vi.fn().mockResolvedValue(fields);
  const stored = {
    load: vi.fn().mockResolvedValue(null),
    fields: () => null,
    remember: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      VintedListingCategoryService,
      {
        provide: AuthService,
        useValue: { currentUser: user, session: signal({ access_token: 'token' }) },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: MarketplaceAccountStore, useValue: { connections, canManage } },
      { provide: VintedCloudBrowserApiService, useValue: { readListingCategory: read } },
      { provide: VintedCategoryFieldStore, useValue: stored },
    ],
  });
  return {
    api: TestBed.inject(VintedListingCategoryService),
    stored,
    read,
    workspace,
    user,
    connections,
    canManage,
  };
}
afterEach(() => TestBed.resetTestingModule());
describe('Vinted category service', () => {
  it('liest für die Veröffentlichungsprüfung auch nach einem Cachetreffer frisch', async () => {
    const f = setup();
    await f.api.read('account-a', 1223);
    const changed = { ...fields, titleMaxLength: 80 };
    f.read.mockResolvedValue(changed);
    expect(await f.api.read('account-a', 1223)).toEqual(fields);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(await f.api.read('account-a', 1223, { fresh: true })).toEqual(changed);
    expect(f.read).toHaveBeenCalledTimes(2);
    await f.api.read('account-a', 1223, { fresh: true });
    expect(f.read).toHaveBeenCalledTimes(3);
  });
  it('fasst parallele Abrufe zusammen und trennt Kategorien und Kontoidentitäten im Cache', async () => {
    const f = setup();
    await Promise.all([f.api.read('account-a', 1223), f.api.read('account-a', 1223)]);
    await f.api.read('account-a', 1223);
    expect(f.read).toHaveBeenCalledTimes(1);
    await f.api.read('account-a', 2);
    expect(f.read).toHaveBeenCalledTimes(2);
    f.connections.set([{ ...connection, externalAccountId: '456' }]);
    await f.api.read('account-a', 1223);
    expect(f.read).toHaveBeenCalledTimes(3);
    f.canManage.set(false);
    await expect(f.api.read('account-a', 1223)).rejects.toThrow();
  });
  it('reads the explicitly chosen draft account without relying on another selected account', async () => {
    const f = setup();
    expect(await f.api.read('account-a', 1223)).toEqual(fields);
    expect(f.read).toHaveBeenCalledWith(
      { workspaceId: 'workspace-a', connectionId: 'account-a' },
      1223,
      'token',
    );
  });
  it('refuses a foreign workspace, local or disconnected account before calling the browser', async () => {
    const f = setup();
    for (const patch of [
      { workspaceId: 'workspace-b' },
      { marketplace: 'ebay' },
      { executionMode: 'local' },
      { status: 'paused' },
    ]) {
      f.connections.set([{ ...connection, ...patch }]);
      await expect(f.api.read('account-a', 1223)).rejects.toThrow();
    }
    expect(f.read).not.toHaveBeenCalled();
  });
  it.each(['workspace', 'user', 'account', 'permission', 'archive'])(
    'discards a late read after changing %s',
    async (change) => {
      const f = setup();
      let resolve!: (value: typeof fields) => void;
      f.read.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      const pending = f.api.read('account-a', 1223);
      await vi.waitFor(() => expect(f.read).toHaveBeenCalled());
      if (change === 'workspace') f.workspace.set({ id: 'workspace-b', archived_at: null });
      if (change === 'user') f.user.set({ id: 'user-b' });
      if (change === 'account') f.connections.set([{ ...connection, externalAccountId: '124' }]);
      if (change === 'permission') f.canManage.set(false);
      if (change === 'archive')
        f.workspace.set({ id: 'workspace-a', archived_at: '2026-10-10T00:00:00Z' });
      resolve(fields);
      await expect(pending).rejects.toThrow();
    },
  );
});

const centralCategories = [
  { id: 5496, parentId: null, title: 'Modeaccessoires', path: 'Modeaccessoires' },
  { id: 5555, parentId: 5496, title: 'Schals', path: 'Modeaccessoires > Schals' },
];

function setupCategoryCatalog() {
  let identity = '123';
  const readSnapshot = vi.fn().mockResolvedValue({
    categories: centralCategories,
    status: { refreshedAt: '2026-11-04T12:00:00Z', categoryCount: centralCategories.length },
  });
  const provider = vi.fn();
  const sync = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      VintedListingCategoryService,
      { provide: VintedCategoryService, useValue: { readSnapshot } },
      { provide: VintedCategoryFieldStore, useValue: {} },
      { provide: AuthService, useValue: { currentUser: () => ({ id: 'user' }) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: () => ({ id: 'workspace', archived_at: null }) },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: () => true,
          connections: () =>
            ['account-a', 'account-b'].map((connectionId) => ({
              connectionId,
              workspaceId: 'workspace',
              marketplace: 'vinted',
              externalAccountId: connectionId === 'account-a' ? identity : '456',
              status: 'connected',
              executionMode: 'cloud',
            })),
        },
      },
      {
        provide: VintedCloudBrowserApiService,
        useValue: { readListingCategory: provider, syncConnection: sync },
      },
    ],
  });
  return {
    service: TestBed.inject(VintedListingCategoryService),
    readSnapshot,
    provider,
    sync,
    rebind: () => {
      identity = '789';
    },
  };
}

it('verwendet beim Bearbeiten und Erstellen für beide Konten denselben zentralen Baum', async () => {
  const f = setupCategoryCatalog();
  for (const connectionId of ['account-a', 'account-b']) {
    const source = f.service.source(connectionId, () => undefined);
    expect((await source.loadChildren(null)).map((node) => node.id)).toEqual(['5496']);
    expect((await source.loadChildren('5496')).map((node) => node.id)).toEqual(['5555']);
    expect((await source.search('Schals')).categories.map((node) => node.id)).toEqual(['5555']);
    expect(await source.getById('89')).toBeNull();

    const snapshot = await f.service.readPublicationSnapshot(connectionId);
    expect(snapshot.categories).toEqual(centralCategories);
    expect(snapshot.publishableCategoryIds).toEqual(new Set([5555]));
  }
  expect(f.readSnapshot).toHaveBeenCalledTimes(4);
  expect(f.provider).not.toHaveBeenCalled();
  expect(f.sync).not.toHaveBeenCalled();
});

it('verwirft eine geöffnete Auswahl bei einem zwischenzeitlichen Kontowechsel', async () => {
  const f = setupCategoryCatalog();
  const source = f.service.source('account-a', () => undefined);
  await source.loadChildren(null);
  f.rebind();
  await expect(source.search('Schals')).rejects.toThrow('Kontoverbindung');
  expect(f.readSnapshot).toHaveBeenCalledOnce();
});

it('erlaubt nach einem zentralen Ladefehler eine erneute Kategorieabfrage', async () => {
  const f = setupCategoryCatalog();
  f.readSnapshot.mockRejectedValueOnce(new Error('Katalog nicht erreichbar'));
  const source = f.service.source('account-a', () => undefined);
  await expect(source.loadChildren(null)).rejects.toThrow('Katalog nicht erreichbar');
  expect((await source.search('Schals')).categories.map((node) => node.id)).toEqual(['5555']);
  expect(f.readSnapshot).toHaveBeenCalledTimes(2);
});

it('verwendet gespeicherte echte Auswahlwerte ohne Abruf bei Vinted', async () => {
  const f = setup();
  const saved = { ...fields, titleMaxLength: 90 };
  f.stored.load.mockResolvedValueOnce(saved);
  expect(await f.api.read('account-a', 1223)).toEqual(saved);
  expect(f.read).not.toHaveBeenCalled();
  expect(await f.api.read('account-a', 1224)).toEqual(fields);
  expect(f.read).toHaveBeenCalledTimes(1);
  expect(f.stored.remember).toHaveBeenCalledWith('account-a', fields);
});
