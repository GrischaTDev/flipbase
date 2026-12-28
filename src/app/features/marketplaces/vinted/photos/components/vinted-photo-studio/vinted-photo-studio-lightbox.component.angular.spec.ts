import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import {
  VintedPhotoStudioLightboxComponent,
  type VintedPhotoLightboxItem,
} from './vinted-photo-studio-lightbox.component';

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
      type: VintedPhotoStudioLightboxComponent,
      path: 'src/app/features/marketplaces/vinted/photos/components/vinted-photo-studio/vinted-photo-studio-lightbox.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('VintedPhotoStudioLightboxComponent', () => {
  it('startet bei generierten Bildern direkt im Vergleichsmodus und lässt den Regler verschieben', () => {
    const items: readonly VintedPhotoLightboxItem[] = [
      {
        key: 'photo-1',
        label: 'Titelbild',
        imageUrl: 'blob:generated-1',
        originalUrl: 'blob:original-1',
      },
    ];
    const fixture = TestBed.createComponent(VintedPhotoStudioLightboxComponent);
    fixture.componentRef.setInput('items', items);
    fixture.componentRef.setInput('activeKey', 'photo-1');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const compareButton = root.querySelector<HTMLButtonElement>(
      '[data-lightbox-compare-toggle] button',
    );
    expect(compareButton).not.toBeNull();
    expect(compareButton?.getAttribute('aria-pressed')).toBe('true');

    const slider = root.querySelector<HTMLInputElement>('#vinted-studio-lightbox-compare-slider');
    expect(slider).not.toBeNull();
    expect(slider?.value).toBe('50');

    slider!.value = '75';
    slider!.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.textContent).toContain('75 %');

    compareButton!.click();
    fixture.detectChanges();
    expect(compareButton?.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('#vinted-studio-lightbox-compare-slider')).toBeNull();
    expect(root.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
      'blob:generated-1',
    );

    compareButton!.click();
    fixture.detectChanges();
    expect(compareButton?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('#vinted-studio-lightbox-compare-slider')).not.toBeNull();
  });

  it('blendet den Vergleichs-Button bei unveränderten Fotos aus', () => {
    const fixture = TestBed.createComponent(VintedPhotoStudioLightboxComponent);
    fixture.componentRef.setInput('items', [
      {
        key: 'photo-1',
        label: 'Titelbild',
        imageUrl: 'blob:original-1',
        originalUrl: null,
      },
    ]);
    fixture.componentRef.setInput('activeKey', 'photo-1');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-lightbox-compare-toggle]')).toBeNull();
    expect(root.querySelector('#vinted-studio-lightbox-compare-slider')).toBeNull();
    expect(root.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
      'blob:original-1',
    );
  });

  it('wechselt zwischen mehreren Bildern und meldet Schließen weiter', () => {
    const items: readonly VintedPhotoLightboxItem[] = [
      {
        key: 'photo-1',
        label: 'Titelbild',
        imageUrl: 'blob:generated-1',
        originalUrl: 'blob:original-1',
      },
      {
        key: 'photo-2',
        label: 'Foto 2',
        imageUrl: 'blob:generated-2',
        originalUrl: 'blob:original-2',
      },
    ];
    const fixture = TestBed.createComponent(VintedPhotoStudioLightboxComponent);
    const keyChange = vi.fn();
    const closed = vi.fn();
    fixture.componentInstance.activeKeyChange.subscribe(keyChange);
    fixture.componentInstance.closed.subscribe(closed);
    fixture.componentRef.setInput('items', items);
    fixture.componentRef.setInput('activeKey', 'photo-1');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Bild 1 von 2');
    root.querySelector<HTMLButtonElement>('[data-lightbox-next] button')?.click();
    expect(keyChange).toHaveBeenCalledExactlyOnceWith('photo-2');

    root.querySelector<HTMLButtonElement>('button.fb-modal-close')?.click();
    expect(closed).toHaveBeenCalledOnce();
  });
});
