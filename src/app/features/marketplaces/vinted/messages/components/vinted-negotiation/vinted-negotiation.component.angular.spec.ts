import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { SegmentedChoiceComponent } from '../../../../../../shared/components/segmented-choice/segmented-choice.component';
import { AuthService } from '../../../../../../core/services/auth.service';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedNegotiationApiService } from '../../services/vinted-negotiation-api.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import { createDefaultNegotiationConfig } from '../../models/vinted-negotiation';
import { VintedNegotiationComponent } from './vinted-negotiation.component';
const account = signal({
  workspaceId: 'workspace',
  connectionId: 'account',
  externalAccountId: '123',
  executionMode: 'cloud',
});
const workspace = signal({ id: 'workspace', archived_at: null });
const settings = {
  workspaceId: 'workspace',
  legacy: false,
  enabled: false,
  active: false,
  version: 2,
  config: createDefaultNegotiationConfig(),
  events: [],
};
let api: { read: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
let restoreRendering: () => void = () => undefined;
beforeAll(async () => {
  restoreRendering = await prepareMarketplaceRendering([
    {
      type: VintedNegotiationComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-negotiation/vinted-negotiation.component.ts',
    },
    ...[
      { type: CardComponent, name: 'card' },
      { type: ButtonComponent, name: 'button' },
      { type: BadgeComponent, name: 'badge' },
      { type: TextFieldComponent, name: 'text-field' },
      { type: NumberInputComponent, name: 'number-input' },
      { type: CustomCheckboxComponent, name: 'custom-checkbox' },
      { type: CustomSelectComponent, name: 'custom-select' },
      { type: SegmentedChoiceComponent, name: 'segmented-choice' },
    ].map(({ type, name }) => ({
      type,
      path: `src/app/shared/components/${name}/${name}.component.ts`,
    })),
  ]);
});
afterAll(() => restoreRendering());
async function settle() {
  TestBed.tick();
  for (let index = 0; index < 10; index++) await Promise.resolve();
  TestBed.tick();
}
beforeEach(() => {
  account.set({
    workspaceId: 'workspace',
    connectionId: 'account',
    externalAccountId: '123',
    executionMode: 'cloud',
  });
  workspace.set({ id: 'workspace', archived_at: null });
  api = {
    read: vi.fn().mockResolvedValue(settings),
    save: vi.fn().mockImplementation(async (_settings, enabled, config) => ({
      ...settings,
      enabled,
      config,
      version: 3,
    })),
  };
  TestBed.configureTestingModule({
    providers: [
      {
        provide: MarketplaceAccountStore,
        useValue: { selectedConnection: account, canManage: () => true },
      },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user' }) } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: VintedNegotiationApiService, useValue: api },
    ],
  });
});
afterEach(() => TestBed.resetTestingModule());
describe('Verhandlungseinstellungen', () => {
  beforeEach(() => {
    TestBed.overrideComponent(VintedNegotiationComponent, {
      set: { template: '', templateUrl: undefined, imports: [] },
    });
  });
  it('speichert Verhandlung und unabhängige Kaufnachrichten je Arbeitsbereich', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.form.controls.purchaseEnabled.setValue(true);
    await component.save();
    expect(api.read).toHaveBeenCalledExactlyOnceWith('workspace');
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      settings,
      false,
      expect.objectContaining({ purchaseEnabled: true }),
    );
  });

  it('zeigt vorbereitete Einstellungen beim ersten Zeichnen und behält danach die Eingabe', async () => {
    const key = vintedPreparedReadKeys.negotiation('workspace');
    const prepared = { ...settings, version: 7 };
    await TestBed.inject(PreparedReadService).prepare(
      key,
      async () => prepared,
      () => true,
    );
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    TestBed.tick();
    expect(component.settings()?.version).toBe(7);
    component.form.controls.steps.at(2).setValue(15);
    await settle();
    expect(component.form.controls.steps.at(2).value).toBe(15);
    expect(api.read).not.toHaveBeenCalled();
    await component.save();
    expect(api.save.mock.calls[0][0].version).toBe(7);
  });

  it('bewahrt beim manuellen Verlaufabruf dirty Felder, Struktur, Konflikt und Einstellungsrevision', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.form.controls.steps.at(2).setValue(15);
    component.addStep('accepted');
    component.messageForms.accepted.at(0).controls.templates.at(0).setValue('Mein Entwurf');
    api.save.mockRejectedValue(new Error('Versionskonflikt'));
    await component.save();
    const events = [{ id: 'job', action: 'counter', state: 'sent' }];
    api.read.mockResolvedValue({ ...settings, version: 8, active: true, events });
    await component.reload();
    expect(component.form.controls.steps.at(2).value).toBe(15);
    expect(component.messageForms.accepted.at(0).controls.templates.at(0).value).toBe(
      'Mein Entwurf',
    );
    expect(component.form.dirty).toBe(true);
    expect(component.settings()).toMatchObject({ version: 2, active: true, events });
    expect(component.error()).toBe('Versionskonflikt');
    await component.save();
    expect(api.save.mock.calls[1][0].version).toBe(2);
  });
  it('rechnet individuelle Minuten für allgemeine und Nachrichtenwartezeit um und zeigt gespeicherte Werte wieder an', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.chooseDelay('custom');
    component.chooseDelayUnit(component.form.controls.delaySeconds, 'minutes');
    component.changeDelay(component.form.controls.delaySeconds, 7);
    component.addStep('accepted');
    const step = component.messageForms.accepted.at(0);
    step.controls.templates.at(0).setValue('Danke');
    component.chooseDelayUnit(step.controls.delaySeconds, 'minutes');
    component.changeDelay(step.controls.delaySeconds, 3);
    await component.save();
    expect(api.save.mock.calls[0][2]).toMatchObject({
      delaySeconds: 420,
      messages: { accepted: [{ delaySeconds: 180 }] },
    });
    expect(component.delayUnit(component.form.controls.delaySeconds)).toBe('minutes');
    expect(component.delayAmount(component.form.controls.delaySeconds)).toBe(7);
    const savedStep = component.messageForms.accepted.at(0);
    expect(component.delayAmount(savedStep.controls.delaySeconds)).toBe(3);
    component.chooseDelayUnit(savedStep.controls.delaySeconds, 'seconds');
    expect(component.delayAmount(savedStep.controls.delaySeconds)).toBe(180);
  });
  it('hält die Ganzsekunden- und Siebentagegrenze in beiden individuellen Zeiteinheiten ein', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    const control = component.form.controls.delaySeconds;
    component.chooseDelayUnit(control, 'minutes');
    for (const invalid of [-1, 10081, 0.001]) {
      component.changeDelay(control, invalid);
      await component.save();
    }
    expect(api.save).not.toHaveBeenCalled();
    component.changeDelay(control, 10080);
    await component.save();
    expect(api.save.mock.calls[0][2].delaySeconds).toBe(604800);
    component.chooseDelayUnit(control, 'seconds');
    component.changeDelay(control, 604801);
    await component.save();
    expect(api.save).toHaveBeenCalledOnce();
    component.addStep('accepted');
    const step = component.messageForms.accepted.at(0);
    step.controls.templates.at(0).setValue('Danke');
    component.changeDelay(control, 1);
    component.chooseDelayUnit(step.controls.delaySeconds, 'minutes');
    component.changeDelay(step.controls.delaySeconds, 10081);
    await component.save();
    expect(api.save).toHaveBeenCalledOnce();
  });
  it('übernimmt schnelle Wartezeiten und lässt eine individuelle Eingabe zu', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.chooseDelay('60');
    expect(component.form.controls.delaySeconds.value).toBe(60);
    component.chooseDelay('custom');
    expect(component.selectedDelay()).toBe('custom');
    component.form.controls.delaySeconds.setValue(90);
    await component.save();
    expect(api.save.mock.calls[0][2].delaySeconds).toBe(90);
  });
  it('bewahrt strukturelle Formularänderungen beim Hintergrundabruf und akzeptiert centgenaue Bereichsgrenzen', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.addBand();
    component.form.controls.priceBands.at(0).controls.upTo.setValue(19.99);
    expect(component.config().priceBands[0].upToCents).toBe(1999);
    await component.reload(true);
    expect(component.form.controls.priceBands.length).toBe(1);
    component.removeBand(0);
    expect(component.form.dirty).toBe(true);
    await component.reload(true);
    expect(component.form.controls.priceBands.length).toBe(0);
  });
  it('speichert Alternativen und Folgen getrennt, Kauftexte unabhängig und bewahrt buyer_accepted', async () => {
    const retained = [{ templates: ['Unverändert'], delaySeconds: 12 }];
    api.read.mockResolvedValue({
      ...settings,
      config: {
        ...settings.config,
        messages: { ...settings.config.messages, buyer_accepted: retained },
      },
    });
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.addStep('purchased');
    const first = component.messageForms.purchased.at(0);
    first.controls.templates.at(0).setValue('Danke');
    component.addAlternative(first);
    first.controls.templates.at(1).setValue('Vielen Dank');
    component.addStep('purchased');
    const next = component.messageForms.purchased.at(1);
    next.controls.templates.at(0).setValue('Versand folgt');
    next.controls.delaySeconds.setValue(60);
    component.form.controls.purchaseEnabled.setValue(true);
    await component.save();
    expect(api.save.mock.calls[0][1]).toBe(false);
    expect(api.save.mock.calls[0][2]).toMatchObject({
      purchaseEnabled: true,
      messages: {
        purchased: [
          { templates: ['Danke', 'Vielen Dank'], delaySeconds: 0 },
          { templates: ['Versand folgt'], delaySeconds: 60 },
        ],
        buyer_accepted: retained,
      },
    });
  });
  it('hält die Regeln bei Kontowechsel und verwirft veraltete Antworten beim Arbeitsbereichwechsel', async () => {
    let resolve: (response: typeof settings) => void = () => undefined;
    api.read.mockImplementationOnce(
      () =>
        new Promise((complete) => {
          resolve = complete;
        }),
    );
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    account.update((current) => ({ ...current, connectionId: 'other' }));
    await settle();
    expect(api.read).toHaveBeenCalledExactlyOnceWith('workspace');
    const next = { ...settings, workspaceId: 'foreign', version: 5 };
    api.read.mockResolvedValueOnce(next);
    workspace.set({ id: 'foreign', archived_at: null });
    await settle();
    resolve(settings);
    await settle();
    expect(component.settings()).toBe(next);
    await component.save();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('sperrt doppelte Speicherung, meldet Konflikte und behält Formwerte', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.form.controls.steps.at(2).setValue(15);
    api.save.mockRejectedValue(new Error('Versionskonflikt'));
    await Promise.all([component.save(), component.save()]);
    expect(api.save).toHaveBeenCalledOnce();
    expect(component.error()).toBe('Versionskonflikt');
    expect(component.form.controls.steps.at(2).value).toBe(15);
  });
  it('validiert aufsteigende Schritte vor dem Speichern und deaktiviert ohne Kaufautomatik zu ändern', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    component.form.controls.steps.at(2).setValue(7);
    await component.save();
    expect(api.save).not.toHaveBeenCalled();
    component.form.controls.steps.at(2).setValue(12);
    component.form.controls.enabled.setValue(false);
    component.form.controls.purchaseEnabled.setValue(true);
    await component.save();
    expect(api.save.mock.calls[0][1]).toBe(false);
    expect(api.save.mock.calls[0][2]).toMatchObject({
      purchaseEnabled: true,
      discountValue: 12,
      stepValues: [5, 8, 12],
    });
  });
  it('unterstützt direkte Euro-Schritte, Preisregeln und rechnet gespeicherte Altkonfiguration sauber um', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    // Standardkonfiguration ohne stepValues (10 % mit [50, 80, 100]) wird direkt als 5 %, 8 %, 10 % angezeigt.
    expect(component.form.controls.steps.getRawValue()).toEqual([5, 8, 10]);
    expect(component.hasChanges()).toBe(false);
    expect(component.preview()).toEqual({
      minimumPriceCents: 4500,
      stagePriceCents: [4750, 4600, 4500],
    });

    // Umstellung auf direkte Euro-Schritte: 2 € -> 4 € -> 6 €.
    component.chooseDiscountType('amount');
    component.form.controls.steps.at(0).setValue(2);
    component.form.controls.steps.at(1).setValue(4);
    component.form.controls.steps.at(2).setValue(6);
    expect(component.preview()).toEqual({
      minimumPriceCents: 4400,
      stagePriceCents: [4800, 4600, 4400],
    });
    expect(component.config()).toMatchObject({
      discountType: 'amount',
      discountValue: 6,
      stepValues: [2, 4, 6],
    });

    // Preisregel für günstige Artikel mit eigenen Euro-Schritten.
    component.addBand();
    const band = component.form.controls.priceBands.at(0);
    band.controls.upTo.setValue(20);
    expect(band.controls.discountType.value).toBe('amount');
    expect(band.controls.steps.getRawValue()).toEqual([2, 4]);
    component.previewPrice.setValue(15);
    expect(component.previewState().matchedBand?.upToCents).toBe(2000);
    expect(component.preview()).toEqual({
      minimumPriceCents: 1100,
      stagePriceCents: [1300, 1100],
    });
  });
  it('zeigt im Verlauf verständliche Gründe für abgebrochene oder ausgelassene Aktionen', async () => {
    const component = TestBed.createComponent(VintedNegotiationComponent).componentInstance;
    await settle();
    expect(
      component.historyReason({
        id: '1',
        action: 'counter',
        accountName: 'Konto A',
        state: 'cancelled',
        errorCode: 'offer_already_accepted',
        createdAt: '2026-12-28T10:00:00Z',
      }),
    ).toBe('Ein Angebot wurde bereits angenommen.');
    expect(
      component.historyReason({
        id: '2',
        action: 'counter',
        accountName: 'Konto A',
        state: 'skipped',
        errorCode: 'inactive_item',
        createdAt: '2026-12-28T10:00:00Z',
      }),
    ).toBe('Der Artikel ist verkauft, reserviert oder nicht mehr aktiv.');
  });
});

describe('Gerenderter Verhandlungsverlauf', () => {
  async function renderResult(state: 'outcome_unknown' | 'failed') {
    api.read.mockResolvedValue({
      ...settings,
      events: [
        {
          id: 'job',
          action: 'counter',
          accountName: 'Konto A',
          state,
          errorCode: 'timeout',
          createdAt: '2026-10-09T10:00:00Z',
        },
      ],
    });
    const fixture = TestBed.createComponent(VintedNegotiationComponent);
    fixture.detectChanges();
    await settle();
    fixture.componentInstance.selectTab('history');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const tab = element.querySelector<HTMLElement>('#negotiation-tab-history');
    expect(tab?.textContent).toContain('1');
    element.querySelector<HTMLTableRowElement>('tbody tr')?.click();
    fixture.detectChanges();
    expect(element.querySelector('#negotiation-event-job')?.getAttribute('id')).toBe(
      'negotiation-event-job',
    );
    return element.textContent?.replace(/\s+/g, ' ');
  }
  it('bewahrt bei unbekanntem Ausgang mit Fehlercode die Unsicherheit statt Nichtausführung zu behaupten', async () => {
    const text = await renderResult('outcome_unknown');
    expect(text).toContain('Unklar');
    expect(text).toContain('Die Ausführung konnte nicht bestätigt werden.');
    expect(text).toContain('wiederhole die Aktion nicht ungeprüft');
    expect(text).not.toContain('Diese Aktion konnte nicht ausgeführt werden.');
    expect(api.save).not.toHaveBeenCalled();
  });
  it('zeigt beim endgültigen Scheitern mit Fehlercode den sicheren Fehlerhinweis', async () => {
    const text = await renderResult('failed');
    expect(text).toContain('Fehler');
    expect(text).toContain('Diese Aktion konnte nicht ausgeführt werden.');
    expect(text).not.toContain('Die Ausführung konnte nicht bestätigt werden.');
    expect(api.save).not.toHaveBeenCalled();
  });
});
