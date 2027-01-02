import {
  accountImportBrowserAction,
  accountImportBrowserRequest,
} from './account-import-browser-action.ts';
import {
  browserCommandLimit,
  type BrowserActionContext,
  type BrowserActionDefinition,
  type BrowserActionDefinitions,
  type BrowserActionName,
  type BrowserCommandTransport,
  type BrowserImportStageCallback,
  type RunBrowserAction,
} from './browser-action-contracts.ts';
import { commandRecord, identifier, required } from './browser-action-input.ts';
import { parseCheckoutDraft } from './vinted-checkout-draft.ts';
import {
  parseCheckoutCommand,
  parseCheckoutState,
  parseBuyerCommand,
  parseBuyerReceipt,
  parseBuyerRequest,
  parseBuyerResponse,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { runBrowserCommand } from './browser-command-runner.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import { listingBrowserActions, listingBrowserRequests } from './listing-browser-actions.ts';
import { loginBrowserActions, loginBrowserRequests } from './login-browser-actions.ts';
import { messageBrowserActions, messageBrowserRequests } from './message-browser-actions.ts';
import { profileBrowserActions, profileBrowserRequests } from './profile-browser-actions.ts';
import type { VintedLoginDiagnosticSink } from './vinted-browser-login.ts';
import type { VintedSessionRefresh } from './vinted-session-renewal.ts';

const browserActions: Readonly<BrowserActionDefinitions> = {
  checkout: {
    argumentCounts: [2, 3],
    async execute(browser, args, { authorize }) {
      const command = parseCheckoutCommand(args[1]);
      if (args.length === 3 && command.kind !== 'open') throw new Error('Ungültiger Kassenentwurf');
      return required(browser.checkout)(
        identifier(args[0]),
        command,
        authorize,
        args.length === 3 ? parseCheckoutDraft(args[2]) : undefined,
      );
    },
    checkResult: parseCheckoutState,
  },
  sendBuyer: {
    argumentCounts: [2],
    async execute(browser, args, { authorize }) {
      return required(browser.sendBuyer)(
        identifier(args[0]),
        parseBuyerCommand(args[1]),
        authorize,
      );
    },
    checkResult: parseBuyerReceipt,
  },
  readBuyer: {
    argumentCounts: [2],
    async execute(browser, args) {
      return required(browser.readBuyer)(identifier(args[0]), parseBuyerRequest(args[1]));
    },
    checkResult: parseBuyerResponse,
  },
  ...listingBrowserActions,
  ...messageBrowserActions,
  ...profileBrowserActions,
  ...loginBrowserActions,
  ...accountImportBrowserAction,
};

function browserAction(name: unknown): BrowserActionDefinition | undefined {
  return typeof name === 'string' && Object.hasOwn(browserActions, name)
    ? browserActions[name as BrowserActionName]
    : undefined;
}

/** Feste Aktionen statt übertragener Skripte oder zentral ausgewerteter Browserobjekte. */
export async function executeBrowserAction(
  browser: BrowserInfo,
  input: unknown,
  authorize: () => Promise<void>,
  onStage: BrowserImportStageCallback,
  confirmPrice: (original: number, offered: number) => Promise<boolean> = async () => false,
  listing?: BrowserActionContext['listing'],
  beforeWrite?: () => Promise<void>,
  onLoginDiagnostic?: VintedLoginDiagnosticSink,
  onSessionRefresh?: (outcome: VintedSessionRefresh) => void,
): Promise<unknown> {
  if (beforeWrite) Object.assign(authorize, { beforeWrite });
  const action = commandRecord(input);
  if (
    Object.keys(action).some((key) => !['name', 'arguments'].includes(key)) ||
    !Array.isArray(action.arguments)
  )
    throw new Error('Ungültiger Browserauftrag');
  const argumentsList = action.arguments;
  const definition = browserAction(action.name);
  if (!definition?.argumentCounts.includes(argumentsList.length))
    throw new Error('Nicht erlaubte Browseraktion');
  await authorize();
  return definition.execute(browser, argumentsList, {
    authorize,
    onStage,
    confirmPrice,
    listing,
    onLoginDiagnostic,
    onSessionRefresh,
  });
}

export function isolatedBrowserActions(transport: BrowserCommandTransport): BrowserInfo {
  const run: RunBrowserAction = (name, argumentsList, authorize, callbacks) =>
    runBrowserCommand(transport, validateBrowserResult, name, argumentsList, authorize, callbacks);
  return {
    version: () => 'isolated-session-v1',
    checkout: async (accountId, command, authorize, draft) =>
      parseCheckoutState(
        await run(
          'checkout',
          draft ? [accountId, command, draft] : [accountId, command],
          authorize,
        ),
      ),
    sendBuyer: async (accountId, command, authorize) =>
      parseBuyerReceipt(await run('sendBuyer', [accountId, command], authorize)),
    readBuyer: async (accountId, request) =>
      parseBuyerResponse(await run('readBuyer', [accountId, request])),
    ...listingBrowserRequests(run),
    ...messageBrowserRequests(run),
    ...profileBrowserRequests(run),
    ...loginBrowserRequests(run),
    ...accountImportBrowserRequest(run),
  };
}

/** Auch ein vollständig übernommener Auswerter darf keine Schreibziele bestimmen. */
export function validateBrowserResult(name: BrowserActionName, input: unknown): unknown {
  if (Buffer.byteLength(JSON.stringify(input) ?? '') > browserCommandLimit)
    throw new Error('Browserantwort zu groß');
  const definition = browserAction(name);
  if (!definition) throw new Error('Nicht erlaubte Browseraktion');
  return definition.checkResult(input);
}
