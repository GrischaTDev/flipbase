import { WorkspaceShopService } from '../../core/services/workspace-shop.service';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  isNavigationItemActive,
  isShopWorkspaceRoute,
  SHOP_WORKSPACE_NAVIGATION,
} from '../../core/config/workspace-navigation';
import {
  isVintedNavigationActive,
  isVintedWorkspaceRoute,
  VINTED_WORKSPACE_MAIN_LINKS,
} from '../../core/config/vinted-workspace-navigation';
import { isEbayWorkspaceRoute } from '../../core/config/ebay-workspace-navigation';
import {
  LucideDynamicIcon,
  LucideHouse,
  LucideLayoutDashboard,
  LucideShoppingBag,
  LucidePackage,
  LucideBoxes,
  LucideTrendingUp,
  LucideBarChart3,
  LucideFileSpreadsheet,
  LucideReceipt,
  LucideSettings,
  LucideStore,
  LucideMail,
  LucideShirt,
} from '@lucide/angular';
import type { LucideIconInput } from '@lucide/angular';
import { LastOverviewStartService } from '../../core/services/last-overview-start.service';
import { WorkspaceService } from '../../core/services/workspace.service';

interface QuickLink {
  readonly path: string;
  readonly label: string;
  readonly icon: LucideIconInput;
  readonly ariaLabel?: string;
}

const DASHBOARD = { path: '/dashboard', label: 'Übersicht', icon: LucideLayoutDashboard };
const FLIPBASE = { path: '/dashboard', label: 'Flipbase', icon: LucideHouse };
const PURCHASES = { path: '/purchases', label: 'Einkäufe', icon: LucideShoppingBag };
const SALES = { path: '/sales', label: 'Verkäufe', icon: LucideTrendingUp };
const STOCK = { path: '/catalog', label: 'Bestand', icon: LucidePackage };

const TAXES = {
  path: '/accounting',
  label: 'Steuern',
  ariaLabel: 'Steuern & DATEV',
  icon: LucideFileSpreadsheet,
};
const REPORTS = { path: '/analytics', label: 'Auswertungen', icon: LucideBarChart3 };
const FINANCES = [{ path: '/expenses', label: 'Ausgaben', icon: LucideReceipt }, TAXES, REPORTS];

const VINTED_INBOX = { ...VINTED_WORKSPACE_MAIN_LINKS[1], icon: LucideMail };
const VINTED_WARDROBE = {
  path: '/marketplaces/vinted/listings',
  label: 'Kleiderschrank',
  icon: LucideShirt,
};
const VINTED_LINKS = [
  { ...VINTED_WORKSPACE_MAIN_LINKS[0], icon: LucideLayoutDashboard },
  VINTED_INBOX,
  VINTED_WARDROBE,
  { path: '/marketplaces/vinted/sales', label: 'Verkäufe', icon: LucideShoppingBag },
];
const EBAY_LISTINGS = { path: '/marketplaces/ebay/listings', label: 'Inserate', icon: LucideBoxes };
const EBAY_LINKS = [
  FLIPBASE,
  EBAY_LISTINGS,
  { path: '/marketplaces/ebay/orders', label: 'Bestellungen', icon: LucideShoppingBag },
  { path: '/marketplaces/ebay/statistics', label: 'Statistiken', icon: LucideBarChart3 },
];
const SHOP_LINKS = [
  FLIPBASE,
  { path: SHOP_WORKSPACE_NAVIGATION[0].path, label: 'Übersicht', icon: LucideStore },
  { path: SHOP_WORKSPACE_NAVIGATION[1].path, label: 'Zahlungen', icon: LucideSettings },
  { path: SHOP_WORKSPACE_NAVIGATION[2].path, label: 'Shop-Demo', icon: LucideStore },
];

@Component({
  selector: 'app-bottom-nav',
  imports: [RouterLink, LucideDynamicIcon],
  templateUrl: './bottom-nav.component.html',
  styleUrl: './bottom-nav.component.css',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BottomNavComponent {
  private readonly shop = inject(WorkspaceShopService);
  private readonly lastOverview = inject(LastOverviewStartService).overview;
  private readonly router = inject(Router);
  private readonly workspace = inject(WorkspaceService);
  private readonly url = computed(
    () => this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? this.router.url,
  );
  private readonly financeContext = computed(() => FINANCES.some((link) => this.active(link)));

  readonly navLabel = computed(() => {
    const url = this.url();
    if (isVintedWorkspaceRoute(url)) return 'Vinted-Schnellnavigation';
    if (isEbayWorkspaceRoute(url)) return 'eBay-Schnellnavigation';
    if (isShopWorkspaceRoute(url)) return 'Shop-Schnellnavigation';
    if (this.financeContext()) return 'Finanz-Schnellnavigation';
    return 'Schnellnavigation';
  });

  readonly links = computed<readonly QuickLink[]>(() => {
    const role = this.workspace.currentRole();
    const url = this.url();
    if (role === 'accountant') return [TAXES, REPORTS];
    if (role === 'member') {
      const permissions = this.workspace.permissions();
      if (isVintedWorkspaceRoute(url) && permissions.includes('vinted')) return VINTED_LINKS;
      if (this.financeContext() && permissions.includes('finance')) return FINANCES;
      return [
        ...(permissions.includes('vinted') ? [VINTED_INBOX, VINTED_WARDROBE] : []),
        ...(permissions.includes('ebay') ? [EBAY_LISTINGS] : []),
        ...(permissions.includes('kleinanzeigen')
          ? [{ path: '/marketplaces/kleinanzeigen/listings', label: 'Anzeigen', icon: LucideBoxes }]
          : []),
        ...(permissions.includes('inventory') ? [SALES] : []),
        ...(permissions.includes('finance') ? [TAXES, REPORTS] : []),
      ].slice(0, 4);
    }
    if (isVintedWorkspaceRoute(url)) return VINTED_LINKS;
    if (isEbayWorkspaceRoute(url)) return EBAY_LINKS;
    if (isShopWorkspaceRoute(url)) return SHOP_LINKS;
    if (this.financeContext()) return [DASHBOARD, ...FINANCES];
    const shopActive = this.shop.active() || (!role && !!this.lastOverview()?.shop);
    return shopActive ? [DASHBOARD, PURCHASES, SALES, STOCK] : [DASHBOARD, PURCHASES, SALES];
  });

  active(item: QuickLink): boolean {
    const url = this.url();
    if (isVintedWorkspaceRoute(item.path)) return isVintedNavigationActive(item.path, url);
    return isNavigationItemActive(item, url);
  }
}
