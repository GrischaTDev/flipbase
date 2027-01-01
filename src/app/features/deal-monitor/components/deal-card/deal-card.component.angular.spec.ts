import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { FeedItem } from '../../models/deal-monitor.model';
import { DealFavoritesService } from '../../services/deal-favorites.service';
import { FeedClockService } from '../../services/feed-clock.service';
import { DealCardComponent } from './deal-card.component';

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
  outputs: Record<string, string>;
}

function registerSignalInputs(
  component: unknown,
  inputNames: readonly string[],
  outputNames: readonly string[] = [],
): void {
  const metadata = (component as { ɵcmp: AngularInputMetadata }).ɵcmp;
  metadata.inputs = {
    ...metadata.inputs,
    ...Object.fromEntries(inputNames.map((name) => [name, [name, 1, null]])),
  };
  metadata.declaredInputs = {
    ...metadata.declaredInputs,
    ...Object.fromEntries(inputNames.map((name) => [name, name])),
  };
  metadata.outputs = {
    ...metadata.outputs,
    ...Object.fromEntries(outputNames.map((name) => [name, name])),
  };
}

const item: FeedItem = {
  id: 'listing-1',
  title: 'Adidas Spezial',
  url: 'https://www.vinted.de/items/123',
  image_urls: [1, 2, 3].map((index) => `https://images1.vinted.net/${index}.webp`),
  item_price: 15,
  total_price: 18,
  currency: 'EUR',
  brand: 'Adidas',
  size: '42',
  condition: 'Sehr gut',
  is_hidden: false,
  first_seen_at: '2026-09-27T12:00:00Z',
  catalog_id: null,
  category_path: null,
};

const favorites = {
  ready: () => true,
  busy: () => false,
  error: () => null,
  isFavorite: vi.fn(() => false),
  toggle: vi.fn(),
};

describe('DealCardComponent', () => {
  beforeAll(async () => {
    const resources: Record<string, string> = {
      './deal-card.component.html':
        'src/app/features/deal-monitor/components/deal-card/deal-card.component.html',
      './button.component.html': 'src/app/shared/components/button/button.component.html',
      './button.component.scss': 'src/app/shared/components/button/button.component.scss',
      './card.component.html': 'src/app/shared/components/card/card.component.html',
      './card.component.scss': 'src/app/shared/components/card/card.component.scss',
      './badge.component.html': 'src/app/shared/components/badge/badge.component.html',
      './badge.component.scss': 'src/app/shared/components/badge/badge.component.scss',
    };
    await ɵresolveComponentResources((url) => readFile(resolve(resources[url]!), 'utf8'));
    registerSignalInputs(DealCardComponent, ['item', 'cardStyle'], ['inspect']);
    registerSignalInputs(CardComponent, ['variant', 'padding']);
    registerSignalInputs(BadgeComponent, ['tone', 'size']);
    registerSignalInputs(
      ButtonComponent,
      [
        'density',
        'disabled',
        'variant',
        'size',
        'icon',
        'iconOnly',
        'ariaPressed',
        'ariaLabel',
        'title',
        'href',
        'target',
        'fullWidth',
        'wrapLabel',
        'iconPosition',
      ],
      ['clicked'],
    );
  });

  beforeEach(() => {
    favorites.isFavorite.mockReturnValue(false);
    favorites.toggle.mockClear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: DealFavoritesService, useValue: favorites }],
    });
  });

  it('misst im aktiven Feed die Zeit vom Fund bis zur sichtbaren Karte ohne Artikeldaten', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    let report!: (entries: Partial<IntersectionObserverEntry>[]) => void;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const measure = vi.spyOn(performance, 'measure');
    const fixture = TestBed.createComponent(DealCardComponent);
    const host = fixture.nativeElement as HTMLElement;
    const feed = document.createElement('app-deal-feed-search');
    host.before(feed);
    feed.append(host);
    try {
      const seen = new Date(performance.timeOrigin + performance.now());
      const start = seen.getTime() - performance.timeOrigin;
      fixture.componentRef.setInput('item', { ...item, first_seen_at: seen.toISOString() });
      fixture.detectChanges();
      expect(observe).toHaveBeenCalledWith(host);
      report([{ isIntersecting: true, time: start + 375 }]);
      expect(measure).toHaveBeenCalledWith('flipbase.feed.first_seen_to_visible', {
        start,
        end: start + 375,
      });
      expect(disconnect).toHaveBeenCalled();
    } finally {
      fixture.destroy();
      feed.remove();
      measure.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('zeigt ein Hauptbild, Preis inkl. Käuferschutz, Größe und getrennte Aktionen', async () => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', item);
    fixture.detectChanges();
    const card = fixture.nativeElement as HTMLElement;
    const photos = card.querySelectorAll('article img');
    expect(photos).toHaveLength(1);
    expect(photos[0]?.getAttribute('src')).toBe(item.image_urls[0]);
    expect(card.querySelector('h3')?.textContent).toContain(item.title);
    expect(card.textContent).toContain('Adidas');
    expect(card.textContent).toContain('Gr. 42');
    expect(card.textContent).toContain('Sehr gut');
    expect(
      Array.from(card.querySelectorAll('app-badge')).some((badge) =>
        badge.textContent?.includes('Sehr gut'),
      ),
    ).toBe(true);
    expect(card.textContent).toContain('inkl. Schutz');
    expect(card.querySelector('time')?.getAttribute('datetime')).toBe(item.first_seen_at);
    expect(card.querySelectorAll('app-button')).toHaveLength(4);
    expect((await axe.run(card)).violations).toEqual([]);
  });

  it.each([
    ['Neu mit Etikett', 'success'],
    ['Neu, ohne Etikett', 'success'],
    ['Sehr gut', 'info'],
    ['Gut', 'caution'],
    ['Zufriedenstellend', 'critical'],
    ['Sonstiger Zustand', 'neutral'],
  ] as const)('färbt den Zustand „%s“ als Badge-Ton „%s“', (condition, expectedTone) => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', { ...item, condition });
    fixture.detectChanges();
    expect(fixture.componentInstance.conditionTone()).toBe(expectedTone);
  });

  it('rendert im Listen-Stil Bild, Preis, Badges und getrennte Aktionen barrierefrei', async () => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', item);
    fixture.componentRef.setInput('cardStyle', 'list');
    fixture.detectChanges();
    const card = fixture.nativeElement as HTMLElement;
    expect(card.querySelector('h3')?.textContent).toContain(item.title);
    expect(card.textContent).toContain('Adidas');
    expect(card.textContent).toContain('Gr. 42');
    expect(card.textContent).toContain('Sehr gut');
    expect(card.textContent).toContain('inkl. Schutz');
    expect(card.querySelectorAll('app-button')).toHaveLength(4);
    expect((await axe.run(card)).violations).toEqual([]);
  });

  it('zeigt kein Größen-Badge, wenn ein Artikel keine Größe hat', () => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', { ...item, size: null });
    fixture.detectChanges();
    const card = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.sizeLabel()).toBeNull();
    expect(card.textContent).not.toContain('Größe:');

    fixture.componentRef.setInput('item', { ...item, size: 'Sehr gut' });
    fixture.detectChanges();
    expect(fixture.componentInstance.sizeLabel()).toBeNull();
  });

  it.each(['photo', 'list'])(
    'gruppiert in %s beide Preise vor den Aktionen und lässt das Bild preisfrei',
    (style) => {
      const fixture = TestBed.createComponent(DealCardComponent);
      fixture.componentRef.setInput('item', item);
      fixture.componentRef.setInput('cardStyle', style);
      fixture.detectChanges();
      const card = fixture.nativeElement as HTMLElement;
      const image = card.querySelector('img')!.closest('div')!;
      expect(image.querySelector('time')?.textContent).toContain('Entdeckt');
      expect(image.textContent).not.toContain('€');
      expect(image.querySelector('app-button')).toBeNull();
      expect(card.querySelector('h3 button')?.getAttribute('title')).toBe(item.title);
      const actions = card.querySelector('[aria-label="Artikelaktionen"]')!;
      expect(actions.previousElementSibling?.textContent).toMatch(/15.*18.*inkl\. Schutz/s);
      expect(actions.querySelectorAll('app-button')).toHaveLength(4);
      expect(actions.querySelector('button[aria-label="Kaufen"]')).not.toBeNull();
      expect(actions.querySelector('button[aria-label="Verhandeln"]')).not.toBeNull();
    },
  );

  it('trennt Bild und Titel von Kasse und Verhandlung und öffnet beim Merken nichts', () => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', item);
    const inspected = vi.fn();
    fixture.componentInstance.inspect.subscribe(inspected);
    fixture.detectChanges();
    const card = fixture.nativeElement as HTMLElement;
    card.querySelector<HTMLButtonElement>('button[aria-pressed]')?.click();
    expect(favorites.toggle).toHaveBeenCalledWith(item);
    expect(inspected).not.toHaveBeenCalled();
    card.querySelector<HTMLButtonElement>('button[aria-label$="in Großansicht öffnen"]')?.click();
    card.querySelector<HTMLButtonElement>('h3 button')?.click();
    card.querySelector<HTMLButtonElement>('button[aria-label="Kaufen"]')?.click();
    card.querySelector<HTMLButtonElement>('button[aria-label="Verhandeln"]')?.click();
    expect(inspected.mock.calls).toEqual([
      [{ item, action: null }],
      [{ item, action: null }],
      [{ item, action: 'buy' }],
      [{ item, action: 'offer' }],
    ]);
  });

  it('ersetzt ein defektes Hauptbild durch das nächste sichere Bild und zeigt danach den Leerzustand', () => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', {
      ...item,
      image_urls: ['https://example.test/unsafe.webp', ...item.image_urls],
    });
    fixture.detectChanges();
    const card = fixture.nativeElement as HTMLElement;
    for (const url of item.image_urls) {
      const image = card.querySelector('img');
      expect(image?.getAttribute('src')).toBe(url);
      image?.dispatchEvent(new Event('error'));
      fixture.detectChanges();
    }
    expect(card.querySelector('img')).toBeNull();
    expect(card.textContent).toContain('Kein Artikelbild');
  });

  it('hebt Artikel unter einer Minute grün hervor und färbt ältere neutral grau', () => {
    const clock = TestBed.inject(FeedClockService);
    clock.now.set(new Date('2026-09-27T12:00:35Z'));
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', item);
    fixture.detectChanges();
    expect(fixture.componentInstance.isFresh()).toBe(true);

    clock.now.set(new Date('2026-09-27T12:01:00Z'));
    fixture.detectChanges();
    expect(fixture.componentInstance.isFresh()).toBe(false);
  });

  it('zeigt den Hinweis auf nicht kaufbare Artikel ohne unsicheren Link', () => {
    const fixture = TestBed.createComponent(DealCardComponent);
    fixture.componentRef.setInput('item', { ...item, is_hidden: true, url: 'javascript:alert(1)' });
    const clock = TestBed.inject(FeedClockService);
    const discoveredAt = Date.parse(item.first_seen_at);
    clock.now.set(new Date(discoveredAt + 59_000));
    fixture.detectChanges();
    const card = fixture.nativeElement as HTMLElement;
    const discovered = card.querySelector('time');
    expect(discovered?.textContent).toContain('vor 59 s');

    clock.now.set(new Date(discoveredAt + 60_000));
    fixture.detectChanges();
    expect(discovered?.textContent).toContain('vor 1 min');
    expect(card.textContent).toContain('Noch nicht kaufbar');
    expect(card.querySelector('a')).toBeNull();
  });
});
