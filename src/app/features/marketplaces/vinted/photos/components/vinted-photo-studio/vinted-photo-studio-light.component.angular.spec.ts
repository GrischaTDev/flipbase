import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { emptyVintedListingPhotoOptions } from '../../models/vinted-listing-photo-options';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import {
  StudioLightUnavailableError,
  VintedPhotoStudioLightService,
} from '../../services/vinted-photo-studio-light.service';
import { VintedPhotoResultTilesComponent } from './vinted-photo-result-tiles.component';
import { VintedPhotoStudioLightComponent } from './vinted-photo-studio-light.component';

const relight = vi.fn();
const renderDraftCrop = vi.fn();
const image = (key: string, fileName = key + '.jpg'): ListingImageDraft => ({
  key,
  storagePath: null,
  file: new File([key], fileName, { type: 'image/jpeg' }),
  fileName,
  previewUrl: 'blob:' + key,
});
const lit = (name: string) => new File([name], name + '.jpg', { type: 'image/jpeg' });

let restore: (() => void) | undefined;
beforeAll(async () => {
  const resourceFiles = new Map(
    globSync('src/app/**/*.{html,scss}').map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  restore = await prepareMarketplaceRendering([
    {
      type: VintedPhotoStudioLightComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-studio-light.component.ts',
    },
    {
      type: VintedPhotoResultTilesComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-result-tiles.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: CustomSelectComponent,
      path: 'src/app/shared/components/custom-select/custom-select.component.ts',
    },
  ]);
});
afterAll(() => restore?.());

beforeEach(() => {
  vi.resetAllMocks();
  TestBed.configureTestingModule({
    providers: [
      { provide: VintedPhotoStudioLightService, useValue: { relight } },
      { provide: VintedListingImageService, useValue: { renderDraftCrop } },
    ],
  });
});
afterEach(() => TestBed.resetTestingModule());

function create(images: readonly ListingImageDraft[], inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(VintedPhotoStudioLightComponent);
  const accepted = vi.fn();
  fixture.componentInstance.accepted.subscribe(accepted);
  for (const [name, value] of Object.entries({
    images,
    selectedPhoto: images[0],
    workspaceId: 'ws-1',
    photoOptions: emptyVintedListingPhotoOptions(),
    readPhoto: async (photo: ListingImageDraft) => photo.file!,
    ...inputs,
  }))
    fixture.componentRef.setInput(name, value);
  return { fixture, component: fixture.componentInstance, accepted };
}

describe('KI-Studiolicht', () => {
  it('nennt den Preis für alle Fotos und lässt Tragebilder in der Reihe aus', () => {
    const { component } = create([image('a'), image('b'), image('c', 'ki-tragebild-1.png')]);
    expect(component.creditEstimate()).toBe('20 Credits · 2 Fotos');
    component['selectScope']('single');
    expect(component.creditEstimate()).toBe('10 Credits · 1 Foto');
  });

  it('gibt ohne Referenz das erste Ergebnis als Licht für die übrigen Fotos vor', async () => {
    const photos = [image('a'), image('b')];
    const storeResult = vi.fn();
    const { component, accepted } = create(photos, { storeResult });
    const first = lit('eins');
    relight.mockResolvedValueOnce(first).mockResolvedValueOnce(lit('zwei'));
    await component['generate']();
    const options = relight.mock.calls.map(([, , , details]) => details);
    expect(options[0].reference).toBeUndefined();
    expect(options[1].reference).toBe(first);
    expect(options[1].runId).toBe(options[0].runId);
    expect(storeResult).toHaveBeenCalledTimes(2);
    expect(storeResult).toHaveBeenCalledWith({
      file: first,
      source: 'ai_studio_light',
      series: true,
    });
    expect(component.openResultCount()).toBe(2);

    component['toggleIncluded']('a');
    component['accept']();
    expect(accepted.mock.calls[0]![0].map(({ key }: { key: string }) => key)).toEqual(['b']);
    expect(component.openResultCount()).toBe(0);
  });

  it('übernimmt das Licht eines gewählten Referenzfotos und lässt dieses selbst unverändert', async () => {
    const photos = [image('a'), image('b')];
    const { component } = create(photos);
    component['selectReference']('a');
    expect(component.creditEstimate()).toBe('10 Credits · 1 Foto');
    relight.mockResolvedValue(lit('b'));
    await component['generate']();
    expect(relight).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      photos[1]!.file,
      expect.any(AbortSignal),
      expect.objectContaining({ reference: photos[0]!.file }),
    );
  });

  it('belichtet einen ungespeicherten Zuschnitt mit', async () => {
    const photo = image('a');
    const crop = { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 as const };
    const cropped = lit('ausschnitt');
    renderDraftCrop.mockResolvedValue(cropped);
    relight.mockResolvedValue(lit('a'));
    const { component } = create([photo], {
      photoOptions: { ...emptyVintedListingPhotoOptions(), crops: { a: crop } },
    });
    await component['generate']();
    expect(renderDraftCrop).toHaveBeenCalledWith(photo.file, crop, 'ws-1', undefined);
    expect(relight.mock.calls[0]![1]).toBe(cropped);
  });

  it('macht nach einem Fotofehler weiter und hört bei fehlenden Credits auf', async () => {
    const photos = [image('a'), image('b'), image('c')];
    const { component } = create(photos);
    relight
      .mockRejectedValueOnce(new Error('Foto nicht lesbar'))
      .mockRejectedValueOnce(new StudioLightUnavailableError('Credits aufgebraucht'));
    await component['generate']();
    expect(relight).toHaveBeenCalledTimes(2);
    expect(component['failureText']()).toBe(
      'Titelbild: Foto nicht lesbar\nFoto 2: Credits aufgebraucht',
    );
    relight.mockResolvedValue(lit('a'));
    await component['generate']('a');
    expect(component.openResultCount()).toBe(1);
  });

  it('behält nach einem Abbruch nur bereits fertige Fotos', async () => {
    const { component } = create([image('a'), image('b')]);
    relight.mockResolvedValueOnce(lit('a')).mockImplementationOnce(async () => {
      component['abortGeneration']();
      throw new Error('abgebrochen');
    });
    await component['generate']();
    expect(component.busy()).toBe(false);
    expect(component['tiles']().map(({ key, status }) => [key, status])).toEqual([['a', 'done']]);
  });

  it('verwirft ein Ergebnis, sobald sich sein Foto ändert', async () => {
    const photo = image('a');
    const { component, fixture } = create([photo]);
    relight.mockResolvedValue(lit('a'));
    await component['generate']();
    expect(component.previewUrl()).not.toBeNull();
    fixture.componentRef.setInput('images', [{ ...photo }]);
    TestBed.tick();
    expect(component.openResultCount()).toBe(0);
  });
});
