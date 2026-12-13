import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { flipbaseLegalDocuments } from '../../../core/models/flipbase-legal-documents';
import { ButtonComponent } from '../../../shared/components/button/button.component';

@Component({
  selector: 'app-booking-legal-links',
  imports: [ButtonComponent],
  templateUrl: './booking-legal-links.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookingLegalLinksComponent {
  readonly context = input<'overview' | 'checkout' | 'immediate-start'>('overview');
  readonly documents = computed(() =>
    flipbaseLegalDocuments.filter(
      (item) => this.context() !== 'immediate-start' || item.slug !== 'widerrufsbelehrung',
    ),
  );
}
