import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideChevronLeft, LucideChevronRight } from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { LoadingIndicatorComponent } from '../../shared/components/loading-indicator/loading-indicator.component';
import type { PageState } from './privacy-pages';

@Component({
  selector: 'app-privacy-list',
  imports: [ButtonComponent, CardComponent, LoadingIndicatorComponent],
  templateUrl: './privacy-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrivacyListComponent {
  readonly state = input.required<PageState>();
  readonly empty = input.required<string>();
  protected readonly previous = LucideChevronLeft;
  protected readonly next = LucideChevronRight;
}
