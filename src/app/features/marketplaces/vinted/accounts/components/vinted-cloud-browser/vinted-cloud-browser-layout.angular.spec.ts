import { MarketplaceSyncProgressComponent } from '../marketplace-sync-progress/marketplace-sync-progress.component';
import { ActionStatusIndicatorComponent } from '../../../../shared/components/action-status-indicator/action-status-indicator.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ModalDialogDirective } from '../../../../../../shared/directives/modal-dialog.directive';
import { readFile } from 'node:fs/promises';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedCloudBrowserStore } from '../../services/vinted-cloud-browser.store';
import type { BrowserSessionTarget } from '../../models/marketplace-browser-contracts';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import { VintedCloudBrowserComponent, nationalPhoneNumber } from './vinted-cloud-browser.component';

const session = signal<{ id: string; frameUrl: string | null } | null>(null);
const error = signal<string | null>(null);
const mutationError = signal<string | null>(null);
const cloudVerified = signal(false);
const synchronizationOpen = signal(false);
const cloudCompleted = signal(false);
const presenceLost = signal(false);
const awaitingVerification = signal(false);
const syncState = signal<'succeeded' | 'running' | 'failed'>('succeeded');
const accountPage = signal<BrowserSessionTarget | null>(null);
const startAccountPage = vi.fn().mockResolvedValue(undefined);
const finishAccountPage = vi.fn().mockResolvedValue(true);
let restoreRendering: (() => void) | undefined;

afterEach(() => {
  restoreRendering?.();
  TestBed.resetTestingModule();
});

beforeEach(async () => {
  mutationError.set(null);
  synchronizationOpen.set(false);
  cloudCompleted.set(false);
  presenceLost.set(false);
  awaitingVerification.set(false);
  syncState.set('succeeded');
  cloudVerified.set(false);
  accountPage.set(null);
  startAccountPage.mockClear();
  finishAccountPage.mockClear();
  session.set({
    id: 'fixture-session',
    frameUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  });
  error.set('Die Anmeldung konnte noch nicht bestätigt werden.');
  const browserStore = {
    session,
    error,
    connection: signal({ ...createMarketplaceFixtures().connections[0], externalAccountId: '123' }),
    availabilityChecked: signal(true),
    available: signal(true),
    outdated: signal(false),
    readOnly: signal(false),
    busy: signal(false),
    canAct: signal(true),
    registrationStepStatus: signal<string | null>(null),
    canLogin: signal(true),
    canStart: signal(true),
    dragSupported: signal(true),
    manualLogin: signal(false),
    accountPage,
    startAccountPage,
    finishAccountPage,
    awaitingLogin: signal(false),
    awaitingVerification,
    presenceLost,
    interactionRequired: signal(false),
    registration: signal(false),
    progress: signal(null),
    synchronizationOpen,
    cloudCancelled: signal(false),
    cloudCompleted,
    closeSynchronization: () => synchronizationOpen.set(false),
    cloudVerified,
    cloudSetup: signal(null),
    checkAvailability: vi.fn(),
    configureCloudSetup: vi.fn(),
    checkLogin: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          mutationError,
          syncProgress: () => ({
            id: 'fixture-sync',
            state: syncState(),
            stage: 'cleanup',
            errorCode: null,
          }),
        },
      },
      {
        provide: VintedCloudBrowserStore,
        useValue: browserStore,
      },
    ],
  });
  TestBed.overrideComponent(VintedCloudBrowserComponent, {
    set: {
      providers: [{ provide: VintedCloudBrowserStore, useValue: browserStore }],
      template: await readFile(
        'src/app/features/marketplaces/vinted/accounts/components/vinted-cloud-browser/vinted-cloud-browser.component.html',
        'utf8',
      ),
      templateUrl: undefined,
    },
  });
  const shared = 'src/app/shared/components';
  restoreRendering = await prepareMarketplaceRendering([
    {
      type: ActionStatusIndicatorComponent,
      path: 'src/app/features/marketplaces/shared/components/action-status-indicator/action-status-indicator.component.ts',
    },
    { type: ModalDialogDirective, path: 'src/app/shared/directives/modal-dialog.directive.ts' },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: MarketplaceSyncProgressComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/marketplace-sync-progress/marketplace-sync-progress.component.ts',
    },
    {
      type: VintedCloudBrowserComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-cloud-browser/vinted-cloud-browser.component.ts',
    },
    { type: ButtonComponent, path: `${shared}/button/button.component.ts` },
    { type: CardComponent, path: `${shared}/card/card.component.ts` },
    {
      type: LoadingIndicatorComponent,
      path: `${shared}/loading-indicator/loading-indicator.component.ts`,
    },
    { type: NoticeBannerComponent, path: `${shared}/notice-banner/notice-banner.component.ts` },
    { type: TextFieldComponent, path: `${shared}/text-field/text-field.component.ts` },
    {
      type: CustomCheckboxComponent,
      path: `${shared}/custom-checkbox/custom-checkbox.component.ts`,
    },
    { type: FormFieldComponent, path: `${shared}/form-field/form-field.component.ts` },
  ]);
});

it('places a single browser warning inside the preview and keeps credentials in their own full-width card', () => {
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const preview = root.querySelector('[aria-label="Vinted-Browseransicht"]');
  const alerts = root.querySelectorAll('[role="alert"]');
  expect(alerts).toHaveLength(1);
  expect(preview?.contains(alerts[0])).toBe(true);
  const form = root.querySelector('form');
  expect(form?.closest('app-card')?.textContent).toContain('Anmeldedaten');
  expect(form?.classList.contains('max-w-md')).toBe(false);
  expect(form?.querySelectorAll('app-text-field')).toHaveLength(2);
});

it('keeps an error visible when a browser image has not loaded', () => {
  session.set({ id: 'fixture-session', frameUrl: null });
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('[aria-label="Vinted-Browseransicht"]')).toBeNull();
  expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(error());
});

it('distinguishes a stored account link from an unconfirmed provider session after a failed refresh', () => {
  session.set(null);
  error.set(null);
  mutationError.set('Die Aktualisierung ist beim Lesen des Profils fehlgeschlagen.');
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Die Kontoverknüpfung ist gespeichert.');
  expect(root.textContent).toContain('Der aktuelle Vinted-Zugriff konnte nicht bestätigt werden.');
  expect(root.textContent).not.toContain('Dein Vinted-Konto ist verbunden.');
  expect(root.querySelector('app-action-status-indicator')).toBeNull();
  expect(root.textContent).toContain('Anmeldung erneuern');
});

it('zeigt den verknüpften Status ohne doppelte Kontoleiste und bietet die erneute Anmeldung an', () => {
  session.set(null);
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Dein Konto ist mit Vinted verknüpft');
  expect(root.querySelectorAll('app-action-status-indicator')).toHaveLength(1);
  expect(root.textContent).not.toContain('Konto:');
  expect(root.querySelector('a[href="/marketplaces/vinted/overview"]')).not.toBeNull();
  const reconnect = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('Anmeldung erneuern'),
  );
  reconnect?.click();
  fixture.detectChanges();
  expect(root.querySelector('app-action-status-indicator')).toBeNull();
  expect(root.querySelector('input[type="password"]')).not.toBeNull();
});

it('keeps Cloud activation errors visible after a confirmed login', () => {
  cloudVerified.set(true);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('[aria-label="Vinted-Browseransicht"]')).toBeNull();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(error());
  expect(root.textContent).toContain('Cloud aktivieren');
});

it('offers retrying a new Cloud setup without claiming it was used locally', () => {
  cloudVerified.set(true);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'completeCloudAutomatically').mockReturnValue(true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Schließe jetzt die Cloud-Einrichtung ab.');
  expect(root.textContent).not.toContain('lokale Ausführung');
  expect(root.textContent).toContain('Cloud aktivieren');
});
it('sperrt den SMS-Button nach Verbindungsverlust und zeigt den Grund', () => {
  session.set({ id: 'fixture-session', frameUrl: null });
  awaitingVerification.set(true);
  presenceLost.set(true);
  error.set('Die Verbindung zur Vinted-Anmeldung wurde unterbrochen. Öffne den Dialog erneut.');
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  fixture.componentInstance.code.setValue('123456');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const submit = root.querySelector<HTMLButtonElement>('button[type="submit"]');
  expect(submit).not.toBeNull();
  expect(submit?.disabled).toBe(true);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('unterbrochen');
});

it('passes the DOM accessibility checks for the login and browser cards', async () => {
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  const result = await axe.run(fixture.nativeElement, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
    // JSDOM kann den tatsächlichen Farbkontrast nicht messen.
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(result.violations).toEqual([]);
});

it('zeigt bei der Registrierung nur Vinteds Pflichtangaben mit AGB-Bestätigung', async () => {
  session.set({ id: 'fixture-session', frameUrl: null });
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  vi.spyOn(fixture.componentInstance, 'registration').mockReturnValue(true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const form = root.querySelector<HTMLFormElement>('form[aria-label="Neues Vinted-Konto"]');
  expect(form).not.toBeNull();
  expect([...form!.querySelectorAll('label')].map((label) => label.textContent?.trim())).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Mitgliedsname'),
      expect.stringContaining('E-Mail-Adresse'),
      expect.stringContaining('Passwort'),
    ]),
  );
  expect(root.textContent).not.toContain('Zugangsdaten eingeben');
  expect(form!.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('false');
  const links = [...form!.querySelectorAll('a')];
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    'https://www.vinted.de/terms_and_conditions',
    'https://www.vinted.de/privacy-policy',
  ]);
  expect(links.every((link) => link.getAttribute('rel') === 'noopener')).toBe(true);
  form!.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  fixture.detectChanges();
  expect(root.textContent).toContain('Bestätige die Vinted-AGB, um Dich zu registrieren.');
  const result = await axe.run(fixture.nativeElement, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(result.violations).toEqual([]);
});

it('bietet bei der Registrierung auch den Weg direkt im Browser an', () => {
  session.set({ id: 'fixture-session', frameUrl: null });
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  vi.spyOn(fixture.componentInstance, 'registration').mockReturnValue(true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const browserTab = [...root.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Direkt im Browser'),
  );
  expect(browserTab).toBeDefined();
  browserTab!.click();
  fixture.detectChanges();
  const text = root.textContent?.replace(/\s+/g, ' ') ?? '';
  expect(root.querySelector('form[aria-label="Neues Vinted-Konto"]')).toBeNull();
  expect(text).toContain('Du registrierst Dich dort selbst auf Vinted.');
  expect(text).toContain('Browser-Sitzung starten');
});

it('bietet in der Registrierungsansicht Eingaben für Vinted-Code und Handynummer', async () => {
  session.set({ id: 'fixture-session', frameUrl: 'blob:frame' });
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  vi.spyOn(fixture.componentInstance, 'registration').mockReturnValue(true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('form[aria-label="Code von Vinted"]')).not.toBeNull();
  expect(root.querySelector('form[aria-label="Handynummer für Vinted"]')).not.toBeNull();
  const result = await axe.run(fixture.nativeElement, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(result.violations).toEqual([]);
});

it('übergibt Vinted die Handynummer ohne Ländervorwahl und führende Null', () => {
  expect(nationalPhoneNumber('0170 1234567')).toBe('1701234567');
  expect(nationalPhoneNumber('+49 170 123-4567')).toBe('1701234567');
  expect(nationalPhoneNumber('0049 (170) 1234567')).toBe('1701234567');
  expect(nationalPhoneNumber('12')).toBeNull();
});

it('zeigt nach Anmeldung den bestehenden Fortschrittsdialog mit dem tatsächlichen Abrufstand', () => {
  synchronizationOpen.set(true);
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const progress = root.querySelector('app-marketplace-sync-progress');
  expect(progress?.textContent).toContain('Kontodaten aktualisieren');
  expect(progress?.textContent).toContain('Die Kontodaten wurden aktualisiert.');
});

it.each(['running', 'failed'] as const)(
  'behält den Einrichtungsdialog beim Schließen des Abrufs mit Status %s',
  (state) => {
    synchronizationOpen.set(true);
    cloudCompleted.set(true);
    syncState.set(state);
    error.set(null);
    const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
    fixture.componentRef.setInput('completeCloudAutomatically', true);
    fixture.componentRef.setInput('cloudSetupId', 'setup-a');
    const finished = vi.fn();
    fixture.componentInstance.cloudSetupSynced.subscribe(finished);
    fixture.componentInstance.closeSynchronization();
    expect(synchronizationOpen()).toBe(false);
    expect(finished).not.toHaveBeenCalled();
  },
);

it('zeigt im Auszahlmodus nur die Live-Ansicht mit Fertig statt der Anmeldung', async () => {
  accountPage.set('wallet_payout');
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  vi.spyOn(fixture.componentInstance, 'accountPage').mockReturnValue('wallet_payout');
  let finished = 0;
  fixture.componentInstance.accountPageFinished.subscribe(() => finished++);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('[aria-label="Vinted-Browseransicht"]')).not.toBeNull();
  expect(root.querySelector('form')).toBeNull();
  expect(root.textContent).not.toContain('Anmeldung prüfen');
  expect(root.textContent).not.toContain('Anmeldung beenden');
  expect(root.querySelector('img')?.getAttribute('alt')).toContain('Vinted-Auszahlung');
  expect(root.querySelector('input[type="password"]')).toBeNull();
  root
    .querySelector<HTMLButtonElement>('[data-account-page-finish="wallet_payout"] button')
    ?.click();
  await fixture.whenStable();
  expect(finishAccountPage).toHaveBeenCalledTimes(1);
  expect(finished).toBe(1);
  const result = await axe.run(fixture.nativeElement, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(result.violations).toEqual([]);
});

it('öffnet Artikel nur im gewählten Konto und gibt den Wunschpreis als Entwurf weiter', () => {
  session.set(null);
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  const target = signal<BrowserSessionTarget>('vinted_buy:999:456');
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  vi.spyOn(fixture.componentInstance, 'accountPage').mockImplementation(target);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(startAccountPage).not.toHaveBeenCalled();
  expect(root.textContent).toContain('nicht verfügbar');
  target.set('vinted_offer:123:456:890:1200');
  fixture.detectChanges();
  fixture.detectChanges();
  expect(startAccountPage).toHaveBeenCalledExactlyOnceWith('vinted_offer:123:456:890:1200');
  expect(root.textContent).toContain('Verhandeln öffnen');
  expect(root.querySelector('form')).toBeNull();
  const status = root.querySelector('[role="status"]');
  const openButton = root.querySelector('button');
  error.set('Inserat nicht verfügbar.');
  fixture.detectChanges();
  expect(root.querySelector('[role="alert"]')).toBe(status);
  expect(status?.textContent).toContain('Inserat nicht verfügbar.');
  expect(root.querySelector('button')).toBe(openButton);
});

it('öffnet die Auszahlseite einmal automatisch und bietet danach nur einen erneuten Start an', () => {
  session.set(null);
  error.set(null);
  const fixture = TestBed.createComponent(VintedCloudBrowserComponent);
  vi.spyOn(fixture.componentInstance, 'compact').mockReturnValue(true);
  vi.spyOn(fixture.componentInstance, 'accountPage').mockReturnValue('wallet_payout');
  fixture.detectChanges();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(startAccountPage).toHaveBeenCalledTimes(1);
  expect(root.querySelector('form')).toBeNull();
  expect(root.textContent).not.toContain('Dein Konto ist mit Vinted verknüpft');
  expect(root.querySelector('[data-wallet-payout-open]')?.textContent).toContain(
    'Auszahlseite öffnen',
  );
});
