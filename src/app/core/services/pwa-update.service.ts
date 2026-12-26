import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { ChildrenOutletContexts } from '@angular/router';
import { UnsavedEntryLockService } from './unsaved-entry-lock.service';
import { hasOpenEntry } from '../guards/unsaved-entry.guard';

type UpdateResult = 'applied' | 'blocked' | 'failed';

/** Grenze für eine einzelne Netzwerkprüfung; mobil startet der Worker oft verzögert. */
const updateCheckTimeout = 15_000;
const installationTimeout = 45_000;
/** Liegt bereits eine fertige Version bereit, wartet der Klick nicht auf ein langsames Netz. */
const preparedUpdateCheckTimeout = 4_000;
const versionCache = 'flipbase-pwa-versions';
const nextBuildKey = '/__pwa_next_build';
/**
 * Kurze Ausfälle, etwa der Containerwechsel beim Ausliefern, werden still
 * wiederholt. Erst wenn auch diese Versuche scheitern, erscheint ein Hinweis.
 */
const updateCheckRetryDelays = [3_000, 7_000];
interface UpdateBarrier {
  attemptId: string;
  buildId: string;
  worker: ServiceWorker;
}

@Injectable({ providedIn: 'root' })
export class PwaUpdateService {
  private readonly contextLock = inject(UnsavedEntryLockService);
  private readonly contexts = inject(ChildrenOutletContexts, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  readonly startupPending = signal(!!document.getElementById('app-startup'));
  readonly updateAvailable = signal(false);
  readonly isApplying = signal(false);
  readonly message = signal('');
  readonly availableVersion = signal('');
  readonly checkingForUpdate = signal(false);
  readonly checkError = signal('');
  private registration: ServiceWorkerRegistration | null = null;
  private targetBuild = '';
  private activeBuild = '';
  private activeStatusKnown = false;
  /** Bisheriger Worker, der einen fertig geladenen neuen Bau schon selbst öffnen kann. */
  private preparedBuildOpener: ServiceWorker | null = null;
  /** Bau des bisherigen Workers, wenn diese Ansicht schon mit dessen Nachfolger läuft. */
  private supersededBuild = '';
  private handoverAttemptId = '';
  private targetVersion = '';
  private activeVersion = '';
  private reloading = false;
  private targetWorker: ServiceWorker | null = null;
  private readonly synchronizedWorkers = new WeakSet<ServiceWorker>();
  private activationAttemptId = '';
  private activationWorker: ServiceWorker | null = null;
  private activationConfirmed = false;
  private barrier: UpdateBarrier | null = null;
  private completion: ((result: UpdateResult) => void) | null = null;
  private initiator = false;
  private lastUpdateCheck = 0;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private autoReloaded = false;
  private checkInFlight: Promise<void> | null = null;
  private waitingForBuild: (() => void) | null = null;
  private checkAbort: AbortController | null = null;
  private registrationRecovery: (() => Promise<void>) | null = null;
  private readonly entryRevision = signal(0);
  private lastSynchronizationProbe = 0;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly editedControls = new Map<HTMLElement, string>();

  constructor() {
    if (this.startupPending()) {
      // Nach höchstens drei Sekunden die vorhandene lauffähige Version freigeben.
      // Ein bereits verbindlich begonnener Wechsel behält dagegen seine Ansicht.
      this.startupTimer = setTimeout(() => {
        if (!this.isApplying()) this.finishStartup();
      }, 3000);
      this.destroyRef.onDestroy(() => {
        if (this.startupTimer) clearTimeout(this.startupTimer);
      });
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const receive = (event: MessageEvent) => {
        try {
          this.receiveMessage(event);
        } catch {
          this.message.set('Der Update-Dienst wurde unterbrochen. Bitte versuche es erneut.');
          this.complete('failed');
          this.releaseBarrier();
          this.finishStartup();
        }
      };
      const changed = () => {
        this.activeBuild = '';
        this.activeStatusKnown = false;
        if (this.initiator && (this.barrier || this.activationWorker)) {
          this.queryWorker(navigator.serviceWorker.controller, 'PWA_ACTIVE_QUERY');
        } else {
          // Ein anderes Fenster kann während unserer letzten Prüfung wechseln.
          // Die Bestätigung dieses Fensters bleibt bis zur Antwort gültig.
          if (!this.isApplying()) this.releaseBarrier();
          this.bindDocument();
          this.inspectWaitingWorker();
        }
      };
      navigator.serviceWorker.addEventListener('message', receive);
      navigator.serviceWorker.addEventListener('controllerchange', changed);
      const focused = () => void this.checkForUpdate({ force: true });
      const restored = () => this.resume();
      window.addEventListener('focus', focused);
      window.addEventListener('online', focused);
      window.addEventListener('pageshow', restored);
      const updateTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && navigator.onLine) void this.checkForUpdate();
      }, 60_000);
      // Ältere Formulare ohne Routenschutz während eines Updatehinweises mitprüfen.
      const entryTimer = setInterval(() => {
        const waitingIsCurrent =
          !!this.targetBuild &&
          this.targetBuild === document.documentElement.dataset['flipbaseBuild'] &&
          this.registration?.waiting === this.targetWorker;
        if (this.updateAvailable() || this.checkingForUpdate() || waitingIsCurrent)
          this.entryRevision.update((value) => value + 1);
        // Eine kurz beschäftigte Ansicht darf die Übernahme ihres bereits
        // geladenen Baus nicht bis zum nächsten Fokuswechsel liegenlassen.
        if (
          waitingIsCurrent &&
          !this.reloading &&
          !this.isApplying() &&
          this.isSafe() &&
          Date.now() - this.lastSynchronizationProbe >= 5000
        ) {
          this.lastSynchronizationProbe = Date.now();
          this.inspectWaitingWorker();
        }
        // Eingaben melden sich zusätzlich sofort über focusin/input/change.
      }, 1000);
      this.destroyRef.onDestroy(() => {
        navigator.serviceWorker.removeEventListener('message', receive);
        navigator.serviceWorker.removeEventListener('controllerchange', changed);
        window.removeEventListener('focus', focused);
        window.removeEventListener('online', focused);
        window.removeEventListener('pageshow', restored);
        clearInterval(updateTimer);
        clearInterval(entryTimer);
      });
    }
    if (typeof document !== 'undefined') {
      const trackEntry = (event: Event) => {
        const element = event.target;
        if (!(element instanceof HTMLElement) || element.closest('[data-pwa-update-screen]'))
          return;
        const angularControl = element.closest('.ng-pristine, .ng-dirty, .ng-pending');
        if (
          angularControl &&
          (angularControl === element || angularControl.tagName.startsWith('APP-'))
        )
          return;
        const value = this.controlValue(element);
        if (value === null) return;
        if (!this.editedControls.has(element)) {
          const original =
            event.type === 'focusin'
              ? value
              : element instanceof HTMLInputElement
                ? ['checkbox', 'radio'].includes(element.type)
                  ? String(element.defaultChecked)
                  : element.defaultValue
                : element instanceof HTMLTextAreaElement
                  ? element.defaultValue
                  : '';
          this.editedControls.set(element, original);
        }
        this.entryRevision.update((revision) => revision + 1);
      };
      for (const name of ['focusin', 'input', 'change'])
        document.addEventListener(name, trackEntry, true);
      this.destroyRef.onDestroy(() => {
        for (const name of ['focusin', 'input', 'change'])
          document.removeEventListener(name, trackEntry, true);
        this.editedControls.clear();
      });
      const preventEdit = (event: Event) => {
        if (!this.barrier) return;
        // Zwischen Zustimmung und Aktivierung darf kein neues Edit beginnen.
        event.preventDefault();
        event.stopImmediatePropagation();
        // Die Updatefläche enthält keine Eingaben. Weitere Berührungen bleiben
        // gesperrt, dürfen die laufende Aktualisierung aber nicht widerrufen.
        if (
          ['pointerdown', 'click', 'keydown'].includes(event.type) &&
          event.target instanceof Element &&
          event.target.closest('[data-pwa-update-screen]')
        )
          return;
        this.revokeBarrier();
      };
      const edits = ['beforeinput', 'pointerdown', 'keydown', 'click', 'submit'];
      for (const name of edits) document.addEventListener(name, preventEdit, true);
      const resume = () => {
        if (document.visibilityState === 'visible') this.resume();
      };
      document.addEventListener('visibilitychange', resume);
      this.destroyRef.onDestroy(() => {
        for (const name of edits) document.removeEventListener(name, preventEdit, true);
        document.removeEventListener('visibilitychange', resume);
      });
    }
    effect(() => {
      const safe = this.isSafe();
      if (!safe && this.barrier) this.revokeBarrier();
    });
    this.destroyRef.onDestroy(() => {
      this.checkAbort?.abort();
      this.waitingForBuild?.();
      this.complete('failed');
      this.releaseBarrier();
    });
  }

  connect(registration: ServiceWorkerRegistration): void {
    if (this.registration === registration) return;
    this.registration = registration;
    const inspect = () => this.inspectWaitingWorker();
    const found = () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', inspect);
      this.destroyRef.onDestroy(() => installing.removeEventListener('statechange', inspect));
    };
    registration.addEventListener('updatefound', found);
    this.destroyRef.onDestroy(() => registration.removeEventListener('updatefound', found));
    found();
    inspect();
    // Ohne aktiven Worker kam diese Seite gerade frisch vom Server. Es gibt noch keinen
    // älteren Stand abzulösen, deshalb installiert der Worker im Hintergrund weiter.
    if (!registration.active && !navigator.serviceWorker?.controller) this.finishStartup();
    void this.checkForUpdate({ force: true });
  }

  setRegistrationRecovery(recover: () => Promise<void>): void {
    this.registrationRecovery = recover;
  }

  reportRegistrationFailure(): void {
    this.checkError.set(
      'Der Update-Dienst konnte nicht gestartet werden. Bitte prüfe Deine Verbindung und versuche es erneut.',
    );
  }

  private inspectWaitingWorker(): void {
    if (this.reloading) return;
    if (this.initiator && this.barrier) {
      this.queryWorker(navigator.serviceWorker?.controller, 'PWA_ACTIVE_QUERY');
      return;
    }
    const waiting = this.registration?.waiting ?? null;
    if (waiting !== this.targetWorker) {
      this.targetWorker = waiting;
      this.targetBuild = '';
      this.targetVersion = '';
      this.refreshOffer();
      this.message.set('');
    }
    this.queryWorker(waiting, 'PWA_UPDATE_QUERY');
    this.bindDocument();
    this.queryWorker(navigator.serviceWorker?.controller, 'PWA_ACTIVE_QUERY');
  }

  private queryWorker(worker: ServiceWorker | null | undefined, type: string): void {
    try {
      worker?.postMessage({ type });
    } catch {
      // Ein nach der Hintergrundpause beendeter Worker darf die anschließende
      // Netzwerkprüfung nicht abbrechen. Deren Fehler erhält einen sichtbaren Hinweis.
    }
  }

  private refreshOffer(): void {
    const waitingUpdate = this.isDifferentBuild(this.targetBuild);
    // Eine bereits aktuelle HTML-Ansicht übernimmt nur ihren eigenen Worker.
    // Dessen alter Controller ist während dieser Übergabe keine neue Version.
    const waitingIsCurrent =
      !!this.targetBuild && this.targetBuild === document.documentElement.dataset['flipbaseBuild'];
    if (waitingIsCurrent && this.isDifferentBuild(this.activeBuild))
      this.supersededBuild = this.activeBuild;
    const activeUpdate = !waitingIsCurrent && this.hasNewerActiveBuild();
    this.updateAvailable.set(!this.reloading && (waitingUpdate || activeUpdate));
    this.availableVersion.set(
      waitingUpdate ? this.targetVersion : activeUpdate ? this.activeVersion : '',
    );
    if (!this.isPreparingBuild()) this.waitingForBuild?.();
  }

  private hasNewerActiveBuild(): boolean {
    // Solange der wartende Worker seinen Bau nicht genannt hat, ist die Reihenfolge offen.
    const orderUnknown = !!this.registration?.waiting && !this.targetBuild;
    return (
      !orderUnknown &&
      this.activeBuild !== this.supersededBuild &&
      this.isDifferentBuild(this.activeBuild)
    );
  }

  private isPreparingBuild(): boolean {
    if (this.registration?.installing) return true;
    const waiting = this.registration?.waiting;
    if (waiting) return waiting !== this.targetWorker || !this.targetBuild;
    return !!navigator.serviceWorker?.controller && !this.activeStatusKnown;
  }

  private readVersion(value: unknown): string {
    return typeof value === 'string' &&
      value.length <= 80 &&
      /^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(value)
      ? value
      : '';
  }

  private isDifferentBuild(buildId: string): boolean {
    return (
      /^[a-f0-9]{64}$/.test(buildId) &&
      buildId !== document.documentElement.dataset['flipbaseBuild']
    );
  }

  hasOpenChanges(): boolean {
    this.entryRevision();
    let changedControl = false;
    for (const [element, original] of this.editedControls) {
      if (!element.isConnected) this.editedControls.delete(element);
      else if (this.controlValue(element) !== original) changedControl = true;
    }
    let hasEntryState = false;
    let contexts = this.contexts;
    while (contexts) {
      const context = contexts.getContext('primary');
      if (!context) break;
      if (context.outlet?.isActivated) {
        const component = context.outlet.component as {
          hasUnsavedChanges?: unknown;
          isSaving?: unknown;
        };
        if (
          typeof component.hasUnsavedChanges === 'function' &&
          typeof component.isSaving === 'function'
        )
          hasEntryState = true;
      }
      contexts = context.children;
    }
    return (
      (hasEntryState
        ? (this.contextLock.operationLocked?.() ?? this.contextLock.locked())
        : this.contextLock.locked()) ||
      hasOpenEntry(this.contexts) ||
      changedControl ||
      Array.from(
        document.querySelectorAll(
          '.ng-dirty, .ng-pending, [aria-busy="true"], [data-update-draft="true"], [data-update-unsaved="true"]',
        ),
      ).some((element) => !element.closest('[data-pwa-update-screen]'))
    );
  }

  private controlValue(element: HTMLElement): string | null {
    if (element instanceof HTMLInputElement) {
      if (['button', 'submit', 'reset', 'hidden', 'search'].includes(element.type)) return null;
      return ['checkbox', 'radio'].includes(element.type) ? String(element.checked) : element.value;
    }
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)
      return element.value;
    return element.isContentEditable ? (element.textContent ?? '') : null;
  }

  private isSafe(): boolean {
    return !this.hasOpenChanges();
  }

  private resume(): void {
    void this.checkForUpdate({ force: true });
  }

  private bindDocument(): void {
    const clientBuildId = document.documentElement.dataset['flipbaseBuild'];
    if (!/^[a-f0-9]{64}$/.test(clientBuildId ?? '')) return;
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'PWA_BIND_CLIENT', clientBuildId });
    } catch {
      // Ein beendeter Worker wird bei der nächsten Rückkehr neu angesprochen.
    }
  }

  finishStartup(): void {
    if (!this.startupPending()) return;
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
    this.startupPending.set(false);
    try {
      if (
        sessionStorage.getItem('flipbase_update_target') ===
        document.documentElement.dataset['flipbaseBuild']
      )
        sessionStorage.removeItem('flipbase_update_target');
    } catch {
      // Die Startfreigabe benötigt keinen schreibbaren Browserspeicher.
    }
    window.dispatchEvent(new Event('flipbase:updates-ready'));
  }

  private settleStartup(): void {
    if (!this.startupPending() || this.isApplying()) return;
    if (!this.isSafe()) return this.finishStartup();
    // Beim Start kann bereits eine Zwischenversion warten, während der Browser
    // noch die aktuelle Veröffentlichung sucht oder installiert.
    if (this.checkInFlight || this.checkingForUpdate() || this.isPreparingBuild()) return;
    if (this.targetBuild && !this.isDifferentBuild(this.targetBuild)) {
      // Diese Ansicht läuft schon mit dem neuen Bau; die Übernahme des Workers braucht keinen Start.
      this.finishStartup();
    } else if (this.targetBuild) {
      if (!this.reserveAutomaticReload(this.targetBuild)) return this.finishStartup();
      window.dispatchEvent(new Event('flipbase:startup-updating'));
      void this.activatePreparedUpdate().then((result) => {
        if (result !== 'applied') this.finishStartup();
      });
    } else if (!this.registration?.waiting) {
      if (this.hasNewerActiveBuild() && this.reserveAutomaticReload(this.activeBuild)) {
        window.dispatchEvent(new Event('flipbase:startup-updating'));
        void this.activatePreparedUpdate();
      } else {
        this.finishStartup();
      }
    }
  }

  private reserveAutomaticReload(build: string): boolean {
    if (this.autoReloaded) return false;
    this.autoReloaded = true;
    try {
      const previous = sessionStorage.getItem('flipbase_update_target');
      if (previous) {
        // Ein automatischer Versuch wird erst nach einem erfolgreichen Start
        // freigegeben, nicht durch eine weitere Antwort desselben Workers.
        return false;
      }
      sessionStorage.setItem('flipbase_update_target', build);
      return true;
    } catch {
      return false;
    }
  }

  private finishHandover(): void {
    const target = this.barrier?.buildId ?? this.targetBuild;
    this.complete('applied');
    this.releaseBarrier(true);
    this.reloadInto(target);
  }

  checkForUpdate(options: { force?: boolean; showScreen?: boolean } = {}): Promise<void> {
    if (this.initiator || this.reloading) return Promise.resolve();
    this.inspectWaitingWorker();
    if (this.checkInFlight) {
      return this.checkInFlight;
    }
    const now = Date.now();
    if (
      (!this.registration && !this.registrationRecovery) ||
      (!options.force && now - this.lastUpdateCheck < 60_000)
    )
      return Promise.resolve();
    if (!navigator.onLine) {
      this.checkError.set(
        'Du bist offline. Die Updateprüfung startet wieder, sobald Du online bist.',
      );
      return Promise.resolve();
    }
    this.lastUpdateCheck = now;
    this.checkError.set('');
    this.checkingForUpdate.set(true);
    const abort = new AbortController();
    this.checkAbort = abort;
    this.checkInFlight = (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await this.runUpdateCheck(options, abort.signal);
          return;
        } catch (error) {
          const delay = updateCheckRetryDelays[attempt];
          if (abort.signal.aborted) return;
          if (delay === undefined || !navigator.onLine) throw error;
          await this.waitForRetry(delay, abort.signal);
          if (abort.signal.aborted) return;
        }
      }
    })()
      .catch(() => {
        this.checkError.set(
          navigator.onLine
            ? 'Die Updateprüfung konnte nicht abgeschlossen werden. Bitte versuche es erneut.'
            : 'Du bist offline. Die Updateprüfung startet wieder, sobald Du online bist.',
        );
      })
      .finally(() => {
        abort.abort();
        this.checkAbort = null;
        this.checkingForUpdate.set(false);
        this.checkInFlight = null;
        this.settleStartup();
      });
    return this.checkInFlight;
  }

  private waitForRetry(delay: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, delay);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }

  private async runUpdateCheck(options: { force?: boolean }, signal: AbortSignal): Promise<void> {
    // Nur die Netzwerkprüfung begrenzen. Die anschließende Installation kann
    // mobil länger dauern und wird unabhängig über updatefound/statechange erkannt.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve, reject) => {
      timeout = setTimeout(() => {
        const installing = this.registration?.installing;
        // update() kann bis zum Installationsende offenbleiben. Ein ladender
        // oder wartender Worker bestätigt bereits die erfolgreiche Netzwerkprüfung.
        if (
          installing?.state === 'installing' ||
          installing?.state === 'installed' ||
          this.registration?.waiting?.state === 'installed'
        ) {
          resolve();
        } else {
          reject(new Error('Updateprüfung ohne Antwort'));
        }
      }, updateCheckTimeout);
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    const inspect = async () => {
      if (!this.registration) await this.registrationRecovery?.();
      if (signal.aborted) return;
      if (!this.registration) throw new Error('Update-Dienst nicht erreichbar');
      // Nach einer Wiederherstellung den aktuellen Browser-Verweis verwenden.
      const current = options.force
        ? await navigator.serviceWorker.getRegistration?.('/')
        : undefined;
      if (signal.aborted) return;
      if (current && current !== this.registration) this.connect(current);
      const registration = this.registration!;
      await registration.update();
      if (!signal.aborted) this.inspectWaitingWorker();
    };
    try {
      await Promise.race([inspect(), limit]);
    } finally {
      clearTimeout(timeout);
    }
  }

  async applyUpdate(): Promise<UpdateResult> {
    if (this.isApplying() || this.reloading) return 'blocked';
    if (!this.isSafe()) {
      this.message.set('Speichere oder verwerfe zuerst deine offenen Änderungen.');
      return 'blocked';
    }
    if (!this.updateAvailable()) return this.updateNotReady();

    // Zwischen Anzeige und Bestätigung können weitere Versionen erscheinen.
    // Die Zustimmung gilt für den letzten vollständig installierten Stand.
    this.isApplying.set(true);
    try {
      const check = this.checkForUpdate({ force: true });
      if (this.canOpenPreparedBuild() && this.hasPreparedBuild())
        await this.waitAtMost(check, preparedUpdateCheckTimeout);
      else await check;
      if (!this.destroyRef.destroyed && this.isPreparingBuild()) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, installationTimeout);
          this.waitingForBuild = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      if (this.destroyRef.destroyed) return 'blocked';
      if (this.isPreparingBuild()) return this.updateNotReady();
      return await this.activatePreparedUpdate();
    } finally {
      this.waitingForBuild = null;
      if (!this.reloading) this.isApplying.set(false);
    }
  }

  private canOpenPreparedBuild(): boolean {
    return (
      !!this.preparedBuildOpener && this.preparedBuildOpener === navigator.serviceWorker?.controller
    );
  }

  private hasPreparedBuild(): boolean {
    const waiting = this.registration?.waiting;
    return !!waiting && waiting === this.targetWorker && this.isDifferentBuild(this.targetBuild);
  }

  private async waitAtMost(task: Promise<unknown>, limit: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, limit)));
    try {
      await Promise.race([task, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Öffnet den vollständig geladenen neuen Bau, ohne auf die Aktivierung seines Workers zu warten.
   * Der bisherige Worker kann diese durch eine offene Anfrage beliebig lange aufhalten.
   */
  private async openPreparedBuild(): Promise<boolean> {
    const build = this.targetBuild;
    this.isApplying.set(true);
    try {
      const marked = (async () => {
        const cache = await caches.open(versionCache);
        await cache.put(
          nextBuildKey,
          new Response(JSON.stringify({ from: this.activeBuild, to: build, at: Date.now() })),
        );
      })();
      let stored = false;
      await this.waitAtMost(
        marked.then(() => (stored = true)),
        2_000,
      );
      if (!stored || !this.isSafe() || this.destroyRef.destroyed) return false;
    } catch {
      return false;
    }
    this.reloadInto(build);
    return true;
  }

  private reloadInto(build: string): void {
    this.reloading = true;
    this.updateAvailable.set(false);
    this.isApplying.set(true);
    try {
      sessionStorage.setItem('flipbase_update_target', build);
    } catch {
      /* Kein automatischer weiterer Versuch. */
    }
    window.location.reload();
  }

  /** Die Ansicht zeigt bereits diesen Bau. Sein Worker übernimmt still, ohne Sperre oder Neuladen. */
  private adoptWorker(worker: ServiceWorker): void {
    this.synchronizedWorkers.add(worker);
    this.handoverAttemptId = crypto.randomUUID();
    try {
      worker.postMessage({
        type: 'ACTIVATE_UPDATE',
        buildId: this.targetBuild,
        attemptId: this.handoverAttemptId,
      });
    } catch {
      this.synchronizedWorkers.delete(worker);
    }
  }

  private answerHandover(worker: ServiceWorker, message: Record<string, unknown>): void {
    const reply =
      message['type'] === 'PWA_PREPARE_UPDATE'
        ? 'PWA_UPDATE_ACK'
        : message['type'] === 'PWA_COMMIT_UPDATE'
          ? 'PWA_UPDATE_COMMIT_ACK'
          : '';
    if (reply)
      worker.postMessage({
        type: reply,
        buildId: message['buildId'],
        attemptId: message['attemptId'],
        clientBuildId: document.documentElement.dataset['flipbaseBuild'],
        safe: true,
      });
    else if (message['type'] === 'PWA_UPDATE_RESULT' && message['result'] !== 'applied')
      this.synchronizedWorkers.delete(worker);
  }

  private updateNotReady(): UpdateResult {
    this.inspectWaitingWorker();
    const message = 'Die Aktualisierung wird noch vorbereitet. Bitte versuche es erneut.';
    this.message.set(message);
    if (!this.updateAvailable()) this.checkError.set(message);
    return 'failed';
  }

  private async activatePreparedUpdate(): Promise<UpdateResult> {
    if (this.reloading) return 'blocked';
    if (!this.isSafe()) {
      this.message.set('Speichere oder verwerfe zuerst deine offenen Änderungen.');
      return 'blocked';
    }
    const waiting = this.registration?.waiting;
    if (this.completion) return 'blocked';
    // Andere Tabs können den Worker bereits aktiviert haben. Dieses Dokument
    // darf erst nach seiner eigenen Eingabeprüfung auf den neuen Bau wechseln.
    if (!waiting && this.hasNewerActiveBuild()) {
      this.reloadInto(this.activeBuild);
      return 'applied';
    }
    if (!waiting || waiting !== this.targetWorker || !/^[a-f0-9]{64}$/.test(this.targetBuild))
      return this.updateNotReady();
    if (this.canOpenPreparedBuild() && (await this.openPreparedBuild())) return 'applied';
    if (!this.isSafe()) {
      this.message.set('Speichere oder verwerfe zuerst deine offenen Änderungen.');
      this.isApplying.set(false);
      return 'blocked';
    }
    this.initiator = true;
    this.activationWorker = waiting;
    this.activationAttemptId = crypto.randomUUID();
    this.isApplying.set(true);
    this.message.set('Deine neue Version wird geöffnet …');
    if (this.startupTimer) clearTimeout(this.startupTimer);
    return new Promise((resolve) => {
      this.completion = resolve;
      const sendActivation = () => {
        waiting.postMessage({
          type: 'ACTIVATE_UPDATE',
          buildId: this.targetBuild,
          attemptId: this.activationAttemptId,
        });
      };
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (!this.initiator || this.barrier || this.reloading) return;
        if (
          this.registration?.active === waiting ||
          navigator.serviceWorker.controller === waiting
        ) {
          this.queryWorker(navigator.serviceWorker.controller ?? waiting, 'PWA_ACTIVE_QUERY');
          return;
        }
        if (this.registration?.waiting === waiting) {
          this.activationAttemptId = crypto.randomUUID();
          try {
            sendActivation();
          } catch {
            /* Der reguläre 8-Sekunden-Ablauf meldet einen abgebrochenen Worker. */
          }
        }
      }, 2500);
      this.releaseTimer = setTimeout(() => {
        const activeTarget = this.barrier?.worker ?? this.activationWorker;
        if (
          this.initiator &&
          activeTarget &&
          (this.activationConfirmed ||
            this.registration?.active === activeTarget ||
            navigator.serviceWorker.controller === activeTarget) &&
          this.isSafe()
        ) {
          this.finishHandover();
          return;
        }
        this.revokeBarrier();
        this.message.set('Die Aktualisierung hat nicht geantwortet. Bitte versuche es erneut.');
        this.complete('failed');
        this.releaseBarrier();
      }, 8000);
      try {
        sendActivation();
      } catch {
        this.message.set('Der Update-Dienst wurde unterbrochen. Bitte versuche es erneut.');
        this.complete('failed');
        this.releaseBarrier();
        this.finishStartup();
      }
    });
  }

  private receiveMessage(event: MessageEvent): void {
    if (this.reloading) return;
    const payload: unknown = event.data;
    if (!payload || typeof payload !== 'object') return;
    const message = payload as Record<string, unknown>;
    if (
      message['type'] === 'PWA_ACTIVE_STATUS' &&
      navigator.serviceWorker.controller &&
      event.source === navigator.serviceWorker.controller &&
      typeof message['buildId'] === 'string' &&
      /^[a-f0-9]{64}$/.test(message['buildId'])
    ) {
      this.activeBuild = message['buildId'];
      this.activeStatusKnown = true;
      if (this.activeBuild !== this.supersededBuild) this.supersededBuild = '';
      this.preparedBuildOpener =
        message['opensPreparedBuild'] === true ? navigator.serviceWorker.controller : null;
      this.activeVersion = this.readVersion(message['version']);
      const expectedBuild =
        this.barrier?.buildId ?? (this.activationWorker ? this.targetBuild : '');
      if (this.initiator && expectedBuild && this.activeBuild === expectedBuild) {
        if (this.isSafe()) this.finishHandover();
        else {
          this.complete('blocked');
          this.releaseBarrier();
          this.finishStartup();
        }
        return;
      }
      this.refreshOffer();
      this.settleStartup();
      return;
    }
    const worker = this.barrier?.worker ?? this.activationWorker ?? this.registration?.waiting;
    if (!worker || event.source !== worker || typeof message['buildId'] !== 'string') return;
    if (message['type'] === 'PWA_WAITING_STATUS') {
      if (!/^[a-f0-9]{64}$/.test(message['buildId'])) return;
      this.targetBuild = message['buildId'];
      this.targetVersion = this.readVersion(message['version']);
      const isCurrentBuild = this.targetBuild === document.documentElement.dataset['flipbaseBuild'];
      this.refreshOffer();
      this.settleStartup();
      // Der bisherige Netzwerk-Worker kann bereits diese HTML-Version geladen haben.
      // Nur die Eingaben dieses Dokuments prüfen; andere Fenster behalten ihren Bau.
      if (
        isCurrentBuild &&
        !this.isApplying() &&
        !this.registration?.installing &&
        !this.synchronizedWorkers.has(worker) &&
        this.isSafe()
      )
        this.adoptWorker(worker);
      return;
    }
    if (typeof message['attemptId'] !== 'string') return;
    const attemptId = message['attemptId'];
    const buildId = message['buildId'];
    if (attemptId === this.handoverAttemptId) return this.answerHandover(worker, message);
    if (message['type'] === 'PWA_PREPARE_UPDATE') {
      // Fremde beziehungsweise alte globale Versuche dürfen dieses Dokument
      // niemals sperren. Nur der eigene bewusste Wechsel bestätigt Eingabesicherheit.
      if (!this.initiator || attemptId !== this.activationAttemptId) {
        worker.postMessage({
          type: 'PWA_UPDATE_ACK',
          buildId,
          attemptId,
          clientBuildId: document.documentElement.dataset['flipbaseBuild'],
          safe: this.isSafe(),
        });
        return;
      }
      const clientBuildId = document.documentElement.dataset['flipbaseBuild'] ?? '';
      const safe = this.isSafe() && /^[a-f0-9]{64}$/.test(clientBuildId);
      if (this.retryTimer) {
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }
      if (safe) {
        this.barrier = { attemptId, buildId, worker };
        this.isApplying.set(true);
        if (!this.releaseTimer)
          this.releaseTimer = setTimeout(() => {
            this.revokeBarrier();
            this.complete('failed');
            this.releaseBarrier();
          }, 8000);
      }
      worker.postMessage({ type: 'PWA_UPDATE_ACK', buildId, attemptId, clientBuildId, safe });
    } else if (this.barrier?.attemptId === attemptId && this.barrier.buildId === buildId) {
      if (message['type'] === 'PWA_COMMIT_UPDATE')
        worker.postMessage({
          type: 'PWA_UPDATE_COMMIT_ACK',
          buildId,
          attemptId,
          clientBuildId: document.documentElement.dataset['flipbaseBuild'],
          safe: this.isSafe(),
        });
      if (message['type'] === 'PWA_UPDATE_RESULT' && message['result'] === 'applied') {
        this.activationConfirmed = true;
        if (navigator.serviceWorker.controller === this.barrier.worker) {
          this.queryWorker(navigator.serviceWorker.controller, 'PWA_ACTIVE_QUERY');
        } else if (typeof this.barrier.worker.addEventListener === 'function') {
          const appliedWorker = this.barrier.worker;
          const onStateChange = () => {
            if (appliedWorker.state !== 'activated') return;
            appliedWorker.removeEventListener('statechange', onStateChange);
            if (!this.reloading && this.initiator && this.barrier?.worker === appliedWorker) {
              this.queryWorker(
                navigator.serviceWorker.controller ?? appliedWorker,
                'PWA_ACTIVE_QUERY',
              );
            }
          };
          appliedWorker.addEventListener('statechange', onStateChange);
        }
        // Nach bestätigtem skipWaiting den Fallback straffen, falls ein mobiler Browser
        // controllerchange verzögert oder verschluckt.
        if (this.releaseTimer) clearTimeout(this.releaseTimer);
        this.releaseTimer = setTimeout(() => {
          if (!this.reloading && this.initiator && this.barrier && this.isSafe()) {
            this.finishHandover();
          } else {
            this.revokeBarrier();
            this.message.set('Die Aktualisierung hat nicht geantwortet. Bitte versuche es erneut.');
            this.complete('failed');
            this.releaseBarrier();
          }
        }, 4000);
        return;
      }
      if (message['type'] === 'PWA_UPDATE_RESULT' && message['result'] !== 'applied') {
        this.message.set(
          message['reason'] === 'storage'
            ? 'Die App-Dateien konnten nicht sicher zugeordnet werden. Bitte versuche es erneut.'
            : 'Der Versionswechsel konnte nicht abgeschlossen werden. Bitte versuche es erneut.',
        );
        this.complete('blocked');
        this.releaseBarrier();
      }
    } else if (
      message['type'] === 'PWA_UPDATE_RESULT' &&
      this.initiator &&
      attemptId === this.activationAttemptId &&
      buildId === this.targetBuild &&
      message['result'] !== 'applied'
    ) {
      this.message.set(
        message['reason'] === 'storage'
          ? 'Die App-Dateien konnten nicht sicher zugeordnet werden. Bitte versuche es erneut.'
          : 'Der Versionswechsel konnte nicht abgeschlossen werden. Bitte versuche es erneut.',
      );
      this.complete('blocked');
      this.releaseBarrier();
    }
  }

  private revokeBarrier(): void {
    try {
      if (this.barrier)
        this.barrier.worker.postMessage({
          type: 'PWA_UPDATE_REVOKE',
          attemptId: this.barrier.attemptId,
          buildId: this.barrier.buildId,
        });
    } catch {
      // Ein beendeter Worker darf das anschließende Aufräumen nicht verhindern.
    }
  }
  private complete(result: UpdateResult): void {
    this.completion?.(result);
    this.completion = null;
  }
  private releaseBarrier(keepApplying = false): void {
    if (this.releaseTimer) clearTimeout(this.releaseTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.releaseTimer = null;
    this.retryTimer = null;
    this.barrier = null;
    this.initiator = false;
    this.activationAttemptId = '';
    this.activationWorker = null;
    this.activationConfirmed = false;
    this.isApplying.set(keepApplying);
  }
}
