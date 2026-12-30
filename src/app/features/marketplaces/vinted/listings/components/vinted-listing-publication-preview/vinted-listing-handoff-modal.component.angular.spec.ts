import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { VintedListingHandoffModalComponent } from './vinted-listing-handoff-modal.component';

let restore: (() => void) | undefined;

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedListingHandoffModalComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-publication-preview/vinted-listing-handoff-modal.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('VintedListingHandoffModalComponent', () => {
  it('zeigt beim verzögerten Relisting alle Schritte und wechselt im Abschlusszustand auf Weiterleitung', () => {
    TestBed.configureTestingModule({ imports: [VintedListingHandoffModalComponent] });
    const fixture = TestBed.createComponent(VintedListingHandoffModalComponent);
    fixture.componentRef.setInput('title', 'Nike Vintage Track Jacket');
    fixture.componentRef.setInput('accountName', '#4 Juna Winter');
    fixture.componentRef.setInput('isRelisting', true);
    fixture.componentRef.setInput('relistDelaySeconds', 300);
    fixture.componentRef.setInput('phase', 'submitting');
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Relisting wird vorbereitet');
    expect(fixture.nativeElement.textContent).toContain('Relisting mit 5 Min. Wartezeit einreihen');
    expect(fixture.componentInstance.steps().map((step) => step.state)).toEqual([
      'done',
      'active',
      'pending',
    ]);
    expect(fixture.componentInstance.showFooter()).toBe(false);

    fixture.componentRef.setInput('phase', 'done');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Relisting gestartet');
    expect(fixture.nativeElement.textContent).toContain('Weiterleitung zum Kleiderschrank');
    expect(fixture.componentInstance.steps().map((step) => step.state)).toEqual([
      'done',
      'done',
      'done',
    ]);
  });

  it('markiert den aktuellen Schritt bei Fehlern als fehlgeschlagen und bietet Aktionen im Footer', () => {
    TestBed.configureTestingModule({ imports: [VintedListingHandoffModalComponent] });
    const fixture = TestBed.createComponent(VintedListingHandoffModalComponent);
    let closedCount = 0;
    fixture.componentInstance.closed.subscribe(() => {
      closedCount++;
    });
    fixture.componentRef.setInput('phase', 'submitting');
    fixture.componentRef.setInput('error', 'Die Freigabe konnte nicht bestätigt werden.');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Veröffentlichung nicht gestartet');
    expect(fixture.nativeElement.textContent).toContain(
      'Die Freigabe konnte nicht bestätigt werden.',
    );
    expect(fixture.componentInstance.steps().map((step) => step.state)).toEqual([
      'done',
      'error',
      'pending',
    ]);
    expect(fixture.componentInstance.showFooter()).toBe(true);
    const reviewRoot = fixture.nativeElement.querySelector(
      '[data-publication-review]',
    ) as HTMLElement;
    expect(reviewRoot).not.toBeNull();
    expect(reviewRoot.textContent).toContain('Zum Editor');

    fixture.componentInstance.handleClose();
    expect(closedCount).toBe(1);
  });
});
