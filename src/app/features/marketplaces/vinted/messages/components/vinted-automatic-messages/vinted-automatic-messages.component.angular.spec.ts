import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../../core/services/auth.service';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import {
  createDefaultAutomaticMessagesConfig,
  type AutomaticMessageSettings,
} from '../../models/vinted-automatic-messages';
import { VintedAutomaticMessagesApiService } from '../../services/vinted-automatic-messages-api.service';
import { VintedAutomaticMessagesComponent } from './vinted-automatic-messages.component';

async function settle(): Promise<void> {
  TestBed.tick();
  await Promise.resolve();
  await Promise.resolve();
  TestBed.tick();
}

describe('VintedAutomaticMessagesComponent', () => {
  const connectionA = {
    connectionId: '11111111-1111-4111-8111-111111111111',
    workspaceId: 'ws-1',
    displayName: 'Konto Alpha',
    status: 'connected',
    accountBanned: false,
    executionMode: 'cloud',
  } as unknown as MarketplaceConnection;

  const baseSettings: AutomaticMessageSettings = {
    workspaceId: 'ws-1',
    enabled: false,
    active: false,
    version: 0,
    config: createDefaultAutomaticMessagesConfig(),
    events: [
      {
        id: 'evt-1',
        triggerEvent: 'sold',
        accountName: 'Konto Alpha',
        itemTitle: 'Pullover',
        text: 'Danke für deinen Kauf!',
        state: 'sent',
        errorCode: null,
        createdAt: '2026-12-29T12:00:00Z',
        dueAt: '2026-12-29T12:00:00Z',
      },
      {
        id: 'evt-2',
        triggerEvent: 'shipment_sent',
        accountName: 'Konto Alpha',
        itemTitle: 'Jacke',
        text: null,
        state: 'cancelled',
        errorCode: 'manual_takeover',
        createdAt: '2026-12-29T12:10:00Z',
        dueAt: null,
      },
    ],
  };

  let api: {
    read: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
  };
  let canManage: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    canManage = signal(true);
    api = {
      read: vi.fn(async () => baseSettings),
      save: vi.fn(async (settings, enabled, config) => ({
        ...settings,
        enabled,
        active: enabled,
        version: settings.version + 1,
        config,
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'ws-1', archived_at: null }) },
        },
        {
          provide: MarketplaceAccountStore,
          useValue: {
            connections: signal([connectionA]),
            canManage,
          },
        },
        { provide: VintedAutomaticMessagesApiService, useValue: api },
        {
          provide: ToastService,
          useValue: { error: vi.fn(() => 1), dismiss: vi.fn() },
        },
      ],
    });
    TestBed.overrideComponent(VintedAutomaticMessagesComponent, {
      set: { template: '', templateUrl: undefined, imports: [] },
    });
  });

  afterEach(() => TestBed.resetTestingModule());

  it('lädt Einstellungen, speichert Auslöser, Zeitregeln, Konten-Ausschluss und Abwesenheit mit Platzhaltern', async () => {
    const fixture = TestBed.createComponent(VintedAutomaticMessagesComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();
    await settle();

    expect(api.read).toHaveBeenCalledExactlyOnceWith('ws-1');
    expect(component.hasChanges()).toBe(false);

    // Master aktivieren + Artikel verkauft konfigurieren
    component.form.controls.enabled.setValue(true);
    component.triggerForms.sold.controls.enabled.setValue(true);
    component.addStep('sold');
    const step = component.triggerForms.sold.controls.steps.at(0);
    component.chooseDelayUnit(step.controls.delaySeconds, 'minutes');
    component.changeDelay(step.controls.delaySeconds, 2);
    step.controls.templates.at(0).setValue('Danke für deinen Kauf von {Artikel} ({Preis})!');

    // Zeitregel hinzufügen
    component.addTimeRule('sold');
    const rule = component.triggerForms.sold.controls.timeRules.at(0);
    rule.controls.name.setValue('Wochenende');
    component.toggleRuleDay(rule, 5);
    component.toggleRuleDay(rule, 6);
    rule.controls.templates.at(0).setValue('Montag geht dein Paket raus!');

    // Konto ausschließen
    component.setAccountIncluded(connectionA.connectionId, false);

    // Abwesenheit im Textmodus konfigurieren
    component.form.controls.absence.controls.enabled.setValue(true);
    component.form.controls.absence.controls.startDate.setValue('2026-12-30');
    component.form.controls.absence.controls.startTime.setValue('18:00');
    component.form.controls.absence.controls.endDate.setValue('2027-01-04');
    component.form.controls.absence.controls.endTime.setValue('09:00');
    component.onAbsenceModeChange('message');
    component.form.controls.absence.controls.templates
      .at(0)
      .setValue('Ich bin im Urlaub – {Artikel} geht am 04.01. raus.');

    expect(component.hasChanges()).toBe(true);
    await component.save();

    expect(api.save).toHaveBeenCalledOnce();
    const [, savedEnabled, savedConfig] = api.save.mock.calls[0];
    expect(savedEnabled).toBe(true);
    expect(savedConfig).toEqual({
      timezone: 'Europe/Berlin',
      excludedConnectionIds: [connectionA.connectionId],
      absence: {
        enabled: true,
        startsAt: '2026-12-30T18:00',
        endsAt: '2027-01-04T09:00',
        mode: 'message',
        templates: ['Ich bin im Urlaub – {article} geht am 04.01. raus.'],
      },
      triggers: {
        sold: {
          enabled: true,
          steps: [
            {
              delaySeconds: 120,
              templates: ['Danke für deinen Kauf von {article} ({price})!'],
            },
          ],
          timeRules: [
            {
              name: 'Wochenende',
              days: [6, 7],
              startHour: null,
              endHour: null,
              templates: ['Montag geht dein Paket raus!'],
            },
          ],
        },
        shipment_sent: { enabled: false, steps: [], timeRules: [] },
        order_completed: { enabled: false, steps: [], timeRules: [] },
        feedback_received: { enabled: false, steps: [], timeRules: [] },
      },
    });
    expect(component.saved()).toBe(true);
    expect(component.hasChanges()).toBe(false);
  });

  it('verhindert Speichern bei ungültiger Abwesenheit und filtert den Verlauf', async () => {
    const fixture = TestBed.createComponent(VintedAutomaticMessagesComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();
    await settle();

    component.form.controls.absence.controls.enabled.setValue(true);
    component.onAbsenceModeChange('delay');
    await component.save();
    expect(api.save).not.toHaveBeenCalled();
    expect(component.absenceValidationMessage()).toContain('Enddatum');

    expect(component.filteredEvents()).toHaveLength(2);
    component.setHistoryFilter('sent');
    expect(component.filteredEvents()).toHaveLength(1);
    expect(component.historyDetails(baseSettings.events[1])).toContain('Manuell im Chat');
  });

  it('nutzt vorbereitete Daten beim Öffnen ohne doppelten Abruf', async () => {
    const prepared = { ...baseSettings, version: 9 };
    await TestBed.inject(PreparedReadService).prepare(
      vintedPreparedReadKeys.automaticMessages('ws-1'),
      async () => prepared,
      () => true,
    );
    const fixture = TestBed.createComponent(VintedAutomaticMessagesComponent);
    fixture.detectChanges();
    await settle();

    expect(fixture.componentInstance.settings()?.version).toBe(9);
    expect(api.read).not.toHaveBeenCalled();
  });
});
