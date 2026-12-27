import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { selectedPageUrl } from './selected-page-url';

class PageComponent {}
Component({ template: '' })(PageComponent);

describe('Markierte Seite im Menü', () => {
  let finishLoading: (loaded: boolean) => void;
  let fail: (reason: Error) => void;

  beforeEach(async () => {
    const values = () =>
      new Promise<boolean>((resolve, reject) => {
        finishLoading = resolve;
        fail = reject;
      });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'current', component: PageComponent },
          { path: 'slow', component: PageComponent, resolve: { values } },
          { path: 'locked', component: PageComponent, canActivate: [() => false] },
        ]),
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/current');
  });
  afterEach(() => TestBed.resetTestingModule());

  const opened = () => new Promise((resolve) => setTimeout(resolve));

  it('wechselt schon während die Werte der neuen Seite laden', async () => {
    const router = TestBed.inject(Router);
    const url = TestBed.runInInjectionContext(selectedPageUrl);
    expect(url()).toBe('/current');
    const navigation = router.navigateByUrl('/slow');
    await opened();
    expect(router.url).toBe('/current');
    expect(url()).toBe('/slow');
    finishLoading(true);
    await navigation;
    expect(url()).toBe('/slow');
  });

  it('kehrt zur stehengebliebenen Seite zurück', async () => {
    const router = TestBed.inject(Router);
    const url = TestBed.runInInjectionContext(selectedPageUrl);
    await router.navigateByUrl('/locked');
    expect(url()).toBe('/current');
    const navigation = router.navigateByUrl('/slow').catch(() => false);
    await opened();
    fail(new Error('offline'));
    await navigation;
    expect(url()).toBe('/current');
  });
});
