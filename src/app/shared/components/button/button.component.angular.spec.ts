import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LucideHeart } from '@lucide/angular';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ButtonComponent } from './button.component';

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
}

let inputMetadataSnapshot: AngularInputMetadata | null = null;

beforeAll(async () => {
  await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
});

describe('ButtonComponent', () => {
  it('behält beim Öffnen und Sperren eines Bildwerkzeugs den Bedienzustand bei', () => {
    fixture.componentRef.setInput('variant', 'image-tool');
    fixture.componentRef.setInput('ariaExpanded', true);
    fixture.componentRef.setInput('icon', LucideHeart);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.classList).toContain('bg-media-light/15');
    expect(button.disabled).toBe(true);
    fixture.componentRef.setInput('disabled', false);
    fixture.componentRef.setInput('ariaExpanded', false);
    fixture.detectChanges();
    expect(button.classList).not.toContain('bg-media-light/15');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.disabled).toBe(false);
  });

  it('sichert kleine Bildaktionen in schmalen Ansichten ohne globale Größenänderung ab', () => {
    fixture.componentRef.setInput('variant', 'image-overlay');
    fixture.componentRef.setInput('iconOnly', true);
    fixture.componentRef.setInput('size', 'slim');
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.classList).toContain('max-sm:min-h-11');
    expect(button.classList).toContain('max-sm:min-w-11');
    expect(button.classList).toContain('pointer-coarse:min-w-11');
    expect(button.classList).toContain('w-7');
    fixture.componentRef.setInput('variant', 'secondary');
    fixture.detectChanges();
    expect(button.classList).not.toContain('max-sm:min-w-11');
  });
  it('hält Bildaktionen in beiden Themes lesbar und markiert gemerkte Artikel', () => {
    fixture.componentRef.setInput('variant', 'image-overlay');
    fixture.componentRef.setInput('iconOnly', true);
    fixture.componentRef.setInput('icon', LucideHeart);
    fixture.componentRef.setInput('ariaPressed', false);
    fixture.componentRef.setInput('ariaLabel', 'Zu Favoriten hinzufügen');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('bg-media-ink/85');
    expect(button.classList).toContain('text-white');
    expect(button.classList).toContain('min-h-11');
    expect(button.classList).toContain('min-w-11');
    expect(button.classList).toContain('pointer-coarse:min-h-11');
    expect(button.querySelector('svg')?.classList).not.toContain('fill-current');
    fixture.componentRef.setInput('ariaPressed', true);
    fixture.detectChanges();
    expect(button.classList).toContain('text-fb-brand-strong');
    expect(button.querySelector('svg')?.classList).toContain('fill-current');
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('erlaubt kompakten Aktionen mehrzeilige Texte und erhält die mobile Trefferfläche', () => {
    fixture.componentRef.setInput('wrapLabel', true);
    fixture.componentRef.setInput('density', 'compact');
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.classList).toContain('min-h-7');
    expect(button.classList).toContain('max-sm:min-h-11');
    expect(button.classList).toContain('pointer-coarse:min-h-11');
    expect(button.classList).not.toContain('py-2');
    expect(button.querySelector('span')?.classList).toContain('whitespace-normal');
  });
  it('verkürzt nur ausdrücklich kompakte Listenzeilen und erhält die Touchfläche', () => {
    fixture.componentRef.setInput('variant', 'list-row');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('min-h-18');
    expect(button.classList).toContain('gap-2');
    fixture.componentRef.setInput('density', 'compact');
    fixture.detectChanges();
    expect(button.classList).toContain('min-h-11');
    expect(button.classList).toContain('py-2');
    expect(button.classList).not.toContain('min-h-18');
    expect(button.classList).toContain('pointer-coarse:min-h-11');
  });

  it('liefert den gemessenen Suchauslöser als gemeinsame 36-Pixel-Variante', () => {
    fixture.componentRef.setInput('size', 'search');
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.classList.contains('h-9')).toBe(true);
    expect(button.classList.contains('px-2')).toBe(true);
    expect(button.classList.contains('rounded-md')).toBe(true);
  });
  it('rendert ai-action als eigenständigen KI-Button mit passender Icon-Farbe', () => {
    fixture.componentRef.setInput('variant', 'ai-action');
    fixture.componentRef.setInput('size', 'comfortable');
    fixture.componentRef.setInput('icon', LucideHeart);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('fb-button-ai-action');
    expect(button.classList).toContain('rounded-lg');
    expect(button.classList).toContain('h-10');
    expect(button.querySelector('svg')?.classList).toContain(
      'text-[color:var(--fb-ai-button-icon)]',
    );
  });

  it('übermittelt den umschaltbaren Zustand an den nativen Button', () => {
    fixture.componentRef.setInput('ariaPressed', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button').getAttribute('aria-pressed')).toBe('true');
    fixture.componentRef.setInput('ariaPressed', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button').getAttribute('aria-pressed')).toBe(
      'false',
    );
  });
  let component: ButtonComponent;
  let fixture: ComponentFixture<ButtonComponent>;

  beforeEach(async () => {
    const metadata = (ButtonComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
    inputMetadataSnapshot = {
      inputs: metadata.inputs,
      declaredInputs: metadata.declaredInputs,
    };
    metadata.inputs = {
      ...metadata.inputs,
      variant: ['variant', 1, null],
      tone: ['tone', 1, null],
      size: ['size', 1, null],
      density: ['density', 1, null],
      loading: ['loading', 1, null],
      disabled: ['disabled', 1, null],
      icon: ['icon', 1, null],
      iconPosition: ['iconPosition', 1, null],
      iconOnly: ['iconOnly', 1, null],
      fullWidth: ['fullWidth', 1, null],
      wrapLabel: ['wrapLabel', 1, null],
      contentAlign: ['contentAlign', 1, null],
      type: ['type', 1, null],
      ariaExpanded: ['ariaExpanded', 1, null],
      ariaLabel: ['ariaLabel', 1, null],
      ariaPressed: ['ariaPressed', 1, null],
      title: ['title', 1, null],
      link: ['link', 1, null],
      href: ['href', 1, null],
      target: ['target', 1, null],
      queryParams: ['queryParams', 1, null],
      fragment: ['fragment', 1, null],
    };
    metadata.declaredInputs = {
      ...metadata.declaredInputs,
      variant: 'variant',
      tone: 'tone',
      size: 'size',
      density: 'density',
      loading: 'loading',
      disabled: 'disabled',
      icon: 'icon',
      iconPosition: 'iconPosition',
      iconOnly: 'iconOnly',
      fullWidth: 'fullWidth',
      wrapLabel: 'wrapLabel',
      contentAlign: 'contentAlign',
      type: 'type',
      ariaExpanded: 'ariaExpanded',
      ariaLabel: 'ariaLabel',
      ariaPressed: 'ariaPressed',
      title: 'title',
      link: 'link',
      href: 'href',
      target: 'target',
      queryParams: 'queryParams',
      fragment: 'fragment',
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ButtonComponent],
      providers: [provideRouter([])],
    });

    fixture = TestBed.createComponent(ButtonComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    if (!inputMetadataSnapshot) return;
    const metadata = (ButtonComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
    metadata.inputs = inputMetadataSnapshot.inputs;
    metadata.declaredInputs = inputMetadataSnapshot.declaredInputs;
  });

  it('behält zentrierten Inhalt und die umgebende native Formularzuordnung als Standard', () => {
    const form = document.createElement('form');
    const host = fixture.nativeElement as HTMLElement;
    host.append(form);
    const button = host.querySelector<HTMLButtonElement>('button');
    if (!button) throw new Error('Nativer Button fehlt.');
    form.append(button);

    expect(button.classList).toContain('justify-center');
    expect(button.classList).not.toContain('justify-start');
    expect(button.type).toBe('button');
    expect(button.getAttribute('form')).toBeNull();
    expect(button.form).toBe(form);
  });

  it('should be disabled when disabled input is true', () => {
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(component.effectiveDisabled()).toBe(true);

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(btn.disabled).toBe(true);
  });

  it('richtet vollbreiten Text bei contentAlign start links aus', () => {
    fixture.componentRef.setInput('fullWidth', true);
    fixture.componentRef.setInput('contentAlign', 'start');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button');
    expect(button.classList).toContain('justify-start');
    expect(button.classList).toContain('text-left');
    expect(button.classList).not.toContain('justify-center');
  });

  it('setzt bei einem plain-Button keinen horizontalen Abstand vor den Text', () => {
    fixture.componentRef.setInput('variant', 'plain');
    fixture.componentRef.setInput('fullWidth', true);
    fixture.componentRef.setInput('contentAlign', 'start');
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('px-0');
    expect(button.classList).not.toContain('px-3');
  });

  it('should be disabled and show loading state when loading input is true', () => {
    fixture.componentRef.setInput('loading', true);
    fixture.detectChanges();
    expect(component.effectiveDisabled()).toBe(true);

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
  });

  it('should emit clicked event when active button is clicked', () => {
    let emitted = false;
    component.clicked.subscribe(() => {
      emitted = true;
    });

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    btn.click();
    expect(emitted).toBe(true);
  });

  it('renders a slim icon-only action as a square button', () => {
    fixture.componentRef.setInput('size', 'slim');
    fixture.componentRef.setInput('iconOnly', true);
    fixture.componentRef.setInput('ariaLabel', 'Kosten bearbeiten');
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('h-7');
    expect(button.classList).toContain('w-7');
    expect(button.classList).toContain('px-0');
    expect(button.getAttribute('aria-label')).toBe('Kosten bearbeiten');
  });

  it('färbt jede Tabellenaktion beim Hover und kritische Aktionen rot', () => {
    fixture.componentRef.setInput('variant', 'table-action');
    fixture.componentRef.setInput('size', 'slim');
    fixture.componentRef.setInput('iconOnly', true);
    fixture.componentRef.setInput('ariaLabel', 'Verkauf retournieren');
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.className).toContain('hover:bg-fb-surface-hover');
    expect(button.className).toContain('focus-visible:bg-fb-surface-hover');

    fixture.componentRef.setInput('tone', 'critical');
    fixture.detectChanges();

    expect(button.classList).toContain('h-7');
    expect(button.classList).toContain('w-7');
    expect(button.classList).toContain('rounded-lg');
    expect(button.classList).toContain('justify-center');
    expect(button.className).toContain('--fb-color-critical-surface');
    expect(button.className).toContain('focus-visible:outline-fb-text-primary');
    expect(button.getAttribute('aria-label')).toBe('Verkauf retournieren');
  });

  it('shows a red heart and fills it when the favorite is selected', () => {
    fixture.componentRef.setInput('variant', 'favorite');
    fixture.componentRef.setInput('icon', LucideHeart);
    fixture.componentRef.setInput('iconOnly', true);
    fixture.componentRef.setInput('ariaPressed', false);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('text-fb-critical');
    expect(button.querySelector('svg')?.classList).not.toContain('fill-current');

    fixture.componentRef.setInput('ariaPressed', true);
    fixture.detectChanges();
    expect(button.classList).toContain('bg-fb-critical-surface');
    expect(button.querySelector('svg')?.classList).toContain('fill-current');
  });

  it('füllt einen Umschaltknopf nur im eingeschalteten Zustand dunkel', () => {
    fixture.componentRef.setInput('variant', 'toggle');
    fixture.componentRef.setInput('size', 'slim');
    fixture.componentRef.setInput('ariaPressed', false);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.classList).toContain('bg-fb-surface');
    expect(button.classList).not.toContain('bg-fb-text-primary');

    fixture.componentRef.setInput('ariaPressed', true);
    fixture.detectChanges();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.classList).toContain('bg-fb-text-primary');
    expect(button.classList).toContain('text-fb-surface');
  });

  it('verwendet für neutrale Tabellenaktionen denselben grauen Hover wie die übrigen Controls', () => {
    fixture.componentRef.setInput('variant', 'table-action');
    fixture.componentRef.setInput('tone', 'neutral');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('hover:bg-fb-surface-hover');
  });

  it('renders navigation as a native link with query parameters', () => {
    fixture.componentRef.setInput('link', '/audit');
    fixture.componentRef.setInput('queryParams', { purchaseId: 'purchase-1' });
    fixture.componentRef.setInput('fragment', 'reviews');
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/audit?purchaseId=purchase-1#reviews');
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });

  it('prevents navigation and click output while a linked action is loading', () => {
    fixture.componentRef.setInput('link', '/audit');
    fixture.componentRef.setInput('loading', true);
    fixture.detectChanges();
    let emitted = false;
    component.clicked.subscribe(() => (emitted = true));

    const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBeNull();
    expect(link.getAttribute('aria-disabled')).toBe('true');
    expect(link.getAttribute('tabindex')).toBe('-1');
    link.click();
    expect(emitted).toBe(false);
  });

  it('opens an external action as a native link in a protected new tab', () => {
    fixture.componentRef.setInput('href', 'https://www.vinted.de/items/123');
    fixture.componentRef.setInput('target', '_blank');
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://www.vinted.de/items/123');
    expect(link.target).toBe('_blank');
    expect(link.relList.contains('noopener')).toBe(true);
    expect(link.relList.contains('noreferrer')).toBe(true);
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });

  it('blocks a disabled external link and restores it when enabled', () => {
    fixture.componentRef.setInput('href', 'https://www.vinted.de/items/123');
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    let emitted = false;
    component.clicked.subscribe(() => (emitted = true));

    const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    const click = new MouseEvent('click', { cancelable: true, bubbles: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(emitted).toBe(false);
    expect(link.getAttribute('href')).toBeNull();
    expect(link.getAttribute('aria-disabled')).toBe('true');
    expect(link.tabIndex).toBe(-1);

    fixture.componentRef.setInput('disabled', false);
    fixture.detectChanges();
    expect(link.href).toBe('https://www.vinted.de/items/123');
    expect(link.getAttribute('tabindex')).toBeNull();
    expect(link.target).toBe('_self');
  });
});
