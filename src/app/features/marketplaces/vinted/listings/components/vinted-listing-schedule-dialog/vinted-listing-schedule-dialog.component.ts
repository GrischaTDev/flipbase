import {
  ChangeDetectionStrategy,
  Component,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { DatePickerComponent } from '../../../../../../shared/components/date-picker/date-picker.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import {
  deviceTimeZone,
  resolveVintedListingSchedule,
  selectVintedListingSchedule,
  vintedListingScheduleWallTime,
  type VintedListingLatePolicy,
} from '../../models/vinted-listing-schedule';

export interface VintedListingScheduleSelection {
  readonly scheduledAt: string;
  readonly timeZone: string;
  readonly latePolicy: VintedListingLatePolicy;
}

const minuteMs = 60_000;

/**
 * Termin in der Zeitzone des Geräts. Datum und Uhrzeit sind beim Öffnen vorbelegt;
 * eine verpasste Ausführung hält wie beim Relisting nach 30 Minuten an.
 */
@Component({
  selector: 'app-vinted-listing-schedule-dialog',
  templateUrl: './vinted-listing-schedule-dialog.component.html',
  imports: [
    ReactiveFormsModule,
    ButtonComponent,
    DatePickerComponent,
    FormFieldComponent,
    TextFieldComponent,
    ModalShellComponent,
    NoticeBannerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingScheduleDialogComponent {
  readonly initial = input<VintedListingScheduleSelection | null>(null);
  readonly busy = input(false);
  readonly serverError = input<string | null>(null);
  readonly now = input<() => number>(Date.now);
  readonly timeZone = input<string>(deviceTimeZone());
  readonly selected = output<VintedListingScheduleSelection>();
  readonly closed = output<void>();
  readonly error = signal<string | null>(null);
  readonly form = new FormGroup({
    date: new FormControl<string | null>(null),
    time: new FormControl('', { nonNullable: true }),
  });
  /** Bei einer doppelt vorkommenden Uhrzeit gilt das frühere Vorkommen, außer ein gespeicherter Plan sagt anderes. */
  private occurrence: 'earlier' | 'later' = 'earlier';
  private latePolicy: VintedListingLatePolicy = 'pause_after_30_minutes';

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      this.error.set(null);
      this.occurrence = 'earlier';
    });
    effect(() => {
      const initial = this.initial();
      const timeZone = this.timeZone();
      untracked(() => {
        const instant = initial ? Date.parse(initial.scheduledAt) : nextFiveMinutes(this.now()());
        const wall = vintedListingScheduleWallTime(instant, timeZone);
        this.form.reset(wall, { emitEvent: false });
        this.latePolicy = initial?.latePolicy ?? 'pause_after_30_minutes';
        const resolution = resolveVintedListingSchedule({ ...wall, timeZone });
        this.occurrence =
          initial &&
          resolution.kind === 'ambiguous' &&
          Date.parse(resolution.choices[0].scheduledAt) !== instant
            ? 'later'
            : 'earlier';
      });
    });
    effect(() => {
      if (this.busy()) this.form.disable({ emitEvent: false });
      else this.form.enable({ emitEvent: false });
    });
  }
  submit(): void {
    if (this.busy()) return;
    const value = this.form.getRawValue();
    try {
      const schedule = selectVintedListingSchedule(
        { date: value.date ?? '', time: value.time, timeZone: this.timeZone() },
        this.now()(),
        this.occurrence,
      );
      this.error.set(null);
      this.selected.emit({ ...schedule, latePolicy: this.latePolicy });
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Bitte prüfe Deinen Termin.');
    }
  }
  close(): void {
    if (!this.busy()) this.closed.emit();
  }
  quickTime(minutes: 60 | 180): void {
    if (this.busy()) return;
    this.form.patchValue(
      vintedListingScheduleWallTime(this.now()() + minutes * minuteMs, this.timeZone()),
    );
  }
}

/** Nächste volle fünf Minuten, mindestens eine Minute in der Zukunft. */
function nextFiveMinutes(now: number): number {
  const step = 5 * minuteMs;
  return Math.ceil((now + minuteMs) / step) * step;
}
