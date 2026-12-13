import '@angular/compiler';
import { signal } from '@angular/core';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import {
  VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
  type VintedMediaAsset,
} from '../../models/vinted-media-library';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedMediaLibraryComponent } from './vinted-media-library.component';

let restore: (() => void) | undefined;

beforeAll(async () => {
  const resourceFiles = new Map(
    [...globSync('src/app/**/*.{html,scss}')].map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  restore = await prepareMarketplaceRendering([
    {
      type: VintedMediaLibraryComponent,
      path: 'src/app/features/marketplaces/components/vinted-media-library/vinted-media-library.component.ts',
    },
    {
      type: ButtonComponent,
      path: 'src/app/shared/components/button/button.component.ts',
    },
    {
      type: CardComponent,
      path: 'src/app/shared/components/card/card.component.ts',
    },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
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
});
