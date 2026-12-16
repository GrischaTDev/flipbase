import { WorkspaceService } from '../../core/services/workspace.service';
import { UnsavedEntryLockService } from '../../core/services/unsaved-entry-lock.service';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { EbaySaleActivityStore } from '../../features/sales/services/ebay-sale-activity.store';
import { ButtonComponent } from '../../shared/components/button/button.component';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet, NgOptimizedImage } from '@angular/common';
import { Router, RouterLink, type UrlTree } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  LucideDynamicIcon,
  LucideGlobe as Globe,
  LucideLogOut as LogOut,
  LucideUser as UserIcon,
  LucideMenu as Menu,
  LucideMessagesSquare,
  LucideSun as Sun,
  LucideMoon as Moon,
  LucideBell as Bell,
  LucideCheckCheck as CheckCheck,
  LucideTrash2 as Trash2,
  LucideSparkles as Sparkles,
  LucideWifiOff as WifiOff,
  LucideSettings as Settings,
  LucidePackage as Package,
  LucideTrendingUp as TrendingUp,
  LucideShieldCheck as ShieldCheck,
  LucidePin,
} from '@lucide/angular';
import { resolveNotificationVisual, formatNotificationTime } from './header-notification-visuals';
import { AuthService } from '../../core/services/auth.service';
import { ProfileAvatarService } from '../../core/services/profile-avatar.service';
import { CommunityApiService } from '../../features/community/community-api.service';
import { TeamAccessComponent } from '../../features/platform-admin/team/team-access.component';
import { WebhookService } from '../../core/services/webhook.service';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { AppNotification } from '../../core/models/webhook.models';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { ThemeService } from '../../core/services/theme.service';
import { PwaService } from '../../core/services/pwa.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { AccountCreditUsageService } from '../../features/subscriptions/account-credit-usage.service';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { MarketplaceFeedbackNotificationStore } from '../../features/marketplaces/services/marketplace-feedback-notification.store';
import { MarketplaceFavoriteNotificationStore } from '../../features/marketplaces/services/marketplace-favorite-notification.store';
import { MarketplaceMessageNotificationStore } from '../../features/marketplaces/services/marketplace-message-notification.store';
import { VintedActionOverviewMenuComponent } from '../../features/marketplaces/components/vinted-action-overview-menu/vinted-action-overview-menu.component';

import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../shared/components/segmented-choice/segmented-choice.component';
export function visibleHeaderRole(isPlatformOperator: boolean): 'admin' | null {
  return isPlatformOperator ? 'admin' : null;
}

@Component({
  selector: 'app-header',
  imports: [
    CustomSelectComponent,
    SegmentedChoiceComponent,
    ButtonComponent,
    NgOptimizedImage,
    RouterLink,
    TranslatePipe,
    LucideDynamicIcon,
    NgTemplateOutlet,
    BadgeComponent,
    ProductThumbnailComponent,
    VintedActionOverviewMenuComponent,
    TeamAccessComponent,
  ],
  templateUrl: './header.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
    '[style.z-index]': 'isActionPanelOpen() || invitationOpen() ? 50 : null',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'closeAllDropdowns()',
  },
})
export class HeaderComponent {
  readonly isSidebarOpen = input<boolean>(false);
  readonly widescreenAvailable = input(true);
  readonly accountOnly = input(false);
  readonly auth = inject(AuthService);
  readonly profileAvatar = inject(ProfileAvatarService);
  readonly webhookService = inject(WebhookService);
  readonly communityNotifications = inject(CommunityApiService);
  readonly favoriteNotifications = inject(MarketplaceFavoriteNotificationStore);
  readonly feedbackNotifications = inject(MarketplaceFeedbackNotificationStore);
  readonly ebayNotifications = inject(EbaySaleActivityStore);
  readonly messageNotifications = inject(MarketplaceMessageNotificationStore);
  private readonly dialog = inject(ConfirmDialogService);
  readonly pageLayout = inject(PageLayoutService);
  readonly themeService = inject(ThemeService);
  readonly pwaService = inject(PwaService);
  private readonly translate = inject(TranslateService);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly operatorService = inject(PlatformOperatorService);
  private readonly accountCreditUsage = inject(AccountCreditUsageService);
  private readonly router = inject(Router);

  readonly toggleSidebar = output<void>();

  readonly isUserDropdownOpen = signal<boolean>(false);
  readonly isNotificationDropdownOpen = signal<boolean>(false);
  readonly workspace = inject(WorkspaceService);
  readonly entryLock = inject(UnsavedEntryLockService);
  readonly accounts = computed(() =>
    this.workspace.accounts().map((row) => {
      const role =
        row.role_name ||
        (row.member_role === 'admin'
          ? 'Administrator'
          : row.member_role === 'accountant'
            ? 'Steuerberater'
            : 'Mitarbeiter');
      const name = row.owner_name || row.workspace_name || 'Teamkonto';
      const suffix =
        this.workspace.accounts().filter((r) => r.owner_name === name).length > 1
          ? ' · ' + (row.workspace_name || row.workspace_id.slice(0, 6))
          : '';
      return {
        value: row.workspace_id,
        label: row.member_role === 'owner' ? 'Eigenes Konto' : name + suffix + ' · ' + role,
      };
    }),
  );
  readonly activeName = computed(
    () => this.accounts().find((row) => row.value === this.workspace.currentWorkspace()?.id)?.label,
  );
  readonly teamInvites = resource({
    params: () =>
      this.auth.currentUser()?.id && {
        accounts: this.workspace.accounts(),
        actor: this.auth.currentUser()?.id,
      },
    loader: () => this.workspace.listInvitations(),
    defaultValue: [],
  });
  readonly pendingInvites = computed(() =>
    this.teamInvites.hasValue() ? this.teamInvites.value() : [],
  );
  readonly responding = signal(false);
  async decideInvitation(id: number, accept: boolean): Promise<void> {
    if (this.responding()) return;
    this.responding.set(true);
    try {
      await this.workspace.respondInvitation(id, accept);
      this.toast.success(accept ? 'Einladung angenommen.' : 'Einladung abgelehnt.');
    } catch {
      this.toast.error('Die Einladung konnte nicht bestätigt werden.');
    } finally {
      this.teamInvites.reload();
      this.responding.set(false);
    }
  }
  async changeAccount(id: string | null): Promise<void> {
    if (!id || id === this.workspace.currentWorkspace()?.id || this.entryLock.locked()) return;
    try {
      await this.workspace.selectAccount(id);
    } catch {
      this.toast.error('Das Konto konnte nicht gewechselt werden.');
    }
  }
  readonly invitationOpen = signal(false);
  readonly hasVintedAccess = computed(
    () =>
      this.workspace.currentRole() !== 'accountant' &&
      (this.workspace.currentRole() !== 'member' ||
        this.workspace.permissions().includes('vinted')),
  );
  readonly creditUsage = resource({
    params: () =>
      this.isUserDropdownOpen() && this.hasVintedAccess() && this.auth.currentUser()
        ? this.workspace.currentWorkspace()?.id
        : undefined,
    loader: ({ abortSignal, params }) => this.accountCreditUsage.load(abortSignal, params),
  });
  readonly creditWarning = computed(() => {
    if (!this.creditUsage.hasValue()) return null;
    const { used, limit } = this.creditUsage.value();
    if (!limit) return null;
    const share = used / limit;
    if (share >= 0.9) return 'critical';
    return share >= 0.5 ? 'warning' : null;
  });
  readonly isUpdatingNotifications = signal(false);
  readonly notificationAccount = signal('all');
  readonly notificationAccounts = computed(() => [
    { value: 'all', label: 'Alle Konten' },
    ...this.accounts(),
  ]);
  readonly teamFeed = resource({
    params: () =>
      this.auth.currentUser()?.id && this.accounts().length ? this.workspace.accounts() : undefined,
    loader: () => this.workspace.listTeamNotifications(),
    defaultValue: [],
  });
  readonly personalOnly = computed(
    () =>
      this.accountOnly() || ['member', 'accountant'].includes(this.workspace.currentRole() ?? ''),
  );
  readonly teamMessages = computed<AppNotification[]>(() => {
    if (this.accountOnly() || !this.teamFeed.hasValue()) return [];
    const result: AppNotification[] = [];
    for (const entry of this.teamFeed.value()) {
      const account = this.accounts().find((row) => row.value === entry.workspace_id);
      if (!account) continue;
      if (
        entry.workspace_id === this.workspace.currentWorkspace()?.id &&
        !this.personalOnly() &&
        !['listings', 'sales'].includes(entry.category)
      )
        continue;
      if (
        entry.workspace_id === this.workspace.currentWorkspace()?.id &&
        !this.personalOnly() &&
        entry.marketplace === 'ebay'
      )
        continue;
      const page =
        entry.marketplace === 'ebay'
          ? 'orders'
          : entry.marketplace === 'kleinanzeigen'
            ? 'listings'
            : entry.category === 'messages'
              ? 'messages'
              : entry.category === 'sales'
                ? 'sales'
                : entry.category === 'listings'
                  ? 'listings'
                  : 'activity';
      result.push({
        id: 'team:' + entry.id,
        accountId: entry.workspace_id,
        accountName: account.label,
        teamEventId: entry.id,
        type: entry.category === 'sales' ? 'sale' : 'alert',
        title: entry.title,
        message:
          entry.marketplace === 'ebay'
            ? 'eBay'
            : entry.marketplace === 'kleinanzeigen'
              ? 'Kleinanzeigen'
              : 'Vinted',
        link: '/marketplaces/' + entry.marketplace + '/' + page,
        timestamp: entry.created_at,
        read: entry.read,
      });
    }
    return result;
  });
  private readonly currentNotifications = computed(() =>
    this.personalOnly()
      ? this.communityNotifications.notifications()
      : [
          ...this.communityNotifications.notifications(),
          ...this.webhookService.notifications(),
          ...this.favoriteNotifications.notifications(),
          ...this.feedbackNotifications.notifications(),
          ...this.messageNotifications.notifications(),
          ...this.ebayNotifications.notifications(),
        ]
          .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))
          .slice(0, 50),
  );
  private readonly ownAccount = computed(
    () => this.workspace.accounts().find((row) => row.member_role === 'owner')?.workspace_id,
  );
  private matchesAccount(id: string | undefined): boolean {
    return this.notificationAccount() === 'all' || this.notificationAccount() === id;
  }
  readonly notifications = computed<AppNotification[]>(() => {
    const active = this.workspace.currentWorkspace()?.id;
    const current = this.currentNotifications().map((entry): AppNotification => {
      const accountId = entry.id.startsWith('community:') ? (this.ownAccount() ?? active) : active;
      return {
        ...entry,
        accountId,
        accountName: this.accounts().find((row) => row.value === accountId)?.label,
      };
    });
    return [...current, ...this.teamMessages()]
      .filter((entry) => this.matchesAccount(entry.accountId))
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      .slice(0, 50);
  });
  readonly notificationLinks = computed(() => {
    const links = new Map<string, UrlTree>();
    for (const { id, link } of this.notifications()) {
      if (!link) continue;
      const destination = this.accountOnly()
        ? link
            .replace(/^\/community\//, '/support/')
            .replace(/^\/admin\/community\//, '/team/community/')
        : link;
      links.set(id, this.router.parseUrl(destination));
    }
    return links;
  });
  readonly unreadCount = computed(
    () =>
      this.pendingInvites().length +
      this.teamMessages().filter((n) => !n.read).length +
      this.communityNotifications.unreadCount() +
      (this.personalOnly()
        ? 0
        : this.webhookService.unreadCount() +
          this.favoriteNotifications.unreadCount() +
          this.feedbackNotifications.unreadCount() +
          this.messageNotifications.unreadCount() +
          this.ebayNotifications.unreadCount()),
  );

  readonly notificationContainer = viewChild<ElementRef<HTMLElement>>('notificationContainer');
  readonly userContainer = viewChild<ElementRef<HTMLElement>>('userContainer');
  private readonly actionOverviewMenu = viewChild(VintedActionOverviewMenuComponent);
  /** Die Aktionsleiste liegt im Kopfbereich und muss über dem Seiteninhalt erscheinen. */
  readonly isActionPanelOpen = computed(() => !!this.actionOverviewMenu()?.opened());

  readonly headerAdminRole = computed(() =>
    visibleHeaderRole(this.workspace.currentRole() !== 'member' && this.operatorService.operator()),
  );
  readonly communityLabel = computed(() => {
    const count = this.communityNotifications.unreadDirectCount();
    if (!count) return 'Community & Support';
    return (
      'Community & Support, ' +
      (count === 1 ? '1 ungelesene Privatnachricht' : count + ' ungelesene Privatnachrichten')
    );
  });

  // Icons
  readonly GlobeIcon = Globe;
  readonly LogOutIcon = LogOut;
  readonly UserIcon = UserIcon;
  readonly MenuIcon = Menu;
  readonly communityIcon = LucideMessagesSquare;
  readonly SunIcon = Sun;
  readonly MoonIcon = Moon;
  readonly settingsIcon = Settings;
  readonly BellIcon = Bell;
  readonly CheckCheckIcon = CheckCheck;
  readonly TrashIcon = Trash2;
  readonly SparklesIcon = Sparkles;
  readonly WifiOffIcon = WifiOff;
  readonly PackageIcon = Package;
  readonly TrendingUpIcon = TrendingUp;
  readonly ShieldCheckIcon = ShieldCheck;
  readonly pinIcon = LucidePin;
  readonly resolveNotificationVisual = resolveNotificationVisual;
  readonly formatNotificationTime = formatNotificationTime;

  readonly languageOptions: readonly SegmentedChoiceOption<string>[] = [
    { value: 'de', label: 'DE' },
    { value: 'en', label: 'EN' },
  ];
  currentLanguage = signal<string>('de');
  readonly creditNumberFormat = computed(() => new Intl.NumberFormat(this.currentLanguage()));

  constructor() {
    // Der Header verwendet dieselbe Datenbankprüfung wie der Admin-Wächter.
    // Kontorollen allein verleihen keinen Zugriff auf /admin und zeigen
    // deshalb auch keinen Plattform-Admin-Badge.
    void this.operatorService.isOperator();
  }

  toggleUserDropdown(): void {
    this.isUserDropdownOpen.update((v) => !v);
    this.isNotificationDropdownOpen.set(false);
  }

  toggleNotificationDropdown(): void {
    this.isNotificationDropdownOpen.update((v) => !v);
    if (this.isNotificationDropdownOpen()) {
      this.teamInvites.reload();
      this.teamFeed.reload();
      void this.communityNotifications.reload();
      if (!this.personalOnly()) {
        void this.favoriteNotifications.reload();
        void this.feedbackNotifications.reload();
        void this.messageNotifications.reload();
        void this.ebayNotifications.reload();
      }
    }
    this.isUserDropdownOpen.set(false);
  }

  openInvitation(): void {
    this.isNotificationDropdownOpen.set(false);
    this.notificationContainer()?.nativeElement.querySelector('button')?.focus();
    this.invitationOpen.set(true);
  }

  switchLanguage(lang: string): void {
    this.currentLanguage.set(lang);
    this.translate.use(lang);
  }

  async onSignOut(): Promise<void> {
    await this.auth.signOut();
  }

  /**
   * Oeffnet eine Meldung.
   *
   * Mit Ziel uebernimmt routerLink im Template die Navigation. Ohne Ziel -
   * typischerweise eine Ankuendigung des Betreibers - erscheint ihr Text in
   * einem Dialog, statt dass ein Klick ins Leere geht.
   *
   * Das Markieren laeuft ueber den Dienst, damit der Zaehler an der Glocke
   * mitzieht und der Zustand das naechste Laden ueberlebt.
   */
  async oeffneBenachrichtigung(notif: AppNotification): Promise<void> {
    this.isUpdatingNotifications.set(true);
    try {
      if (notif.teamEventId && notif.accountId && notif.link) {
        if (this.entryLock.locked()) return;
        await this.workspace.markTeamNotifications([notif.teamEventId]);
        this.teamFeed.reload();
        if (notif.accountId !== this.workspace.currentWorkspace()?.id)
          await this.workspace.selectAccount(notif.accountId, notif.link);
        else await this.router.navigateByUrl(notif.link);
        return;
      }
      if (notif.id.startsWith('community:')) {
        await this.communityNotifications.markAsRead(notif.id);
      } else if (notif.id.startsWith('ebay-sale:')) {
        await this.ebayNotifications.markAsRead(notif.id);
      } else if (notif.id.startsWith('marketplace-message:')) {
        await this.messageNotifications.markAsRead(notif.id);
      } else if (notif.id.startsWith('marketplace-feedback:')) {
        await this.feedbackNotifications.markAsRead(notif.id);
      } else if (notif.id.startsWith('marketplace:')) {
        await this.favoriteNotifications.markAsRead(notif.id);
      } else {
        const result = await this.webhookService.markAsRead(notif.id);
        if (result.error && !result.reportedBySyncStatus) {
          this.toast.error(
            'Benachrichtigung konnte nicht aktualisiert werden.',
            result.error.message,
          );
        }
      }
    } catch (ursache: unknown) {
      const error = ursache instanceof Error ? ursache : new Error('Unbekannter Fehler');
      if (!this.syncStatus.istZentralGemeldet(error)) {
        this.toast.error('Benachrichtigung konnte nicht aktualisiert werden.', error.message);
      }
    } finally {
      this.isUpdatingNotifications.set(false);
      this.isNotificationDropdownOpen.set(false);
    }

    if (!notif.link) {
      await this.dialog.zeigeHinweis(notif.title, notif.details || notif.message);
    }
  }

  async onMarkAllNotificationsRead(): Promise<void> {
    this.isUpdatingNotifications.set(true);
    try {
      const result = await this.updateNotificationStreams('markAllAsRead');
      if (result.error) {
        if (!result.reportedBySyncStatus) {
          this.toast.error(
            'Benachrichtigungen konnten nicht aktualisiert werden.',
            result.error.message,
          );
        }
        return;
      }
      this.toast.success('Alle Benachrichtigungen wurden als gelesen markiert.');
      // Nach dem erfolgreichen Markieren gibt es im Fenster nichts mehr zu tun.
      this.isNotificationDropdownOpen.set(false);
    } catch (ursache: unknown) {
      const error = ursache instanceof Error ? ursache : new Error('Unbekannter Fehler');
      if (!this.syncStatus.istZentralGemeldet(error)) {
        this.toast.error('Benachrichtigungen konnten nicht aktualisiert werden.', error.message);
      }
    } finally {
      this.isUpdatingNotifications.set(false);
    }
  }

  async onClearNotifications(): Promise<void> {
    this.isUpdatingNotifications.set(true);
    try {
      const result = await this.updateNotificationStreams('clearNotifications');
      if (result.error) {
        if (!result.reportedBySyncStatus) {
          this.toast.error(
            'Benachrichtigungsverlauf konnte nicht gelöscht werden.',
            result.error.message,
          );
        }
        return;
      }
      this.toast.success('Benachrichtigungsverlauf wurde gelöscht.');
    } catch (ursache: unknown) {
      const error = ursache instanceof Error ? ursache : new Error('Unbekannter Fehler');
      if (!this.syncStatus.istZentralGemeldet(error)) {
        this.toast.error('Benachrichtigungsverlauf konnte nicht gelöscht werden.', error.message);
      }
    } finally {
      this.isUpdatingNotifications.set(false);
    }
  }

  private async updateNotificationStreams(operation: 'markAllAsRead' | 'clearNotifications') {
    const teamIds = this.teamMessages()
      .filter((n) => this.matchesAccount(n.accountId))
      .map((n) => n.teamEventId!);
    if (teamIds.length) {
      await this.workspace.markTeamNotifications(teamIds, operation === 'clearNotifications');
      this.teamFeed.reload();
    }
    const personal = this.matchesAccount(
      this.ownAccount() ?? this.workspace.currentWorkspace()?.id,
    );
    if (this.personalOnly() || !this.matchesAccount(this.workspace.currentWorkspace()?.id)) {
      if (personal) await this.communityNotifications[operation]();
      return { error: null };
    }
    // Alle Speicherungen abschließen; ein Teilerfolg ist keine gemeinsame Bestätigung.
    const [general, favorites, feedback, messages, ebay, community] = await Promise.allSettled([
      this.webhookService[operation](),
      this.favoriteNotifications[operation](),
      this.feedbackNotifications[operation](),
      this.messageNotifications[operation](),
      this.ebayNotifications[operation](),
      personal ? this.communityNotifications[operation]() : Promise.resolve(),
    ]);
    if (community.status === 'rejected') throw community.reason;
    if (ebay.status === 'rejected') throw ebay.reason;
    if (messages.status === 'rejected') throw messages.reason;
    if (feedback.status === 'rejected') throw feedback.reason;
    if (favorites.status === 'rejected') throw favorites.reason;
    if (general.status === 'rejected') throw general.reason;
    return general.value;
  }

  async markEbayUnread(id: string): Promise<void> {
    this.isUpdatingNotifications.set(true);
    try {
      await this.ebayNotifications.markAsUnread(id);
    } catch (error) {
      this.toast.error(
        'Benachrichtigung konnte nicht aktualisiert werden.',
        error instanceof Error ? error.message : 'Versuche es erneut.',
      );
    } finally {
      this.isUpdatingNotifications.set(false);
    }
  }
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as Node | null;
    if (!target) return;

    const notifEl = this.notificationContainer()?.nativeElement;
    if (this.isNotificationDropdownOpen() && notifEl && !notifEl.contains(target)) {
      this.isNotificationDropdownOpen.set(false);
    }

    const userEl = this.userContainer()?.nativeElement;
    if (this.isUserDropdownOpen() && userEl && !userEl.contains(target)) {
      this.isUserDropdownOpen.set(false);
    }
  }

  closeAllDropdowns(): void {
    this.isNotificationDropdownOpen.set(false);
    this.isUserDropdownOpen.set(false);
  }
}
