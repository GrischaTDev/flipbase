import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { SupabaseService } from '../../../../../../core/services/supabase.service';
import { VintedBrandSearchService } from '../../../../../../core/services/vinted-brand-search.service';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { AiFeatureBandComponent } from '../../../../shared/components/ai-feature-band/ai-feature-band.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ModalDialogDirective } from '../../../../../../shared/directives/modal-dialog.directive';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import {
  VintedListingAiService,
  type ListingAiInput,
  type ListingAiPatch,
} from '../../services/vinted-listing-ai.service';
import { VintedListingPhotoSourceService } from '../../../photos/services/vinted-listing-photo-source.service';
import { VintedListingAiComponent } from './vinted-listing-ai.component';

const invokeMock = vi.fn();
const readPhotoMock = vi.fn();
const searchBrandMock = vi.fn();
const loadCategoryFieldsMock = vi.fn();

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
      type: VintedListingAiComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-ai/vinted-listing-ai.component.ts',
    },
    {
      type: AiFeatureBandComponent,
      path: 'src/app/features/marketplaces/shared/components/ai-feature-band/ai-feature-band.component.ts',
    },
    {
      type: ButtonComponent,
      path: 'src/app/shared/components/button/button.component.ts',
    },
    {
      type: CustomCheckboxComponent,
      path: 'src/app/shared/components/custom-checkbox/custom-checkbox.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: ModalDialogDirective,
      path: 'src/app/shared/directives/modal-dialog.directive.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
  loadCategoryFieldsMock.mockResolvedValue(null);
  searchBrandMock.mockResolvedValue([]);
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: { client: { functions: { invoke: invokeMock } } } },
      { provide: VintedListingPhotoSourceService, useValue: { read: readPhotoMock } },
      { provide: VintedBrandSearchService, useValue: { search: searchBrandMock } },
      { provide: VintedCategoryFieldStore, useValue: { load: loadCategoryFieldsMock } },
    ],
  });
});

function createInput(overrides: Partial<ListingAiInput> = {}): ListingAiInput {
  return {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    mode: 'complete',
    content: emptyVintedListingContent(),
    photos: [],
    photoScope: null,
    categories: [],
    connectionId: null,
    ...overrides,
  };
}

describe('VintedListingAiComponent & VintedListingAiService', () => {
  it('rendert als Block, damit der Kartenabstand zum Inserats-Check greift, und legt die Buttons aufs KI-Band', () => {
    const fixture = TestBed.createComponent(VintedListingAiComponent);
    const root = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('source', createInput());
    fixture.detectChanges();

    // Ein Inline-Element ignoriert den margin-block-end aus space-y-4 der Seitenleiste.
    expect(root.classList).toContain('block');
    const band = root.querySelector('[data-ai-feature-band]');
    expect(band?.querySelectorAll('button')).toHaveLength(2);
  });

  it('zeigt im complete-Modus „Inserat mit KI vervollständigen“ und erlaubt auch reinen Text als Anhaltspunkt', async () => {
    invokeMock.mockResolvedValue({
      data: {
        suggestion: {
          title: 'Burberry Vintage Kaschmirschal Rosa Kariert',
          description: 'Weicher Kaschmirschal.\n\n🎨 Farbe: Rosa\n\n#Burberry',
          category: '',
          brand: '',
          size: '',
          color: '',
          material: '',
        },
      },
      error: null,
    });
    const fixture = TestBed.createComponent(VintedListingAiComponent);
    const root = fixture.nativeElement as HTMLElement;
    const applied: ListingAiPatch[] = [];
    fixture.componentInstance.applied.subscribe((patch) => applied.push(patch));

    fixture.componentRef.setInput('source', createInput());
    fixture.componentRef.setInput('scope', 'scope-1');
    fixture.detectChanges();

    const trigger = root.querySelector<HTMLButtonElement>('button');
    expect(trigger?.textContent).toContain('Inserat mit KI vervollständigen');
    expect(trigger?.disabled).toBe(true);

    fixture.componentRef.setInput(
      'source',
      createInput({
        content: { ...emptyVintedListingContent(), title: 'Burberry Schal' },
      }),
    );
    fixture.detectChanges();
    expect(trigger?.disabled).toBe(false);

    trigger?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(invokeMock).toHaveBeenCalledWith(
      'vinted-listing-ai',
      expect.objectContaining({
        body: expect.objectContaining({ action: 'complete', photos: [] }),
      }),
    );
    expect(root.textContent).toContain('Burberry Vintage Kaschmirschal Rosa Kariert');
    expect(readPhotoMock).not.toHaveBeenCalled();

    const acceptBtn = [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (btn) => btn.textContent?.includes('Übernehmen'),
    );
    acceptBtn?.click();
    fixture.detectChanges();
    expect(applied).toEqual([
      {
        title: 'Burberry Vintage Kaschmirschal Rosa Kariert',
        description: 'Weicher Kaschmirschal.\n\n🎨 Farbe: Rosa\n\n#Burberry',
      },
    ]);
  });

  it('optimiert vorbefüllte Vorlagen statt „keine Ergänzungen“ zu melden und erlaubt einzelne Felder abzuwählen', async () => {
    invokeMock.mockResolvedValue({
      data: {
        suggestion: {
          title: 'Vintage Nike Golf Pullover Herren Beige Gr. S',
          description: 'Frisch formulierter Text.\n\n📏 Größe: S\n\n#NikeGolf #Nike',
          category: '',
          brand: '',
          size: '',
          color: '',
          material: '',
        },
      },
      error: null,
    });
    const fixture = TestBed.createComponent(VintedListingAiComponent);
    const root = fixture.nativeElement as HTMLElement;
    const applied: ListingAiPatch[] = [];
    fixture.componentInstance.applied.subscribe((patch) => applied.push(patch));

    fixture.componentRef.setInput(
      'source',
      createInput({
        mode: 'optimize',
        content: {
          ...emptyVintedListingContent(),
          title: 'Nike Golf Vintage Pullover Herren Beige S',
          description: 'Alter Text.\n\n📏 Größe: S\n\n#Nike #NikeGolf',
          categoryId: 2,
          categoryLabel: 'Pullover',
          brandId: 1,
          brandLabel: 'Nike',
          sizeLabel: 'S',
          colorLabels: ['Beige'],
          materialLabels: ['Wolle'],
        },
      }),
    );
    fixture.componentRef.setInput('scope', 'scope-2');
    fixture.detectChanges();

    const trigger = root.querySelector<HTMLButtonElement>('button');
    expect(trigger?.textContent).toContain('Inserat mit KI optimieren');
    trigger?.click();
    fixture.detectChanges();
    expect(invokeMock).not.toHaveBeenCalled();

    const notes = root.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!;
    notes.value = '  Kleiner Fleck am Saum.  ';
    notes.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const optimize = [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (btn) => btn.textContent?.trim() === 'Optimieren',
    );
    optimize?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(invokeMock).toHaveBeenCalledWith(
      'vinted-listing-ai',
      expect.objectContaining({
        body: expect.objectContaining({
          action: 'optimize',
          photos: [],
          articleNotes: 'Kleiner Fleck am Saum.',
        }),
      }),
    );
    expect(root.textContent).toContain('Vintage Nike Golf Pullover Herren Beige Gr. S');
    expect(root.textContent).not.toContain('keine abweichenden Vorschläge');

    // Titel abwählen, nur Beschreibung übernehmen
    const checkboxes = root.querySelectorAll<HTMLButtonElement>(
      '[role="dialog"] app-custom-checkbox button',
    );
    expect(checkboxes.length).toBe(2);
    checkboxes[0]?.click();
    fixture.detectChanges();

    const acceptBtn = [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (btn) => btn.textContent?.includes('Übernehmen'),
    );
    acceptBtn?.click();
    fixture.detectChanges();

    expect(applied).toEqual([
      {
        description: 'Frisch formulierter Text.\n\n📏 Größe: S\n\n#NikeGolf #Nike',
      },
    ]);
  });

  it('füllt ein neues Inserat aus Fotos bis hin zu Zustand, Größe und zwei Farben', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 1, height: 1, close: vi.fn() }),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,x');
    readPhotoMock.mockResolvedValue(new Blob());
    const choices = (field: string, labels: string[]) => ({
      field,
      sizeGroupId: null,
      choices: labels.map((label, index) => ({
        id: index + 1,
        label,
        selected: false,
        disabled: false,
        sizeGroupId: null,
      })),
    });
    loadCategoryFieldsMock.mockResolvedValue({
      categoryId: 2,
      fields: [
        choices('size', ['S / 36 / 8', 'M / 38 / 10', 'L / 40 / 12']),
        choices('condition', ['Neu, mit Etikett', 'Sehr gut', 'Gut']),
        choices('color', ['Schwarz', 'Weiß', 'Bunt']),
        choices('material', ['Baumwolle', 'Kaschmir']),
        choices('accessory_department', ['Damen', 'Herren']),
      ],
      unknownFields: [],
      acceptedPhotoMimeTypes: ['image/jpeg'],
      titleMaxLength: 100,
      descriptionMaxLength: 2000,
    });
    invokeMock.mockResolvedValue({
      data: {
        suggestion: {
          title: 'Jacke',
          description: 'Jacke mit Kragen.',
          category: 'Damen > Kleidung > Jacken',
          brand: '',
          audience: 'Unisex',
          size: 'M',
          condition: 'Neu mit Etikett',
          color: 'Schwarz, Mehrfarbig',
          material: '100 % Cashmere, Unbekanntfaser',
        },
      },
      error: null,
    });
    const category = (id: number, path: string) => ({ id, parentId: 1, title: 'Jacken', path });
    const patch = await TestBed.runInInjectionContext(() => new VintedListingAiService()).suggest(
      createInput({
        photos: Array.from({ length: 12 }, (_, index) => ({
          originalPreviewUrl: `blob:${index + 1}`,
        })) as unknown as ListingAiInput['photos'],
        categories: [
          category(2, 'Damen > Kleidung > Jacken'),
          category(3, 'Herren > Kleidung > Jacken'),
          category(4, 'Sport > Jacken'),
          category(5, 'Modeaccessoires > Tücher & Schals'),
        ],
      }),
      new AbortController().signal,
    );

    expect(invokeMock.mock.calls[0][1].body.categoryChoices).toEqual([
      'Damen > Kleidung > Jacken',
      'Herren > Kleidung > Jacken',
      'Modeaccessoires > Tücher & Schals',
    ]);
    // Etikettfotos stehen oft am Ende und dürfen nicht abgeschnitten werden.
    expect(readPhotoMock.mock.calls.map(([source]) => source)).toEqual(
      [1, 2, 3, 4, 9, 10, 11, 12].map((index) => `blob:${index}`),
    );
    expect(patch).toEqual(
      expect.objectContaining({
        category: expect.objectContaining({ id: 2 }),
        size: 'M / 38 / 10',
        condition: 'Neu, mit Etikett',
        color: 'Schwarz, Bunt',
        material: 'Kaschmir',
        department: { id: 1, label: 'Damen' },
      }),
    );
  });
});
