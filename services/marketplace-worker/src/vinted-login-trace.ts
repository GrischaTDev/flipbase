import { randomUUID } from 'node:crypto';
import { withBrowserStepLimit } from './browser-step-limit.ts';
import type { BrowserInfo, CloudBrowserHandle } from './gologin-cloud-browser.ts';
import { parseLoginObservation, type LoginObservation } from './vinted-login-observation.ts';
import type { LoginNetwork } from './vinted-login-network.ts';

type LoginStep = 'precheck' | 'after_login' | 'preview' | 'input' | 'verify' | 'identify';
type Confirmation = 'confirmed' | 'already_authenticated';
interface LoginSummary {
  result: Confirmation | 'blocked' | 'unconfirmed';
  environment: CloudBrowserHandle['loginEnvironment'] | null;
  network: LoginNetwork | null;
  version: string | null;
  failures: LoginObservation['failures'] | null;
  lastView: LoginObservation['view'];
  lastCheck: LoginObservation['check'];
  deviceCheck: boolean;
  verification: boolean;
  blocked: boolean;
  inputDenied: boolean;
}

export interface LoginTraceEvent {
  event: 'marketplace_login_trace';
  traceId: string;
  attemptId?: string;
  elapsedMs: number;
  provider: 'chromium' | 'gologin';
  phase: LoginStep | 'network' | 'confirmed' | 'closed' | 'completed';
  mode: 'preview' | 'manual' | 'automatic' | 'assisted';
  observation?: LoginObservation;
  network?: LoginNetwork;
  summary?: LoginSummary;
  outcome?:
    | 'authenticated'
    | 'login_pending'
    | 'login_rejected'
    | 'verification_required'
    | 'interaction_required'
    | 'unknown';
}

/** Eine Spur pro echter Browsersitzung, auch nach dem Wechsel zur Handbedienung. */
export class VintedLoginTrace {
  readonly traceId = randomUUID();
  private readonly startedAt = performance.now();
  private readonly provider: LoginTraceEvent['provider'];
  private readonly sink: (event: LoginTraceEvent) => void;
  private inspect?: CloudBrowserHandle['loginNetwork'];
  private attemptId?: string;
  private mode: LoginTraceEvent['mode'] = 'preview';
  private previous?: string;
  private readonly summary: LoginSummary;

  constructor(
    handle: CloudBrowserHandle,
    provider: LoginTraceEvent['provider'],
    sink: (event: LoginTraceEvent) => void,
  ) {
    this.provider = provider;
    this.sink = sink;
    this.inspect = handle.loginNetwork;
    this.summary = {
      result: 'unconfirmed',
      environment: handle.loginEnvironment ?? null,
      network: null,
      version: null,
      failures: null,
      lastView: 'unknown',
      lastCheck: 'unknown',
      deviceCheck: false,
      verification: false,
      blocked: false,
      inputDenied: false,
    };
  }

  private emit(
    phase: LoginTraceEvent['phase'],
    data: Pick<LoginTraceEvent, 'observation' | 'network' | 'outcome' | 'summary'> = {},
  ) {
    try {
      this.sink({
        event: 'marketplace_login_trace',
        traceId: this.traceId,
        attemptId: this.attemptId,
        elapsedMs: Math.round(performance.now() - this.startedAt),
        provider: this.provider,
        mode: this.mode,
        phase,
        ...data,
      });
    } catch {
      // Ein Fehler der Diagnose darf weder Eingabe noch Bereinigung verhindern.
    }
  }

  async observe(
    browser: BrowserInfo,
    phase: LoginStep,
    outcome?: LoginTraceEvent['outcome'],
    attemptId?: string,
  ) {
    if (phase === 'precheck') {
      this.attemptId = attemptId;
      this.mode = 'automatic';
    }
    if (phase === 'input') this.mode = this.attemptId ? 'assisted' : 'manual';
    if (this.inspect) {
      const inspect = this.inspect;
      this.inspect = undefined;
      void Promise.resolve()
        .then(inspect)
        .catch((): LoginNetwork => ({ cloudIpId: null, exitIpId: null, probe: 'unavailable' }))
        .then((network) => {
          this.summary.network = network;
          this.emit('network', { network });
        });
    }
    let observation: LoginObservation;
    try {
      observation = parseLoginObservation(
        browser.loginObservation
          ? await withBrowserStepLimit(browser.loginObservation(), 1800)
          : undefined,
      );
    } catch {
      observation = { version: null, view: 'unknown', check: 'unknown' };
    }
    this.summary.version = observation.version ?? this.summary.version;
    this.summary.failures = observation.failures ?? this.summary.failures;
    this.summary.lastView = observation.view;
    this.summary.lastCheck = observation.check;
    this.summary.deviceCheck ||= observation.check === 'device_check';
    this.summary.verification ||=
      observation.view === 'verification' || outcome === 'verification_required';
    if (observation.check === 'blocked') {
      this.summary.blocked = true;
      if (this.summary.result === 'unconfirmed') this.summary.result = 'blocked';
    }
    // Änderungen der Zähler allein dürfen keine Eingabechronik erzeugen.
    const { version, view, check } = observation;
    const key = JSON.stringify([this.attemptId, this.mode, version, view, check, outcome]);
    if (key !== this.previous || phase === 'after_login' || phase === 'verify')
      this.emit(phase, {
        observation: { version, view, check },
        outcome,
        ...(check === 'blocked' ? { summary: { ...this.summary } } : {}),
      });
    this.previous = key;
  }

  inputDenied() {
    this.summary.inputDenied = true;
  }

  confirm(result: Confirmation) {
    if (this.summary.result === 'already_authenticated' || this.summary.result === result) return;
    this.summary.result = result;
    this.emit('confirmed', { summary: { ...this.summary } });
  }

  completed() {
    this.emit('completed', { summary: { ...this.summary } });
  }

  close() {
    if (this.previous || this.summary.inputDenied)
      this.emit('closed', { summary: { ...this.summary } });
  }
}
