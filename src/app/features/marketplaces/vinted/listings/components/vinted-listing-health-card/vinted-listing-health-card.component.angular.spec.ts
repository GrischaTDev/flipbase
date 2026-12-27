import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import { evaluateVintedListingHealth } from '../../models/vinted-listing-health';
import { VintedListingHealthCardComponent } from './vinted-listing-health-card.component';

let restore: (() => void) | undefined;

beforeAll(async () => {
  const resourceFiles = new Map(
    [...globSync('src/app/**/*.{html,scss}')].map((path) => [basename(path), resolve(path)]),
  );
  await ɵresolveComponentResources((url) => {
    const path = resourceFiles.get(basename(url));
    if (!path) throw new Error(`Unbekannte Komponentenvorlage: ${url}`);
    return Promise.resolve(readFileSync(path, 'utf8'));
  });
  restore = await prepareMarketplaceRendering([
    {
      type: VintedListingHealthCardComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-health-card/vinted-listing-health-card.component.ts',
    },
    {
      type: CardComponent,
      path: 'src/app/shared/components/card/card.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('VintedListingHealthCardComponent', () => {
  it('zeigt den Fortschrittsring, klappt die Checkliste auf und fokussiert offene Felder', () => {
    const summary = evaluateVintedListingHealth({
      content: emptyVintedListingContent(),
      photoCount: 1,
      fieldErrors: { price: 'Ergänze bitte: Verkaufspreis.' },
      accountIssue: null,
      schema: null,
      brandAvailable: true,
    });
    const fixture = TestBed.createComponent(VintedListingHealthCardComponent);
    const selected: string[] = [];
    fixture.componentInstance.fieldSelected.subscribe((field) => selected.push(field));
    fixture.componentRef.setInput('summary', summary);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector<HTMLButtonElement>('[data-health-toggle]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[data-health-score]')?.textContent?.trim()).toBe(
      `${summary.score}%`,
    );
    expect(root.querySelector('#vinted-listing-health-checklist')).toBeNull();

    toggle?.click();
    fixture.detectChanges();

    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    const checklist = root.querySelector('#vinted-listing-health-checklist');
    expect(checklist).not.toBeNull();

    const requiredButtons = root.querySelectorAll<HTMLButtonElement>(
      '[data-health-severity="required"] button',
    );
    const recommendedButtons = root.querySelectorAll<HTMLButtonElement>(
      '[data-health-severity="recommended"] button',
    );
    const doneItems = root.querySelectorAll('[data-health-severity="done"]');
    expect(requiredButtons.length).toBeGreaterThan(0);
    expect(recommendedButtons.length).toBeGreaterThan(0);
    expect(doneItems.length).toBeGreaterThan(0);

    const priceButton = [...requiredButtons].find((button) =>
      button.textContent?.includes('Verkaufspreis'),
    );
    expect(priceButton).toBeDefined();
    priceButton?.click();
    fixture.detectChanges();

    expect(selected).toEqual(['price']);
  });

  it('zeigt bei 100 % den grünen Vollständigkeitszustand ohne offene Punkte', () => {
    const summary = evaluateVintedListingHealth({
      content: {
        ...emptyVintedListingContent(),
        title: 'Damen Kaschmir Schal',
        description:
          'Weicher Schal aus reinem Kaschmir, sehr gepflegt und angenehm zu tragen.\n\n#kaschmir #schal #winter #damen #accessoires',
        priceCents: 3500,
        categoryId: 120,
        brandId: 42,
        brandLabel: 'COS',
        conditionId: 2,
        packageSizeId: 1,
        colorIds: [1],
        colorLabels: ['Beige'],
        materialIds: [44],
        materialLabels: ['Kaschmir'],
      },
      photoCount: 4,
      fieldErrors: {},
      accountIssue: null,
      schema: null,
      brandAvailable: true,
    });
    const fixture = TestBed.createComponent(VintedListingHealthCardComponent);
    fixture.componentRef.setInput('summary', summary);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-health-score]')?.textContent?.trim()).toBe('100%');
    expect(root.textContent).toContain('Vollständig ausgefüllt');

    root.querySelector<HTMLButtonElement>('[data-health-toggle]')?.click();
    fixture.detectChanges();

    expect(root.querySelectorAll('[data-health-severity="required"]').length).toBe(0);
    expect(root.querySelectorAll('[data-health-severity="recommended"]').length).toBe(0);
    expect(root.querySelectorAll('[data-health-severity="done"]').length).toBeGreaterThan(0);
  });
});
