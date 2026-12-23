import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { vintedListingPhotoDigest } from '../models/vinted-listing-source';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { VintedBrandSearchService } from '../../../core/services/vinted-brand-search.service';
import { listingCurrentContentFixture } from '../../../../../services/marketplace-worker/test/fixtures/vinted-listing-current-content';
import { parseMarketplacePage } from '../models/marketplace-response';
import type { VintedListingDraft } from '../models/vinted-listing-draft';
import type { VintedListingJob } from '../models/vinted-listing-job';
import type { MarketplaceConnection } from '../models/marketplace.models';
import { MarketplaceAccountStore } from './marketplace-account.store';
import { MarketplaceApiService } from './marketplace-api.service';
import { createMarketplaceFixtures } from '../testing/marketplace-fixtures';
import { MarketplaceBrowserTestApiService } from './marketplace-browser-test-api.service';
import { VintedActionOverviewHeaderStore } from './vinted-action-overview-header.store';
import { VintedListingDraftService } from './vinted-listing-draft.service';
import { VintedListingImageService } from './vinted-listing-image.service';
import { VintedListingJobService } from './vinted-listing-job.service';
import { VintedListingOperationStore } from './vinted-listing-operation.store';
import { VintedListingOriginalPhotoService } from './vinted-listing-original-photo.service';
import { VintedListingPhotoSourceService } from './vinted-listing-photo-source.service';
import { VintedCategoryService } from '../../../core/services/vinted-category.service';
import {
  VintedRelistingSubmissionService,
  type VintedRelistingSubmission,
} from './vinted-relisting-submission.service';

function setup() {
  const fixture = listingCurrentContentFixture();
  const account: MarketplaceConnection = {
    ...createMarketplaceFixtures().connections[0],
    workspaceId: 'workspace-a',
    connectionId: 'account-a',
    externalAccountId: '123',
    marketplace: 'vinted',
    status: 'connected',
    executionMode: 'cloud',
  };
  const workspace = signal({ id: account.workspaceId, archived_at: null } as {
    id: string;
    archived_at: null;
  });
  const user = signal<{ id: string } | null>({ id: 'user-a' });
  const connections = signal([account]);
  const entry = {
    ...parseMarketplacePage(
      {
        items: [
          {
            ...account,
            id: 'entry-a',
            externalId: '98765',
            title: 'Meine Jacke',
            text: 'Lokaler Text',
            price: 39.9,
            currency: 'EUR',
            imageUrl: fixture.photoUrls[0],
            imageUrls: fixture.photoUrls,
          },
        ],
        total: 1,
        nextCursor: null,
      },
      account,
    ).items[0],
    listingContent: { ...fixture.content, aiPhoto: true },
  };
  const input: VintedRelistingSubmission = {
    entry,
    account,
    title: 'Geänderter Titel',
    description: 'Geänderter Text',
    descriptionKnown: true,
    aiPhoto: false,
    photoOptions: { resize: 1200, crops: {}, filter: 'soft', border: 'small' },
    schedule: null,
    delaySeconds: 300,
    requestId: crypto.randomUUID(),
  };
  const draft: VintedListingDraft = {
    id: '1',
    workspaceId: account.workspaceId,
    connectionId: account.connectionId,
    relistExternalId: '98765',
    content: entry.listingContent,
    images: [],
    revision: 1,
    inventoryItemId: null,
    createdAt: '2026-11-03T00:00:00Z',
    updatedAt: '2026-11-03T00:00:00Z',
  };
  const read = vi.fn().mockResolvedValue(fixture);
  const create = vi.fn().mockImplementation(async (_workspace, content) => ({ ...draft, content }));
  const createNew = vi
    .fn()
    .mockImplementation(async (_workspace, content, connectionId: string) => ({
      ...draft,
      connectionId,
      relistExternalId: null,
      content,
    }));
  const photo = new Blob(['original'], { type: 'image/jpeg' });
  const photos = { read: vi.fn().mockResolvedValue(photo) };
  const originals = {
    read: vi
      .fn()
      .mockResolvedValue([
        { previewUrl: 'https://storage.example.test/original.jpg', fileName: 'original.jpg' },
      ]),
  };
  const renderDraftCrop = vi
    .fn()
    .mockResolvedValue(new File(['beschnitten'], 'original.jpg', { type: 'image/jpeg' }));
  const upload = vi
    .fn()
    .mockImplementation(async (current: VintedListingDraft, file: File, replaceId?: string) => ({
      ...current,
      images: [
        ...current.images.filter((image) => image.id !== replaceId),
        {
          id: String(current.images.length + 2),
          storagePath: 'workspace-a/1/original.jpg',
          fileName: file.name,
          mimeType: file.type,
          byteSize: file.size,
        },
      ],
    }));
  const saveOptions = vi.fn().mockImplementation(async (current, photoOptions) => ({
    ...current,
    photoOptions,
    revision: current.revision + 1,
  }));
  const save = vi.fn().mockImplementation(async (current, content) => ({
    ...current,
    content,
    revision: current.revision + 1,
  }));
  const setOrder = vi.fn().mockImplementation(async (current, ids: string[]) => ({
    ...current,
    images: current.images.filter((image: { id: string }) => ids.includes(image.id)),
    revision: current.revision + 1,
  }));
  const acceptedJob = (current: VintedListingDraft): VintedListingJob => ({
    id: '30',
    workspaceId: current.workspaceId,
    connectionId: account.connectionId,
    draftId: current.id,
    draftRevision: current.revision,
    externalAccountId: account.externalAccountId!,
    executionMode: 'cloud',
    action: 'publish',
    state: 'queued',
    version: 1,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: null,
    externalId: null,
    providerState: null,
    verifiedAt: null,
    createdAt: current.createdAt,
    updatedAt: current.updatedAt,
    replacesJobId: null,
    relistExternalId: current.relistExternalId,
    relistDelaySeconds: 300,
  });
  const jobs = {
    readPermission: vi
      .fn()
      .mockResolvedValue({ allowed: true, executionMode: 'cloud', authorizationVersion: 1 }),
    approve: vi
      .fn()
      .mockResolvedValue({ allowed: true, executionMode: 'cloud', authorizationVersion: 1 }),
    list: vi.fn().mockResolvedValue([]),
    enqueue: vi
      .fn()
      .mockImplementation(async (current: VintedListingDraft) => acceptedJob(current)),
  };
  const runtime = {
    readListingContent: read,
    available: vi
      .fn()
      .mockResolvedValue({ available: true, readOnly: false, listingPublishingEnabled: true }),
  };
  const refresh = vi.fn().mockResolvedValue(undefined);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: VintedCategoryService,
        useValue: {
          readSnapshot: vi.fn().mockResolvedValue({
            categories: [{ id: 5555, path: 'Modeaccessoires > Tücher & Schals' }],
          }),
        },
      },
      {
        provide: AuthService,
        useValue: { currentUser: user, session: signal({ access_token: 'fixture-token' }) },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      {
        provide: MarketplaceApiService,
        useValue: {
          listConnections: vi
            .fn()
            .mockImplementation(async () => ({ connections: connections(), canManage: true })),
        },
      },
      {
        provide: VintedListingDraftService,
        useValue: { createRelisting: create, create: createNew, save },
      },
      {
        provide: VintedListingImageService,
        useValue: { upload, renderDraftCrop, savePhotoOptions: saveOptions, setOrder },
      },
      { provide: VintedListingOriginalPhotoService, useValue: originals },
      { provide: VintedListingPhotoSourceService, useValue: photos },
      { provide: VintedListingJobService, useValue: jobs },
      {
        provide: VintedBrandSearchService,
        useValue: { search: vi.fn().mockResolvedValue([{ id: 254956, name: 'Jako' }]) },
      },
      { provide: MarketplaceBrowserTestApiService, useValue: runtime },
      { provide: VintedActionOverviewHeaderStore, useValue: { refresh } },
    ],
  });
  return {
    service: TestBed.inject(VintedRelistingSubmissionService),
    acceptedJob,
    operations: TestBed.inject(VintedListingOperationStore),
    input,
    user,
    workspace,
    connections,
    read,
    create,
    createNew,
    draft,
    account,
    save,
    setOrder,
    photos,
    originals,
    photo,
    upload,
    renderDraftCrop,
    saveOptions,
    jobs,
    runtime,
    refresh,
  };
}
afterEach(() => TestBed.resetTestingModule());

describe('Appweiter Relist-Auftrag', () => {
  it('stoppt ein erst bei der Vorbereitung messbares Original vor dem Relist-Auftrag', async () => {
    const f = setup();
    f.photos.read.mockResolvedValue(new Blob([new Uint8Array(9_000_001)], { type: 'image/jpeg' }));

    await expect(f.service.start(f.input)).rejects.toThrow('9 MB pro Foto');

    expect(f.create).not.toHaveBeenCalled();
    expect(f.upload).not.toHaveBeenCalled();
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
  });

  it('ergänzt neue Anbietermerkmale auch bei einem bereits gespeicherten alten Artikelstand', async () => {
    const f = setup();
    const source = listingCurrentContentFixture();
    f.read.mockResolvedValue({
      ...source,
      content: {
        ...source.content,
        categoryId: 5555,
        categoryLabel: 'Tücher & Schals',
        sizeId: null,
        sizeLabel: '',
        attributes: { accessory_department: '575', accessory_department_label: 'Herren' },
      },
    });
    await f.service.start(f.input);
    expect(f.create).toHaveBeenCalledWith(
      'workspace-a',
      expect.objectContaining({
        categoryId: 5555,
        aiPhoto: false,
        attributes: {
          accessory_department: '575',
          accessory_department_label: 'Herren',
          flipbaseListingForm: '1',
        },
      }),
      'account-a',
      f.input.requestId,
      '98765',
      undefined,
    );
    expect(f.jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.objectContaining({ aiPhoto: false }) }),
      expect.objectContaining({ aiPhoto: false }),
    );
  });
  it('kennzeichnet ein Relist nur nach ausdrücklicher Auswahl für dieses Inserat', async () => {
    const f = setup();
    f.read.mockResolvedValue({ ...listingCurrentContentFixture(), aiPhoto: false });
    await f.service.start({ ...f.input, aiPhoto: true });
    expect(f.jobs.enqueue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ content: expect.objectContaining({ aiPhoto: true }) }),
      expect.objectContaining({ aiPhoto: true }),
    );
  });
  it('setzt einen bereits vorhandenen privaten Teilstand ohne doppelte oder veraltete Fotos fort', async () => {
    const f = setup();
    const image = {
      id: '2',
      storagePath: 'workspace-a/1/old.jpg',
      fileName: 'old.jpg',
      mimeType: 'image/jpeg' as const,
      byteSize: 8,
    };
    f.create.mockResolvedValueOnce({
      ...f.draft,
      content: { ...f.draft.content, title: 'Alter Teilstand' },
      images: [image, { ...image, id: '3' }],
    });
    await f.service.start(f.input);
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.upload).toHaveBeenCalledWith(expect.anything(), expect.any(File), '2');
    expect(f.setOrder).toHaveBeenCalledOnce();
    expect(f.jobs.enqueue.mock.calls[0][0].images).toHaveLength(1);
    expect(f.jobs.enqueue.mock.calls[0][0].content.title).toBe(f.input.title);
  });
  it('lädt keine Bilder in einen falsch zugeordneten privaten Entwurf', async () => {
    const f = setup();
    f.create.mockResolvedValueOnce({ ...f.draft, connectionId: 'account-b' });
    await expect(f.service.start(f.input)).rejects.toThrow('gewählten Inserat');
    expect(f.upload).not.toHaveBeenCalled();
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
  });
  it('übernimmt einen unveränderlichen Auftrag, behält Originaldateien und beauftragt nach privatem Upload verzögertes Relisten', async () => {
    const f = setup();
    expect(() => TestBed.inject(MarketplaceAccountStore)).toThrow();
    let finish!: (value: Blob) => void;
    f.photos.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const task = f.service.start(f.input);
    await vi.waitFor(() => expect(f.photos.read).toHaveBeenCalledOnce());
    expect(f.operations.runningCount()).toBe(1);
    const changedInput = f.input as { title: string };
    changedInput.title = 'Spätere Änderung';
    finish(f.photo);
    await task;
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.create).toHaveBeenCalledWith(
      'workspace-a',
      expect.objectContaining({
        title: 'Geänderter Titel',
        description: 'Geänderter Text',
        priceCents: 2050,
      }),
      'account-a',
      f.input.requestId,
      '98765',
      undefined,
    );
    expect(f.upload).toHaveBeenCalledOnce();
    expect(f.upload.mock.calls[0][1].size).toBe(f.photo.size);
    expect(f.saveOptions).toHaveBeenCalledWith(expect.anything(), f.input.photoOptions);
    expect(f.jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ relistExternalId: '98765' }),
      expect.objectContaining({
        action: 'publish',
        relistDelaySeconds: 300,
        requestId: f.input.requestId,
      }),
    );
    expect(f.refresh).toHaveBeenCalledOnce();
    expect(f.operations.entries()).toEqual([]);
    expect(f.operations.acceptedRelistings()[0]?.record.job.id).toBe('30');
  });
  it('behält Fotoabruf-Fehler ausschließlich in der appweiten Aktionsliste und schreibt keinen Auftrag', async () => {
    const f = setup();
    f.photos.read.mockRejectedValueOnce(new Error('Foto nicht erreichbar'));
    await expect(f.service.start(f.input)).rejects.toThrow('Foto nicht erreichbar');
    expect(f.operations.entries()[0]).toMatchObject({
      kind: 'relist',
      state: 'error',
      message: 'Foto nicht erreichbar',
    });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
  });
  it('speichert die Hintergrundausgabe am verifizierten Original und stoppt bei ausgetauschtem Foto', async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('File', NodeFile);
    try {
      const f = setup();
      const replacement = '11111111-1111-4111-8111-111111111111';
      const submission = {
        ...f.input,
        photoKeys: ['original-key'],
        photoOptions: {
          ...f.input.photoOptions,
          backgroundReplacements: { 'original-key': replacement },
        },
        backgroundSourceDigests: { 'original-key': await vintedListingPhotoDigest(f.photo) },
      };
      f.photos.read.mockResolvedValueOnce(new Blob(['anderes Foto'], { type: 'image/jpeg' }));
      await expect(f.service.start(submission)).rejects.toThrow(
        'Originalfotos haben sich geändert',
      );
      expect(f.create).not.toHaveBeenCalled();
      expect(f.jobs.enqueue).not.toHaveBeenCalled();
      await f.service.start(submission);
      expect(await f.upload.mock.calls[0][1].text()).toBe('original');
      expect(f.saveOptions).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ backgroundReplacements: { '2': replacement } }),
      );
      expect(f.jobs.enqueue).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ content: expect.objectContaining({ aiPhoto: false }) }),
        expect.objectContaining({ aiPhoto: false }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('übernimmt einen KI-Hintergrund trotz verschiedener Vinted-Ausgaben desselben Fotos', async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('File', NodeFile);
    try {
      const f = setup();
      const folder = 'a'.repeat(33);
      const galleryUrl = `https://images1.vinted.net/t/${folder}/f800/0123abcd.jpeg`;
      const editUrl = `https://images1.vinted.net/tc/${folder}/f800/1234567890.webp?s=${'a'.repeat(40)}`;
      const differentPhotoUrl = editUrl.replace(folder, 'b'.repeat(33));
      const replacement = '11111111-1111-4111-8111-111111111111';
      const submission = {
        ...f.input,
        entry: { ...f.input.entry, imageUrl: galleryUrl, imageUrls: [galleryUrl] },
        photoKeys: ['original-key'],
        photoOptions: {
          ...f.input.photoOptions,
          backgroundReplacements: { 'original-key': replacement },
        },
        backgroundSourceDigests: { 'original-key': await vintedListingPhotoDigest(f.photo) },
      };
      const listing = listingCurrentContentFixture();
      f.originals.read.mockResolvedValue(null);
      f.photos.read.mockImplementation(async (url: string) =>
        url === galleryUrl ? f.photo : new Blob(['Formularausgabe'], { type: 'image/webp' }),
      );

      f.read.mockResolvedValueOnce({ ...listing, photoUrls: [differentPhotoUrl] });
      await expect(f.service.start(submission)).rejects.toThrow(
        'Originalfotos haben sich geändert',
      );
      expect(f.photos.read).not.toHaveBeenCalledWith(galleryUrl, expect.anything());
      expect(f.create).not.toHaveBeenCalled();

      f.read.mockResolvedValueOnce({ ...listing, photoUrls: [editUrl] });
      f.photos.read.mockResolvedValueOnce(new Blob(['Formularausgabe'], { type: 'image/webp' }));
      f.photos.read.mockResolvedValueOnce(new Blob(['Geänderte Galerie'], { type: 'image/jpeg' }));
      await expect(f.service.start(submission)).rejects.toThrow(
        'Originalfotos haben sich geändert',
      );
      expect(f.create).not.toHaveBeenCalled();

      f.read.mockResolvedValueOnce({ ...listing, photoUrls: [editUrl] });
      await f.service.start(submission);
      expect(await f.upload.mock.calls[0][1].text()).toBe('original');
      expect(f.saveOptions).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ backgroundReplacements: { '2': replacement } }),
      );
      expect(f.jobs.enqueue).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('behält einen bereits angenommenen Relist auch bei einem anschließenden Übersichtsfehler gesperrt', async () => {
    const f = setup();
    f.refresh.mockRejectedValue(new Error('Übersicht offline'));
    await expect(f.service.start(f.input)).rejects.toThrow('Übersicht offline');
    expect(f.jobs.enqueue).toHaveBeenCalledOnce();
    expect(f.operations.acceptedRelistings()[0]?.record.job.id).toBe('30');
  });
  it.each(['workspace', 'logout'] as const)(
    'beendet einen während der Annahme bestätigten Auftrag trotz Kontextwechsel ohne falschen Fehler: %s',
    async (change) => {
      const f = setup();
      let accept!: () => void;
      f.jobs.enqueue.mockImplementationOnce(
        (current: VintedListingDraft) =>
          new Promise((resolve) => {
            accept = () => resolve(f.acceptedJob(current));
          }),
      );
      const task = f.service.start(f.input);
      await vi.waitFor(() => expect(f.jobs.enqueue).toHaveBeenCalledOnce());
      expect(f.operations.runningCount()).toBe(1);
      expect(f.refresh).not.toHaveBeenCalled();
      if (change === 'workspace') f.workspace.set({ id: 'workspace-b', archived_at: null });
      else f.user.set(null);
      accept();
      await expect(task).resolves.toBeUndefined();
      expect(f.refresh).toHaveBeenCalledOnce();
      f.workspace.set({ id: 'workspace-a', archived_at: null });
      f.user.set({ id: 'user-a' });
      expect(f.operations.entries()).toEqual([]);
      expect(f.operations.runningCount()).toBe(0);
    },
  );
  it('stoppt nach einem Arbeitsbereichswechsel vor jedem weiteren Schreibzugriff', async () => {
    const f = setup();
    let finish!: (value: Blob) => void;
    f.photos.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const task = f.service.start(f.input);
    await vi.waitFor(() => expect(f.photos.read).toHaveBeenCalledOnce());
    f.workspace.set({ id: 'workspace-b', archived_at: null });
    finish(f.photo);
    await expect(task).rejects.toThrow('Kontofreigabe');
    expect(f.create).not.toHaveBeenCalled();
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
    f.workspace.set({ id: 'workspace-a', archived_at: null });
    expect(f.operations.entries()[0].state).toBe('error');
  });
  it('nimmt denselben Artikel während der Vorbereitung nicht doppelt an', async () => {
    const f = setup();
    let finish!: (value: Blob) => void;
    f.photos.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const first = f.service.start(f.input);
    await vi.waitFor(() => expect(f.photos.read).toHaveBeenCalledOnce());
    await expect(f.service.start(f.input)).rejects.toThrow('nicht verfügbar');
    finish(f.photo);
    await first;
    expect(f.create).toHaveBeenCalledOnce();
    expect(f.jobs.enqueue).toHaveBeenCalledOnce();
  });
  it.each([false, true])(
    'erhält fehlende Beschreibung und bewusst geleerte Beschreibung getrennt (bekannt: %s)',
    async (known) => {
      const f = setup();
      const task = f.service.start({
        ...f.input,
        entry: { ...f.input.entry, listingContent: undefined, text: null },
        description: '',
        descriptionKnown: known,
      });
      if (known) {
        await expect(task).rejects.toThrow('Beschreibung');
        expect(f.jobs.enqueue).not.toHaveBeenCalled();
      } else {
        await task;
        expect(f.create.mock.calls[0][1].description).toBe('Sehr gut erhalten.');
      }
      expect(f.read).toHaveBeenCalledOnce();
    },
  );
  it.each(['runtime', 'permission', 'existing'])(
    'umgeht keine bestehende Veröffentlichungsgrenze: %s',
    async (blocker) => {
      const f = setup();
      if (blocker === 'runtime')
        f.runtime.available.mockResolvedValueOnce({
          available: true,
          readOnly: true,
          listingPublishingEnabled: true,
        });
      if (blocker === 'permission') {
        f.jobs.readPermission.mockResolvedValueOnce({ allowed: false, executionMode: 'cloud' });
        f.jobs.approve.mockResolvedValueOnce({ allowed: false, executionMode: 'cloud' });
      }
      if (blocker === 'existing') f.jobs.list.mockResolvedValueOnce([{ state: 'writing' }]);
      await expect(f.service.start(f.input)).rejects.toThrow();
      expect(f.jobs.enqueue).not.toHaveBeenCalled();
      expect(f.operations.entries()[0].state).toBe('error');
    },
  );
  it('stoppt bei verändertem Fotobestand vor einem Zuschnitt am falschen Relist-Foto', async () => {
    const f = setup();
    await expect(
      f.service.start({
        ...f.input,
        photoKeys: ['titel', 'detail'],
        photoOptions: {
          resize: null,
          crops: { detail: { x: 0.1, y: 0, width: 0.5, height: 1, rotation: 0 } },
        },
      }),
    ).rejects.toThrow('Originalfotos haben sich geändert');
    expect(f.renderDraftCrop).not.toHaveBeenCalled();
    expect(f.upload).not.toHaveBeenCalled();
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
  });
  it('speichert beim Relisten den Zuschnitt mit Maske im JPEG und ordnet die übrigen Regler der neuen Bild-ID zu', async () => {
    const f = setup();
    await f.service.start({
      ...f.input,
      photoKeys: ['temp-photo-1'],
      photoOptions: {
        resize: 1600,
        filter: 'natural',
        crops: {
          'temp-photo-1': { x: 0.1, y: 0.1, width: 0.8, height: 0.8, rotation: 90 },
        },
        adjustments: {
          exposure: 10,
          contrast: 5,
          warmth: 0,
          saturation: 0,
          sharpness: 15,
          denoise: 0,
          straighten: 0,
          flipX: false,
        },
        photoAdjustments: {
          'temp-photo-1': {
            exposure: 20,
            contrast: 10,
            warmth: 8,
            saturation: 4,
            sharpness: 30,
            denoise: 10,
            straighten: -1.5,
            flipX: true,
          },
        },
        backgroundCalm: {
          'temp-photo-1': {
            maskId: '88888888-8888-4888-8888-888888888888',
            strength: 75,
          },
        },
      },
    });
    expect(f.renderDraftCrop).toHaveBeenCalledExactlyOnceWith(
      expect.any(File),
      { x: 0.1, y: 0.1, width: 0.8, height: 0.8, rotation: 90 },
      f.input.entry.workspaceId,
      { maskId: '88888888-8888-4888-8888-888888888888', strength: 75 },
    );
    expect(f.upload).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.any(File),
      undefined,
    );
    expect(await f.upload.mock.calls[0]![1].text()).toBe('beschnitten');
    expect(f.saveOptions).toHaveBeenCalledWith(expect.anything(), {
      resize: 1600,
      filter: 'natural',
      crops: {},
      adjustments: {
        exposure: 10,
        contrast: 5,
        warmth: 0,
        saturation: 0,
        sharpness: 15,
        denoise: 0,
        straighten: 0,
        flipX: false,
      },
      photoAdjustments: {
        '2': {
          exposure: 20,
          contrast: 10,
          warmth: 8,
          saturation: 4,
          sharpness: 30,
          denoise: 10,
          straighten: -1.5,
          flipX: true,
        },
      },
    });
  });

  it('veröffentlicht ein Inserat eines gesperrten Kontos als neues Inserat auf einem gewählten aktiven Zielkonto', async () => {
    const f = setup();
    const bannedSource: MarketplaceConnection = {
      ...f.account,
      accountBanned: true,
      accountBannedAt: '2026-12-06T12:00:00Z',
    };
    const activeTarget: MarketplaceConnection = {
      ...f.account,
      connectionId: 'account-b',
      externalAccountId: '456',
      displayName: 'Zweitkonto',
      accountBanned: false,
    };
    f.connections.set([bannedSource, activeTarget]);
    f.jobs.enqueue.mockImplementationOnce(async (current: VintedListingDraft) => ({
      ...f.acceptedJob(current),
      connectionId: activeTarget.connectionId,
      externalAccountId: activeTarget.externalAccountId!,
      relistExternalId: null,
      relistDelaySeconds: 0,
    }));

    await f.service.start({
      ...f.input,
      account: activeTarget,
      delaySeconds: 300,
    });

    expect(f.read).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.createNew).toHaveBeenCalledWith(
      'workspace-a',
      expect.objectContaining({ title: f.input.title }),
      'account-b',
      f.input.requestId,
      undefined,
      undefined,
    );
    expect(f.jobs.readPermission).toHaveBeenCalledWith('workspace-a', 'account-b');
    expect(f.jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'account-b', relistExternalId: null }),
      expect.objectContaining({
        relistDelaySeconds: 0,
        schedule: expect.objectContaining({ latePolicy: 'pause_after_30_minutes' }),
      }),
    );
    expect(f.operations.acceptedRelistings()).toEqual([]);
  });

  it('ersetzt Relisting-Fotos bei direkt übernommenen KI-Bildern ohne backgroundReplacements-Überlagerung', async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('File', NodeFile);
    try {
      const f = setup();
      const replaced = new NodeFile(['ki-ersetztes-foto'], 'photo-1.png', {
        type: 'image/png',
      }) as unknown as File;
      await f.service.start({
        ...f.input,
        photoKeys: ['original-key'],
        replacedPhotos: { 'original-key': replaced },
        backgroundSourceDigests: { 'original-key': await vintedListingPhotoDigest(f.photo) },
      });

      expect(f.upload).toHaveBeenCalledOnce();
      expect(await f.upload.mock.calls[0][1].text()).toBe('ki-ersetztes-foto');
      expect(f.saveOptions).toHaveBeenCalledWith(expect.anything(), {
        border: 'small',
        crops: {},
        filter: 'soft',
        resize: 1200,
      });
      expect(f.saveOptions.mock.calls[0]?.[1].backgroundReplacements).toBeUndefined();
      expect(f.jobs.enqueue).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
