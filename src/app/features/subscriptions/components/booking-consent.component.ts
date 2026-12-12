import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import type { createBookingConsent } from '../models/booking-consent';
import { BookingLegalLinksComponent } from './booking-legal-links.component';

@Component({
  selector: 'app-booking-consent',
  imports: [BookingLegalLinksComponent, CustomCheckboxComponent],
  templateUrl: './booking-consent.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block space-y-3 text-sm' },
})
export class BookingConsentComponent {
  readonly agreement = input.required<ReturnType<typeof createBookingConsent>>();
  readonly disabled = input(false);
}
