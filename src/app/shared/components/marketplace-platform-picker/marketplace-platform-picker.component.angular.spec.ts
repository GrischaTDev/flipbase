import '@angular/compiler';
import { inputBinding, outputBinding, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import type { MarketplaceId } from '../../../core/services/marketplace-settings.service';
import { MarketplacePlatformPickerComponent } from './marketplace-platform-picker.component';

let restoreRendering: (() => void) | undefined;
beforeAll(async () => {
  restoreRendering = await prepareMarketplaceRendering([
    {
      type: MarketplacePlatformPickerComponent,
      path: 'src/app/shared/components/marketplace-platform-picker/marketplace-platform-picker.component.ts',
    },
  ]);
});
afterAll(() => restoreRendering?.());

describe('MarketplacePlatformPickerComponent als Chips', () => {
  let fixture: ComponentFixture<MarketplacePlatformPickerComponent>;
  const selected = signal<readonly MarketplaceId[]>(['vinted']);
  const disabled = signal(false);
  const picked: MarketplaceId[] = [];
  const help: MarketplaceId[] = [];

  beforeEach(() => {
    selected.set(['vinted']);
    disabled.set(false);
    picked.length = 0;
    help.length = 0;
    fixture = TestBed.createComponent(MarketplacePlatformPickerComponent, {
      bindings: [
        inputBinding('presentation', () => 'chips'),
        inputBinding('groupLabel', () => 'Plattformen'),
        inputBinding('ariaLabel', () => 'Exportplattformen'),
        inputBinding('platforms', () => ['ebay', 'vinted'] as const),
        inputBinding('selectedPlatforms', selected),
        inputBinding('details', () => ({ ebay: '1:1', vinted: '4:5' })),
        inputBinding('helpAvailable', () => true),
        inputBinding('disabled', disabled),
        outputBinding<MarketplaceId>('platformSelected', (id) => picked.push(id)),
        outputBinding<MarketplaceId>('helpRequested', (id) => help.push(id)),
      ],
    });
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  const host = () => fixture.nativeElement as HTMLElement;
  const toggles = () => [...host().querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];

  it('zeigt Beschriftung, Zusatzangaben und den Auswahlzustand', () => {
    expect(host().querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Exportplattformen',
    );
    expect(host().textContent).toContain('Plattformen');
    expect(
      toggles().map((button) =>
        [...button.querySelectorAll('span')].map((part) => part.textContent?.trim()).join(' '),
      ),
    ).toEqual(['eBay 1:1', 'Vinted 4:5']);
    expect(toggles().map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]);
  });

  it('meldet Auswahl und Hilfe je Plattform und sperrt bei disabled', () => {
    toggles()[0].click();
    host().querySelector<HTMLButtonElement>('button[aria-label="Hilfe zu Vinted"]')!.click();
    expect(picked).toEqual(['ebay']);
    expect(help).toEqual(['vinted']);

    disabled.set(true);
    fixture.detectChanges();
    expect(toggles().every((button) => button.disabled)).toBe(true);
  });
});
