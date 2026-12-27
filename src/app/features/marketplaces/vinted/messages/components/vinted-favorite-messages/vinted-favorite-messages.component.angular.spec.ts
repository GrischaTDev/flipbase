import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { provideRouter } from '@angular/router';
import { ReactiveFormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import axe from 'axe-core';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedFavoriteMessageApiService } from '../../services/vinted-favorite-message-api.service';
import { VintedLocalExtensionBridge } from '../../../accounts/services/vinted-local-extension-bridge';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { FavoriteMessageSettings } from '../../models/vinted-favorite-messages';
import { VintedFavoriteMessagesComponent } from './vinted-favorite-messages.component';
const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
const connection: MarketplaceConnection = {
  ...scope,
  marketplace: 'vinted',
  executionMode: 'local',
  displayName: 'Konto A',
  externalAccountId: '123',
  status: 'connected',
  capabilities: {},
  allowedActions: [],
  lastSyncedAt: null,
};
const account = signal<MarketplaceConnection | null>(connection);
const user = signal<{ id: string } | null>({ id: 'user-a' });
const workspace = signal({ id: scope.workspaceId });
const settings: FavoriteMessageSettings = {
  workspaceId: scope.workspaceId,
  legacy: false,
  legacyEnabledConnectionIds: [],
  enabled: false,
  active: false,
  version: 0,
  config: null,
  lastCheckedAt: null,
  events: [],
};
let api: { read: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
let restore: (() => void) | undefined;
let favoriteTemplate: string;
beforeAll(async () => {
  const shared = [
    { type: BadgeComponent, path: 'badge/badge.component' },
    { type: ButtonComponent, path: 'button/button.component' },
    { type: CardComponent, path: 'card/card.component' },
    { type: CustomCheckboxComponent, path: 'custom-checkbox/custom-checkbox.component' },
    { type: CustomSelectComponent, path: 'custom-select/custom-select.component' },
    { type: NumberInputComponent, path: 'number-input/number-input.component' },
    { type: TextFieldComponent, path: 'text-field/text-field.component' },
  ];
  const componentPath =
    'src/app/features/marketplaces/vinted/messages/components/vinted-favorite-messages/vinted-favorite-messages.component';
  restore = await prepareMarketplaceRendering([
    ...shared.map((component) => ({
      ...component,
      path: `src/app/shared/components/${component.path}.ts`,
    })),
    { type: VintedFavoriteMessagesComponent, path: `${componentPath}.ts` },
  ]);
  favoriteTemplate = await readFile(`${componentPath}.html`, 'utf8');
});
afterAll(() => restore?.());
beforeEach(() => {
  account.set(connection);
  user.set({ id: 'user-a' });
  workspace.set({ id: scope.workspaceId });
  api = {
    read: vi.fn().mockResolvedValue(settings),
    save: vi.fn().mockImplementation(async (_settings, enabled, config) => ({
      ...settings,
      enabled,
      active: enabled,
      config,
      version: 1,
      legacy: false,
    })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { currentUser: user } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          selectedConnection: account,
          connections: signal([connection]),
          canManage: signal(true),
        },
      },
      { provide: VintedFavoriteMessageApiService, useValue: api },
    ],
  }).overrideComponent(VintedFavoriteMessagesComponent, { set: { template: '', imports: [] } });
});

describe('Favorite message form rendering', () => {
  beforeEach(() => {
    TestBed.overrideComponent(VintedFavoriteMessagesComponent, {
      set: {
        template: favoriteTemplate,
        imports: [
          ReactiveFormsModule,
          DatePipe,
          BadgeComponent,
          ButtonComponent,
          CardComponent,
          CustomCheckboxComponent,
          CustomSelectComponent,
          NumberInputComponent,
          TextFieldComponent,
        ],
      },
    });
  });
  it('shows connected accounts as included by default only when automatic replies are enabled', async () => {
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[aria-label="Verbundene Konten"]')).toBeNull();
    fixture.componentInstance.form.controls.enabled.setValue(true);
    fixture.detectChanges();
    const panel = element.querySelector<HTMLElement>('[aria-label="Verbundene Konten"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Konto A');
    expect(panel?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
  });

  it('asks for an extension update only when the installed version cannot send through the connection', async () => {
    const extension = {
      installed: signal(true),
      connectionMessageSendAvailable: signal(false),
      checkInstallation: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: VintedLocalExtensionBridge, useValue: extension }],
    });
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    expect(extension.checkInstallation).toHaveBeenCalledOnce();
    fixture.componentInstance.form.controls.enabled.setValue(true);
    fixture.detectChanges();
    const panel = () => element.querySelector<HTMLElement>('[aria-label="Verbundene Konten"]');
    expect(panel()?.textContent).toContain('Aktualisiere die Flipbase-Erweiterung');
    extension.connectionMessageSendAvailable.set(true);
    fixture.detectChanges();
    expect(panel()?.textContent).not.toContain('Flipbase-Erweiterung');
    extension.installed.set(false);
    extension.connectionMessageSendAvailable.set(false);
    fixture.detectChanges();
    expect(panel()?.textContent).not.toContain('Flipbase-Erweiterung');
  });

  it('submits through the single save button beside the title and keeps normal form submission working', async () => {
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    const form = element.querySelector<HTMLFormElement>('form');
    const saveButtons = element.querySelectorAll<HTMLButtonElement>('button[type="submit"]');
    expect(saveButtons).toHaveLength(1);
    const saveButton = saveButtons[0];
    expect(saveButton.closest('form')).toBeNull();
    expect(saveButton.getAttribute('form')).toBe(form?.id);
    expect(saveButton.disabled).toBe(true);
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(fixture);
    expect(api.save).not.toHaveBeenCalled();
    fixture.componentInstance.form.controls.enabled.setValue(true);
    fixture.detectChanges();
    expect(saveButton.disabled).toBe(false);
    saveButton.click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledOnce();
    expect(saveButton.disabled).toBe(true);
    fixture.componentInstance.form.controls.enabled.setValue(false);
    fixture.componentInstance.form.controls.enabled.setValue(true);
    fixture.detectChanges();
    expect(saveButton.disabled).toBe(true);
    fixture.componentInstance.loading.set(true);
    fixture.detectChanges();
    expect(saveButton.disabled).toBe(true);
    fixture.componentInstance.loading.set(false);
    fixture.componentInstance.busy.set(true);
    fixture.detectChanges();
    expect(saveButton.disabled).toBe(true);
  });
  it('renders live examples through shared controls without activating automation or clamping user input', async () => {
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    const offerCheckbox = [
      ...element.querySelectorAll<HTMLButtonElement>('button[role="switch"]'),
    ].find((button) => button.getAttribute('aria-label') === 'Angebot mitschicken');
    expect(offerCheckbox).toBeDefined();
    offerCheckbox?.click();
    fixture.detectChanges();
    expect(element.textContent?.replace(/\s+/g, ' ')).toMatch(/Bei 40,00\s€\s*Angebot 35,00\s€/);
    fixture.componentInstance.form.controls.offerType.setValue('percentage');
    fixture.detectChanges();
    const offerInput = element.querySelector<HTMLInputElement>('#favorite-offer-value');
    expect(offerInput).not.toBeNull();
    if (!offerInput) throw new Error('Angebotsfeld fehlt');
    offerInput.value = '10';
    offerInput.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(element.textContent?.replace(/\s+/g, ' ')).toMatch(/Angebot 36,00\s€/);
    offerInput.value = '60';
    offerInput.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.form.controls.offerValue.value).toBe(60);
    expect(offerInput.getAttribute('aria-invalid')).toBe('true');
    expect(element.textContent).toContain('1 bis 50 Prozent');
    expect(api.save).not.toHaveBeenCalled();
  });
  it('separates a confirmed message from an uncertain offer and exposes no severe accessibility barriers', async () => {
    api.read.mockResolvedValue({
      ...settings,
      events: [
        {
          id: 'event-1',
          title: 'Testschal',
          accountName: 'Konto A',
          eventAt: '2026-10-06T12:00:00Z',
          state: 'sent',
          text: 'Hallo',
          errorCode: null,
          offerState: 'outcome_unknown',
          offerPriceCents: 3600,
          offerErrorCode: 'request_failed',
        },
      ],
    });
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    fixture.componentInstance.selectTab('history');
    fixture.detectChanges();
    expect(element.textContent).toContain('Gesendet');
    element.querySelector<HTMLTableRowElement>('tbody tr')?.click();
    fixture.detectChanges();
    expect(element.textContent).toContain('Angebotsversand unklar');
    expect(element.textContent).toContain('Der genaue Angebotsgrund ist nicht verfügbar.');
    expect(element.textContent).not.toContain('request_failed');
    expect(element.textContent?.replace(/\s+/g, ' ')).toMatch(/Angebotspreis 36,00\s€/);
    const results = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(
      results.violations.filter(
        (violation) => violation.impact === 'serious' || violation.impact === 'critical',
      ),
    ).toEqual([]);
  });
  it('explains a skipped offer while preserving the confirmed message result', async () => {
    api.read.mockResolvedValue({
      ...settings,
      events: [
        {
          id: 'event-skipped',
          title: 'Testschal',
          accountName: 'Konto A',
          eventAt: '2026-10-06T12:00:00Z',
          state: 'sent',
          text: 'Hallo',
          errorCode: null,
          offerState: 'skipped',
          offerPriceCents: null,
          offerErrorCode: 'missing_transaction',
        },
      ],
    });
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    fixture.componentInstance.selectTab('history');
    fixture.detectChanges();
    expect(element.textContent).toContain('Gesendet');
    element.querySelector<HTMLTableRowElement>('tbody tr')?.click();
    fixture.detectChanges();
    expect(element.textContent).toContain('Angebot ausgelassen');
    expect(element.textContent).toContain(
      'Für dieses Gespräch fehlt die Zuordnung zu einem Vinted-Angebot.',
    );
    expect(element.textContent).not.toContain('missing_transaction');
    expect(
      [...element.querySelectorAll('app-badge')].map((badge) => badge.textContent?.trim()),
    ).not.toContain('Angebot gesendet');
  });
});
afterEach(() => TestBed.resetTestingModule());
async function render() {
  const fixture = TestBed.createComponent(VintedFavoriteMessagesComponent);
  fixture.detectChanges();
  await settle(fixture);
  return fixture;
}
async function settle(
  fixture: ReturnType<typeof TestBed.createComponent<VintedFavoriteMessagesComponent>>,
) {
  TestBed.tick();
  for (let index = 0; index < 12; index++) await Promise.resolve();
  fixture.detectChanges();
}
describe('Favorite message account and activation lifecycle', () => {
  it('can adopt legacy rules for all accounts without modifying the loaded values', async () => {
    api.read.mockResolvedValue({ ...settings, legacy: true, enabled: true });
    const fixture = await render();
    expect(fixture.componentInstance.hasChanges()).toBe(false);
    expect(fixture.componentInstance.canSave()).toBe(true);
    await fixture.componentInstance.save();
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ workspaceId: scope.workspaceId, version: 0 }),
      true,
      expect.any(Object),
    );
  });

  it('keeps old configurations without offers off and saves an optional fixed discount explicitly', async () => {
    const fixture = await render();
    const component = fixture.componentInstance;
    expect(component.form.controls.offerEnabled.value).toBe(false);
    component.form.controls.offerEnabled.setValue(true);
    component.form.controls.offerType.setValue('amount');
    component.form.controls.offerValue.setValue(5);
    expect(component.offerPreviewPriceCents()).toBe(3500);
    expect(api.save).not.toHaveBeenCalled();
    await component.save();
    expect(api.save).toHaveBeenCalledWith(
      settings,
      false,
      expect.objectContaining({ offer: { type: 'amount', value: 5 } }),
    );
  });
  it('calculates percentages and rejects invalid discounts without silently changing them', async () => {
    const fixture = await render();
    const component = fixture.componentInstance;
    component.form.controls.offerEnabled.setValue(true);
    component.form.controls.offerType.setValue('percentage');
    component.form.controls.offerValue.setValue(10);
    expect(component.offerPreviewPriceCents()).toBe(3600);
    for (const invalid of [0, -1, 0.99, 50.01, 5.555, Number.NaN, Number.POSITIVE_INFINITY]) {
      component.form.controls.offerValue.setValue(invalid);
      await component.save();
      expect(api.save).not.toHaveBeenCalled();
      expect(component.error()).toContain('Nachlass');
      expect(component.form.controls.offerValue.value).toBe(invalid);
    }
    component.form.controls.offerType.setValue('amount');
    component.form.controls.offerValue.setValue(25);
    expect(component.offerPreviewPriceCents()).toBeNull();
    expect(component.form.controls.offerValue.value).toBe(25);
  });
  it('keeps workspace rules and changes while the selected Vinted account changes', async () => {
    const fixture = await render();
    fixture.componentInstance.form.controls.offerEnabled.setValue(true);
    fixture.componentInstance.form.controls.offerValue.setValue(12);
    account.set({ ...connection, connectionId: 'account-b' });
    await settle(fixture);
    expect(fixture.componentInstance.form.controls.offerValue.value).toBe(12);
    expect(api.read).toHaveBeenCalledExactlyOnceWith(scope.workspaceId);
    await fixture.componentInstance.save();
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      settings,
      false,
      expect.objectContaining({ offer: { type: 'amount', value: 12 } }),
    );
  });

  it('keeps dirty edits and the original version when the background journal changes', async () => {
    const fixture = await render();
    fixture.componentInstance.form.controls.templates.at(0).setValue('Mein eigener Text');
    fixture.componentInstance.form.markAsDirty();
    api.read.mockResolvedValueOnce({
      ...settings,
      version: 4,
      active: true,
      config: {
        templates: ['Anderer Text'],
        rules: [],
        delayMinutes: 0,
        timezone: 'Europe/Berlin',
      },
    });
    await fixture.componentInstance.reload(true);
    expect(fixture.componentInstance.form.controls.templates.at(0).value).toBe('Mein eigener Text');
    expect(fixture.componentInstance.settings()?.version).toBe(0);
    expect(fixture.componentInstance.settings()?.active).toBe(true);
  });
  it('does not reset edits after a refreshed account record with the same scope', async () => {
    const fixture = await render();
    fixture.componentInstance.form.controls.templates.at(0).setValue('Mein Text');
    account.set({ ...connection, lastSyncedAt: '2026-10-05T18:00:00Z' });
    await settle(fixture);
    expect(fixture.componentInstance.form.controls.templates.at(0).value).toBe('Mein Text');
    expect(api.read).toHaveBeenCalledOnce();
  });
  it('drops a pending save after switching workspaces or logging out', async () => {
    for (const change of ['workspace', 'logout']) {
      const fixture = await render();
      let finish: (saved: FavoriteMessageSettings) => void = () => undefined;
      api.save.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fixture.componentInstance.form.controls.enabled.setValue(true);
      const saving = fixture.componentInstance.save();
      if (change === 'workspace') {
        api.read.mockResolvedValueOnce({ ...settings, workspaceId: 'workspace-b' });
        workspace.set({ id: 'workspace-b' });
      } else user.set(null);
      await settle(fixture);
      finish({ ...settings, enabled: true, active: true, version: 1 });
      await saving;
      expect(fixture.componentInstance.settings()?.enabled).not.toBe(true);
      fixture.destroy();
      workspace.set({ id: scope.workspaceId });
      account.set(connection);
      user.set({ id: 'user-a' });
    }
  });
  it('translates favorite create and reply rejection codes into readable messages', async () => {
    const fixture = await render();
    const component = fixture.componentInstance;
    const baseEvent = {
      id: 'event-1',
      title: 'Testartikel',
      eventAt: '2026-12-15T20:00:00Z',
      accountName: 'Konto A',
      state: 'failed' as const,
      text: 'Hallo!',
      offerState: 'not_requested' as const,
      offerErrorCode: null,
      offerPriceCents: null,
    };
    expect(
      component.messageFailureReason({ ...baseEvent, errorCode: 'favorite_create_rejected' }),
    ).toBe('Vinted hat das Anlegen des Gesprächs abgelehnt.');
    expect(
      component.messageFailureReason({ ...baseEvent, errorCode: 'favorite_reply_rejected' }),
    ).toBe('Vinted hat das Senden der Nachricht abgelehnt.');
    expect(
      component.messageFailureReason({
        ...baseEvent,
        errorCode: 'favorite_preflight_invalid_response',
      }),
    ).toContain('vor dem Versand');
    expect(
      component.messageFailureReason({ ...baseEvent, errorCode: 'invalid_response' }),
    ).toContain('Postfach');
    expect(
      component.messageFailureReason({
        ...baseEvent,
        state: 'outcome_unknown',
        errorCode: 'invalid_response',
      }),
    ).toContain('nicht eindeutig bestätigt');
    expect(component.messageFailureReason({ ...baseEvent, errorCode: 'reply_not_allowed' })).toBe(
      'In diesem Gespräch erlaubt Vinted keine Antwort.',
    );
  });
});
