import { randomUUID } from 'node:crypto';
import { withBrowserStepLimit } from './browser-step-limit.ts';
import type { BrowserInfo, CloudBrowserHandle } from './gologin-cloud-browser.ts';
import { parseLoginObservation, type LoginObservation } from './vinted-login-observation.ts';
import type { LoginNetwork } from './vinted-login-network.ts';

type LoginStep = 'precheck' | 'after_login' | 'preview' | 'input' | 'verify' | 'identify';
export interface LoginTraceEvent {
  event: 'marketplace_login_trace';
  traceId: string;
  attemptId?: string;
  elapsedMs: number;
  provider: 'chromium' | 'gologin';
  phase: LoginStep | 'network' | 'closed';
  mode: 'preview' | 'manual' | 'automatic' | 'assisted';
  observation?: LoginObservation;
  network?: LoginNetwork;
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

  constructor(
    handle: CloudBrowserHandle,
    provider: LoginTraceEvent['provider'],
    sink: (event: LoginTraceEvent) => void,
  ) {
    this.provider = provider;
    this.sink = sink;
    this.inspect = handle.loginNetwork;
  }

  private emit(
    phase: LoginTraceEvent['phase'],
    data: Pick<LoginTraceEvent, 'observation' | 'network' | 'outcome'> = {},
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
        .then((network) => this.emit('network', { network }))
        .catch(() =>
          this.emit('network', {
            network: { cloudIpId: null, exitIpId: null, probe: 'unavailable' },
          }),
        );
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
    // Wiederholte Bilder und Tastatureingaben ergeben keine Eingabechronik.
    const key = JSON.stringify([this.attemptId, this.mode, observation, outcome]);
    if (key !== this.previous || phase === 'after_login' || phase === 'verify')
      this.emit(phase, { observation, outcome });
    this.previous = key;
  }

  close() {
    if (this.previous) this.emit('closed');
  }
}
