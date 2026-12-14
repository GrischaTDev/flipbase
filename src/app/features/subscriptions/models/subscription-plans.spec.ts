import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { betaTotal, includesFeature, plans, subscriptionTotal } from './subscription-plans';
describe('Kontoweite Tarifauswahl', () => {
  it('berechnet ganze Cent mit einem Inklusivkonto und beliebig vielen Zusatzkonten', () => {
    expect([1, 2, 3, 11].map(betaTotal)).toEqual([999, 1998, 2997, 10989]);
    for (const invalid of [null, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])
      expect(betaTotal(invalid)).toBeNull();
  });
  it('enthält den Live-Feed in der Beta und ab Pro', () => {
    expect(plans.map((p) => includesFeature(p, 'feed'))).toEqual([true, false, true, true]);
  });
  it('hält die freigegebenen Paketpreise, Inklusivplätze und monatlichen Credits zusammen', () => {
    expect(plans.map(({ id, price, seats, credits }) => ({ id, price, seats, credits }))).toEqual([
      { id: 'beta', price: 999, seats: 1, credits: 250 },
      { id: 'standard', price: 1999, seats: 1, credits: 500 },
      { id: 'pro', price: 3599, seats: 3, credits: 1500 },
      { id: 'ultra', price: 5999, seats: 6, credits: 3000 },
    ]);
  });
  it('trennt Teamgrenzen von der Anzahl der Cloud-Konten', () => {
    expect(plans.map((plan) => plan.teamMembers)).toEqual([1, 1, 3, 5]);
  });
  it('berechnet Zusatzplätze nur mit bestätigtem Preis und verändert das Inklusivkontingent nicht', () => {
    expect(subscriptionTotal(plans[2], 2, 999)).toBe(5597);
    expect(subscriptionTotal(plans[2], 0, null)).toBe(3599);
    expect(subscriptionTotal(plans[2], 1, null)).toBeNull();
    expect(subscriptionTotal(plans[2], 1, 0)).toBeNull();
    for (const invalid of [null, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])
      expect(subscriptionTotal(plans[2], invalid, 999)).toBeNull();
  });
});
