import '@angular/compiler';
import { Component, signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BottomNavComponent } from './bottom-nav.component';
import { WorkspaceShopService } from '../../core/services/workspace-shop.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { WorkspaceRole } from '../../core/models/flipbase.models';

class TestPageComponent {}
Component({ selector: 'app-test-page', template: '' })(TestPageComponent);

describe('Mobile Vinted-Navigation', () => {
  beforeAll(async () => {
    await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
  });
  afterEach(() => TestBed.resetTestingModule());
  it('zeigt eBay-Schnellziele und markiert den Editor unter Inseraten', async () => {
    TestBed.configureTestingModule({
      imports: [BottomNavComponent],
      providers: [
        provideRouter([{ path: '**', component: TestPageComponent }]),
        { provide: WorkspaceShopService, useValue: { active: signal(true) } },
      ],
    });
    const fixture = TestBed.createComponent(BottomNavComponent);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/marketplaces/ebay/listings/123/edit?connection=a');
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect([...element.querySelectorAll('a')].map((link) => link.textContent?.trim())).toEqual([
      'Flipbase',
      'Inserate',
      'Bestellungen',
      'Statistiken',
    ]);
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
      '/marketplaces/ebay/listings',
    );
    await router.navigateByUrl('/marketplaces/ebay/orders');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
      '/marketplaces/ebay/orders',
    );
    await router.navigateByUrl('/dashboard');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[href="/purchases"]')).not.toBeNull();
    expect([...element.querySelectorAll('a')].map((link) => link.textContent?.trim())).toEqual([
      'Übersicht',
      'Einkäufe',
      'Verkäufe',
      'Bestand',
    ]);
    await router.navigateByUrl('/inventory/item');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/catalog');
  });
  it('wechselt zwischen Vinted und Flipbase und markiert auch Inseratdetails', async () => {
    const role = signal<WorkspaceRole | null>(null);
    const permissions = signal(['vinted']);
    TestBed.configureTestingModule({
      imports: [BottomNavComponent],
      providers: [
        provideRouter([{ path: '**', component: TestPageComponent }]),
        { provide: WorkspaceShopService, useValue: { active: signal(true) } },
        {
          provide: WorkspaceService,
          useValue: { currentRole: role, permissions },
        },
      ],
    });
    const fixture = TestBed.createComponent(BottomNavComponent);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/marketplaces/vinted/listings/account-a/item-a');
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('a[href="/purchases"]')).toBeNull();
    expect(
      element
        .querySelector('a[href="/marketplaces/vinted/listings"]')
        ?.getAttribute('aria-current'),
    ).toBe('page');
    expect(element.querySelector('a[href="/dashboard"]')).toBeNull();
    expect([...element.querySelectorAll('a')].map((link) => link.textContent?.trim())).toEqual([
      'Übersicht',
      'Postfach',
      'Kleiderschrank',
      'Verkäufe',
    ]);
    await router.navigateByUrl('/marketplaces/vinted/overview');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
      '/marketplaces/vinted/overview',
    );
    await router.navigateByUrl('/marketplaces/vinted/sales');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
      '/marketplaces/vinted/sales',
    );
    role.set('member');
    fixture.detectChanges();
    expect(element.querySelector('a[href="/marketplaces/vinted/overview"]')).not.toBeNull();
    role.set(null);
    expect(element.querySelector('button')).toBeNull();
    await router.navigateByUrl('/dashboard');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[href="/purchases"]')).not.toBeNull();
    expect(element.querySelector('a[href="/marketplaces/vinted/messages"]')).toBeNull();
    role.set('member');
    permissions.set([]);
    await router.navigateByUrl('/settings/notifications');
    fixture.detectChanges();
    expect(element.querySelector('nav')).toBeNull();
  });
  it('zeigt die drei Finanzseiten und bietet auf der Übersicht Bestand nur bei aktivem Shop an', async () => {
    const shopActive = signal(true);
    TestBed.configureTestingModule({
      imports: [BottomNavComponent],
      providers: [
        provideRouter([{ path: '**', component: TestPageComponent }]),
        { provide: WorkspaceShopService, useValue: { active: shopActive } },
      ],
    });
    const fixture = TestBed.createComponent(BottomNavComponent);
    const router = TestBed.inject(Router);
    const element = fixture.nativeElement as HTMLElement;
    await router.navigateByUrl('/expenses');
    fixture.detectChanges();
    expect(element.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Finanz-Schnellnavigation',
    );
    expect([...element.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard',
      '/expenses',
      '/accounting',
      '/analytics',
    ]);
    await router.navigateByUrl('/accounting?year=2026');
    fixture.detectChanges();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
      '/accounting',
    );
    await router.navigateByUrl('/dashboard');
    fixture.detectChanges();
    expect(element.querySelector('a[href="/catalog"]')).not.toBeNull();
    shopActive.set(false);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/catalog"]')).toBeNull();
  });
});
