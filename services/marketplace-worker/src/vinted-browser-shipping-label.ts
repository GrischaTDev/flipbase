import type { ShippingPlan } from './vinted-shipping-label-contracts.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';
import { isVintedSellerOrder } from './vinted-conversation-sale-read.ts';
import { setTimeout as wait } from 'node:timers/promises';
import type {
  ShippingOrder,
  ShippingTarget,
  VintedDirectReadSession,
} from './chromium-broker-client.ts';
import type { VintedDirectResponse } from './vinted-direct-allowed-addresses.ts';
import { parseVintedAccountIdentity } from './vinted-browser-reader.ts';
import { parseVintedAccountBan } from './vinted-account-import.ts';
import {
  isVintedShippingLabelUrl,
  vintedShippingCarrierName,
} from './vinted-shipping-label-contracts.ts';

export { isVintedShippingLabelUrl };

/**
 * Versandschein eines eigenen Vinted-Verkaufs anfordern oder einen vorhandenen abholen.
 * Ablauf am 08.11.2026 im Cloud-Browser gemessen: `label_options` liefert Versanddienst,
 * Abgabeweg und Schein-Arten; `PUT /transactions/{id}/shipment/order` fordert an;
 * `label_url` liefert danach einen sieben Tage gültigen S3-Link.
 */
export type VintedShippingLabelErrorCode =
  | 'not_seller'
  | 'not_available'
  | 'label_choice_required'
  | 'address_missing'
  | 'address_choice_required'
  | 'phone_required'
  | 'login_required'
  | 'challenge_required'
  | 'rate_limited'
  | 'provider_unavailable';

export interface VintedShippingLabelResult {
  readonly outcome: 'ready' | 'pending' | 'failed';
  readonly errorCode?: VintedShippingLabelErrorCode;
  readonly transactionId: string;
  readonly shipmentId: string | null;
  readonly labelType: 'printable' | 'digital' | null;
  readonly carrierName: string | null;
  readonly labelUrl: string | null;
  readonly requested: boolean;
}

export interface VintedShippingLabelAdapter {
  read(path: string): Promise<unknown>;
  write(path: string, method: 'PUT', body: ShippingOrder): Promise<unknown>;
  authorize(): Promise<void>;
  wait(milliseconds: number): Promise<void>;
}

export class VintedShippingLabelError extends Error {
  readonly code: VintedShippingLabelErrorCode;
  constructor(code: VintedShippingLabelErrorCode) {
    super(code);
    this.code = code;
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const identifier = (value: unknown): string | null => {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof text === 'string' && /^[1-9][0-9]{0,31}$/.test(text) ? text : null;
};
const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
export async function executeVintedShippingLabel(
  adapter: VintedShippingLabelAdapter,
  accountId: string,
  externalConversationId: string,
  transactionId: string,
  readOnly: boolean | ShippingPlan = false,
): Promise<VintedShippingLabelResult> {
  const result = (
    outcome: VintedShippingLabelResult['outcome'],
    values: Partial<VintedShippingLabelResult> = {},
  ): VintedShippingLabelResult => ({
    outcome,
    transactionId,
    shipmentId: null,
    labelType: null,
    carrierName: null,
    labelUrl: null,
    requested: false,
    ...values,
  });
  if (!identifier(accountId) || !identifier(externalConversationId) || !identifier(transactionId))
    return result('failed', { errorCode: 'not_available' });
  try {
    const relation = record(
      record(await adapter.read(`/api/v2/transactions/${transactionId}`))['transaction'],
    );
    if (!isVintedSellerOrder(relation, transactionId, accountId, externalConversationId))
      return result('failed', { errorCode: 'not_seller' });
    const shipmentId = identifier(record(relation['shipment'])['id']);
    const plan = typeof readOnly === 'object' ? readOnly : null;
    if (!shipmentId || (plan?.shipmentId && plan.shipmentId !== shipmentId))
      return result('failed', { errorCode: 'not_available' });
    const actions = new Set(
      (Array.isArray(relation['available_actions']) ? relation['available_actions'] : []).filter(
        (action): action is string => typeof action === 'string',
      ),
    );
    let requested = false;
    let labelType: VintedShippingLabelResult['labelType'] = null;
    let carrierName: string | null = null;
    if (actions.has('order_shipping_label')) {
      if (readOnly === true || plan?.mode === 'read') return result('pending', { shipmentId });
      const optionsResponse = await adapter.read(`/api/v2/shipments/${shipmentId}/label_options`);
      const options = record(record(optionsResponse)['label_options']);
      const dropOffs = Array.isArray(options['drop_offs']) ? options['drop_offs'].map(record) : [];
      // Mehrere Abgabewege (z. B. Abgabestelle und Abholung zu Hause) brauchen eine Auswahl,
      // die Flipbase noch nicht abfragt. Die Optionen innerhalb eines Abgabewegs (bei DHL
      // Packstation, Paketshop, Postfiliale; gemessen am 19.11.2026) sind nur Abgabeorte:
      // Vinteds eigene Seite sendet sie nicht mit, sondern höchstens den Typ des Abgabewegs.
      if (dropOffs.length !== 1) return result('failed', { errorCode: 'label_choice_required' });
      const choices = Array.isArray(dropOffs[0]!['options'])
        ? (dropOffs[0]!['options'] as unknown[]).map(record)
        : [];
      const types = choices.flatMap((choice) =>
        Array.isArray(choice['label_types']) ? (choice['label_types'] as unknown[]) : [],
      );
      // Gewünscht: wann immer möglich den druckfertigen Schein, sonst den digitalen QR-Code.
      const formats =
        plan?.mode === 'digital'
          ? (['digital', 'printable'] as const)
          : plan?.mode === 'printOnly'
            ? (['printable'] as const)
            : (['printable', 'digital'] as const);
      labelType = formats.find((format) => types.includes(format)) ?? null;
      if (!labelType) return result('failed', { errorCode: 'label_choice_required' });
      const sender = record(options['sender']);
      if (sender['phone_number_requirement'] === 'mandatory' && !text(sender['phone_number']))
        return result('failed', { errorCode: 'phone_required' });
      carrierName = vintedShippingCarrierName(optionsResponse);
      const addresses = record(await adapter.read('/api/v2/user_addresses'))['user_addresses'];
      if (!Array.isArray(addresses)) return result('failed', { errorCode: 'provider_unavailable' });
      if (!addresses.length) return result('failed', { errorCode: 'address_missing' });
      const list = addresses.map(record);
      const shipping = list.filter((address) => address['entry_type'] === 2);
      const address = list.length === 1 ? list[0] : shipping.length === 1 ? shipping[0] : null;
      if (!address) return result('failed', { errorCode: 'address_choice_required' });
      const addressId = Number(identifier(address['id']));
      if (!Number.isSafeInteger(addressId) || addressId <= 0)
        return result('failed', { errorCode: 'provider_unavailable' });
      await adapter.authorize();
      await adapter.write(`/api/v2/transactions/${transactionId}/shipment/order`, 'PUT', {
        seller_address_id: addressId,
        drop_off_type: null,
        label_type: labelType,
      });
      requested = true;
    } else if (!actions.has('send_shipping_label'))
      return result('failed', { shipmentId, errorCode: 'not_available' });
    // Vinted erstellt den Schein nach der Anforderung mit kurzer Verzögerung.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const labelUrl = record(await adapter.read(`/api/v2/shipments/${shipmentId}/label_url`))[
        'label_url'
      ];
      if (isVintedShippingLabelUrl(labelUrl)) {
        if (!requested)
          carrierName = vintedShippingCarrierName(
            await adapter.read(`/api/v2/shipments/${shipmentId}/label_options`).catch(() => null),
          );
        return result('ready', { shipmentId, labelType, carrierName, labelUrl, requested });
      }
      await adapter.wait(1500);
    }
    return result('pending', { shipmentId, labelType, carrierName, requested });
  } catch (error) {
    return result('failed', {
      errorCode: error instanceof VintedShippingLabelError ? error.code : 'provider_unavailable',
    });
  }
}

/** Kein Start und keine Erneuerung einer Browsersitzung, auch bei einer abgelehnten Anfrage. */
export async function requestVintedShippingLabel(
  open: (target: ShippingTarget) => Promise<VintedDirectReadSession>,
  blocked: () => void,
  steps: import('./vinted-direct-reader.ts').VintedDirectReadStep[],
  accountId: string,
  externalConversationId: string,
  transactionId: string,
  authorize: () => Promise<void>,
  plan: boolean | ShippingPlan = false,
): Promise<VintedShippingLabelResult> {
  let session: VintedDirectReadSession | undefined;
  async function responseData(
    label: string,
    request: Promise<VintedDirectResponse>,
  ): Promise<unknown> {
    const start = performance.now();
    const response = await request;
    steps.push({ label, status: response.status, ms: Math.round(performance.now() - start) });
    if (response.isChallenge || response.status === 403) blocked();
    if (
      response.isChallenge ||
      response.status < 200 ||
      response.status >= 300 ||
      !response.isJson ||
      response.failure
    ) {
      throw new VintedShippingLabelError(
        response.isChallenge || response.status === 403
          ? 'challenge_required'
          : response.status === 401
            ? 'login_required'
            : response.status === 429
              ? 'rate_limited'
              : 'provider_unavailable',
      );
    }
    const payload: unknown = JSON.parse(response.body);
    if (payload === null) throw new VintedShippingLabelError('provider_unavailable');
    return payload;
  }
  try {
    return await executeVintedShippingLabel(
      {
        authorize,
        wait: (ms) => wait(ms),
        read: async (path) => {
          await authorize();
          if (!session) {
            session = await open({
              transactionId,
              readOnly: plan === true || (typeof plan === 'object' && plan.mode === 'read'),
            });
            if (!session.accessExpiresAt || session.accessExpiresAt <= Date.now())
              throw new VintedShippingLabelError('login_required');
            const profile = await responseData('konto', session.read('/api/v2/users/current'));
            if (
              parseVintedAccountIdentity(profile)?.id !== accountId ||
              parseVintedAccountBan(profile)?.banned
            )
              throw new VintedShippingLabelError('not_seller');
            await authorize();
          }
          return responseData(
            path.endsWith('/label_url')
              ? 'Versandschein abrufen'
              : path.startsWith('/api/v2/transactions/')
                ? 'verkauf'
                : 'versand',
            session.read(path),
          );
        },
        write: async (_path, _method, order) => {
          if (!session?.orderShippingLabel)
            throw new VintedShippingLabelError('provider_unavailable');
          await beforeVintedWrite(authorize);
          return responseData('Versandschein anfordern', session.orderShippingLabel(order));
        },
      },
      accountId,
      externalConversationId,
      transactionId,
      plan,
    );
  } finally {
    await session?.close();
  }
}
