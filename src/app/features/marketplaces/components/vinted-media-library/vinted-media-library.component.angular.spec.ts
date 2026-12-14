import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import {
  VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
  type VintedMediaAsset,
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
  const sampleItems: readonly VintedMediaAsset[] = [
    {
      id: 'ai-1',
      workspaceId: 'ws-1',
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

  it('filtert zwischen KI-Bildern und eigenen Uploads und startet ein neues Inserat mit der Auswahl', async () => {
    const load = vi.fn().mockResolvedValue({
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
        { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-1' }) } },
        { provide: MarketplaceAccountStore, useValue: { canManage: signal(true) } },
        {
          provide: VintedMediaLibraryService,
          useValue: { load, stageForNewListing, save: vi.fn(), removeMany: vi.fn() },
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

  it('zeigt im Auswahldialog die Herkunft und behält die gewählte Bildreihenfolge', async () => {
    const items = [{ ...sampleItems[0], source: 'ai_tryon' }, sampleItems[1]];
    const load = vi.fn().mockResolvedValue({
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
      providers: [{ provide: VintedMediaLibraryService, useValue: { load } }],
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
});
