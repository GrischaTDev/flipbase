import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../../../shared/components/entry-page-layout/entry-page-layout.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import {
  emptyVintedListingPhotoAdjustment,
  emptyVintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import { VintedListingPhotoSourceService } from '../../services/vinted-listing-photo-source.service';
import { VintedPhotoBackgroundMaskService } from '../../services/vinted-photo-background-mask.service';
import { VintedPhotoTryonService } from '../../services/vinted-photo-tryon.service';
import { VintedListingPhotoPreviewComponent } from '../../../listings/components/vinted-listing-editor/vinted-listing-photo-preview.component';
import { VintedPhotoStudioComponent } from './vinted-photo-studio.component';
import { VintedPhotoStudioLightboxComponent } from './vinted-photo-studio-lightbox.component';
import { VintedPhotoStudioTryonComponent } from './vinted-photo-studio-tryon.component';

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
      type: VintedPhotoStudioComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-studio.component.ts',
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
      type: CustomSelectComponent,
      path: 'src/app/shared/components/custom-select/custom-select.component.ts',
    },
    {
      type: EntryPageLayoutComponent,
      path: 'src/app/shared/components/entry-page-layout/entry-page-layout.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: VintedListingPhotoPreviewComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-editor/vinted-listing-photo-preview.component.ts',
    },
    {
      type: VintedPhotoStudioLightboxComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-studio-lightbox.component.ts',
    },
    {
      type: VintedPhotoStudioTryonComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-studio-tryon.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [
      { provide: VintedListingPhotoSourceService, useValue: { read: vi.fn() } },
      { provide: VintedPhotoBackgroundMaskService, useValue: { readMask: vi.fn() } },
      { provide: VintedListingImageService, useValue: { readBackgroundReplacement: vi.fn() } },
      { provide: VintedPhotoTryonService, useValue: { listTemplates: vi.fn(async () => []) } },
    ],
  });
});

function createImage(key: string): ListingImageDraft {
  return {
    key,
    storagePath: null,
    file: new File([new Uint8Array([1, 2, 3])], `${key}.jpg`, { type: 'image/jpeg' }),
    fileName: `${key}.jpg`,
    previewUrl: `blob:${key}`,
  };
}

describe('VintedPhotoStudioComponent', () => {
  it('wechselt zwischen Hintergrund- und Optik-Tab und meldet Benutzeraktionen weiter', () => {
    const photo = createImage('photo-1');
    const fixture = TestBed.createComponent(VintedPhotoStudioComponent);
    const closed = vi.fn();
    const rotated = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    fixture.componentInstance.rotate90.subscribe(rotated);

    fixture.componentRef.setInput('images', [photo]);
    fixture.componentRef.setInput('selectedPhoto', photo);
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.componentRef.setInput('readPhoto', vi.fn());
    fixture.componentRef.setInput('photoOptions', emptyVintedListingPhotoOptions());
    fixture.componentRef.setInput('activePhotoAdjustment', emptyVintedListingPhotoAdjustment());
    fixture.componentRef.setInput('canAdjustSelectedPhoto', true);
    fixture.componentRef.setInput('canAdjustPhotoTarget', true);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const preview = root.querySelector('app-vinted-listing-photo-preview');
    const toolbox = root.querySelector('[role="tablist"]')?.closest('app-card');
    expect(preview?.closest('app-card')).not.toBe(toolbox);
    expect(root.querySelector('#vinted-photo-studio-panel-background')).not.toBeNull();
    expect(toolbox?.querySelector('#vinted-photo-studio-panel-background')).not.toBeNull();
    expect(root.querySelector('#vinted-photo-studio-panel-adjust')).toBeNull();
    expect(toolbox?.textContent).not.toContain('Untergrund glätten');
    expect(
      [...root.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim()),
    ).toEqual(['KI-Hintergrund', 'KI-Tragebild', 'Optik']);

    root.querySelector<HTMLButtonElement>('#vinted-photo-studio-tab-adjust')?.click();
    fixture.detectChanges();

    expect(root.querySelector('#vinted-photo-studio-panel-adjust')).not.toBeNull();
    const adjustments = root.querySelector('#vinted-photo-studio-panel-adjust')!;
    expect(adjustments.textContent).not.toContain('Untergrund glätten');
    expect(adjustments.textContent).not.toContain('Glätten (KI)');
    expect(adjustments.textContent).not.toContain('Alle Fotos glätten');
    expect(adjustments.textContent).toContain('Licht & Farbe');
    expect(adjustments.textContent).toContain('Details & Ausrichtung');
    expect(root.querySelector('app-vinted-listing-photo-preview')).toBe(preview);
    const rotateButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('90° drehen'),
    );
    expect(rotateButton).toBeDefined();
    rotateButton?.click();
    expect(rotated).toHaveBeenCalledTimes(1);
    expect(adjustments.textContent).toContain('Zuschneiden');

    root.querySelector<HTMLButtonElement>('#vinted-photo-studio-tab-tryon')?.click();
    fixture.detectChanges();
    expect(root.querySelector('#vinted-photo-studio-panel-tryon')).not.toBeNull();

    const backButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Fertig & zurück'),
    );
    expect(backButton).toBeDefined();
    backButton?.click();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('öffnet die Hauptvorschau im Vollbild und startet bei bearbeiteten Bildern direkt im Vergleich', () => {
    const photo = createImage('photo-1');
    const fixture = TestBed.createComponent(VintedPhotoStudioComponent);
    fixture.componentRef.setInput('images', [photo]);
    fixture.componentRef.setInput('selectedPhoto', photo);
    fixture.componentRef.setInput('workspaceId', 'ws-1');
    fixture.componentRef.setInput('readPhoto', vi.fn());
    fixture.componentRef.setInput('photoOptions', emptyVintedListingPhotoOptions());
    fixture.componentRef.setInput('activePhotoAdjustment', emptyVintedListingPhotoAdjustment());
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const openPreviewBtn = root.querySelector<HTMLButtonElement>(
      'app-vinted-listing-photo-preview button[aria-label="Vorschau im Vollbild öffnen"]',
    );
    expect(openPreviewBtn).not.toBeNull();
    openPreviewBtn!.click();
    fixture.detectChanges();

    expect(root.querySelector('app-vinted-photo-studio-lightbox')).not.toBeNull();
    expect(root.querySelector('[data-lightbox-compare-toggle]')).toBeNull();

    root
      .querySelector<HTMLButtonElement>('app-vinted-photo-studio-lightbox button.fb-modal-close')
      ?.click();
    fixture.detectChanges();
    expect(root.querySelector('app-vinted-photo-studio-lightbox')).toBeNull();

    // Nach einer Bearbeitung (z. B. erzeugtem Bild) öffnet das Vollbild direkt mit aktivem Vergleich.
    fixture.componentInstance['openPreviewLightbox']({
      photo,
      previewUrl: 'blob:edited-1',
      originalUrl: 'blob:photo-1',
      hasModification: true,
      viewMode: 'edited',
    });
    fixture.detectChanges();

    const compareButton = root.querySelector<HTMLButtonElement>(
      '[data-lightbox-compare-toggle] button',
    );
    expect(compareButton?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('#vinted-studio-lightbox-compare-slider')).not.toBeNull();
  });
});
