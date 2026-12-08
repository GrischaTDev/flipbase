import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { betaTotal, includesFeature, plans } from './subscription-plans';
describe('Kontoweite Tarifauswahl', () => {
  it('berechnet ganze Cent mit einem Inklusivkonto und beliebig vielen Zusatzkonten', () => {
    expect([1, 2, 3, 11].map(betaTotal)).toEqual([999, 1999, 2999, 10999]);
    for (const invalid of [null, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])
      expect(betaTotal(invalid)).toBeNull();
  });
  it('unterscheidet den Live-Feed in der Beta und mehrere Arbeitsbereiche ab Pro', () => {
    expect(plans.map((p) => includesFeature(p, 'feed'))).toEqual([true, false, true, true]);
    expect(plans.map((p) => includesFeature(p, 'areas'))).toEqual([false, false, true, true]);
  });
});
