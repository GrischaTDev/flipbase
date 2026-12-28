import {
  AccountActionAuthorizationError,
  required,
  unresolvedOutcome,
  type AccountActionHandlers,
  type AccountActionOutcomeChecks,
  type AccountActionRun,
} from './marketplace-account-action-context.ts';
import { text } from './marketplace-account-action-payload.ts';
import type { AccountActionTarget } from './supabase-marketplace-account-action-store.ts';
import { parseShippingPlan, shippingCarrierFromSale } from './vinted-shipping-label-contracts.ts';

function labelSale(
  target: AccountActionTarget,
  account: string,
  external: string,
  conversation: string,
) {
  return {
    accountId: account,
    transactionId: external,
    externalConversationId: conversation,
    title: typeof target.body?.title === 'string' ? target.body.title : 'Verkauf',
    shippingCarrier: shippingCarrierFromSale(target.body),
  };
}

async function requestShippingLabel({
  account,
  external,
  target,
  payload: p,
  scope,
  actionId,
  browser,
  authorize,
  options,
  labels,
}: AccountActionRun) {
  const conversation = text(target.body?.externalConversationId, 32);
  if (!/^[1-9][0-9]{0,31}$/.test(conversation)) throw new Error('Verkauf nicht bestätigt');
  const readPlan = async () => {
    const plan = await options.store.rpc('vinted_shipping_plan', {
      p_action_id: actionId,
    });
    if (!plan) throw new AccountActionAuthorizationError('Versandfreigabe widerrufen');
    return parseShippingPlan(plan);
  };
  const plan = await readPlan();
  if (
    p.saleId !== target.entryId ||
    (p.automation && p.shipmentId !== plan.shipmentId) ||
    ((p.automation === 'fetch' || p.automation === 'retry') && plan.mode !== 'read')
  )
    throw new AccountActionAuthorizationError('Versandfreigabe geändert');
  const guard = Object.assign(async () => authorize(), {
    beforeWrite: async () => {
      const latest = await readPlan();
      if (
        latest.mode === 'read' ||
        latest.mode !== plan.mode ||
        latest.shipmentId !== plan.shipmentId
      )
        throw new AccountActionAuthorizationError('Versandfreigabe geändert');
      await authorize.beforeWrite();
    },
  });
  const result = await required(browser.requestShippingLabel)(
    account,
    conversation,
    external,
    guard,
    plan,
  );
  if (
    result.outcome === 'pending' &&
    !result.requested &&
    (!p.automation || p.automation === 'order')
  )
    return { outcome: 'failed', errorCode: 'not_available', requested: false };
  if (result.outcome !== 'ready')
    return {
      outcome: result.outcome,
      requested: result.requested,
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
    };
  await authorize();
  const label = await labels.save(
    scope,
    labelSale(target, account, external, conversation),
    result,
  );
  return { outcome: 'ready', requested: result.requested, label };
}

export const shippingAccountActions: AccountActionHandlers = {
  shipping_label_request: requestShippingLabel,
};

export const shippingOutcomeChecks: AccountActionOutcomeChecks = {
  async shipping_label_request({ account, external, target, scope, browser, authorize, labels }) {
    const conversation = text(target.body?.externalConversationId, 32);
    const label = await required(browser.requestShippingLabel)(
      account,
      conversation,
      external,
      authorize,
      true,
    );
    if (label.outcome !== 'ready') return unresolvedOutcome;
    await authorize();
    const stored = await labels.save(
      scope,
      labelSale(target, account, external, conversation),
      label,
    );
    return {
      resolution: 'succeeded',
      providerResult: { outcome: 'ready', requested: false, label: stored },
    };
  },
};
