import '@angular/compiler';
import { inputBinding, signal, twoWayBinding } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { SegmentedChoiceComponent } from './segmented-choice.component';

let restoreRendering: (() => void) | undefined;
beforeAll(async () => {
  restoreRendering = await prepareMarketplaceRendering([
    {
      type: SegmentedChoiceComponent,
      path: 'src/app/shared/components/segmented-choice/segmented-choice.component.ts',
    },
  ]);
});
afterAll(() => restoreRendering?.());

describe('SegmentedChoiceComponent', () => {
  let fixture: ComponentFixture<SegmentedChoiceComponent<'de' | 'en'>>;
  const value = signal<'de' | 'en' | null>('de');
  const disabled = signal(false);
  const appearance = signal<'default' | 'navigation' | 'filter'>('default');

  beforeEach(() => {
    value.set('de');
    disabled.set(false);
    appearance.set('default');
    fixture = TestBed.createComponent(SegmentedChoiceComponent<'de' | 'en'>, {
      bindings: [
        inputBinding('options', () => [
          { value: 'de', label: 'DE' },
          { value: 'en', label: 'EN' },
        ]),
        inputBinding('label', () => 'Sprache'),
        inputBinding('disabled', disabled),
        inputBinding('appearance', appearance),
        twoWayBinding('value', value),
      ],
    });
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  const host = () => fixture.nativeElement as HTMLElement;
  const buttons = () => [...host().querySelectorAll('button')];

  it('benennt die Gruppe und zeigt genau eine gedrückte Möglichkeit', () => {
    expect(host().querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Sprache');
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['DE', 'EN']);
    expect(buttons().map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
    ]);
  });

  it('unterscheidet Seitenmenüs und Filter ohne die Auswahl zu verändern', () => {
    const group = host().querySelector('[role="group"]')!;
    expect(group.matches('.fb-page-tabs, .fb-filter-tabs')).toBe(false);
    appearance.set('navigation');
    fixture.detectChanges();
    expect(group.matches('.fb-page-tabs:not(.fb-filter-tabs)')).toBe(true);
    appearance.set('filter');
    fixture.detectChanges();
    expect(group.matches('.fb-filter-tabs:not(.fb-page-tabs)')).toBe(true);
    expect(buttons()[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('wechselt die Auswahl per Klick und bleibt gesperrt, wenn disabled', () => {
    buttons()[1].click();
    fixture.detectChanges();
    expect(value()).toBe('en');
    expect(buttons().map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]);

    value.set(null);
    fixture.detectChanges();
    expect(buttons().every((button) => button.getAttribute('aria-pressed') === 'false')).toBe(true);

    disabled.set(true);
    fixture.detectChanges();
    expect(buttons().every((button) => button.disabled)).toBe(true);
  });
});
