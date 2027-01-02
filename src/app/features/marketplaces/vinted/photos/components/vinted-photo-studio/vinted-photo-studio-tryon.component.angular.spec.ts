import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { VintedListingPhotoSourceService } from '../../services/vinted-listing-photo-source.service';
import { VintedPhotoTryonService } from '../../services/vinted-photo-tryon.service';
import { VintedPhotoStudioTryonComponent } from './vinted-photo-studio-tryon.component';

const listTemplatesMock = vi.fn();
const generateTryonMock = vi.fn();
const downloadTemplateMock = vi.fn();
const saveTemplateMock = vi.fn();
const deleteTemplateMock = vi.fn();
const readPhotoMock = vi.fn();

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
      type: VintedPhotoStudioTryonComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-studio-tryon.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    { type: CardComponent, path: 'src/app/shared/components/card/card.component.ts' },
    {
      type: CustomCheckboxComponent,
      path: 'src/app/shared/components/custom-checkbox/custom-checkbox.component.ts',
    },
    {
      type: CustomSelectComponent,
      path: 'src/app/shared/components/custom-select/custom-select.component.ts',
    },
    {
      type: FormFieldComponent,
      path: 'src/app/shared/components/form-field/form-field.component.ts',
    },
    {
      type: TextFieldComponent,
      path: 'src/app/shared/components/text-field/text-field.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

beforeEach(() => {
  vi.clearAllMocks();
  listTemplatesMock.mockResolvedValue([
    {
      id: 'tpl-1',
      workspaceId: 'ws-1',
      name: 'Regenmantel draußen – Schal',
      garmentSlot: 'scarf',
      framing: 'upper_body',
      style: 'female',
      setting: 'minimal_outdoor',
      notes: '',
      storagePath: 'ws-1/tpl-1.png',
      mimeType: 'image/png',
      byteSize: 1234,
      previewUrl: 'https://example.test/tpl-1.png',
      createdAt: '2026-12-07T10:00:00Z',
    },
  ]);
  readPhotoMock.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
  downloadTemplateMock.mockResolvedValue(
    new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' }),
  );
  generateTryonMock.mockResolvedValue(new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' }));

  TestBed.configureTestingModule({
    providers: [
      {
        provide: VintedPhotoTryonService,
        useValue: {
          listTemplates: listTemplatesMock,
          generateTryon: generateTryonMock,
          downloadTemplate: downloadTemplateMock,
          saveTemplate: saveTemplateMock,
          deleteTemplate: deleteTemplateMock,
        },
      },
      { provide: VintedListingPhotoSourceService, useValue: { read: readPhotoMock } },
    ],
  });
});

function createPhoto(): ListingImageDraft {
  const file = new File([new Uint8Array([1, 2, 3])], 'schal.jpg', { type: 'image/jpeg' });
  return {
    key: 'photo-1',
    storagePath: null,
    file,
    originalFile: file,
    fileName: 'schal.jpg',
    previewUrl: 'blob:schal',
  };
}

describe('VintedPhotoStudioTryonComponent', () => {
  it('sichert ein fertiges Tragebild sofort und ändert das Inserat erst bei der Übernahme', async () => {
    const fixture = TestBed.createComponent(VintedPhotoStudioTryonComponent);
    const added = vi.fn();
    const storeResult = vi.fn();
    fixture.componentInstance.photoAdded.subscribe(added);
    fixture.componentRef.setInput('storeResult', storeResult);
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.componentRef.setInput('selectedPhoto', createPhoto());
    fixture.componentRef.setInput('photoCount', 1);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[data-tryon-generate] button')!.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();

    expect(generateTryonMock).toHaveBeenCalledOnce();
    expect(storeResult).toHaveBeenCalledExactlyOnceWith({
      file: expect.any(Blob),
      source: 'ai_tryon',
      series: false,
    });
    expect(added).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-tryon-accept] button')!.click();
    expect(added).toHaveBeenCalledOnce();
    expect(storeResult).toHaveBeenCalledOnce();
  });

  it('fordert ein Spiegelselfie ohne Gesicht an und entfernt beim Verwerfen den Vorschauhinweis', async () => {
    const fixture = TestBed.createComponent(VintedPhotoStudioTryonComponent);
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.componentRef.setInput('selectedPhoto', createPhoto());
    fixture.componentRef.setInput('photoCount', 1);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('app-custom-checkbox button')!.click();
    root.querySelector<HTMLButtonElement>('[data-tryon-generate] button')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(generateTryonMock).toHaveBeenCalledWith(
      expect.objectContaining({ mirrorSelfie: true, style: 'headless' }),
    );
    expect(root.textContent).toContain('Prüfe die Vorschau');
    Array.from(root.querySelectorAll('button'))
      .find((button) => button.textContent.includes('Verwerfen'))!
      .click();
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Prüfe die Vorschau');
    expect(root.querySelector('[data-tryon-generate]')).not.toBeNull();
  });

  it('erstellt ein Tragebild über eine gespeicherte Vorlage und übernimmt es als zusätzliches Foto', async () => {
    const fixture = TestBed.createComponent(VintedPhotoStudioTryonComponent);
    const added: File[] = [];
    fixture.componentInstance.photoAdded.subscribe((file) => added.push(file));
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.componentRef.setInput('selectedPhoto', createPhoto());
    fixture.componentRef.setInput('photoCount', 1);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const templateModeBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find((btn) =>
      btn.textContent?.includes('Vorlagen'),
    );
    expect(templateModeBtn).toBeDefined();
    templateModeBtn?.click();
    fixture.detectChanges();

    expect(root.textContent).toContain('Regenmantel draußen – Schal');
    root.querySelector<HTMLButtonElement>('[data-tryon-generate] button')?.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();

    expect(downloadTemplateMock).toHaveBeenCalledWith('ws-1/tpl-1.png');
    expect(generateTryonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'ws-1',
        garmentSlot: 'scarf',
        templateBlob: expect.any(Blob),
      }),
    );

    const acceptBtn = root.querySelector<HTMLButtonElement>('[data-tryon-accept] button');
    expect(acceptBtn).not.toBeNull();

    const lightboxRequested = vi.fn();
    fixture.componentInstance.lightboxRequested.subscribe(lightboxRequested);
    const openLightboxBtn = root.querySelector<HTMLButtonElement>(
      'button[aria-label="KI-Tragebild im Vollbild vergleichen"]',
    );
    expect(openLightboxBtn).not.toBeNull();
    openLightboxBtn?.click();
    expect(lightboxRequested).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.lightboxItem()).toEqual(
      expect.objectContaining({
        label: 'KI-Tragebild',
        originalUrl: 'blob:schal',
      }),
    );

    acceptBtn?.click();
    fixture.detectChanges();

    expect(added).toHaveLength(1);
    expect(added[0]?.type).toBe('image/png');
  });
});
