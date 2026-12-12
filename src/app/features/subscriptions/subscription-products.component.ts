import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import {
  RouteTabsComponent,
  type RouteTab,
} from '../../shared/components/route-tabs/route-tabs.component';

@Component({
  selector: 'app-subscription-products',
  imports: [RouterOutlet, RouteTabsComponent],
  templateUrl: './subscription-products.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class SubscriptionProductsComponent {
  private readonly router = inject(Router);
  readonly tabs: readonly RouteTab[] = [
    { id: 'app', label: 'FlipBase-Tarife', path: '/plans' },
    { id: 'cloud-accounts', label: 'Cloud-Konten', path: '/plans/cloud-accounts' },
    { id: 'credits', label: 'KI-Credits', path: '/plans/credits' },
    { id: 'sniper', label: 'Vinted Sniper', path: '/plans/sniper' },
  ];
  readonly activeTab = computed(() => {
    const path = this.router.lastSuccessfulNavigation()?.finalUrl?.root.children['primary'];
    const section = path?.segments[1]?.path;
    return section === 'cloud-accounts' || section === 'credits' || section === 'sniper'
      ? section
      : 'app';
  });
}
