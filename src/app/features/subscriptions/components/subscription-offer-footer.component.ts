import { NgOptimizedImage } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LucideCheck, LucideDynamicIcon, LucideLock, LucideRefreshCw } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { paymentMethods } from '../models/payment-methods';

@Component({
  selector: 'app-subscription-offer-footer',
  imports: [NgOptimizedImage, LucideDynamicIcon, ButtonComponent],
  templateUrl: './subscription-offer-footer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class SubscriptionOfferFooterComponent {
  readonly accountOnly = input(false);
  readonly oneTime = input(false);
  readonly ariaLabel = input('Hinweise zu den Tarifen');
  readonly note = input(
    'Dein Abo verlängert sich automatisch. Du kannst zum Ende jedes Abrechnungsmonats kündigen. Monatliche KI-Credits inklusive. Preise inkl. anfallender MwSt.',
  );

  protected readonly highlights = computed(() => [
    { icon: LucideLock, label: 'Zahlung über Stripe' },
    this.oneTime()
      ? { icon: LucideCheck, label: 'Einmalige Zahlung' }
      : { icon: LucideRefreshCw, label: 'Monatlich kündbar' },
  ]);

  protected readonly paymentMethods = paymentMethods;

  protected readonly legalLinks = [
    { label: 'AGB', slug: 'agb' },
    { label: 'Datenschutz', slug: 'datenschutz' },
    { label: 'Widerrufsbelehrung', slug: 'widerrufsbelehrung' },
  ] as const;
}
