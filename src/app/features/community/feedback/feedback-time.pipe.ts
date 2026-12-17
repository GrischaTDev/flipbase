import { Pipe, type PipeTransform } from '@angular/core';
import { feedbackTime } from './feedback-status';

/** Datum und Uhrzeit eines Beitrags, z. B. „Heute, 14:32 Uhr“. */
@Pipe({ name: 'feedbackTime' })
export class FeedbackTimePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return value ? feedbackTime(value, new Date()) : '';
  }
}
