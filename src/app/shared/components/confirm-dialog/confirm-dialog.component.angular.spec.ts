import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { ConfirmDialogComponent } from './confirm-dialog.component';
import { ConfirmDialogService } from './confirm-dialog.service';

const offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');

beforeAll(async () => {
  await ɵresolveComponentResources((url) =>
    readFile(new URL(url.includes('button.') ? '../button/' + url : url, import.meta.url), 'utf8'),
  );
  // jsdom berechnet kein Layout und meldet offsetParent immer als null. Der
  // Dialog fokussiert aber nur sichtbare Elemente, daher hier als sichtbar melden.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
});

afterAll(() => {
  if (offsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent);
});

afterEach(() => TestBed.resetTestingModule());

function renderDialog() {
  TestBed.configureTestingModule({ imports: [ConfirmDialogComponent] });
  const fixture = TestBed.createComponent(ConfirmDialogComponent);
  const dialog = TestBed.inject(ConfirmDialogService);
  return { fixture, dialog };
}

function buttonLabels(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll('button')).map((button) => button.textContent!.trim());
}

it('stellt „Weiter bearbeiten“ beim Verwerfen als fokussierte Hauptaktion rechts daneben', async () => {
  const { fixture, dialog } = renderDialog();
  const answer = dialog.frage({
    titel: 'Entwurf verwerfen?',
    text: 'Deine Eingaben gehen verloren.',
    bestaetigenText: 'Entwurf verwerfen',
    abbrechenText: 'Weiter bearbeiten',
    keepEditingPrimary: true,
  });
  fixture.detectChanges();
  TestBed.tick();

  const root = fixture.nativeElement as HTMLElement;
  expect(buttonLabels(root)).toEqual(['Entwurf verwerfen', 'Weiter bearbeiten']);
  const keepEditing = root.querySelectorAll('button')[1];
  expect(document.activeElement).toBe(keepEditing);

  keepEditing.click();
  await expect(answer).resolves.toBe(false);
});

it('bestätigt das Verwerfen nur über die linke Schaltfläche', async () => {
  const { fixture, dialog } = renderDialog();
  const answer = dialog.frage({
    titel: 'Entwurf verwerfen?',
    text: 'Deine Eingaben gehen verloren.',
    bestaetigenText: 'Entwurf verwerfen',
    keepEditingPrimary: true,
  });
  fixture.detectChanges();
  TestBed.tick();

  (fixture.nativeElement as HTMLElement).querySelectorAll('button')[0].click();
  await expect(answer).resolves.toBe(true);
});

it('behält bei normalen Rückfragen Abbrechen links und Bestätigen rechts', () => {
  const { fixture, dialog } = renderDialog();
  void dialog.frage({ titel: 'Einkauf löschen?', text: 'Wirklich?', gefahr: true });
  fixture.detectChanges();
  TestBed.tick();

  const root = fixture.nativeElement as HTMLElement;
  expect(buttonLabels(root)).toEqual(['Abbrechen', 'Bestätigen']);
  expect(document.activeElement).toBe(root.querySelectorAll('button')[0]);
});
