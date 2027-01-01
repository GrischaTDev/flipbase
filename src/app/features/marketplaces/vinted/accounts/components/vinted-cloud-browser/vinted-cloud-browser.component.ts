import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideArrowRight,
  LucideCheck,
  LucideExternalLink,
  LucideLock,
  LucideMonitor,
  LucideRefreshCw,
} from '@lucide/angular';
import { ActionStatusIndicatorComponent } from '../../../../shared/components/action-status-indicator/action-status-indicator.component';
import { MarketplaceSyncProgressComponent } from '../marketplace-sync-progress/marketplace-sync-progress.component';
import { marketplaceSyncWarningSources } from '../../models/marketplace-sync-results';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import {
  createMarketplaceRegistrationForm,
  MarketplaceRegistrationFormComponent,
} from './marketplace-registration-form.component';
import { VintedCloudBrowserStore } from '../../services/vinted-cloud-browser.store';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { accountMatchesBrowserTarget } from '../../models/marketplace-browser-contracts';
import type {
  BrowserDragPoint,
  BrowserSessionTarget,
} from '../../services/vinted-cloud-browser-api.service';

import { SegmentedChoiceComponent } from '../../../../../../shared/components/segmented-choice/segmented-choice.component';
interface BrowserPointerGesture {
  sessionId: string;
  pointerId: number;
  target: HTMLElement;
  rectangle: DOMRect;
  startedAt: number;
  startX: number;
  startY: number;
  hasMoved: boolean;
  sampleIntervalMs: number;
  points: BrowserDragPoint[];
}

@Component({
  selector: 'app-vinted-cloud-browser',
  imports: [
    SegmentedChoiceComponent,
    NgTemplateOutlet,
    ActionStatusIndicatorComponent,
    MarketplaceSyncProgressComponent,
    ButtonComponent,
    CardComponent,
    NoticeBannerComponent,
    TextFieldComponent,
    MarketplaceRegistrationFormComponent,
    ReactiveFormsModule,
  ],
  providers: [VintedCloudBrowserStore],
  templateUrl: './vinted-cloud-browser.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-1 flex-col' },
})
export class VintedCloudBrowserComponent {
  private credentialsConnectionId: string | undefined;
  private pageStartedFor: string | undefined;
  private pointerGesture: BrowserPointerGesture | null = null;
  private focusedInteractionSessionId: string | null = null;
  private readonly browserPreview = viewChild<ElementRef<HTMLElement>>('browserPreview');
  readonly pointerPosition = signal<{ x: number; y: number } | null>(null);
  readonly pointerMessage = signal<string | null>(null);
  readonly store = inject(VintedCloudBrowserStore);
  readonly accounts = inject(MarketplaceAccountStore);
  readonly compact = input(false);
  readonly reconnectOnOpen = input(false);
  readonly pendingAccountName = input<string | null>(null);
  readonly cloudSetupId = input<string | null>(null);
  readonly completeCloudAutomatically = input(false);
  readonly accountPage = input<BrowserSessionTarget | null>(null);
  readonly accountMatchesBrowserTarget = accountMatchesBrowserTarget;
  readonly buyerPage = computed(() => this.accountPage()?.startsWith('vinted_') === true);
  readonly buyerError = computed(() => this.store.error() || this.accounts.mutationError());
  readonly buyerStatus = computed(
    () =>
      this.buyerError() ||
      (this.store.busy() && !this.store.session() ? this.pageLabels()?.loading : null),
  );
  readonly pageLabels = computed(() => {
    const target = this.accountPage();
    switch (target) {
      case 'wallet_payout':
        return {
          open: 'Auszahlseite öffnen',
          loading: 'Auszahlseite wird geöffnet …',
          frame: 'Aktuelles Browserbild der Vinted-Auszahlung',
          input: 'den Betrag',
          close: 'Auszahlung schließen',
        };
      case 'username_change':
        return {
          open: 'Namensänderung öffnen',
          loading: 'Vinteds Namensdialog wird geöffnet …',
          frame: 'Aktuelles Browserbild der Vinted-Namensänderung',
          input: 'den neuen Benutzernamen',
          close: 'Namensdialog schließen',
        };
      case null:
        return null;
      default:
        return target.startsWith('vinted_offer:')
          ? {
              open: 'Verhandeln öffnen',
              loading: 'Vinted-Artikel wird geöffnet …',
              frame: 'Aktuelles Browserbild des Vinted-Artikels',
              close: 'Artikel schließen',
            }
          : {
              open: 'Kasse öffnen',
              loading: 'Vinted-Kasse wird geöffnet …',
              frame: 'Aktuelles Browserbild der Vinted-Kasse',
              close: 'Kasse schließen',
            };
    }
  });
  /** Zeigt statt der Anmeldung die Registrierung eines neuen Vinted-Kontos. */
  readonly registration = input(false);
  readonly connectionCreated = output<string>();
  readonly cloudSetupSynced = output<string>();
  readonly onboardingFinished = output<void>();
  readonly accountPageFinished = output<void>();
  readonly wizardStep = output<2 | 3 | 4>();
  readonly activeTab = signal<'credentials' | 'browser'>('credentials');
  readonly loginIcon = LucideArrowRight;
  readonly checkIcon = LucideCheck;
  readonly browserIcon = LucideExternalLink;
  readonly reconnectIcon = LucideRefreshCw;
  readonly credentialsIcon = LucideLock;
  readonly monitorIcon = LucideMonitor;
  readonly previewActive = output<boolean>();
  readonly syncSucceeded = computed(() => {
    const syncOpen =
      typeof this.store.synchronizationOpen === 'function' && this.store.synchronizationOpen();
    const progress =
      typeof this.accounts.syncProgress === 'function' ? this.accounts.syncProgress() : null;
    const mutationError =
      typeof this.accounts.mutationError === 'function' ? this.accounts.mutationError() : null;
    return (
      syncOpen &&
      progress?.state === 'succeeded' &&
      progress.errorCode !== 'cleanup' &&
      !this.store.error() &&
      !mutationError &&
      marketplaceSyncWarningSources(progress.sourceResults).length === 0
    );
  });
  readonly inlineSyncActive = computed(
    () =>
      this.compact() &&
      typeof this.store.synchronizationOpen === 'function' &&
      this.store.synchronizationOpen(),
  );
  readonly currentWizardStep = computed<2 | 3 | 4>(() => {
    const syncOpen =
      typeof this.store.synchronizationOpen === 'function' && this.store.synchronizationOpen();
    const cloudCompleted =
      typeof this.store.cloudCompleted === 'function' && this.store.cloudCompleted();
    if (this.syncSucceeded() || (cloudCompleted && !syncOpen)) return 4;
    if (syncOpen) return 3;
    return 2;
  });
  readonly isPreviewActive = computed(() => {
    const syncOpen =
      typeof this.store.synchronizationOpen === 'function' && this.store.synchronizationOpen();
    const cloudCompleted =
      typeof this.store.cloudCompleted === 'function' && this.store.cloudCompleted();
    return (
      this.compact() &&
      !syncOpen &&
      !cloudCompleted &&
      Boolean(
        this.store.session()?.frameUrl ||
        this.store.manualLogin() ||
        this.store.accountPage() ||
        this.store.interactionRequired(),
      )
    );
  });
  readonly submitting = signal(false);
  readonly reconnectRequested = signal(false);
  readonly canSubmitLogin = computed(() =>
    this.pendingAccountName()
      ? this.store.available() &&
        !this.store.readOnly() &&
        this.accounts.canManage() &&
        !this.submitting()
      : this.store.canLogin(),
  );
  readonly showProgress = computed(
    () =>
      !this.store.session()?.frameUrl &&
      (this.submitting() || (this.store.awaitingLogin() && !this.store.awaitingVerification())),
  );
  readonly code = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(/^[0-9]{4,8}$/)],
  });
  readonly codeForm = new FormGroup({ code: this.code });
  readonly registrationSubmitted = signal(false);
  readonly registrationForm = createMarketplaceRegistrationForm();
  readonly manualTextInput = new FormControl('', { nonNullable: true });
  readonly registrationCodeForm = new FormGroup({
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^\s*[0-9]{4,8}\s*$/)],
    }),
  });
  readonly registrationPhoneForm = new FormGroup({
    phoneNumber: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[0-9+()\s/-]{5,20}$/)],
    }),
  });
  readonly loginForm = new FormGroup({
    username: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(256)],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(256)],
    }),
  });

  constructor() {
    effect(() => {
      this.previewActive.emit(this.isPreviewActive());
    });
    effect(() => {
      this.wizardStep.emit(this.currentWizardStep());
    });
    effect(() =>
      this.store.configureCloudSetup(this.cloudSetupId(), this.completeCloudAutomatically()),
    );
    void this.store.checkAvailability();
    const interval = setInterval(() => {
      // Eine sichtbare Browseransicht bleibt für manuelle Eingaben frei.
      if (
        document.visibilityState === 'visible' &&
        !this.accountPage() &&
        !this.store.manualLogin() &&
        !this.pointerGesture &&
        (!this.store.session()?.frameUrl || this.store.interactionRequired())
      ) {
        const wasAwaitingLogin = this.store.awaitingLogin();
        void this.store.checkLogin().then(() => {
          if (wasAwaitingLogin) this.finishReauthentication();
        });
      }
    }, 3000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(interval);
      this.resetPointer();
      this.loginForm.reset();
      this.registrationForm.reset();
      this.code.reset();
      this.manualTextInput.reset();
      this.registrationCodeForm.reset();
      this.registrationPhoneForm.reset();
    });
    effect(() => {
      const connectionId = this.store.connection()?.connectionId;
      if (connectionId === this.credentialsConnectionId) return;
      this.credentialsConnectionId = connectionId;
      this.activeTab.set('credentials');
      this.loginForm.reset();
      this.registrationForm.reset();
      this.registrationSubmitted.set(false);
      this.code.reset();
      this.manualTextInput.reset();
      this.registrationCodeForm.reset();
      this.registrationPhoneForm.reset();
      this.reconnectRequested.set(
        this.reconnectOnOpen() && this.store.connection()?.status === 'connected',
      );
    });
    effect(() => {
      const connection = this.store.connection();
      const page = this.accountPage();
      const key =
        connection && page
          ? [connection.workspaceId, connection.connectionId, page].join(':')
          : null;
      if (
        !key ||
        !page ||
        !connection ||
        !accountMatchesBrowserTarget(page, connection) ||
        this.pageStartedFor === key ||
        connection.status !== 'connected' ||
        !this.store.availabilityChecked() ||
        this.store.readOnly() ||
        !this.store.canStart()
      )
        return;
      this.pageStartedFor = key;
      untracked(() => void this.store.startAccountPage(page));
    });
    effect(() => {
      const sessionId = this.store.session()?.id;
      if (this.pointerGesture && sessionId !== this.pointerGesture.sessionId) this.resetPointer();
    });
    afterRenderEffect({
      write: () => {
        const shouldFocusBrowser = this.store.interactionRequired() || this.store.manualLogin();
        const sessionId = this.store.session()?.id;
        const preview = this.browserPreview()?.nativeElement;
        if (!shouldFocusBrowser) {
          this.focusedInteractionSessionId = null;
          return;
        }
        if (!sessionId || !preview || this.focusedInteractionSessionId === sessionId) return;
        this.focusedInteractionSessionId = sessionId;
        preview.focus({ preventScroll: true });
        preview.scrollIntoView({ block: 'nearest' });
      },
    });
  }

  async login(): Promise<void> {
    if (this.loginForm.invalid || !this.canSubmitLogin()) return;
    const credentials = this.loginForm.getRawValue();
    this.submitting.set(true);
    try {
      const pendingName = this.pendingAccountName();
      if (pendingName) {
        const connectionId = await this.accounts.createConnection(pendingName);
        if (!connectionId) return;
        if (this.accounts.selectedConnection()?.connectionId !== connectionId) return;
        this.connectionCreated.emit(connectionId);
      }
      this.loginForm.reset();
      await this.store.login(credentials);
      this.finishReauthentication();
    } finally {
      this.submitting.set(false);
      credentials.username = '';
      credentials.password = '';
    }
  }

  async register(): Promise<void> {
    this.registrationSubmitted.set(true);
    if (this.registrationForm.invalid || !this.canSubmitLogin()) return;
    const { username, email, password } = this.registrationForm.getRawValue();
    const details = {
      username: username.trim(),
      email: email.trim(),
      password,
      termsAccepted: true as const,
    };
    this.submitting.set(true);
    try {
      const pendingName = this.pendingAccountName();
      if (pendingName) {
        const connectionId = await this.accounts.createConnection(pendingName);
        if (!connectionId) return;
        if (this.accounts.selectedConnection()?.connectionId !== connectionId) return;
        this.connectionCreated.emit(connectionId);
      }
      this.registrationForm.reset();
      this.registrationSubmitted.set(false);
      await this.store.register(details);
    } finally {
      this.submitting.set(false);
      details.password = '';
    }
  }

  async verifyCode(): Promise<void> {
    if (this.code.invalid || !this.store.awaitingVerification()) return;
    const code = this.code.value;
    this.code.reset();
    await this.store.verifyCode(code);
  }

  closeSynchronization(): void {
    const setupId = this.cloudSetupId();
    const finished =
      this.completeCloudAutomatically() &&
      this.store.synchronizationOpen() &&
      this.store.cloudCompleted() &&
      !this.store.error() &&
      !this.accounts.mutationError() &&
      this.accounts.syncProgress()?.state === 'succeeded';
    this.store.closeSynchronization();
    if (finished && setupId) this.cloudSetupSynced.emit(setupId);
    else if (this.compact()) this.onboardingFinished.emit();
  }

  finishOnboarding(): void {
    if (this.store.synchronizationOpen()) {
      this.closeSynchronization();
      return;
    }
    const setupId = this.cloudSetupId();
    if (this.completeCloudAutomatically() && this.store.cloudCompleted() && setupId) {
      this.cloudSetupSynced.emit(setupId);
      return;
    }
    this.onboardingFinished.emit();
  }

  private finishReauthentication(): void {
    if (
      this.reconnectRequested() &&
      !this.store.session() &&
      !this.store.error() &&
      !this.store.busy() &&
      this.store.connection()?.status === 'connected'
    )
      this.reconnectRequested.set(false);
  }

  clickFrame(event: MouseEvent): void {
    // Zeigerklicks werden bereits beim Loslassen übertragen; Tastaturklicks bleiben nutzbar.
    if (event.detail !== 0 || this.pointerGesture) return;
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !this.store.canAct()) return;
    const rectangle = target.getBoundingClientRect();
    if (rectangle.width <= 0 || rectangle.height <= 0) return;
    void this.store.input({ kind: 'click', x: 0.5, y: 0.5 });
  }

  startPointer(event: PointerEvent): void {
    const target = event.currentTarget;
    const session = this.store.session();
    if (
      !(target instanceof HTMLElement) ||
      !session ||
      !this.store.canAct() ||
      this.store.readOnly() ||
      this.pointerGesture ||
      !event.isPrimary ||
      event.button !== 0
    )
      return;
    const rectangle = target.getBoundingClientRect();
    const start = this.pointerCoordinates(event, rectangle);
    if (!start) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId);
    this.pointerGesture = {
      sessionId: session.id,
      pointerId: event.pointerId,
      target,
      rectangle,
      startedAt: event.timeStamp,
      startX: event.clientX,
      startY: event.clientY,
      hasMoved: false,
      sampleIntervalMs: 32,
      points: [{ ...start, elapsedMs: 0 }],
    };
    this.pointerMessage.set(null);
    this.pointerPosition.set(start);
  }

  movePointer(event: PointerEvent): void {
    this.recordPointer(event);
  }

  async endPointer(event: PointerEvent): Promise<void> {
    const gesture = this.recordPointer(event, true);
    if (!gesture) return;
    this.resetPointer();
    if (!gesture.hasMoved) {
      const first = gesture.points[0];
      if (first) await this.store.input({ kind: 'click', x: first.x, y: first.y });
      return;
    }
    if (gesture.points.length < 2) return;
    if (!this.store.dragSupported()) {
      this.pointerMessage.set(
        'Die Ziehfunktion ist momentan nicht verfügbar. Bitte versuche es später erneut.',
      );
      return;
    }
    this.pointerMessage.set('Deine Ziehbewegung wird übertragen …');
    await this.store.input({ kind: 'drag', points: gesture.points });
    this.pointerMessage.set(null);
  }

  cancelPointer(event: PointerEvent): void {
    if (event.pointerId === this.pointerGesture?.pointerId) this.resetPointer();
  }

  private recordPointer(event: PointerEvent, isFinal = false): BrowserPointerGesture | null {
    const gesture = this.pointerGesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return null;
    if (!this.store.canAct() || this.store.session()?.id !== gesture.sessionId) {
      this.resetPointer();
      return null;
    }
    // Pointer Capture liefert auch Bewegungen außerhalb des Bildes. Sie dürfen
    // selbst zwischen zwei Messpunkten nie als Eingabe am Bildschirmrand ankommen.
    const current = gesture.target.getBoundingClientRect();
    const original = gesture.rectangle;
    const coordinates = this.pointerCoordinates(event, current);
    if (
      !coordinates ||
      current.left !== original.left ||
      current.top !== original.top ||
      current.width !== original.width ||
      current.height !== original.height ||
      event.getCoalescedEvents?.().some((point) => !this.pointerCoordinates(point, current))
    ) {
      this.resetPointer();
      this.pointerMessage.set('Bewegung abgebrochen. Ziehe bitte innerhalb des Browserbilds.');
      return null;
    }
    const elapsedMs = Math.floor(event.timeStamp - gesture.startedAt);
    if (elapsedMs > 15_000 || elapsedMs < 0) {
      this.resetPointer();
      this.pointerMessage.set(
        'Die Bewegung wurde abgebrochen. Bitte ziehe erneut und lasse innerhalb von 15 Sekunden los.',
      );
      return null;
    }
    gesture.hasMoved ||=
      Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) >= 3;
    this.pointerPosition.set(coordinates);
    const previous = gesture.points.at(-1);
    if (isFinal && previous && elapsedMs === previous.elapsedMs && gesture.points.length > 1)
      gesture.points[gesture.points.length - 1] = { ...coordinates, elapsedMs };
    if (
      !previous ||
      elapsedMs <= previous.elapsedMs ||
      (!isFinal && elapsedMs - previous.elapsedMs < gesture.sampleIntervalMs)
    )
      return gesture;
    // Bei langen Gesten behalten wir nur echte Messpunkte, ohne zusätzliche Positionen zu erzeugen.
    if (gesture.points.length >= 127) {
      gesture.points = gesture.points.filter((_, index) => index % 2 === 0);
      gesture.sampleIntervalMs *= 2;
    }
    gesture.points.push({ ...coordinates, elapsedMs });
    return gesture;
  }

  private pointerCoordinates(event: PointerEvent, rectangle: DOMRect) {
    const x = (event.clientX - rectangle.left) / rectangle.width;
    const y = (event.clientY - rectangle.top) / rectangle.height;
    if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) return null;
    const normalize = (coordinate: number) =>
      Math.min(0.999999, Math.round(coordinate * 1_000_000) / 1_000_000);
    return { x: normalize(x), y: normalize(y) };
  }

  private resetPointer(): void {
    const gesture = this.pointerGesture;
    this.pointerGesture = null;
    this.pointerPosition.set(null);
    if (gesture?.target.hasPointerCapture(gesture.pointerId))
      gesture.target.releasePointerCapture(gesture.pointerId);
  }

  sendManualText(): void {
    const value = this.manualTextInput.value;
    if (!value || value.length > 256) return;
    this.manualTextInput.reset('');
    void this.store.input({ kind: 'type', value });
  }

  sendKey(key: 'Enter' | 'Tab' | 'Escape' | 'Backspace'): void {
    void this.store.input({ kind: 'press', key });
  }

  async finishAccountPage(): Promise<void> {
    if (await this.store.finishAccountPage()) this.accountPageFinished.emit();
  }

  async sendRegistrationCode(): Promise<void> {
    if (this.registrationCodeForm.invalid) return;
    const code = this.registrationCodeForm.controls.code.value.trim();
    if (await this.store.submitRegistrationStep('code', code)) this.registrationCodeForm.reset();
  }

  async sendRegistrationPhoneNumber(): Promise<void> {
    if (this.registrationPhoneForm.invalid) return;
    const phoneNumber = nationalPhoneNumber(this.registrationPhoneForm.controls.phoneNumber.value);
    if (!phoneNumber) return;
    if (await this.store.submitRegistrationStep('phone_number', phoneNumber))
      this.registrationPhoneForm.reset();
  }

  async openManualBrowser(): Promise<void> {
    this.activeTab.set('browser');
    this.loginForm.reset();
    this.code.reset();
    this.manualTextInput.reset();
    await this.store.startManualLogin();
  }
}

/**
 * Vinted wählt die deutsche Vorwahl selbst und erwartet im Feld nur die Ziffern danach.
 * Eine eingegebene +49/0049 oder die führende 0 der Inlandsnummer fällt deshalb weg.
 */
export function nationalPhoneNumber(value: string): string | null {
  const digits = value
    .trim()
    .replace(/^(\+|00)49/, '')
    .replace(/\D/g, '')
    .replace(/^0/, '');
  return /^[0-9]{5,15}$/.test(digits) ? digits : null;
}
