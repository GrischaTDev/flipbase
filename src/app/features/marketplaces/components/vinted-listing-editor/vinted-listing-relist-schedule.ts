import { computed, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup } from '@angular/forms';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import {
  deviceTimeZone,
  vintedListingScheduleWallTime,
} from '../../models/vinted-listing-schedule';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import type { VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import type { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';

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
  private readonly plannedRelistingDraftState = computed(() => {
    this.session.changed();
    return JSON.stringify([
      this.fields.form.getRawValue(),
      this.discount.favoriteDiscountOverride(),
      this.photos.images().map(({ key, storagePath, fileName }) => [key, storagePath, fileName]),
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
  readonly hasPlannedRelistingChanges = computed(() => {
    const baseline = this.plannedRelistingBaseline();
    return (
      baseline !== null &&
      (this.plannedRelistingDraftChanged() ||
        baseline.timing !== this.plannedRelistingTimingState())
    );
  });
  /** Beim Neu-Einstellen auf demselben Konto wird das bisherige Inserat standardmäßig gelöscht. */
  readonly deleteOriginal = signal(true);
  readonly repostDelayMinutes = signal(0);
  readonly repostDelayOptions = [0, 1, 2, 3, 5, 10].map((value) => ({
    value,
    label: value === 0 ? 'Sofort' : `${value} Min.`,
  }));
  readonly canReplaceOriginal = computed(() => {
    const entry = this.session.templateEntry();
    const account = this.fields.selectedAccount();
    return (
      this.session.copyingListing() &&
      !!entry?.externalId &&
      entry.publicationState === 'active' &&
      account?.connectionId === entry.connectionId &&
      account.status === 'connected' &&
      !account.accountBanned
    );
  });
  /** Ein bereits gespeicherter Entwurf legt fest, ob er das bisherige Inserat ersetzt. */
  readonly replacesOriginal = computed(() => {
    const draft = this.session.draft();
    if (draft && this.session.copyingListing()) return !!draft.relistExternalId;
    return this.canReplaceOriginal() && this.deleteOriginal();
  });
  readonly relistDelaySeconds = computed(() =>
    this.session.relisting()
      ? this.relistTiming() === 'delay'
        ? this.relistMinutes() * 60
        : 0
      : this.replacesOriginal()
        ? this.repostDelayMinutes() * 60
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
}
