import { BookingLegalLinksComponent } from './components/booking-legal-links.component';
import { SubscriptionTermsComponent } from './components/subscription-terms.component';
import { AccountSubscriptionService } from './account-subscription.service';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { LucideDynamicIcon, LucidePause, LucidePlay } from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { TariffMotionService } from '../../core/services/tariff-motion.service';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { PlanCardComponent, type FeatureInteraction } from './components/plan-card.component';
import { SubscriptionBookingComponent } from './components/subscription-booking.component';
import {
  betaTotal,
  describeFeature,
  plans,
  type FeatureSelection,
  type SubscriptionPlan,
} from './models/subscription-plans';
@Component({
  selector: 'app-subscription-plan-selection',
  imports: [
    BookingLegalLinksComponent,
    SubscriptionTermsComponent,
    NgTemplateOutlet,
    LucideDynamicIcon,
    ButtonComponent,
    ModalShellComponent,
    PlanCardComponent,
    SubscriptionBookingComponent,
  ],
  templateUrl: './subscription-plan-selection.component.html',
  styleUrl: './subscription-plan-selection.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'dismissPreview()',
    '(window:resize)': 'dismissPreview()',
  },
})
export class SubscriptionPlanSelectionComponent {
  readonly billing = inject(AccountSubscriptionService);
  readonly plans = plans;
  readonly auth = inject(AuthService);
  readonly seats = signal<number | null>(1);
  readonly bookingSeats = signal<number | null>(null);
  readonly bookingPlan = signal<SubscriptionPlan | null>(null);
  readonly motion = inject(TariffMotionService);
  readonly paused = this.motion.paused;
  readonly pauseIcon = LucidePause;
  readonly playIcon = LucidePlay;
  readonly chosen = signal<FeatureSelection>({ plan: plans[0], key: 'listings' });
  readonly preview = signal<FeatureSelection | null>(null);
  readonly selected = computed(() => this.preview() ?? this.chosen());
  readonly detail = computed(() => describeFeature(this.selected()));
  readonly dialog = signal<'center' | 'sheet' | null>(null);
  readonly floating = signal<{ left: number; top: number; width: number } | null>(null);
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private leaveTimer?: ReturnType<typeof setTimeout>;
  constructor() {
    this.billing.message.set('');
    this.billing.state.reload();
    const onScroll = (event: Event) => {
      if (this.floating() && !(event.target instanceof Element && event.target.closest('.bubble')))
        this.dismissPreview();
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.leaveTimer);
      document.removeEventListener('scroll', onScroll, true);
    });
  }
  private panelVisible() {
    const rect = this.panel().nativeElement.getBoundingClientRect();
    return rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight;
  }
  keepPreview() {
    clearTimeout(this.leaveTimer);
  }
  leave() {
    this.keepPreview();
    this.leaveTimer = setTimeout(() => this.dismissPreview(), 150);
  }
  dismissPreview() {
    this.keepPreview();
    this.preview.set(null);
    this.floating.set(null);
  }
  hover(item: FeatureInteraction) {
    this.keepPreview();
    if (
      this.dialog() ||
      this.bookingSeats() !== null ||
      !window.matchMedia('(hover: hover) and (min-width:761px)').matches
    )
      return;
    this.preview.set(item);
    const rect = item.trigger.getBoundingClientRect();
    if (this.panelVisible()) {
      this.floating.set(null);
      return;
    }
    const leftRoom = rect.left - 12;
    const rightRoom = window.innerWidth - rect.right - 12;
    const width = Math.min(410, Math.max(leftRoom, rightRoom));
    this.floating.set({
      left: rightRoom >= leftRoom ? rect.right + 4 : rect.left - width - 4,
      top: Math.max(8, rect.top),
      width,
    });
  }
  inspect(item: FeatureInteraction) {
    this.dismissPreview();
    this.chosen.set(item);
    if (!this.panelVisible()) this.dialog.set(window.innerWidth <= 760 ? 'sheet' : 'center');
    else if (item.keyboard) this.panel().nativeElement.focus({ preventScroll: true });
  }
  canSelect(plan: SubscriptionPlan) {
    const state = this.billing.subscription();
    return !!(
      state?.availablePlans.includes(plan.id) &&
      (state.paid || state.canBook) &&
      !(state.paid && state.cancelsAt) &&
      !state.legacyPilotBlockedReason &&
      !state.pendingChangeId &&
      !this.billing.pending()
    );
  }
  book(plan: SubscriptionPlan) {
    if (!this.canSelect(plan)) return;
    const n = plan.id === 'beta' && !this.billing.subscription()?.paid ? this.seats() : plan.seats;
    if (n === null || betaTotal(n) === null) return;
    this.dismissPreview();
    this.bookingSeats.set(n);
    this.bookingPlan.set(plan);
  }
}
