import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { emptyVintedListingPhotoOptions } from '../../models/vinted-listing-photo-options';
import { measurePhotoColors } from '../../models/vinted-photo-color-match';
import { VintedPhotoColorSampleService } from '../../services/vinted-photo-color-sample.service';
import { VintedPhotoColorMatchComponent } from './vinted-photo-color-match.component';

let restore: (() => void) | undefined;
const shared = 'src/app/shared/components/';

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedPhotoColorMatchComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-color-match.component.ts',
    },
    { type: BadgeComponent, path: shared + 'badge/badge.component.ts' },
    { type: ButtonComponent, path: shared + 'button/button.component.ts' },
    {
      type: CustomCheckboxComponent,
      path: shared + 'custom-checkbox/custom-checkbox.component.ts',
    },
    { type: CustomSelectComponent, path: shared + 'custom-select/custom-select.component.ts' },
  ]);
});
afterAll(() => restore?.());

/** Farbverlauf vom Dunklen ins Helle mit einem Farbstich; 96 × 96 Bildpunkte. */
function colors(red: number, green: number, blue: number) {
  const pixels = new Uint8ClampedArray(96 * 96 * 4);
  for (let index = 0; index < 96 * 96; index++) {
    const light = 60 + (index % 96) * 1.4;
    pixels.set([light * red, light * green, light * blue, 255], index * 4);
  }
  return measurePhotoColors(pixels);
}

const image = (key: string) => ({ key, previewUrl: 'blob:' + key }) as ListingImageDraft;
const samples = { read: vi.fn(), preview: vi.fn() };
const readPhoto = vi.fn(async ({ key }: ListingImageDraft) => new Blob([key]));

beforeEach(() => {
  vi.clearAllMocks();
  samples.read.mockImplementation(async (photo: Blob) => ({
    base64: 'AA==',
    colors: (await photo.text()) === 'a' ? colors(1, 1, 1) : colors(1.08, 1, 0.86),
  }));
  samples.preview.mockResolvedValue('data:image/jpeg;base64,AA==');
  TestBed.configureTestingModule({
    providers: [{ provide: VintedPhotoColorSampleService, useValue: samples }],
  });
});
afterEach(() => TestBed.resetTestingModule());

function create(keys: readonly string[], options = emptyVintedListingPhotoOptions()) {
  const fixture = TestBed.createComponent(VintedPhotoColorMatchComponent);
  const matched = vi.fn();
  fixture.componentInstance.matched.subscribe(matched);
  fixture.componentRef.setInput('images', keys.map(image));
  fixture.componentRef.setInput('photoOptions', options);
  fixture.componentRef.setInput('selectedKey', 'a');
  fixture.componentRef.setInput('readPhoto', readPhoto);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const click = (label: string) =>
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === label)!
      .click();
  return { fixture, matched, root, click };
}

describe('Farben angleichen', () => {
  it('zeigt Vorher und Nachher und übernimmt erst auf Bestätigung nur ausgewählte Fotos', async () => {
    const { fixture, matched, root, click } = create(['a', 'b', 'c']);
    click('Angleichen');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelectorAll('li')).toHaveLength(2);
    });
    expect(root.querySelectorAll('img')).toHaveLength(4);
    // Beim Ansehen eines anderen Fotos bleiben Referenz und Vergleich stehen.
    fixture.componentRef.setInput('selectedKey', 'b');
    fixture.detectChanges();
    expect(fixture.componentInstance['referenceKey']()).toBe('a');
    expect(root.querySelectorAll('li')).toHaveLength(2);
    expect(matched).not.toHaveBeenCalled();
    fixture.componentInstance['toggle']('c', false);
    fixture.detectChanges();
    click('Übernehmen');
    expect(matched).toHaveBeenCalledOnce();
    const adjustments = matched.mock.calls[0]![0];
    expect(Object.keys(adjustments)).toEqual(['b']);
    // Das Foto ist gelblicher als die Referenz und muss deshalb kühler werden.
    expect(adjustments.b.warmth).toBeLessThan(0);
    fixture.detectChanges();
    expect(root.querySelectorAll('li')).toHaveLength(0);
  });

  it('verwirft Ergebnisse, sobald sich Regler während der Berechnung ändern', async () => {
    const { fixture, root, click } = create(['a', 'b']);
    let finish!: (value: string) => void;
    samples.preview.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    click('Angleichen');
    await vi.waitFor(() => expect(samples.preview).toHaveBeenCalled());
    fixture.componentRef.setInput('photoOptions', { resize: 1600, crops: {} });
    fixture.detectChanges();
    finish('data:image/jpeg;base64,AA==');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelectorAll('li')).toHaveLength(0);
  });

  it('meldet ein nicht ladbares Foto und lässt KI-Hintergründe aus', async () => {
    const { fixture, root, click } = create(['a', 'b']);
    readPhoto.mockRejectedValueOnce(new Error('offline'));
    click('Angleichen');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelector('[role="alert"]')?.textContent).toContain('nicht geladen');
    });
    fixture.componentRef.setInput('photoOptions', {
      resize: null,
      crops: {},
      backgroundReplacements: { b: 'asset' },
    });
    fixture.detectChanges();
    expect(root.querySelector('section')).toBeNull();
  });
});
