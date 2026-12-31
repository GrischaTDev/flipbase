import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedFeedbackListComponent } from '../vinted-feedback-list/vinted-feedback-list.component';
import { VintedAccountViewService } from '../../services/vinted-account-view.service';
import { VintedAccountSummariesComponent } from '../vinted-account-summaries/vinted-account-summaries.component';

@Component({
  selector: 'app-vinted-profile',
  imports: [VintedFeedbackListComponent, VintedAccountSummariesComponent],
  templateUrl: './vinted-profile.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedProfileComponent {
  readonly store = inject(MarketplaceAccountStore);
  readonly accountView = inject(VintedAccountViewService);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly fragment = toSignal(this.route.fragment, {
    initialValue: this.route.snapshot.fragment,
  });
  readonly reviewTarget = computed(() => {
    const connectionId = this.query().get('connectionId');
    const feedbackId = this.query().get('feedbackId');
    return this.fragment() === 'reviews' && connectionId && feedbackId
      ? { connectionId, feedbackId }
      : null;
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private focusedReviewsSection: HTMLElement | null = null;

  constructor() {
    afterRenderEffect(() => {
      this.store.snapshot();
      const allAccounts = this.accountView.showAllAccounts();
      const targetId = this.query()?.get('connectionId');
      const id = allAccounts && targetId ? 'reviews-' + targetId : 'reviews';
      const reviews =
        this.fragment() === 'reviews'
          ? [...this.host.nativeElement.querySelectorAll<HTMLElement>('[id]')].find(
              (node) => node.id === id,
            )
          : null;
      if (reviews && reviews !== this.focusedReviewsSection && !this.reviewTarget())
        reviews.focus();
      this.focusedReviewsSection = reviews ?? null;
    });
  }
}
