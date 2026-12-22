import { WorkspaceShopService } from '../../core/services/workspace-shop.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgOptimizedImage, NgTemplateOutlet } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
import {
  LucideDynamicIcon,
  LucideDatabase as Database,
  LucideHouse as House,
  LucideShoppingBag as ShoppingBag,
  LucideBookOpen as BookOpen,
  LucideMessageCircle as MessageCircle,
  LucideHandshake as Handshake,
  LucidePackage as Package,
  LucideSearch as Search,
  LucideCalculator as Calculator,
  LucideTag as Tag,
  LucideTrendingUp as TrendingUp,
  LucideStore as Store,
  LucideBarChart3 as BarChart3,
  LucideReceipt as Receipt,
  LucideSettings as Settings,
  LucideArrowUpRight,
  LucideX as X,
  LucideTruck as Truck,
  LucideSmartphone as Smartphone,
  LucideImage as ImageIcon,
  LucideShieldCheck as ShieldCheck,
  LucideUsers as Users,
  LucideBot as Bot,
  LucideLightbulb as Lightbulb,
  LucideWallet,
  LucideWrench,
  LucideChevronRight as ChevronRight,
  LucideArrowLeft as ArrowLeft,
  LucideUserPlus as UserPlus,
  LucideHardDrive as HardDrive,
  LucidePlug as Plug,
  LucideActivity as Activity,
} from '@lucide/angular';
import type { LucideIconInput } from '@lucide/angular';
import type { SubNavigationItem } from '../../core/config/platform-admin-navigation';
import {
  ADMIN_NAVIGATION_GROUPS,
  ADMIN_OVERVIEW,
  isPlatformAdminRoute,
} from '../../core/config/platform-admin-navigation';
import {
  DASHBOARD_NAVIGATION,
  IDEAS_NAVIGATION,
  OPERATOR_NAVIGATION,
  SETTINGS_NAVIGATION,
  MASTER_DATA_NAVIGATION,
  WORKSPACE_NAVIGATION_GROUPS,
  isNavigationGroupActive,
  isNavigationChildActive,
  isNavigationItemActive,
} from '../../core/config/workspace-navigation';
import type {
  WorkspaceNavigationGroup,
  WorkspaceNavigationIcon,
  WorkspaceNavigationItem,
} from '../../core/config/workspace-navigation';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PwaService } from '../../core/services/pwa.service';
import { PremiumEffectComponent } from '../../shared/components/premium-effect/premium-effect.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { VintedInboxUnreadCountStore } from '../../features/marketplaces/services/vinted-inbox-unread-count.store';
import { MarketplacePlatformIdentityComponent } from '../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';
import {
  isVintedWorkspaceRoute,
  isVintedNavigationActive,
  VINTED_MONITOR_LINK,
  VINTED_WORKSPACE_NAVIGATION,
  VINTED_WORKSPACE_NAVIGATION_GROUPS,
  type VintedNavigationGroup,
} from '../../core/config/vinted-workspace-navigation';
import {
  EBAY_WORKSPACE_NAVIGATION,
  isEbayNavigationActive,
  isEbayWorkspaceRoute,
} from '../../core/config/ebay-workspace-navigation';
import {
  KLEINANZEIGEN_WORKSPACE_NAVIGATION,
  isKleinanzeigenNavigationActive,
  isKleinanzeigenWorkspaceRoute,
} from '../../core/config/kleinanzeigen-workspace-navigation';
import { WorkspaceService } from '../../core/services/workspace.service';
import { isMemberPage, memberHome } from '../../core/config/member-pages';
import { isAccountantPage } from '../../core/config/accountant-pages';

import { ButtonComponent } from '../../shared/components/button/button.component';
const classicVintedLinks = (...paths: string[]) =>
  paths.map((path) =>
    VINTED_WORKSPACE_NAVIGATION.find((link) => link.path === '/marketplaces/vinted/' + path)!,
  );
const VINTED_WORKSPACE_MAIN_LINKS = classicVintedLinks('accounts', 'settings', 'media');
const NAVIGATION_ICONS: Record<WorkspaceNavigationIcon, LucideIconInput> = {
  dashboard: House,
  database: Database,
  shoppingBag: ShoppingBag,
  users: Users,
  bot: Bot,
  bookOpen: BookOpen,
  messageCircle: MessageCircle,
  handshake: Handshake,
  package: Package,
  image: ImageIcon,
  tag: Tag,
  trendingUp: TrendingUp,
  receipt: Receipt,
  barChart: BarChart3,
  store: Store,
  search: Search,
  calculator: Calculator,
  truck: Truck,
  settings: Settings,
  shieldCheck: ShieldCheck,
  userPlus: UserPlus,
  hardDrive: HardDrive,
  plug: Plug,
  activity: Activity,
};

@Component({
  selector: 'app-sidebar[classic]',
  imports: [
    ButtonComponent,
    RouterLink,
    RouterLinkActive,
    PremiumEffectComponent,
    TranslatePipe,
    LucideDynamicIcon,
    NgOptimizedImage,
    NgTemplateOutlet,
    BadgeComponent,
    MarketplacePlatformIdentityComponent,
  ],
  templateUrl: './classic-sidebar.component.html',
  styleUrl: './classic-sidebar.component.scss',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClassicSidebarComponent {
  private readonly router = inject(Router);
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  private readonly operatorService = inject(PlatformOperatorService);
  private readonly marketplaceSettingsService = inject(MarketplaceSettingsService);
  private readonly workspace = inject(WorkspaceService);

  readonly isOpen = input<boolean>(false);
  readonly closed = output<void>();
  readonly closeIcon = X;
  readonly smartphoneIcon = Smartphone;
  readonly ideasIcon = Lightbulb;
  readonly financesIcon = LucideWallet;
  readonly toolsIcon = LucideWrench;
  readonly chevronIcon = ChevronRight;
  readonly backIcon = ArrowLeft;
  readonly vintedContext = computed(() => isVintedWorkspaceRoute(this.currentUrl()));
  readonly ebayContext = computed(() => isEbayWorkspaceRoute(this.currentUrl()));
  readonly kleinanzeigenContext = computed(() => isKleinanzeigenWorkspaceRoute(this.currentUrl()));
  readonly marketplaceContext = computed(
    () => this.vintedContext() || this.ebayContext() || this.kleinanzeigenContext(),
  );
  // Der Admin-Bereich tauscht die Hauptnavigation genauso aus wie ein Marktplatz.
  readonly adminContext = computed(
    () => this.operatorService.operator() && isPlatformAdminRoute(this.currentUrl()),
  );
  readonly replacedNavigationContext = computed(
    () => this.marketplaceContext() || this.adminContext(),
  );
  readonly adminOverview = ADMIN_OVERVIEW;
  readonly adminNavigationGroups = ADMIN_NAVIGATION_GROUPS;
  readonly kleinanzeigenNavigation = computed(() =>
    KLEINANZEIGEN_WORKSPACE_NAVIGATION.filter(
      (item) => !this.isMember() || isMemberPage(item.path, this.workspace.permissions()),
    ),
  );
  readonly ebayNavigation = computed(() =>
    EBAY_WORKSPACE_NAVIGATION.filter(
      (item) => !this.isMember() || isMemberPage(item.path, this.workspace.permissions()),
    ),
  );
  readonly vintedMainLinks = computed(() =>
    this.isMember()
      ? VINTED_WORKSPACE_MAIN_LINKS.filter((link) => link.path.endsWith('/media'))
      : VINTED_WORKSPACE_MAIN_LINKS,
  );
  readonly vintedMonitor = VINTED_MONITOR_LINK;
  readonly vintedNavigationGroups: readonly VintedNavigationGroup[] = [
    {
      id: 'account',
      label: 'Konto',
      items: classicVintedLinks(
        'overview',
        'messages',
        'listings',
        'sales',
        'shipping-labels',
        'listings/new',
        'listing-drafts',
        'statistics',
        'activity',
      ),
    },
    ...VINTED_WORKSPACE_NAVIGATION_GROUPS.filter(
      (group) => group.id === 'automations' || group.id === 'feed',
    ).map((group) => (group.id === 'feed' ? { ...group, label: 'Feed' } : group)),
  ];
  readonly vintedInboxPath = '/marketplaces/vinted/messages';
  private readonly vintedInboxUnread = inject(VintedInboxUnreadCountStore);
  readonly vintedInboxUnreadLabel = computed(() => {
    const count = this.vintedInboxUnread.count();
    return count > 99 ? '99+' : count > 0 ? String(count) : null;
  });
  readonly pwaService = inject(PwaService);

  // Der Punkt bleibt verborgen, solange die bestehende Operator-Prüfung kein Ja liefert.
  readonly isOperator = this.operatorService.operator;
  readonly dashboardItem = DASHBOARD_NAVIGATION;
  readonly shop = inject(WorkspaceShopService);
  readonly isMember = computed(() => this.workspace.currentRole() === 'member');
  readonly home = computed(() => {
    if (!this.isMember()) return '/dashboard';
    return this.marketplaceContext()
      ? '/settings/notifications'
      : memberHome(this.workspace.permissions());
  });
  readonly canSubscribe = computed(() => this.workspace.currentRole() === 'owner');
  readonly isAccountant = computed(() => this.workspace.currentRole() === 'accountant');
  readonly navigationGroups = computed(() => {
    const settings = this.marketplaceSettingsService.settings();
    if (this.isMember())
      return WORKSPACE_NAVIGATION_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => isMemberPage(item.path, this.workspace.permissions())),
      })).filter((group) => group.items.length > 0);
    if (this.isAccountant())
      return WORKSPACE_NAVIGATION_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => isAccountantPage(item.path)),
      })).filter((group) => group.items.length > 0);

    return WORKSPACE_NAVIGATION_GROUPS.filter(
      (group) => group.id !== 'tools' && group.id !== 'finances',
    )
      .map((group) => {
        if (group.id === 'merchandise' && !this.shop.active())
          return { ...group, items: group.items.filter((item) => item.path !== '/catalog') };
        if (group.id !== 'marketplaces') {
          return group;
        }

        const activeItems = group.items.filter((item) => {
          if (item.path === '/marketplaces/vinted') {
            return settings.vinted;
          }
          if (item.path === '/marketplaces/ebay') {
            return settings.ebay;
          }
          if (item.path === '/marketplaces/kleinanzeigen') {
            return settings.kleinanzeigen;
          }
          return true;
        });

        return {
          ...group,
          items: activeItems.map((item) =>
            item.path === '/marketplaces/overview'
              ? { ...item, labelKey: 'NAV.MARKETPLACE_OVERVIEW', label: 'Übersicht' }
              : item,
          ),
        };
      })
      .filter((group) => group.items.length > 0);
  });
  readonly financesGroup = WORKSPACE_NAVIGATION_GROUPS.find((group) => group.id === 'finances');
  readonly toolsGroup = WORKSPACE_NAVIGATION_GROUPS.find((group) => group.id === 'tools');
  readonly ideasGroup: WorkspaceNavigationGroup = {
    ...IDEAS_NAVIGATION,
    items: [
      { path: '/shop', labelKey: 'NAV.STORE', label: 'Online-Shop', icon: 'store', demo: true },
      ...IDEAS_NAVIGATION.items,
    ],
  };
  readonly masterDataItem = MASTER_DATA_NAVIGATION;
  readonly plansIcon = LucideArrowUpRight;
  readonly settingsItem = SETTINGS_NAVIGATION;
  readonly operatorItem = OPERATOR_NAVIGATION;
  readonly expandedGroups = signal<Record<string, boolean>>({});

  constructor() {
    void this.operatorService.isOperator();
    effect(() => {
      // Nur ein Seitenwechsel öffnet den aktiven Bereich wieder.
      const url = this.currentUrl();
      const active = [this.financesGroup, this.toolsGroup, this.ideasGroup].find(
        (group) => group && isNavigationGroupActive(group, url),
      );
      if (active) this.expandedGroups.update((groups) => ({ ...groups, [active.id]: true }));
    });
  }

  toggleGroup(id: string): void {
    this.expandedGroups.update((groups) => ({ ...groups, [id]: !groups[id] }));
  }

  isGroupActive(group: WorkspaceNavigationGroup): boolean {
    return isNavigationGroupActive(group, this.currentUrl());
  }

  isItemActive(item: WorkspaceNavigationItem): boolean {
    return isNavigationItemActive(item, this.currentUrl());
  }

  isChildActive(child: SubNavigationItem): boolean {
    return isNavigationChildActive(child, this.currentUrl());
  }

  /** Unterpunkte der Administration gelten nur auf ihrer eigenen Seite als geöffnet. */
  isAdminChildActive(child: SubNavigationItem): boolean {
    return this.currentUrl().split(/[?#]/, 1)[0] === child.path;
  }

  isMarketplaceItemActive(path: string): boolean {
    if (this.adminContext()) return isNavigationChildActive({ label: '', path }, this.currentUrl());
    if (this.kleinanzeigenContext())
      return isKleinanzeigenNavigationActive(path, this.currentUrl());
    return this.ebayContext()
      ? isEbayNavigationActive(path, this.currentUrl())
      : isVintedNavigationActive(path, this.currentUrl());
  }

  iconFor(item: Pick<WorkspaceNavigationItem, 'icon'>): LucideIconInput {
    return NAVIGATION_ICONS[item.icon];
  }

  platformLogoFor(item: WorkspaceNavigationItem): string {
    return item.platform ? (marketplacePlatformAppearance(item.platform).logo ?? '') : '';
  }

  async startAppInstallation(event: MouseEvent): Promise<void> {
    // Safari fokussiert Buttons bei einem Mausklick nicht automatisch.
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    await this.pwaService.startInstallation();
  }
}
