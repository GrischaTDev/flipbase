import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { VintedListingScheduleDialogComponent } from './vinted-listing-schedule-dialog.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { DatePickerComponent } from '../../../../../../shared/components/date-picker/date-picker.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';

let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedListingScheduleDialogComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    {
      type: DatePickerComponent,
      path: 'src/app/shared/components/date-picker/date-picker.component.ts',
    },
    {
      type: TextFieldComponent,
      path: 'src/app/shared/components/text-field/text-field.component.ts',
    },
    {
      type: FormFieldComponent,
      path: 'src/app/shared/components/form-field/form-field.component.ts',
    },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());
function setup(timeZone = 'Europe/Berlin') {
  TestBed.configureTestingModule({ imports: [VintedListingScheduleDialogComponent] });
  const fixture = TestBed.createComponent(VintedListingScheduleDialogComponent);
  fixture.componentRef.setInput('now', () => Date.parse('2026-10-10T12:02:30Z'));
  fixture.componentRef.setInput('timeZone', timeZone);
  fixture.detectChanges();
  const selected = vi.fn();
  fixture.componentInstance.selected.subscribe(selected);
  return { fixture, component: fixture.componentInstance, selected };
}
describe('Vinted listing schedule dialog', () => {
  it('opens with today and the next full five minutes in the device zone', () => {
    const f = setup();
    expect(f.component.form.getRawValue()).toEqual({ date: '2026-10-10', time: '14:05' });
    expect(f.fixture.nativeElement.textContent).not.toContain('Zeitzone');
    expect(f.fixture.nativeElement.querySelector('input[type="time"]')).not.toBeNull();
    f.component.submit();
    expect(f.selected).toHaveBeenCalledWith({
      scheduledAt: '2026-10-10T12:05:00.000Z',
      timeZone: 'Europe/Berlin',
      latePolicy: 'pause_after_30_minutes',
    });
  });
  it('restores the later occurrence and outage rule from a saved plan', () => {
    const f = setup();
    f.fixture.componentRef.setInput('initial', {
      scheduledAt: '2026-10-25T01:30:00Z',
      timeZone: 'Europe/Berlin',
      latePolicy: 'publish_when_available',
    });
    f.fixture.detectChanges();
    expect(f.component.form.getRawValue()).toEqual({ date: '2026-10-25', time: '02:30' });
    f.component.submit();
    expect(f.selected).toHaveBeenCalledWith({
      scheduledAt: '2026-10-25T01:30:00.000Z',
      timeZone: 'Europe/Berlin',
      latePolicy: 'publish_when_available',
    });
  });
  it('emits a future UTC instant in the device zone', () => {
    const f = setup();
    f.component.form.patchValue({ date: '2026-10-11', time: '18:30' });
    f.component.submit();
    expect(f.selected).toHaveBeenCalledWith({
      scheduledAt: '2026-10-11T16:30:00.000Z',
      timeZone: 'Europe/Berlin',
      latePolicy: 'pause_after_30_minutes',
    });
  });
  it('uses the earlier occurrence of the duplicated autumn hour without asking', () => {
    const f = setup();
    f.component.form.patchValue({ date: '2026-10-25', time: '02:30' });
    f.component.submit();
    expect(f.selected).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduledAt: '2026-10-25T00:30:00.000Z' }),
    );
  });
  it('rejects spring gaps, incomplete and past times without an intent', () => {
    const f = setup();
    for (const value of [
      { date: '2027-03-28', time: '02:30' },
      { date: '2026-10-11', time: '' },
      { date: '2026-10-10', time: '10:30' },
    ]) {
      f.component.form.patchValue(value);
      f.component.submit();
      expect(f.selected).not.toHaveBeenCalled();
      expect(f.component.error()).toBeTruthy();
    }
  });
  it('rechecks the clock at confirmation', () => {
    const f = setup();
    f.component.form.patchValue({ date: '2026-10-11', time: '18:30' });
    f.fixture.componentRef.setInput('now', () => Date.parse('2026-10-12T00:00:00Z'));
    f.fixture.detectChanges();
    f.component.submit();
    expect(f.selected).not.toHaveBeenCalled();
    expect(f.component.error()).toMatch(/Zukunft/);
  });
  it('formats quick times in the device zone', () => {
    const f = setup('Asia/Tokyo');
    f.component.quickTime(60);
    expect(f.component.form.controls.date.value).toBe('2026-10-10');
    expect(f.component.form.controls.time.value).toBe('22:02');
  });
  it('keeps closing and submitting blocked while the parent is saving', () => {
    const f = setup(),
      closed = vi.fn();
    f.component.closed.subscribe(closed);
    f.fixture.componentRef.setInput('busy', true);
    f.fixture.detectChanges();
    f.component.form.patchValue({ date: '2026-10-11', time: '18:30' });
    f.component.submit();
    f.component.close();
    expect(f.selected).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });
});
