import '@angular/compiler';
import { signal } from '@angular/core';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { ModalDialogDirective } from '../../shared/directives/modal-dialog.directive';
import { TestBed } from '@angular/core/testing';
import { ChildrenOutletContexts } from '@angular/router';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PwaUpdateNoticeComponent } from '../../shared/components/pwa-update-notice/pwa-update-notice.component';
import { PushNavigationService } from './push-navigation.service';
import { UnsavedEntryLockService } from './unsaved-entry-lock.service';
import { PwaUpdateService } from './pwa-update.service';
import { PwaService } from './pwa.service';
import { environment } from '../../../environments/environment';

const locked = signal(false);
const dirty = vi.fn(() => false);
const waiting = { postMessage: vi.fn() };
let service: PwaUpdateService;
const registration = Object.assign(new EventTarget(), {
  // Der bereits installierte Vorgänger, dessen Ablösung diese Fälle prüfen.
  active: { postMessage: vi.fn() } as unknown,
  waiting,
  installing: null,
  update: vi.fn().mockResolvedValue(undefined),
});
let restoreRendering: (() => void) | undefined;
beforeAll(async () => {
  restoreRendering = await prepareMarketplaceRendering([
    {
      type: PwaUpdateNoticeComponent,
      path: 'src/app/shared/components/pwa-update-notice/pwa-update-notice.component.ts',
    },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    { type: ModalDialogDirective, path: 'src/app/shared/directives/modal-dialog.directive.ts' },
  ]);
});
afterAll(() => restoreRendering?.());
beforeEach(async () => {
  registration.update.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(registration, 'waiting', { configurable: true, value: waiting });
  Object.defineProperty(registration, 'installing', { configurable: true, value: null });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: new EventTarget(),
  });
  document.documentElement.dataset['flipbaseBuild'] = 'b'.repeat(64);
  sessionStorage.clear();
  locked.set(false);
  dirty.mockReturnValue(false);
  waiting.postMessage.mockClear();
  TestBed.configureTestingModule({
    imports: [PwaUpdateNoticeComponent],
    providers: [
      { provide: PushNavigationService, useValue: { pending: signal(false) } },
      PwaUpdateService,
      { provide: UnsavedEntryLockService, useValue: { locked } },
      {
        provide: ChildrenOutletContexts,
        useValue: {
          getContext: () => ({
            outlet: { isActivated: true, component: { hasUnsavedChanges: dirty } },
            children: { getContext: () => null },
          }),
        },
      },
    ],
  });
  service = TestBed.inject(PwaUpdateService);
  service.connect(registration as unknown as ServiceWorkerRegistration);
  await service.checkForUpdate();
  waiting.postMessage.mockClear();
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.getElementById('app-startup')?.remove();
});

function startWithPendingStartup() {
  TestBed.resetTestingModule();
  const startup = document.createElement('section');
  startup.id = 'app-startup';
  document.body.append(startup);
  TestBed.configureTestingModule({
    providers: [PwaUpdateService, { provide: UnsavedEntryLockService, useValue: { locked } }],
  });
  service = TestBed.inject(PwaUpdateService);
  service.connect(registration as unknown as ServiceWorkerRegistration);
}

it('automatically starts a prepared update behind the original startup surface', async () => {
  startWithPendingStartup();
  receive('PWA_WAITING_STATUS');
  await service.checkForUpdate();
  expect(service.startupPending()).toBe(true);
  expect(service.isApplying()).toBe(true);
  expect(sessionStorage.getItem('flipbase_update_target')).toBe('a'.repeat(64));
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});

it('waits for the initial network check before automatically choosing the newest worker', async () => {
  let finishCheck!: () => void;
  registration.update.mockReturnValueOnce(new Promise<void>((resolve) => (finishCheck = resolve)));
  startWithPendingStartup();
  receive('PWA_WAITING_STATUS');
  expect(service.isApplying()).toBe(false);
  expect(sessionStorage.getItem('flipbase_update_target')).toBeNull();
  const latest = startNextInstallation();
  finishCheck();
  await service.checkForUpdate();
  expect(service.isApplying()).toBe(false);
  finishNextInstallation(latest);
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
  expect(latest.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE', buildId: 'c'.repeat(64) }),
  );
  expect(sessionStorage.getItem('flipbase_update_target')).toBe('c'.repeat(64));
});

it('opens the first visit without waiting for the initial installation', async () => {
  const { active } = registration;
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  registration.active = null;
  registration.update.mockImplementation(() => new Promise(() => undefined));
  try {
    startWithPendingStartup();
    expect(service.startupPending()).toBe(false);
    expect(service.isApplying()).toBe(false);
  } finally {
    registration.active = active;
  }
});

it('keeps checking an installed app that opens without a controller', async () => {
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  registration.update.mockImplementation(() => new Promise(() => undefined));
  startWithPendingStartup();
  expect(service.startupPending()).toBe(true);
});

it('does not release the old page when its controller responds before the initial network check', async () => {
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  registration.update.mockImplementation(() => new Promise(() => undefined));
  Object.assign(navigator.serviceWorker, { controller: waiting });
  startWithPendingStartup();
  receive('PWA_ACTIVE_STATUS', { buildId: 'b'.repeat(64) });
  expect(service.startupPending()).toBe(true);
});

it('releases the startup after the current document times out without reopening a check screen', async () => {
  vi.useFakeTimers();
  startWithPendingStartup();
  await vi.advanceTimersByTimeAsync(3000);
  expect(service.startupPending()).toBe(false);
  registration.update.mockImplementation(() => new Promise(() => undefined));
  const check = service.checkForUpdate({ force: true, showScreen: true });
  // Drei Versuche mit je 15 s Grenze und zwei stillen Pausen (3 s, 7 s).
  await vi.advanceTimersByTimeAsync(54_000);
  expect(service.checkError()).toBe('');
  await vi.advanceTimersByTimeAsync(1_000);
  await check;
  expect(service.checkError()).not.toBe('');
  expect(service.startupPending()).toBe(false);
  expect(service.isApplying()).toBe(false);
});

it('does not automatically reload again when the previous target was not reached', async () => {
  sessionStorage.setItem('flipbase_update_target', 'a'.repeat(64));
  startWithPendingStartup();
  receive('PWA_WAITING_STATUS');
  await service.checkForUpdate();
  expect(service.startupPending()).toBe(false);
  expect(service.updateAvailable()).toBe(true);
  expect(service.isApplying()).toBe(false);
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});
function startNextInstallation() {
  const next = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
  Object.defineProperty(registration, 'installing', { configurable: true, value: next });
  registration.dispatchEvent(new Event('updatefound'));
  return next;
}

function finishNextInstallation(next: ReturnType<typeof startNextInstallation>) {
  next.state = 'installed';
  Object.defineProperty(registration, 'installing', { configurable: true, value: null });
  Object.defineProperty(registration, 'waiting', { configurable: true, value: next });
  next.dispatchEvent(new Event('statechange'));
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: next,
      data: { type: 'PWA_WAITING_STATUS', buildId: 'c'.repeat(64) },
    }),
  );
}

it('uses one confirmation for a later release and ignores the superseded worker', async () => {
  receive('PWA_WAITING_STATUS');
  registration.update.mockClear();
  const latest = startNextInstallation();
  const result = service.applyUpdate();
  expect(service.isApplying()).toBe(true);
  expect(await service.applyUpdate()).toBe('blocked');
  await service.checkForUpdate();
  expect(registration.update).toHaveBeenCalledOnce();
  receive('PWA_WAITING_STATUS');
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
  finishNextInstallation(latest);
  await Promise.resolve();
  const attempt = latest.postMessage.mock.calls.find(([m]) => m.type === 'ACTIVATE_UPDATE')?.[0];
  expect(attempt?.buildId).toBe('c'.repeat(64));
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: latest,
      data: { ...attempt, type: 'PWA_UPDATE_RESULT', result: 'blocked' },
    }),
  );
  expect(await result).toBe('blocked');
  expect(service.isApplying()).toBe(false);
});

it('protects changes made during the final check before switching builds', async () => {
  receive('PWA_WAITING_STATUS');
  const result = service.applyUpdate();
  dirty.mockReturnValue(true);
  expect(await result).toBe('blocked');
  expect(service.isApplying()).toBe(false);
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});

it('releases the update screen if a newer installation stalls without opening the old release', async () => {
  vi.useFakeTimers();
  receive('PWA_WAITING_STATUS');
  startNextInstallation();
  const result = service.applyUpdate();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await result).toBe('failed');
  expect(service.isApplying()).toBe(false);
  expect(service.message()).toMatch(/erneut/);
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});

it('never locks this document in response to another window preparation', () => {
  receive('PWA_PREPARE_UPDATE');
  const input = new Event('beforeinput', { cancelable: true });
  document.dispatchEvent(input);
  expect(input.defaultPrevented).toBe(false);
  expect(service.isApplying()).toBe(false);
});
it('releases a nonresponding worker and explains how to retry', async () => {
  vi.useFakeTimers();
  receive('PWA_WAITING_STATUS');
  const result = service.applyUpdate();
  await vi.advanceTimersByTimeAsync(8000);
  expect(await result).toBe('failed');
  expect(service.isApplying()).toBe(false);
  expect(service.message()).toMatch(/nicht geantwortet/);
});
it('does not send the previous build ID to a replacement waiting worker', async () => {
  vi.useFakeTimers();
  receive('PWA_WAITING_STATUS');
  const replacement = { postMessage: vi.fn() };
  Object.defineProperty(registration, 'waiting', { configurable: true, value: replacement });
  const result = service.applyUpdate();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await result).toBe('failed');
  expect(service.updateAvailable()).toBe(false);
  expect(replacement.postMessage).toHaveBeenCalledWith({ type: 'PWA_UPDATE_QUERY' });
  expect(replacement.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});
function receive(type: string, details: Record<string, unknown> = {}) {
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: waiting,
      data: { type, buildId: 'a'.repeat(64), attemptId: 'attempt', ...details },
    }),
  );
}
it('offers an update only after the waiting worker confirms a different build', () => {
  expect(service.updateAvailable()).toBe(false);
  receive('PWA_WAITING_STATUS');
  expect(service.updateAvailable()).toBe(true);
});
it('keeps an update offer for an old document after another tab activated the new worker', async () => {
  const active = { postMessage: vi.fn() };
  Object.assign(navigator.serviceWorker, { controller: active });
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(active.postMessage).toHaveBeenCalledWith({ type: 'PWA_ACTIVE_QUERY' });
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: active,
      data: { type: 'PWA_ACTIVE_STATUS', buildId: 'a'.repeat(64) },
    }),
  );
  expect(service.updateAvailable()).toBe(true);
  await service.checkForUpdate();
  expect(service.updateAvailable()).toBe(true);
  dirty.mockReturnValue(true);
  expect(await service.applyUpdate()).toBe('blocked');
});
it('checks for a new version periodically while the current tab stays visible', async () => {
  vi.useFakeTimers();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [PwaUpdateService, { provide: UnsavedEntryLockService, useValue: { locked } }],
  });
  service = TestBed.inject(PwaUpdateService);
  registration.update.mockClear();
  service.connect(registration as unknown as ServiceWorkerRegistration);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(registration.update).toHaveBeenCalled();
  const calls = registration.update.mock.calls.length;
  TestBed.resetTestingModule();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(registration.update).toHaveBeenCalledTimes(calls);
});
it('accepts active build reports only from the controller and clears an already current offer', () => {
  const active = { postMessage: vi.fn() };
  Object.assign(navigator.serviceWorker, { controller: active });
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  const report = (source: unknown, buildId: string) =>
    navigator.serviceWorker.dispatchEvent(
      Object.assign(new Event('message'), { source, data: { type: 'PWA_ACTIVE_STATUS', buildId } }),
    );
  report(waiting, 'a'.repeat(64));
  expect(service.updateAvailable()).toBe(false);
  report(active, 'a'.repeat(64));
  expect(service.updateAvailable()).toBe(true);
  report(active, 'b'.repeat(64));
  expect(service.updateAvailable()).toBe(false);
});
it('does not describe the already loaded build as a new version during legacy worker handover', () => {
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
  expect(service.updateAvailable()).toBe(false);
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});
it('never silently takes over a same-build worker while the loaded page has unsaved input', () => {
  dirty.mockReturnValue(true);
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
  expect(service.updateAvailable()).toBe(false);
  expect(waiting.postMessage).not.toHaveBeenCalled();
});
it('retries a blocked legacy handover when the current view resumes, without requiring reload', async () => {
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
  const first = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )?.[0];
  receive('PWA_PREPARE_UPDATE', { buildId: 'b'.repeat(64), attemptId: first.attemptId });
  receive('PWA_UPDATE_RESULT', {
    buildId: 'b'.repeat(64),
    attemptId: first.attemptId,
    result: 'blocked',
  });
  // Alle Folgeaufgaben des abgelehnten Versuchs abwarten, unabhängig von ihrer Tiefe.
  await new Promise((resolve) => setTimeout(resolve));
  await service.checkForUpdate();
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
  expect(
    waiting.postMessage.mock.calls.filter(([message]) => message.type === 'ACTIVATE_UPDATE'),
  ).toHaveLength(2);
  expect(service.updateAvailable()).toBe(false);
});
it('clears the update offer when the waiting worker has activated elsewhere', () => {
  receive('PWA_WAITING_STATUS');
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(service.updateAvailable()).toBe(false);
  Object.defineProperty(registration, 'waiting', { configurable: true, value: waiting });
});
it('reports a missing worker response instead of making the update click a silent no-op', async () => {
  expect(await service.applyUpdate()).toBe('failed');
  expect(service.message()).toMatch(/vorbereitet|erneut/);
});
it('explains a blocked suspended view even when that view never sent a preparation ACK', async () => {
  receive('PWA_WAITING_STATUS');
  const result = service.applyUpdate();
  await service.checkForUpdate();
  const attempt = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )?.[0];
  expect(attempt).toBeDefined();
  receive('PWA_UPDATE_RESULT', { attemptId: attempt.attemptId, result: 'blocked' });
  expect(await result).toBe('blocked');
  expect(service.message()).toMatch(/Versionswechsel|erneut/);
  expect(service.isApplying()).toBe(false);
});
it('blocks an update while workspace context is locked or an existing page reports dirty state', async () => {
  locked.set(true);
  expect(await service.applyUpdate()).toBe('blocked');
  locked.set(false);
  dirty.mockReturnValue(true);
  expect(await service.applyUpdate()).toBe('blocked');
  expect(waiting.postMessage).not.toHaveBeenCalled();
});
it('acknowledges its own attempt, then revokes and prevents edits during activation', async () => {
  receive('PWA_WAITING_STATUS');
  void service.applyUpdate();
  await service.checkForUpdate();
  const attemptId = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )![0].attemptId;
  receive('PWA_PREPARE_UPDATE', { attemptId });
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_ACK', attemptId, safe: true }),
  );
  const input = new Event('beforeinput', { cancelable: true });
  document.dispatchEvent(input);
  expect(input.defaultPrevented).toBe(true);
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_REVOKE', attemptId }),
  );
});
it('keeps activation pending when the update screen is tapped again', async () => {
  receive('PWA_WAITING_STATUS');
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  const result = service.applyUpdate();
  await service.checkForUpdate();
  const attempt = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )?.[0];
  receive('PWA_PREPARE_UPDATE', { attemptId: attempt.attemptId });
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('aktualisiert');
  expect(fixture.nativeElement.querySelector('button')).toBeNull();
  waiting.postMessage.mockClear();
  const screen = fixture.nativeElement.querySelector('[data-pwa-update-screen]') as HTMLElement;
  for (const target of [screen]) {
    for (const type of ['pointerdown', 'click', 'keydown']) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  }
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_REVOKE' }),
  );
  receive('PWA_COMMIT_UPDATE', { attemptId: attempt.attemptId });
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_COMMIT_ACK', safe: true }),
  );
  // Einen echten Änderungsversuch weiterhin blockieren und die Sperre aufheben.
  document.dispatchEvent(new Event('beforeinput', { cancelable: true }));
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_REVOKE' }),
  );
  receive('PWA_UPDATE_RESULT', { attemptId: attempt.attemptId, result: 'blocked' });
  expect(await result).toBe('blocked');
});
it('rechecks dirty/saving state on its own commit and releases a blocked attempt', async () => {
  receive('PWA_WAITING_STATUS');
  void service.applyUpdate();
  await service.checkForUpdate();
  const attemptId = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )![0].attemptId;
  receive('PWA_PREPARE_UPDATE', { attemptId });
  dirty.mockReturnValue(true);
  receive('PWA_COMMIT_UPDATE', { attemptId });
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_COMMIT_ACK', safe: false }),
  );
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: waiting,
      data: {
        type: 'PWA_UPDATE_RESULT',
        buildId: 'a'.repeat(64),
        attemptId,
        result: 'blocked',
      },
    }),
  );
  expect(service.isApplying()).toBe(false);
});

it('keeps the initiating update closed while stale waiting reports arrive during reload', async () => {
  receive('PWA_WAITING_STATUS');
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('section')).not.toBeNull();
  const result = service.applyUpdate();
  await service.checkForUpdate();
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('aktualisiert');
  const attempt = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )?.[0];
  receive('PWA_PREPARE_UPDATE', { attemptId: attempt.attemptId });
  receive('PWA_UPDATE_RESULT', { attemptId: attempt.attemptId, result: 'applied' });
  Object.assign(navigator.serviceWorker, { controller: waiting });
  const reload = vi.fn();
  vi.stubGlobal('window', { location: { reload } });
  try {
    navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
    receive('PWA_ACTIVE_STATUS');
    expect(await result).toBe('applied');
    expect(service.updateAvailable()).toBe(false);
    expect(service.isApplying()).toBe(true);
    receive('PWA_WAITING_STATUS');
    receive('PWA_ACTIVE_STATUS');
    expect(service.updateAvailable()).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-pwa-update-screen]')).not.toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
it('shows the confirmed waiting version instead of the version of the loaded document', () => {
  receive('PWA_WAITING_STATUS', { version: '0.42.7' });
  expect(service.availableVersion()).toBe('0.42.7');
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Flipbase 0.42.7 ist bereit.');
  const replacement = { postMessage: vi.fn() };
  Object.defineProperty(registration, 'waiting', { configurable: true, value: replacement });
  void service.checkForUpdate();
  expect(service.availableVersion()).toBe('');
});
it('accepts legacy workers without version metadata without claiming the loaded version', () => {
  receive('PWA_WAITING_STATUS');
  expect(service.updateAvailable()).toBe(true);
  expect(service.availableVersion()).toBe('');
});

it('keeps the newer waiting version when the active worker reports an older update', () => {
  const active = { postMessage: vi.fn() };
  Object.assign(navigator.serviceWorker, { controller: active });
  receive('PWA_WAITING_STATUS', { version: '0.42.7' });
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: active,
      data: { type: 'PWA_ACTIVE_STATUS', buildId: 'c'.repeat(64), version: '0.41.0' },
    }),
  );
  expect(service.availableVersion()).toBe('0.42.7');
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  void service.checkForUpdate();
  expect(service.availableVersion()).toBe('0.41.0');
});
it('never displays malformed or foreign waiting version metadata', () => {
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: { postMessage: vi.fn() },
      data: { type: 'PWA_WAITING_STATUS', buildId: 'a'.repeat(64), version: '9.9.9' },
    }),
  );
  expect(service.availableVersion()).toBe('');
  receive('PWA_WAITING_STATUS', { version: '<b>0.42.7</b>' });
  expect(service.availableVersion()).toBe('');
  expect(service.updateAvailable()).toBe(true);
});

it('checks again on return within a minute and also when a suspended page is restored', async () => {
  await service.checkForUpdate();
  registration.update.mockClear();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await Promise.resolve();
  expect(registration.update).toHaveBeenCalledOnce();
  await service.checkForUpdate();
  registration.update.mockClear();
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  await Promise.resolve();
  expect(registration.update).toHaveBeenCalledOnce();
});

it('keeps the working page visible during a background check and offers retry on timeout', async () => {
  vi.useFakeTimers();
  await service.checkForUpdate();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(61_000);
  registration.update.mockImplementation(() => new Promise(() => undefined));
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).toBeNull();
  await vi.advanceTimersByTimeAsync(55_000);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).toBeNull();
  expect(fixture.nativeElement.textContent).toContain('Erneut prüfen');
});

it('ignores an ordinary open dialog when deciding whether the current document can update', () => {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  document.body.append(dialog);
  try {
    expect(service.hasOpenChanges()).toBe(false);
  } finally {
    dialog.remove();
  }
});

it('keeps the updating surface visible after the offer closes for a reload', () => {
  service.updateAvailable.set(false);
  service.isApplying.set(true);
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[data-pwa-update-screen]')).not.toBeNull();
  expect(fixture.nativeElement.textContent).toContain('aktualisiert');
});

it('turns a stopped activation worker into a retryable failure without leaving the page locked', async () => {
  receive('PWA_WAITING_STATUS');
  waiting.postMessage.mockImplementation((message) => {
    if (message.type === 'ACTIVATE_UPDATE') throw new DOMException('stopped', 'InvalidStateError');
  });
  expect(await service.applyUpdate()).toBe('failed');
  waiting.postMessage.mockReset();
  expect(service.isApplying()).toBe(false);
  const input = new Event('beforeinput', { cancelable: true });
  document.dispatchEvent(input);
  expect(input.defaultPrevented).toBe(false);
});

it('releases its activation barrier even when the worker stops before a timeout revoke', async () => {
  vi.useFakeTimers();
  receive('PWA_WAITING_STATUS');
  const result = service.applyUpdate();
  await service.checkForUpdate();
  const attemptId = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )![0].attemptId;
  receive('PWA_PREPARE_UPDATE', { attemptId });
  waiting.postMessage.mockImplementation(() => {
    throw new DOMException('stopped', 'InvalidStateError');
  });
  try {
    await vi.advanceTimersByTimeAsync(8000);
    expect(await result).toBe('failed');
    expect(service.isApplying()).toBe(false);
    const input = new Event('beforeinput', { cancelable: true });
    document.dispatchEvent(input);
    expect(input.defaultPrevented).toBe(false);
  } finally {
    waiting.postMessage.mockReset();
  }
});

it('protects a nested signal draft even when its saved route reports no changes', () => {
  const draft = document.createElement('div');
  draft.setAttribute('data-update-unsaved', 'true');
  document.body.append(draft);
  try {
    expect(service.hasOpenChanges()).toBe(true);
  } finally {
    draft.remove();
  }
});

it('protects native signal controls without Angular dirty classes until their original value returns', () => {
  const input = document.createElement('input');
  input.type = 'number';
  input.value = '12';
  document.body.append(input);
  try {
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    input.value = '15';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(service.hasOpenChanges()).toBe(true);
    input.value = '12';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(service.hasOpenChanges()).toBe(false);
  } finally {
    input.remove();
  }
});

it('uses the Angular control status after saving instead of retaining its previous edited value', () => {
  const input = document.createElement('input');
  input.className = 'ng-pristine';
  input.value = 'Gespeichert';
  document.body.append(input);
  try {
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    input.value = 'Neuer gespeicherter Wert';
    input.className = 'ng-dirty';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(service.hasOpenChanges()).toBe(true);
    input.className = 'ng-pristine';
    expect(service.hasOpenChanges()).toBe(false);
  } finally {
    input.remove();
  }
});

it('finishes the check while a slow update keeps downloading and offers it when ready', async () => {
  vi.useFakeTimers();
  const installing = Object.assign(new EventTarget(), {
    state: 'installing',
    postMessage: vi.fn(),
  });
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  Object.defineProperty(registration, 'installing', { configurable: true, value: installing });
  registration.dispatchEvent(new Event('updatefound'));
  registration.update.mockImplementation(() => new Promise(() => undefined));
  const check = service.checkForUpdate({ force: true, showScreen: true });
  await vi.advanceTimersByTimeAsync(15_100);
  await check;
  expect(service.checkError()).toBe('');
  expect(service.checkingForUpdate()).toBe(false);
  expect(service.updateAvailable()).toBe(false);
  installing.state = 'installed';
  Object.defineProperty(registration, 'waiting', { configurable: true, value: installing });
  installing.dispatchEvent(new Event('statechange'));
  expect(installing.postMessage).toHaveBeenCalledWith({ type: 'PWA_UPDATE_QUERY' });
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: installing,
      data: { type: 'PWA_WAITING_STATUS', buildId: 'a'.repeat(64), version: '0.42.8' },
    }),
  );
  expect(service.updateAvailable()).toBe(true);
  expect(service.availableVersion()).toBe('0.42.8');
});

it('shows a mandatory full update screen without postponing and keeps open entries accessible', () => {
  receive('PWA_WAITING_STATUS');
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).not.toBeNull();
  expect(fixture.nativeElement.textContent).not.toContain('Später');
  expect(fixture.nativeElement.querySelector('img')?.getAttribute('alt')).toBe('Flipbase');
  locked.set(true);
  fixture.changeDetectorRef.markForCheck();
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).toBeNull();
  expect(fixture.nativeElement.textContent).toContain('Speichere');
  locked.set(false);
  fixture.changeDetectorRef.markForCheck();
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).not.toBeNull();
});

it('leaves an unsaved form reachable when an update arrives', async () => {
  dirty.mockReturnValue(true);
  receive('PWA_WAITING_STATUS');
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(service.hasOpenChanges()).toBe(true);
  expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).toBeNull();
  expect(fixture.nativeElement.textContent).toContain('Speichere');
  expect(await service.applyUpdate()).toBe('blocked');
});

it('still checks the server when a sleeping worker no longer accepts status messages', async () => {
  waiting.postMessage.mockImplementationOnce(() => {
    throw new DOMException('worker stopped', 'InvalidStateError');
  });
  registration.update.mockClear();
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  await service.checkForUpdate();
  expect(registration.update).toHaveBeenCalledOnce();
});

it('bundles simultaneous return events into one network check and can retry after a failure', async () => {
  let finish: (() => void) | undefined;
  registration.update.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  registration.update.mockClear();
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  document.dispatchEvent(new Event('visibilitychange'));
  await Promise.resolve();
  expect(registration.update).toHaveBeenCalledOnce();
  finish?.();
  await service.checkForUpdate();
  vi.useFakeTimers();
  registration.update
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'));
  window.dispatchEvent(new Event('online'));
  const failing = service.checkForUpdate();
  await vi.advanceTimersByTimeAsync(10_000);
  await failing;
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Erneut prüfen');
  await service.checkForUpdate({ force: true });
  expect(service.checkError()).toBe('');
});

it('silently retries a check that fails while a new release is being deployed', async () => {
  vi.useFakeTimers();
  registration.update.mockClear();
  registration.update.mockRejectedValueOnce(new TypeError('Failed to update: 502'));
  const check = service.checkForUpdate({ force: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(service.checkError()).toBe('');
  await vi.advanceTimersByTimeAsync(3_000);
  await check;
  expect(registration.update).toHaveBeenCalledTimes(2);
  expect(service.checkError()).toBe('');
  const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).not.toContain('Erneut prüfen');
});

it('protects a dirty legacy form without route guards and reopens the update screen after leaving it', async () => {
  const form = document.createElement('form');
  form.classList.add('ng-dirty');
  document.body.append(form);
  try {
    receive('PWA_WAITING_STATUS');
    const fixture = TestBed.createComponent(PwaUpdateNoticeComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).toBeNull();
    expect(await service.applyUpdate()).toBe('blocked');
    form.remove();
    await vi.waitFor(
      () => {
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('[aria-modal="true"]')).not.toBeNull();
      },
      { timeout: 2000 },
    );
  } finally {
    form.remove();
  }
});

it('retries a failed initial registration when returning online', async () => {
  const production = environment.production;
  environment.production = true;
  const register = vi
    .fn()
    .mockRejectedValueOnce(new Error('temporary 503'))
    .mockResolvedValue(registration);
  Object.assign(navigator.serviceWorker, { register });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      PwaUpdateService,
      PwaService,
      { provide: UnsavedEntryLockService, useValue: { locked } },
    ],
  });
  try {
    service = TestBed.inject(PwaUpdateService);
    const pwa = TestBed.inject(PwaService);
    await pwa.registerServiceWorker();
    expect(service.checkError()).not.toBe('');
    window.dispatchEvent(new Event('online'));
    await service.checkForUpdate();
    expect(register).toHaveBeenCalledTimes(2);
    expect(service.checkError()).toBe('');
  } finally {
    environment.production = production;
  }
});

it('blocks activation while a pristine legacy form is saving', async () => {
  const form = document.createElement('form');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.setAttribute('aria-busy', 'true');
  form.append(submit);
  document.body.append(form);
  try {
    receive('PWA_WAITING_STATUS');
    expect(await service.applyUpdate()).toBe('blocked');
  } finally {
    form.remove();
  }
});

it('keeps standalone Angular controls outside a form accessible', async () => {
  const input = document.createElement('input');
  input.classList.add('ng-dirty');
  input.value = 'Neuer Workspace';
  document.body.append(input);
  try {
    receive('PWA_WAITING_STATUS');
    expect(await service.applyUpdate()).toBe('blocked');
    expect(input.value).toBe('Neuer Workspace');
  } finally {
    input.remove();
  }
});

it('retries a same-document worker handover when a temporary busy state ends', async () => {
  const busy = document.createElement('button');
  busy.setAttribute('aria-busy', 'true');
  document.body.append(busy);
  try {
    receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
    expect(waiting.postMessage).not.toHaveBeenCalled();
    waiting.postMessage.mockImplementation((message) => {
      if (message.type === 'PWA_UPDATE_QUERY')
        receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
    });
    busy.remove();
    await vi.waitFor(
      () =>
        expect(waiting.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
        ),
      { timeout: 2000 },
    );
  } finally {
    busy.remove();
    waiting.postMessage.mockReset();
  }
});

it('does not offer the older controller build during a same-document worker handover', () => {
  const active = { postMessage: vi.fn() };
  Object.assign(navigator.serviceWorker, { controller: active });
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64), version: '0.42.7' });
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: active,
      data: { type: 'PWA_ACTIVE_STATUS', buildId: 'c'.repeat(64), version: '0.41.0' },
    }),
  );
  expect(service.updateAvailable()).toBe(false);
});

it('completes handover after applied activation even when mobile controllerchange does not fire', async () => {
  vi.useFakeTimers();
  const reload = vi.fn();
  vi.stubGlobal('window', { location: { reload } });
  try {
    receive('PWA_WAITING_STATUS');
    const pending = service.applyUpdate();
    await service.checkForUpdate();
    const attempt = waiting.postMessage.mock.calls.find(
      ([message]) => message.type === 'ACTIVATE_UPDATE',
    )?.[0];
    receive('PWA_PREPARE_UPDATE', { attemptId: attempt.attemptId });
    receive('PWA_UPDATE_RESULT', { attemptId: attempt.attemptId, result: 'applied' });
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toBe('applied');
    expect(reload).toHaveBeenCalledOnce();
    expect(service.message()).not.toContain('nicht geantwortet');
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('retries an unanswered activation request after 2.5 s automatically', async () => {
  vi.useFakeTimers();
  const reload = vi.fn();
  vi.stubGlobal('window', { location: { reload } });
  try {
    receive('PWA_WAITING_STATUS');
    const pending = service.applyUpdate();
    await service.checkForUpdate();
    const firstCalls = waiting.postMessage.mock.calls.filter(
      ([message]) => message.type === 'ACTIVATE_UPDATE',
    );
    expect(firstCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2500);
    const retryCalls = waiting.postMessage.mock.calls.filter(
      ([message]) => message.type === 'ACTIVATE_UPDATE',
    );
    expect(retryCalls).toHaveLength(2);
    const retryAttemptId = retryCalls[1]?.[0]?.attemptId as string;
    expect(retryAttemptId).not.toBe(firstCalls[0]?.[0]?.attemptId);
    receive('PWA_PREPARE_UPDATE', { attemptId: retryAttemptId });
    receive('PWA_COMMIT_UPDATE', { attemptId: retryAttemptId });
    receive('PWA_UPDATE_RESULT', { attemptId: retryAttemptId, result: 'applied' });
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toBe('applied');
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

function reportActive(opensPreparedBuild: boolean, buildId = 'b'.repeat(64)) {
  const controller = { postMessage: vi.fn() };
  Object.defineProperty(navigator.serviceWorker, 'controller', {
    configurable: true,
    value: controller,
  });
  navigator.serviceWorker.dispatchEvent(
    Object.assign(new Event('message'), {
      source: controller,
      data: { type: 'PWA_ACTIVE_STATUS', buildId, opensPreparedBuild },
    }),
  );
}

function stubPreparedCache(put: () => Promise<void> = async () => undefined) {
  const stored = vi.fn(put);
  vi.stubGlobal('caches', { open: vi.fn(async () => ({ put: stored })) });
  return stored;
}

it('öffnet die fertig geladene Version, ohne auf den wartenden Worker angewiesen zu sein', async () => {
  const put = stubPreparedCache();
  receive('PWA_WAITING_STATUS');
  reportActive(true);
  expect(await service.applyUpdate()).toBe('applied');
  const [key, marker] = put.mock.calls[0] as unknown as [string, Response];
  expect(key).toBe('/__pwa_next_build');
  expect(await marker.json()).toEqual({
    from: 'b'.repeat(64),
    to: 'a'.repeat(64),
    at: expect.any(Number),
  });
  expect(sessionStorage.getItem('flipbase_update_target')).toBe('a'.repeat(64));
  expect(waiting.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
  );
});

it('wartet bei fertiger Version nur kurz auf ein langsames Netz', async () => {
  vi.useFakeTimers();
  stubPreparedCache();
  receive('PWA_WAITING_STATUS');
  reportActive(true);
  registration.update.mockReturnValue(new Promise(() => undefined));
  const result = service.applyUpdate();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(await result).toBe('applied');
});

it('lädt nicht neu, wenn während der Vorbereitung eine Eingabe entsteht', async () => {
  stubPreparedCache(async () => dirty.mockReturnValue(true) as never);
  receive('PWA_WAITING_STATUS');
  reportActive(true);
  expect(await service.applyUpdate()).toBe('blocked');
  expect(service.isApplying()).toBe(false);
  expect(sessionStorage.getItem('flipbase_update_target')).toBeNull();
});

it('nutzt ohne Gerätespeicher weiterhin den Wechsel über den wartenden Worker', async () => {
  stubPreparedCache(async () => Promise.reject(new Error('quota')));
  receive('PWA_WAITING_STATUS');
  reportActive(true);
  void service.applyUpdate();
  await vi.waitFor(() =>
    expect(waiting.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ACTIVATE_UPDATE' }),
    ),
  );
});

it('übernimmt den Worker der bereits geöffneten Version still und ohne Eingabesperre', () => {
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
  const attempt = waiting.postMessage.mock.calls.find(
    ([message]) => message.type === 'ACTIVATE_UPDATE',
  )![0];
  receive('PWA_PREPARE_UPDATE', { attemptId: attempt.attemptId, buildId: 'b'.repeat(64) });
  receive('PWA_COMMIT_UPDATE', { attemptId: attempt.attemptId, buildId: 'b'.repeat(64) });
  expect(waiting.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'PWA_UPDATE_COMMIT_ACK', safe: true }),
  );
  expect(service.isApplying()).toBe(false);
  const input = new Event('beforeinput', { cancelable: true });
  document.dispatchEvent(input);
  expect(input.defaultPrevented).toBe(false);
});

it('bietet den abgelösten Worker nach dem Öffnen der neuen Version nie als Update an', () => {
  const previous = 'c'.repeat(64);
  // Der bisherige Worker meldet sich, bevor der wartende seinen Bau genannt hat.
  reportActive(true, previous);
  expect(service.updateAvailable()).toBe(false);
  receive('PWA_WAITING_STATUS', { buildId: 'b'.repeat(64) });
  expect(service.updateAvailable()).toBe(false);
  // Der neue Worker hat übernommen, die alte Meldung ist noch die letzte bekannte.
  Object.defineProperty(registration, 'waiting', { configurable: true, value: null });
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  reportActive(true, previous);
  expect(service.updateAvailable()).toBe(false);
  reportActive(true);
  // Eine später wirklich aktivierte andere Version wird wieder angeboten.
  reportActive(true, previous);
  expect(service.updateAvailable()).toBe(true);
});
