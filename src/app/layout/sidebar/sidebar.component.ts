import {
  settingsGroups,
  settingsSectionMenu,
  settingsUrl,
} from '../../core/config/settings-navigation';
import { communityLinks } from '../../core/config/community-navigation';
import { PageLayoutService } from '../../core/services/page-layout.service';
import {
  CommunityApiService,
  communityLinkLabel,
} from '../../features/community/community-api.service';
import { WorkspaceShopService } from '../../core/services/workspace-shop.service';
import {
  afterRenderEffect,
  ElementRef,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, fromEvent } from 'rxjs';
import { selectedPageUrl } from '../../core/utils/selected-page-url';
import { TranslateService } from '@ngx-translate/core';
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
  LucidePanelLeftOpen,
  LucidePanelLeftClose,
  LucidePlus,
  LucideMail,
  LucideServer,
  LucideMessagesSquare,
  LucideHeadset,
  LucideZap,
  LucideBlocks,
  LucideUserRound,
  LucideLayoutDashboard,
  LucideX as X,
  LucideTruck as Truck,
  LucideSmartphone as Smartphone,
  LucideImage as ImageIcon,
  LucideShieldCheck as ShieldCheck,
  LucideUsers as Users,
  LucideBot as Bot,
  LucideWallet,
  LucideWrench,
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
  isShopWorkspaceRoute,
  SHOP_WORKSPACE_NAVIGATION,
  OPERATOR_NAVIGATION,
  SETTINGS_NAVIGATION,
  MASTER_DATA_NAVIGATION,
  WORKSPACE_NAVIGATION_GROUPS,
  isNavigationChildActive,
  isNavigationItemActive,
} from '../../core/config/workspace-navigation';
import type { WorkspaceNavigationIcon } from '../../core/config/workspace-navigation';
import { LastOverviewStartService } from '../../core/services/last-overview-start.service';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../core/services/marketplace-settings.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PwaService } from '../../core/services/pwa.service';
import { ModalDialogDirective } from '../../shared/directives/modal-dialog.directive';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { VintedInboxUnreadCountStore } from '../../features/marketplaces/vinted/messages/services/vinted-inbox-unread-count.store';
import {
  isVintedWorkspaceRoute,
  isVintedNavigationActive,
  VINTED_CREATE_LINK,
  VINTED_MONITOR_LINK,
  VINTED_WORKSPACE_MAIN_LINKS,
  VINTED_WORKSPACE_NAVIGATION_GROUPS,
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
import { isMemberPage } from '../../core/config/member-pages';
import { ACCOUNTANT_HOME, isAccountantPage } from '../../core/config/accountant-pages';

import { ButtonComponent } from '../../shared/components/button/button.component';
import { PremiumEffectComponent } from '../../shared/components/premium-effect/premium-effect.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { CustomSearchInputComponent } from '../../shared/components/custom-search-input/custom-search-input.component';

interface MenuItem extends SubNavigationItem {
  icon: WorkspaceNavigationIcon;
  labelKey?: string;
  demo?: boolean;
  idea?: boolean;
  ariaLabel?: string;
  children?: readonly SubNavigationItem[];
}
interface MenuGroup {
  id: string;
  label: string;
  labelKey?: string;
  items: readonly MenuItem[];
}
interface Area {
  id: string;
  label: string;
  path: string;
  icon: LucideIconInput;
  direct: readonly MenuItem[];
  groups: readonly MenuGroup[];
}
const GROUP_STYLES: Record<string, { icon: LucideIconInput; tone: string }> = {
  merchandise: { icon: Package, tone: 'var(--fb-nav-0)' },
  tools: { icon: LucideWrench, tone: 'var(--fb-text-muted)' },
  finances: { icon: LucideWallet, tone: 'var(--fb-nav-1)' },
  listings: { icon: Tag, tone: 'var(--fb-nav-0)' },
  shipping: { icon: Truck, tone: 'var(--fb-nav-1)' },
  automations: { icon: LucideZap, tone: 'var(--fb-nav-2)' },
  feed: { icon: Bot, tone: 'var(--fb-nav-3)' },
  account: { icon: LucideUserRound, tone: 'var(--fb-nav-4)' },
  system: { icon: LucideServer, tone: 'var(--fb-nav-0)' },
  customers: { icon: Users, tone: 'var(--fb-nav-1)' },
  team: { icon: ShieldCheck, tone: 'var(--fb-nav-2)' },
  application: { icon: LucideBlocks, tone: 'var(--fb-nav-3)' },
  'settings-account': { icon: LucideUserRound, tone: 'var(--fb-nav-0)' },
  'settings-sales': { icon: Store, tone: 'var(--fb-nav-1)' },
  'settings-app': { icon: Settings, tone: 'var(--fb-nav-2)' },
  'settings-data': { icon: Database, tone: 'var(--fb-nav-4)' },
};
const NAVIGATION_ICONS: Record<WorkspaceNavigationIcon, LucideIconInput> = {
  dashboard: LucideLayoutDashboard,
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

function topLevelPath(url: string): string {
  return url.split(/[/?#]/)[1] ?? '';
}

@Component({
  selector: 'app-sidebar',
  imports: [
    ButtonComponent,
    ModalDialogDirective,
    RouterLink,

    PremiumEffectComponent,
    CustomSearchInputComponent,
    ModalShellComponent,
    LucideDynamicIcon,
    NgTemplateOutlet,
    BadgeComponent,
  ],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
  host: { class: 'contents', '(document:keydown)': 'openSearch($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidebarComponent {
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly currentUrl = selectedPageUrl();
  private readonly operatorService = inject(PlatformOperatorService);
  private readonly marketplaceSettingsService = inject(MarketplaceSettingsService);
  private readonly workspace = inject(WorkspaceService);

  private readonly layout = inject(PageLayoutService);
  private readonly settingsGroups = computed(() =>
    settingsGroups(this.workspace.currentRole(), !this.demoOnly()),
  );
  private readonly masterDataMenu = settingsSectionMenu(
    this.settingsGroups,
    signal(MASTER_DATA_NAVIGATION.path),
  );
  readonly sectionMenu = computed(() => {
    if (isShopWorkspaceRoute(this.currentUrl())) return null;
    if (this.active(MASTER_DATA_NAVIGATION)) return this.masterDataMenu;
    const menu = this.layout.sectionMenu();
    const items = menu?.items() ?? [];
    // Beim Verlassen des Bereichs steht seine Seite noch kurz; das Menü wechselt schon.
    const area = topLevelPath(this.currentUrl());
    return !items.length || items.some(({ path }) => topLevelPath(path) === area) ? menu : null;
  });
  /** Beim Wechsel innerhalb eines Bereichs gilt schon der angeklickte Eintrag. */
  readonly activeSectionId = computed(() => {
    const menu = this.sectionMenu();
    const path = this.currentUrl().split(/[?#]/)[0];
    return menu?.items().find((item) => item.path === path)?.id ?? menu?.activeId() ?? null;
  });
  readonly isOpen = input(false);
  readonly closed = output<void>();
  private readonly tabletViewport =
    typeof matchMedia === 'function'
      ? matchMedia('(min-width:48rem) and (max-width:69.999rem)')
      : null;
  private readonly isTablet = signal(this.tabletViewport?.matches ?? false);
  private readonly tabletCollapsed = signal(true);
  private readonly desktopCollapsed = signal(false);
  readonly collapsed = computed(() =>
    this.isTablet() ? this.tabletCollapsed() : this.desktopCollapsed(),
  );
  readonly pwaService = inject(PwaService);
  private readonly shop = inject(WorkspaceShopService);
  /** Hält das Menü beim Start mit dem letzten Stand ruhig, bis die eigenen Werte da sind. */
  private readonly lastOverview = inject(LastOverviewStartService).overview;
  private readonly shopActive = computed(
    () => this.shop.active() || (!this.workspace.currentRole() && !!this.lastOverview()?.shop),
  );
  private readonly translate = inject(TranslateService);
  private readonly inbox = inject(VintedInboxUnreadCountStore);
  readonly unread = computed(() => (this.inbox.count() > 99 ? '99+' : this.inbox.count()));
  readonly community = inject(CommunityApiService);
  readonly communityLabel = computed(() => communityLinkLabel(this.community.unreadDirectCount()));
  readonly communityIcon = LucideMessagesSquare;
  readonly supportIcon = LucideHeadset;
  readonly closeDetails = () => this.selectPage();
  readonly supportLink = computed(() => ({
    path: this.unrestricted() ? '/community/tickets' : '/support/tickets',
    label: 'Support',
  }));
  readonly inSupport = computed(() =>
    isNavigationItemActive(this.supportLink(), this.currentUrl()),
  );
  readonly demoOnly = computed(
    () => !this.shopActive() && !isShopWorkspaceRoute(this.currentUrl()),
  );
  readonly ideas = IDEAS_NAVIGATION;
  readonly plans: MenuItem = {
    path: '/plans',
    label: 'Tarife entdecken',
    labelKey: 'COMMON.EXPLORE_PLANS',
    icon: 'tag',
  };
  readonly showPlans = computed(
    () => (this.workspace.currentRole() ?? this.lastOverview()?.role) === 'owner',
  );
  readonly communityLink = computed(() => ({
    path: this.unrestricted() ? '/community' : '/support/chat',
    label: 'Community',
  }));
  readonly inCommunity = computed(
    () => !this.inSupport() && isNavigationItemActive(this.communityLink(), this.currentUrl()),
  );
  readonly inSettings = computed(
    () =>
      !isShopWorkspaceRoute(this.currentUrl()) &&
      (this.active(this.settings) || this.active(MASTER_DATA_NAVIGATION)),
  );
  readonly closeIcon = X;
  readonly plansIcon = LucideArrowUpRight;
  readonly panelClose = LucidePanelLeftClose;
  readonly panelOpen = LucidePanelLeftOpen;
  readonly smartphoneIcon = Smartphone;
  readonly searchIcon = Search;
  readonly searchShortcut = /Macintosh|iPhone|iPad|iPod/u.test(
    globalThis.navigator?.userAgent ?? '',
  )
    ? '⌘ + K'
    : 'Strg + K';
  readonly addIcon = LucidePlus;
  readonly settingsIcon = Settings;
  readonly createLink = VINTED_CREATE_LINK;
  readonly settings = SETTINGS_NAVIGATION;
  readonly searchOpen = signal(false);
  readonly query = signal('');
  readonly selected = signal(0);
  private readonly member = computed(() => this.workspace.currentRole() === 'member');
  private readonly accountant = computed(() => this.workspace.currentRole() === 'accountant');
  readonly unrestricted = computed(() => !this.member() && !this.accountant());

  label(item: { label: string; labelKey?: string }): string {
    if (!item.labelKey) return item.label;
    const label = this.translate.instant(item.labelKey);
    return label === item.labelKey ? item.label : label;
  }

  private permitted(path: string) {
    if (this.member()) return isMemberPage(path, this.workspace.permissions());
    return !this.accountant() || isAccountantPage(path);
  }

  private marketplaceEnabled(platform: MarketplaceId): boolean {
    const last = this.lastOverview();
    return last && !this.marketplaceSettingsService.ready()
      ? last.marketplaces.includes(platform)
      : this.marketplaceSettingsService.settings()[platform];
  }

  readonly areas = computed<Area[]>(() => {
    this.translate.currentLang();
    const groups = WORKSPACE_NAVIGATION_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (!this.permitted(item.path)) return false;
        if (item.platform && !this.member()) return this.marketplaceEnabled(item.platform);
        return item.path !== '/catalog' || this.shopActive();
      }),
    }));
    const merchandise = groups.find((g) => g.id === 'merchandise')!;
    const markets = groups.find((g) => g.id === 'marketplaces')!;
    const finances = groups.find((g) => g.id === 'finances')!;
    const homeGroups: MenuGroup[] = [merchandise, finances];
    if (this.unrestricted()) {
      const listings = markets.items.find((item) => item.path === '/marketplaces/overview');
      if (listings)
        merchandise.items.splice(
          merchandise.items.findIndex((item) => item.path === '/fulfillment'),
          0,
          { ...listings, label: 'Inserate', labelKey: 'NAV.ALL_LISTINGS' },
        );
      const tools = groups.find((group) => group.id === 'tools')!;
      const ideas = IDEAS_NAVIGATION.items.map((item) => ({ ...item, idea: true }));
      homeGroups.push({ ...tools, items: [...tools.items, ...ideas] });
    }
    const areas: Area[] = [
      {
        id: 'home',
        label: 'Flipbase',
        path: this.unrestricted()
          ? '/dashboard'
          : this.accountant()
            ? ACCOUNTANT_HOME
            : (merchandise.items[0]?.path ?? finances.items[0]?.path ?? '/settings/notifications'),
        icon: House,
        direct: this.unrestricted() ? [DASHBOARD_NAVIGATION] : [],
        groups: homeGroups.filter((g) => g.items.length),
      },
    ];
    for (const market of markets.items) {
      const id = market.platform;
      if (!id) continue;
      const direct =
        id === 'vinted'
          ? [...VINTED_WORKSPACE_MAIN_LINKS, VINTED_MONITOR_LINK]
          : id === 'ebay'
            ? EBAY_WORKSPACE_NAVIGATION
            : KLEINANZEIGEN_WORKSPACE_NAVIGATION;
      areas.push({
        id,
        label: market.label,
        path: market.path,
        icon: Store,
        direct: direct.filter((item) => this.permitted(item.path)),
        groups:
          id === 'vinted'
            ? VINTED_WORKSPACE_NAVIGATION_GROUPS.map((g) => ({
                ...g,
                items: g.items.filter((item) => this.permitted(item.path)),
              })).filter((g) => g.items.length)
            : [],
      });
    }
    if (this.unrestricted()) {
      const direct = this.demoOnly()
        ? SHOP_WORKSPACE_NAVIGATION.filter((item) => 'demo' in item && item.demo)
        : SHOP_WORKSPACE_NAVIGATION;
      areas.push({
        id: 'shop',
        label: this.label({ label: 'Online-Shop', labelKey: 'NAV.STORE' }),
        path: direct[0].path,
        icon: Store,
        direct,
        groups: [],
      });
    }
    if (this.operatorService.operator() && !this.member())
      areas.push({
        id: 'admin',
        label: this.label(OPERATOR_NAVIGATION),
        path: '/admin',
        icon: ShieldCheck,
        direct: [ADMIN_OVERVIEW],
        groups: ADMIN_NAVIGATION_GROUPS,
      });
    return areas;
  });

  readonly primaryAreas = computed(() => this.areas().filter((area) => area.id !== 'admin'));
  readonly adminArea = computed(() => this.areas().find((area) => area.id === 'admin'));

  readonly area = computed(() => {
    const url = this.currentUrl();
    const id = isPlatformAdminRoute(url)
      ? 'admin'
      : isVintedWorkspaceRoute(url)
        ? 'vinted'
        : isEbayWorkspaceRoute(url)
          ? 'ebay'
          : isKleinanzeigenWorkspaceRoute(url)
            ? 'kleinanzeigen'
            : isShopWorkspaceRoute(url)
              ? 'shop'
              : 'home';
    return this.areas().find((a) => a.id === id) ?? this.areas()[0];
  });
  readonly quickCreate = computed(
    () => this.area().id === 'vinted' && this.permitted(this.createLink.path),
  );
  readonly activeGroup = computed(() =>
    this.area().groups.find((g) => g.items.some((item) => this.active(item))),
  );
  readonly activeSectionGroup = computed(() => {
    const activeId = this.activeSectionId();
    return this.sectionMenu()
      ?.groups?.()
      .find((group) => group.items.some((item) => item.id === activeId));
  });
  readonly results = computed(() => {
    const terms = this.query().toLocaleLowerCase().trim().split(/\s+/);
    const results: { path: string; label: string; location: string }[] = [];
    const add = (item: SubNavigationItem, location: string, aliases = '') => {
      const label = this.label(item);
      const text = (location + ' ' + label + ' ' + aliases).toLocaleLowerCase();
      if (terms.every((term) => text.includes(term)))
        results.push({ path: item.path, label, location });
    };
    for (const area of this.areas()) {
      if (area.id === 'vinted' && this.permitted(this.createLink.path))
        add(this.createLink, area.label);
      for (const item of area.direct) add(item, area.label, item.demo ? 'Shop-Demo' : '');
      for (const group of area.groups) {
        const location = area.label + ' › ' + this.label(group);
        for (const item of group.items) {
          add(item, item.idea ? location + ' › ' + this.label(this.ideas) : location);
          for (const child of item.children ?? []) add(child, location + ' › ' + this.label(item));
        }
      }
    }
    for (const group of this.settingsGroups()) {
      for (const item of group.items) {
        add({ label: item.label, path: settingsUrl(item.path) }, 'Einstellungen › ' + group.label);
      }
    }
    for (const item of communityLinks(this.unrestricted() ? '/community' : '/support')) {
      add(item, 'Community');
    }
    if (this.unrestricted()) {
      add(this.communityLink(), 'Flipbase');
    }
    if (this.showPlans()) add(this.plans, 'Flipbase');
    add(this.supportLink(), 'Flipbase', 'Privater Support Hilfe & Kontakt Tickets FAQ');
    add(this.settings, 'Flipbase');
    const relevance = (label: string) =>
      terms.filter((term) => label.toLocaleLowerCase().startsWith(term)).length;
    return results.sort((a, b) => relevance(b.label) - relevance(a.label));
  });

  private readonly lastPage = signal<Record<string, string>>({});

  areaPath(area: Area) {
    if (area.id === 'shop' && this.demoOnly()) return area.path;
    const previous = this.lastPage()[area.id];
    const valid =
      previous &&
      (area.direct.some((i) => i.path === previous) ||
        area.groups.some((g) => g.items.some((i) => i.path === previous)));
    if (valid && area.id !== 'home' && this.area().id !== area.id) return previous;
    return area.id === 'vinted' ? VINTED_WORKSPACE_MAIN_LINKS[0].path : area.path;
  }

  setCollapsed(collapsed: boolean): void {
    if (this.isOpen()) return;
    if (this.isTablet()) this.tabletCollapsed.set(collapsed);
    else this.desktopCollapsed.set(collapsed);
  }

  constructor() {
    if (typeof matchMedia === 'function') {
      fromEvent<MediaQueryListEvent>(matchMedia('(min-width:48rem)'), 'change')
        .pipe(
          filter((event) => event.matches && this.isOpen()),
          takeUntilDestroyed(),
        )
        .subscribe(() => this.closed.emit());
    }
    if (this.tabletViewport) {
      fromEvent<MediaQueryListEvent>(this.tabletViewport, 'change')
        .pipe(takeUntilDestroyed())
        .subscribe((event) => this.isTablet.set(event.matches));
    }
    void this.operatorService.isOperator();
    effect(() => {
      this.currentUrl();
      const group = this.activeGroup();
      const area = this.area();
      const page = (group?.items ?? area.direct).find((item) => this.active(item));
      if (page) this.lastPage.update((state) => ({ ...state, [area.id]: page.path }));
    });
    afterRenderEffect(() => {
      this.currentUrl();
      this.activeSectionId();
      if (this.isOpen() || !this.collapsed()) {
        this.host.nativeElement
          .querySelector('.menu [aria-current="page"]')
          ?.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }

  active(item: MenuItem): boolean {
    const url = this.currentUrl();
    if (isVintedWorkspaceRoute(item.path)) return isVintedNavigationActive(item.path, url);
    if (isEbayWorkspaceRoute(item.path)) return isEbayNavigationActive(item.path, url);
    if (isKleinanzeigenWorkspaceRoute(item.path))
      return isKleinanzeigenNavigationActive(item.path, url);
    if (isPlatformAdminRoute(item.path)) return isNavigationChildActive(item, url);
    return isNavigationItemActive(item, url);
  }

  childActive(item: SubNavigationItem) {
    return isNavigationChildActive(item, this.currentUrl());
  }
  iconFor(item: MenuItem) {
    if (item.path.endsWith('/messages')) return LucideMail;
    return NAVIGATION_ICONS[item.icon];
  }
  groupStyle(id: string) {
    return GROUP_STYLES[id] ?? { icon: Settings, tone: 'var(--fb-text-muted)' };
  }

  selectPage() {
    this.searchOpen.set(false);
    if (this.isTablet()) this.tabletCollapsed.set(true);
    this.closed.emit();
  }

  openSearch(event?: KeyboardEvent) {
    if (event) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'k')
        return;
      if (!this.searchOpen() && document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
    }
    this.query.set('');
    this.selected.set(0);
    this.searchOpen.set(true);
  }

  searchKey(event: KeyboardEvent) {
    const hits = this.results();
    if (!hits.length) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const target = hits[this.selected()];
      if (target) {
        this.selectPage();
        void this.router.navigateByUrl(target.path);
      }
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.selected.update(
        (i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length,
      );
      document.getElementById('nav-hit-' + this.selected())?.scrollIntoView?.({ block: 'nearest' });
    }
  }

  async startAppInstallation(event: MouseEvent): Promise<void> {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    await this.pwaService.startInstallation();
  }
}
