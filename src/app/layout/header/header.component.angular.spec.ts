import { CommunityApiService } from '../../features/community/community-api.service';
import { EbaySaleActivityStore } from '../../features/sales/services/ebay-sale-activity.store';
import '@angular/compiler';
import { AccountCreditUsageService } from '../../features/subscriptions/account-credit-usage.service';
import { signal, type WritableSignal, ɵresolveComponentResources } from '@angular/core';
import { ActionStatusIndicatorComponent } from '../../features/marketplaces/shared/components/action-status-indicator/action-status-indicator.component';
import { ActionStatusThumbnailComponent } from '../../features/marketplaces/shared/components/action-status-thumbnail/action-status-thumbnail.component';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { SegmentedTabsComponent } from '../../shared/components/segmented-tabs/segmented-tabs.component';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { FormFieldComponent } from '../../shared/components/form-field/form-field.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TRANSLATIONS_DE } from '../../core/i18n/translations';
import { TRANSLATIONS_EN } from '../../core/i18n/translations-en';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { AuthService } from '../../core/services/auth.service';
import { ProfileAvatarService } from '../../core/services/profile-avatar.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PwaService } from '../../core/services/pwa.service';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { ThemeService } from '../../core/services/theme.service';
import { WebhookService } from '../../core/services/webhook.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { HeaderComponent } from './header.component';
import type { AppNotification } from '../../core/models/webhook.models';
import { MarketplaceFeedbackNotificationStore } from '../../features/marketplaces/vinted/accounts/services/marketplace-feedback-notification.store';
import { MarketplaceFavoriteNotificationStore } from '../../features/marketplaces/vinted/messages/services/marketplace-favorite-notification.store';
import { MarketplaceMessageNotificationStore } from '../../features/marketplaces/vinted/messages/services/marketplace-message-notification.store';
import { KleinanzeigenActionStore } from '../../features/marketplaces/kleinanzeigen/services/kleinanzeigen-action.store';
import { VintedActionOverviewHeaderStore } from '../../features/marketplaces/vinted/actions/services/vinted-action-overview-header.store';
import { VintedAccountActionStore } from '../../features/marketplaces/vinted/actions/services/vinted-account-action.store';

const generalNotification: AppNotification = {
  id: 'general-1',
  type: 'system',
  title: 'Allgemeiner Hinweis',
  message: 'Allgemeiner Text',
  timestamp: '2026-10-01T10:00:00Z',
  read: false,
  link: '/sales',
};
const favoriteNotification: AppNotification = {
  id: 'marketplace:favorite-1',
  type: 'alert',
  title: 'Neue Favoriten',
  message: 'Nettoanstieg bei einem Inserat',
  timestamp: '2026-10-01T11:00:00Z',
  read: false,
  link: '/marketplaces/vinted/listings',
};

describe('HeaderComponent', () => {
  const unreadDirectCount = signal(0);
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    const resources: Readonly<Record<string, string>> = {
      './vinted-action-overview-menu.component.html':
        'src/app/features/marketplaces/vinted/actions/components/vinted-action-overview-menu/vinted-action-overview-menu.component.html',
      './vinted-action-overview.component.html':
        'src/app/features/marketplaces/vinted/actions/components/vinted-action-overview/vinted-action-overview.component.html',
      './vinted-listing-action-overview.component.html':
        'src/app/features/marketplaces/vinted/actions/components/vinted-listing-action-overview/vinted-listing-action-overview.component.html',
      './vinted-listing-schedule-dialog.component.html':
        'src/app/features/marketplaces/vinted/listings/components/vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component.html',
      './date-picker.component.html':
        'src/app/shared/components/date-picker/date-picker.component.html',
      './date-picker.component.scss':
        'src/app/shared/components/date-picker/date-picker.component.scss',
      './text-field.component.html':
        'src/app/shared/components/text-field/text-field.component.html',
      './custom-select.component.html':
        'src/app/shared/components/custom-select/custom-select.component.html',
      './custom-select.component.scss':
        'src/app/shared/components/custom-select/custom-select.component.scss',
      './form-field.component.html':
        'src/app/shared/components/form-field/form-field.component.html',
      './loading-indicator.component.html':
        'src/app/shared/components/loading-indicator/loading-indicator.component.html',
      './action-status-indicator.component.html':
        'src/app/features/marketplaces/shared/components/action-status-indicator/action-status-indicator.component.html',
      './action-status-thumbnail.component.html':
        'src/app/features/marketplaces/shared/components/action-status-thumbnail/action-status-thumbnail.component.html',
      './product-thumbnail.component.html':
        'src/app/shared/components/product-thumbnail/product-thumbnail.component.html',
      './segmented-tabs.component.html':
        'src/app/shared/components/segmented-tabs/segmented-tabs.component.html',
      './notice-banner.component.html':
        'src/app/shared/components/notice-banner/notice-banner.component.html',
      './modal-shell.component.html':
        'src/app/shared/components/modal-shell/modal-shell.component.html',
      './modal-shell.component.scss':
        'src/app/shared/components/modal-shell/modal-shell.component.scss',
      './button.component.html': 'src/app/shared/components/button/button.component.html',
      './header.component.html': 'src/app/layout/header/header.component.html',
      './team-access.component.html':
        'src/app/features/platform-admin/team/team-access.component.html',
      './badge.component.html': 'src/app/shared/components/badge/badge.component.html',
      './badge.component.scss': 'src/app/shared/components/badge/badge.component.scss',
    };
    await ɵresolveComponentResources((url) => {
      const resourcePath = resources[url];
      if (!resourcePath) throw new Error(`Unbekannte Komponenten-Ressource: ${url}`);
      return readFile(resolve(resourcePath), 'utf8');
    });
  });

  afterEach(() => {
    localStorage.removeItem('flipbase_notification_account:owner');
    TestBed.resetTestingModule();
    restoreBindings?.();
    restoreBindings = undefined;
  });

  async function renderHeader(
    favorites: AppNotification[] = [],
    unreadFavorites = 0,
    generalNotifications = favorites.length ? [generalNotification] : [],
    feedback: AppNotification[] = [],
    unreadFeedback = feedback.length,
    messages: AppNotification[] = [],
    unreadMessages = messages.length,
    withTeam = false,
  ) {
    unreadDirectCount.set(0);
    const restoreOthers = restoreBindings;
    const restoreSelect = await prepareMarketplaceRendering([
      { type: HeaderComponent, path: 'src/app/layout/header/header.component.ts' },
      {
        type: CustomSelectComponent,
        path: 'src/app/shared/components/custom-select/custom-select.component.ts',
      },
      {
        type: FormFieldComponent,
        path: 'src/app/shared/components/form-field/form-field.component.ts',
      },
    ]);
    restoreBindings = () => {
      restoreSelect();
      restoreOthers?.();
    };
    await TestBed.configureTestingModule({
      imports: [HeaderComponent],
      providers: [
        {
          provide: CommunityApiService,
          useValue: {
            teamAccess: signal(false),
            invited: signal(false),
            unreadDirectCount,
            notifications: signal([]),
            unreadCount: signal(0),
            reload: vi.fn(),
            markAllAsRead: vi.fn(),
            clearNotifications: vi.fn(),
          },
        },
        {
          provide: VintedActionOverviewHeaderStore,
          useValue: {
            enabled: signal(false),
            menuState: signal('hidden'),
            context: signal(null),
            count: signal(0),
            hasRunning: signal(false),
            groups: signal([]),
            listings: signal([]),
            actionHistoryCutoff: signal(0),
            loading: signal(false),
            error: signal(null),
            refresh: vi.fn(),
          },
        },
        {
          provide: VintedAccountActionStore,
          useValue: {
            entries: signal([]),
            count: signal(0),
            hasRunning: signal(false),
            hasFailure: signal(false),
            error: signal(null),
            busy: signal(null),
            refresh: vi.fn(),
            cancel: vi.fn(),
            reconcile: vi.fn(),
            dismiss: vi.fn(),
          },
        },
        {
          provide: EbaySaleActivityStore,
          useValue: {
            notifications: signal([]),
            unreadCount: signal(0),
            error: signal(null),
            reload: vi.fn(),
            markAsRead: vi.fn(),
            markAsUnread: vi.fn(),
            markAllAsRead: vi.fn(),
            clearNotifications: vi.fn(),
          },
        },
        provideRouter([]),
        provideTranslateService({ lang: 'de' }),
        {
          provide: ProfileAvatarService,
          useValue: { avatarUrl: signal<string | null>(null) },
        },
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: 'owner' }),
            userName: signal('Daniel'),
            userEmail: signal('daniel@example.com'),
            signOut: vi.fn(),
          },
        },
        {
          provide: WorkspaceService,
          useValue: {
            currentWorkspace: signal({ id: 'workspace-1', name: 'Flipbase' }),
            accounts: signal(
              withTeam
                ? [
                    { workspace_id: 'workspace-1', member_role: 'owner' },
                    { workspace_id: 'workspace-2', member_role: 'member', owner_name: 'Anna' },
                  ]
                : [],
            ),
            selectAccount: vi.fn(),
            listTeamNotifications: vi.fn(async () =>
              withTeam
                ? [
                    {
                      id: 73,
                      workspace_id: 'workspace-2',
                      category: 'listings',
                      title: 'Inserat fehlgeschlagen',
                      marketplace: 'vinted',
                      created_at: '2026-12-11T09:00:00Z',
                      read: false,
                    },
                  ]
                : [],
            ),
            markTeamNotifications: vi.fn(),
            currentRole: signal('owner'),
            listInvitations: vi.fn(async () => []),
          },
        },
        {
          provide: WebhookService,
          useValue: {
            unreadCount: signal(favorites.length ? 1 : 0),
            notifications: signal(generalNotifications),
            markAsRead: vi.fn(),
            markAllAsRead: vi.fn(),
            clearNotifications: vi.fn(),
          },
        },
        {
          provide: MarketplaceFavoriteNotificationStore,
          useValue: {
            notifications: signal(favorites),
            unreadCount: signal(unreadFavorites),
            error: signal<string | null>(null),
            reload: vi.fn(async () => undefined),
            markAsRead: vi.fn(async () => undefined),
            markAllAsRead: vi.fn(async () => undefined),
            clearNotifications: vi.fn(async () => undefined),
          },
        },
        {
          provide: MarketplaceFeedbackNotificationStore,
          useValue: {
            notifications: signal(feedback),
            unreadCount: signal(unreadFeedback),
            reload: vi.fn(async () => undefined),
            markAsRead: vi.fn(async () => undefined),
            markAllAsRead: vi.fn(async () => undefined),
            clearNotifications: vi.fn(async () => undefined),
          },
        },
        {
          provide: MarketplaceMessageNotificationStore,
          useValue: {
            notifications: signal(messages),
            unreadCount: signal(unreadMessages),
            reload: vi.fn(async () => undefined),
            markAsRead: vi.fn(async () => undefined),
            markAllAsRead: vi.fn(async () => undefined),
            clearNotifications: vi.fn(async () => undefined),
          },
        },
        { provide: ConfirmDialogService, useValue: { showNotice: vi.fn() } },
        { provide: ThemeService, useValue: { isDark: signal(false), toggleTheme: vi.fn() } },
        { provide: PwaService, useValue: { isOnline: signal(true) } },
        { provide: AccountCreditUsageService, useValue: { load: vi.fn() } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: SyncStatusService, useValue: { isCentrallyReported: vi.fn(() => false) } },
        {
          provide: PlatformOperatorService,
          useValue: { operator: signal(false), isOperator: vi.fn(async () => false) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(HeaderComponent);
    const translator = TestBed.inject(TranslateService);
    translator.setTranslation('de', TRANSLATIONS_DE);
    translator.setTranslation('en', TRANSLATIONS_EN);
    await firstValueFrom(translator.use('de'));
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('zeigt ein gespeichertes Profilbild und reagiert ohne Neuladen auf Änderungen', async () => {
    const fixture = await renderHeader();
    const avatars = TestBed.inject(ProfileAvatarService);
    const element = fixture.nativeElement as HTMLElement;
    avatars.avatarUrl.set('blob:saved-profile');
    fixture.detectChanges();
    expect(
      element.querySelector<HTMLImageElement>('[aria-controls="header-user-menu"] img')?.src,
    ).toBe('blob:saved-profile');

    avatars.avatarUrl.set(null);
    fixture.detectChanges();
    expect(element.querySelector('[aria-controls="header-user-menu"] img')).toBeNull();
    expect(element.querySelector('[aria-controls="header-user-menu"]')?.textContent).toContain('D');
  });

  it('trennt persönliche Teamhinweise und wechselt für das Inserat ins zugehörige Konto', async () => {
    const fixture = await renderHeader([], 0, [generalNotification], [], 0, [], 0, true);
    const header = fixture.componentInstance;
    await fixture.whenStable();
    header.selectNotificationAccount('workspace-2');
    fixture.detectChanges();
    expect(header.notifications()).toHaveLength(1);
    expect(header.notifications()[0].accountName).toContain('Anna');
    await header.openNotification(header.notifications()[0]);
    const workspace = TestBed.inject(WorkspaceService);
    expect(workspace.markTeamNotifications).toHaveBeenCalledWith([73]);
    expect(workspace.selectAccount).toHaveBeenCalledWith(
      'workspace-2',
      '/marketplaces/vinted/listings',
    );
  });

  it('merkt sich das gewählte Konto über einen Neustart und zählt nur dessen Meldungen', async () => {
    const renderWithTeam = () => renderHeader([], 0, [generalNotification], [], 5, [], 0, true);
    let header = (await renderWithTeam()).componentInstance;
    expect(header.notificationAccount()).toBe('all');
    expect(header.unreadCount()).toBe(6);

    header.selectNotificationAccount('workspace-1');
    TestBed.resetTestingModule();
    const fixture = await renderWithTeam();
    header = fixture.componentInstance;
    header.toggleNotificationDropdown();
    fixture.detectChanges();
    expect(header.notificationAccount()).toBe('workspace-1');
    expect(header.unreadCount()).toBe(5);
    expect(
      fixture.nativeElement.querySelector('[aria-label="Meldungen nach Konto filtern"]')
        ?.textContent,
    ).toContain('Eigenes Konto');

    header.selectNotificationAccount('workspace-2');
    expect(header.unreadCount()).toBe(1);

    const accounts = TestBed.inject(WorkspaceService).accounts as unknown as WritableSignal<
      { workspace_id: string; member_role: string }[]
    >;
    accounts.set([{ workspace_id: 'workspace-1', member_role: 'owner' }]);
    expect(header.notificationAccount()).toBe('all');
  });

  it('trennt die gemerkte Kontoauswahl je Person', async () => {
    localStorage.setItem('flipbase_notification_account:someone-else', 'workspace-2');
    const fixture = await renderHeader([], 0, [], [], 0, [], 0, true);
    expect(fixture.componentInstance.notificationAccount()).toBe('all');
    localStorage.removeItem('flipbase_notification_account:someone-else');
  });

  it('aktualisiert bei einem Favoriten-Push nur das eigene oder ein zugängliches Teamkonto', async () => {
    const controller = {};
    const worker = Object.assign(new EventTarget(), { controller });
    const previousWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
    try {
      const fixture = await renderHeader([], 0, [], [], 0, [], 0, true);
      await fixture.whenStable();
      const listTeam = vi.mocked(TestBed.inject(WorkspaceService).listTeamNotifications);
      listTeam.mockClear();
      const favorites = TestBed.inject(MarketplaceFavoriteNotificationStore);
      const send = (workspaceId: string, source = controller) => {
        const event = new MessageEvent('message', {
          data: { type: 'PWA_FAVORITES_CHANGED', workspaceId },
        });
        Object.defineProperty(event, 'source', { value: source });
        worker.dispatchEvent(event);
      };

      send('workspace-1', {});
      send('anderes-konto');
      await fixture.whenStable();
      expect(favorites.reload).not.toHaveBeenCalled();
      expect(listTeam).not.toHaveBeenCalled();

      send('workspace-1');
      send('workspace-2');
      await fixture.whenStable();
      expect(favorites.reload).toHaveBeenCalledOnce();
      expect(listTeam).toHaveBeenCalledOnce();

      fixture.destroy();
      send('workspace-1');
      expect(favorites.reload).toHaveBeenCalledOnce();
    } finally {
      if (previousWorker) Object.defineProperty(navigator, 'serviceWorker', previousWorker);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });

  it('führt bei Versandproblemen über die Glocke zu allen zu prüfenden Vinted-Sendungen', async () => {
    const fixture = await renderHeader([], 0, [], [], 0, [], 0, true);
    const header = fixture.componentInstance;
    const workspace = TestBed.inject(WorkspaceService);
    const listTeam = vi.mocked(workspace.listTeamNotifications);
    const [known] = await listTeam.mock.results[0].value;
    listTeam.mockResolvedValue([
      { ...known, category: 'shipping', title: 'Absenderadresse fehlt' },
    ]);
    header.teamFeed.reload();
    await fixture.whenStable();
    const entry = header.notifications().find((row) => row.id === 'team:73')!;
    expect(entry.link).toBe('/fulfillment?platform=vinted&filter=issue');
    const photo = 'https://images1.vinted.net/hat.jpg';
    listTeam.mockResolvedValue([
      {
        ...known,
        category: 'messages',
        connection_id: 'account-a',
        conversation_id: 'chat-1',
        item_image_url: photo,
      },
      {
        ...known,
        id: 74,
        category: 'feedback',
        connection_id: 'account-b',
        feedback_id: 'review-1',
        item_image_url: photo,
      },
    ]);
    header.teamFeed.reload();
    await fixture.whenStable();
    expect(header.notifications().find((row) => row.id === 'team:73')).toMatchObject({
      link: '/marketplaces/vinted/messages?connectionId=account-a&conversationId=chat-1',
      thumbnailUrl: photo,
    });
    expect(header.notifications().find((row) => row.id === 'team:74')).toMatchObject({
      link: '/marketplaces/vinted/profile?connectionId=account-b&feedbackId=review-1#reviews',
      thumbnailUrl: photo,
    });
    await header.openNotification(entry);
    expect(workspace.selectAccount).toHaveBeenCalledWith('workspace-2', entry.link);
  });

  it('hält Meldungen und Einladungen sichtbar, während die Zugänge neu bestätigt werden', async () => {
    const fixture = await renderHeader([], 0, [generalNotification], [], 0, [], 0, true);
    const header = fixture.componentInstance;
    const workspace = TestBed.inject(WorkspaceService);
    const listTeam = vi.mocked(workspace.listTeamNotifications);
    const listInvites = vi.mocked(workspace.listInvitations);
    const invite = { id: 5, account_name: 'Anna', inviter_name: 'Anna', role: 'Verkauf' };
    listInvites.mockResolvedValue([invite] as never);
    header.teamInvites.reload();
    await fixture.whenStable();
    const ids = () => header.notifications().map((entry) => entry.id);
    const before = ids();
    expect(before).toContain('team:73');
    expect(header.pendingInvites()).toHaveLength(1);

    const [known] = await listTeam.mock.results[0].value;
    let finishTeam: (rows: never) => void = () => undefined;
    let finishInvites: (rows: never) => void = () => undefined;
    listTeam.mockImplementationOnce(() => new Promise((done) => (finishTeam = done)));
    listInvites.mockImplementationOnce(() => new Promise((done) => (finishInvites = done)));
    const calls = listTeam.mock.calls.length;
    // Die regelmäßige Zugangsprüfung liefert gleiche Rechte in einer neuen Liste.
    const accounts = workspace.accounts as unknown as WritableSignal<object[]>;
    accounts.update((rows) => rows.map((row) => ({ ...row })));
    fixture.detectChanges();
    expect(listTeam).toHaveBeenCalledTimes(calls + 1);
    expect(ids()).toEqual(before);
    expect(header.pendingInvites()).toHaveLength(1);

    finishTeam([{ ...known, id: 74, created_at: '2026-12-11T10:00:00Z' }, known] as never);
    finishInvites([] as never);
    await fixture.whenStable();
    expect(ids()).toContain('team:74');
    expect(header.pendingInvites()).toHaveLength(0);

    // Ein einzelner Ladefehler darf die letzten bestätigten Meldungen nicht leeren.
    listTeam.mockRejectedValueOnce(new Error('offline'));
    accounts.update((rows) => rows.map((row) => ({ ...row })));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(ids()).toContain('team:74');
  });

  it('schließt die Glocke beim Öffnen einer Meldung sofort', async () => {
    const fixture = await renderHeader([], 0, [generalNotification], [], 0, [], 0, true);
    const header = fixture.componentInstance;
    header.isNotificationDropdownOpen.set(true);
    let finish: () => void = () => undefined;
    vi.mocked(TestBed.inject(WorkspaceService).markTeamNotifications).mockImplementationOnce(
      () => new Promise((done) => (finish = done)),
    );
    const entry = header.notifications().find((row) => row.id === 'team:73')!;
    const opening = header.openNotification(entry);
    expect(header.isNotificationDropdownOpen()).toBe(false);
    finish();
    await opening;
  });

  it('färbt nur den Verbrauch an den beiden Kontingentgrenzen ein', async () => {
    const fixture = await renderHeader();
    const load = vi.mocked(TestBed.inject(AccountCreditUsageService).load);
    const element = fixture.nativeElement as HTMLElement;
    const toggle = element.querySelector<HTMLButtonElement>('[aria-controls="header-user-menu"]')!;
    const cases = [
      { used: 499, limit: 1000, total: 'von 1.000', tone: null },
      { used: 500, limit: 1000, total: 'von 1.000', tone: 'text-fb-warning' },
      { used: 899, limit: 1000, total: 'von 1.000', tone: 'text-fb-warning' },
      { used: 900, limit: 1000, total: 'von 1.000', tone: 'text-fb-critical' },
      { used: 1025, limit: null, total: '/ ∞', tone: null },
    ];
    expect(load).not.toHaveBeenCalled();
    for (const { used, limit, total, tone } of cases) {
      load.mockResolvedValueOnce({ used, limit });
      toggle.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const value = element.querySelector<HTMLElement>('[data-credit-used]')!;
      expect(value.textContent?.trim()).toBe(used.toLocaleString('de'));
      expect(value.parentElement?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        used.toLocaleString('de') + ' ' + total,
      );
      expect(value.classList.contains('text-fb-warning')).toBe(tone === 'text-fb-warning');
      expect(value.classList.contains('text-fb-critical')).toBe(tone === 'text-fb-critical');
      expect(element.querySelector('[data-header-action="language"]')).not.toBeNull();
      toggle.click();
      fixture.detectChanges();
    }
    expect(load).toHaveBeenCalledTimes(cases.length);
  });

  it('zeigt Fehler auch bei ausgeschalteter Aktionsübersicht am roten Badge und nur im Menü', async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: ActionStatusIndicatorComponent,
        path: 'src/app/features/marketplaces/shared/components/action-status-indicator/action-status-indicator.component.ts',
      },
      {
        type: ActionStatusThumbnailComponent,
        path: 'src/app/features/marketplaces/shared/components/action-status-thumbnail/action-status-thumbnail.component.ts',
      },
      {
        type: SegmentedTabsComponent,
        path: 'src/app/shared/components/segmented-tabs/segmented-tabs.component.ts',
      },
      {
        type: ModalShellComponent,
        path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
      },
    ]);
    const fixture = await renderHeader();
    const element = fixture.nativeElement as HTMLElement;
    const actions = TestBed.inject(KleinanzeigenActionStore);
    expect(element.querySelector('[data-action-overview-trigger]')).toBeNull();
    const key = actions.begin(
      {
        platform: 'kleinanzeigen',
        workspaceId: 'workspace-1',
        connectionId: '9',
        externalId: '11',
      },
      'Sneaker',
      'Privat',
      'delete',
    );
    actions.finish(key, 'error', 'Die Verbindung zur Erweiterung wurde unterbrochen.');
    fixture.detectChanges();
    const trigger = element.querySelector<HTMLButtonElement>(
      '[data-action-overview-trigger] button',
    )!;
    expect(trigger.title).toContain('Aktion prüfen');
    expect(element.querySelector('[data-action-overview-error]')).not.toBeNull();
    expect(element.querySelector('[data-kleinanzeigen-action]')).toBeNull();
    trigger.click();
    fixture.detectChanges();
    expect(element.querySelector('[data-kleinanzeigen-action]')?.textContent).toContain(
      'Die Verbindung zur Erweiterung wurde unterbrochen.',
    );
    actions.dismiss(key);
    fixture.detectChanges();
    expect(element.querySelector('[data-action-overview-error]')).toBeNull();
  });

  it('bietet bei einer blockierten Preisänderung direkt die Nachprüfung der vorherigen Aktion an', async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: ActionStatusIndicatorComponent,
        path: 'src/app/features/marketplaces/shared/components/action-status-indicator/action-status-indicator.component.ts',
      },
      {
        type: ActionStatusThumbnailComponent,
        path: 'src/app/features/marketplaces/shared/components/action-status-thumbnail/action-status-thumbnail.component.ts',
      },
      {
        type: SegmentedTabsComponent,
        path: 'src/app/shared/components/segmented-tabs/segmented-tabs.component.ts',
      },
      {
        type: ModalShellComponent,
        path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
      },
    ]);
    const fixture = await renderHeader();
    const element = fixture.nativeElement as HTMLElement;
    const accountActions = TestBed.inject(VintedAccountActionStore) as unknown as {
      entries: ReturnType<typeof signal<unknown[]>>;
      count: ReturnType<typeof signal<number>>;
      hasFailure: ReturnType<typeof signal<boolean>>;
      reconcile: ReturnType<typeof vi.fn>;
    };
    const blockerAction = {
      id: '11111111-1111-4111-8111-111111111111',
      workspaceId: 'workspace-1',
      connectionId: '22222222-2222-4222-8222-222222222222',
      requestId: '33333333-3333-4333-8333-333333333333',
      entryId: '44444444-4444-4444-8444-444444444444',
      title: 'Cloudmonster 45',
      imageUrl: null,
      kind: 'price_save',
      state: 'outcome_unknown',
      version: 2,
      waitReason: null,
      errorCode: 'provider_unconfirmed',
      result: null,
      blockedByActionId: null,
      historyPurged: false,
      resultExpired: false,
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:01:00.000Z',
      startedAt: '2026-11-20T10:00:05.000Z',
      finishedAt: '2026-11-20T10:01:00.000Z',
    };
    const waitingAction = {
      ...blockerAction,
      id: '55555555-5555-4555-8555-555555555555',
      requestId: '66666666-6666-4666-8666-666666666666',
      state: 'queued',
      version: 1,
      waitReason: 'dependency_unresolved',
      errorCode: null,
      blockedByActionId: blockerAction.id,
      createdAt: '2026-11-20T10:40:00.000Z',
      updatedAt: '2026-11-20T10:40:00.000Z',
      startedAt: null,
      finishedAt: null,
    };
    accountActions.entries.set([
      { action: waitingAction, accountName: 'Hauptkonto' },
      { action: blockerAction, accountName: 'Hauptkonto' },
    ]);
    accountActions.count.set(1);
    accountActions.hasFailure.set(true);
    fixture.detectChanges();

    element.querySelector<HTMLButtonElement>('[data-action-overview-trigger] button')!.click();
    fixture.detectChanges();

    const waitingCard = element.querySelector(`[data-account-action-id="${waitingAction.id}"]`);
    expect(waitingCard?.textContent).toContain('Vorherige Änderung muss geprüft werden');
    const reconcileButton = [...(waitingCard?.querySelectorAll('button') ?? [])].find((button) =>
      button.textContent?.includes('Vorherige Änderung nachprüfen'),
    );
    expect(reconcileButton).toBeDefined();
    reconcileButton!.click();
    expect(accountActions.reconcile).toHaveBeenCalledWith(blockerAction);
  });
  it('bietet zwei Layoutbreiten mit sofortiger Auswahl und eindeutigem Zustand an', async () => {
    const fixture = await renderHeader();
    const widescreenAvailable = signal(true);
    Object.assign(fixture.componentInstance, { widescreenAvailable });
    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('button[aria-controls="header-user-menu"]')!.click();
    fixture.detectChanges();
    const buttons = [
      ...element.querySelectorAll<HTMLButtonElement>('[data-header-action="layout"] button'),
    ];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Normal', 'Volle Breite']);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    buttons[1].click();
    fixture.detectChanges();
    expect(TestBed.inject(PageLayoutService).width()).toBe('full');
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    const widescreen = element.querySelector<HTMLButtonElement>(
      '[data-header-action="widescreen"] button',
    )!;
    expect([widescreen.textContent?.trim(), widescreen.getAttribute('aria-pressed')]).toEqual([
      'Widescreen-Modus',
      'false',
    ]);
    widescreen.click();
    fixture.detectChanges();
    expect(TestBed.inject(PageLayoutService).widescreen()).toBe(true);
    expect(widescreen.getAttribute('aria-pressed')).toBe('true');
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
    ]);
    widescreenAvailable.set(false);
    fixture.detectChanges();
    expect(element.querySelector('[data-header-action="widescreen"]')).toBeNull();
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(TestBed.inject(PageLayoutService).widescreen()).toBe(true);
    widescreenAvailable.set(true);
    fixture.detectChanges();
    buttons[1].click();
    fixture.detectChanges();
    expect(TestBed.inject(PageLayoutService).widescreen()).toBe(false);
    expect(element.querySelector('#header-user-menu')).not.toBeNull();
  });

  it('zeigt Nachrichteneingänge mit Kontogespräch und markiert nur die Flipbase-Meldung', async () => {
    const incoming: AppNotification = {
      ...generalNotification,
      id: 'marketplace-message:7',
      title: 'Neue Nachricht · Testkonto',
      link: '/marketplaces/vinted/messages?connectionId=account-a&conversationId=conversation-a',
    };
    const fixture = await renderHeader([], 0, [], [], 0, [incoming], 67);
    const element = fixture.nativeElement as HTMLElement;
    const bellArea = element.querySelector('[data-notification-bell]');
    expect(bellArea?.textContent).toContain('67');
    bellArea?.querySelector('button')?.click();
    fixture.detectChanges();
    expect(
      element
        .querySelector<HTMLAnchorElement>('#header-notification-menu section a')
        ?.getAttribute('href'),
    ).toBe(incoming.link);
    const messages = TestBed.inject(MarketplaceMessageNotificationStore);
    await fixture.componentInstance.openNotification(incoming);
    expect(messages.markAsRead).toHaveBeenCalledWith('marketplace-message:7');
    expect(TestBed.inject(WebhookService).markAsRead).not.toHaveBeenCalled();
    expect(messages.reload).toHaveBeenCalledOnce();
    await fixture.componentInstance.onMarkAllNotificationsRead();
    await fixture.componentInstance.onClearNotifications();
    expect(messages.markAllAsRead).toHaveBeenCalledOnce();
    expect(messages.clearNotifications).toHaveBeenCalledOnce();
  });

  it('erhält Kontoparameter in Sammellinks und Suchparameter samt Abschnitt in allgemeinen Links', async () => {
    const fixture = await renderHeader(
      [{ ...favoriteNotification, link: '/marketplaces/vinted/listings?connectionId=account-b' }],
      1,
      [{ ...generalNotification, link: '/sales?status=paid#recent' }],
    );
    const element = fixture.nativeElement as HTMLElement;
    element
      .querySelector<HTMLButtonElement>('button[aria-controls="header-notification-menu"]')!
      .click();
    fixture.detectChanges();
    const links = [
      ...element.querySelectorAll<HTMLAnchorElement>('#header-notification-menu section a'),
    ];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/marketplaces/vinted/listings?connectionId=account-b',
      '/sales?status=paid#recent',
    ]);
  });

  it('zeigt beide Meldungsströme chronologisch und zählt alle ungelesenen Favoriten', async () => {
    const fixture = await renderHeader([favoriteNotification], 70);
    const element = fixture.nativeElement as HTMLElement;
    const bellArea = element.querySelector('[data-notification-bell]')!;
    expect(bellArea.textContent).toContain('71');
    const bell = bellArea.querySelector('button')!;
    bell.click();
    fixture.detectChanges();
    const items = [...element.querySelectorAll('#header-notification-menu section a')];
    expect(items).toHaveLength(2);
    const menu = element.querySelector('#header-notification-menu')!;
    expect(menu.textContent).not.toContain('71 neu');
    expect(
      menu.querySelector('a[href="/marketplaces/vinted/settings#notifications"]')?.textContent,
    ).toContain('Vinted-Filter');
    expect(items[0].textContent).toContain('Neue Favoriten');
    expect(items[1].textContent).toContain('Allgemeiner Hinweis');
    expect(TestBed.inject(MarketplaceFavoriteNotificationStore).reload).toHaveBeenCalledOnce();
    bell.click();
    fixture.detectChanges();
    expect(TestBed.inject(MarketplaceFavoriteNotificationStore).reload).toHaveBeenCalledOnce();
  });

  it('begrenzt die kombinierte Ansicht auf die neuesten 50 Einträge ohne den Zähler abzuschneiden', async () => {
    const favorites = Array.from({ length: 53 }, (_, index) => ({
      ...favoriteNotification,
      id: `marketplace:favorite-${index}`,
      title: `Favoriten ${index}`,
      timestamp: new Date(Date.UTC(2026, 9, 1, 11, index)).toISOString(),
    }));
    const fixture = await renderHeader(favorites, 53);
    const element = fixture.nativeElement as HTMLElement;
    element
      .querySelector<HTMLButtonElement>('button[aria-controls="header-notification-menu"]')!
      .click();
    fixture.detectChanges();
    const items = [...element.querySelectorAll('#header-notification-menu section a')];
    expect(items).toHaveLength(50);
    expect(items[0].textContent).toContain('Favoriten 52');
    expect(element.querySelector('[data-notification-bell]')?.textContent).toContain('54');
  });

  it('filtert nach Art und Ungelesen, bevor die Liste auf 50 Einträge begrenzt wird', async () => {
    const favorites = Array.from({ length: 60 }, (_, index) => ({
      ...favoriteNotification,
      id: `marketplace:${index}`,
      timestamp: new Date(Date.UTC(2026, 9, 2, 11, index)).toISOString(),
    }));
    const sale = { ...generalNotification, type: 'sale' as const };
    const fixture = await renderHeader(favorites, 60, [
      { ...sale, id: 'sale-new', title: 'Neuer Verkauf', timestamp: '2026-10-01T09:00:00Z' },
      {
        ...sale,
        id: 'sale-read',
        title: 'Alter Verkauf',
        read: true,
        timestamp: '2026-09-30T09:00:00Z',
      },
    ]);
    const header = fixture.componentInstance;
    const ids = () => header.notifications().map((entry) => entry.id);
    expect(ids()).toHaveLength(50);
    expect(ids()).not.toContain('sale-new');
    const counts = Object.fromEntries(
      header.notificationCategories().map(({ value, count }) => [value, count]),
    );
    expect(counts).toMatchObject({ all: 61, favorites: 60, sales: 1, feedback: 0 });

    header.notificationCategory.set('sales');
    expect(ids()).toEqual(['sale-new', 'sale-read']);
    expect(header.notificationDays()).toHaveLength(2);
    header.unreadNotificationsOnly.set(true);
    expect(ids()).toEqual(['sale-new']);

    header.notificationCategory.set('feedback');
    header.isNotificationDropdownOpen.set(true);
    fixture.detectChanges();
    const menu = (fixture.nativeElement as HTMLElement).querySelector('#header-notification-menu')!;
    expect(menu.textContent).toContain('Keine Meldungen für diese Auswahl.');
    // Die Einstellungen stehen als Letztes unter der Liste.
    expect(menu.lastElementChild?.querySelector('a')?.getAttribute('href')).toBe(
      '/settings/notifications',
    );
  });

  it('zeigt das Artikelbild mit kleinem Vinted-Logo in einer Favoritenmeldung', async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: ProductThumbnailComponent,
        path: 'src/app/shared/components/product-thumbnail/product-thumbnail.component.ts',
      },
    ]);
    const url = 'https://images.vinted.net/schal.jpg';
    const fixture = await renderHeader([{ ...favoriteNotification, thumbnailUrl: url }], 1);
    const element = fixture.nativeElement as HTMLElement;
    element
      .querySelector<HTMLButtonElement>('button[aria-controls="header-notification-menu"]')!
      .click();
    fixture.detectChanges();
    const row = element.querySelector(
      '#header-notification-menu a[href="/marketplaces/vinted/listings"]',
    );
    expect(row?.querySelector('img')?.getAttribute('src')).toBe(url);
    expect(row?.querySelector('img[alt="Vinted"]')).not.toBeNull();
  });
  it('öffnet eine genaue Favoritenmeldung ohne Chat im Flipbase-Entwurf statt auf vinted.de', async () => {
    const link =
      '/marketplaces/vinted/messages?connectionId=account-a&favoriteId=a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7';
    const fixture = await renderHeader(
      [
        {
          ...favoriteNotification,
          id: 'marketplace:native:a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
          link,
        },
      ],
      1,
    );
    const element = fixture.nativeElement as HTMLElement;
    element
      .querySelector<HTMLButtonElement>('button[aria-controls="header-notification-menu"]')!
      .click();
    fixture.detectChanges();
    const row = element.querySelector<HTMLAnchorElement>(
      '#header-notification-menu a[href^="/marketplaces/vinted/messages"]',
    );
    expect(row?.getAttribute('href')).toBe(link);
    expect(row?.getAttribute('target')).toBeNull();
    expect(element.querySelector('#header-notification-menu a[href*="vinted.de"]')).toBeNull();
  });
  it('entfernt gesperrte Favoriten aus der Glocke und lässt allgemeine Meldungen sichtbar', async () => {
    const fixture = await renderHeader([favoriteNotification], 1);
    const element = fixture.nativeElement as HTMLElement;
    element
      .querySelector<HTMLButtonElement>('button[aria-controls="header-notification-menu"]')!
      .click();
    fixture.detectChanges();
    const store = TestBed.inject(MarketplaceFavoriteNotificationStore);
    const mockedStore = store as unknown as {
      notifications: ReturnType<typeof signal<AppNotification[]>>;
      unreadCount: ReturnType<typeof signal<number>>;
      error: ReturnType<typeof signal<string | null>>;
    };
    mockedStore.notifications.set([]);
    mockedStore.unreadCount.set(0);
    mockedStore.error.set('Favoritenmeldungen konnten nicht geladen werden.');
    fixture.detectChanges();
    expect(element.querySelector('#header-notification-menu')?.textContent).not.toContain(
      'Neue Favoriten',
    );
    expect(element.querySelector('#header-notification-menu')?.textContent).toContain(
      'Allgemeiner Hinweis',
    );
    expect(
      element.querySelector('#header-notification-menu [role="status"]')?.textContent,
    ).toContain('Favoritenmeldungen konnten nicht geladen werden.');
    expect(element.querySelector('[data-notification-bell]')?.textContent?.trim()).toBe('1');
  });

  it('erlaubt eine wachsende Kopfhoehe und gleich grosse Bedienelemente', async () => {
    const fixture = await renderHeader();
    const element = fixture.nativeElement as HTMLElement;
    const header = element.querySelector('header');
    const notificationButton = element.querySelector<HTMLButtonElement>(
      'button[aria-controls="header-notification-menu"]',
    );
    const userButton = element.querySelector<HTMLButtonElement>(
      'button[aria-controls="header-user-menu"]',
    );

    expect(header?.classList).toContain('min-h-14');
    expect(header?.classList).not.toContain('h-14');
    expect(header?.classList).toContain('flex-wrap');
    expect(notificationButton?.classList).toContain('h-9');
    expect(notificationButton?.classList).toContain('w-9');
    expect(userButton?.classList).toContain('size-11');
  });
  it('zeigt neue Bewertungen und zählt alle drei Meldungsströme in der Glocke', async () => {
    const review: AppNotification = {
      ...favoriteNotification,
      id: 'marketplace-feedback:7',
      title: 'Neue Bewertung · Maike Vintage',
      message: 'Bewertung von anna · 5 von 5 Sternen.',
      link: '/marketplaces/vinted/profile?connectionId=account-a#reviews',
    };
    const fixture = await renderHeader(
      [favoriteNotification],
      70,
      [generalNotification],
      [review],
      3,
    );
    fixture.componentInstance.toggleNotificationDropdown();
    fixture.detectChanges();
    expect(fixture.componentInstance.unreadCount()).toBe(74);
    expect(fixture.nativeElement.textContent).toContain('Neue Bewertung · Maike Vintage');
    const link = fixture.nativeElement.querySelector(
      'a[href="/marketplaces/vinted/profile?connectionId=account-a#reviews"]',
    );
    expect(link).not.toBeNull();
  });

  it('zeigt Vinted-Logo vor Vinted-Meldungen und verwendet dezenten Ungelesen-Indikator ohne Brand-Surface', async () => {
    const unreadVinted: AppNotification = {
      id: 'marketplace-message:42',
      type: 'alert',
      title: 'Neuer Preisvorschlag · Maike Vintage',
      message: 'Neuer Preisvorschlag von ebruj.',
      timestamp: '2026-10-09T08:37:00Z',
      read: false,
      link: '/marketplaces/vinted/messages?connectionId=acc-1&conversationId=conv-1',
    };
    const purchaseNotif: AppNotification = {
      id: 'general-purchase',
      type: 'purchase',
      title: 'Neuer Einkauf #B 2026 19',
      message: 'Einkaufskosten: 120,00 €.',
      timestamp: '2026-10-09T07:00:00Z',
      read: true,
      link: '/purchases/123',
    };
    const fixture = await renderHeader([], 0, [purchaseNotif], [], 0, [unreadVinted], 1);
    fixture.componentInstance.toggleNotificationDropdown();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const menu = element.querySelector('#header-notification-menu');
    expect(menu).not.toBeNull();

    const vintedImg = menu?.querySelector<HTMLImageElement>(
      'img[src="/images/platforms/vinted.svg"]',
    );
    expect(vintedImg).not.toBeNull();

    const unreadLink = menu?.querySelector<HTMLAnchorElement>(
      'a[href*="/marketplaces/vinted/messages"]',
    );
    expect(unreadLink).not.toBeNull();
    expect(unreadLink?.classList.contains('bg-fb-brand-surface')).toBe(false);
    expect(unreadLink?.querySelector('[title="Ungelesen"]')).not.toBeNull();
  });

  it('zeigt den Benutzer-Avatar mit Flipbase-Gelb', async () => {
    const fixture = await renderHeader();
    const element = fixture.nativeElement as HTMLElement;
    const userBtn = element.querySelector<HTMLButtonElement>(
      'button[aria-controls="header-user-menu"]',
    );
    expect(userBtn).not.toBeNull();
    expect(userBtn?.textContent).toContain('D');

    const avatar = userBtn?.querySelector('.bg-fb-brand-strong');
    expect(avatar).not.toBeNull();
  });

  it('bietet Design direkt zwischen Glocke und Profil und Sprache im Benutzermenü', async () => {
    const fixture = await renderHeader();
    fixture.componentInstance.toggleUserDropdown();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const userMenu = element.querySelector('#header-user-menu');
    expect(userMenu).not.toBeNull();
    expect(userMenu?.textContent).toContain('Sprache');
    expect(userMenu?.textContent).not.toContain('Design');
    expect(userMenu?.textContent).not.toContain('Erscheinungsbild');

    const themeAction = element.querySelector('[data-header-action="theme"]');
    const themeButton = themeAction?.querySelector('button');
    const bellContainer = element.querySelector('[data-notification-bell]')?.parentElement;
    const profileContainer = element.querySelector(
      '[aria-controls="header-user-menu"]',
    )?.parentElement;
    expect(themeButton?.getAttribute('aria-label')).toBe('Dunkles Design aktivieren');
    expect(bellContainer?.nextElementSibling).toBe(themeAction);
    expect(themeAction?.nextElementSibling).toBe(profileContainer);
    expect(userMenu?.querySelector('[data-header-action="theme"]')).toBeNull();
    themeButton?.click();
    expect(TestBed.inject(ThemeService).toggleTheme).toHaveBeenCalledOnce();
    const languageGroup = userMenu?.querySelector('[data-header-action="language"]');
    expect(languageGroup).not.toBeNull();

    const languageButtons = languageGroup?.querySelectorAll('button');
    expect(languageButtons).toHaveLength(2);
    expect(languageButtons?.[0]?.textContent?.trim()).toBe('DE');
    expect(languageButtons?.[1]?.textContent?.trim()).toBe('EN');
  });

  it('zeigt den Community-Link nur ohne Hauptmenü und zählt ungelesene Privatnachrichten', async () => {
    const plain = await renderHeader();
    const root = plain.nativeElement as HTMLElement;
    expect(root.querySelector('[data-community-link]')).toBeNull();
    expect(root.querySelector('[data-unread-direct]')).toBeNull();
    TestBed.resetTestingModule();

    TestBed.overrideProvider(PlatformOperatorService, {
      useValue: { operator: signal(true), isOperator: vi.fn(async () => true) },
    });
    const fixture = await renderHeader();
    fixture.componentRef.setInput('accountOnly', true);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('a[href="/admin"]')).toBeNull();
    const link = element.querySelector('[data-community-link] a');
    expect(link?.getAttribute('href')).toBe('/support/home');
    unreadDirectCount.set(52);
    fixture.detectChanges();
    expect(element.querySelector('[data-unread-direct]')?.textContent?.trim()).toBe('52');
    expect(link?.getAttribute('aria-label')).toContain('52 ungelesene Privatnachrichten');
    expect(fixture.componentInstance.unreadCount()).toBe(0);
  });
});
