import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { VintedRelistDelayNoticeDialogComponent } from './vinted-relist-delay-notice-dialog.component';

let restore: (() => void) | undefined;

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedRelistDelayNoticeDialogComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-editor/vinted-relist-delay-notice-dialog.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: CustomCheckboxComponent,
      path: 'src/app/shared/components/custom-checkbox/custom-checkbox.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('VintedRelistDelayNoticeDialogComponent', () => {
  it('zeigt bei sofortigem Relist die 5-Minuten-Empfehlung und meldet die gewählte Entscheidung samt Haken', () => {
    TestBed.configureTestingModule({
      imports: [VintedRelistDelayNoticeDialogComponent],
    });
    const fixture = TestBed.createComponent(VintedRelistDelayNoticeDialogComponent);
    const decisions: { useRecommendedDelay: boolean; dontShowAgain: boolean }[] = [];
    fixture.componentInstance.confirmed.subscribe((decision) => decisions.push(decision));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Wartezeit beim Relisten empfohlen');
    expect(text).toContain('5 Minuten Wartezeit');
    expect(text).toContain('Trotzdem sofort');
    expect(text).toContain('Diesen Hinweis nicht mehr anzeigen');

    fixture.componentInstance.dontShowAgain.set(true);
    fixture.componentInstance.continueWithRecommendedDelay();
    expect(decisions).toEqual([{ useRecommendedDelay: true, dontShowAgain: true }]);
  });

  it('zeigt bei kurzer gewählter Verzögerung „Trotzdem fortfahren“ und respektiert Abbrechen', () => {
    TestBed.configureTestingModule({
      imports: [VintedRelistDelayNoticeDialogComponent],
    });
    const fixture = TestBed.createComponent(VintedRelistDelayNoticeDialogComponent);
    fixture.componentRef.setInput('currentDelayMinutes', 2);
    const decisions: { useRecommendedDelay: boolean; dontShowAgain: boolean }[] = [];
    let closedCount = 0;
    fixture.componentInstance.confirmed.subscribe((decision) => decisions.push(decision));
    fixture.componentInstance.closed.subscribe(() => {
      closedCount++;
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Trotzdem fortfahren');
    expect(text).not.toContain('Trotzdem sofort');

    fixture.componentInstance.continueAsSelected();
    fixture.componentInstance.close();
    expect(decisions).toEqual([{ useRecommendedDelay: false, dontShowAgain: false }]);
    expect(closedCount).toBe(1);
  });
});
