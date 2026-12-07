import { describe, expect, it } from 'vitest';
import { emptyVintedListingContent } from './vinted-listing-content';
import { evaluateVintedListingHealth } from './vinted-listing-health';

describe('evaluateVintedListingHealth', () => {
  it('meldet fehlende Pflichtfelder in Rot und verhindert 100 % solange ein Pflichtfeld fehlt', () => {
    const summary = evaluateVintedListingHealth({
      content: {
        ...emptyVintedListingContent(),
        title: 'Burberry Kaschmirschal Vintage Rosa',
        description:
          'Weicher Schal aus 100 % Kaschmir in gepflegtem Zustand, Maße 180 x 30 cm.\n\n#Burberry #Kaschmir #Schal #Vintage #Rosa',
        categoryId: 12,
        brandId: 44,
        brandLabel: 'Burberry',
        colorIds: [1],
        colorLabels: ['Rosa'],
        materialIds: [2],
        materialLabels: ['Kaschmir'],
        conditionId: 2,
        packageSizeId: 1,
        priceCents: null,
      },
      photoCount: 5,
      fieldErrors: { price: 'Ergänze bitte: Verkaufspreis.' },
      accountIssue: null,
      schema: null,
      brandAvailable: true,
    });

    expect(summary.tone).toBe('critical');
    expect(summary.requiredMissingCount).toBe(1);
    expect(summary.score).toBeLessThanOrEqual(95);
    expect(summary.items[0]).toMatchObject({ id: 'price', severity: 'required', field: 'price' });
  });

  it('stuft fehlende Empfehlungen wie weniger als 4 Fotos, Material und Hashtags als recommended (orange/gelb) ein', () => {
    const summary = evaluateVintedListingHealth({
      content: {
        ...emptyVintedListingContent(),
        title: 'Nike Pullover M',
        description: 'Guter Zustand.',
        priceCents: 2500,
        categoryId: 5,
        conditionId: 2,
        packageSizeId: 1,
      },
      photoCount: 2,
      fieldErrors: {},
      accountIssue: null,
      schema: null,
      brandAvailable: true,
    });

    expect(summary.tone).toBe('caution');
    expect(summary.requiredMissingCount).toBe(0);
    expect(summary.recommendedMissingCount).toBeGreaterThanOrEqual(4);
    expect(summary.score).toBeGreaterThan(50);
    expect(summary.score).toBeLessThan(100);
    const recommendedIds = summary.items
      .filter((item) => item.severity === 'recommended')
      .map((item) => item.id);
    expect(recommendedIds).toContain('photos-recommended');
    expect(recommendedIds).toContain('brand');
    expect(recommendedIds).toContain('material');
    expect(recommendedIds).toContain('description-hashtags');
  });

  it('erreicht 100 % und tone success wenn alle Pflicht- und Empfehlungspunkte erfüllt sind', () => {
    const summary = evaluateVintedListingHealth({
      content: {
        ...emptyVintedListingContent(),
        title: 'Nike Golf Vintage Wollpullover Herren Beige Gr. S',
        description:
          'Klassischer Vintage-Pullover aus 70 % Wolle mit gesticktem Logo. Kleine Reparatur am Ärmel.\n\n#Nike #NikeGolf #Vintage #Wollpullover #Herrenpullover',
        priceCents: 3900,
        categoryId: 5,
        brandId: 10,
        brandLabel: 'Nike',
        sizeId: 3,
        sizeLabel: 'S',
        colorIds: [1],
        colorLabels: ['Beige'],
        materialIds: [2],
        materialLabels: ['Wolle'],
        conditionId: 2,
        packageSizeId: 1,
      },
      photoCount: 4,
      fieldErrors: {},
      accountIssue: null,
      schema: null,
      brandAvailable: true,
    });

    expect(summary.score).toBe(100);
    expect(summary.tone).toBe('success');
    expect(summary.requiredMissingCount).toBe(0);
    expect(summary.recommendedMissingCount).toBe(0);
    expect(summary.headline).toBe('Vollständig ausgefüllt');
  });

  it('wertet beim Relisten keine vom Original übernommenen Pflichtfelder als fehlend', () => {
    const summary = evaluateVintedListingHealth({
      content: {
        ...emptyVintedListingContent(),
        title: 'Damen Wollmantel',
        description:
          'Gepflegter Wollmantel in Schwarz mit Gürtel, selten getragen.\n\n#wollmantel #mantel #winter #schwarz #damen',
      },
      photoCount: 4,
      fieldErrors: {},
      accountIssue: null,
      schema: null,
      brandAvailable: true,
      relisting: true,
    });

    expect(summary.requiredMissingCount).toBe(0);
    expect(summary.recommendedMissingCount).toBe(0);
    expect(summary.score).toBe(100);
    expect(summary.tone).toBe('success');
  });
});
