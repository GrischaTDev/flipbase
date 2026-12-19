import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { AppNotification } from '../../core/models/webhook.models';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { HeaderComponent } from './header.component';

const notification: AppNotification = {
  id: 'notification-1',
  type: 'system',
  title: 'Hinweis',
  message: 'Text',
  timestamp: '2026-08-24T10:00:00Z',
  read: false,
  link: '/sales',
};

function erstelleKomponente() {
  const toast = new ToastService();
  const webhookService = {
    notifications: signal<AppNotification[]>([]),
    markAsRead: vi.fn(async () => ({
      data: { ...notification, read: true },
      error: null,
      reportedBySyncStatus: false,
    })),
    markAllAsRead: vi.fn(async () => ({ data: [], error: null, reportedBySyncStatus: false })),
    clearNotifications: vi.fn(async () => ({ data: [], error: null, reportedBySyncStatus: false })),
  };
  const component = Object.create(HeaderComponent.prototype) as HeaderComponent;
  const favoriteNotifications = {
    markAsRead: vi.fn(async (_id: string) => undefined),
    markAllAsRead: vi.fn(async () => undefined),
    clearNotifications: vi.fn(async () => undefined),
  };
  const feedbackNotifications = {
    markAsRead: vi.fn(async (_id: string) => undefined),
    markAllAsRead: vi.fn(async () => undefined),
    clearNotifications: vi.fn(async () => undefined),
  };
  const messageNotifications = {
    notifications: signal<AppNotification[]>([]),
    updateSelected: vi.fn(async (_ids: readonly string[], _clear: boolean) => undefined),
    markAsRead: vi.fn(async (_id: string) => undefined),
    markAllAsRead: vi.fn(async () => undefined),
    clearNotifications: vi.fn(async () => undefined),
  };
  const ebayNotifications = {
    markAsRead: vi.fn(async (_id: string) => undefined),
    markAllAsRead: vi.fn(async () => undefined),
    clearNotifications: vi.fn(async () => undefined),
  };
  const communityNotifications = {
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    clearNotifications: vi.fn(),
  };
  Object.assign(component, {
    accountOnly: signal(false),
    teamMessages: signal([]),
    notificationAccount: signal('all'),
    notificationCategory: signal('all'),
    hasNotificationSelection: () => component.notificationCategory() !== 'all',
    personalOnly: () => component.accountOnly(),
    ownAccount: signal('own'),
    workspace: { currentWorkspace: () => ({ id: 'own' }) },
    communityNotifications,
    ebayNotifications,
    webhookService,
    favoriteNotifications,
    feedbackNotifications,
    messageNotifications,
    toast,
    syncStatus: new SyncStatusService(),
    dialog: { zeigeHinweis: vi.fn(async () => undefined) },
    isNotificationDropdownOpen: signal(true),
    isUpdatingNotifications: signal(false),
  });
  return {
    communityNotifications,
    component,
    ebayNotifications,
    toast,
    webhookService,
    favoriteNotifications,
    feedbackNotifications,
    messageNotifications,
  };
}

describe('HeaderComponent – Inbox-Aktionen', () => {
  it('leert im eigenständigen Supportbereich ausschließlich die Community-Glocke', async () => {
    const { component, communityNotifications, webhookService, messageNotifications } =
      erstelleKomponente();
    Object.assign(component, { accountOnly: signal(true) });
    await component.onClearNotifications();
    expect(communityNotifications.clearNotifications).toHaveBeenCalledOnce();
    expect(webhookService.clearNotifications).not.toHaveBeenCalled();
    expect(messageNotifications.clearNotifications).not.toHaveBeenCalled();
  });

  it('beschränkt Gelesen und Leeren bei einer Auswahl auf die gewählte Art', async () => {
    const all = erstelleKomponente();
    const { component, webhookService, messageNotifications } = all;
    component.notificationCategory.set('sales');
    webhookService.notifications.set([
      { ...notification, id: 'sale-1', type: 'sale' },
      { ...notification, id: 'sale-read', type: 'sale', read: true },
      { ...notification, id: 'purchase-1', type: 'purchase' },
    ]);
    messageNotifications.notifications.set([
      { ...notification, id: 'marketplace-message:1', category: 'sales' },
      { ...notification, id: 'marketplace-message:2', category: 'messages' },
    ]);
    await component.onMarkAllNotificationsRead();
    expect(webhookService.markAllAsRead).toHaveBeenCalledWith(['sale-1']);
    expect(messageNotifications.updateSelected).toHaveBeenCalledWith(
      ['marketplace-message:1'],
      false,
    );
    expect(all.ebayNotifications.markAllAsRead).toHaveBeenCalledOnce();
    // Der Rest der Liste bleibt offen und kann weiter bearbeitet werden.
    expect(component.isNotificationDropdownOpen()).toBe(true);

    await component.onClearNotifications();
    expect(webhookService.clearNotifications).toHaveBeenCalledWith(['sale-1', 'sale-read']);
    expect(messageNotifications.updateSelected).toHaveBeenCalledWith(
      ['marketplace-message:1'],
      true,
    );
    expect(messageNotifications.clearNotifications).not.toHaveBeenCalled();
    expect(all.favoriteNotifications.clearNotifications).not.toHaveBeenCalled();
    expect(all.feedbackNotifications.clearNotifications).not.toHaveBeenCalled();
    expect(all.communityNotifications.clearNotifications).not.toHaveBeenCalled();
  });

  it('trennt persönlichen Support von Workspace-Meldungen', async () => {
    const { component, communityNotifications, webhookService } = erstelleKomponente();
    await component.oeffneBenachrichtigung({
      ...notification,
      id: 'community:22',
      link: '/community/tickets?target=6',
    });
    expect(communityNotifications.markAsRead).toHaveBeenCalledWith('community:22');
    expect(webhookService.markAsRead).not.toHaveBeenCalled();
    await component.onMarkAllNotificationsRead();
    await component.onClearNotifications();
    expect(communityNotifications.markAllAsRead).toHaveBeenCalledOnce();
    expect(communityNotifications.clearNotifications).toHaveBeenCalledOnce();
  });
  it('markiert eBay nur im persönlichen eBay-Strom und bezieht ihn in Sammelaktionen ein', async () => {
    const { component, ebayNotifications, webhookService } = erstelleKomponente();
    await component.oeffneBenachrichtigung({ ...notification, id: 'ebay-sale:7' });
    expect(ebayNotifications.markAsRead).toHaveBeenCalledWith('ebay-sale:7');
    expect(webhookService.markAsRead).not.toHaveBeenCalled();
    await component.onMarkAllNotificationsRead();
    await component.onClearNotifications();
    expect(ebayNotifications.markAllAsRead).toHaveBeenCalledOnce();
    expect(ebayNotifications.clearNotifications).toHaveBeenCalledOnce();
  });
  it('markiert neue Nachrichteneingänge nur im Nachrichtenstrom', async () => {
    const {
      component,
      messageNotifications,
      feedbackNotifications,
      favoriteNotifications,
      webhookService,
    } = erstelleKomponente();
    await component.oeffneBenachrichtigung({ ...notification, id: 'marketplace-message:7' });
    expect(messageNotifications.markAsRead).toHaveBeenCalledExactlyOnceWith(
      'marketplace-message:7',
    );
    expect(feedbackNotifications.markAsRead).not.toHaveBeenCalled();
    expect(favoriteNotifications.markAsRead).not.toHaveBeenCalled();
    expect(webhookService.markAsRead).not.toHaveBeenCalled();
  });
  it.each(['onMarkAllNotificationsRead', 'onClearNotifications'] as const)(
    'meldet Nachrichtenfehler bei %s ohne gemeinsamen Erfolg',
    async (action) => {
      const {
        component,
        messageNotifications,
        feedbackNotifications,
        favoriteNotifications,
        webhookService,
        toast,
      } = erstelleKomponente();
      const operation =
        action === 'onMarkAllNotificationsRead' ? 'markAllAsRead' : 'clearNotifications';
      messageNotifications[operation].mockRejectedValue(new Error('Nachrichten nicht erreichbar'));
      await component[action]();
      expect(feedbackNotifications[operation]).toHaveBeenCalledOnce();
      expect(favoriteNotifications[operation]).toHaveBeenCalledOnce();
      expect(webhookService[operation]).toHaveBeenCalledOnce();
      expect(toast.toasts()).toHaveLength(1);
      expect(toast.toasts()[0]).toMatchObject({
        type: 'error',
        description: 'Nachrichten nicht erreichbar',
      });
    },
  );
  it('markiert Bewertungen ausschließlich im Bewertungsstrom', async () => {
    const { component, feedbackNotifications, favoriteNotifications, webhookService } =
      erstelleKomponente();
    await component.oeffneBenachrichtigung({ ...notification, id: 'marketplace-feedback:7' });
    expect(feedbackNotifications.markAsRead).toHaveBeenCalledExactlyOnceWith(
      'marketplace-feedback:7',
    );
    expect(favoriteNotifications.markAsRead).not.toHaveBeenCalled();
    expect(webhookService.markAsRead).not.toHaveBeenCalled();
  });
  it.each(['onMarkAllNotificationsRead', 'onClearNotifications'] as const)(
    'meldet Teilerfolg bei %s nicht als gemeinsamen Erfolg',
    async (action) => {
      const { component, feedbackNotifications, favoriteNotifications, webhookService, toast } =
        erstelleKomponente();
      const operation =
        action === 'onMarkAllNotificationsRead' ? 'markAllAsRead' : 'clearNotifications';
      feedbackNotifications[operation].mockRejectedValue(new Error('Bewertungen nicht erreichbar'));
      await component[action]();
      expect(favoriteNotifications[operation]).toHaveBeenCalledOnce();
      expect(webhookService[operation]).toHaveBeenCalledOnce();
      expect(toast.toasts()).toHaveLength(1);
      expect(toast.toasts()[0]).toMatchObject({
        type: 'error',
        description: 'Bewertungen nicht erreichbar',
      });
    },
  );
  it('markiert Favoritenmeldungen ausschließlich im berechtigten Marktplatzstrom', async () => {
    const { component, favoriteNotifications, webhookService, toast } = erstelleKomponente();
    await component.oeffneBenachrichtigung({ ...notification, id: 'marketplace:favorite-1' });
    expect(favoriteNotifications.markAsRead).toHaveBeenCalledExactlyOnceWith(
      'marketplace:favorite-1',
    );
    expect(webhookService.markAsRead).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
  });

  it.each(['onMarkAllNotificationsRead', 'onClearNotifications'] as const)(
    'bestätigt %s bei fehlgeschlagener Favoritenaktion nicht als erfolgreich',
    async (action) => {
      const { component, favoriteNotifications, toast } = erstelleKomponente();
      const operation =
        action === 'onMarkAllNotificationsRead' ? 'markAllAsRead' : 'clearNotifications';
      favoriteNotifications[operation].mockRejectedValue(new Error('Favoriten nicht erreichbar'));
      await component[action]();
      expect(toast.toasts()).toHaveLength(1);
      expect(toast.toasts()[0]).toMatchObject({
        type: 'error',
        description: 'Favoriten nicht erreichbar',
      });
      expect(component.isUpdatingNotifications()).toBe(false);
      // Bei einem Fehler bleibt das Fenster offen, damit ein neuer Versuch möglich ist.
      expect(component.isNotificationDropdownOpen()).toBe(true);
    },
  );

  it('meldet bereits zentral gemeldete allgemeine Fehler nicht erneut', async () => {
    const { component, webhookService, toast, favoriteNotifications } = erstelleKomponente();
    webhookService.markAllAsRead.mockResolvedValue({
      data: [],
      error: new Error('offline'),
      reportedBySyncStatus: true,
    } as never);
    await component.onMarkAllNotificationsRead();
    expect(favoriteNotifications.markAllAsRead).toHaveBeenCalledOnce();
    expect(toast.toasts()).toEqual([]);
  });

  it('öffnet eine Benachrichtigung ohne Erfolgs-Toast', async () => {
    const { component, toast, favoriteNotifications } = erstelleKomponente();
    await component.oeffneBenachrichtigung(notification);
    expect(favoriteNotifications.markAsRead).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
    expect(component.isNotificationDropdownOpen()).toBe(false);
  });

  it('meldet den Fehler beim automatischen Gelesen-Markieren sichtbar', async () => {
    const { component, toast, webhookService } = erstelleKomponente();
    webhookService.markAsRead.mockResolvedValue({
      data: null,
      error: new Error('offline'),
      reportedBySyncStatus: false,
    } as never);
    await component.oeffneBenachrichtigung(notification);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Benachrichtigung konnte nicht aktualisiert werden.',
      persistent: true,
    });
  });

  it('bestätigt explizites Gelesen-Markieren und Löschen erst nach Erfolg', async () => {
    const { component, toast, favoriteNotifications } = erstelleKomponente();
    await component.onMarkAllNotificationsRead();
    expect(favoriteNotifications.markAllAsRead).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Alle Benachrichtigungen wurden als gelesen markiert.',
    });
    expect(component.isNotificationDropdownOpen()).toBe(false);
    toast.toasts().forEach((meldung) => toast.dismiss(meldung.id));
    await component.onClearNotifications();
    expect(favoriteNotifications.clearNotifications).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Benachrichtigungsverlauf wurde gelöscht.',
    });
    expect(component.isUpdatingNotifications()).toBe(false);
  });
});
