import '@angular/compiler';
import { ChangeDetectionStrategy, Component, ɵresolveComponentResources } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DatePickerComponent } from './date-picker.component';

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
}

class DatePickerLabelHostComponent {}

Component({
  selector: 'app-date-picker-label-host',
  imports: [DatePickerComponent],
  template: `
    <label for="sale-date">Verkaufsdatum</label>
    <app-date-picker id="sale-date" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})(DatePickerLabelHostComponent);

let inputMetadataSnapshot: AngularInputMetadata | null = null;

beforeAll(async () => {
  await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
});

describe('DatePickerComponent', () => {
  let component: DatePickerComponent;
  let fixture: ComponentFixture<DatePickerComponent>;

  beforeEach(async () => {
    const metadata = (DatePickerComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
    inputMetadataSnapshot = {
      inputs: metadata.inputs,
      declaredInputs: metadata.declaredInputs,
    };
    metadata.inputs = {
      ...metadata.inputs,
      value: ['value', 1, null],
      id: ['id', 1, null],
      placeholder: ['placeholder', 1, null],
      disabled: ['disabled', 1, null],
      required: ['required', 1, null],
      feldId: ['feldId', 1, null],
      platzhalter: ['platzhalter', 1, null],
    };
    metadata.declaredInputs = {
      ...metadata.declaredInputs,
      value: 'value',
      id: 'id',
      placeholder: 'placeholder',
      disabled: 'disabled',
      required: 'required',
      feldId: 'feldId',
      platzhalter: 'platzhalter',
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DatePickerComponent, DatePickerLabelHostComponent],
    });

    fixture = TestBed.createComponent(DatePickerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    if (!inputMetadataSnapshot) return;
    const metadata = (DatePickerComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
    metadata.inputs = inputMetadataSnapshot.inputs;
    metadata.declaredInputs = inputMetadataSnapshot.declaredInputs;
  });

  it('ordnet ein externes Label dem eindeutigen Datumsfeld zu', () => {
    const hostFixture = TestBed.createComponent(DatePickerLabelHostComponent);
    hostFixture.detectChanges();
    const host = hostFixture.nativeElement as HTMLElement;
    const label = host.querySelector<HTMLLabelElement>('label[for="sale-date"]');
    const input = host.querySelector<HTMLInputElement>('input');

    expect(label).not.toBeNull();
    expect(input).not.toBeNull();
    expect(label?.control).toBe(input);
    expect(host.querySelectorAll('#sale-date')).toHaveLength(1);
    expect(input?.id).toBe('sale-date');
  });

  it('marks the input as required when configured', () => {
    fixture.componentRef.setInput('required', true);
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('input') as HTMLInputElement).required).toBe(true);
  });

  it('should format ISO date correctly for display', () => {
    component.writeValue('2026-09-05');
    fixture.detectChanges();
    expect(component.anzeige()).toBe('05.09.2026');
  });

  it('should toggle calendar open/closed', () => {
    expect(component.istOffen()).toBe(false);
    const mockEvent = new MouseEvent('click');
    component.schalteUm(mockEvent);
    expect(component.istOffen()).toBe(true);
    component.schliesse();
    expect(component.istOffen()).toBe(false);
  });

  it('supports roving keyboard navigation inside the calendar', () => {
    component.writeValue('2026-09-05');
    component.toggle(new MouseEvent('click'));

    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    component.onCalendarKeydown(event, '2026-09-05');

    expect(component.focusedDate()).toBe('2026-09-06');
    expect(event.defaultPrevented).toBe(true);
  });

  it('wartet bei Tastatureingabe auf das vollständige Jahr und akzeptiert Kurzjahre beim Verlassen', () => {
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    for (const key of '21.12.2026') {
      input.value += key;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }
    expect(input.value).toBe('21.12.2026');
    expect(component.value()).toBe('2026-12-21');
    input.value = '02.01.27';
    input.dispatchEvent(new Event('blur'));
    expect(component.value()).toBe('2027-01-02');
    input.value = '31.02.2027';
    input.dispatchEvent(new Event('blur'));
    expect(input.value).toBe('02.01.2027');
  });

  it('rejects impossible calendar dates while parsing input', () => {
    component.writeValue('2026-09-05');
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.value = '31.02.2026';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(component.value()).toBe('2026-09-05');
  });
});
