import { randomUUID } from 'node:crypto';
import type { BrowserActionDefinitions, RunBrowserAction } from './browser-action-contracts.ts';
import {
  accountIdentity,
  commandRecord,
  identifier,
  required,
  text,
} from './browser-action-input.ts';
import type { BrowserDragPoint, BrowserInfo } from './cloud-browser-contracts.ts';
import { writeVintedLoginDiagnostic } from './vinted-browser-login.ts';
import {
  isVintedRegistrationStep,
  isVintedRegistrationStepValue,
} from './vinted-browser-registration-steps.ts';
import {
  parseVintedLoginDiagnostic,
  parseVintedLoginDiagnosticContext,
} from './vinted-login-diagnostics.ts';
import { parseLoginObservation } from './vinted-login-observation.ts';
import { isVintedBuyerTarget } from './vinted-buyer-item.ts';

function noResult(input: unknown): null {
  if (input !== null) throw new Error('Ungültige Browserantwort');
  return null;
}

function loginResult(input: unknown, additional: readonly string[] = []) {
  const result = text(input, 32);
  if (
    ![
      'submitted',
      'interaction_required',
      'form_unavailable',
      'submission_unconfirmed',
      ...additional,
    ].includes(result)
  )
    throw new Error('Ungültiges Anmeldeergebnis');
  return result;
}

/** Browserfenster bedienen, anmelden und registrieren. */
export const loginBrowserActions = {
  initialize: {
    argumentCounts: [0],
    async execute(browser) {
      await required(browser.initialize)();
      return null;
    },
    checkResult: noResult,
  },
  loginObservation: {
    argumentCounts: [0],
    async execute(browser) {
      return parseLoginObservation(await required(browser.loginObservation)());
    },
    checkResult: parseLoginObservation,
  },
  canEnterSetupInput: {
    argumentCounts: [0],
    async execute(browser) {
      return (await required(browser.canEnterSetupInput)()) === true;
    },
    checkResult(input) {
      return input === true;
    },
  },
  openWalletPayout: {
    argumentCounts: [0],
    async execute(browser) {
      await required(browser.openWalletPayout)();
      return null;
    },
    checkResult: noResult,
  },
  openUsernameChange: {
    argumentCounts: [1],
    async execute(browser, argumentsList) {
      await required(browser.openUsernameChange)(identifier(argumentsList[0]));
      return null;
    },
    checkResult: noResult,
  },
  openBuyerItem: {
    argumentCounts: [1],
    async execute(browser, [target], { authorize }) {
      if (!isVintedBuyerTarget(target)) throw new Error('Ungültiges Vinted-Artikelziel');
      await required(browser.openBuyerItem)(target, authorize);
      return null;
    },
    checkResult: noResult,
  },
  capture: {
    argumentCounts: [0],
    async execute(browser) {
      return Buffer.from(await required(browser.capture)()).toString('base64');
    },
    checkResult(input) {
      const image = text(input, 1024 * 1024);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(image)) throw new Error('Ungültiges Browserbild');
      return image;
    },
  },
  click: {
    argumentCounts: [2],
    async execute(browser, argumentsList) {
      if (
        argumentsList.some(
          (value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1,
        )
      )
        throw new Error('Ungültige Browserposition');
      await required(browser.click)(argumentsList[0] as number, argumentsList[1] as number);
      return null;
    },
    checkResult: noResult,
  },
  drag: {
    argumentCounts: [1],
    async execute(browser, argumentsList) {
      const points = argumentsList[0];
      if (!Array.isArray(points) || points.length < 1 || points.length > 256)
        throw new Error('Ungültige Browserbewegung');
      const checked: BrowserDragPoint[] = points.map((inputPoint) => {
        const point = commandRecord(inputPoint);
        if (
          Object.keys(point).some((key) => !['x', 'y', 'elapsedMs'].includes(key)) ||
          typeof point.x !== 'number' ||
          typeof point.y !== 'number' ||
          typeof point.elapsedMs !== 'number' ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) ||
          point.x < 0 ||
          point.x > 1 ||
          point.y < 0 ||
          point.y > 1 ||
          !Number.isSafeInteger(point.elapsedMs) ||
          point.elapsedMs < 0 ||
          point.elapsedMs > 15000
        )
          throw new Error('Ungültige Browserbewegung');
        return { x: point.x, y: point.y, elapsedMs: point.elapsedMs };
      });
      await required(browser.drag)(checked);
      return null;
    },
    checkResult: noResult,
  },
  type: {
    argumentCounts: [1],
    async execute(browser, argumentsList) {
      await required(browser.type)(text(argumentsList[0], 4096));
      return null;
    },
    checkResult: noResult,
  },
  press: {
    argumentCounts: [1],
    async execute(browser, argumentsList) {
      const key = text(argumentsList[0], 16);
      if (!['Enter', 'Tab', 'Escape', 'Backspace'].includes(key))
        throw new Error('Ungültige Browsertaste');
      await required(browser.press)(key as 'Enter' | 'Tab' | 'Escape' | 'Backspace');
      return null;
    },
    checkResult: noResult,
  },
  identify: {
    argumentCounts: [0],
    async execute(browser) {
      return required(browser.identify)();
    },
    checkResult: (input) => (input === null ? null : accountIdentity(input)),
  },
  login: {
    argumentCounts: [1, 2],
    async execute(browser, argumentsList, { authorize, onLoginDiagnostic }) {
      const credentials = commandRecord(argumentsList[0]);
      if (Object.keys(credentials).some((key) => !['username', 'password'].includes(key)))
        throw new Error('Ungültige Anmeldung');
      const diagnosticContext = parseVintedLoginDiagnosticContext(argumentsList[1]);
      return required(browser.login)(
        { username: text(credentials.username, 1024), password: text(credentials.password, 1024) },
        authorize,
        diagnosticContext,
        diagnosticContext && onLoginDiagnostic
          ? (event) => {
              const diagnostic = parseVintedLoginDiagnostic(event);
              if (diagnostic?.attemptId === diagnosticContext.attemptId)
                writeVintedLoginDiagnostic(diagnostic, onLoginDiagnostic);
            }
          : undefined,
      );
    },
    checkResult: (input) => loginResult(input, ['verification_required']),
  },
  register: {
    argumentCounts: [1],
    async execute(browser, argumentsList, { authorize }) {
      const details = commandRecord(argumentsList[0]);
      if (
        Object.keys(details).some(
          (key) => !['username', 'email', 'password', 'termsAccepted'].includes(key),
        ) ||
        details.termsAccepted !== true
      )
        throw new Error('Ungültige Registrierung');
      return required(browser.register)(
        {
          username: text(details.username, 1024),
          email: text(details.email, 1024),
          password: text(details.password, 1024),
          termsAccepted: true,
        },
        authorize,
      );
    },
    checkResult: (input) => loginResult(input),
  },
  verify: {
    argumentCounts: [1],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.verify)(text(argumentsList[0], 8), authorize);
    },
    checkResult: (input) => loginResult(input),
  },
  registrationStep: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      const step = argumentsList[0];
      const value = text(argumentsList[1], 16);
      if (!isVintedRegistrationStep(step) || !isVintedRegistrationStepValue(step, value))
        throw new Error('Ungültiger Registrierungsschritt');
      return required(browser.registrationStep)(step, value, authorize);
    },
    checkResult: (input) => loginResult(input, ['filled']),
  },
} satisfies BrowserActionDefinitions;

export const loginBrowserRequests = (run: RunBrowserAction) =>
  ({
    initialize: async () => {
      await run('initialize', []);
    },
    loginObservation: async () => parseLoginObservation(await run('loginObservation', [])),
    canEnterSetupInput: async () => (await run('canEnterSetupInput', [])) === true,
    openWalletPayout: async () => {
      await run('openWalletPayout', []);
    },
    openUsernameChange: async (accountId) => {
      await run('openUsernameChange', [accountId]);
    },
    openBuyerItem: async (target, authorize) => {
      await run('openBuyerItem', [target], authorize);
    },
    capture: async () => Buffer.from((await run('capture', [])) as string, 'base64'),
    click: async (x, y) => {
      await run('click', [x, y]);
    },
    drag: async (points) => {
      await run('drag', [points]);
    },
    type: async (value) => {
      await run('type', [value]);
    },
    press: async (key) => {
      await run('press', [key]);
    },
    identify: async () =>
      (await run('identify', [])) as Awaited<ReturnType<NonNullable<BrowserInfo['identify']>>>,
    login: async (credentials, authorize, diagnosticContext, onDiagnostic) => {
      const context =
        parseVintedLoginDiagnosticContext(diagnosticContext) ??
        (onDiagnostic ? { attemptId: randomUUID(), elapsedMs: 0 } : undefined);
      return (await run(
        'login',
        context ? [credentials, context] : [credentials],
        authorize,
        context ? { login: { context, onDiagnostic } } : undefined,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['login']>>>;
    },
    register: async (details, authorize) =>
      (await run('register', [details], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['register']>>
      >,
    verify: async (code, authorize) =>
      (await run('verify', [code], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['verify']>>
      >,
    registrationStep: async (step, value, authorize) =>
      (await run('registrationStep', [step, value], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['registrationStep']>>
      >,
  }) satisfies Partial<BrowserInfo>;
