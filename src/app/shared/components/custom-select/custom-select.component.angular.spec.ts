import '@angular/compiler';
import { ElementRef, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomSelectComponent, SelectOption } from './custom-select.component';

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
}

const options: readonly SelectOption<string>[] = [
  { value: 'all', label: 'Alle Plattformen' },
  { value: 'ebay', label: 'eBay' },
  { value: 'vinted', label: 'Vinted' },
];

let inputMetadataSnapshot: AngularInputMetadata | null = null;

beforeAll(async () => {
  await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
});

beforeEach(() => {
  const metadata = (CustomSelectComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
  inputMetadataSnapshot = {
    inputs: metadata.inputs,
    declaredInputs: metadata.declaredInputs,
  };
  metadata.inputs = {
    ...metadata.inputs,
    options: ['options', 1, null],
    searchable: ['searchable', 1, null],
    keepSelectionWhileSearching: ['keepSelectionWhileSearching', 1, null],
    value: ['value', 1, null],
    placeholder: ['placeholder', 1, null],
    variant: ['variant', 1, null],
    size: ['size', 1, null],
    disabled: ['disabled', 1, null],
    widthClass: ['widthClass', 1, null],
    openDirection: ['openDirection', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    triggerId: ['triggerId', 1, null],
    actionLabel: ['actionLabel', 1, null],
    required: ['required', 1, null],
    leadingIcon: ['leadingIcon', 1, null],
    leadingImage: ['leadingImage', 1, null],
    valuePrefix: ['valuePrefix', 1, null],
    touchPresentation: ['touchPresentation', 1, null],
    sheetTitle: ['sheetTitle', 1, null],
  };
  metadata.declaredInputs = {
    ...metadata.declaredInputs,
    options: 'options',
    searchable: 'searchable',
    keepSelectionWhileSearching: 'keepSelectionWhileSearching',
    value: 'value',
    placeholder: 'placeholder',
    variant: 'variant',
    size: 'size',
    disabled: 'disabled',
    widthClass: 'widthClass',
    openDirection: 'openDirection',
    ariaLabel: 'ariaLabel',
    triggerId: 'triggerId',
    actionLabel: 'actionLabel',
    required: 'required',
    leadingIcon: 'leadingIcon',
    leadingImage: 'leadingImage',
    valuePrefix: 'valuePrefix',
    touchPresentation: 'touchPresentation',
    sheetTitle: 'sheetTitle',
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [CustomSelectComponent] });
});

afterEach(() => {
  try {
    TestBed.resetTestingModule();
  } finally {
    if (inputMetadataSnapshot) {
      const metadata = (CustomSelectComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
      metadata.inputs = inputMetadataSnapshot.inputs;
      metadata.declaredInputs = inputMetadataSnapshot.declaredInputs;
      inputMetadataSnapshot = null;
    }
  }
});

function createSelect(
  config: {
    value?: string | null;
    variant?: 'default' | 'pill' | 'filter' | 'toolbar' | 'chip';
    disabled?: boolean;
    triggerId?: string;
    options?: readonly SelectOption<string>[];
    actionLabel?: string;
    required?: boolean;
    searchable?: boolean;
  } = {},
) {
  const fixture = TestBed.createComponent(CustomSelectComponent<string>);
  fixture.componentRef.setInput('options', config.options ?? options);
  fixture.componentRef.setInput('ariaLabel', 'Plattform filtern');
  if (config.variant) fixture.componentRef.setInput('variant', config.variant);
  if (config.disabled !== undefined) fixture.componentRef.setInput('disabled', config.disabled);
  if (config.triggerId) fixture.componentRef.setInput('triggerId', config.triggerId);
  if (config.actionLabel) fixture.componentRef.setInput('actionLabel', config.actionLabel);
  if (config.required !== undefined) fixture.componentRef.setInput('required', config.required);
  if (config.searchable !== undefined)
    fixture.componentRef.setInput('searchable', config.searchable);
  fixture.componentInstance.writeValue(config.value ?? null);
  fixture.detectChanges();

  const componentWithTriggerQuery = fixture.componentInstance as unknown as {
    trigger: () => ElementRef<HTMLElement>;
  };
  try {
    componentWithTriggerQuery.trigger();
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('NG0951')) throw error;
    Object.defineProperty(componentWithTriggerQuery, 'trigger', {
      value: () => new ElementRef(triggerOf(fixture)),
    });
  }
  Object.defineProperty(fixture.componentInstance, 'panel', {
    value: () => {
      const panel = fixture.nativeElement.querySelector('[role="listbox"]');
      return panel ? new ElementRef(panel) : undefined;
    },
  });
  return fixture;
}

function triggerOf(fixture: ReturnType<typeof createSelect>): HTMLButtonElement | HTMLInputElement {
  return fixture.nativeElement.querySelector('[role="combobox"], button') as
    HTMLButtonElement | HTMLInputElement;
}

function optionElements(fixture: ReturnType<typeof createSelect>): HTMLButtonElement[] {
  const semanticOptions = fixture.nativeElement.querySelectorAll('[role="option"]');
  return Array.from(
    semanticOptions.length
      ? semanticOptions
      : fixture.nativeElement.querySelectorAll('.custom-select-menu button'),
  );
}

it('zeigt den Status der Option im Menü und beschreibt die ausgewählte Option am Auslöser', () => {
  const fixture = createSelect({
    value: 'blocked',
    options: [
      { value: 'blocked', label: 'Konto A', badge: { text: 'Konto gesperrt', tone: 'critical' } },
      { value: 'open', label: 'Konto B' },
      { value: 'archive', label: 'Konto C', listBadge: { text: 'Gesperrt', tone: 'critical' } },
    ],
  });
  const trigger = triggerOf(fixture);
  expect(trigger.getAttribute('aria-describedby')).toBe(trigger.querySelector('app-badge')?.id);
  trigger.click();
  fixture.detectChanges();
  const [blocked, open, archive] = optionElements(fixture);
  expect(blocked.querySelector('app-badge')?.textContent?.trim()).toBe('Konto gesperrt');
  expect(open.querySelector('app-badge')).toBeNull();
  expect(archive.querySelector('app-badge')?.textContent?.trim()).toBe('Gesperrt');
  open.click();
  fixture.detectChanges();
  expect(trigger.querySelector('app-badge')).toBeNull();
  expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  trigger.click();
  fixture.detectChanges();
  optionElements(fixture)[2].click();
  fixture.detectChanges();
  expect(trigger.textContent).toContain('Konto C');
  expect(trigger.querySelector('app-badge')).toBeNull();
  expect(trigger.hasAttribute('aria-describedby')).toBe(false);
});

it('zeigt das Auswahlhäkchen ausschließlich bei der gewählten Option', () => {
  const fixture = createSelect({ value: 'ebay' });
  triggerOf(fixture).click();
  fixture.detectChanges();
  const renderedOptions = optionElements(fixture);
  expect(renderedOptions).toHaveLength(3);
  for (const option of renderedOptions) {
    const check = option.querySelector('svg');
    expect(check).not.toBeNull();
    expect(check?.classList.contains('invisible')).toBe(
      option.getAttribute('aria-selected') !== 'true',
    );
  }
  fixture.componentInstance.writeValue('vinted');
  fixture.detectChanges();
  for (const option of optionElements(fixture)) {
    expect(option.querySelector('svg')?.classList.contains('invisible')).toBe(
      option.getAttribute('aria-selected') !== 'true',
    );
  }
});

function activeIndexOf(fixture: ReturnType<typeof createSelect>): number {
  const component = fixture.componentInstance as unknown as { activeIndex?: () => number };
  return component.activeIndex?.() ?? -1;
}

function keydown(fixture: ReturnType<typeof createSelect>, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  triggerOf(fixture).dispatchEvent(event);
  fixture.detectChanges();
  return event;
}

async function flushQueuedFocus(fixture: ReturnType<typeof createSelect>): Promise<void> {
  await Promise.resolve();
  fixture.detectChanges();
}

describe('CustomSelectComponent', () => {
  it('behält eine Inseratauswahl beim Abbruch der Suche und übernimmt erst den gewählten Treffer', async () => {
    const fixture = createSelect({
      searchable: true,
      value: '38',
      options: [
        { value: '38', label: 'Schuhgröße 38' },
        { value: '42', label: 'Schuhgröße 42' },
      ],
    });
    fixture.componentRef.setInput('keepSelectionWhileSearching', true);
    fixture.detectChanges();
    const changed = vi.fn();
    fixture.componentInstance.registerOnChange(changed);
    const field = triggerOf(fixture) as HTMLInputElement;
    for (const key of ['Escape', 'Enter']) {
      field.click();
      field.value = '42';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      expect(fixture.componentInstance.value()).toBe('38');
      expect(changed).not.toHaveBeenCalled();
      keydown(fixture, key);
      await flushQueuedFocus(fixture);
      expect(field.value).toBe(key === 'Escape' ? 'Schuhgröße 38' : 'Schuhgröße 42');
    }
    expect(changed).toHaveBeenCalledExactlyOnceWith('42');
  });
  it('sucht im Auswahlfeld und übernimmt nur einen tatsächlich gewählten Eintrag', async () => {
    const fixture = createSelect({
      searchable: true,
      required: true,
      value: 'camera',
      options: [
        { value: 'camera', label: 'Kamera · Einzelstück', searchText: 'Canon Foto' },
        { value: 'hub', label: 'USB-C Hub · Mengenbestand: 4', searchText: 'Anker Zubehör' },
      ],
    });
    const onChange = vi.fn<(value: string | null) => void>();
    fixture.componentInstance.registerOnChange(onChange);
    const field = triggerOf(fixture) as HTMLInputElement;

    expect(field.tagName).toBe('INPUT');
    expect(field.getAttribute('aria-autocomplete')).toBe('list');
    expect(field.getAttribute('aria-required')).toBe('true');
    expect(field.value).toBe('Kamera · Einzelstück');
    field.click();
    field.value = 'Anker';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();

    expect(optionElements(fixture).map((option) => option.textContent?.trim())).toEqual([
      'USB-C Hub · Mengenbestand: 4',
    ]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
    expect(fixture.componentInstance.value()).toBeNull();
    keydown(fixture, 'Enter');
    await flushQueuedFocus(fixture);

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith('hub');
    expect(fixture.componentInstance.value()).toBe('hub');
    expect(field.value).toBe('USB-C Hub · Mengenbestand: 4');
    expect(fixture.componentInstance.isOpen()).toBe(false);
  });

  it('hebt nur den leeren Platzhalter beim Überfahren in die zweite Textfarbe', () => {
    for (const variant of ['default', 'pill', 'filter', 'toolbar'] as const) {
      const fixture = createSelect({ variant });
      const trigger = triggerOf(fixture);
      const label = trigger.querySelector('span.truncate')!;

      expect(trigger.classList).toContain('group');
      expect(label.classList).toContain('text-fb-text-muted');
      expect(label.classList).toContain('group-hover:text-fb-text-secondary');

      fixture.componentInstance.writeValue(options[0].value);
      fixture.detectChanges();
      expect(label.classList).not.toContain('text-fb-text-muted');
      expect(label.classList).not.toContain('group-hover:text-fb-text-secondary');
      fixture.destroy();
    }
  });

  it('kennzeichnet eine verpflichtende Auswahl für Hilfstechnologien', () => {
    const fixture = createSelect({ required: true });

    expect(triggerOf(fixture).getAttribute('aria-required')).toBe('true');
  });

  it('zeigt im Filterchip Profilbild und Präfix vor dem Wert', () => {
    const fixture = createSelect({ value: 'ebay', variant: 'chip' });
    fixture.componentRef.setInput('leadingImage', 'https://images.example.test/me.jpg');
    fixture.componentRef.setInput('valuePrefix', 'Plattform:');
    fixture.detectChanges();

    const trigger = triggerOf(fixture);
    expect(trigger.classList).toContain('fb-select-chip');
    expect(trigger.querySelector('img')?.getAttribute('src')).toBe(
      'https://images.example.test/me.jpg',
    );
    expect(trigger.querySelector('[data-value-prefix]')?.getAttribute('data-prefix')).toBe(
      'Plattform:',
    );
    expect(trigger.textContent?.replace(/\s+/g, ' ').trim()).toBe('eBay');
  });

  it('öffnet bei Touchbedienung ein Blatt, das per Tippen außerhalb schließt', () => {
    const matchMedia = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation(
        (query) => ({ matches: query === '(pointer: coarse)' }) as MediaQueryList,
      );
    try {
      const fixture = createSelect({ variant: 'chip' });
      fixture.componentRef.setInput('touchPresentation', 'sheet');
      fixture.componentRef.setInput('sheetTitle', 'Plattform');
      fixture.detectChanges();

      triggerOf(fixture).click();
      fixture.detectChanges();
      const sheet = fixture.nativeElement.querySelector(
        '[data-custom-select-sheet]',
      ) as HTMLElement;
      expect(sheet?.textContent).toContain('Plattform');
      expect(sheet.querySelectorAll('[role="option"]')).toHaveLength(3);
      expect(fixture.nativeElement.querySelector('.custom-select-menu')).toBeNull();

      sheet.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.isOpen()).toBe(false);
    } finally {
      matchMedia.mockRestore();
    }
  });

  it('zeigt eine getrennte Aktion am Ende des geöffneten Menüs', () => {
    const fixture = createSelect({ actionLabel: 'Verkäufer erstellen' });
    const action = vi.fn();
    fixture.componentInstance.action.subscribe(action);

    triggerOf(fixture).click();
    fixture.detectChanges();
    const actionButton = fixture.nativeElement.querySelector(
      '[data-custom-select-action]',
    ) as HTMLButtonElement | null;
    actionButton?.click();

    expect(actionButton?.textContent).toContain('Verkäufer erstellen');
    expect(action).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.isOpen()).toBe(false);
  });

  it('stellt den Fokus vor einer Dialogaktion auf den bleibenden Auslöser zurück', () => {
    const fixture = createSelect({ actionLabel: 'Verkäufer erstellen', searchable: true });
    const trigger = triggerOf(fixture);
    const focusedAtAction: Element[] = [];
    fixture.componentInstance.action.subscribe(() => focusedAtAction.push(document.activeElement!));
    trigger.click();
    fixture.detectChanges();
    const action = fixture.nativeElement.querySelector(
      '[data-custom-select-action]',
    ) as HTMLButtonElement;
    action.focus();
    action.click();
    expect(focusedAtAction).toEqual([trigger]);
    expect(fixture.componentInstance.isOpen()).toBe(false);
  });
  it.each(['default', 'pill', 'filter'] as const)(
    'rendert die %s-Variante als benannte geschlossene Combobox',
    (variant) => {
      const fixture = createSelect({ variant });
      const trigger = triggerOf(fixture);

      expect(trigger.tagName).toBe('BUTTON');
      expect(trigger.getAttribute('role')).toBe('combobox');
      expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.getAttribute('aria-label')).toBe('Plattform filtern');
      expect(trigger.hasAttribute('aria-controls')).toBe(false);
      expect(trigger.hasAttribute('aria-activedescendant')).toBe(false);

      keydown(fixture, 'ArrowDown');
      expect(fixture.componentInstance.isOpen()).toBe(true);
    },
  );

  it('verknüpft Trigger, Listbox und aktive Option nur im geöffneten Zustand', () => {
    const fixture = createSelect({ value: 'ebay' });
    const trigger = triggerOf(fixture);

    trigger.click();
    fixture.detectChanges();

    const listbox = fixture.nativeElement.querySelector('[role="listbox"]') as HTMLElement | null;
    const activeId = trigger.getAttribute('aria-activedescendant');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(listbox?.id ?? null);
    expect(activeId).not.toBeNull();
    expect(fixture.nativeElement.querySelector(`#${activeId}`)?.getAttribute('role')).toBe(
      'option',
    );
    expect(optionElements(fixture).map((option) => option.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
    ]);
  });

  it('vergibt über zwei Instanzen hinweg eindeutige IDs und respektiert eine triggerId', () => {
    const first = createSelect({ triggerId: 'dashboard-platform' });
    const second = createSelect();
    triggerOf(first).click();
    triggerOf(second).click();
    first.detectChanges();
    second.detectChanges();

    const ids = [first, second].flatMap((fixture) =>
      Array.from(fixture.nativeElement.querySelectorAll('[id]'), (element: Element) => element.id),
    );
    expect(triggerOf(first).id).toBe('dashboard-platform');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('schließt eine offene Instanz, wenn der Trigger einer anderen Instanz geklickt wird', () => {
    const first = createSelect();
    const second = createSelect();
    triggerOf(first).click();
    first.detectChanges();

    triggerOf(second).click();
    first.detectChanges();
    second.detectChanges();

    expect(first.componentInstance.isOpen()).toBe(false);
    expect(second.componentInstance.isOpen()).toBe(true);
  });

  it.each([
    ['Enter', 'vinted', 2],
    [' ', null, 0],
  ] as const)(
    'öffnet mit %s und aktiviert die gewählte oder erste Option',
    (key, value, expectedIndex) => {
      const fixture = createSelect({ value });

      const event = keydown(fixture, key);

      expect(event.defaultPrevented).toBe(true);
      expect(fixture.componentInstance.isOpen()).toBe(true);
      expect(activeIndexOf(fixture)).toBe(expectedIndex);
      expect(fixture.componentInstance.value()).toBe(value);
    },
  );

  it('öffnet mit ArrowDown bei der Auswahl und navigiert vorwärts mit Endbegrenzung', () => {
    const fixture = createSelect({ value: 'ebay' });

    keydown(fixture, 'ArrowDown');
    expect(activeIndexOf(fixture)).toBe(1);
    keydown(fixture, 'ArrowDown');
    expect(activeIndexOf(fixture)).toBe(2);
    keydown(fixture, 'ArrowDown');

    expect(activeIndexOf(fixture)).toBe(2);
    expect(fixture.componentInstance.value()).toBe('ebay');

    const fixtureWithoutSelection = createSelect();
    keydown(fixtureWithoutSelection, 'ArrowDown');
    expect(activeIndexOf(fixtureWithoutSelection)).toBe(0);
  });

  it('scrollt die per Tastatur aktivierte Option einer langen Liste in den sichtbaren Bereich', async () => {
    const longOptions = Array.from({ length: 12 }, (_, index) => ({
      value: `platform-${index}`,
      label: `Plattform ${index}`,
    }));
    const fixture = createSelect({ options: longOptions });
    keydown(fixture, 'ArrowDown');
    const panel = fixture.nativeElement.querySelector('[role="listbox"]') as HTMLElement;
    Object.defineProperty(panel, 'clientHeight', { value: 120 });
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 160, 120));
    const lastOption = optionElements(fixture)[11];
    vi.spyOn(lastOption, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 354, 160, 36));
    const scrollIntoView = vi.fn<(options?: ScrollIntoViewOptions) => void>();
    Object.defineProperty(lastOption, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });

    keydown(fixture, 'End');
    await fixture.whenRenderingDone();

    expect(triggerOf(fixture).getAttribute('aria-activedescendant')).toBe(lastOption?.id);
    expect(panel.scrollTop).toBe(170);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each([
    { top: 80, expectedScrollTop: 40 },
    { top: 140, expectedScrollTop: 60 },
  ])(
    'scrollt nur das Panel zur oberen Option oder lässt eine sichtbare Option stehen ($top)',
    async ({ top, expectedScrollTop }) => {
      const fixture = createSelect({ value: 'vinted' });
      keydown(fixture, 'ArrowDown');
      const panel = fixture.nativeElement.querySelector('[role="listbox"]') as HTMLElement;
      panel.scrollTop = 60;
      Object.defineProperty(panel, 'clientHeight', { value: 120 });
      vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 160, 120));
      const firstOption = optionElements(fixture)[0];
      vi.spyOn(firstOption, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 160, 36));
      const scrollIntoView = vi.fn(() => document.body.dispatchEvent(new Event('scroll')));
      Object.defineProperty(firstOption, 'scrollIntoView', { value: scrollIntoView });

      keydown(fixture, 'Home');
      await fixture.whenRenderingDone();

      expect(panel.scrollTop).toBe(expectedScrollTop);
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(fixture.componentInstance.isOpen()).toBe(true);
    },
  );

  it('lässt das Panel bei Listenscroll und verspätetem Fokusscroll offen und schließt bei bewegtem Anker', () => {
    const fixture = createSelect();
    const triggerRect = vi.spyOn(triggerOf(fixture), 'getBoundingClientRect');
    triggerRect.mockReturnValue(new DOMRect(10, 100, 160, 32));
    triggerOf(fixture).click();
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('[role="listbox"]') as HTMLElement;

    panel.dispatchEvent(new Event('scroll'));
    expect(fixture.componentInstance.isOpen()).toBe(true);

    document.body.dispatchEvent(new Event('scroll'));
    expect(fixture.componentInstance.isOpen()).toBe(true);

    triggerRect.mockReturnValue(new DOMRect(10, 80, 160, 32));
    document.body.dispatchEvent(new Event('scroll'));
    expect(fixture.componentInstance.isOpen()).toBe(false);
  });

  it('öffnet mit ArrowUp ohne Auswahl am Ende und navigiert rückwärts mit Startbegrenzung', () => {
    const fixture = createSelect();

    keydown(fixture, 'ArrowUp');
    expect(activeIndexOf(fixture)).toBe(2);
    keydown(fixture, 'ArrowUp');
    keydown(fixture, 'ArrowUp');
    keydown(fixture, 'ArrowUp');

    expect(activeIndexOf(fixture)).toBe(0);
    expect(fixture.componentInstance.value()).toBeNull();

    const fixtureWithSelection = createSelect({ value: 'ebay' });
    keydown(fixtureWithSelection, 'ArrowUp');
    expect(activeIndexOf(fixtureWithSelection)).toBe(1);
  });

  it('aktiviert mit Home und End die erste und letzte Option ohne Wertänderung', () => {
    const fixture = createSelect({ value: 'ebay' });
    keydown(fixture, 'Enter');

    keydown(fixture, 'End');
    expect(activeIndexOf(fixture)).toBe(2);
    keydown(fixture, 'Home');

    expect(activeIndexOf(fixture)).toBe(0);
    expect(fixture.componentInstance.value()).toBe('ebay');
  });

  it('behält bei einer leeren Optionsliste den aktiven Index -1 ohne aktiven Nachfahren', () => {
    const fixture = createSelect({ options: [] });

    keydown(fixture, 'ArrowDown');

    expect(activeIndexOf(fixture)).toBe(-1);
    expect(triggerOf(fixture).hasAttribute('aria-activedescendant')).toBe(false);
    expect(optionElements(fixture)).toEqual([]);
  });

  it.each(['Enter', ' '] as const)(
    'korrigiert nach signalbasiertem Schrumpfen den aktiven Index und wählt mit %s',
    (key) => {
      const fixture = createSelect({ value: 'vinted' });
      const onChange = vi.fn<(value: string | null) => void>();
      fixture.componentInstance.registerOnChange(onChange);
      keydown(fixture, 'ArrowDown');

      fixture.componentRef.setInput('options', options.slice(0, 1));
      fixture.detectChanges();

      expect(activeIndexOf(fixture)).toBe(0);
      expect(triggerOf(fixture).getAttribute('aria-activedescendant')).toBe(
        optionElements(fixture)[0]?.id,
      );

      keydown(fixture, key);

      expect(fixture.componentInstance.value()).toBe('all');
      expect(onChange).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenCalledWith('all');
    },
  );

  it.each(['Enter', ' '] as const)(
    'bewahrt nach Entfernen einer vorherigen Option den aktiven Wert und wählt mit %s nie den alten Index',
    (key) => {
      const initialOptions: readonly SelectOption<string>[] = [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
        { value: 'c', label: 'C' },
      ];
      const fixture = createSelect({ options: initialOptions });
      const onChange = vi.fn<(value: string | null) => void>();
      fixture.componentInstance.registerOnChange(onChange);
      keydown(fixture, 'ArrowDown');
      keydown(fixture, 'ArrowDown');
      expect(activeIndexOf(fixture)).toBe(1);

      fixture.componentRef.setInput('options', [
        { value: 'b', label: 'B neu' },
        { value: 'c', label: 'C neu' },
      ]);
      fixture.detectChanges();

      expect(activeIndexOf(fixture)).toBe(0);
      expect(triggerOf(fixture).getAttribute('aria-activedescendant')).toBe(
        optionElements(fixture)[0]?.id,
      );
      expect(optionElements(fixture)[0]?.textContent).toContain('B neu');

      keydown(fixture, key);

      expect(fixture.componentInstance.value()).toBe('b');
      expect(onChange).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenCalledWith('b');
      expect(onChange).not.toHaveBeenCalledWith('c');
    },
  );

  it('folgt nach signalbasiertem Schrumpfen einer erhaltenen Auswahl an ihren neuen Index', () => {
    const fixture = createSelect({ value: 'vinted' });
    keydown(fixture, 'ArrowDown');

    fixture.componentRef.setInput('options', [options[2], options[0]]);
    fixture.detectChanges();

    expect(activeIndexOf(fixture)).toBe(0);
    expect(triggerOf(fixture).getAttribute('aria-activedescendant')).toBe(
      optionElements(fixture)[0]?.id,
    );
  });

  it('setzt den aktiven Index beim Leeren einer geöffneten Optionsliste auf -1', () => {
    const fixture = createSelect({ value: 'vinted' });
    keydown(fixture, 'ArrowDown');

    fixture.componentRef.setInput('options', []);
    fixture.detectChanges();

    expect(activeIndexOf(fixture)).toBe(-1);
    expect(triggerOf(fixture).hasAttribute('aria-activedescendant')).toBe(false);
  });

  it.each(['Enter', ' '] as const)(
    'wählt mit %s die aktive Option genau einmal und stellt den Triggerfokus wieder her',
    async (key) => {
      const fixture = createSelect();
      const onChange = vi.fn<(value: string | null) => void>();
      fixture.componentInstance.registerOnChange(onChange);
      keydown(fixture, 'ArrowDown');
      keydown(fixture, 'ArrowDown');
      optionElements(fixture)[1]?.focus();

      keydown(fixture, key);
      await flushQueuedFocus(fixture);

      expect(fixture.componentInstance.value()).toBe('ebay');
      expect(onChange).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenCalledWith('ebay');
      expect(fixture.componentInstance.isOpen()).toBe(false);
      expect(document.activeElement).toBe(triggerOf(fixture));
    },
  );

  it('schließt mit Escape ohne Wertänderung und stellt den Triggerfokus wieder her', async () => {
    const fixture = createSelect({ value: 'ebay' });
    const onChange = vi.fn<(value: string | null) => void>();
    const bubbled = vi.fn();
    fixture.nativeElement.addEventListener('keydown', bubbled);
    fixture.componentInstance.registerOnChange(onChange);
    keydown(fixture, 'ArrowDown');
    optionElements(fixture)[0]?.focus();
    bubbled.mockClear();

    keydown(fixture, 'Escape');
    await flushQueuedFocus(fixture);

    expect(fixture.componentInstance.isOpen()).toBe(false);
    expect(fixture.componentInstance.value()).toBe('ebay');
    expect(onChange).not.toHaveBeenCalled();
    expect(bubbled).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(triggerOf(fixture));
  });

  it('schließt mit Tab ohne preventDefault und überlässt die Fokusbewegung dem Browser', () => {
    const fixture = createSelect();
    keydown(fixture, 'Enter');
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    const preventDefault = vi.spyOn(event, 'preventDefault');

    triggerOf(fixture).dispatchEvent(event);
    fixture.detectChanges();

    expect(fixture.componentInstance.isOpen()).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('meldet Fokus und anschließendes Verlassen ohne Öffnen als berührt', () => {
    const fixture = createSelect();
    const onTouched = vi.fn<() => void>();
    fixture.componentInstance.registerOnTouched(onTouched);

    triggerOf(fixture).focus();
    triggerOf(fixture).blur();
    fixture.detectChanges();

    expect(fixture.componentInstance.isOpen()).toBe(false);
    expect(fixture.componentInstance.value()).toBeNull();
    expect(onTouched).toHaveBeenCalledOnce();
  });

  it('wählt per Pointer genau einmal und stellt den Triggerfokus wieder her', async () => {
    const fixture = createSelect();
    const onChange = vi.fn<(value: string | null) => void>();
    fixture.componentInstance.registerOnChange(onChange);
    triggerOf(fixture).click();
    fixture.detectChanges();
    optionElements(fixture)[2]?.focus();

    optionElements(fixture)[2]?.click();
    fixture.detectChanges();
    await flushQueuedFocus(fixture);

    expect(fixture.componentInstance.value()).toBe('vinted');
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith('vinted');
    expect(fixture.componentInstance.isOpen()).toBe(false);
    expect(document.activeElement).toBe(triggerOf(fixture));
  });

  it('löst nach Pointer-Auswahl und Schließen keinen späteren Scroll aus', async () => {
    const fixture = createSelect();
    triggerOf(fixture).click();
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('[role="listbox"]') as HTMLElement;
    Object.defineProperty(panel, 'clientHeight', { value: 120 });
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 160, 120));
    const setScrollTop = vi.fn<(scrollTop: number) => void>();
    Object.defineProperty(panel, 'scrollTop', {
      get: () => 0,
      set: setScrollTop,
    });
    vi.spyOn(optionElements(fixture)[0], 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 354, 160, 36),
    );

    optionElements(fixture)[1]?.click();
    fixture.detectChanges();
    await fixture.whenRenderingDone();

    expect(fixture.componentInstance.isOpen()).toBe(false);
    expect(setScrollTop).not.toHaveBeenCalled();
  });

  it('schließt bei einem Außenklick ohne Wertänderung', () => {
    const fixture = createSelect({ value: 'ebay' });
    const onChange = vi.fn<(value: string | null) => void>();
    fixture.componentInstance.registerOnChange(onChange);
    triggerOf(fixture).click();
    fixture.detectChanges();

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();

    expect(fixture.componentInstance.isOpen()).toBe(false);
    expect(fixture.componentInstance.value()).toBe('ebay');
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(['Input', 'CVA'] as const)(
    'schließt bei dynamischer %s-Deaktivierung ohne Fokusrestauration und blockiert weitere Aktionen',
    (source) => {
      const fixture = createSelect();
      const onChange = vi.fn<(value: string | null) => void>();
      fixture.componentInstance.registerOnChange(onChange);
      const outsideButton = document.createElement('button');
      document.body.append(outsideButton);

      triggerOf(fixture).click();
      fixture.detectChanges();
      expect(activeIndexOf(fixture)).toBe(0);
      outsideButton.focus();
      if (source === 'Input') fixture.componentRef.setInput('disabled', true);
      else fixture.componentInstance.setDisabledState(true);
      fixture.detectChanges();

      expect(fixture.componentInstance.isOpen()).toBe(false);
      expect(activeIndexOf(fixture)).toBe(-1);
      expect(document.activeElement).toBe(outsideButton);

      keydown(fixture, 'Enter');

      expect(fixture.componentInstance.value()).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
      triggerOf(fixture).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(fixture.componentInstance.isOpen()).toBe(false);
      expect(triggerOf(fixture).disabled).toBe(true);
      expect(triggerOf(fixture).getAttribute('aria-disabled')).toBe('true');
      outsideButton.remove();
    },
  );

  it.each([
    ['geschlossen', false, false],
    ['geöffnet', true, false],
    ['mit Erstellen-Aktion', true, false],
    ['deaktiviert', false, true],
  ] as const)('besteht AXE im Zustand %s', async (_state, open, disabled) => {
    const fixture = createSelect({
      disabled,
      actionLabel: _state === 'mit Erstellen-Aktion' ? 'Verkäufer erstellen' : undefined,
    });
    if (open) {
      triggerOf(fixture).click();
      fixture.detectChanges();
    }

    const result = await axe.run(fixture.nativeElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });

    expect(result.violations).toEqual([]);
  });
});

it('behält Auswahl und Tastaturbedienung mit dem gemeinsamen Standardmenü', () => {
  const fixture = createSelect({ value: 'vinted' });
  fixture.detectChanges();
  const changed = vi.fn();
  fixture.componentInstance.registerOnChange(changed);
  expect(triggerOf(fixture).textContent).toContain('Vinted');
  keydown(fixture, 'ArrowDown');
  expect(fixture.nativeElement.querySelector('.macos-menu')).not.toBeNull();
  const selected = optionElements(fixture).find(
    (option) => option.getAttribute('aria-selected') === 'true',
  );
  expect(selected?.querySelector('svg')?.classList.contains('invisible')).toBe(false);
  keydown(fixture, 'Home');
  keydown(fixture, 'Enter');
  expect(changed).toHaveBeenCalledWith('all');
  expect(fixture.nativeElement.querySelector('[role="listbox"]')).toBeNull();
});
