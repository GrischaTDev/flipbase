import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import type { RelistBackgroundReplacement } from '../../models/relist-photo-background-style';
import { VintedPhotoBackgroundEditService } from '../../services/vinted-photo-background-edit.service';
import { RelistPhotoBackgroundEditorComponent } from './relist-photo-background-editor.component';

let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: RelistPhotoBackgroundEditorComponent,
      path: 'src/app/features/marketplaces/components/relist-photo-background-editor/relist-photo-background-editor.component.ts',
    },
    {
      type: LoadingIndicatorComponent,
      path: 'src/app/shared/components/loading-indicator/loading-indicator.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

function openEditor() {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL() {
        return 'blob:preview';
      }
      static override revokeObjectURL = vi.fn();
    },
  );
  const generate = vi.fn();
  TestBed.configureTestingModule({
    imports: [RelistPhotoBackgroundEditorComponent],
    providers: [
      { provide: VintedPhotoBackgroundEditService, useValue: { generateAutomatically: generate } },
    ],
  });
  const fixture = TestBed.createComponent(RelistPhotoBackgroundEditorComponent);
  const originals = [new Blob(['title']), new Blob(['detail-2']), new Blob(['detail-3'])];
  const titleReplacement = new Blob(['saved-title']);
  const loadTitle = vi.fn(async () => titleReplacement);
  const photos = originals.map((original, index) => ({
    key: String(index),
    label: index ? `Foto ${index + 1}` : 'Titelbild',
    loadOriginal: async () => original,
  }));
  fixture.componentRef.setInput('source', originals[0]);
  fixture.componentRef.setInput('photoLabel', 'Titelbild');
  fixture.componentRef.setInput('photoKey', '0');
  fixture.componentRef.setInput('workspaceId', 'workspace');
  fixture.componentRef.setInput('seriesPhotos', photos);
  fixture.componentRef.setInput('loadTitleReplacement', loadTitle);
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
  return { ui, click, fixture, originals, loadTitle, titleReplacement, generate, accepted };
}

it('übernimmt bei einem Teilfehler auf ausdrücklichen Klick ausschließlich die neu erstellten Details', async () => {
  const { ui, click, originals, loadTitle, titleReplacement, generate, accepted } = openEditor();
  const detail = new Blob(['edited-detail']);
  generate.mockRejectedValueOnce(new Error('Zuordnung unsicher.')).mockResolvedValueOnce(detail);
  await click('Alle Artikelfotos');
  expect(ui.textContent).toContain('Vom Titelbild');
  expect(loadTitle).not.toHaveBeenCalled();
  await click('Erstellen');
  expect(loadTitle).toHaveBeenCalledOnce();
  expect(generate.mock.calls.map((call) => [call[1], call[5]])).toEqual([
    [originals[1], titleReplacement],
    [originals[2], titleReplacement],
  ]);
  expect(ui.querySelector('[role="alert"]')?.textContent).toContain('Foto 2: Zuordnung unsicher.');
  expect(accepted).not.toHaveBeenCalled();
  await click('1 fertiges Foto übernehmen');
  expect(accepted).toHaveBeenCalledExactlyOnceWith([
    { key: '2', source: originals[2], file: detail },
  ]);
});

it('behält eine vor dem Umfangwechsel eingegebene Beschreibung bei und erstellt dafür ein neues Titelbild', async () => {
  const { ui, click, fixture, originals, loadTitle, generate } = openEditor();
  const field = ui.querySelector('textarea')!;
  field.value = 'Mattgrüne Studiofläche';
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  await click('Alle Artikelfotos');
  generate.mockResolvedValue(new Blob(['result']));
  await click('Erstellen');
  expect(loadTitle).not.toHaveBeenCalled();
  expect(generate.mock.calls[0]![1]).toBe(originals[0]);
  expect(generate.mock.calls[0]![2]).toBe(field.value);
  expect(generate.mock.calls[0]![5]).toBeUndefined();
});

it('verwendet die fertige Einzelvorschau als Serienreferenz und übernimmt sie zusammen mit den Detailfotos', async () => {
  const { click, fixture, originals, loadTitle, generate, accepted } = openEditor();
  const previews = originals.map((_, index) => new Blob([`preview-${index}`]));
  for (const preview of previews) generate.mockResolvedValueOnce(preview);
  // JSDOM dekodiert das Originalfoto hinter der Blob-URL nicht.
  fixture.componentInstance['sourceReady'].set(true);
  fixture.detectChanges();

  await click('Erstellen');
  expect(generate).toHaveBeenCalledOnce();
  expect(generate.mock.calls[0]![1]).toBe(originals[0]);
  await click('Alle Artikelfotos');
  await click('Erstellen');
  expect(loadTitle).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledTimes(3);
  for (const index of [1, 2]) {
    expect(generate.mock.calls[index]![1]).toBe(originals[index]);
    expect(generate.mock.calls[index]![5]).toBe(previews[0]);
  }

  expect(accepted).not.toHaveBeenCalled();
  await click('Übernehmen');
  expect(accepted).toHaveBeenCalledOnce();
  const saved = accepted.mock.calls[0]![0];
  expect(saved.map((photo) => photo.key)).toEqual(['0', '1', '2']);
  for (const [index, preview] of previews.entries()) expect(saved[index]!.file).toBe(preview);
});

it('wiederholt auf Wunsch nur das gewählte fehlgeschlagene Detailfoto', async () => {
  const { ui, click, generate, originals } = openEditor();
  generate
    .mockRejectedValueOnce(new Error('Zuordnung unsicher.'))
    .mockRejectedValueOnce(new Error('Zuordnung unsicher.'))
    .mockResolvedValueOnce(new Blob(['fertig']));
  await click('Alle Artikelfotos');
  await click('Erstellen');
  await click('Foto 3 wiederholen');
  expect(generate.mock.calls.map((call) => call[1])).toEqual([
    originals[1],
    originals[2],
    originals[2],
  ]);
  expect(ui.querySelector('[role="alert"]')?.textContent).toContain('Foto 2');
  expect(ui.querySelector('[role="alert"]')?.textContent).not.toContain('Foto 3');
});

it('zeigt den Fortschritt zentriert über dem ausgegrauten Bildbereich', async () => {
  const { ui, fixture, generate } = openEditor();
  let finish!: (file: Blob) => void;
  generate.mockReturnValueOnce(
    new Promise<Blob>((resolve) => {
      finish = resolve;
    }),
  );
  fixture.componentInstance['sourceReady'].set(true);
  fixture.detectChanges();

  const createButton = [...ui.querySelectorAll('button')].find(
    (node) => (node.getAttribute('aria-label') || node.textContent?.trim()) === 'Erstellen',
  );
  createButton!.click();
  fixture.detectChanges();

  const overlay = ui.querySelector('[data-background-progress-overlay]');
  expect(overlay).not.toBeNull();
  expect(overlay?.querySelector('[role="status"]')?.textContent?.trim()).toBe(
    'Artikel wird erkannt …',
  );
  expect(ui.querySelector('[aria-label="Bildausschnitt"]')?.className).toContain('grayscale');

  finish(new Blob(['fertig']));
  await fixture.whenStable();
  fixture.detectChanges();

  expect(ui.querySelector('[data-background-progress-overlay]')).toBeNull();
});
