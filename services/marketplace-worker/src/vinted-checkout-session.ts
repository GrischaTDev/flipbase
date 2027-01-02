import {
  parseCheckoutState,
  VintedCheckoutError,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import type { VintedDirectReadSession } from './chromium-broker-client.ts';
import type { BrowserInfo, CloudBrowserHandle } from './cloud-browser-contracts.ts';
import {
  parseCheckoutDraft,
  parseCheckoutPreparation,
  type CheckoutPreparation,
  type CheckoutDraft,
} from './vinted-checkout-draft.ts';
import type { VintedDirectBlockPause } from './vinted-direct-block-pause.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';

interface SessionOptions {
  profileId: string;
  policy: VintedDirectBlockPause;
  openDirect(target: CheckoutPreparation): Promise<VintedDirectReadSession>;
  startBrowser(): Promise<CloudBrowserHandle>;
  release(startAttempted: boolean): Promise<void>;
}

async function prepare(
  options: SessionOptions,
  target: CheckoutPreparation,
  authorizeWrite: () => Promise<void>,
) {
  const { profileId, policy } = options;
  const session = await options.openDirect(target).catch(() => null);
  if (!session) return null;
  try {
    if (
      !session.prepareCheckout ||
      !session.accessExpiresAt ||
      session.accessExpiresAt - Date.now() < 6 * 60_000
    )
      return null;
    for (const step of ['verify', 'inquiry', 'build'] as const) {
      if (step !== 'verify') await authorizeWrite();
      const result = await session.prepareCheckout(step);
      const kind = result['kind'];
      const error = VintedCheckoutError.fromCode(kind);
      if (error) throw error;
      if (kind === 'ready' && step !== 'build') continue;
      if (kind === 'blocked' && step !== 'build') {
        policy.blocked(profileId);
        return null;
      }
      if (kind === 'browser' && step === 'verify') return null;
      if (kind === 'draft' && step === 'build') {
        const draft = parseCheckoutDraft(result['draft']);
        const review = result['review'] === null ? null : parseCheckoutState(result['review']);
        if (
          review &&
          (!draft.purchaseId ||
            review.phase !== 'review' ||
            review.canPay ||
            review.choices.length ||
            review.itemCents !== target.command.priceCents)
        )
          throw new VintedCheckoutError('checkout_summary');
        if (draft.purchaseId) policy.succeeded(profileId);
        else policy.blocked(profileId);
        return { draft, review };
      }
      // Auch bei einem Limit oder unklarem Ausgang keinen zweiten Vorgang erzeugen.
      throw new VintedCheckoutError('checkout_navigation');
    }
    throw new VintedCheckoutError('checkout_navigation');
  } finally {
    await session.close();
  }
}

// Der Browser bekommt nur den bereits geprüften Entwurf. Die Vorschau ist nie ein Zahlungsauftrag.
export function openCheckoutSession(options: SessionOptions): CloudBrowserHandle {
  let target: CheckoutPreparation | undefined;
  let draft: CheckoutDraft | undefined;
  let browser: CloudBrowserHandle | undefined;
  let startAttempted = false;
  let closed = false;
  let running: Promise<unknown> | undefined;
  let closing: Promise<void> | undefined;
  const checkout: NonNullable<BrowserInfo['checkout']> = async (accountId, command, authorize) => {
    if (closed || (target && accountId !== target.accountId))
      throw new VintedCheckoutError('checkout_account');
    if (command.kind === 'open') {
      if (target) throw new VintedCheckoutError('checkout_navigation');
      target = parseCheckoutPreparation({ accountId, command });
      const result = await prepare(options, target, async () => {
        await beforeVintedWrite(authorize);
        if (closed) throw new VintedCheckoutError('checkout_account');
      });
      draft = result?.draft;
      if (result?.review) return result.review;
    } else if (
      !target ||
      (!browser && (!draft || !['shipping', 'payment', 'delivery'].includes(command.kind)))
    ) {
      throw new VintedCheckoutError('checkout_navigation');
    }
    if (!browser) {
      await authorize();
      if (closed) throw new VintedCheckoutError('checkout_account');
      startAttempted = true;
      browser = await options.startBrowser();
      const opening = target.command;
      const initial = await browser.run(async (active) => {
        if (!active.checkout || closed) throw new VintedCheckoutError('checkout_navigation');
        return active.checkout(accountId, opening, authorize, draft);
      });
      if (
        command.kind === 'open' ||
        (command.kind === 'delivery' && command.delivery === initial.delivery)
      )
        return initial;
    }
    return browser.run(async (active) => {
      if (!active.checkout || closed) throw new VintedCheckoutError('checkout_navigation');
      return active.checkout(accountId, command, authorize);
    });
  };
  return {
    run: async (operation) => {
      if (closed || running) throw new VintedCheckoutError('checkout_navigation');
      const result = Promise.resolve().then(() =>
        operation({
          version: () => {
            if (!browser) return 'direct-checkout';
            // Nur eine bestätigte Ablehnung beim Aufbau lässt die Transaktion ohne Entwurf zurück.
            return draft?.purchaseId === null ? 'checkout-browser-build' : 'isolated-session-v1';
          },
          checkout,
        }),
      );
      running = result;
      try {
        return await result;
      } finally {
        running = undefined;
      }
    },
    close: () => {
      closed = true;
      closing ??= (async () => {
        await running?.catch(() => undefined);
        if (browser) await browser.close();
        else await options.release(startAttempted);
      })().catch((error: unknown) => {
        closing = undefined;
        throw error;
      });
      return closing;
    },
  };
}
