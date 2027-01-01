import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { ModalDialogDirective } from '../../../../../../shared/directives/modal-dialog.directive';
import type { AccountScope } from '../../../../shared/models/marketplace.models';
import { MarketplaceFavoriteNotificationApiService } from '../../../messages/services/marketplace-favorite-notification-api.service';
import { MarketplaceMessageNotificationApiService } from '../../../messages/services/marketplace-message-notification-api.service';
import { MarketplaceSyncScheduleApiService } from '../../services/marketplace-sync-schedule-api.service';
import { VintedListingClockService } from '../../../listings/services/vinted-listing-clock.service';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import { VintedFavoriteSettingsComponent } from '../../../messages/components/vinted-favorite-settings/vinted-favorite-settings.component';
import { VintedMessageSettingsComponent } from '../../../messages/components/vinted-message-settings/vinted-message-settings.component';
import { VintedSyncScheduleComponent } from '../vinted-sync-schedule/vinted-sync-schedule.component';
import { VintedAccountControlsComponent } from './vinted-account-controls.component';

const account = { ...createMarketplaceFixtures().connections[0], executionMode: 'local' as const };
const clock = { now: signal(new Date(2026, 9, 20, 14).getTime()) };
let restore: (() => void) | undefined;
const favoriteApi = {
  readSettings: vi.fn(),
  setSettings: vi.fn(),
};
const scheduleApi = {
  read: vi.fn(),
  availability: vi.fn(),
};

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedAccountControlsComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-account-controls/vinted-account-controls.component.ts',
    },
    {
      type: VintedFavoriteSettingsComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-favorite-settings/vinted-favorite-settings.component.ts',
    },
    {
      type: VintedMessageSettingsComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-message-settings/vinted-message-settings.component.ts',
    },
    {
      type: VintedSyncScheduleComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-sync-schedule/vinted-sync-schedule.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
    {
      type: CustomCheckboxComponent,
      path: 'src/app/shared/components/custom-checkbox/custom-checkbox.component.ts',
    },
    {
      type: CustomSelectComponent,
      path: 'src/app/shared/components/custom-select/custom-select.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
    },
    {
      type: ProductThumbnailComponent,
      path: 'src/app/shared/components/product-thumbnail/product-thumbnail.component.ts',
    },
    { type: ModalDialogDirective, path: 'src/app/shared/directives/modal-dialog.directive.ts' },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());
beforeEach(() => {
  vi.clearAllMocks();
  clock.now.set(new Date(2026, 9, 20, 14).getTime());
  favoriteApi.readSettings.mockImplementation(async (scope: AccountScope) => ({
    ...scope,
    enabled: true,
    version: 1,
  }));
  favoriteApi.setSettings.mockImplementation(async (scope: AccountScope, enabled: boolean) => ({
    ...scope,
    enabled,
    version: 2,
  }));
  scheduleApi.read.mockResolvedValue({
    ...account,
    enabled: false,
    intervalMinutes: 15,
    pausedReason: null,
  });
  scheduleApi.availability.mockResolvedValue({ enabled: true, allowedIntervals: [15] });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: account.workspaceId }) },
      },
      { provide: MarketplaceFavoriteNotificationApiService, useValue: favoriteApi },
      {
        provide: MarketplaceMessageNotificationApiService,
        useValue: {
          readSettings: vi.fn().mockImplementation(async (scope: AccountScope) => ({
            ...scope,
            enabled: true,
            version: 0,
          })),
          setSettings: vi.fn(),
        },
      },
      { provide: MarketplaceSyncScheduleApiService, useValue: scheduleApi },
      { provide: VintedListingClockService, useValue: clock },
    ],
  });
});

async function settle(
  fixture: ReturnType<typeof TestBed.createComponent<VintedAccountControlsComponent>>,
) {
  fixture.detectChanges();
  TestBed.tick();
  for (let index = 0; index < 12; index++) await Promise.resolve();
  fixture.detectChanges();
}
async function render(canManage = true) {
  const fixture = TestBed.createComponent(VintedAccountControlsComponent);
  fixture.componentRef.setInput('account', account);
  fixture.componentRef.setInput('connections', [account]);
  fixture.componentRef.setInput('canManage', canManage);
  await settle(fixture);
  return fixture;
}
function settingsButton(
  fixture: ReturnType<typeof TestBed.createComponent<VintedAccountControlsComponent>>,
): HTMLButtonElement | null {
  return fixture.nativeElement.querySelector('button[aria-label="Vinted-Kontoeinstellungen"]');
}

it('kennzeichnet im Kontofilter nur bestehende Vinted-Sperren', async () => {
  const fixture = await render();
  const banned = { ...account, connectionId: 'banned', displayName: 'Archiv', accountBanned: true };
  fixture.componentRef.setInput('appearance', 'chips');
  fixture.componentRef.setInput('showBanBadges', true);
  fixture.componentRef.setInput('allowAllAccounts', true);
  fixture.componentRef.setInput('allAccountsSelected', true);
  fixture.componentRef.setInput('connections', [
    account,
    banned,
    { ...banned, connectionId: 'old', displayName: 'Alt', status: 'disconnected' },
    { ...account, connectionId: 'review', displayName: 'Prüfung', status: 'blocked' },
  ]);
  expect(fixture.componentInstance.accountOptions()).toMatchObject([
    { label: 'Alle Konten' },
    { value: account.connectionId, listBadge: undefined },
    { value: banned.connectionId, listBadge: { text: 'Gesperrt', tone: 'critical' } },
    { value: 'old', listBadge: undefined },
    { value: 'review', listBadge: undefined },
  ]);
});

describe('Benachrichtigungseinstellungen bei lokalen Vinted-Konten', () => {
  it('ordnet den geprüften lokalen Status vor Auswahl und Aktionen in derselben Kontrollzeile an', async () => {
    const fixture = await render();
    fixture.componentRef.setInput('runtimeStatus', {
      label: 'Erweiterung verbunden',
      tone: 'success',
    });
    await settle(fixture);
    const row = fixture.nativeElement.querySelector('[data-account-controls]') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.querySelector('app-badge')?.textContent).toContain('Erweiterung verbunden');
    expect(row.querySelector('[role="combobox"]')).not.toBeNull();
    expect(row.querySelectorAll('button[aria-label="Vinted-Kontoeinstellungen"]')).toHaveLength(1);
  });
  it('zeigt als Chips nur Kontoauswahl, Aktualisieren und Einstellungen ohne Status-Badge', async () => {
    const fixture = await render();
    fixture.componentRef.setInput('appearance', 'chips');
    fixture.componentRef.setInput('runtimeStatus', {
      label: 'Erweiterung verbunden',
      tone: 'success',
    });
    await settle(fixture);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.classList).toContain('contents');
    expect(host.querySelector('[data-account-controls]')).toBeNull();
    expect(host.querySelector('app-badge')).toBeNull();
    expect(host.querySelector('[data-account-chip] .fb-select-chip')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Kontodaten aktualisieren"]')).not.toBeNull();
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'Vinted-Kontoeinstellungen',
    );
  });
  it('zeigt Cloudpause links in der Kontrollzeile und gibt Abrufgründe separat weiter', async () => {
    scheduleApi.read.mockResolvedValue({
      ...account,
      enabled: false,
      intervalMinutes: 15,
      pausedReason: 'forbidden',
    });
    const fixture = await render();
    fixture.componentRef.setInput('account', { ...account, executionMode: 'cloud' });
    await settle(fixture);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-account-controls] app-badge')?.textContent).toContain(
      'Automatik pausiert',
    );
    expect(element.querySelector('[data-account-controls] app-notice-banner')).toBeNull();
    expect(element.textContent).not.toContain('Der letzte automatische Abruf');
    expect(fixture.componentInstance.scheduleNotice()?.text).toContain(
      'Der letzte automatische Abruf wurde von Vinted abgelehnt',
    );
    fixture.componentRef.setInput('account', account);
    await settle(fixture);
    expect(fixture.componentInstance.scheduleNotice()).toBeNull();
  });
  it('öffnet und speichert die echte Favoriteneinstellung ohne Cloud-Abrufe', async () => {
    const fixture = await render();
    expect(settingsButton(fixture)).not.toBeNull();
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Neue Favoriten');
    expect(fixture.nativeElement.textContent).not.toContain('Automatische Aktualisierung');
    expect(favoriteApi.readSettings).toHaveBeenCalledWith(account);
    const checkbox: HTMLButtonElement =
      fixture.nativeElement.querySelector('button[role="switch"]');
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    checkbox.click();
    await settle(fixture);
    expect(favoriteApi.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: account.connectionId, version: 1 }),
      false,
    );
    expect(scheduleApi.read).not.toHaveBeenCalled();
    expect(scheduleApi.availability).not.toHaveBeenCalled();
    const result = await axe.run(fixture.nativeElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
  it('schließt bei Kontowechsel und öffnet danach die Einstellung des neuen Kontos', async () => {
    const fixture = await render();
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    const nextAccount = { ...account, connectionId: 'account-b' };
    fixture.componentRef.setInput('account', nextAccount);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(favoriteApi.readSettings).toHaveBeenLastCalledWith(nextAccount);
  });
  it('verhindert das Öffnen ohne Verwaltungsrecht und schließt nach Rechteentzug', async () => {
    const fixture = await render(false);
    expect(settingsButton(fixture)?.disabled).toBe(true);
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(favoriteApi.readSettings).not.toHaveBeenCalled();
    fixture.componentRef.setInput('canManage', true);
    await settle(fixture);
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    fixture.componentRef.setInput('canManage', false);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
  });
  it('behält bei Cloud-Konten den vorhandenen Einstellungsdialog', async () => {
    const fixture = await render();
    fixture.componentRef.setInput('account', { ...account, executionMode: 'cloud' });
    await settle(fixture);
    expect(
      fixture.nativeElement.querySelectorAll('button[aria-label="Vinted-Kontoeinstellungen"]'),
    ).toHaveLength(1);
    settingsButton(fixture)?.click();
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Automatische Aktualisierung');
    expect(fixture.nativeElement.textContent).toContain('Neue Favoriten');
    expect(scheduleApi.read).toHaveBeenCalled();
  });
  it('lässt den lokalen Dialog bei einer Datenaktualisierung desselben Kontos offen', async () => {
    const fixture = await render();
    settingsButton(fixture)?.click();
    await settle(fixture);
    fixture.componentRef.setInput('account', { ...account, lastSyncedAt: '2026-10-06T07:00:00Z' });
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
  });
  it('zeigt den erfolgreichen Synchronisationsstatus mit grünem Punkt und Datum und Uhrzeit an', async () => {
    const fixture = await render();
    fixture.componentRef.setInput('account', {
      ...account,
      lastSyncedAt: '2026-10-14T08:47:00Z',
    });
    await settle(fixture);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Zuletzt aktualisiert:');
    expect(element.textContent).toContain('14.10.2026');
    expect(element.textContent).toContain('Uhr');
    const greenDot = element.querySelector('.bg-fb-success-strong');
    expect(greenDot).not.toBeNull();
  });
  it.each([
    ['heute', new Date(2026, 9, 20, 13, 36), '13:36 Uhr', '20.10.2026, 13:36:00'],
    ['gestern', new Date(2026, 9, 19, 13, 36), 'Gestern • 13:36 Uhr', '19.10.2026, 13:36:00'],
    ['vorgestern', new Date(2026, 9, 18, 13, 36), '18.10.2026 • 13:36 Uhr', '18.10.2026, 13:36:00'],
  ])('zeigt für %s den passenden Aktualisierungszeitpunkt', async (_, date, label, title) => {
    const fixture = await render();
    fixture.componentRef.setInput('account', { ...account, lastSyncedAt: date.toISOString() });
    await settle(fixture);
    const time = fixture.nativeElement.querySelector('time') as HTMLTimeElement;
    expect(time.textContent?.replace(/\s+/g, ' ').trim()).toBe(`Zuletzt aktualisiert: ${label}`);
    expect(time.dateTime).toBe(date.toISOString());
    expect(time.title).toBe(title);
  });
  it.each([
    [new Date(2026, 9, 20, 0, 5), new Date(2026, 9, 19, 23, 55)],
    [new Date(2026, 10, 1, 0, 5), new Date(2026, 9, 31, 23, 55)],
    [new Date(2027, 0, 1, 0, 5), new Date(2026, 11, 31, 23, 55)],
    [new Date(2026, 9, 26, 0, 5), new Date(2026, 9, 25, 0, 1)],
  ])('erkennt gestern anhand des lokalen Kalendertags (%s)', async (now, syncedAt) => {
    clock.now.set(now.getTime());
    const fixture = await render();
    fixture.componentRef.setInput('account', { ...account, lastSyncedAt: syncedAt.toISOString() });
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('time')?.textContent).toContain('Gestern');
  });
  it('wechselt bei unverändertem Kontostand von Uhrzeit zu gestern und danach zum Datum', async () => {
    const syncedAt = new Date(2026, 9, 20, 13, 36).toISOString();
    const fixture = await render();
    fixture.componentRef.setInput('account', { ...account, lastSyncedAt: syncedAt });
    await settle(fixture);
    const text = () =>
      fixture.nativeElement.querySelector('time')?.textContent.replace(/\s+/g, ' ').trim();
    expect(text()).toBe('Zuletzt aktualisiert: 13:36 Uhr');
    clock.now.set(new Date(2026, 9, 21, 0, 1).getTime());
    await settle(fixture);
    expect(text()).toBe('Zuletzt aktualisiert: Gestern • 13:36 Uhr');
    clock.now.set(new Date(2026, 9, 22, 0, 1).getTime());
    await settle(fixture);
    expect(text()).toBe('Zuletzt aktualisiert: 20.10.2026 • 13:36 Uhr');
  });
});
