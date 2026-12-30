import { computed, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup } from '@angular/forms';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import {
  deviceTimeZone,
  vintedListingScheduleWallTime,
} from '../../models/vinted-listing-schedule';
import type { VintedListingScheduleSelection } from '../vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import type { VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import type { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';

export const recommendedUnchangedRelistDelayMinutes = 5;
const recommendedUnchangedRelistDelaySeconds = recommendedUnchangedRelistDelayMinutes * 60;
const unchangedRelistDelayNoticeKeyPrefix = 'flipbase:vinted:hide-unchanged-relist-delay-notice:';

export class VintedListingRelistSchedule {
  constructor(
    private readonly session: VintedListingEditorSession,
    private readonly fields: VintedListingDraftFields,
    private readonly photos: VintedListingDraftPhotos,
    private readonly discount: VintedListingFavoriteDiscount,
  ) {}

  readonly relistTiming = signal<'now' | 'delay' | 'scheduled'>('now');
  readonly relistMinutes = signal(5);
  readonly relistTimingOptions = [
    { value: 'now' as const, label: 'Sofort relisten' },
    { value: 'delay' as const, label: 'Verzögert relisten' },
    { value: 'scheduled' as const, label: 'Relisting planen' },
  ];
  readonly relistMinuteOptions = [1, 2, 3, 5, 10].map((value) => ({
    value,
    label: `${value} Min.`,
  }));
  readonly relistScheduleForm = new FormGroup({
    date: new FormControl('', { nonNullable: true }),
    time: new FormControl('', { nonNullable: true }),
  });
  private readonly relistScheduleFields = toSignal(this.relistScheduleForm.valueChanges, {
    initialValue: this.relistScheduleForm.getRawValue(),
  });
  readonly plannedRelistingBaseline = signal<{ draft: string; timing: string } | null>(null);
  readonly sourceRelistingBaseline = signal<string | null>(null);
  private readonly plannedRelistingDraftState = computed(() => {
    this.session.changed();
    return JSON.stringify([
      this.fields.form.getRawValue(),
      this.discount.favoriteDiscountOverride(),
      this.photos
        .images()
        .map(({ key, storagePath, fileName, previewUrl, crop }) => [
          key,
          storagePath,
          fileName,
          previewUrl,
          crop ?? null,
        ]),
      this.photos.photoOptions(),
    ]);
  });
  private readonly plannedRelistingTimingState = computed(() => {
    const mode = this.relistTiming();
    return JSON.stringify([
      mode,
      mode === 'scheduled'
        ? this.relistScheduleFields()
        : mode === 'delay'
          ? this.relistMinutes()
          : null,
    ]);
  });
  readonly plannedRelistingDraftChanged = computed(() => {
    const baseline = this.plannedRelistingBaseline();
    return baseline !== null && baseline.draft !== this.plannedRelistingDraftState();
  });
  readonly hasUnchangedRelistContent = computed(() => {
    if (this.session.relistingListing()) {
      const baseline = this.sourceRelistingBaseline();
      return baseline !== null && baseline === this.plannedRelistingDraftState();
    }
    if (this.session.editingRelistPlan()) {
      return this.plannedRelistingBaseline() !== null && !this.plannedRelistingDraftChanged();
    }
    return false;
  });
  readonly hasPlannedRelistingChanges = computed(() => {
    const baseline = this.plannedRelistingBaseline();
    return (
      baseline !== null &&
      (this.plannedRelistingDraftChanged() ||
        baseline.timing !== this.plannedRelistingTimingState())
    );
  });
  readonly relistDelayMinutes = signal(0);
  readonly relistDelayOptions = [0, 1, 2, 3, 5, 10].map((value) => ({
    value,
    label: value === 0 ? 'Sofort' : `${value} Min.`,
  }));
  readonly relistDelaySeconds = computed(() =>
    this.session.editingRelistPlan()
      ? this.relistTiming() === 'delay'
        ? this.relistMinutes() * 60
        : 0
      : this.session.relistingListing()
        ? this.relistDelayMinutes() * 60
        : 0,
  );
  readonly relistSummaryItems = computed(() => {
    const content = this.fields.content();
    const items: { readonly label: string; readonly value: string }[] = [];
    if (content.priceCents !== null && content.priceCents > 0) {
      items.push({
        label: 'Preis',
        value: `${(content.priceCents / 100).toFixed(2).replace('.', ',')} €`,
      });
    }
    if (content.brandLabel.trim()) items.push({ label: 'Marke', value: content.brandLabel.trim() });
    if (content.sizeLabel.trim()) items.push({ label: 'Größe', value: content.sizeLabel.trim() });
    if (content.conditionLabel.trim())
      items.push({ label: 'Zustand', value: content.conditionLabel.trim() });
    return items;
  });

  selectRelistTiming(timing: 'now' | 'delay' | 'scheduled'): void {
    this.relistTiming.set(timing);
    const schedule = this.relistScheduleForm.getRawValue();
    // Ein neuer Termin startet heute zu den nächsten vollen fünf Minuten.
    if (timing === 'scheduled' && !schedule.date && !schedule.time) {
      const step = 5 * 60_000;
      this.relistScheduleForm.setValue(
        vintedListingScheduleWallTime(
          Math.ceil((Date.now() + 60_000) / step) * step,
          deviceTimeZone(),
        ),
      );
    }
  }

  restoreTiming(paused: VintedListingJob): void {
    if (paused.scheduledAt) {
      this.relistTiming.set('scheduled');
      const date = new Date(paused.scheduledAt);
      this.relistScheduleForm.setValue({
        date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
        time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
      });
    } else {
      const delayMinutes = (paused.relistDelaySeconds ?? 0) / 60;
      const delay = this.relistMinuteOptions.some(({ value }) => value === delayMinutes);
      this.relistTiming.set(delay ? 'delay' : 'now');
      this.relistMinutes.set(delay ? delayMinutes : 5);
      this.relistScheduleForm.reset();
    }
  }

  rememberBaseline(): void {
    this.plannedRelistingBaseline.set({
      draft: this.plannedRelistingDraftState(),
      timing: this.plannedRelistingTimingState(),
    });
  }

  rememberSourceBaseline(): void {
    this.sourceRelistingBaseline.set(this.plannedRelistingDraftState());
  }

  clearSourceBaseline(): void {
    this.sourceRelistingBaseline.set(null);
  }

  isUnchangedDelayNoticeDismissed(userId: string | null | undefined): boolean {
    if (!userId) return false;
    try {
      return (
        globalThis.localStorage?.getItem(unchangedRelistDelayNoticeKeyPrefix + userId) === 'true'
      );
    } catch {
      return false;
    }
  }

  dismissUnchangedDelayNotice(userId: string | null | undefined): void {
    if (!userId) return;
    try {
      globalThis.localStorage?.setItem(unchangedRelistDelayNoticeKeyPrefix + userId, 'true');
    } catch {
      // Speicherzugriff kann im privaten Browsermodus gesperrt sein.
    }
  }

  shouldWarnAboutUnchangedRelistDelay(
    schedule: VintedListingScheduleSelection | null,
    userId: string | null | undefined,
  ): boolean {
    if (schedule !== null) return false;
    if (!this.session.relistingListing() && !this.session.editingRelistPlan()) return false;
    if (this.session.plannedJob()?.relistDeletedAt) return false;
    if (this.relistDelaySeconds() >= recommendedUnchangedRelistDelaySeconds) return false;
    if (!this.hasUnchangedRelistContent()) return false;
    return !this.isUnchangedDelayNoticeDismissed(userId);
  }

  applyRecommendedMinimumDelay(): void {
    if (this.session.editingRelistPlan()) {
      this.relistTiming.set('delay');
      this.relistMinutes.set(recommendedUnchangedRelistDelayMinutes);
      return;
    }
    this.relistDelayMinutes.set(recommendedUnchangedRelistDelayMinutes);
  }
}
