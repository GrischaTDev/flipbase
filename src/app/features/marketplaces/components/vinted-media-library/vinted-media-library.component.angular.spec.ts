import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { AuthService } from '../../../../core/services/auth.service';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import {
  VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
  type VintedMediaAsset,
  type VintedMediaFolder,
} from '../../models/vinted-media-library';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedMediaLibraryComponent } from './vinted-media-library.component';
import { VintedMediaPickerModalComponent } from './vinted-media-picker-modal.component';

let restore: (() => void) | undefined;

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedMediaLibraryComponent,
      path: 'src/app/features/marketplaces/components/vinted-media-library/vinted-media-library.component.ts',
    },
    {
      type: VintedMediaPickerModalComponent,
      path: 'src/app/features/marketplaces/components/vinted-media-library/vinted-media-picker-modal.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('VintedMediaLibraryComponent', () => {
  const previewApi = {
    previewUrls: async () => new Map(),
    cachedItems: (items: readonly VintedMediaAsset[]) => items,
  };
  const sampleFolders: readonly VintedMediaFolder[] = [
    {
      id: 'folder-ai-1',
      workspaceId: 'ws-1',
      kind: 'ai_listing',
      name: 'Carhartt Jacket M',
      createdAt: '2026-12-07T14:00:00Z',
      updatedAt: '2026-12-07T14:00:00Z',
    },
    {
      id: 'folder-up-1',
      workspaceId: 'ws-1',
      kind: 'custom',
      name: 'Flohmarkt Samstag',
      createdAt: '2026-12-07T13:00:00Z',
      updatedAt: '2026-12-07T13:00:00Z',
    },
  ];

  const sampleItems: readonly VintedMediaAsset[] = [
    {
      id: 'ai-1',
      workspaceId: 'ws-1',
      folderId: null,
      source: 'ai_background',
      label: 'Hoodie auf Bettwäsche',
      storagePath: 'ws-1/ai-1.webp',
      mimeType: 'image/webp',
      byteSize: 260_000,
      width: 1024,
      height: 1536,
      createdAt: '2026-12-07T14:00:00Z',
      previewUrl: 'https://cdn.test/ai-1.webp',
    },
    {
      id: 'up-1',
      workspaceId: 'ws-1',
      folderId: null,
      source: 'upload',
      label: 'jacke-original.webp',
      storagePath: 'ws-1/up-1.webp',
      mimeType: 'image/webp',
      byteSize: 180_000,
      width: 1200,
      height: 1600,
      createdAt: '2026-12-07T13:00:00Z',
      previewUrl: 'https://cdn.test/up-1.webp',
    },
  ];

  it('zeigt die erste Reihe vor den übrigen Signaturen und verwirft verspätete Daten nach Rechteentzug', async () => {
    const items = Array.from({ length: 50 }, (_, index) => ({
      ...sampleItems[1],
      id: String(index),
      previewUrl: '',
      storagePath: 'ws-1/' + index + '.webp',
      folderId: null,
    }));
    const canManage = signal(true);
    const load = vi.fn().mockResolvedValue({
      folders: [],
      items,
      usage: { usedBytes: 1, limitBytes: 2, totalCount: 50, aiCount: 0, uploadCount: 50 },
    });
    let finish!: (urls: Map<string, string>) => void;
    const previewUrls = vi
      .fn()
      .mockResolvedValueOnce(
        new Map(
          items.slice(0, 12).map((item) => [item.storagePath, 'https://cdn.test/' + item.id]),
        ),
      )
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    TestBed.configureTestingModule({
      imports: [VintedMediaLibraryComponent],
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-1' }) } },
        { provide: MarketplaceAccountStore, useValue: { canManage } },
        { provide: VintedMediaLibraryService, useValue: { ...previewApi, load, previewUrls } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(VintedMediaLibraryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(previewUrls.mock.calls[0][0]).toHaveLength(12);
    await previewUrls.mock.results[0].value;
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelectorAll('app-vinted-media-preview img')).toHaveLength(12);
    expect(root.querySelector('app-vinted-media-preview img')?.getAttribute('fetchpriority')).toBe(
      'high',
    );
    canManage.set(false);
    fixture.detectChanges();
    finish(new Map([[items[12].storagePath, 'https://cdn.test/late']]));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelectorAll('app-vinted-media-preview')).toHaveLength(0);
  });

  it('filtert zwischen KI-Bildern und eigenen Uploads und startet ein neues Inserat mit der Auswahl', async () => {
    const load = vi.fn().mockResolvedValue({
      folders: [],
      items: sampleItems,
      usage: {
        usedBytes: 440_000,
        limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
        totalCount: 2,
        aiCount: 1,
        uploadCount: 1,
      },
    });
    const stageForNewListing = vi.fn();
    const navigate = vi.fn().mockResolvedValue(true);

    TestBed.configureTestingModule({
      imports: [VintedMediaLibraryComponent],
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-1' }) } },
        { provide: MarketplaceAccountStore, useValue: { canManage: signal(true) } },
        {
          provide: VintedMediaLibraryService,
          useValue: { ...previewApi, load, stageForNewListing, save: vi.fn(), removeMany: vi.fn() },
        },
        { provide: ConfirmDialogService, useValue: { frage: vi.fn().mockResolvedValue(true) } },
        { provide: ToastService, useValue: { success: vi.fn(), info: vi.fn(), error: vi.fn() } },
        { provide: Router, useValue: { navigate } },
      ],
    });

    const fixture = TestBed.createComponent(VintedMediaLibraryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const badges = [...root.querySelectorAll('app-vinted-media-preview app-badge')];
    expect(badges.map((badge) => badge.textContent?.trim())).toEqual([
      'KI-Hintergrund',
      'Hochgeladen',
    ]);
    expect(root.textContent).toContain('500 MB');
    expect(root.textContent).toContain('Hoodie auf Bettwäsche');
    expect(root.textContent).toContain('jacke-original.webp');

    const filters = [
      ...root.querySelectorAll<HTMLButtonElement>('[aria-label="Mediathek filtern"] button'),
    ];
    const aiTab = filters.find((filter) => filter.textContent?.includes('KI-Bilder'));
    aiTab?.click();
    fixture.detectChanges();

    expect(root.textContent).toContain('Hoodie auf Bettwäsche');
    expect(root.textContent).not.toContain('jacke-original.webp');

    const selectButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Hoodie auf Bettwäsche'),
    );
    selectButton?.click();
    fixture.detectChanges();

    const createButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Inserat erstellen'),
    );
    createButton?.click();
    fixture.detectChanges();

    expect(stageForNewListing).toHaveBeenCalledWith([sampleItems[0]]);
    expect(navigate).toHaveBeenCalledWith(['/marketplaces/vinted/listings/new']);
  });

  it('zeigt Ordner mit 2x2-Vorschau, öffnet sie per Klick, verschiebt Bilder und entfernt Ordner ohne Bildverlust', async () => {
    const folderItems: readonly VintedMediaAsset[] = [
      { ...sampleItems[0]!, id: 'ai-f-1', folderId: 'folder-ai-1', label: 'Carhartt Studio 1' },
      { ...sampleItems[0]!, id: 'ai-f-2', folderId: 'folder-ai-1', label: 'Carhartt Studio 2' },
      { ...sampleItems[0]!, id: 'ai-f-3', folderId: 'folder-ai-1', label: 'Carhartt Studio 3' },
      { ...sampleItems[0]!, id: 'ai-f-4', folderId: 'folder-ai-1', label: 'Carhartt Studio 4' },
      { ...sampleItems[0]!, id: 'ai-f-5', folderId: 'folder-ai-1', label: 'Carhartt Studio 5' },
      { ...sampleItems[1]!, id: 'up-loose', folderId: null, label: 'einzel-hose.webp' },
    ];
    const load = vi.fn().mockResolvedValue({
      folders: sampleFolders,
      items: folderItems,
      usage: {
        usedBytes: 1_200_000,
        limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
        totalCount: folderItems.length,
        aiCount: 5,
        uploadCount: 1,
      },
    });
    const moveManyToFolder = vi.fn().mockResolvedValue(undefined);
    const deleteFolder = vi.fn().mockResolvedValue(undefined);
    const confirmFrage = vi.fn().mockResolvedValue(true);

    TestBed.configureTestingModule({
      imports: [VintedMediaLibraryComponent],
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-1' }) } },
        { provide: MarketplaceAccountStore, useValue: { canManage: signal(true) } },
        {
          provide: VintedMediaLibraryService,
          useValue: {
            ...previewApi,
            load,
            stageForNewListing: vi.fn(),
            save: vi.fn(),
            removeMany: vi.fn(),
            createFolder: vi.fn(),
            renameFolder: vi.fn(),
            deleteFolder,
            moveManyToFolder,
          },
        },
        { provide: ConfirmDialogService, useValue: { frage: confirmFrage } },
        { provide: ToastService, useValue: { success: vi.fn(), info: vi.fn(), error: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });

    const fixture = TestBed.createComponent(VintedMediaLibraryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Carhartt Jacket M');
    expect(root.textContent).toContain('Flohmarkt Samstag');
    expect(root.textContent).toContain('+1');
    expect(root.textContent).toContain('einzel-hose.webp');
    expect(root.textContent).not.toContain('Carhartt Studio 1');

    // KI-Ordner öffnen zeigt enthaltene Bilder und Breadcrumb
    const openAiFolder = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Ordner Carhartt Jacket M öffnen"]',
    );
    openAiFolder?.click();
    fixture.detectChanges();

    expect(root.textContent).toContain('Carhartt Studio 1');
    expect(root.textContent).toContain('Carhartt Studio 5');
    expect(root.textContent).not.toContain('einzel-hose.webp');

    // Zurück zur Hauptebene
    const backBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Mediathek'),
    );
    backBtn?.click();
    fixture.detectChanges();

    // Loses Bild auswählen und in einen Ordner verschieben
    const looseBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('einzel-hose.webp'),
    );
    looseBtn?.click();
    fixture.detectChanges();

    const moveBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('In Ordner verschieben'),
    );
    moveBtn?.click();
    fixture.detectChanges();

    const targetFolderBtn = [
      ...root.querySelectorAll<HTMLButtonElement>('button[data-shared-ui-exception="menu-item"]'),
    ].find((button) => button.textContent?.includes('Flohmarkt Samstag'));
    targetFolderBtn?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(moveManyToFolder).toHaveBeenCalledWith('ws-1', ['up-loose'], 'folder-up-1');

    // Eigenen Ordner entfernen
    const deleteFolderBtn = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Ordner entfernen"]',
    );
    deleteFolderBtn?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(confirmFrage).toHaveBeenCalledOnce();
    expect(deleteFolder).toHaveBeenCalledWith('ws-1', 'folder-up-1');
  });

  it('zeigt im Auswahldialog die Herkunft und behält die gewählte Bildreihenfolge', async () => {
    const items = [{ ...sampleItems[0], source: 'ai_tryon' }, sampleItems[1]];
    const load = vi.fn().mockResolvedValue({
      folders: [],
      items,
      usage: {
        usedBytes: 440_000,
        limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
        totalCount: 2,
        aiCount: 1,
        uploadCount: 1,
      },
    });
    TestBed.configureTestingModule({
      imports: [VintedMediaPickerModalComponent],
      providers: [{ provide: VintedMediaLibraryService, useValue: { ...previewApi, load } }],
    });
    const fixture = TestBed.createComponent(VintedMediaPickerModalComponent);
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const previews = [...root.querySelectorAll('app-vinted-media-preview')];
    expect(
      previews.map((preview) => preview.querySelector('app-badge')?.textContent?.trim()),
    ).toEqual(['KI-Tragebild', 'Hochgeladen']);
    expect(previews.map((preview) => preview.querySelector('img')?.alt)).toEqual(
      items.map((item) => item.label),
    );

    const buttons = root.querySelectorAll<HTMLButtonElement>(
      'button[data-shared-ui-exception="media-thumbnail"]',
    );
    buttons[1].click();
    buttons[0].click();
    fixture.detectChanges();
    expect(
      previews.map((preview) => preview.querySelector('[aria-hidden="true"]')?.textContent?.trim()),
    ).toEqual(['2', '1']);
  });

  it('unterstützt Ordner im Auswahldialog und behält die Auswahlreihenfolge über Ordner hinweg', async () => {
    const items: readonly VintedMediaAsset[] = [
      { ...sampleItems[0]!, id: 'ai-in-folder', folderId: 'folder-ai-1', label: 'Studio Titel' },
      { ...sampleItems[1]!, id: 'up-loose', folderId: null, label: 'Upload Lose' },
    ];
    const load = vi.fn().mockResolvedValue({
      folders: [sampleFolders[0]!],
      items,
      usage: {
        usedBytes: 440_000,
        limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
        totalCount: 2,
        aiCount: 1,
        uploadCount: 1,
      },
    });
    TestBed.configureTestingModule({
      imports: [VintedMediaPickerModalComponent],
      providers: [{ provide: VintedMediaLibraryService, useValue: { ...previewApi, load } }],
    });
    const fixture = TestBed.createComponent(VintedMediaPickerModalComponent);
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const looseBtn = root.querySelector<HTMLButtonElement>(
      'button[data-shared-ui-exception="media-thumbnail"]',
    );
    looseBtn?.click();
    fixture.detectChanges();

    root
      .querySelector<HTMLButtonElement>('button[aria-label="Ordner Carhartt Jacket M öffnen"]')
      ?.click();
    fixture.detectChanges();

    const folderItemBtn = root.querySelector<HTMLButtonElement>(
      'button[data-shared-ui-exception="media-thumbnail"]',
    );
    folderItemBtn?.click();
    fixture.detectChanges();

    expect(root.textContent).toContain('2 von 20 gewählt');
    expect(
      root.querySelector('app-vinted-media-preview [aria-hidden="true"]')?.textContent?.trim(),
    ).toBe('2');
  });

  it('sendet den Ordner-Dialog ohne Seiten-Neuladen ab und legt den neuen Ordner an', async () => {
    const load = vi.fn().mockResolvedValue({
      folders: [],
      items: sampleItems,
      usage: {
        usedBytes: 440_000,
        limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
        totalCount: 2,
        aiCount: 1,
        uploadCount: 1,
      },
    });
    const createFolder = vi.fn().mockResolvedValue({
      id: 'folder-new',
      workspaceId: 'ws-1',
      kind: 'custom',
      name: 'Flohmarkt Sonntag',
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    });

    TestBed.configureTestingModule({
      imports: [VintedMediaLibraryComponent],
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-1' }) } },
        { provide: MarketplaceAccountStore, useValue: { canManage: signal(true) } },
        {
          provide: VintedMediaLibraryService,
          useValue: {
            ...previewApi,
            load,
            stageForNewListing: vi.fn(),
            save: vi.fn(),
            removeMany: vi.fn(),
            createFolder,
            renameFolder: vi.fn(),
            deleteFolder: vi.fn(),
            moveManyToFolder: vi.fn(),
          },
        },
        { provide: ConfirmDialogService, useValue: { frage: vi.fn().mockResolvedValue(true) } },
        { provide: ToastService, useValue: { success: vi.fn(), info: vi.fn(), error: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });

    const fixture = TestBed.createComponent(VintedMediaLibraryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const newFolderBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Neuer Ordner'),
    );
    newFolderBtn?.click();
    fixture.detectChanges();

    const form = root.querySelector<HTMLFormElement>('form#vinted-media-folder-form');
    const nameInput = form?.querySelector<HTMLInputElement>('input');
    const submitBtn = root.querySelector<HTMLButtonElement>(
      'button[type="submit"][form="vinted-media-folder-form"]',
    );
    expect(form).not.toBeNull();
    expect(nameInput).not.toBeNull();
    expect(submitBtn).not.toBeNull();
    expect(submitBtn!.disabled).toBe(true);

    nameInput!.value = 'Flohmarkt Sonntag';
    nameInput!.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(submitBtn!.disabled).toBe(false);

    const submitEvent = new Event('submit', { bubbles: true, cancelable: true });
    form!.dispatchEvent(submitEvent);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(submitEvent.defaultPrevented).toBe(true);
    expect(createFolder).toHaveBeenCalledWith('ws-1', 'Flohmarkt Sonntag', 'custom');
    expect(root.querySelector('form#vinted-media-folder-form')).toBeNull();
  });
});
