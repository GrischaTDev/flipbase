import { WorkspaceShopService } from '../../core/services/workspace-shop.service';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { isArticleRoute } from '../../core/config/article-navigation';
import { isVintedWorkspaceRoute } from '../../core/config/vinted-workspace-navigation';
import { isEbayWorkspaceRoute } from '../../core/config/ebay-workspace-navigation';
import {
  LucideDynamicIcon,
  LucideHouse as House,
  LucideShoppingBag as ShoppingBag,
  LucidePackage as Package,
  LucideBoxes as Boxes,
  LucideTrendingUp as TrendingUp,
  LucideMenu as Menu,
  LucideBarChart3 as BarChart,
  LucideReceipt as Receipt,
} from '@lucide/angular';
import { WorkspaceService } from '../../core/services/workspace.service';

@Component({
  selector: 'app-bottom-nav[classic]',
  imports: [RouterLink, RouterLinkActive, LucideDynamicIcon],
  templateUrl: './classic-bottom-nav.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClassicBottomNavComponent {
  readonly shop = inject(WorkspaceShopService);
  private readonly router = inject(Router);
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  isArticlesActive(): boolean {
    return isArticleRoute(this.currentUrl());
  }
  readonly vintedContext = computed(() => isVintedWorkspaceRoute(this.currentUrl()));
  readonly ebayContext = computed(() => isEbayWorkspaceRoute(this.currentUrl()));
  readonly ebayLinks = [
    { path: '/dashboard', label: 'Flipbase', icon: House },
    { path: '/marketplaces/ebay/listings', label: 'Inserate', icon: Boxes },
    { path: '/marketplaces/ebay/orders', label: 'Bestellungen', icon: ShoppingBag },
    { path: '/marketplaces/ebay/statistics', label: 'Statistiken', icon: BarChart },
  ];
  readonly vintedLinks = [
    { path: '/dashboard', label: 'Flipbase', icon: House },
    { path: '/marketplaces/vinted/accounts', label: 'Konten', icon: Boxes },
    { path: '/marketplaces/vinted/messages', label: 'Postfach', icon: ShoppingBag },
    { path: '/marketplaces/vinted/listings', label: 'Inserate', icon: TrendingUp },
  ];
  private readonly workspace = inject(WorkspaceService);
  readonly memberLinks = computed(() => {
    const permissions = this.workspace.permissions();
    return [
      ...(permissions.includes('vinted') ? this.vintedLinks.slice(2) : []),
      ...(permissions.includes('ebay') ? [this.ebayLinks[1]] : []),
      ...(permissions.includes('kleinanzeigen')
        ? [{ path: '/marketplaces/kleinanzeigen/listings', label: 'Anzeigen', icon: Boxes }]
        : []),
      ...(permissions.includes('inventory')
        ? [{ path: '/sales', label: 'Verkäufe', icon: TrendingUp }]
        : []),
      ...(permissions.includes('finance') ? this.accountantLinks : []),
    ].slice(0, 4);
  });
  readonly isMember = computed(() => this.workspace.currentRole() === 'member');
  readonly isAccountant = computed(() => this.workspace.currentRole() === 'accountant');
  readonly accountantLinks = [
    { path: '/accounting', label: 'Steuern & DATEV', icon: Receipt },
    { path: '/analytics', label: 'Auswertungen', icon: BarChart },
  ];
  readonly isMenuOpen = input<boolean>(false);
  readonly toggleMenu = output<void>();

  readonly DashboardIcon = House;
  readonly PurchasesIcon = ShoppingBag;
  readonly StockIcon = Package;
  readonly SalesIcon = TrendingUp;
  readonly MenuIcon = Menu;
}
