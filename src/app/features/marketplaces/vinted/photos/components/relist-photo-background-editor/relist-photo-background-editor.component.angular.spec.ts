import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import type { RelistBackgroundReplacement } from '../../models/relist-photo-background-style';
import { MissingPhotoBackgroundError } from '../../services/vinted-ai-photo-request';
import { VintedPhotoBackgroundEditService } from '../../services/vinted-photo-background-edit.service';
import { RelistPhotoBackgroundEditorComponent } from './relist-photo-background-editor.component';

let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: RelistPhotoBackgroundEditorComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/relist-photo-background-editor/relist-photo-background-editor.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

function variants(file = new Blob(['edited'])) {
  return { file, faithful: new File(['faithful'], 'originalgetreu.png') };
}

function openEditor({ photoCount = 3, hasTitleReplacement = true } = {}) {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL() {
        return 'blob:preview';
      }
      static override revokeObjectURL = vi.fn();
    },
  );
  const generate = vi.fn<VintedPhotoBackgroundEditService['generateAutomatically']>();
  TestBed.configureTestingModule({
    imports: [RelistPhotoBackgroundEditorComponent],
    providers: [
      { provide: VintedPhotoBackgroundEditService, useValue: { generateAutomatically: generate } },
    ],
  });
  const fixture = TestBed.createComponent(RelistPhotoBackgroundEditorComponent);
  const originals = Array.from(
    { length: photoCount },
    (_, index) => new Blob([index ? 'detail-' + (index + 1) : 'title']),
  );
  const titleReplacement = new Blob(['saved-title']);
  const loadTitle = vi.fn(async () => titleReplacement);
  const photos = originals.map((original, index) => ({
    key: String(index),
    label: index ? `Foto ${index + 1}` : 'Titelbild',
    loadOriginal: async () => original,
  }));
  const prepare = vi.fn(async (keys: readonly string[] | null) => ({
    source: originals[0]!,
    workspaceId: 'workspace',
    seriesPhotos: keys ? photos.filter(({ key }) => keys.includes(key)) : photos,
    loadTitleReplacement: loadTitle,
  }));
  fixture.componentRef.setInput('prepare', prepare);
  fixture.componentRef.setInput('photoKey', '0');
  fixture.componentRef.setInput(
    'seriesPhotoKeys',
    photos.map(({ key }) => key),
  );
  fixture.componentRef.setInput('hasTitleReplacement', hasTitleReplacement);
  fixture.componentRef.setInput('available', true);
  const accepted = vi.fn<(photos: readonly RelistBackgroundReplacement[]) => void>();
  fixture.componentInstance.seriesAccepted.subscribe(accepted);
  fixture.detectChanges();
  const ui = fixture.nativeElement as HTMLElement;
  const click = async (label: string) => {
    const button = [...ui.querySelectorAll('button')].find(
      (node) => (node.getAttribute('aria-label') || node.textContent?.trim()) === label,
    );
    expect(button, label).toBeDefined();
    expect(button!.disabled, label).toBe(false);
    button!.click();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return {
    creditEstimate: () =>
      ui.querySelector('#vinted-studio-background-credit-estimate')?.textContent?.trim(),
    ui,
    click,
    fixture,
    originals,
    loadTitle,
    titleReplacement,
    generate,
    accepted,
    prepare,
  };
}

it('ordnet den Fotoumfang von allen Artikelfotos bis zum Einzelfoto an', () => {
  const { ui } = openEditor();
  const buttons = ui.querySelectorAll(
    'div[aria-labelledby="vinted-studio-background-scope"] button',
  );
  expect(Array.from(buttons, (button) => button.textContent?.trim())).toEqual([
    'Alle',
    'Auswählen',
    'Dieses Foto',
  ]);
});

it('wählt alle Artikelfotos beim Öffnen voraus und lädt sie erst beim Erstellen', async () => {
  const { ui, click, generate, prepare, creditEstimate } = openEditor({
    hasTitleReplacement: false,
  });
  expect(ui.querySelector('[aria-pressed="true"]')?.textContent?.trim()).toBe('Alle');
  expect(creditEstimate()).toBe('60 Credits · 3 Fotos');
  expect(prepare).not.toHaveBeenCalled();
  generate.mockResolvedValue(variants());
  await click('KI-Hintergrund erstellen');
  expect(prepare).toHaveBeenCalledExactlyOnceWith(['0', '1', '2']);
  expect(generate).toHaveBeenCalledTimes(3);
});

it.each([true, false])(
  'berechnet nur vorab ausgewählte Fotos, einschließlich Nahaufnahmen (alle: %s)',
  async (all) => {
    const { click, fixture, generate, prepare, creditEstimate, ui } = openEditor({
      photoCount: 5,
      hasTitleReplacement: false,
    });
    expect(creditEstimate()).toBe('100 Credits · 5 Fotos');
    if (!all) {
      await click('Auswählen');
      fixture.componentInstance.togglePhoto('2');
      fixture.componentInstance.togglePhoto('4');
      fixture.detectChanges();
      expect(creditEstimate()).toBe('60 Credits · 3 Fotos');
    }
    generate.mockResolvedValue(variants());
    if (all) {
      generate
        .mockResolvedValueOnce(variants())
        .mockRejectedValueOnce(new MissingPhotoBackgroundError())
        .mockResolvedValueOnce(variants())
        .mockRejectedValueOnce(new MissingPhotoBackgroundError());
    }
    await click('KI-Hintergrund erstellen');
    expect(prepare).toHaveBeenCalledExactlyOnceWith(
      all ? ['0', '1', '2', '3', '4'] : ['0', '2', '4'],
    );
    expect(generate).toHaveBeenCalledTimes(all ? 5 : 3);
    if (all) expect(ui.textContent).toContain('3 erstellt · 2 übersprungen');
    expect(creditEstimate()).toBe('');
  },
);

it('erlaubt bei nur einem Artikelfoto einen neuen Hintergrund trotz vorhandener Bearbeitung', async () => {
  const { ui, click, generate, prepare, creditEstimate } = openEditor({ photoCount: 1 });
  expect(ui.querySelector('[aria-pressed="true"]')?.textContent?.trim()).toBe('Alle');
  expect(creditEstimate()).toBe('20 Credits · 1 Foto');
  generate.mockResolvedValue(variants());
  await click('KI-Hintergrund erstellen');
  expect(prepare).toHaveBeenCalledExactlyOnceWith(['0']);
});

it('wählt bei fehlenden Artikelfotos das einzeln bearbeitbare Foto aus', () => {
  const { ui, fixture } = openEditor();
  fixture.componentRef.setInput('seriesPhotoKeys', []);
  fixture.detectChanges();
  expect(ui.querySelector('[aria-pressed="true"]')?.textContent?.trim()).toBe('Dieses Foto');
});

it.each([
  ['stone', 'none', /Natursteinboden.*fugenlos/, /ohne Fliesen/],
  ['stone', 'tiles', /Natursteinboden/, /quadratische Steinfliesen mit feinen Fugen/],
  ['concrete', 'none', /fugenloser Betonboden/, /leichter, unregelmäßiger Oberflächenstruktur/],
] as const)(
  'sendet für %s mit Muster %s die passende Fläche an die Bildbearbeitung',
  async (style, pattern, surface, detail) => {
    const { click, fixture, generate } = openEditor();
    generate.mockResolvedValue(variants());
    await click('Dieses Foto');
    fixture.componentInstance['selectStyle'](style);
    fixture.componentInstance['selectPattern'](pattern);
    fixture.detectChanges();

    await click('KI-Hintergrund erstellen');
    const prompt = generate.mock.calls[0]?.[2];
    expect(prompt).toMatch(surface);
    expect(prompt).toMatch(detail);
  },
);

it('überspringt eine Nahaufnahme am Anfang und verwendet die erste passende Szene als Referenz', async () => {
  const { ui, click, fixture, generate, accepted, creditEstimate } = openEditor({
    hasTitleReplacement: false,
  });
  const scene = variants();
  const store = vi.fn();
  fixture.componentRef.setInput('storeResult', store);
  generate
    .mockRejectedValueOnce(new MissingPhotoBackgroundError())
    .mockResolvedValueOnce(scene)
    .mockResolvedValueOnce(variants());
  await click('KI-Hintergrund erstellen');
  expect(generate.mock.calls[1]![5]).toBeUndefined();
  expect(generate.mock.calls[2]![5]).toBe(scene.file);
  expect(ui.querySelector('[role="alert"]')).toBeNull();
  expect(ui.querySelector('[role="status"]')?.textContent).toContain('2 erstellt · 1 übersprungen');
  expect(creditEstimate()).toBe('');
  expect(store).toHaveBeenCalledTimes(2);
  expect(fixture.componentInstance.doneLightboxItems().map(({ key }) => key)).toEqual(['1', '2']);
  await click('2 Bilder übernehmen');
  expect(accepted.mock.calls[0]![0].map(({ key }) => key)).toEqual(['1', '2']);
});

it('wiederholt echte Fehler ohne die übersprungene Nahaufnahme erneut anzufordern', async () => {
  const { ui, click, originals, generate, accepted, creditEstimate } = openEditor({
    hasTitleReplacement: false,
  });
  const cover = variants();
  generate
    .mockResolvedValueOnce(cover)
    .mockRejectedValueOnce(new MissingPhotoBackgroundError())
    .mockRejectedValueOnce(new Error('Zuordnung unsicher.'))
    .mockResolvedValueOnce(variants());
  await click('KI-Hintergrund erstellen');
  expect(ui.querySelector('[role="alert"]')?.textContent).toBe('Foto 3: Zuordnung unsicher.');
  expect(creditEstimate()).toBe('20 Credits · 1 Foto');
  await click('Foto 3 wiederholen');
  expect(generate.mock.calls.map((call) => call[1])).toEqual([...originals, originals[2]]);
  expect(generate.mock.calls[3]![5]).toBe(cover.file);
  await click('2 Bilder übernehmen');
  expect(accepted.mock.calls[0]![0].map(({ key }) => key)).toEqual(['0', '2']);
});

it.each(['Alle', 'Dieses Foto'])(
  'lässt bei „%s“ ohne Hintergrund alle Originale unverändert',
  async (scope) => {
    const { ui, click, fixture, generate, accepted } = openEditor({ hasTitleReplacement: false });
    if (scope === 'Dieses Foto') await click(scope);
    generate.mockRejectedValue(new MissingPhotoBackgroundError());
    await click('KI-Hintergrund erstellen');
    expect(ui.querySelector('[role="alert"]')).toBeNull();
    expect(ui.querySelector('[role="status"]')?.textContent).toContain(
      'Kein Hintergrund zum Ersetzen',
    );
    expect(fixture.componentInstance.openResultCount()).toBe(0);
    expect(fixture.componentInstance.previewUrl()).toBeNull();
    expect(ui.textContent).not.toContain('übernehmen');
    expect(accepted).not.toHaveBeenCalled();
    await click('Zurück zur Auswahl');
    expect(ui.querySelector('[data-background-generate]')).not.toBeNull();
  },
);

it('übernimmt bei einem Teilfehler auf ausdrücklichen Klick ausschließlich die neu erstellten Details', async () => {
  const {
    ui,
    click,
    originals,
    loadTitle,
    titleReplacement,
    generate,
    accepted,
    prepare,
    creditEstimate,
  } = openEditor();
  const detail = new Blob(['edited-detail']);
  generate
    .mockRejectedValueOnce(new Error('Zuordnung unsicher.'))
    .mockResolvedValueOnce(variants(detail));
  expect(creditEstimate()).toBe('40 Credits · 2 Fotos');
  expect(ui.textContent).toContain('Vom Titelbild');
  expect(prepare).not.toHaveBeenCalled();
  expect(loadTitle).not.toHaveBeenCalled();
  await click('KI-Hintergrund erstellen');
  expect(loadTitle).toHaveBeenCalledOnce();
  expect(generate.mock.calls.map((call) => [call[1], call[5]])).toEqual([
    [originals[1], titleReplacement],
    [originals[2], titleReplacement],
  ]);
  expect(ui.querySelector('[role="alert"]')?.textContent).toContain('Foto 2: Zuordnung unsicher.');
  expect(creditEstimate()).toBe('20 Credits · 1 Foto');
  expect(accepted).not.toHaveBeenCalled();
  await click('Hintergrund übernehmen');
  expect(accepted).toHaveBeenCalledExactlyOnceWith([
    { key: '2', source: originals[2], file: detail },
  ]);
});

it('behält eine vor dem Umfangwechsel eingegebene Beschreibung bei und erstellt dafür ein neues Titelbild', async () => {
  const { ui, click, fixture, originals, loadTitle, generate } = openEditor();
  await click('Dieses Foto');
  fixture.componentInstance['selectStyle']('custom');
  fixture.detectChanges();
  const field = ui.querySelector('textarea')!;
  field.value = 'Mattgrüne Studiofläche';
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  await click('Alle');
  generate.mockResolvedValue(variants());
  await click('KI-Hintergrund erstellen');
  expect(loadTitle).not.toHaveBeenCalled();
  expect(generate.mock.calls[0]![1]).toBe(originals[0]);
  expect(generate.mock.calls[0]![2]).toBe(field.value);
  expect(generate.mock.calls[0]![5]).toBeUndefined();
});

it('wechselt die Bildvariante lokal und archiviert das KI-Ergebnis nur einmal', async () => {
  const { click, fixture, generate, originals } = openEditor();
  const { file, faithful } = variants();
  const store = vi.fn();
  const accept = vi.fn();
  fixture.componentRef.setInput('storeResult', store);
  fixture.componentInstance.accepted.subscribe(accept);
  generate.mockResolvedValue({ file, faithful });
  await click('Dieses Foto');
  await click('KI-Hintergrund erstellen');
  await click('Originalgetreu');
  await click('KI-Ergebnis');
  await click('Originalgetreu');
  await click('Hintergrund übernehmen');
  expect(generate).toHaveBeenCalledOnce();
  expect(store).toHaveBeenCalledOnce();
  expect(store.mock.calls[0]![0].file).toBe(file);
  expect(accept.mock.calls[0]![0].file).toBe(faithful);
  expect(accept.mock.calls[0]![0].source).toBe(originals[0]);
});

it('verwendet die fertige Einzelvorschau als Serienreferenz und übernimmt sie zusammen mit den Detailfotos', async () => {
  const { click, fixture, originals, loadTitle, generate, accepted, creditEstimate } = openEditor();
  const previews = originals.map((_, index) => new Blob([`preview-${index}`]));
  for (const preview of previews) generate.mockResolvedValueOnce(variants(preview));
  fixture.detectChanges();

  await click('Dieses Foto');
  await click('KI-Hintergrund erstellen');
  expect(generate).toHaveBeenCalledOnce();
  expect(generate.mock.calls[0]![1]).toBe(originals[0]);
  await click('Titelbild auf weitere Fotos anwenden');
  expect(creditEstimate()).toBe('40 Credits · 2 Fotos');
  await click('KI-Hintergrund erstellen');
  expect(creditEstimate()).toBe('');
  expect(loadTitle).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledTimes(3);
  for (const index of [1, 2]) {
    expect(generate.mock.calls[index]![1]).toBe(originals[index]);
    expect(generate.mock.calls[index]![5]).toBe(previews[0]);
  }

  expect(accepted).not.toHaveBeenCalled();
  await click('3 Bilder übernehmen');
  expect(accepted).toHaveBeenCalledOnce();
  const saved = accepted.mock.calls[0]![0];
  expect(saved.map((photo) => photo.key)).toEqual(['0', '1', '2']);
  for (const [index, preview] of previews.entries()) expect(saved[index]!.file).toBe(preview);
});

it('berechnet und übernimmt nur die ausgewählten Details mit einem Titelbild außerhalb der Auswahl', async () => {
  const {
    click,
    fixture,
    originals,
    loadTitle,
    titleReplacement,
    generate,
    accepted,
    creditEstimate,
    prepare,
  } = openEditor();
  fixture.componentRef.setInput('photoKey', '1');
  fixture.detectChanges();
  await click('Auswählen');
  expect(creditEstimate()).toBe('20 Credits · 1 Foto');
  fixture.componentInstance.togglePhoto('2');
  fixture.componentInstance.togglePhoto('tryon');
  fixture.detectChanges();
  expect(creditEstimate()).toBe('40 Credits · 2 Fotos');
  expect(prepare).not.toHaveBeenCalled();
  expect(loadTitle).not.toHaveBeenCalled();
  const generated = new Blob(['edited']);
  generate.mockResolvedValue(variants(generated));
  await click('KI-Hintergrund erstellen');
  expect(prepare).toHaveBeenCalledExactlyOnceWith(['1', '2']);
  expect(loadTitle).toHaveBeenCalledOnce();
  expect(generate.mock.calls.map((call) => [call[1], call[5]])).toEqual([
    [originals[1], titleReplacement],
    [originals[2], titleReplacement],
  ]);
  await click('2 Bilder übernehmen');
  expect(accepted.mock.calls[0]?.[0].map(({ key }) => key)).toEqual(['1', '2']);
});

it('lässt einzelne fertige Bilder vor der Übernahme abwählen und wieder einbeziehen', async () => {
  const { click, originals, generate, accepted } = openEditor();
  generate.mockResolvedValue(variants());
  await click('Alle');
  await click('KI-Hintergrund erstellen');
  await click('Foto 2 von der Übernahme ausschließen');
  await click('Hintergrund übernehmen');
  expect(accepted.mock.calls[0]?.[0].map(({ key }) => key)).toEqual(['2']);
  expect(originals).toHaveLength(3);
});

it('wiederholt auf Wunsch nur das gewählte fehlgeschlagene Detailfoto', async () => {
  const { ui, click, generate, originals } = openEditor();
  generate
    .mockRejectedValueOnce(new Error('Zuordnung unsicher.'))
    .mockRejectedValueOnce(new Error('Zuordnung unsicher.'))
    .mockResolvedValueOnce(variants());
  await click('Alle');
  await click('KI-Hintergrund erstellen');
  await click('Foto 3 wiederholen');
  expect(generate.mock.calls.map((call) => call[1])).toEqual([
    originals[1],
    originals[2],
    originals[2],
  ]);
  expect(ui.querySelector('[role="alert"]')?.textContent).toContain('Foto 2');
  expect(ui.querySelector('[role="alert"]')?.textContent).not.toContain('Foto 3');
});

it('blendet die Einstellungen während der Erstellung aus und zeigt Prozess- sowie Ergebnisansicht', async () => {
  const { ui, click, fixture, generate, prepare } = openEditor();
  await click('Dieses Foto');
  let finish!: (result: ReturnType<typeof variants>) => void;
  generate.mockImplementationOnce((_workspace, _source, _description, _signal, onGenerating) => {
    onGenerating?.();
    return new Promise<ReturnType<typeof variants>>((resolve) => {
      finish = resolve;
    });
  });
  expect(prepare).not.toHaveBeenCalled();
  const createButton = [...ui.querySelectorAll('button')].find(
    (node) => node.textContent?.trim() === 'KI-Hintergrund erstellen',
  )!;
  createButton.click();
  await Promise.resolve();
  fixture.detectChanges();
  expect(ui.querySelector('[role="status"]')?.textContent?.trim()).toBe(
    'Hintergrund wird erstellt …',
  );
  expect(ui.textContent).toContain('Abbrechen');
  expect(ui.querySelector('[data-background-generate]')).toBeNull();
  finish(variants());
  await fixture.whenStable();
  fixture.detectChanges();
  expect(ui.querySelector('[role="status"]')?.textContent?.trim()).toBe(
    'KI-Hintergrund erfolgreich erstellt',
  );
  expect(ui.textContent).toContain('Neu erstellen');
  expect(ui.textContent).toContain('Verwerfen');
});

it('zeigt die Bildbeschriftung als kontrastreiches Badge und öffnet beim Klick die Vollbildansicht', async () => {
  const { ui, click, fixture, generate } = openEditor({
    photoCount: 2,
    hasTitleReplacement: false,
  });
  fixture.componentRef.setInput('photos', [
    {
      key: '0',
      storagePath: null,
      file: null,
      fileName: 'title.jpg',
      previewUrl: 'blob:current-0',
      originalPreviewUrl: 'blob:orig-0',
    },
    {
      key: '1',
      storagePath: null,
      file: null,
      fileName: 'detail.jpg',
      previewUrl: 'blob:orig-1',
    },
  ]);
  const lightboxRequested = vi.fn<(key: string) => void>();
  fixture.componentInstance.tileLightboxRequested.subscribe(lightboxRequested);
  fixture.detectChanges();

  generate.mockResolvedValue(variants());
  await click('KI-Hintergrund erstellen');

  const labelBadge = [...ui.querySelectorAll('span')].find(
    (node) => node.textContent?.trim() === 'Titelbild',
  );
  expect(labelBadge).toBeDefined();
  expect(labelBadge?.className).toContain('bg-media-ink/85');
  expect(labelBadge?.className).toContain('text-white');
  expect(labelBadge?.className).not.toContain('bg-fb-success-surface');

  expect(fixture.componentInstance.doneLightboxItems()).toEqual([
    expect.objectContaining({
      key: '0',
      label: 'Titelbild',
      imageUrl: 'blob:preview',
      originalUrl: 'blob:orig-0',
    }),
    expect.objectContaining({
      key: '1',
      label: 'Foto 2',
      imageUrl: 'blob:preview',
      originalUrl: 'blob:orig-1',
    }),
  ]);

  await click('Titelbild im Vollbild vergleichen');
  expect(lightboxRequested).toHaveBeenCalledExactlyOnceWith('0');
});
