import { ChangeDetectionStrategy, Component } from '@angular/core';
import { flipbaseLegalDocuments } from '../../../core/models/flipbase-legal-documents';
import { ButtonComponent } from '../../../shared/components/button/button.component';

@Component({
  selector: 'app-booking-legal-links',
  imports: [ButtonComponent],
  templateUrl: './booking-legal-links.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookingLegalLinksComponent {
  readonly documents = flipbaseLegalDocuments;
}
