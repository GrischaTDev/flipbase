import '@angular/compiler';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { VintedCardPhotoOverlaysComponent } from './vinted-card-photo-overlays.component';

class HostComponent {
  accountLabel: string | null = 'VintageKiste';
  accountBanned = false;
  hidePrimaryOverlay = false;
}
Component({
  imports: [VintedCardPhotoOverlaysComponent],
  template: `
    <app-vinted-card-photo-overlays
      [accountLabel]="accountLabel"
      [accountBanned]="accountBanned"
      [hidePrimaryOverlay]="hidePrimaryOverlay"
    >
      <span card-primary-overlay>4 Std.</span>
      <span card-secondary-overlay>Gepusht</span>
    </app-vinted-card-photo-overlays>
  `,
})(HostComponent);

let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedCardPhotoOverlaysComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component.ts',
    },
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

it('zeigt Kontoname als einheitliches neutrales Badge mit Tooltip sowie beide projizierten Slots', () => {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const account = element.querySelector('app-badge[data-card-account]')!;
  expect(account.textContent?.trim()).toBe('VintageKiste');
  expect(account.getAttribute('title')).toBe('VintageKiste');
  const badgeSurface = account.querySelector('span')!;
  expect(badgeSurface.className).toContain('bg-fb-badge-neutral');
  expect(badgeSurface.className).toContain('text-fb-badge-on-neutral');
  expect(account.querySelector('span.size-2')).toBeNull();
  expect(account.querySelector('svg')).toBeNull();
  expect(element.querySelector('[data-card-primary-overlay]')?.textContent?.trim()).toBe('4 Std.');
  expect(element.querySelector('[data-card-secondary-overlay]')?.textContent?.trim()).toBe(
    'Gepusht',
  );
});

it('zeigt bei gesperrtem Konto ein Sperr-Icon und blendet das Primär-Overlay gezielt aus', () => {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.accountBanned = true;
  fixture.componentInstance.hidePrimaryOverlay = true;
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const account = element.querySelector('app-badge[data-card-account]')!;
  expect(account.querySelector('svg')).not.toBeNull();
  expect(account.querySelector('span.size-2')).toBeNull();
  expect(
    element.querySelector('[data-card-primary-overlay]')?.classList.contains('invisible'),
  ).toBe(true);
});

it('lässt den Konto-Chip weg, wenn kein Kontoname übergeben wird', () => {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.accountLabel = null;
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.querySelector('[data-card-account]')).toBeNull();
  expect(element.querySelector('[data-card-primary-overlay]')?.textContent?.trim()).toBe('4 Std.');
});
