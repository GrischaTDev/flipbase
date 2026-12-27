import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomCheckboxComponent } from './custom-checkbox.component';

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
}

let inputMetadataSnapshot: AngularInputMetadata | null = null;

beforeAll(async () => {
  await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
});

beforeEach(() => {
  const metadata = (CustomCheckboxComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
  inputMetadataSnapshot = {
    inputs: metadata.inputs,
    declaredInputs: metadata.declaredInputs,
  };
  metadata.inputs = {
    ...metadata.inputs,
    checked: ['checked', 1, null],
    disabled: ['disabled', 1, null],
    indeterminate: ['indeterminate', 1, null],
    presentation: ['presentation', 1, null],
    label: ['label', 1, null],
  };
  metadata.declaredInputs = {
    ...metadata.declaredInputs,
    checked: 'checked',
    disabled: 'disabled',
    indeterminate: 'indeterminate',
    presentation: 'presentation',
    label: 'label',
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [CustomCheckboxComponent],
  });
});

afterEach(() => {
  TestBed.resetTestingModule();
  if (!inputMetadataSnapshot) return;

  const metadata = (CustomCheckboxComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
  metadata.inputs = inputMetadataSnapshot.inputs;
  metadata.declaredInputs = inputMetadataSnapshot.declaredInputs;
  inputMetadataSnapshot = null;
});

function createCheckbox() {
  const fixture = TestBed.createComponent(CustomCheckboxComponent);
  fixture.detectChanges();
  return fixture;
}

function buttonOf(fixture: ReturnType<typeof createCheckbox>): HTMLButtonElement {
  return fixture.nativeElement.querySelector('button') as HTMLButtonElement;
}

describe('CustomCheckboxComponent', () => {
  it('macht die gesamte breite Kategoriezeile bedienbar und behält Checkbox-Semantik', () => {
    const fixture = createCheckbox();
    fixture.componentRef.setInput('presentation', 'row');
    fixture.componentRef.setInput('label', 'Neue Nachrichten');
    fixture.detectChanges();
    const button = buttonOf(fixture);
    expect(button.classList).toContain('w-full');
    expect(button.classList).toContain('min-h-16');
    button.click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-checked')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Neue Nachrichten');
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    button.click();
    expect(button.getAttribute('aria-checked')).toBe('true');
  });
  it('bedient die gesamte Schalterzeile mit korrektem Zustand und Formularanbindung', async () => {
    const fixture = createCheckbox();
    fixture.componentRef.setInput('presentation', 'switch');
    fixture.componentRef.setInput('label', 'Neue Nachrichten');
    fixture.detectChanges();
    const button = buttonOf(fixture);
    const changed = vi.fn();
    fixture.componentInstance.registerOnChange(changed);
    expect(button.getAttribute('role')).toBe('switch');
    expect(button.getAttribute('aria-checked')).toBe('false');
    button.click();
    fixture.detectChanges();
    expect(changed).toHaveBeenCalledExactlyOnceWith(true);
    expect(button.getAttribute('aria-checked')).toBe('true');
    fixture.componentInstance.setDisabledState(true);
    fixture.detectChanges();
    button.click();
    expect(changed).toHaveBeenCalledTimes(1);
    const result = await axe.run(fixture.nativeElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
  it('verwendet Markengelb als Standardfarbe', () => {
    const fixture = createCheckbox();

    fixture.componentRef.setInput('checked', true);
    fixture.detectChanges();

    const box = fixture.nativeElement.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(box.classList).toContain('bg-fb-brand-strong');
  });

  it('deaktiviert den nativen Button bei einem disabled-Input und ignoriert Klicks', () => {
    const fixture = createCheckbox();

    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    const button = buttonOf(fixture);

    expect(button.disabled).toBe(true);
    button.click();
    expect(fixture.componentInstance.checked()).toBe(false);
  });

  it('deaktiviert den nativen Button über setDisabledState und ignoriert Klicks', () => {
    const fixture = createCheckbox();

    fixture.componentInstance.setDisabledState(true);
    fixture.detectChanges();
    const button = buttonOf(fixture);

    expect(button.disabled).toBe(true);
    button.click();
    expect(fixture.componentInstance.checked()).toBe(false);
  });

  it('meldet bei einem aktivierten Klick genau eine Wertänderung', () => {
    const fixture = createCheckbox();
    const onChange = vi.fn<(value: boolean) => void>();
    fixture.componentInstance.registerOnChange(onChange);

    buttonOf(fixture).click();

    expect(fixture.componentInstance.checked()).toBe(true);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it.each([
    ['unchecked', false, false, 'false'],
    ['checked', true, false, 'true'],
    ['mixed', false, true, 'mixed'],
  ] as const)(
    'setzt aria-checked für %s korrekt',
    (_state, checked, indeterminate, ariaChecked) => {
      const fixture = createCheckbox();

      fixture.componentRef.setInput('checked', checked);
      fixture.componentRef.setInput('indeterminate', indeterminate);
      fixture.detectChanges();

      expect(buttonOf(fixture).getAttribute('aria-checked')).toBe(ariaChecked);
    },
  );

  it('überlässt Space und Enter der nativen Buttonsemantik', async () => {
    const template = await readFile(
      resolve('src/app/shared/components/custom-checkbox/custom-checkbox.component.html'),
      'utf8',
    );

    expect(template).not.toMatch(/\((?:key(?:down|up)|keypress)\.(?:space|enter)\)/i);
  });

  it('lässt nur ein selbst gesetztes Häkchen hineinwachsen', () => {
    const fixture = createCheckbox();
    const grows = () =>
      (fixture.nativeElement as HTMLElement).querySelector('svg')?.matches('.animate-scale-in');
    fixture.componentRef.setInput('checked', true);
    fixture.detectChanges();
    expect(grows()).toBe(false);
    buttonOf(fixture).click();
    fixture.detectChanges();
    buttonOf(fixture).click();
    fixture.detectChanges();
    expect(grows()).toBe(true);
  });

  it('vermeidet widersprüchliche Cursor-Klassen auf Host und Button', () => {
    const fixture = createCheckbox();
    const host = fixture.nativeElement as HTMLElement;
    const button = buttonOf(fixture);

    expect(button.classList.contains('cursor-pointer')).toBe(false);
    for (const element of [host, button]) {
      expect(
        element.classList.contains('cursor-pointer') &&
          element.classList.contains('cursor-not-allowed'),
      ).toBe(false);
    }
  });

  it.each([
    ['aktiviert', false, false],
    ['deaktiviert', false, true],
    ['gemischt', true, false],
  ] as const)('besteht AXE im Zustand %s', async (_state, indeterminate, disabled) => {
    const fixture = createCheckbox();

    fixture.componentRef.setInput('indeterminate', indeterminate);
    fixture.componentRef.setInput('disabled', disabled);
    fixture.detectChanges();

    const result = await axe.run(fixture.nativeElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });

    expect(result.violations).toEqual([]);
  });
});
